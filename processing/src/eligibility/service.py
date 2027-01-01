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

from db.connection import apply_rules_schema, has_rules_schema, read_snapshot

from .inputs import EligibilityInputs
from .loader import load_charge_inputs, load_waiting_periods
from .overrides import attach_overrides_to_payload
from .rule_requests import active_holds, apply_holds, find_held, settle
from .rules import Determination, Outcome, evaluate
from .seed import map_charges_to_offenses, seed_ruleset

ENGINE_VERSION = "python-mirror-0.2"


def _tri_label(value: Optional[bool]) -> str:
    if value is True:
        return "Yes"
    if value is False:
        return "No"
    return "Unknown"


def _non_conviction_facts(
    inputs: EligibilityInputs, statute: Optional[str]
) -> list[dict[str, Any]]:
    """The facts R.C. 2953.33 turns on. No discharge date or unpaid fines."""

    def fact(label: str, value: Any, citation: Optional[str] = None) -> dict[str, Any]:
        entry = {"label": label, "value": value or "Unknown"}
        return entry | ({"citation": citation} if citation else {})

    facts = [
        fact("Disposition", inputs.outcome),
        fact("Statute", f"R.C. {statute}" if statute else None, "R.C. 2953.33(C)(1)"),
        fact(
            "Degree",
            inputs.degree_raw,
            inputs.degree_citation or "R.C. 2953.33(C)(1)(e), (g)",
        ),
        fact("Assessed as of", inputs.current_date.isoformat()),
        fact(
            "Same act produced a different disposition",
            _tri_label(inputs.same_act_produced_other_disposition),
            "R.C. 2953.61",
        ),
        fact(
            "Another charge in this case is a conviction",
            _tri_label(inputs.case_has_conviction),
            "R.C. 2953.61",
        ),
        fact(
            "Pending criminal charges",
            _tri_label(inputs.has_pending_criminal_charges),
            "R.C. 2953.33(B)(2)(b), (B)(4)",
        ),
    ]
    if inputs.outcome == "ignored":
        reported = inputs.no_bill_report_date
        facts.append(
            fact(
                "No bill reported to the court",
                reported.isoformat() if reported else None,
                "R.C. 2953.33(A)(2)",
            )
        )
    # The offence only matters to the (C)(1) expungement list.
    if inputs.outcome != "acquitted":
        facts += [
            fact(
                "Felony offence of violence",
                _tri_label(inputs.is_felony_offense_of_violence),
                "R.C. 2953.33(C)(1)(b)",
            ),
            fact(
                "Sexually oriented offence (R.C. 2950.01)",
                _tri_label(inputs.is_sexually_oriented_offense_under_rc_2950_01),
                "R.C. 2953.33(C)(1)(c)",
            ),
            fact(
                "Subject to Chapter 2950 registration",
                _tri_label(inputs.applicant_subject_to_chapter_2950_requirements),
                "R.C. 2953.33(C)(1)(c)",
            ),
            fact(
                "Victim under 13 in offence circumstances",
                _tri_label(inputs.victim_under_13_in_offense_circumstances),
                "R.C. 2953.33(C)(1)(d)",
            ),
        ]
        if inputs.felony_degree == 3:
            counts = inputs.felony_count, inputs.total_conviction_count
            facts.append(
                fact(
                    "Convictions on the record",
                    None
                    if None in counts
                    else f"{counts[1]} in total, {counts[0]} of them felonies",
                    "R.C. 2953.33(C)(1)(g)",
                )
            )
    return facts


def facts_used_from_inputs(inputs: EligibilityInputs) -> list[dict[str, Any]]:
    """Human-readable facts the engine used for this charge (for transparency UI)."""
    statute = None
    if inputs.statute_chapter and inputs.statute_section:
        statute = (
            f"{inputs.statute_chapter}.{inputs.statute_section}"
            f"{inputs.statute_subsection or ''}"
        )

    if not inputs.is_conviction:
        return _non_conviction_facts(inputs, statute)

    facts: list[dict[str, Any]] = [
        {"label": "Disposition", "value": inputs.outcome or "Unknown"},
        {
            "label": "Statute",
            "value": f"R.C. {statute}" if statute else "Unknown",
            "citation": "R.C. 2953.32(A)(1)",
        },
        {
            "label": "Degree",
            "value": inputs.degree_raw or "Unknown",
            "citation": inputs.degree_citation or "R.C. 2953.32(A)(1), (B)(1)",
        },
        {
            "label": "Final discharge date",
            "value": (
                inputs.final_discharge_date.isoformat()
                if inputs.final_discharge_date
                else "Unknown"
            ),
            "citation": "R.C. 2953.32(B)(1)",
        },
        {
            "label": "Assessed as of",
            "value": inputs.current_date.isoformat(),
        },
        {
            "label": "Felony offence of violence",
            "value": _tri_label(inputs.is_felony_offense_of_violence),
            "citation": "R.C. 2901.01",
        },
        {
            "label": "Sexually oriented offence (R.C. 2950.01)",
            "value": _tri_label(inputs.is_sexually_oriented_offense_under_rc_2950_01),
            "citation": "R.C. 2950.01",
        },
        {
            "label": "Subject to Chapter 2950 registration",
            "value": _tri_label(inputs.applicant_subject_to_chapter_2950_requirements),
            "citation": "R.C. 2953.32(A)(1)(c), (B)(1)(a)(iv)",
        },
        {
            "label": "Victim under 13 in offence circumstances",
            "value": _tri_label(inputs.victim_under_13_in_offense_circumstances),
            "citation": "R.C. 2953.32(A)(1)(d)",
        },
        {
            "label": "Outstanding sentence-related fine or fee",
            "value": _tri_label(
                inputs.outstanding_fine_or_fee_that_is_penalty_for_conviction
            ),
            "citation": "R.C. 2953.32(B)(1)",
        },
        {
            "label": "Pending criminal charges",
            "value": _tri_label(inputs.has_pending_criminal_charges),
            "citation": "R.C. 2953.32(D)(1)(b), (D)(2)",
        },
    ]

    if inputs.domestic_violence_statute:
        facts.append(
            {
                "label": "Domestic violence statute (R.C. 2919.25)",
                "value": "Yes",
                "citation": "R.C. 2953.32(A)(1)(g)",
            }
        )
    if inputs.theft_in_office:
        facts.append(
            {
                "label": "Theft in office (R.C. 2921.41)",
                "value": "Yes",
                "citation": "R.C. 2953.32(A)(1)(e)",
            }
        )
    if inputs.municipal_dv_similarity is not None:
        facts.append(
            {
                "label": "Municipal ordinance similar to R.C. 2919.25",
                "value": _tri_label(
                    inputs.municipal_dv_similarity
                ),
                "citation": "R.C. 2953.32(A)(1)(g)",
            }
        )
    # Shown whenever (A)(1)(a) catches the charge, unresolved included: the
    # whole point of the exception is that a caught charge is not yet barred.
    if inputs.excluded_traffic_chapter or inputs.is_substantially_similar_municipal_ordinance:
        facts.append(
            {
                "label": "R.C. 2953.16(B) traffic exception ruled out",
                "value": _tri_label(inputs.traffic_exception_ruled_out),
                "citation": "R.C. 2953.32(A)(1)(a); R.C. 2953.16(B)",
            }
        )
    if inputs.record_includes_2921_43:
        facts.append(
            {
                "label": "Record includes R.C. 2921.43 conviction",
                "value": "Yes",
                "citation": "R.C. 2953.32(B)(1)(a)(iii)",
            }
        )
    if inputs.felony_degree == 3 or (
        inputs.felony_count is not None and inputs.felony_count > 0
    ):
        facts.append(
            {
                "label": "Felony conviction count (after R.C. 2953.32(A)(3))",
                "value": (
                    str(inputs.felony_count)
                    if inputs.felony_count is not None
                    else "Unknown"
                ),
                "citation": "R.C. 2953.32(A)(1)(h); R.C. 2953.32(A)(3)",
            }
        )
        facts.append(
            {
                "label": "Third-degree felony count",
                "value": (
                    str(inputs.third_degree_felony_count)
                    if inputs.third_degree_felony_count is not None
                    else "Unknown"
                ),
                "citation": "R.C. 2953.32(A)(1)(h)",
            }
        )
    if inputs.registry_requirements_end_date is not None:
        facts.append(
            {
                "label": "Chapter 2950 requirements end date",
                "value": inputs.registry_requirements_end_date.isoformat(),
                "citation": "R.C. 2953.32(B)(1)(a)(iv)",
            }
        )
    if inputs.degree_source:
        facts.append(
            {
                "label": "Degree source",
                "value": inputs.degree_source.replace("_", " "),
                "citation": inputs.degree_citation,
            }
        )

    return facts

# The Catala spec this engine mirrors. Recorded alongside results so a later
# differential run can say which spec revision an answer came from.
SPEC_PATH = "processing/src/decision_logic/ohio_record_eligibility.catala_en"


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
    in_force_on: Optional[str] = None,
    version: Optional[str] = None,
    require_published: bool = True,
) -> dict[str, Any]:
    """Choose the ruleset to evaluate against.

    Eligibility is assessed under the law currently in force, not the law as it
    stood when the offence was committed or the conviction entered. So the
    ruleset is selected by today's date by default, and NOT by the caller's
    as_of_date: that date moves the waiting-period clock, which is a separate
    question from which rules apply. Conflating the two meant asking "had the
    clock run by 2020?" was refused for want of a 2020-era ruleset, when the
    question is really about today's rules applied to a past date.

    `in_force_on` overrides the date the ruleset is chosen for, and `version`
    pins an exact one. Both exist to reproduce a past evaluation: an answer
    already given to an attorney has to stay reproducible against the rules
    that produced it, which is what `evaluations.ruleset_id` records.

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
    if not version:
        # Only constrain by effective window when not pinning a version, so a
        # pinned version can still be loaded after it has been superseded.
        on = in_force_on or date.today().isoformat()
        clauses.append("date(effective_from) <= date(?)")
        params.append(on)
        clauses.append("(effective_to IS NULL OR date(effective_to) >= date(?))")
        params.append(on)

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
    holds: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    """Evaluate every charge for a client and return a UI-ready payload.

    `as_of_date` is the date eligibility is assessed *for* - it drives the
    waiting-period arithmetic and nothing else. The rules applied are always
    those currently in force, unless `ruleset_version` pins an earlier one to
    reproduce a past evaluation.

    Results that go through a rule somebody has asked to change come back on
    hold, without the engine's answer: see rule_requests. `holds` replaces the
    requests now in force; pass an empty list to read the engine's own answer.
    What is recorded is always the engine's own answer.
    """
    as_of = as_of_date or date.today()
    # as_of only moves the waiting-period clock. Which rules apply is decided
    # by the law in force now, because eligibility is assessed under current
    # law. See select_ruleset.
    ruleset = select_ruleset(
        connection,
        version=ruleset_version,
        require_published=require_published,
    )
    if holds is None and ruleset_version is None:
        # Writes, so it has to come before the read-only snapshot.
        settle(connection, ruleset["id"])
    # One snapshot, because the inputs take several queries. A charge linked to
    # its statute between two of them would count as classified while its
    # exclusion flags were missing. Reads only: see read_snapshot.
    with read_snapshot(connection):
        if holds is None:
            holds = active_holds(connection)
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
    evaluated: list[tuple[EligibilityInputs, Determination]] = []

    for inputs, alternate in pairs:
        raw_inputs.append(asdict(inputs))
        default = evaluate(inputs, periods, scenario="default")
        determinations.append(default)
        evaluated.append((inputs, default))

        entry: dict[str, Any] = {
            "charge_id": inputs.charge_id,
            "statute": (
                f"{inputs.statute_chapter}.{inputs.statute_section}"
                f"{inputs.statute_subsection}"
                if inputs.statute_chapter
                else None
            ),
            "degree": inputs.degree_raw,
            # 'ruleset' means the degree came from the statute, not the docket.
            "degree_source": inputs.degree_source,
            "degree_citation": inputs.degree_citation,
            "degree_note": inputs.degree_note,
            "outcome": inputs.outcome,
            "missing_facts": [m.as_dict() for m in inputs.missing()],
            "facts_used": facts_used_from_inputs(inputs),
            "default": default.as_dict(),
        }

        if alternate is not None:
            clumped = evaluate(inputs, periods, scenario="clumped")
            not_clumped = evaluate(alternate, periods, scenario="not_clumped")
            determinations.extend([clumped, not_clumped])
            evaluated.extend([(inputs, clumped), (alternate, not_clumped)])
            entry["scenarios"] = {
                "clumped": clumped.as_dict(),
                "not_clumped": not_clumped.as_dict(),
            }
            entry["scenario_note"] = (
                "Related convictions were grouped on a same-proceeding basis, "
                "which the court may decline to apply. Both outcomes are shown "
                "because the felony count differs between them "
                "(R.C. 2953.32(A)(3))."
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

    payload = {
        "client_id": client_id,
        "as_of_date": as_of.isoformat(),
        "engine_version": ENGINE_VERSION,
        "spec": SPEC_PATH,
        "evaluation_id": evaluation_id,
        "input_sha256": digest,
        "ruleset": ruleset,
        "legal_validation_pending": ruleset["status"] != "published"
        or ruleset["approved_by"] is None,
        "law_basis": (
            f"Assessed under the law in force now (ruleset {ruleset['version']}, "
            f"effective {ruleset['effective_from']}), not the law as it stood "
            f"when the case ended."
        ),
        "advisory": (
            "Decision support only. The attorney makes the final legal "
            "determination; every outcome below cites the rule it came from."
        ),
        "charges": charges,
        "summary": counts,
    }
    held = find_held(
        connection, ruleset_id=ruleset["id"], evaluated=evaluated, holds=holds
    )
    return apply_holds(attach_overrides_to_payload(connection, payload), held)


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
