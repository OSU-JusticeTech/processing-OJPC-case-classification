"""API tests for the eligibility and fact-recording endpoints.

Synthetic records only. The Clerk scraper is never called: these tests seed
the database directly and exercise the read/evaluate path.
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

pytestmark = pytest.mark.usefixtures("authorized_processing_api")
from fastapi.testclient import TestClient

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))


@pytest.fixture
def client(tmp_path, monkeypatch):
    """An app instance backed by a throwaway database file."""
    monkeypatch.setenv("OJPC_DB_PATH", str(tmp_path / "test.sqlite"))
    monkeypatch.delenv("OJPC_REQUIRE_PUBLISHED_RULESET", raising=False)

    import api_server

    with TestClient(api_server.app) as test_client:
        yield test_client


def _seed_charge(
    connection,
    client_id: int,
    *,
    case_number: str,
    statute: str,
    degree: str,
    discharge: str | None,
    money_owed: int | None = 0,
) -> int:
    case_id = int(
        connection.execute(
            """
            INSERT INTO cases (client_id, court, case_number, status, case_category)
            VALUES (?, 'Hamilton County', ?, 'closed', 'criminal') RETURNING id
            """,
            (client_id, case_number),
        ).fetchone()[0]
    )
    charge_id = int(
        connection.execute(
            """
            INSERT INTO charges
                (case_id, raw_offense_text, raw_statute_code, degree, outcome,
                 final_discharge_date, money_owed)
            VALUES (?, ?, ?, ?, 'convicted', ?, ?) RETURNING id
            """,
            (case_id, statute, statute, degree, discharge, money_owed),
        ).fetchone()[0]
    )
    connection.commit()

    from eligibility.seed import map_charges_to_offenses

    map_charges_to_offenses(connection)
    return charge_id


def test_health(client):
    assert client.get("/api/processing/health").json() == {"status": "ok"}


def test_rules_schema_is_applied_at_startup(client):
    import api_server
    from db.connection import has_rules_schema

    assert has_rules_schema(api_server._connection)


def test_eligibility_empty_record(client):
    response = client.get("/api/processing/eligibility")
    assert response.status_code == 200
    payload = response.json()
    assert payload["charges"] == []
    assert payload["ruleset"]["version"] == "2025-10"
    # The seeded ruleset is unreviewed, so the UI must be told.
    assert payload["legal_validation_pending"] is True
    assert "attorney makes the final legal determination" in payload["advisory"]


def test_eligibility_payload_includes_decision_logic_fields(client):
    """Transparency UI reads conditions, explanation, and facts_used from the API."""
    import api_server

    charge_id = _seed_charge(
        api_server._connection,
        api_server._client_id,
        case_number="B-LOGIC-1",
        statute="2913-02",
        degree="M1",
        discharge="2015-01-15",
    )
    for fact_name, charge in (
        ("pending_charges_elsewhere", None),
        ("victim_under_13", charge_id),
    ):
        assert (
            client.post(
                "/api/processing/facts",
                json={"fact_name": fact_name, "value": "false", "charge_id": charge},
            ).status_code
            == 200
        )

    payload = client.get("/api/processing/eligibility").json()
    entry = next(e for e in payload["charges"] if e["charge_id"] == charge_id)
    assert entry["facts_used"]
    assert any(f["label"] == "Disposition" for f in entry["facts_used"])
    seal = entry["default"]["seal"]
    assert seal["explanation"]
    assert seal["conditions"]
    assert {c["status"] for c in seal["conditions"]} <= {
        "passed",
        "failed",
        "unknown",
        "not_applicable",
    }
    assert seal["outcome"] == "likely_eligible"


def test_eligibility_reports_gaps_then_resolves_them(client):
    import api_server

    charge_id = _seed_charge(
        api_server._connection,
        api_server._client_id,
        case_number="B-100",
        statute="2913-02",
        degree="M1",
        discharge="2015-01-15",
    )

    first = client.get("/api/processing/eligibility").json()
    entry = next(e for e in first["charges"] if e["charge_id"] == charge_id)
    gaps = {gap["field"] for gap in entry["missing_facts"]}

    # Only facts that can change the answer are asked for. Theft maps to an
    # offence with no sexually-oriented flag, so Chapter 2950 registry status
    # is irrelevant and must not be requested.
    assert gaps == {"pending_charges_elsewhere", "victim_under_13"}
    assert "registry_subject" not in gaps
    assert entry["default"]["seal"]["outcome"] == "needs_review"

    for fact_name, charge in (
        ("pending_charges_elsewhere", None),
        ("victim_under_13", charge_id),
    ):
        response = client.post(
            "/api/processing/facts",
            json={"fact_name": fact_name, "value": "false", "charge_id": charge},
        )
        assert response.status_code == 200, response.text

    final = response.json()
    entry = next(e for e in final["charges"] if e["charge_id"] == charge_id)
    assert entry["missing_facts"] == []
    assert entry["default"]["seal"]["outcome"] == "likely_eligible"
    assert entry["default"]["expunge"]["outcome"] == "likely_eligible"


def test_a_fact_records_against_the_charges_own_client(client):
    """Answering a question on a stored case must not need the session client.

    Every seeded case belongs to a client other than the one
    ensure_demo_client returns, so this is the normal path and not an edge
    case. It used to 404 ("No charge N for this client"), which left the
    reviewer pressing No with nothing happening. Recording the fact against
    the session client instead would be worse: the answer would land on a
    client row the engine never reads for this charge, so the question would
    come back unanswered with nothing to show it had been saved.
    """
    import api_server

    connection = api_server._connection
    other_client = int(
        connection.execute(
            "INSERT INTO clients (full_name) VALUES ('Not The Session Client') "
            "RETURNING id"
        ).fetchone()[0]
    )
    assert other_client != api_server._client_id

    charge_id = _seed_charge(
        connection,
        other_client,
        case_number="B-OTHER-1",
        statute="2913-02",
        degree="M1",
        discharge="2015-01-15",
    )
    connection.commit()

    response = client.post(
        "/api/processing/facts",
        json={
            "fact_name": "victim_under_13",
            "value": "false",
            "charge_id": charge_id,
        },
    )
    assert response.status_code == 200, response.text

    payload = response.json()
    # The re-evaluation comes back for the owning client, not the session one.
    assert payload["client_id"] == other_client
    entry = next(e for e in payload["charges"] if e["charge_id"] == charge_id)
    assert "victim_under_13" not in {g["field"] for g in entry["missing_facts"]}

    stored = connection.execute(
        "SELECT client_id FROM facts WHERE charge_id = ? AND fact_name = ?",
        (charge_id, "victim_under_13"),
    ).fetchone()
    assert stored is not None and int(stored[0]) == other_client


def test_every_reason_carries_a_citation(client):
    import api_server

    _seed_charge(
        api_server._connection,
        api_server._client_id,
        case_number="B-110",
        statute="4511-19",
        degree="M1",
        discharge="2015-01-15",
    )
    payload = client.get("/api/processing/eligibility").json()
    for entry in payload["charges"]:
        for remedy in ("seal", "expunge"):
            reasons = entry["default"][remedy]["reasons"]
            assert reasons
            assert all(reason["citation"] for reason in reasons)


def test_eligibility_scoped_to_one_case(client):
    import api_server

    _seed_charge(
        api_server._connection,
        api_server._client_id,
        case_number="B-200",
        statute="2913-02",
        degree="M1",
        discharge="2015-01-15",
    )
    _seed_charge(
        api_server._connection,
        api_server._client_id,
        case_number="B-201",
        statute="2913-31",
        degree="F5",
        discharge="2015-01-15",
    )

    scoped = client.get(
        "/api/processing/eligibility", params={"case_number": "B-200"}
    ).json()
    assert len(scoped["charges"]) == 1

    everything = client.get("/api/processing/eligibility").json()
    assert len(everything["charges"]) == 2


def test_unknown_case_number_is_404(client):
    response = client.get(
        "/api/processing/eligibility", params={"case_number": "NOPE-1"}
    )
    assert response.status_code == 404


def test_bad_as_of_date_is_400(client):
    response = client.get(
        "/api/processing/eligibility", params={"as_of_date": "23-10-2026"}
    )
    assert response.status_code == 400


def test_as_of_date_moves_the_clock(client):
    import api_server

    charge_id = _seed_charge(
        api_server._connection,
        api_server._client_id,
        case_number="B-300",
        statute="2913-02",
        degree="M1",
        discharge="2025-11-01",
    )
    for fact_name, charge in (
        ("pending_charges_elsewhere", None),
        ("victim_under_13", charge_id),
        ("registry_subject", charge_id),
    ):
        client.post(
            "/api/processing/facts",
            json={"fact_name": fact_name, "value": "false", "charge_id": charge},
        )

    # Both dates sit inside the ruleset's effective window; only the one-year
    # sealing clock differs between them.
    before = client.get(
        "/api/processing/eligibility", params={"as_of_date": "2026-05-01"}
    ).json()["charges"][0]
    after = client.get(
        "/api/processing/eligibility", params={"as_of_date": "2026-12-01"}
    ).json()["charges"][0]

    assert before["default"]["seal"]["outcome"] == "likely_ineligible"
    assert before["default"]["seal"]["earliest_date"] == "2026-11-01"
    assert after["default"]["seal"]["outcome"] == "likely_eligible"


def test_past_as_of_date_is_assessed_under_current_law(client):
    """as_of_date moves the clock; it does not select a historic ruleset.

    Eligibility is assessed under the law in force now, so asking whether the
    waiting period had run by a past date is a legitimate question answered
    under today's rules - not a request for a ruleset that did not exist then.
    """
    import api_server

    charge_id = _seed_charge(
        api_server._connection,
        api_server._client_id,
        case_number="B-600",
        statute="2913-02",
        degree="M1",
        discharge="2015-01-15",
    )
    for fact_name, charge in (
        ("pending_charges_elsewhere", None),
        ("victim_under_13", charge_id),
    ):
        client.post(
            "/api/processing/facts",
            json={"fact_name": fact_name, "value": "false", "charge_id": charge},
        )

    response = client.get(
        "/api/processing/eligibility", params={"as_of_date": "2020-01-01"}
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["ruleset"]["version"] == "2025-10"
    assert "law in force now" in payload["law_basis"]
    entry = next(e for e in payload["charges"] if e["charge_id"] == charge_id)
    # One year from a 2015 discharge had elapsed by 2020 under current rules.
    assert entry["default"]["seal"]["outcome"] == "likely_eligible"


def test_unsupported_fact_name_is_rejected(client):
    response = client.post(
        "/api/processing/facts",
        json={"fact_name": "made_up_fact", "value": "true"},
    )
    assert response.status_code == 400
    assert "Unsupported fact_name" in response.json()["detail"]


def test_fact_for_another_clients_charge_is_404(client):
    response = client.post(
        "/api/processing/facts",
        json={"fact_name": "victim_under_13", "value": "false", "charge_id": 9999},
    )
    assert response.status_code == 404


def test_unknown_status_fact_keeps_the_gap_open(client):
    """Recording 'unknown' is a real answer: it must not close the gap."""
    import api_server

    charge_id = _seed_charge(
        api_server._connection,
        api_server._client_id,
        case_number="B-400",
        statute="2913-02",
        degree="M1",
        discharge="2015-01-15",
    )
    payload = client.post(
        "/api/processing/facts",
        json={
            "fact_name": "victim_under_13",
            "value": None,
            "status": "unknown",
            "charge_id": charge_id,
        },
    ).json()
    entry = next(e for e in payload["charges"] if e["charge_id"] == charge_id)
    assert "victim_under_13" in {gap["field"] for gap in entry["missing_facts"]}


def test_registry_end_date_must_be_iso(client):
    import api_server

    charge_id = _seed_charge(
        api_server._connection,
        api_server._client_id,
        case_number="B-500",
        statute="2913-02",
        degree="M1",
        discharge="2015-01-15",
    )
    bad = client.post(
        "/api/processing/facts",
        json={
            "fact_name": "registry_end_date",
            "value": "06/01/2024",
            "charge_id": charge_id,
        },
    )
    assert bad.status_code == 400

    good = client.post(
        "/api/processing/facts",
        json={
            "fact_name": "registry_end_date",
            "value": "2024-06-01",
            "charge_id": charge_id,
        },
    )
    assert good.status_code == 200


def test_require_published_blocks_an_unreviewed_ruleset(tmp_path, monkeypatch):
    """With the gate on, an in_review ruleset must not produce answers."""
    monkeypatch.setenv("OJPC_DB_PATH", str(tmp_path / "gated.sqlite"))
    monkeypatch.setenv("OJPC_REQUIRE_PUBLISHED_RULESET", "1")

    import api_server

    with TestClient(api_server.app) as gated:
        response = gated.get("/api/processing/eligibility")
        assert response.status_code == 409
        assert "published" in response.json()["detail"]
