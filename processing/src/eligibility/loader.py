"""Build typed eligibility inputs straight from SQLite.

Deliberately not built on ohio_catala_input_data.gather_client_data. That
gatherer produces one wide DataFrame with JSON columns, which is the right
shape for analysis and export but the wrong shape for a per-charge typed
record — mapping it row-by-row is what produced the whole-column assignment
bug in the original decision_logic/eligibility.py. It also drags pandas into
the request path. The gatherer keeps its job (inspection, CSV export); this
module feeds the engine.
"""

from __future__ import annotations

import re
import sqlite3
from dataclasses import dataclass, replace
from datetime import date, datetime
from typing import Any, Optional

from .linked_cases import repeated_convictions
from .inputs import DEGREE_MAP, NON_CONVICTION_OUTCOMES, EligibilityInputs
from .rules import WaitingPeriod

_STATUTE = re.compile(r"^\s*(\d+)\s*[-.]\s*(\d+)\s*([A-Za-z0-9]*)\s*$")


def split_statute_code(
    raw: Optional[str],
) -> tuple[Optional[str], Optional[str], str]:
    """Split charges.raw_statute_code into (chapter, section, subsection).

    '2911-01A1' -> ('2911', '01', 'A1'). Section stays a string so a leading
    zero survives, matching offenses.section being TEXT.
    """
    if not raw:
        return None, None, ""
    match = _STATUTE.match(str(raw))
    if match is None:
        return None, None, ""
    return match.group(1), match.group(2), match.group(3).upper()


def _parse_date(value: Any) -> Optional[date]:
    """Parse a stored date. Schema says ISO-8601; docket text is less reliable."""
    if value in (None, ""):
        return None
    text = str(value).strip()
    try:
        return date.fromisoformat(text)
    except ValueError:
        pass
    for fmt in ("%m/%d/%Y", "%Y/%m/%d", "%m-%d-%Y"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


def _nullable_bool(value: Any) -> Optional[bool]:
    """0/1/NULL from the core schema. NULL stays unknown."""
    if value is None:
        return None
    return bool(value)


def _fact_bool(value: Any, status: Any) -> Optional[bool]:
    """A facts row value, honouring status='unknown'."""
    if status is not None and str(status).strip().lower() == "unknown":
        return None
    if value is None:
        return None
    normalized = str(value).strip().lower()
    if normalized in {"true", "t", "yes", "y", "1"}:
        return True
    if normalized in {"false", "f", "no", "n", "0"}:
        return False
    return None


def load_waiting_periods(
    connection: sqlite3.Connection, ruleset_id: int
) -> list[WaitingPeriod]:
    rows = connection.execute(
        """
        SELECT remedy, level, months, measured_from, citation
        FROM waiting_periods WHERE ruleset_id = ?
        """,
        (ruleset_id,),
    ).fetchall()
    return [
        WaitingPeriod(
            remedy=row["remedy"],
            level=row["level"],
            months=int(row["months"]),
            measured_from=row["measured_from"],
            citation=row["citation"],
        )
        for row in rows
    ]


def _flags_by_charge(
    connection: sqlite3.Connection, ruleset_id: int, client_id: int
) -> dict[int, dict[str, int]]:
    rows = connection.execute(
        """
        SELECT co.charge_id, f.flag, f.needs_fact_check
        FROM charge_offenses co
        JOIN charges ch ON ch.id = co.charge_id
        JOIN cases ca ON ca.id = ch.case_id
        JOIN offense_flags f ON f.offense_id = co.offense_id
        WHERE f.ruleset_id = ? AND ca.client_id = ?
        """,
        (ruleset_id, client_id),
    ).fetchall()
    out: dict[int, dict[str, int]] = {}
    for row in rows:
        out.setdefault(int(row["charge_id"]), {})[row["flag"]] = int(
            row["needs_fact_check"]
        )
    return out


def _statutory_degrees(
    connection: sqlite3.Connection, client_id: int
) -> dict[int, tuple[str, Optional[str]]]:
    """charge_id -> (degree, citation) for statutes that fix a degree.

    Only rows the ruleset has actually classified are returned. 'varies' is
    excluded here rather than at the call site: a statute whose degree turns on
    value, priors, or circumstances cannot be resolved from the docket, and
    treating it as a degree would silently assign the wrong waiting period.
    """
    rows = connection.execute(
        """
        SELECT co.charge_id, o.degree, o.degree_citation
        FROM charge_offenses co
        JOIN offenses o ON o.id = co.offense_id
        JOIN charges ch ON ch.id = co.charge_id
        JOIN cases ca ON ca.id = ch.case_id
        WHERE ca.client_id = ?
          AND o.degree IS NOT NULL
          AND o.degree != 'varies'
        """,
        (client_id,),
    ).fetchall()
    return {
        int(row["charge_id"]): (row["degree"], row["degree_citation"])
        for row in rows
    }


def _varies_notes(
    connection: sqlite3.Connection, client_id: int
) -> dict[int, tuple[Optional[str], Optional[str]]]:
    """charge_id -> (citation, note) for statutes whose degree is 'varies'.

    The counterpart to _statutory_degrees, which deliberately drops these. A
    'varies' statute is the one case where the ruleset knows something useful
    and still cannot supply a degree: it knows which fact the division turns
    on. Carrying that through turns "degree unknown" into "degree unknown,
    go and find the property value", which is the difference between a dead
    end and a task.
    """
    rows = connection.execute(
        """
        SELECT co.charge_id, o.degree_citation, o.degree_note
        FROM charge_offenses co
        JOIN offenses o ON o.id = co.offense_id
        JOIN charges ch ON ch.id = co.charge_id
        JOIN cases ca ON ca.id = ch.case_id
        WHERE ca.client_id = ?
          AND o.degree = 'varies'
        """,
        (client_id,),
    ).fetchall()
    return {
        int(row["charge_id"]): (row["degree_citation"], row["degree_note"])
        for row in rows
    }


def _mapped_charges(connection: sqlite3.Connection, client_id: int) -> set[int]:
    rows = connection.execute(
        """
        SELECT co.charge_id FROM charge_offenses co
        JOIN charges ch ON ch.id = co.charge_id
        JOIN cases ca ON ca.id = ch.case_id
        WHERE ca.client_id = ?
        """,
        (client_id,),
    ).fetchall()
    return {int(row["charge_id"]) for row in rows}


def _current_facts(
    connection: sqlite3.Connection, client_id: int
) -> dict[tuple[Optional[int], str], tuple[Any, Any]]:
    """(charge_id, fact_name) -> (value, status) from the current_facts view."""
    rows = connection.execute(
        """
        SELECT charge_id, fact_name, value, status
        FROM current_facts
        WHERE client_id = ?
        """,
        (client_id,),
    ).fetchall()
    out: dict[tuple[Optional[int], str], tuple[Any, Any]] = {}
    for row in rows:
        charge_id = row["charge_id"]
        key = (None if charge_id is None else int(charge_id), row["fact_name"])
        out[key] = (row["value"], row["status"])
    return out


def _lookup_fact(
    facts: dict[tuple[Optional[int], str], tuple[Any, Any]],
    name: str,
    charge_id: Optional[int] = None,
) -> Optional[bool]:
    """Charge-scoped fact, falling back to the client-level row."""
    if charge_id is not None and (charge_id, name) in facts:
        value, status = facts[(charge_id, name)]
        return _fact_bool(value, status)
    if (None, name) in facts:
        value, status = facts[(None, name)]
        return _fact_bool(value, status)
    return None


def _lookup_fact_text(
    facts: dict[tuple[Optional[int], str], tuple[Any, Any]],
    name: str,
    charge_id: Optional[int] = None,
    *,
    charge_only: bool = False,
) -> Optional[str]:
    """A fact whose value is a code, not a boolean or a date.

    `charge_only` drops the client-level fallback. A degree belongs to one
    judgment of conviction, so a client-level row must not spread across every
    charge on the record. The API refuses to write one, and this makes a row
    inserted some other way inert rather than quietly wrong.
    """
    keys = (
        ((charge_id, name),) if charge_only else ((charge_id, name), (None, name))
    )
    for key in keys:
        if key in facts:
            value, status = facts[key]
            if status is not None and str(status).strip().lower() == "unknown":
                return None
            if value in (None, ""):
                return None
            return str(value).strip()
    return None


def _lookup_fact_date(
    facts: dict[tuple[Optional[int], str], tuple[Any, Any]],
    name: str,
    charge_id: Optional[int] = None,
) -> Optional[date]:
    for key in ((charge_id, name), (None, name)):
        if key in facts:
            value, status = facts[key]
            if status is not None and str(status).strip().lower() == "unknown":
                return None
            return _parse_date(value)
    return None


@dataclass(frozen=True)
class ConvictionCounts:
    """The three counts R.C. 2953.32(A)(1)(h) needs, after (A)(3) grouping."""

    felony: Optional[int] = None
    third_degree_felony: Optional[int] = None
    total: Optional[int] = None


def _conviction_counts(
    connection: sqlite3.Connection, client_id: int, *, grouping: bool = True
) -> tuple[ConvictionCounts, ConvictionCounts, bool]:
    """Return (grouped, ungrouped, discretionary).

    R.C. 2953.32(A)(3) applies "for purposes of division (A)(1)(h)", so the
    grouping affects all three counts, not just the felony tally:

      (a) same act, or offences committed at the same time -> counted as one
          conviction, no discretion.
      (b) two or three convictions from the same indictment, plea or official
          proceeding, from related acts within three months -> counted as one,
          "provided that a court may decide ... that it is not in the public
          interest" to do so.

    Because (b) is discretionary, the two sets of counts can differ and both
    have to be reported. Returns all-None counts when any conviction's degree
    is unknown: a count built on unknown degrees is not a count.

    Open question, deliberately not resolved here: when a group merges charges
    of different degrees into "one conviction", the statute does not say which
    degree that conviction takes. A unit is treated as a felony if any member
    is a felony, and as third-degree if any member is third-degree.

    A conviction shown by both the municipal and the Common Pleas docket of
    one prosecution is one conviction before any grouping: see linked_cases.
    """
    rows = connection.execute(
        """
        SELECT ch.id, ch.degree
        FROM charges ch JOIN cases ca ON ca.id = ch.case_id
        WHERE ca.client_id = ? AND ch.outcome = 'convicted'
        """,
        (client_id,),
    ).fetchall()

    if any(row["degree"] is None or row["degree"] == "unknown" for row in rows):
        unknown = ConvictionCounts()
        return unknown, unknown, False

    if not grouping:
        # A charge nobody has settled may be one more conviction, and here the
        # count is only used to show that a limit cannot have been reached.
        if connection.execute(
            """
            SELECT 1 FROM charges ch JOIN cases ca ON ca.id = ch.case_id
            WHERE ca.client_id = ? AND ch.outcome = 'unknown'
            """,
            (client_id,),
        ).fetchone():
            unknown = ConvictionCounts()
            return unknown, unknown, False

    repeats = repeated_convictions(connection, client_id)

    def once(charge_id: int) -> int:
        return repeats.get(charge_id, charge_id)

    all_ids = {once(int(row["id"])) for row in rows}
    felony_ids = {
        once(int(row["id"]))
        for row in rows
        if row["degree"] in DEGREE_MAP and DEGREE_MAP[row["degree"]][0] > 0
    }
    f3_ids = {once(int(row["id"])) for row in rows if row["degree"] == "F3"}
    if not all_ids:
        return ConvictionCounts(0, 0, 0), ConvictionCounts(0, 0, 0), False

    group_rows = connection.execute(
        """
        SELECT cg.id, cg.basis, cm.charge_id
        FROM clump_groups cg
        JOIN clump_members cm ON cm.clump_group_id = cg.id
        WHERE cg.client_id = ?
        """,
        (client_id,),
    ).fetchall()

    # The (A)(3) grouping is "for purposes of division (A)(1)(h)" of R.C.
    # 2953.32, so the R.C. 2953.33 limit counts every conviction on its own.
    if not grouping:
        group_rows = []

    mandatory: dict[int, set[int]] = {}
    discretionary: dict[int, set[int]] = {}
    for row in group_rows:
        charge_id = once(int(row["charge_id"]))
        if charge_id not in all_ids:
            continue
        target = mandatory if row["basis"] == "same_act_or_time" else discretionary
        target.setdefault(int(row["id"]), set()).add(charge_id)

    def counts(groups: list[set[int]]) -> ConvictionCounts:
        grouped: set[int] = set()
        units: list[set[int]] = []
        for members in groups:
            usable = members - grouped
            if usable:
                units.append(usable)
                grouped |= usable
        units.extend({charge_id} for charge_id in sorted(all_ids - grouped))
        return ConvictionCounts(
            felony=sum(1 for unit in units if unit & felony_ids),
            third_degree_felony=sum(1 for unit in units if unit & f3_ids),
            total=len(units),
        )

    mandatory_groups = [m for m in mandatory.values() if len(m) > 1]
    discretionary_groups = [m for m in discretionary.values() if len(m) > 1]

    grouped_counts = counts(mandatory_groups + discretionary_groups)
    ungrouped_counts = counts(mandatory_groups)
    return (
        grouped_counts,
        ungrouped_counts,
        bool(discretionary_groups) and grouped_counts != ungrouped_counts,
    )


def load_charge_inputs(
    connection: sqlite3.Connection,
    *,
    client_id: int,
    ruleset_id: int,
    as_of_date: Optional[date] = None,
    case_id: Optional[int] = None,
) -> list[tuple[EligibilityInputs, Optional[EligibilityInputs]]]:
    """Build inputs for a client's charges.

    Each element is (default_inputs, alternate_inputs). `alternate_inputs` is
    not None only when a discretionary clump group makes the felony count
    ambiguous, in which case the caller reports both scenarios.

    Narrower than it sounds: the alternate is built only for a third-degree
    felony. R.C. 2953.32(A)(1)(h) is the only rule whose answer turns on the
    felony count, so grouping can only change a verdict there. Every other
    charge gets the grouped counts and one scenario, because a second scenario
    identical to the first would ask a reviewer to choose between two readings
    that agree.
    """
    current = as_of_date or date.today()
    flags = _flags_by_charge(connection, ruleset_id, client_id)
    mapped = _mapped_charges(connection, client_id)
    statutory_degrees = _statutory_degrees(connection, client_id)
    varies_notes = _varies_notes(connection, client_id)
    facts = _current_facts(connection, client_id)
    grouped, ungrouped, discretionary = _conviction_counts(connection, client_id)

    each, _, _ = _conviction_counts(connection, client_id, grouping=False)

    sql = """
        -- restitution_owed is deliberately not read: the Catala spec models
        -- only a fine or fee that is a penalty for the conviction, and whether
        -- outstanding restitution bars discharge is an open legal question.
        SELECT ch.id, ch.degree, ch.outcome, ch.raw_statute_code,
               ch.final_discharge_date, ch.money_owed,
               ca.case_category, ca.id AS case_id
        FROM charges ch JOIN cases ca ON ca.id = ch.case_id
        WHERE ca.client_id = ?
    """
    params: list[Any] = [client_id]
    if case_id is not None:
        sql += " AND ca.id = ?"
        params.append(case_id)
    sql += " ORDER BY ca.id, ch.count_number, ch.id"
    rows = connection.execute(sql, tuple(params)).fetchall()

    # R.C. 2921.43 is a record-level trigger for the 7-year sealing rule.
    record_has_2921_43 = any(
        "rc_2921_43" in flags.get(int(row["id"]), {}) for row in rows
    )

    case_outcomes: dict[int, list[tuple[int, str]]] = {}
    for row in rows:
        case_outcomes.setdefault(int(row["case_id"]), []).append(
            (int(row["id"]), row["outcome"])
        )

    def case_has_conviction(row: sqlite3.Row) -> Optional[bool]:
        others = {
            outcome
            for other_id, outcome in case_outcomes[int(row["case_id"])]
            if other_id != int(row["id"])
        }
        if "convicted" in others:
            return True
        return False if others <= NON_CONVICTION_OUTCOMES else None

    out: list[tuple[EligibilityInputs, Optional[EligibilityInputs]]] = []
    for row in rows:
        counted = grouped if row["outcome"] == "convicted" else each
        charge_id = int(row["id"])
        chapter, section, subsection = split_statute_code(row["raw_statute_code"])
        charge_flags = flags.get(charge_id, {})

        # A reviewer-entered degree outranks everything else. The law team's
        # recommendation on the seven variable-degree statutes is to read the
        # degree off the judgment of conviction, where the court has already
        # fixed it, rather than have the tool reconstruct it from property
        # values, drug quantities or prior-offence enhancements. An attorney
        # reading that judgment is a better authority than a scraped docket
        # token, so this wins even where the docket printed something; the
        # source is recorded as 'reviewer' so the override is visible.
        #
        # Otherwise the docket is the first authority. Where it did not print
        # one, fall back to the degree the statute itself fixes. That is not
        # guesswork: it is ruleset data an attorney has signed off on, and it
        # is recorded as derived so nobody mistakes it for what the court
        # printed. Without this, every charge on a docket that omits the F/M
        # token is unassessable, because degree sets both the (A)(1) exclusions
        # and the (B)(1) waiting period.
        degree = row["degree"]
        degree_source: Optional[str] = None if degree in (None, "unknown") else "docket"
        degree_citation: Optional[str] = None
        degree_note: Optional[str] = None

        reviewed_degree = _lookup_fact_text(
            facts, "degree", charge_id, charge_only=True
        )
        if reviewed_degree in DEGREE_MAP:
            degree = reviewed_degree
            degree_source = "reviewer"

        if degree in (None, "unknown") and charge_id in varies_notes:
            # The statute was read and fixes no degree. Distinct from a statute
            # nobody has looked at yet, which leaves all three of these None.
            degree_source = "ruleset_varies"
            degree_citation, degree_note = varies_notes[charge_id]
        if degree in (None, "unknown") and charge_id in statutory_degrees:
            derived, degree_citation = statutory_degrees[charge_id]
            # 'unclassified' is a real classification but not a usable degree:
            # it cannot index DEGREE_MAP or a waiting period, so the charge
            # still needs review. Recording it keeps the fact rather than
            # inventing a degree for it.
            if derived in DEGREE_MAP:
                degree = derived
                degree_source = "ruleset"
            else:
                degree_source = "ruleset_unclassified"

        felony_degree, misdemeanor_degree = (
            DEGREE_MAP.get(degree, (None, None))
            if degree not in (None, "unknown")
            else (None, None)
        )

        sexually_oriented: Optional[bool] = None
        if "sexually_oriented" in charge_flags:
            # needs_fact_check=1 means the statute alone does not settle it; a
            # human must confirm sexual motivation or victim age (R.C. 2950.01).
            # What the reviewer is asked for is narrow on purpose: whether the
            # judgment, plea, verdict or other court document expressly
            # establishes it. Evaluating the underlying conduct against that
            # standard is an attorney's call and not a question this tool puts
            # to a paralegal. Unanswered, it stays unknown and the charge is
            # reported as needs_review.
            if charge_flags["sexually_oriented"]:
                sexually_oriented = _lookup_fact(
                    facts, "sexual_motivation", charge_id
                )
            else:
                sexually_oriented = True
        elif charge_id in mapped:
            sexually_oriented = False

        offense_of_violence: Optional[bool] = None
        if "offense_of_violence" in charge_flags:
            offense_of_violence = (felony_degree or 0) > 0
        elif charge_id in mapped:
            offense_of_violence = False

        inputs = EligibilityInputs(
            charge_id=charge_id,
            statute_chapter=chapter,
            statute_section=section,
            statute_subsection=subsection,
            felony_degree=felony_degree,
            misdemeanor_degree=misdemeanor_degree,
            degree_raw=None if degree == "unknown" else degree,
            degree_source=degree_source,
            degree_citation=degree_citation,
            degree_note=degree_note,
            is_felony_offense_of_violence=offense_of_violence,
            is_sexually_oriented_offense_under_rc_2950_01=sexually_oriented,
            # These two read off a single statute code, so they are only False
            # once that code has actually been read. An unmapped charge leaves
            # them None and (A)(1)(e) and (A)(1)(g) report CANNOT TELL instead
            # of silently passing. `charge_flags` is empty both for "mapped and
            # carries no flags" and for "never mapped", so `mapped` is what
            # separates them.
            is_theft_in_office_statute=(
                "theft_in_office" in charge_flags if charge_id in mapped else None
            ),
            is_domestic_violence_statute=(
                "domestic_violence" in charge_flags if charge_id in mapped else None
            ),
            is_protection_order_statute="protection_order_violation" in charge_flags,
            is_nonsupport_statute=(chapter == "2919" and section == "21"),
            record_includes_2921_43=record_has_2921_43,
            # Municipal-ordinance similarity is a per-case legal judgement; the
            # scraper cannot supply it. False for ORC chapters, unknown only
            # where the docket shows a municipal code we cannot classify.
            is_substantially_similar_municipal_ordinance=False,
            municipal_ordinance_similar_to_domestic_violence=_lookup_fact(
                facts, "municipal_dv_similarity", charge_id
            ),
            traffic_exception_ruled_out=_lookup_fact(
                facts, "traffic_exception", charge_id
            ),
            same_act_produced_other_disposition=_lookup_fact(
                facts, "same_act_other_disposition", charge_id
            ),
            case_has_conviction=case_has_conviction(row),
            no_bill_report_date=_lookup_fact_date(
                facts, "no_bill_report_date", charge_id
            ),
            applicant_subject_to_chapter_2950_requirements=_lookup_fact(
                facts, "registry_subject", charge_id
            ),
            registry_requirements_end_date=_lookup_fact_date(
                facts, "registry_end_date", charge_id
            ),
            victim_under_13_in_offense_circumstances=_lookup_fact(
                facts, "victim_under_13", charge_id
            ),
            outstanding_fine_or_fee_that_is_penalty_for_conviction=_nullable_bool(
                row["money_owed"]
            ),
            has_pending_criminal_charges=_lookup_fact(
                facts, "pending_charges_elsewhere", None
            ),
            final_discharge_date=_parse_date(row["final_discharge_date"]),
            current_date=current,
            felony_count=counted.felony,
            third_degree_felony_count=counted.third_degree_felony,
            total_conviction_count=counted.total,
            outcome=row["outcome"],
            case_category=row["case_category"],
            offense_mapped=charge_id in mapped,
            sexually_oriented_needs_fact_check=bool(
                charge_flags.get("sexually_oriented", 0)
            ),
        )

        alternate: Optional[EligibilityInputs] = None
        if discretionary and felony_degree == 3 and inputs.is_conviction:
            alternate = replace(
                inputs,
                felony_count=ungrouped.felony,
                third_degree_felony_count=ungrouped.third_degree_felony,
                total_conviction_count=ungrouped.total,
            )
        out.append((inputs, alternate))

    return out
