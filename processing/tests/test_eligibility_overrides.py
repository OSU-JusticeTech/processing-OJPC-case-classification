"""Tests for lawyer manual eligibility overrides."""

from __future__ import annotations

import pytest
from eligibility.overrides import clear_override, current_override, set_override
from eligibility.seed import map_charges_to_offenses
from fastapi.testclient import TestClient

pytestmark = pytest.mark.usefixtures("authorized_processing_api")


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("OJPC_DB_PATH", str(tmp_path / "test.sqlite"))
    monkeypatch.delenv("OJPC_REQUIRE_PUBLISHED_RULESET", raising=False)

    from api import server as api_server

    with TestClient(api_server.app) as test_client:
        yield test_client


def _seed_charge(connection, client_id: int, *, case_number: str) -> int:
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
            VALUES (?, '2913-02', '2913-02', 'M1', 'convicted', '2015-01-15', 0)
            RETURNING id
            """,
            (case_id,),
        ).fetchone()[0]
    )
    connection.commit()
    map_charges_to_offenses(connection)
    return charge_id


def _resolve_facts(client, charge_id: int):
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


def test_set_and_reload_override(client):
    from api import server as api_server

    charge_id = _seed_charge(
        api_server._connection, api_server._client_id, case_number="OV-1"
    )
    _resolve_facts(client, charge_id)

    before = client.get("/api/processing/eligibility").json()
    entry = next(e for e in before["charges"] if e["charge_id"] == charge_id)
    assert entry["default"]["seal"]["outcome"] == "likely_eligible"
    assert entry["default"]["seal"].get("override") is None

    saved = client.post(
        "/api/processing/eligibility/overrides",
        json={
            "charge_id": charge_id,
            "remedy": "seal",
            "scenario": "default",
            "overridden_outcome": "likely_ineligible",
            "reason": "Attorney review of sealed prior that the engine does not model.",
            "overridden_by": "lawyer@ohiojpc.org",
        },
    )
    assert saved.status_code == 200, saved.text
    payload = saved.json()
    entry = next(e for e in payload["charges"] if e["charge_id"] == charge_id)
    seal = entry["default"]["seal"]
    assert seal["outcome"] == "likely_eligible"
    assert seal["effective_outcome"] == "likely_ineligible"
    assert seal["override"]["active"] is True
    assert seal["override"]["reason"].startswith("Attorney review")

    reloaded = client.get("/api/processing/eligibility").json()
    entry = next(e for e in reloaded["charges"] if e["charge_id"] == charge_id)
    assert entry["default"]["seal"]["override"]["overridden_outcome"] == "likely_ineligible"
    assert entry["default"]["expunge"].get("override") is None


def test_clear_override_returns_to_automatic(client):
    from api import server as api_server

    charge_id = _seed_charge(
        api_server._connection, api_server._client_id, case_number="OV-2"
    )
    _resolve_facts(client, charge_id)

    assert (
        client.post(
            "/api/processing/eligibility/overrides",
            json={
                "charge_id": charge_id,
                "remedy": "expunge",
                "overridden_outcome": "needs_review",
                "reason": "Need more court docs before expungement.",
                "overridden_by": "lawyer@ohiojpc.org",
            },
        ).status_code
        == 200
    )

    cleared = client.post(
        "/api/processing/eligibility/overrides/clear",
        json={
            "charge_id": charge_id,
            "remedy": "expunge",
            "overridden_by": "lawyer@ohiojpc.org",
        },
    )
    assert cleared.status_code == 200, cleared.text
    entry = next(
        e for e in cleared.json()["charges"] if e["charge_id"] == charge_id
    )
    assert entry["default"]["expunge"].get("override") is None
    assert entry["default"]["expunge"]["effective_outcome"] == entry["default"]["expunge"]["outcome"]


def test_override_validation_requires_reason(client):
    from api import server as api_server

    charge_id = _seed_charge(
        api_server._connection, api_server._client_id, case_number="OV-3"
    )
    response = client.post(
        "/api/processing/eligibility/overrides",
        json={
            "charge_id": charge_id,
            "remedy": "seal",
            "overridden_outcome": "likely_eligible",
            "reason": "no",
            "overridden_by": "lawyer@ohiojpc.org",
        },
    )
    assert response.status_code == 422


def test_override_records_the_caller_as_its_author(client):
    """The saved row names whoever made the call, not a placeholder."""
    from api import server as api_server

    charge_id = _seed_charge(
        api_server._connection, api_server._client_id, case_number="OV-WHO"
    )
    _resolve_facts(client, charge_id)

    saved = client.post(
        "/api/processing/eligibility/overrides",
        json={
            "charge_id": charge_id,
            "remedy": "seal",
            "overridden_outcome": "likely_ineligible",
            "reason": "Attorney read the judgment entry.",
            "overridden_by": "lbaruffa@ohiojpc.org",
        },
    )
    assert saved.status_code == 200, saved.text

    stored = api_server._connection.execute(
        "SELECT overridden_by FROM eligibility_overrides WHERE charge_id = ?",
        (charge_id,),
    ).fetchone()
    assert stored["overridden_by"] == "lbaruffa@ohiojpc.org"

    entry = next(
        e for e in saved.json()["charges"] if e["charge_id"] == charge_id
    )
    assert entry["default"]["seal"]["override"]["overridden_by"] == (
        "lbaruffa@ohiojpc.org"
    )


@pytest.mark.parametrize("author", [None, "", "   "])
def test_override_refuses_an_unattributed_save(client, author):
    """No author means no override. Previously this stored 'unknown'."""
    from api import server as api_server

    charge_id = _seed_charge(
        api_server._connection, api_server._client_id, case_number="OV-NOWHO"
    )
    _resolve_facts(client, charge_id)

    body = {
        "charge_id": charge_id,
        "remedy": "seal",
        "overridden_outcome": "likely_ineligible",
        "reason": "Should be refused without an author.",
    }
    if author is not None:
        body["overridden_by"] = author

    response = client.post("/api/processing/eligibility/overrides", json=body)
    assert response.status_code in (400, 422), response.text
    assert (
        api_server._connection.execute(
            "SELECT COUNT(*) FROM eligibility_overrides WHERE charge_id = ?",
            (charge_id,),
        ).fetchone()[0]
        == 0
    )


def test_overrides_do_not_leak_across_charges(client):
    from api import server as api_server

    first = _seed_charge(
        api_server._connection, api_server._client_id, case_number="OV-4A"
    )
    second = _seed_charge(
        api_server._connection, api_server._client_id, case_number="OV-4B"
    )
    _resolve_facts(client, first)
    _resolve_facts(client, second)

    assert (
        client.post(
            "/api/processing/eligibility/overrides",
            json={
                "charge_id": first,
                "remedy": "seal",
                "overridden_outcome": "likely_ineligible",
                "reason": "Override only the first charge.",
                "overridden_by": "lawyer@ohiojpc.org",
            },
        ).status_code
        == 200
    )

    payload = client.get("/api/processing/eligibility").json()
    by_id = {e["charge_id"]: e for e in payload["charges"]}
    assert by_id[first]["default"]["seal"]["override"]["active"] is True
    assert by_id[second]["default"]["seal"].get("override") is None


def test_stale_when_input_hash_changes():
    from db.connection import apply_schema, connect
    from eligibility import ensure_rules_ready

    connection = connect(":memory:")
    apply_schema(connection)
    ensure_rules_ready(connection)
    client_id = int(
        connection.execute(
            "INSERT INTO clients (full_name) VALUES ('Override Client') RETURNING id"
        ).fetchone()[0]
    )
    charge_id = _seed_charge(connection, client_id, case_number="OV-STALE")

    set_override(
        connection,
        charge_id=charge_id,
        remedy="seal",
        scenario="default",
        overridden_outcome="likely_ineligible",
        reason="Initial override.",
        overridden_by="Attorney",
        engine_outcome="likely_eligible",
        input_sha256="aaa",
    )
    active = current_override(
        connection,
        charge_id=charge_id,
        remedy="seal",
        scenario="default",
        current_input_sha256="bbb",
        current_engine_outcome="likely_eligible",
    )
    assert active["stale"] is True
    assert "changed" in (active["stale_reason"] or "").lower()

    clear_override(
        connection,
        charge_id=charge_id,
        remedy="seal",
        scenario="default",
        reason="Clearing.",
        overridden_by="Attorney",
        engine_outcome="likely_eligible",
        input_sha256="bbb",
    )
    assert (
        current_override(
            connection, charge_id=charge_id, remedy="seal", scenario="default"
        )
        is None
    )


def test_override_saves_the_engine_reasoning_it_overruled(client):
    """The record has to show what the attorney disagreed with, not just that
    they did. Re-running the engine later cannot reconstruct it: the ruleset is
    chosen by date and the facts may have moved on."""
    import json

    from api import server as api_server

    charge_id = _seed_charge(
        api_server._connection, api_server._client_id, case_number="OV-LOGIC"
    )
    _resolve_facts(client, charge_id)

    before = client.get("/api/processing/eligibility").json()
    engine = next(
        e for e in before["charges"] if e["charge_id"] == charge_id
    )["default"]["seal"]

    assert (
        client.post(
            "/api/processing/eligibility/overrides",
            json={
                "charge_id": charge_id,
                "remedy": "seal",
                "overridden_outcome": "likely_ineligible",
                "reason": "Attorney found a bar the engine does not model.",
                "overridden_by": "counsel@ohiojpc.org",
            },
        ).status_code
        == 200
    )

    raw = api_server._connection.execute(
        "SELECT engine_reasons_json FROM eligibility_overrides WHERE charge_id = ?",
        (charge_id,),
    ).fetchone()["engine_reasons_json"]
    assert raw, "the engine's reasoning was not saved with the override"
    snapshot = json.loads(raw)

    # The verdict it reached, and the reasoning behind it.
    assert snapshot["outcome"] == engine["outcome"]
    assert snapshot["earliest_date"] == engine["earliest_date"]
    assert snapshot["conditions"], "no conditions captured"
    assert len(snapshot["conditions"]) == len(engine["conditions"])
    # Which rules produced it, so the snapshot is auditable on its own.
    assert snapshot["ruleset_version"]
    assert snapshot["spec"]


def test_export_is_blocked_while_an_override_is_active(client):
    """The workbook carries only the engine result and the Submission team
    reads that cell to pick the filing, so exporting an overridden case would
    send them the answer the attorney overruled."""
    from api import server as api_server

    charge_id = _seed_charge(
        api_server._connection, api_server._client_id, case_number="OV-EXPORT"
    )
    _resolve_facts(client, charge_id)
    case_id = int(
        api_server._connection.execute(
            "SELECT case_id FROM charges WHERE id = ?", (charge_id,)
        ).fetchone()[0]
    )

    assert (
        client.post(
            "/api/processing/cases/export",
            json={"case_id": case_id, "signed_by": "Reviewer"},
        ).status_code
        == 200
    ), "a case with no override must still export"

    assert (
        client.post(
            "/api/processing/eligibility/overrides",
            json={
                "charge_id": charge_id,
                "remedy": "seal",
                "overridden_outcome": "likely_ineligible",
                "reason": "Attorney found an unmodelled bar.",
                "overridden_by": "counsel@ohiojpc.org",
            },
        ).status_code
        == 200
    )

    blocked = client.post(
        "/api/processing/cases/export",
        json={"case_id": case_id, "signed_by": "Reviewer"},
    )
    assert blocked.status_code == 409, blocked.text
    detail = blocked.json()["detail"]
    # The message has to name what is holding it and what to do about it.
    assert f"charge {charge_id}" in detail
    assert "counsel@ohiojpc.org" in detail
    assert "Remove the override" in detail

    # Clearing the override releases the export; no separate reconcile step.
    assert (
        client.post(
            "/api/processing/eligibility/overrides/clear",
            json={
                "charge_id": charge_id,
                "remedy": "seal",
                "overridden_by": "counsel@ohiojpc.org",
            },
        ).status_code
        == 200
    )
    assert (
        client.post(
            "/api/processing/cases/export",
            json={"case_id": case_id, "signed_by": "Reviewer"},
        ).status_code
        == 200
    ), "clearing the override should unblock the export"
