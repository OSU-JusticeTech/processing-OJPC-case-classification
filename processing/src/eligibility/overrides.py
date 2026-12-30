"""Lawyer manual eligibility overrides.

Append-only rows keyed by (charge_id, remedy, scenario). The engine outcome is
never rewritten; the latest `set`/`clear` row is what the UI reads. When case
inputs change after an override (different input_sha256), the override stays
but is marked stale so it is not silently presented as current.
"""

from __future__ import annotations

import json
import sqlite3
from typing import Any, Optional

VALID_OUTCOMES = frozenset(
    {"likely_eligible", "likely_ineligible", "needs_review"}
)
VALID_REMEDIES = frozenset({"seal", "expunge"})
VALID_SCENARIOS = frozenset({"default", "clumped", "not_clumped"})


class OverrideError(ValueError):
    """Invalid override request."""


def _encode_reasons(reasons: Optional[dict[str, Any]]) -> Optional[str]:
    """Serialize the engine's reasoning for storage, or None if absent.

    Never raises: a snapshot that cannot be encoded must not stop an attorney
    recording their determination. The override is the point; the snapshot is
    provenance, and a missing one is visible as null rather than pretended.
    """
    if not reasons:
        return None
    try:
        return json.dumps(reasons, sort_keys=True, default=str)
    except (TypeError, ValueError):
        return None


def _decode_reasons(raw: Optional[str]) -> Optional[dict[str, Any]]:
    if not raw:
        return None
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return None


def ensure_overrides_table(connection: sqlite3.Connection) -> None:
    """Create the overrides table if a migrated DB somehow still lacks it."""
    from db.migrate import migrate

    migrate(connection)


def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": int(row["id"]),
        "charge_id": int(row["charge_id"]),
        "remedy": row["remedy"],
        "scenario": row["scenario"],
        "action": row["action"],
        "overridden_outcome": row["overridden_outcome"],
        "reason": row["reason"],
        "overridden_by": row["overridden_by"],
        "recorded_at": row["recorded_at"],
        "engine_outcome": row["engine_outcome"],
        "input_sha256_at_override": row["input_sha256_at_override"],
        "engine_reasons": _decode_reasons(
            row["engine_reasons_json"]
            if "engine_reasons_json" in row.keys()
            else None
        ),
    }


def latest_override(
    connection: sqlite3.Connection,
    *,
    charge_id: int,
    remedy: str,
    scenario: str = "default",
) -> Optional[dict[str, Any]]:
    row = connection.execute(
        """
        SELECT id, charge_id, remedy, scenario, action, overridden_outcome,
               reason, overridden_by, recorded_at, engine_outcome,
               input_sha256_at_override
        FROM eligibility_overrides
        WHERE charge_id = ? AND remedy = ? AND scenario = ?
        ORDER BY recorded_at DESC, id DESC
        LIMIT 1
        """,
        (charge_id, remedy, scenario),
    ).fetchone()
    return _row_to_dict(row) if row else None


def current_override(
    connection: sqlite3.Connection,
    *,
    charge_id: int,
    remedy: str,
    scenario: str = "default",
    current_input_sha256: Optional[str] = None,
    current_engine_outcome: Optional[str] = None,
) -> Optional[dict[str, Any]]:
    """Active override for this key, or None if cleared / never set."""
    latest = latest_override(
        connection, charge_id=charge_id, remedy=remedy, scenario=scenario
    )
    if latest is None or latest["action"] == "clear":
        return None

    stale = False
    stale_reasons: list[str] = []
    if (
        current_input_sha256
        and latest.get("input_sha256_at_override")
        and latest["input_sha256_at_override"] != current_input_sha256
    ):
        stale = True
        stale_reasons.append(
            "Case facts or evaluation inputs changed since this override was saved."
        )
    if (
        current_engine_outcome
        and latest.get("engine_outcome")
        and latest["engine_outcome"] != current_engine_outcome
    ):
        stale = True
        stale_reasons.append(
            "The automatic engine outcome has changed since this override was saved."
        )

    return {
        "active": True,
        "overridden_outcome": latest["overridden_outcome"],
        "reason": latest["reason"],
        "overridden_by": latest["overridden_by"],
        "overridden_at": latest["recorded_at"],
        "engine_outcome_at_override": latest["engine_outcome"],
        "input_sha256_at_override": latest["input_sha256_at_override"],
        # What the engine had concluded, and why, at the moment it was
        # overruled. None for rows written before the column existed.
        "engine_reasons_at_override": latest.get("engine_reasons"),
        "stale": stale,
        "stale_reason": " ".join(stale_reasons) if stale_reasons else None,
        "id": latest["id"],
    }


def set_override(
    connection: sqlite3.Connection,
    *,
    charge_id: int,
    remedy: str,
    scenario: str,
    overridden_outcome: str,
    reason: str,
    overridden_by: str,
    overridden_by_account: Optional[str] = None,
    engine_outcome: str,
    input_sha256: Optional[str] = None,
    engine_reasons: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    if remedy not in VALID_REMEDIES:
        raise OverrideError(f"Invalid remedy {remedy!r}.")
    if scenario not in VALID_SCENARIOS:
        raise OverrideError(f"Invalid scenario {scenario!r}.")
    if overridden_outcome not in VALID_OUTCOMES:
        raise OverrideError(f"Invalid overridden_outcome {overridden_outcome!r}.")
    if engine_outcome not in VALID_OUTCOMES:
        raise OverrideError(f"Invalid engine_outcome {engine_outcome!r}.")
    cleaned = (reason or "").strip()
    if len(cleaned) < 3:
        raise OverrideError("A reason of at least 3 characters is required.")
    who = (overridden_by or "").strip()
    if not who:
        raise OverrideError("overridden_by is required.")

    owns = connection.execute(
        "SELECT 1 FROM charges WHERE id = ?", (charge_id,)
    ).fetchone()
    if owns is None:
        raise OverrideError(f"No charge {charge_id}.")

    ensure_overrides_table(connection)
    connection.execute(
        """
        INSERT INTO eligibility_overrides
            (charge_id, remedy, scenario, action, overridden_outcome, reason,
             overridden_by, engine_outcome, input_sha256_at_override,
             engine_reasons_json, overridden_by_account)
        VALUES (?, ?, ?, 'set', ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            charge_id,
            remedy,
            scenario,
            overridden_outcome,
            cleaned,
            who,
            engine_outcome,
            input_sha256,
            _encode_reasons(engine_reasons),
            overridden_by_account,
        ),
    )
    connection.commit()
    return current_override(
        connection,
        charge_id=charge_id,
        remedy=remedy,
        scenario=scenario,
        current_input_sha256=input_sha256,
        current_engine_outcome=engine_outcome,
    ) or {}


def clear_override(
    connection: sqlite3.Connection,
    *,
    charge_id: int,
    remedy: str,
    scenario: str,
    reason: str,
    overridden_by: str,
    overridden_by_account: Optional[str] = None,
    engine_outcome: str,
    input_sha256: Optional[str] = None,
) -> None:
    if remedy not in VALID_REMEDIES:
        raise OverrideError(f"Invalid remedy {remedy!r}.")
    if scenario not in VALID_SCENARIOS:
        raise OverrideError(f"Invalid scenario {scenario!r}.")
    if engine_outcome not in VALID_OUTCOMES:
        raise OverrideError(f"Invalid engine_outcome {engine_outcome!r}.")
    cleaned = (reason or "").strip() or "Override removed; return to automatic result."
    who = (overridden_by or "").strip()
    if not who:
        raise OverrideError("overridden_by is required.")

    active = current_override(
        connection, charge_id=charge_id, remedy=remedy, scenario=scenario
    )
    if active is None:
        raise OverrideError("No active override to remove.")

    ensure_overrides_table(connection)
    connection.execute(
        """
        INSERT INTO eligibility_overrides
            (charge_id, remedy, scenario, action, overridden_outcome, reason,
             overridden_by, engine_outcome, input_sha256_at_override,
             overridden_by_account)
        VALUES (?, ?, ?, 'clear', NULL, ?, ?, ?, ?, ?)
        """,
        (
            charge_id,
            remedy,
            scenario,
            cleaned,
            who,
            engine_outcome,
            input_sha256,
            overridden_by_account,
        ),
    )
    connection.commit()


def attach_overrides_to_payload(
    connection: sqlite3.Connection,
    payload: dict[str, Any],
) -> dict[str, Any]:
    """Merge current overrides onto each remedy result in an evaluate_client payload.

    Leaves `outcome` as the automatic engine result. Adds `override` and
    `effective_outcome` (override when active, else engine).
    """
    ensure_overrides_table(connection)
    digest = payload.get("input_sha256")
    summary = {k: 0 for k in ("likely_eligible", "likely_ineligible", "needs_review")}
    any_active = False

    for entry in payload.get("charges") or []:
        charge_id = entry.get("charge_id")
        if charge_id is None:
            continue

        def _annotate(determination: dict[str, Any], *, count: bool) -> None:
            nonlocal any_active
            scenario = determination.get("scenario") or "default"
            for remedy in ("seal", "expunge"):
                result = determination.get(remedy)
                if not isinstance(result, dict):
                    continue
                engine_outcome = result.get("outcome")
                override = current_override(
                    connection,
                    charge_id=int(charge_id),
                    remedy=remedy,
                    scenario=scenario,
                    current_input_sha256=digest,
                    current_engine_outcome=engine_outcome,
                )
                result["override"] = override
                effective = (
                    override["overridden_outcome"]
                    if override and override.get("overridden_outcome")
                    else engine_outcome
                )
                result["effective_outcome"] = effective
                if override:
                    any_active = True
                if count and effective in summary:
                    summary[effective] += 1

        if isinstance(entry.get("default"), dict):
            _annotate(entry["default"], count=True)
        scenarios = entry.get("scenarios")
        if isinstance(scenarios, dict):
            for key in ("clumped", "not_clumped"):
                if isinstance(scenarios.get(key), dict):
                    _annotate(scenarios[key], count=False)

    if any_active:
        payload["summary"] = summary
        payload["summary_includes_overrides"] = True
    return payload
