"""API tests for the Processing HTTP layer (synthetic data; no live Clerk)."""

from __future__ import annotations

import sys
from pathlib import Path
from unittest.mock import patch

import pytest

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from scraper.hamilton_clerk import CaseSearchResult, ParsedConviction  # noqa: E402


@pytest.fixture
def api_client(tmp_path, monkeypatch):
    db_path = tmp_path / "api-test.sqlite"
    monkeypatch.setenv("OJPC_DB_PATH", str(db_path))

    import api_server
    from fastapi.testclient import TestClient

    with TestClient(api_server.app) as client:
        yield client


def _found_result(case_number: str = "SYN-API-1") -> CaseSearchResult:
    return CaseSearchResult(
        case_number=case_number,
        status="found",
        fields=[("Judge", "SYNTHETIC"), ("Court", "Common Pleas Criminal")],
        convictions=[
            ParsedConviction(
                count_number=1,
                raw_offense_text="THEFT M1",
                degree="M1",
                disposition_raw="01/15/2020 - DISMISSED",
                disposition_date="2020-01-15",
            ),
        ],
        case_status="closed",
        case_category="criminal",
        court_name="Common Pleas Criminal",
        url="https://example.test/api",
        retrieved_at="2025-10-01T12:00:00+00:00",
        content_sha256="d" * 64,
        raw_content=b"<html>api</html>",
        parser_version="2",
    )


def _civil_result(case_number: str = "SYN-CIVIL-API") -> CaseSearchResult:
    return CaseSearchResult(
        case_number=case_number,
        status="found",
        fields=[("Court", "Common Pleas Civil")],
        convictions=[],
        case_status="closed",
        case_category="civil",
        court_name="Common Pleas Civil",
        url="https://example.test/civil",
        retrieved_at="2025-10-01T12:00:00+00:00",
        content_sha256="e" * 64,
        raw_content=b"<html>civil</html>",
        parser_version="2",
    )


def test_health(api_client):
    response = api_client.get("/api/processing/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_search_stores_and_lookup_works(api_client):
    with patch(
        "scraper.hamilton_clerk.search_case_by_number",
        return_value=_found_result("SYN-API-2"),
    ):
        response = api_client.post(
            "/api/processing/search",
            json={"case_number": "SYN-API-2"},
        )

    assert response.status_code == 200
    body = response.json()
    assert body["created_case"] is True
    assert body["search"]["status"] == "found"
    assert len(body["stored_cases"]) == 1
    assert body["stored_cases"][0]["case_number"] == "SYN-API-2"

    lookup = api_client.get(
        "/api/processing/cases/lookup",
        params={"case_number": "SYN-API-2"},
    )
    assert lookup.status_code == 200
    assert lookup.json()["stored_cases"][0]["charges_applicable"] is True

    listed = api_client.get("/api/processing/cases")
    assert listed.status_code == 200
    assert any(c["case_number"] == "SYN-API-2" for c in listed.json()["cases"])


def test_civil_search_has_no_charges(api_client):
    with patch(
        "scraper.hamilton_clerk.search_case_by_number",
        return_value=_civil_result(),
    ):
        response = api_client.post(
            "/api/processing/search",
            json={"case_number": "SYN-CIVIL-API"},
        )

    assert response.status_code == 200
    body = response.json()
    assert body["search"]["case_category"] == "civil"
    assert body["search"]["charges_applicable"] is False
    assert body["stored_cases"][0]["charges"] == []


def test_lookup_missing_case_returns_404(api_client):
    response = api_client.get(
        "/api/processing/cases/lookup",
        params={"case_number": "DOES-NOT-EXIST"},
    )
    assert response.status_code == 404


def test_search_empty_case_number_rejected(api_client):
    response = api_client.post("/api/processing/search", json={"case_number": "   "})
    assert response.status_code == 400


def test_duplicate_search_updates_same_case(api_client):
    with patch(
        "scraper.hamilton_clerk.search_case_by_number",
        return_value=_found_result("SYN-DUP-1"),
    ):
        first = api_client.post(
            "/api/processing/search", json={"case_number": "SYN-DUP-1"}
        )
        second = api_client.post(
            "/api/processing/search", json={"case_number": "SYN-DUP-1"}
        )

    assert first.status_code == 200
    assert second.status_code == 200
    assert first.json()["created_case"] is True
    assert first.json()["source"] == "clerk"
    # Smart Search loads the stored case on the second request (no duplicate row).
    assert second.json()["created_case"] is False
    assert second.json()["was_already_stored"] is True
    assert second.json()["source"] == "database"

    listed = api_client.get("/api/processing/cases").json()["cases"]
    matches = [c for c in listed if c["case_number"] == "SYN-DUP-1"]
    assert len(matches) == 1


def test_export_chs_workbook(api_client):
    with patch(
        "scraper.hamilton_clerk.search_case_by_number",
        return_value=_found_result("SYN-XLSX-1"),
    ):
        created = api_client.post(
            "/api/processing/search", json={"case_number": "SYN-XLSX-1"}
        )
    case_id = created.json()["case"]["id"]
    response = api_client.post(
        "/api/processing/cases/export",
        json={"case_id": case_id, "signed_by": "Test Clerk"},
    )
    assert response.status_code == 200
    assert (
        "spreadsheetml"
        in response.headers.get("content-type", "")
    )
    assert response.content[:2] == b"PK"  # zip/xlsx magic
