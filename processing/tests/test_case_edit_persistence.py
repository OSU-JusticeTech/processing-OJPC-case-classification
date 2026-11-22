"""Regression: staff edits and verified facts survive reopen / Clerk refresh."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from db.ingest import case_has_staff_edits, ingest_case_search  # noqa: E402
from eligibility.seed import map_charges_to_offenses  # noqa: E402
from processing_workflow import (  # noqa: E402
    get_cases_from_db,
    save_validation,
)
from scraper.hamilton_clerk import CaseSearchResult, ParsedConviction  # noqa: E402


def _criminal_result(
    *,
    case_number: str = "SYN-EDIT-1",
    sha: str = "a" * 64,
    offense: str = "THEFT M1",
    judge: str = "SYNTHETIC JUDGE",
) -> CaseSearchResult:
    return CaseSearchResult(
        case_number=case_number,
        status="found",
        court_keys=["court[CCR]"],
        court_labels=["Common Pleas Criminal"],
        fields=[
            ("Case Number", case_number),
            ("Court", "Common Pleas Criminal"),
            ("Case Status", "Closed"),
            ("Judge", judge),
            ("Count:1", offense),
            ("Disposition", "01/15/2020 - GUILTY"),
        ],
        convictions=[
            ParsedConviction(
                count_number=1,
                raw_offense_text=offense,
                degree="M1",
                disposition_raw="01/15/2020 - GUILTY",
                disposition_date="2020-01-15",
            ),
        ],
        case_status="closed",
        case_category="criminal",
        court_name="Common Pleas Criminal",
        url=f"https://example.test/case/{case_number}",
        retrieved_at="2025-10-01T12:00:00+00:00",
        content_sha256=sha,
        raw_content=b"<html>synthetic</html>",
        parser_version="2",
        message="ok",
    )


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("OJPC_DB_PATH", str(tmp_path / "persist.sqlite"))
    monkeypatch.delenv("OJPC_REQUIRE_PUBLISHED_RULESET", raising=False)

    import api_server

    with TestClient(api_server.app) as test_client:
        yield test_client


def test_reingest_preserves_staff_charge_fields_and_ids(conn_rules):
    connection, client_id = conn_rules
    first = ingest_case_search(
        connection, client_id=client_id, result=_criminal_result()
    )
    charge_id = first.charge_ids[0]
    connection.execute(
        """
        UPDATE charges
        SET sentence = '3 years', money_owed = 0, notes = 'Staff note',
            outcome = 'convicted', final_discharge_date = '2018-01-01'
        WHERE id = ?
        """,
        (charge_id,),
    )
    connection.execute(
        """
        UPDATE cases SET judge = 'Staff Judge', status = 'pending'
        WHERE id = ?
        """,
        (first.case_id,),
    )
    connection.commit()
    assert case_has_staff_edits(connection, first.case_id) is True

    refreshed = _criminal_result(sha="b" * 64, offense="THEFT M1 UPDATED", judge="NEW JUDGE")
    second = ingest_case_search(connection, client_id=client_id, result=refreshed)

    assert second.case_id == first.case_id
    assert charge_id in second.charge_ids
    row = connection.execute(
        """
        SELECT sentence, money_owed, notes, outcome, final_discharge_date,
               raw_offense_text
        FROM charges WHERE id = ?
        """,
        (charge_id,),
    ).fetchone()
    assert row["sentence"] == "3 years"
    assert row["money_owed"] == 0
    assert row["notes"] == "Staff note"
    assert row["outcome"] == "convicted"
    assert row["final_discharge_date"] == "2018-01-01"
    # Existing count was preserved, not replaced with the scrape text.
    assert row["raw_offense_text"] == "THEFT M1"

    case = connection.execute(
        "SELECT judge, status, snapshot_id FROM cases WHERE id = ?",
        (first.case_id,),
    ).fetchone()
    assert case["judge"] == "Staff Judge"
    assert case["status"] == "pending"
    assert case["snapshot_id"] == second.snapshot_id
    assert connection.execute("SELECT COUNT(*) FROM charges").fetchone()[0] == 1


def test_reingest_without_staff_edits_still_replaces_charges(conn_rules):
    connection, client_id = conn_rules
    first = ingest_case_search(
        connection, client_id=client_id, result=_criminal_result()
    )
    connection.execute(
        "UPDATE charges SET raw_offense_text = 'STALE' WHERE id = ?",
        (first.charge_ids[0],),
    )
    connection.commit()
    second = ingest_case_search(
        connection,
        client_id=client_id,
        result=_criminal_result(sha="c" * 64, offense="RSP F5"),
    )
    assert second.case_id == first.case_id
    assert case_has_staff_edits(connection, first.case_id) is False
    rows = connection.execute(
        "SELECT raw_offense_text, sentence FROM charges WHERE case_id = ?",
        (first.case_id,),
    ).fetchall()
    assert len(rows) == 1
    assert rows[0]["raw_offense_text"] == "RSP F5"
    assert rows[0]["sentence"] is None


def test_save_and_reload_validation_and_facts(conn_rules):
    connection, client_id = conn_rules
    ingest = ingest_case_search(
        connection, client_id=client_id, result=_criminal_result()
    )
    charge_id = ingest.charge_ids[0]
    map_charges_to_offenses(connection)

    saved = save_validation(
        connection,
        case_id=ingest.case_id,
        client={
            "full_name": "Edited Client",
            "date_of_birth": "1990-01-02",
            "aliases": "Alias",
            "notes": "Client note",
        },
        case_fields={
            "court": "Hamilton County Common Pleas",
            "judge": "Edited Judge",
            "status": "closed",
            "case_category": "criminal",
        },
        charges=[
            {
                "id": charge_id,
                "count_number": 1,
                "raw_offense_text": "THEFT",
                "raw_statute_code": "2913.02",
                "degree": "M1",
                "outcome": "convicted",
                "disposition_raw": "GUILTY",
                "disposition_date": "2020-01-15",
                "sentence": "12 months",
                "final_discharge_date": "2021-01-15",
                "restitution_owed": False,
                "money_owed": False,
                "eligible": None,
                "notes": "Checked",
            }
        ],
    )
    connection.execute(
        """
        INSERT INTO facts
            (client_id, charge_id, fact_name, value, status, recorded_by)
        VALUES
            (?, NULL, 'pending_charges_elsewhere', 'false', 'staff_confirmed', 'tester'),
            (?, ?, 'victim_under_13', 'false', 'staff_confirmed', 'tester')
        """,
        (client_id, client_id, charge_id),
    )
    connection.commit()

    reloaded = get_cases_from_db(connection, "SYN-EDIT-1")[0]
    assert reloaded["client"]["full_name"] == "Edited Client"
    assert reloaded["client"]["date_of_birth"] == "1990-01-02"
    assert reloaded["judge"] == "Edited Judge"
    charge = reloaded["charges"][0]
    assert charge["id"] == charge_id
    assert charge["sentence"] == "12 months"
    assert charge["money_owed"] is False
    assert charge["notes"] == "Checked"
    assert charge.get("eligible") is None
    assert "Eligible (prototype)" not in (charge.get("notes") or "")
    assert reloaded["confirmed_facts"]["client"]["pending_charges_elsewhere"] == "false"
    assert reloaded["confirmed_facts"]["charges"][str(charge_id)]["victim_under_13"] == "false"
    assert saved["charges"][0]["sentence"] == "12 months"


def test_api_validate_then_lookup_restores_edits(client, authorized_processing_api):
    import api_server

    ingest = ingest_case_search(
        api_server._connection,
        client_id=api_server._client_id,
        result=_criminal_result(case_number="SYN-API-1"),
    )
    map_charges_to_offenses(api_server._connection)
    charge_id = ingest.charge_ids[0]

    response = client.post(
        "/api/processing/cases/validate",
        json={
            "case_id": ingest.case_id,
            "client": {
                "full_name": "API Client",
                "date_of_birth": "1988-05-05",
                "aliases": "",
                "notes": "",
            },
            "case": {
                "court": "Common Pleas Criminal",
                "judge": "API Judge",
                "status": "closed",
                "case_category": "criminal",
            },
            "charges": [
                {
                    "id": charge_id,
                    "count_number": 1,
                    "raw_offense_text": "THEFT",
                    "raw_statute_code": "2913.02",
                    "degree": "M1",
                    "outcome": "convicted",
                    "disposition_raw": "GUILTY",
                    "disposition_date": "2020-01-15",
                    "sentence": "probation",
                    "final_discharge_date": "2019-06-01",
                    "money_owed": False,
                    "restitution_owed": False,
                    "notes": "Validated",
                }
            ],
            "facts": [
                {
                    "fact_name": "pending_charges_elsewhere",
                    "value": "false",
                    "charge_id": None,
                    "status": "staff_confirmed",
                },
                {
                    "fact_name": "victim_under_13",
                    "value": "false",
                    "charge_id": charge_id,
                    "status": "staff_confirmed",
                },
            ],
            "signed_by": "Tester",
        },
    )
    assert response.status_code == 200, response.text

    lookup = client.get(
        "/api/processing/cases/lookup",
        params={"case_number": "SYN-API-1"},
    )
    assert lookup.status_code == 200
    case = lookup.json()["stored_cases"][0]
    assert case["client"]["full_name"] == "API Client"
    assert case["judge"] == "API Judge"
    assert case["charges"][0]["sentence"] == "probation"
    assert case["charges"][0]["money_owed"] is False
    assert case["confirmed_facts"]["client"]["pending_charges_elsewhere"] == "false"
    assert (
        case["confirmed_facts"]["charges"][str(charge_id)]["victim_under_13"]
        == "false"
    )


@pytest.fixture
def conn_rules():
    from db.connection import apply_schema, connect
    from eligibility import ensure_rules_ready

    connection = connect(":memory:")
    apply_schema(connection)
    ensure_rules_ready(connection)
    client_id = int(
        connection.execute(
            "INSERT INTO clients (full_name) VALUES ('Persist Client') RETURNING id"
        ).fetchone()[0]
    )
    yield connection, client_id
    connection.close()
