"""API tests for the law-rules endpoints.

The status codes carry meaning the UI acts on: 400 means fix the input, 409
means the ruleset itself is not writable and the remedy is to start a draft.
Collapsing the two would leave a paralegal re-typing a correct edit.
"""

from __future__ import annotations

import json

import pytest

pytestmark = pytest.mark.usefixtures("authorized_processing_api")
from fastapi.testclient import TestClient


SEEDED = "2025-10"


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("OJPC_DB_PATH", str(tmp_path / "test.sqlite"))
    monkeypatch.delenv("OJPC_REQUIRE_PUBLISHED_RULESET", raising=False)

    from api import server as api_server

    with TestClient(api_server.app) as test_client:
        yield test_client


def _start_draft(client, version="2026-01-draft"):
    response = client.post(
        "/api/processing/rulesets",
        json={
            "source_version": SEEDED,
            "new_version": version,
            "effective_from": "2026-01-01",
        },
    )
    assert response.status_code == 200, response.text
    return version


def test_the_list_carries_the_vocabularies_the_form_needs(client):
    """The dropdowns come from the server, not from a copy in the frontend.

    Every one of these mirrors a CHECK constraint. A hardcoded list in React
    would drift from the schema and the drift would only show as a 400 at the
    moment someone tried to save.
    """
    response = client.get("/api/processing/rulesets")
    assert response.status_code == 200
    body = response.json()
    assert {r["version"] for r in body["rulesets"]} == {SEEDED}
    assert "F5" in body["degrees"] and "varies" in body["degrees"]
    assert "offense_of_violence" in body["flags"]
    assert body["remedies"] == ["seal", "expunge"]
    assert "rc_2921_43" in body["levels"]
    assert body["measured_from"] == ["discharge", "registry_end"]


def test_the_seeded_ruleset_reads_but_does_not_write(client):
    assert client.get(f"/api/processing/rulesets/{SEEDED}").status_code == 200
    response = client.put(
        f"/api/processing/rulesets/{SEEDED}/waiting-period",
        json={"remedy": "seal", "level": "M", "months": 24},
    )
    assert response.status_code == 409
    assert "draft" in response.json()["detail"]


def test_an_unknown_version_is_a_400(client):
    response = client.get("/api/processing/rulesets/1999-01")
    assert response.status_code == 400


def test_a_draft_is_created_editable_and_then_edited(client):
    draft = _start_draft(client)

    detail = client.get(f"/api/processing/rulesets/{draft}").json()
    assert detail["ruleset"]["status"] == "draft"
    assert detail["ruleset"]["editable"] is True

    response = client.put(
        f"/api/processing/rulesets/{draft}/degree",
        json={
            "section": "2913.02",
            "subsection": "",
            "degree": "F5",
            "degree_citation": "R.C. 2913.02(B)(2)",
            "degree_note": "Edited from the UI.",
        },
    )
    assert response.status_code == 200
    theft = next(
        o
        for o in response.json()["offenses"]
        if o["section"] == "2913.02" and o["subsection"] == ""
    )
    assert theft["degree"] == "F5"
    assert theft["degree_overridden"] is True


def test_an_edit_returns_the_whole_ruleset_back(client):
    """So the screen cannot show a stale row next to a saved one.

    Returning only the edited row would leave the client merging state by
    hand, and a merge bug here looks exactly like a wrong legal answer.
    """
    draft = _start_draft(client)
    body = client.put(
        f"/api/processing/rulesets/{draft}/flag",
        json={
            "section": "2913.02",
            "flag": "theft_in_office",
            "present": True,
        },
    ).json()
    assert len(body["offenses"]) == 97
    assert len(body["waiting_periods"]) == 10


def test_a_bad_degree_is_a_400_not_a_500(client):
    draft = _start_draft(client)
    response = client.put(
        f"/api/processing/rulesets/{draft}/degree",
        json={"section": "2913.02", "degree": "felony-5"},
    )
    assert response.status_code == 400
    assert "degree" in response.json()["detail"]


def test_a_negative_waiting_period_is_rejected_by_the_model(client):
    """Caught by the request model, so it is a 422 rather than reaching the DB."""
    draft = _start_draft(client)
    response = client.put(
        f"/api/processing/rulesets/{draft}/waiting-period",
        json={"remedy": "seal", "level": "M", "months": -1},
    )
    assert response.status_code == 422


def test_a_draft_edit_does_not_change_what_the_live_ruleset_answers(client):
    """The safety property the whole screen rests on.

    A paralegal typing into a draft must not move an assessment an attorney is
    reading on another tab.
    """
    draft = _start_draft(client)
    client.put(
        f"/api/processing/rulesets/{draft}/waiting-period",
        json={"remedy": "seal", "level": "M", "months": 240},
    )
    live = client.get(f"/api/processing/rulesets/{SEEDED}").json()
    period = next(
        p
        for p in live["waiting_periods"]
        if p["remedy"] == "seal" and p["level"] == "M"
    )
    assert period["months"] == 12


def test_the_export_is_a_downloadable_seed_file(client):
    draft = _start_draft(client)
    response = client.get(f"/api/processing/rulesets/{draft}/export")
    assert response.status_code == 200
    assert "attachment" in response.headers["content-disposition"]
    assert "ruleset_2026_01_draft.json" in response.headers["content-disposition"]
    seed = json.loads(response.content)
    assert seed["version"] == draft
    assert seed["status"] == "in_review"
    assert len(seed["offenses"]) == 97


def test_a_draft_can_be_discarded_and_the_seeded_one_cannot(client):
    draft = _start_draft(client)
    assert client.delete(f"/api/processing/rulesets/{draft}").status_code == 200
    assert client.get(f"/api/processing/rulesets/{draft}").status_code == 400
    assert client.delete(f"/api/processing/rulesets/{SEEDED}").status_code == 409


def test_a_restart_does_not_discard_a_draft(client, tmp_path, monkeypatch):
    """The reason drafts are the editable status rather than in_review.

    seed_ruleset refreshes any unpublished seeded ruleset from its JSON file
    on startup. A draft is not in that file, so it has to survive untouched,
    and an edit to it has to survive with it.
    """
    draft = _start_draft(client)
    client.put(
        f"/api/processing/rulesets/{draft}/waiting-period",
        json={"remedy": "seal", "level": "M", "months": 24},
    )

    from api import server as api_server

    with TestClient(api_server.app) as restarted:
        detail = restarted.get(f"/api/processing/rulesets/{draft}").json()
        period = next(
            p
            for p in detail["waiting_periods"]
            if p["remedy"] == "seal" and p["level"] == "M"
        )
        assert period["months"] == 24


def test_the_flowchart_is_drawn_from_the_requested_ruleset(client):
    """A draft's edited period shows on its own chart and nowhere else."""
    draft = _start_draft(client)
    client.put(
        f"/api/processing/rulesets/{draft}/waiting-period",
        json={"remedy": "seal", "level": "M", "months": 30},
    )

    def misdemeanor_step(version):
        response = client.get(f"/api/processing/rulesets/{version}/flowchart")
        assert response.status_code == 200, response.text
        return next(
            node["text"]
            for section in response.json()["charts"]["seal"]["sections"]
            for node in section["nodes"]
            if node["id"] == "waiting.seal.period_M"
        )

    assert misdemeanor_step(draft) == "Final discharge + 30 months"
    assert misdemeanor_step(SEEDED) == "Final discharge + 12 months (1 year)"
    assert client.get("/api/processing/rulesets/1999-01/flowchart").status_code == 400
