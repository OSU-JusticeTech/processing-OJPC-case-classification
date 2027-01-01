"""Requests to change a rule, and the hold each one puts on results.

Anyone signed in may say that one rule looks wrong. From that moment, every
result that goes through that rule is held for everyone until somebody else
reviews the request. Results that do not use the rule are untouched.

How a hold ends:

- **Rejected**: the rule stands, so results come back straight away.
- **Accepted**: the rule is wrong, so releasing the hold here would put a rule
  the reviewer has just called wrong back in front of an attorney. It stays
  until the live ruleset carries a different version of that rule.

Nothing here changes a rule. A correction still goes through a draft, a pull
request and attorney sign-off: see docs/processing/changing-the-law.md. This
module only notices when it has arrived, by comparing the live rule with the
copy taken when the request was made. It compares what decides an outcome
(degree, flags, months, measured from), not notes or citations, so rewording a
note cannot release a hold.

A reviewer who accepted a request by mistake, or finds the rule needs no
change after all, can still reject it afterwards.
"""

from __future__ import annotations

import json
import sqlite3
from dataclasses import dataclass
from typing import Any, Iterable, Optional

ON_HOLD = "on_hold"
# Mirrors labels.js, so the hold reads the same as the Law Rules screen.
_REMEDY = {"seal": "sealing", "expunge": "expungement"}
_LEVEL = {
    "MM": "minor misdemeanour",
    "M": "misdemeanour",
    "F4_F5": "felony 4 or 5",
    "F3": "felony 3",
    "registry": "registry subject (Ch. 2950)",
    "rc_2921_43": "R.C. 2921.43 offence",
}


class RuleRequestError(ValueError):
    """The request or review itself is not valid."""


class RuleRequestClosed(RuleRequestError):
    """The request can no longer be reviewed that way."""


class OwnRequest(RuleRequestError):
    """Somebody tried to review the request they made."""


@dataclass(frozen=True)
class Actor:
    """The signed-in account. `account` is the verified identity, `name` a label."""

    account: str
    name: str


# ---------------------------------------------------------------------------
# the rule a request is about
# ---------------------------------------------------------------------------


def _rule_snapshot(
    connection: sqlite3.Connection, ruleset_id: int, target: Any
) -> Optional[str]:
    """What one rule says in one ruleset, as comparable text. None if absent."""
    if target["target_kind"] == "waiting_period":
        row = connection.execute(
            """
            SELECT months, measured_from FROM waiting_periods
            WHERE ruleset_id = ? AND remedy = ? AND level = ?
            """,
            (ruleset_id, target["remedy"], target["level"]),
        ).fetchone()
        if row is None:
            return None
        rule: dict[str, Any] = {
            "months": int(row["months"]),
            "measured_from": row["measured_from"],
        }
    else:
        offense = connection.execute(
            """
            SELECT CASE WHEN d.offense_id IS NULL THEN o.degree ELSE d.degree END
                   AS degree
            FROM offenses o
            LEFT JOIN ruleset_offense_degrees d
                   ON d.offense_id = o.id AND d.ruleset_id = ?
            WHERE o.id = ?
            """,
            (ruleset_id, target["offense_id"]),
        ).fetchone()
        if offense is None:
            return None
        flags = connection.execute(
            """
            SELECT flag, needs_fact_check FROM offense_flags
            WHERE ruleset_id = ? AND offense_id = ?
            """,
            (ruleset_id, target["offense_id"]),
        ).fetchall()
        rule = {
            "degree": offense["degree"],
            "flags": {f["flag"]: int(f["needs_fact_check"]) for f in flags},
        }
    return json.dumps(rule, sort_keys=True)


def _label(row: Any) -> str:
    if row["target_kind"] == "waiting_period":
        remedy = _REMEDY.get(row["remedy"], row["remedy"])
        level = _LEVEL.get(row["level"], row["level"])
        return f"Waiting period: {remedy}, {level}"
    subsection = f"({row['subsection']})" if row["subsection"] else ""
    name = f", {row['offense_name']}" if row["offense_name"] else ""
    return f"R.C. {row['section']}{subsection}{name}"


# ---------------------------------------------------------------------------
# reading requests
# ---------------------------------------------------------------------------

_SELECT = """
    SELECT r.*, rs.version AS ruleset_version,
           o.section, o.subsection, o.name AS offense_name,
           (SELECT v.decision FROM rule_change_reviews v
            WHERE v.request_id = r.id ORDER BY v.id DESC LIMIT 1) AS decision
    FROM rule_change_requests r
    JOIN rulesets rs ON rs.id = r.ruleset_id
    LEFT JOIN offenses o ON o.id = r.offense_id
"""


def _status(row: Any) -> str:
    """open -> rejected, or open -> accepted -> live."""
    if row["decision"] is None:
        return "open"
    if row["decision"] == "reject":
        return "rejected"
    return "live" if row["live_at"] else "accepted"


def settle(connection: sqlite3.Connection, live_ruleset_id: int) -> None:
    """Close accepted requests whose rule has changed in the live ruleset.

    The highest evaluation id is kept with it: an assessment recorded up to
    then used the old rule, and must not be exported as current.
    """
    changed = False
    for row in connection.execute(_SELECT + " WHERE r.live_at IS NULL").fetchall():
        if _status(row) != "accepted":
            continue
        if _rule_snapshot(connection, live_ruleset_id, row) == row["rule_snapshot"]:
            continue
        connection.execute(
            """
            UPDATE rule_change_requests
            SET live_at = datetime('now'),
                live_after_evaluation_id =
                    (SELECT COALESCE(MAX(id), 0) FROM evaluations)
            WHERE id = ?
            """,
            (row["id"],),
        )
        changed = True
    if changed:
        connection.commit()


def _as_hold(row: Any) -> dict[str, Any]:
    return {
        "request_id": int(row["id"]),
        "status": _status(row),
        "rule": _label(row),
        "target_kind": row["target_kind"],
        "offense_id": row["offense_id"],
        "remedy": row["remedy"],
        "level": row["level"],
    }


def active_holds(connection: sqlite3.Connection) -> list[dict[str, Any]]:
    """Requests that are holding results. Call `settle` first."""
    rows = connection.execute(
        _SELECT + " WHERE r.live_at IS NULL ORDER BY r.id"
    ).fetchall()
    return [_as_hold(row) for row in rows if _status(row) != "rejected"]


def corrected_since(
    connection: sqlite3.Connection, evaluation_id: int
) -> list[dict[str, Any]]:
    """Rules corrected after this assessment was recorded."""
    rows = connection.execute(
        _SELECT + " WHERE r.live_after_evaluation_id >= ? ORDER BY r.id",
        (evaluation_id,),
    ).fetchall()
    return [_as_hold(row) for row in rows]


def list_requests(connection: sqlite3.Connection) -> list[dict[str, Any]]:
    """Every request with its reviews: the ones holding results first."""
    reviews: dict[int, list[dict[str, Any]]] = {}
    for row in connection.execute(
        """
        SELECT request_id, decision, note, reviewed_by, reviewed_by_account,
               reviewed_at
        FROM rule_change_reviews ORDER BY id
        """
    ).fetchall():
        review = dict(row)
        reviews.setdefault(int(review.pop("request_id")), []).append(review)

    out = []
    for row in connection.execute(_SELECT + " ORDER BY r.id DESC").fetchall():
        status = _status(row)
        out.append(
            {
                "id": int(row["id"]),
                "status": status,
                "holding": status in ("open", "accepted"),
                "rule": _label(row),
                "target": {
                    "kind": row["target_kind"],
                    "section": row["section"],
                    "subsection": row["subsection"],
                    "remedy": row["remedy"],
                    "level": row["level"],
                },
                "ruleset_version": row["ruleset_version"],
                "description": row["description"],
                "requested_by": row["requested_by"],
                "requested_by_account": row["requested_by_account"],
                "requested_at": row["requested_at"],
                "live_at": row["live_at"],
                "reviews": reviews.get(int(row["id"]), []),
            }
        )
    out.sort(key=lambda request: not request["holding"])
    return out


# ---------------------------------------------------------------------------
# making and reviewing them
# ---------------------------------------------------------------------------


def create_request(
    connection: sqlite3.Connection,
    *,
    live_ruleset_id: int,
    target_kind: str,
    description: str,
    actor: Actor,
    section: Optional[str] = None,
    subsection: str = "",
    remedy: Optional[str] = None,
    level: Optional[str] = None,
) -> int:
    """Record a request against one rule in the ruleset now in use."""
    text = (description or "").strip()
    if len(text) < 3:
        raise RuleRequestError("Say what looks wrong with the rule.")

    offense_id: Optional[int] = None
    if target_kind == "offense":
        remedy = level = None
        row = connection.execute(
            "SELECT id FROM offenses WHERE section = ? AND subsection = ?",
            (section or "", subsection or ""),
        ).fetchone()
        if row is None:
            raise RuleRequestError(f"No statute {section!r} in the rules.")
        offense_id = int(row["id"])
    elif target_kind != "waiting_period":
        raise RuleRequestError("Choose a statute or a waiting period.")

    target = {
        "target_kind": target_kind,
        "offense_id": offense_id,
        "remedy": remedy,
        "level": level,
    }
    snapshot = _rule_snapshot(connection, live_ruleset_id, target)
    if snapshot is None:
        raise RuleRequestError(
            f"The rules in use have no {remedy} waiting period for {level!r}."
        )
    request_id = int(
        connection.execute(
            """
            INSERT INTO rule_change_requests
                (ruleset_id, target_kind, offense_id, remedy, level,
                 rule_snapshot, description, requested_by, requested_by_account)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING id
            """,
            (
                live_ruleset_id,
                target_kind,
                offense_id,
                remedy,
                level,
                snapshot,
                text,
                actor.name,
                actor.account,
            ),
        ).fetchone()[0]
    )
    connection.commit()
    return request_id


def review_request(
    connection: sqlite3.Connection,
    *,
    request_id: int,
    decision: str,
    note: str,
    actor: Actor,
    may_review_own: bool = False,
) -> None:
    """Accept or reject a request. Every decision is kept, and the latest counts."""
    if decision not in ("accept", "reject"):
        raise RuleRequestError("Accept or reject the request.")
    text = (note or "").strip()
    if len(text) < 3:
        raise RuleRequestError("Give a reason for the decision.")
    row = connection.execute(_SELECT + " WHERE r.id = ?", (request_id,)).fetchone()
    if row is None:
        raise RuleRequestError(f"No rule change request {request_id}.")
    if row["requested_by_account"] == actor.account and not may_review_own:
        raise OwnRequest(
            "You made this request, so somebody else has to review it. An admin "
            "can review their own."
        )
    status = _status(row)
    if status in ("rejected", "live"):
        raise RuleRequestClosed(
            "This request is already closed. Make a new one if the rule still "
            "looks wrong."
        )
    if status == "accepted" and decision == "accept":
        raise RuleRequestClosed("This request has already been accepted.")
    connection.execute(
        """
        INSERT INTO rule_change_reviews
            (request_id, decision, note, reviewed_by, reviewed_by_account)
        VALUES (?, ?, ?, ?, ?)
        """,
        (request_id, decision, text, actor.name, actor.account),
    )
    connection.commit()


# ---------------------------------------------------------------------------
# which results a request holds
# ---------------------------------------------------------------------------


def _uses(
    hold: dict[str, Any],
    *,
    inputs: Any,
    result: Any,
    charge_offense: dict[int, int],
    record_2921_43: set[int],
) -> bool:
    """Whether this result went through the rule the request is about."""
    if not inputs.is_conviction:
        # R.C. 2953.33 reads the offence only for its expungement list.
        return (
            hold["target_kind"] != "waiting_period"
            and charge_offense.get(inputs.charge_id) == hold["offense_id"]
            and any(c.code == "traffic_33" for c in result.conditions)
        )
    if hold["target_kind"] == "waiting_period":
        return (hold["remedy"], hold["level"]) in result.periods_used
    if charge_offense.get(inputs.charge_id) == hold["offense_id"]:
        return True
    # R.C. 2921.43 is the one flag that reaches past its own charge: a
    # conviction anywhere on the record sets the waiting period for the rest.
    return hold["offense_id"] in record_2921_43 and (
        ("seal", "rc_2921_43") in result.periods_used
        or any(r.code == "competing_waiting_periods" for r in result.reasons)
    )


def find_held(
    connection: sqlite3.Connection,
    *,
    ruleset_id: int,
    evaluated: Iterable[tuple[Any, Any]],
    holds: list[dict[str, Any]],
) -> dict[tuple[int, str, str], list[dict[str, Any]]]:
    """(charge_id, scenario, remedy) -> the requests holding that result."""
    evaluated = list(evaluated)
    if not holds or not evaluated:
        return {}
    ids = sorted({inputs.charge_id for inputs, _ in evaluated})
    marks = ",".join("?" * len(ids))
    charge_offense = {
        int(row["charge_id"]): int(row["offense_id"])
        for row in connection.execute(
            f"SELECT charge_id, offense_id FROM charge_offenses "
            f"WHERE charge_id IN ({marks})",
            ids,
        ).fetchall()
    }
    flagged = {
        int(row["offense_id"])
        for row in connection.execute(
            "SELECT offense_id FROM offense_flags "
            "WHERE ruleset_id = ? AND flag = 'rc_2921_43'",
            (ruleset_id,),
        ).fetchall()
    }
    record_2921_43 = flagged & set(charge_offense.values())

    held: dict[tuple[int, str, str], list[dict[str, Any]]] = {}
    for inputs, determination in evaluated:
        for result in (determination.seal, determination.expunge):
            matching = [
                hold
                for hold in holds
                if _uses(
                    hold,
                    inputs=inputs,
                    result=result,
                    charge_offense=charge_offense,
                    record_2921_43=record_2921_43,
                )
            ]
            if matching:
                key = (inputs.charge_id, determination.scenario, result.remedy)
                held[key] = matching
    return held


def _hold_result(result: dict[str, Any], holds: list[dict[str, Any]]) -> None:
    """Withhold the engine's answer, and everything that would give it away."""
    text = (
        "This result uses a rule that is under review, so it is on hold until "
        "the review is finished."
    )
    result.update(
        outcome=ON_HOLD,
        earliest_date=None,
        waiting_period_citation=None,
        conditions=[],
        explanation=text,
        reasons=[
            {
                "code": "rule_under_review",
                "citation": hold["rule"],
                "text": text
                if hold["status"] == "open"
                else "A reviewer agreed this rule is wrong. The result stays on "
                "hold until the corrected rule is in use.",
                "decisive": True,
            }
            for hold in holds
        ],
        holds=[
            {k: hold[k] for k in ("request_id", "status", "rule")} for hold in holds
        ],
    )
    # An attorney's own determination is not the decision logic, so it stands.
    if not result.get("override"):
        result["effective_outcome"] = ON_HOLD


def apply_holds(
    payload: dict[str, Any],
    held: dict[tuple[int, str, str], list[dict[str, Any]]],
) -> dict[str, Any]:
    """Replace held results in an evaluate_client payload. Runs after overrides."""
    payload["holds"] = []
    if not held:
        return payload
    seen: dict[int, dict[str, Any]] = {}
    for entry in payload["charges"]:
        determinations = [entry["default"], *(entry.get("scenarios") or {}).values()]
        for determination in determinations:
            for remedy in ("seal", "expunge"):
                key = (entry["charge_id"], determination["scenario"], remedy)
                if key in held:
                    _hold_result(determination[remedy], held[key])
                    for hold in determination[remedy]["holds"]:
                        seen[hold["request_id"]] = hold
    payload["holds"] = [seen[key] for key in sorted(seen)]

    summary = {
        "likely_eligible": 0, "likely_ineligible": 0, "needs_review": 0, ON_HOLD: 0,
    }
    for entry in payload["charges"]:
        for remedy in ("seal", "expunge"):
            summary[entry["default"][remedy]["effective_outcome"]] += 1
    payload["summary"] = summary
    return payload
