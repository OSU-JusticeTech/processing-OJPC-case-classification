"""API tests for the Processing HTTP layer (synthetic data; no live Clerk)."""

from __future__ import annotations

from unittest.mock import patch

import pytest

pytestmark = pytest.mark.usefixtures("authorized_processing_api")

from scraper.hamilton_clerk import CaseSearchResult, ParsedConviction


@pytest.fixture
def api_client(tmp_path, monkeypatch):
    db_path = tmp_path / "api-test.sqlite"
    monkeypatch.setenv("OJPC_DB_PATH", str(db_path))

    from api import server as api_server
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


def _validated_case(
    api_client, case_number: str, extra_facts=None, **charge_overrides
):
    """Search a synthetic case, then validate it with a signature.

    `extra_facts` takes (fact_name, value) pairs recorded against the charge,
    for the attorney findings that are not part of the default clean record.
    """
    with patch(
        "scraper.hamilton_clerk.search_case_by_number",
        return_value=_found_result(case_number),
    ):
        created = api_client.post(
            "/api/processing/search", json={"case_number": case_number}
        )
    case = created.json()["case"]
    charge = dict(case["charges"][0])
    charge_payload = {
        "id": charge["id"],
        "count_number": 1,
        "raw_offense_text": "THEFT",
        "raw_statute_code": "2913-02",
        "degree": "M1",
        "outcome": "convicted",
        "final_discharge_date": "2015-01-15",
        "money_owed": False,
    }
    charge_payload.update(charge_overrides)
    facts = [
        {
            "fact_name": name,
            "value": value,
            "charge_id": charge["id"],
            "status": "staff_confirmed",
        }
        for name, value in (extra_facts or ())
    ]
    response = api_client.post(
        "/api/processing/cases/validate",
        json={
            "case_id": case["id"],
            "client": {"full_name": "Synthetic Client"},
            "case": {"status": "closed", "case_category": "criminal"},
            "charges": [charge_payload],
            "facts": [
                {
                    "fact_name": "victim_under_13",
                    "value": "false",
                    "charge_id": charge["id"],
                    "status": "staff_confirmed",
                },
                {
                    "fact_name": "pending_charges_elsewhere",
                    "value": "false",
                    "charge_id": None,
                    "status": "staff_confirmed",
                },
                *facts,
            ],
            "signed_by": "Test Reviewer",
        },
    )
    return response


def test_validate_runs_eligibility_on_signature(api_client):
    """Signing the validation returns the determination in the same response."""
    response = _validated_case(api_client, "SYN-VAL-1")
    assert response.status_code == 200
    body = response.json()

    assert body["signed_by"] == "Test Reviewer"
    assert body["eligibility_error"] is None

    payload = body["eligibility"]
    assert payload is not None, "signing must produce an assessment"
    # Reproducibility: the run is recorded against the ruleset and inputs.
    assert payload["evaluation_id"] is not None
    assert len(payload["input_sha256"]) == 64
    assert payload["ruleset"]["version"]

    charges = payload["charges"]
    assert len(charges) == 1
    seal = charges[0]["default"]["seal"]
    # Every fact the gate needs was supplied, so this resolves rather than
    # deferring to a human.
    assert charges[0]["missing_facts"] == []
    assert seal["outcome"] == "likely_eligible"
    assert seal["reasons"], "an outcome must cite the rule it came from"


def test_validate_reports_statutory_bar_with_citation(api_client):
    """An excluded traffic chapter is barred, and says which provision bars it.

    The bar needs the R.C. 2953.16(B) exception ruled out first, so the
    attorney finding is posted with the rest of the facts. That also exercises
    the new fact name end to end, through the endpoint allowlist and the
    facts.fact_name CHECK.
    """
    response = _validated_case(
        api_client,
        "SYN-VAL-2",
        raw_statute_code="4511-19",
        extra_facts=[("traffic_exception", "true")],
    )
    assert response.status_code == 200
    charges = response.json()["eligibility"]["charges"]
    seal = charges[0]["default"]["seal"]

    assert seal["outcome"] == "likely_ineligible"
    assert any(
        "2953.32(A)(1)(a)" in reason["citation"] for reason in seal["reasons"]
    ), seal["reasons"]


def test_validate_defers_a_traffic_charge_until_the_exception_is_ruled_out(
    api_client,
):
    """The same charge without the attorney finding is a question, not a bar."""
    response = _validated_case(
        api_client, "SYN-VAL-2B", raw_statute_code="4511-19"
    )
    assert response.status_code == 200
    charges = response.json()["eligibility"]["charges"]
    seal = charges[0]["default"]["seal"]

    assert seal["outcome"] == "needs_review"
    assert "traffic_exception" in {
        gap["field"] for gap in charges[0]["missing_facts"]
    }


def test_validate_without_facts_defers_instead_of_guessing(api_client):
    """An unanswered fact yields needs_review, never a verdict."""
    with patch(
        "scraper.hamilton_clerk.search_case_by_number",
        return_value=_found_result("SYN-VAL-3"),
    ):
        created = api_client.post(
            "/api/processing/search", json={"case_number": "SYN-VAL-3"}
        )
    case = created.json()["case"]
    response = api_client.post(
        "/api/processing/cases/validate",
        json={
            "case_id": case["id"],
            "client": {"full_name": "Synthetic Client"},
            "case": {"status": "closed", "case_category": "criminal"},
            "charges": [
                {
                    "id": case["charges"][0]["id"],
                    "raw_statute_code": "2913-02",
                    "degree": "M1",
                    "outcome": "convicted",
                    "final_discharge_date": "2015-01-15",
                    "money_owed": False,
                }
            ],
            "facts": [],
            "signed_by": "Test Reviewer",
        },
    )
    assert response.status_code == 200
    charge = response.json()["eligibility"]["charges"][0]
    assert charge["default"]["seal"]["outcome"] == "needs_review"
    assert [m["field"] for m in charge["missing_facts"]]


def test_validate_evaluates_case_owned_by_another_client(api_client):
    """Eligibility follows the case's owner, not the session's demo client.

    Case lookup by number is not client-scoped, so the UI can open a case
    belonging to a different client — every pre-seeded case does. Scoping the
    evaluation to the session client returned an empty assessment instead.
    """
    from api import server as api_server

    with patch(
        "scraper.hamilton_clerk.search_case_by_number",
        return_value=_found_result("SYN-VAL-5"),
    ):
        created = api_client.post(
            "/api/processing/search", json={"case_number": "SYN-VAL-5"}
        )
    case = created.json()["case"]

    # Hand the case to a different client, as the seeded demo data does.
    connection = api_server._connection
    other_client = int(
        connection.execute(
            "INSERT INTO clients (full_name) VALUES ('Someone Else') RETURNING id"
        ).fetchone()[0]
    )
    connection.execute(
        "UPDATE cases SET client_id = ? WHERE id = ?", (other_client, case["id"])
    )
    connection.commit()
    assert other_client != api_server._client_id

    response = api_client.post(
        "/api/processing/cases/validate",
        json={
            "case_id": case["id"],
            "client": {"full_name": "Someone Else"},
            "case": {"status": "closed", "case_category": "criminal"},
            "charges": [
                {
                    "id": case["charges"][0]["id"],
                    "raw_statute_code": "2913-02",
                    "degree": "M1",
                    "outcome": "convicted",
                    "final_discharge_date": "2015-01-15",
                    "money_owed": False,
                }
            ],
            "facts": [
                {
                    "fact_name": "victim_under_13",
                    "value": "false",
                    "charge_id": case["charges"][0]["id"],
                    "status": "staff_confirmed",
                },
                {
                    "fact_name": "pending_charges_elsewhere",
                    "value": "false",
                    "charge_id": None,
                    "status": "staff_confirmed",
                },
            ],
            "signed_by": "Test Reviewer",
        },
    )

    assert response.status_code == 200
    payload = response.json()["eligibility"]
    assert payload["client_id"] == other_client
    assert payload["charges"], "the owning client's charges must be evaluated"
    assert payload["charges"][0]["default"]["seal"]["outcome"] == "likely_eligible"


def test_validate_rejects_unknown_fact_name(api_client):
    with patch(
        "scraper.hamilton_clerk.search_case_by_number",
        return_value=_found_result("SYN-VAL-4"),
    ):
        created = api_client.post(
            "/api/processing/search", json={"case_number": "SYN-VAL-4"}
        )
    case_id = created.json()["case"]["id"]
    response = api_client.post(
        "/api/processing/cases/validate",
        json={
            "case_id": case_id,
            "client": {},
            "case": {},
            "charges": [],
            "facts": [{"fact_name": "not_a_real_fact", "value": "true"}],
            "signed_by": "Test Reviewer",
        },
    )
    assert response.status_code == 400
    assert "not_a_real_fact" in response.json()["detail"]


def _workbook_cells(content: bytes) -> list[str]:
    from io import BytesIO

    from openpyxl import load_workbook

    sheet = load_workbook(BytesIO(content)).active
    return [
        str(cell.value)
        for row in sheet.iter_rows()
        for cell in row
        if cell.value is not None
    ]


def test_export_carries_engine_determination_not_prototype(api_client):
    """The workbook must agree with the screen, and cite its rule.

    charges.eligible is whatever the reviewer entered on the validation
    screen. The export must not read it in place of the engine, or a signed
    artifact would disagree with the determination the reviewer saw.
    """
    validated = _validated_case(api_client, "SYN-XLSX-ENG")
    assert validated.status_code == 200
    seal = validated.json()["eligibility"]["charges"][0]["default"]["seal"]
    assert seal["outcome"] == "likely_eligible"

    case_id = validated.json()["case"]["id"]
    response = api_client.post(
        "/api/processing/cases/export",
        json={"case_id": case_id, "signed_by": "Test Reviewer"},
    )
    assert response.status_code == 200
    cells = _workbook_cells(response.content)

    determination = [c for c in cells if c.startswith("Seal:")]
    assert determination, cells
    assert "No statutory bar" in determination[0]
    assert "R.C." in determination[0], "the workbook must cite its rule"
    # "Yes, seal" was the prototype's wording; it must not reappear.
    assert not any(c == "Yes, seal" for c in cells)

    # The ruleset behind the verdict is recorded, with the pending caveat.
    assert any("Ruleset 2025-10" in c for c in cells), cells
    assert any("not attorney-approved" in c for c in cells), cells


def test_export_without_evaluation_says_so(api_client):
    """An unevaluated case reports that, rather than inferring an outcome."""
    with patch(
        "scraper.hamilton_clerk.search_case_by_number",
        return_value=_found_result("SYN-XLSX-NONE"),
    ):
        created = api_client.post(
            "/api/processing/search", json={"case_number": "SYN-XLSX-NONE"}
        )
    case_id = created.json()["case"]["id"]
    response = api_client.post(
        "/api/processing/cases/export", json={"case_id": case_id}
    )
    assert response.status_code == 200
    cells = _workbook_cells(response.content)

    assert any("No eligibility evaluation recorded" in c for c in cells), cells
    assert any(c == "Not evaluated" for c in cells), cells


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
