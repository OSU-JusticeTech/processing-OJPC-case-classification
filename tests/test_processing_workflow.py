"""Tests for shared processing workflow helpers (synthetic data only)."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from db import initialize_database, ingest_case_search  # noqa: E402
from processing_workflow import (  # noqa: E402
    assess_charge_eligibility,
    ensure_demo_client,
    export_case_chs_xlsx,
    find_cases_by_number,
    get_cases_from_db,
    list_stored_cases,
    resolve_case_for_ui,
)
from scraper.hamilton_clerk import CaseSearchResult, ParsedConviction  # noqa: E402


@pytest.fixture
def conn():
    connection = initialize_database(":memory:")
    yield connection
    connection.close()


def _criminal_result(case_number: str = "SYN-1001") -> CaseSearchResult:
    return CaseSearchResult(
        case_number=case_number,
        status="found",
        fields=[("Judge", "SYNTHETIC JUDGE"), ("Court", "Common Pleas Criminal")],
        convictions=[
            ParsedConviction(
                count_number=1,
                raw_offense_text="THEFT M1",
                degree="M1",
                disposition_raw="01/15/2020 - JUDGMENT ENTRY OF ACQUITTAL",
                disposition_date="2020-01-15",
            ),
        ],
        case_status="closed",
        case_category="criminal",
        court_name="Common Pleas Criminal",
        url="https://example.test/case",
        retrieved_at="2025-10-01T12:00:00+00:00",
        content_sha256="b" * 64,
        raw_content=b"<html>synthetic</html>",
        parser_version="2",
    )


def _civil_result(case_number: str = "SYN-CIVIL-1") -> CaseSearchResult:
    return CaseSearchResult(
        case_number=case_number,
        status="found",
        fields=[("Court", "Common Pleas Civil"), ("Case Status", "Closed")],
        convictions=[],
        case_status="closed",
        case_category="civil",
        court_name="Common Pleas Civil",
        url="https://example.test/civil",
        retrieved_at="2025-10-01T12:00:00+00:00",
        content_sha256="c" * 64,
        raw_content=b"<html>civil</html>",
        parser_version="2",
    )


def test_ensure_demo_client_reuses_same_row(conn):
    first = ensure_demo_client(conn)
    second = ensure_demo_client(conn)
    assert first == second
    count = conn.execute("SELECT COUNT(*) FROM clients").fetchone()[0]
    assert count == 1


def test_get_cases_from_db_serializes_criminal_charges(conn):
    client_id = ensure_demo_client(conn)
    ingest_case_search(conn, client_id=client_id, result=_criminal_result())
    records = get_cases_from_db(conn, "SYN-1001")
    assert len(records) == 1
    assert records[0]["charges_applicable"] is True
    assert len(records[0]["charges"]) == 1
    assert records[0]["charges"][0]["outcome"] == "acquitted"


def test_civil_case_has_no_charges_in_serialized_view(conn):
    client_id = ensure_demo_client(conn)
    ingest_case_search(conn, client_id=client_id, result=_civil_result())
    records = get_cases_from_db(conn, "SYN-CIVIL-1")
    assert len(records) == 1
    assert records[0]["case_category"] == "civil"
    assert records[0]["charges_applicable"] is False
    assert records[0]["charges"] == []
    charge_count = conn.execute("SELECT COUNT(*) FROM charges").fetchone()[0]
    assert charge_count == 0


def test_reingest_does_not_duplicate_case_row(conn):
    client_id = ensure_demo_client(conn)
    first = ingest_case_search(conn, client_id=client_id, result=_criminal_result())
    second = ingest_case_search(conn, client_id=client_id, result=_criminal_result())
    assert first.created_case is True
    assert second.created_case is False
    assert first.case_id == second.case_id
    assert len(find_cases_by_number(conn, "SYN-1001")) == 1
    snapshots = conn.execute("SELECT COUNT(*) FROM snapshots").fetchone()[0]
    assert snapshots == 2
    listed = list_stored_cases(conn)
    assert len(listed) == 1


def test_resolve_loads_stored_without_rescrape(conn, monkeypatch):
    client_id = ensure_demo_client(conn)
    ingest_case_search(conn, client_id=client_id, result=_criminal_result())

    def boom(*_args, **_kwargs):
        raise AssertionError("Clerk should not be contacted for a stored case")

    monkeypatch.setattr(
        "processing_workflow.search_and_store",
        boom,
    )
    payload = resolve_case_for_ui(
        conn, client_id=client_id, case_number="SYN-1001"
    )
    assert payload["source"] == "database"
    assert payload["was_already_stored"] is True
    assert payload["case"]["case_number"] == "SYN-1001"


def test_prototype_eligibility_for_dismissed_charge():
    result = assess_charge_eligibility(
        {"outcome": "dismissed", "raw_offense_text": "THEFT", "degree": "M1"}
    )
    assert result["eligible"] is True
    assert result["engine"] == "prototype_v1"
    assert result["steps"]


def test_export_chs_bytes(conn):
    client_id = ensure_demo_client(conn)
    ingest = ingest_case_search(conn, client_id=client_id, result=_criminal_result())
    content = export_case_chs_xlsx(conn, case_id=ingest.case_id, signed_by="Tester")
    assert content[:2] == b"PK"
