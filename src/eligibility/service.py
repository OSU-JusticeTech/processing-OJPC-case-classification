"""Orchestration: database in, cited determinations out.

Every run is recorded in `evaluations` / `evaluation_results` with the exact
inputs hashed, so any answer the UI showed can be reproduced later against the
ruleset that produced it. That is what makes a verdict defensible when a
statute has changed since.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from dataclasses import asdict
from datetime import date
from typing import Any, Optional

from db.connection import apply_rules_schema, has_rules_schema

from .loader import load_charge_inputs, load_waiting_periods
from .rules import Determination, Outcome, evaluate
from .seed import map_charges_to_offenses, seed_ruleset

ENGINE_VERSION = "python-mirror-0.1"

# The Catala spec this engine mirrors. Recorded alongside results so a later
# differential run can say which spec revision an answer came from.
SPEC_PATH = "src/Decision_Logic/ohio_record_eligibility.catala_en"


class RulesetUnavailable(RuntimeError):
    """No ruleset is usable for the requested date/version."""


def ensure_rules_ready(
    connection: sqlite3.Connection, *, remap_charges: bool = True
) -> int:
    """Apply the rules schema and seed the bundled ruleset if absent.

    Returns the rulesets.id. Safe to call repeatedly.
    """
    if not has_rules_schema(connection):
        apply_rules_schema(connection)
    ruleset_id = seed_ruleset(connection)
    if remap_charges:
        map_charges_to_offenses(connection)
    return ruleset_id


def select_ruleset(
    connection: sqlite3.Connection,
    *,
    as_of_date: Optional[str] = None,
    version: Optional[str] = None,
    require_published: bool = True,
) -> dict[str, Any]:
    """Choose the ruleset to evaluate against.

    `require_published` defaults to True because an unreviewed ruleset must not
    silently produce answers. Development and demos pass False, and the payload
    then carries legal_validation_pending=True so the UI can say so out loud.
    """
    clauses = ["1 = 1"]
    params: list[Any] = []
    if version:
        clauses.append("version = ?")
        params.append(version)
    if require_published:
        clauses.append("status = 'published'")
    else:
        clauses.append("status IN ('published', 'in_review')")
    if as_of_date:
        clauses.append("date(effective_from) <= date(?)")
        params.append(as_of_date)
        clauses.append("(effective_to IS NULL OR date(effective_to) >= date(?))")
        params.append(as_of_date)

    row = connection.execute(
        f"""
        SELECT id, version, status, effective_from, effective_to,
               source_citation, approved_by, approved_at, notes
        FROM rulesets WHERE {" AND ".join(clauses)}
        ORDER BY CASE status WHEN 'published' THEN 0 ELSE 1 END,
                 date(effective_from) DESC, id DESC
        LIMIT 1
        """,
        tuple(params),
    ).fetchone()

    if row is None:
        raise RulesetUnavailable(
            "No usable ruleset"
            + (f" for version {version!r}" if version else "")
            + (" with status='published'" if require_published else "")
            + "."
        )
    return {
        "id": int(row["id"]),
        "version": row["version"],
        "status": row["status"],
        "effective_from": row["effective_from"],
        "effective_to": row["effective_to"],
        "source_citation": row["source_citation"],
        "approved_by": row["approved_by"],
        "approved_at": row["approved_at"],
        "notes": row["notes"],
    }


def _input_digest(payload: list[dict[str, Any]]) -> tuple[str, str]:
    blob = json.dumps(payload, sort_keys=True, default=str, ensure_ascii=False)
    return blob, hashlib.sha256(blob.encode("utf-8")).hexdigest()


def evaluate_client(
    connection: sqlite3.Connection,
    *,
    client_id: int,
    as_of_date: Optional[date] = None,
    ruleset_version: Optional[str] = None,
    require_published: bool = True,
    case_id: Optional[int] = None,
    persist: bool = True,
    run_by: str = "api",
) -> dict[str, Any]:
    """Evaluate every charge for a client and return a UI-ready payload."""
    as_of = as_of_date or date.today()
    ruleset = select_ruleset(
        connection,
        as_of_date=as_of.isoformat(),
        version=ruleset_version,
        require_published=require_published,
    )
    periods = load_waiting_periods(connection, ruleset["id"])
    pairs = load_charge_inputs(
        connection,
        client_id=client_id,
        ruleset_id=ruleset["id"],
        as_of_date=as_of,
        case_id=case_id,
    )

    charges: list[dict[str, Any]] = []
    raw_inputs: list[dict[str, Any]] = []
    determinations: list[Determination] = []

    for inputs, alternate in pairs:
        raw_inputs.append(asdict(inputs))
        default = evaluate(inputs, periods, scenario="default")
        determinations.append(default)

        entry: dict[str, Any] = {
            "charge_id": inputs.charge_id,
            "statute": (
                f"{inputs.statute_chapter}.{inputs.statute_section}"
                f"{inputs.statute_subsection}"
                if inputs.statute_chapter
                else None
            ),
            "degree": inputs.degree_raw,
            "outcome": inputs.outcome,
            "missing_facts": [m.as_dict() for m in inputs.missing()],
            "default": default.as_dict(),
        }

        if alternate is not None:
            clumped = evaluate(inputs, periods, scenario="clumped")
            not_clumped = evaluate(alternate, periods, scenario="not_clumped")
            determinations.extend([clumped, not_clumped])
            entry["scenarios"] = {
                "clumped": clumped.as_dict(),
                "not_clumped": not_clumped.as_dict(),
            }
            entry["scenario_note"] = (
                "Related convictions were grouped on a same-proceeding basis, "
                "which the court may decline to apply. Both outcomes are shown "
                "because the felony count differs between them "
                "(R.C. 2953.32(A)(1)(i))."
            )
        charges.append(entry)

    blob, digest = _input_digest(raw_inputs)
    evaluation_id: Optional[int] = None
    if persist and charges:
        evaluation_id = _persist(
            connection,
            client_id=client_id,
            ruleset_id=ruleset["id"],
            as_of=as_of,
            blob=blob,
            digest=digest,
            determinations=determinations,
            run_by=run_by,
        )

    counts = {o.value: 0 for o in Outcome}
    for entry in charges:
        for remedy in ("seal", "expunge"):
            counts[entry["default"][remedy]["outcome"]] += 1

    return {
        "client_id": client_id,
        "as_of_date": as_of.isoformat(),
        "engine_version": ENGINE_VERSION,
        "spec": SPEC_PATH,
        "evaluation_id": evaluation_id,
        "input_sha256": digest,
        "ruleset": ruleset,
        "legal_validation_pending": ruleset["status"] != "published"
        or ruleset["approved_by"] is None,
        "advisory": (
            "Decision support only. The attorney makes the final legal "
            "determination; every outcome below cites the rule it came from."
        ),
        "charges": charges,
        "summary": counts,
    }


def _persist(
    connection: sqlite3.Connection,
    *,
    client_id: int,
    ruleset_id: int,
    as_of: date,
    blob: str,
    digest: str,
    determinations: list[Determination],
    run_by: str,
) -> int:
    evaluation_id = int(
        connection.execute(
            """
            INSERT INTO evaluations
                (client_id, ruleset_id, engine_version, as_of_date,
                 input_json, input_sha256, run_by)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            RETURNING id
            """,
            (
                client_id,
                ruleset_id,
                ENGINE_VERSION,
                as_of.isoformat(),
                blob,
                digest,
                run_by,
            ),
        ).fetchone()[0]
    )

    for determination in determinations:
        for result in (determination.seal, determination.expunge):
            connection.execute(
                """
                INSERT OR REPLACE INTO evaluation_results
                    (evaluation_id, charge_id, remedy, scenario, outcome,
                     earliest_date, reasons_json)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    evaluation_id,
                    determination.charge_id,
                    result.remedy,
                    determination.scenario,
                    result.outcome.value,
                    result.earliest_date.isoformat() if result.earliest_date else None,
                    json.dumps([r.as_dict() for r in result.reasons], ensure_ascii=False),
                ),
            )
    connection.commit()
    return evaluation_id
