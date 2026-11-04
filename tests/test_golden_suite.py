"""The golden suite: fixed case records against expected eligibility outcomes.

Every fixture in tests/golden/cases/ is a synthetic client record paired with
the determination the tool is expected to produce, verdict and explanation
both. See tests/golden/README.md for the rules, the important one being that
an expected outcome is never edited to make a failing test pass.

Two things are pinned in every fixture, and the suite is worthless without
them:

`as_of_date` pins the date eligibility is assessed for. Waiting periods are
arithmetic on that date, so a suite that used today's date would change its
own answers as time passed. A case expected to be inside its waiting period
would quietly become eligible one day and the suite would still be green,
having stopped testing the thing it was written for.

`ruleset_version` pins the rules applied. A new ruleset must not silently
move an answer that an attorney has already been shown; it has to show up as
a failure here first, which is what makes the diff on these files the audit
trail the README describes.

What this suite does and does not prove: it proves the engine still answers
the way it answered when each expectation was written, and that each answer
carries the citations it is supposed to carry. It does not prove the answers
are legally correct. Correctness is the legal-validation layer, and every
fixture records its own validation status in `legal_validation`. None are
attorney-confirmed yet.
"""

from __future__ import annotations

import json
import sqlite3
import sys
from pathlib import Path
from typing import Any

import pytest

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from db.connection import apply_rules_schema, apply_schema  # noqa: E402
from eligibility.seed import map_charges_to_offenses, seed_ruleset  # noqa: E402
from eligibility.service import evaluate_client  # noqa: E402

CASE_DIR = Path(__file__).parent / "golden" / "cases"


def _fixtures() -> list[Path]:
    return sorted(CASE_DIR.glob("*.json"))


def _load(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def _build_record(
    connection: sqlite3.Connection, fixture: dict[str, Any]
) -> tuple[int, dict[str, int]]:
    """Insert one fixture's client, cases, charges and facts.

    Returns the client id and the fixture's charge labels mapped to the rowids
    they were given, so expectations never depend on autoincrement values.
    """
    client_id = int(
        connection.execute(
            "INSERT INTO clients (full_name, date_of_birth) VALUES (?, ?) RETURNING id",
            (fixture["client"]["full_name"], fixture["client"].get("date_of_birth")),
        ).fetchone()[0]
    )

    charge_ids: dict[str, int] = {}
    for case in fixture["cases"]:
        case_id = int(
            connection.execute(
                """
                INSERT INTO cases
                    (client_id, court, case_number, status, case_category)
                VALUES (?, ?, ?, ?, ?) RETURNING id
                """,
                (
                    client_id,
                    case.get("court", "Hamilton County Common Pleas"),
                    case["case_number"],
                    case.get("status", "closed"),
                    case.get("case_category", "criminal"),
                ),
            ).fetchone()[0]
        )
        for charge in case["charges"]:
            charge_ids[charge["key"]] = int(
                connection.execute(
                    """
                    INSERT INTO charges
                        (case_id, count_number, raw_offense_text, raw_statute_code,
                         degree, outcome, disposition_date, final_discharge_date,
                         money_owed, restitution_owed)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id
                    """,
                    (
                        case_id,
                        charge.get("count_number"),
                        charge.get("raw_offense_text", charge["statute"]),
                        charge["statute"],
                        charge.get("degree"),
                        charge.get("outcome", "convicted"),
                        charge.get("disposition_date"),
                        charge.get("final_discharge_date"),
                        charge.get("money_owed", 0),
                        charge.get("restitution_owed"),
                    ),
                ).fetchone()[0]
            )

    for fact in fixture.get("facts", []):
        connection.execute(
            """
            INSERT INTO facts
                (client_id, charge_id, fact_name, value, status, source_note,
                 recorded_by)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                client_id,
                charge_ids[fact["charge"]] if fact.get("charge") else None,
                fact["fact_name"],
                fact.get("value"),
                fact.get("status", "staff_confirmed"),
                "golden fixture",
                "golden-suite",
            ),
        )

    connection.commit()
    return client_id, charge_ids


def _evaluate(fixture: dict[str, Any], tmp_path: Path) -> dict[str, Any]:
    """Run one fixture through the engine, pinned to its date and ruleset."""
    from datetime import date

    connection = sqlite3.connect(tmp_path / "golden.sqlite")
    connection.row_factory = sqlite3.Row
    apply_schema(connection)
    apply_rules_schema(connection)
    seed_ruleset(connection)

    client_id, charge_ids = _build_record(connection, fixture)
    map_charges_to_offenses(connection)

    payload = evaluate_client(
        connection,
        client_id=client_id,
        as_of_date=date.fromisoformat(fixture["as_of_date"]),
        ruleset_version=fixture["ruleset_version"],
        require_published=False,
        persist=False,
    )
    # Re-key by charge_id rather than by position, so a failure names a charge
    # a human recognises and the pairing cannot silently shift if the loader's
    # ordering ever changes.
    by_id = {entry["charge_id"]: entry for entry in payload["charges"]}
    by_key = {key: by_id[rowid] for key, rowid in charge_ids.items()}
    assert len(by_key) == len(payload["charges"]), (
        "every charge in the record must be accounted for by a fixture label"
    )
    connection.close()
    return {"payload": payload, "by_key": by_key}


@pytest.mark.parametrize(
    "fixture_path", _fixtures(), ids=lambda p: p.stem
)
def test_golden_case(fixture_path: Path, tmp_path: Path):
    fixture = _load(fixture_path)
    result = _evaluate(fixture, tmp_path)

    # The ruleset the answer came from is part of the answer.
    assert result["payload"]["ruleset"]["version"] == fixture["ruleset_version"]
    assert result["payload"]["as_of_date"] == fixture["as_of_date"]

    for key, expected in fixture["expected"].items():
        entry = result["by_key"][key]

        if "missing_facts" in expected:
            actual_gaps = sorted(g["field"] for g in entry["missing_facts"])
            assert actual_gaps == sorted(expected["missing_facts"]), (
                f"{fixture_path.stem}/{key}: outstanding questions changed"
            )

        if "degree" in expected:
            assert entry["degree"] == expected["degree"], (
                f"{fixture_path.stem}/{key}: degree changed"
            )
        if "degree_source" in expected:
            assert entry["degree_source"] == expected["degree_source"], (
                f"{fixture_path.stem}/{key}: where the degree came from changed"
            )

        for remedy in ("seal", "expunge"):
            if remedy not in expected:
                continue
            want = expected[remedy]
            got = entry["default"][remedy]

            assert got["outcome"] == want["outcome"], (
                f"{fixture_path.stem}/{key}/{remedy}: verdict changed from "
                f"{want['outcome']!r} to {got['outcome']!r}"
            )
            # Required, not defaulted. Letting an omitted key mean "expect
            # None" is how an expectation goes quietly vacuous: a fixture that
            # forgot the date would pass while asserting nothing about it.
            # test_every_expectation_states_an_earliest_date enforces presence.
            assert got["earliest_date"] == want["earliest_date"], (
                f"{fixture_path.stem}/{key}/{remedy}: earliest date changed from "
                f"{want['earliest_date']!r} to {got['earliest_date']!r}"
            )

            # The explanation is checked, not just the verdict. An answer an
            # attorney cannot check is an answer they cannot use.
            codes = {r["code"] for r in got["reasons"]}
            for code in want.get("reason_codes", []):
                assert code in codes, (
                    f"{fixture_path.stem}/{key}/{remedy}: expected reason "
                    f"{code!r}, got {sorted(codes)}"
                )
            for code in want.get("reason_codes_absent", []):
                assert code not in codes, (
                    f"{fixture_path.stem}/{key}/{remedy}: reason {code!r} "
                    "fired and should not have"
                )
            citations = {r["citation"] for r in got["reasons"]}
            for citation in want.get("citations", []):
                assert citation in citations, (
                    f"{fixture_path.stem}/{key}/{remedy}: expected citation "
                    f"{citation!r}, got {sorted(citations)}"
                )


def test_the_suite_is_not_empty():
    """A required status check that passes vacuously is worse than no check."""
    assert _fixtures(), "tests/golden/cases/ has no fixtures"


@pytest.mark.parametrize("fixture_path", _fixtures(), ids=lambda p: p.stem)
def test_every_fixture_declares_its_legal_validation_status(fixture_path: Path):
    """No fixture may imply attorney sign-off it does not have.

    A green suite proves the engine agrees with what we encoded, nothing more.
    Recording that per fixture is what keeps the distinction visible when
    someone reads a passing run as legal confirmation.
    """
    fixture = _load(fixture_path)
    validation = fixture["legal_validation"]
    assert "confirmed_by" in validation
    assert "derivation" in validation and validation["derivation"].strip()


@pytest.mark.parametrize("fixture_path", _fixtures(), ids=lambda p: p.stem)
def test_every_expectation_states_an_earliest_date(fixture_path: Path):
    """An omitted date must not read as "expect none".

    The earliest date is half the answer for anything inside a waiting period,
    and it is the field that separates "not yet eligible" from "barred". A
    fixture that leaves it out would assert nothing about it and still pass.
    """
    fixture = _load(fixture_path)
    for key, expected in fixture["expected"].items():
        for remedy in ("seal", "expunge"):
            if remedy not in expected:
                continue
            assert "outcome" in expected[remedy], f"{key}/{remedy}: no outcome"
            assert "earliest_date" in expected[remedy], (
                f"{key}/{remedy}: expectation does not state an earliest_date. "
                "Write it explicitly, null included."
            )


@pytest.mark.parametrize("fixture_path", _fixtures(), ids=lambda p: p.stem)
def test_every_remedy_outcome_carries_a_citation(fixture_path: Path, tmp_path: Path):
    """Every determination explains itself, whatever the verdict."""
    fixture = _load(fixture_path)
    result = _evaluate(fixture, tmp_path)
    for key, entry in result["by_key"].items():
        for remedy in ("seal", "expunge"):
            reasons = entry["default"][remedy]["reasons"]
            assert reasons, f"{fixture_path.stem}/{key}/{remedy}: no reason given"
            for reason in reasons:
                assert reason["citation"], (
                    f"{fixture_path.stem}/{key}/{remedy}: reason "
                    f"{reason['code']!r} has no citation"
                )
