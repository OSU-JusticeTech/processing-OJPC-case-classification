"""A questioned rule holds the results that use it, and only those."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

pytestmark = pytest.mark.usefixtures("authorized_processing_api")

REQUESTS = "/api/processing/rule-requests"
THEFT = {"kind": "offense", "section": "2913.02", "description": "Degree looks wrong."}
SEAL_M = {
    "kind": "waiting_period", "remedy": "seal", "level": "M",
    "description": "Should be two years.",
}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("OJPC_DB_PATH", str(tmp_path / "test.sqlite"))
    monkeypatch.delenv("OJPC_REQUIRE_PUBLISHED_RULESET", raising=False)
    from api import server as api_server

    with TestClient(api_server.app) as test_client:
        yield test_client


@pytest.fixture
def db(client):
    from api import server as api_server

    return api_server._connection


@pytest.fixture
def sign_in(authorized_processing_api):
    """Change who is signed in, with their role's real permissions."""
    from api.roles import permissions_for

    def switch(role: str, number: int = 1):
        authorized_processing_api.update(
            oid=f"{number:08d}-0000-4000-8000-000000000000",
            name=f"{role} {number}",
            roles=[role],
            permissions=permissions_for([role]),
        )

    return switch


@pytest.fixture
def charge(db):
    """Add a convicted charge, with nothing outstanding, to the session client."""
    from api import server as api_server
    from eligibility.seed import map_charges_to_offenses

    client_id = api_server._client_id

    def add(statute: str, degree: str = "M1", outcome: str = "convicted") -> int:
        case_id = db.execute(
            "INSERT INTO cases (client_id, court, case_number, status, case_category)"
            " VALUES (?, 'Hamilton County', ?, 'closed', 'criminal') RETURNING id",
            (client_id, f"SYN-{statute}-{degree}-{outcome}"),
        ).fetchone()[0]
        charge_id = db.execute(
            "INSERT INTO charges (case_id, raw_offense_text, raw_statute_code, degree,"
            " outcome, final_discharge_date, money_owed)"
            " VALUES (?, ?, ?, ?, ?, '2005-01-15', 0) RETURNING id",
            (case_id, statute, statute, degree, outcome),
        ).fetchone()[0]
        for fact, target in (("victim_under_13", charge_id), ("pending_charges_elsewhere", None)):
            db.execute(
                "INSERT INTO facts (client_id, charge_id, fact_name, value, status,"
                " recorded_by) VALUES (?, ?, ?, 'false', 'staff_confirmed', 'test')",
                (client_id, target, fact),
            )
        db.commit()
        map_charges_to_offenses(db)
        return charge_id

    return add


def results(client) -> dict[int, tuple[str, str]]:
    payload = client.get("/api/processing/eligibility").json()
    return {
        entry["charge_id"]: (
            entry["default"]["seal"]["outcome"],
            entry["default"]["expunge"]["outcome"],
        )
        for entry in payload["charges"]
    }


def ask(client, body) -> int:
    response = client.post(REQUESTS, json=body)
    assert response.status_code == 200, response.text
    return max(item["id"] for item in response.json()["requests"])


def review(client, request_id, decision, note="Checked the statute."):
    return client.post(
        f"{REQUESTS}/{request_id}/review", json={"decision": decision, "note": note}
    )


def status(client, request_id) -> str:
    listed = client.get(REQUESTS).json()["requests"]
    return next(item["status"] for item in listed if item["id"] == request_id)


def test_only_results_that_use_the_statute_are_held(client, charge, sign_in):
    theft, other = charge("2913-02"), charge("2913-51")
    dismissed = charge("2913-02", outcome="dismissed")
    before = results(client)
    assert before[theft][0] == "likely_eligible"

    sign_in("staff")
    ask(client, THEFT)
    after = results(client)
    assert after[theft] == ("on_hold", "on_hold")
    assert after[other] == before[other]
    # Stopped at the same-act question, before the statute's rule is read.
    assert after[dismissed] == before[dismissed]


def test_a_statute_request_holds_expungement_of_a_dismissed_charge(client, charge):
    """Sealing a dismissed charge never reads the offence, so it is not held."""
    dismissed = charge("2913-02", outcome="dismissed")
    for fact, scope in (
        ("same_act_other_disposition", dismissed),
        ("pending_charges_elsewhere", None),
    ):
        response = client.post(
            "/api/processing/facts",
            json={"fact_name": fact, "value": "false", "charge_id": scope},
        )
        assert response.status_code == 200, response.text
    assert results(client)[dismissed][0] == "likely_eligible"
    ask(client, THEFT)
    assert results(client)[dismissed] == ("likely_eligible", "on_hold")


def test_a_waiting_period_holds_only_its_remedy_and_level(client, charge):
    misdemeanour, felony = charge("2913-02"), charge("2913-31", "F5")
    before = results(client)
    ask(client, SEAL_M)
    after = results(client)
    assert after[misdemeanour] == ("on_hold", before[misdemeanour][1])
    assert after[felony] == before[felony]


def test_felony_expungement_is_held_by_the_sealing_period_it_builds_on(client, charge):
    felony = charge("2913-31", "F5")
    ask(client, {**SEAL_M, "level": "F4_F5"})
    assert results(client)[felony] == ("on_hold", "on_hold")


def test_a_charge_barred_outright_does_not_use_the_waiting_period(client, charge):
    barred = charge("2903-02", "F1")
    before = results(client)
    assert before[barred][0] == "likely_ineligible"
    ask(client, SEAL_M)
    ask(client, {**SEAL_M, "level": "F3"})
    assert results(client)[barred] == before[barred]


def test_a_2921_43_conviction_holds_the_periods_it_sets_elsewhere(client, charge, db):
    from eligibility.seed import map_charges_to_offenses

    theft, special = charge("2913-02"), charge("2921-43", "M1")
    map_charges_to_offenses(db)
    ask(client, {**THEFT, "section": "2921.43"})
    after = results(client)
    assert after[special] == ("on_hold", "on_hold")
    # Sealing waits seven years because of the other conviction; a misdemeanour's
    # expungement period does not depend on it.
    assert after[theft][0] == "on_hold"
    assert after[theft][1] != "on_hold"


def test_a_held_result_does_not_give_the_answer_away(client, charge):
    theft = charge("2913-02")
    ask(client, SEAL_M)
    payload = client.get("/api/processing/eligibility").json()
    seal = payload["charges"][0]["default"]["seal"]
    assert payload["charges"][0]["charge_id"] == theft
    assert seal["effective_outcome"] == "on_hold"
    assert seal["earliest_date"] is None and seal["waiting_period_citation"] is None
    assert seal["conditions"] == []
    assert [r["code"] for r in seal["reasons"]] == ["rule_under_review"]
    assert payload["summary"]["on_hold"] == 1
    assert sum(payload["summary"].values()) == 2
    assert payload["holds"][0]["rule"] == "Waiting period: sealing, misdemeanour"


def test_rejecting_lifts_the_hold(client, charge, sign_in):
    theft = charge("2913-02")
    before = results(client)
    sign_in("staff", 1)
    request_id = ask(client, THEFT)
    sign_in("attorney", 2)
    assert review(client, request_id, "reject").status_code == 200
    assert results(client) == before
    assert status(client, request_id) == "rejected"
    # Closed is closed.
    assert review(client, request_id, "accept").status_code == 409
    assert theft in before


def test_accepting_holds_until_the_corrected_rule_is_live(client, charge, db, sign_in):
    theft = charge("2913-02")
    sign_in("staff", 1)
    request_id = ask(client, SEAL_M)
    sign_in("rule_editor", 2)
    assert review(client, request_id, "accept").status_code == 200
    assert results(client)[theft][0] == "on_hold"
    assert status(client, request_id) == "accepted"

    # Rewording the citation is not a correction.
    db.execute("UPDATE waiting_periods SET citation = 'x' WHERE remedy='seal' AND level='M'")
    db.commit()
    # Neither is a correction that is only in a draft.
    draft = client.post("/api/processing/rulesets", json={
        "source_version": "2025-10", "new_version": "d", "effective_from": "2026-01-01"})
    assert draft.status_code == 200
    assert client.put("/api/processing/rulesets/d/waiting-period", json={
        "remedy": "seal", "level": "M", "months": 24}).status_code == 200
    assert results(client)[theft][0] == "on_hold"

    # What a restart does once the corrected seed file is merged.
    db.execute(
        "UPDATE waiting_periods SET months = 24 WHERE remedy = 'seal' AND level = 'M'"
        " AND ruleset_id = (SELECT id FROM rulesets WHERE version = '2025-10')"
    )
    db.commit()
    assert results(client)[theft][0] == "likely_eligible"
    assert status(client, request_id) == "live"


def test_an_open_request_still_holds_after_the_rule_changes(client, charge, db):
    """Nobody has reviewed it, so nobody has said the change answers it."""
    theft = charge("2913-02")
    ask(client, SEAL_M)
    db.execute("UPDATE waiting_periods SET months = 24 WHERE remedy='seal' AND level='M'")
    db.commit()
    assert results(client)[theft][0] == "on_hold"


def test_an_accepted_request_can_still_be_rejected(client, charge, sign_in):
    theft = charge("2913-02")
    sign_in("staff", 1)
    request_id = ask(client, THEFT)
    sign_in("rule_editor", 2)
    review(client, request_id, "accept")
    assert review(client, request_id, "accept").status_code == 409
    sign_in("attorney", 3)
    assert review(client, request_id, "reject", "The rule is right.").status_code == 200
    assert results(client)[theft][0] == "likely_eligible"
    reviews = client.get(REQUESTS).json()["requests"][0]["reviews"]
    assert [(r["decision"], r["reviewed_by"]) for r in reviews] == [
        ("accept", "rule_editor 2"), ("reject", "attorney 3"),
    ]


def test_two_requests_both_have_to_be_settled(client, charge, sign_in):
    theft = charge("2913-02")
    sign_in("staff", 1)
    first, second = ask(client, THEFT), ask(client, THEFT)
    sign_in("attorney", 2)
    review(client, first, "reject")
    assert results(client)[theft][0] == "on_hold"
    review(client, second, "reject")
    assert results(client)[theft][0] == "likely_eligible"


@pytest.mark.parametrize("role", ["attorney", "rule_editor"])
def test_nobody_but_an_admin_reviews_their_own_request(client, charge, sign_in, role):
    charge("2913-02")
    sign_in(role, 1)
    request_id = ask(client, THEFT)
    assert client.get(REQUESTS).json()["requests"][0]["can_review"] is False
    refused = review(client, request_id, "reject")
    assert refused.status_code == 403
    assert refused.headers["X-OJPC-Denied"] == "permission"
    assert status(client, request_id) == "open"

    sign_in(role, 2)
    assert client.get(REQUESTS).json()["requests"][0]["can_review"] is True

    sign_in("admin", 3)
    own = ask(client, SEAL_M)
    assert review(client, own, "reject").status_code == 200


def test_staff_cannot_review(client, charge, sign_in):
    sign_in("staff", 1)
    request_id = ask(client, THEFT)
    sign_in("staff", 2)
    assert review(client, request_id, "reject").status_code == 403


@pytest.mark.parametrize("body", [
    {**THEFT, "section": "9999.99"},
    {**SEAL_M, "remedy": "expunge", "level": "registry"},
    {**THEFT, "section": None},
    {**THEFT, "description": "    "},
])
def test_a_request_has_to_name_a_rule_and_say_why(client, body):
    assert client.post(REQUESTS, json=body).status_code == 400
    assert client.get(REQUESTS).json()["requests"] == []


def test_an_attorney_can_still_decide_a_held_charge(client, charge, db, sign_in):
    """The hold is on the decision logic, not on the attorney."""
    theft = charge("2913-02")
    ask(client, THEFT)
    sign_in("attorney", 2)
    response = client.post("/api/processing/eligibility/overrides", json={
        "charge_id": theft, "remedy": "seal",
        "overridden_outcome": "likely_ineligible", "reason": "Read the judgment."})
    assert response.status_code == 200, response.text
    seal = response.json()["charges"][0]["default"]["seal"]
    assert seal["outcome"] == "on_hold"
    assert seal["effective_outcome"] == "likely_ineligible"
    assert seal["override"]["stale"] is False
    # The record keeps what the engine really said.
    stored = db.execute("SELECT engine_outcome FROM eligibility_overrides").fetchone()
    assert stored["engine_outcome"] == "likely_eligible"


def test_a_held_case_cannot_be_exported(client, charge, db, sign_in):
    theft, other = charge("2913-02"), charge("2913-51")
    cases = {
        row["id"]: row["case_id"] for row in db.execute("SELECT id, case_id FROM charges")
    }
    results(client)

    def export(charge_id):
        return client.post(
            "/api/processing/cases/export", json={"case_id": cases[charge_id]}
        )

    assert export(theft).status_code == 200
    sign_in("staff", 1)
    request_id = ask(client, THEFT)
    refused = export(theft)
    assert refused.status_code == 409
    assert "under review" in refused.json()["detail"]
    assert export(other).status_code == 200

    sign_in("attorney", 2)
    review(client, request_id, "accept")
    assert export(theft).status_code == 409
    db.execute("UPDATE offenses SET degree = 'M1' WHERE section = '2913.02'")
    db.commit()
    # Corrected, but the recorded assessment is from before.
    stale = export(theft)
    assert stale.status_code == 409
    assert "corrected since" in stale.json()["detail"]
    results(client)
    assert export(theft).status_code == 200
