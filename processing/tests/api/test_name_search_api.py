"""Name search over the API, and attaching what a reviewer confirmed.

The search writes nothing. A person is attached to cases only after a
human has picked, because name and date of birth do not identify anybody
in the Clerk's data.
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient

pytestmark = pytest.mark.usefixtures("authorized_processing_api")

FIXTURES = (
    Path(__file__).resolve().parents[1] / "scraper" / "fixtures" / "clerk"
)
SEARCH_PAGE_HTML = (
    '<html><body><form id="cc_frm" method="post" action="/s"></form></body></html>'
)


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("OJPC_DB_PATH", str(tmp_path / "test.sqlite"))
    monkeypatch.delenv("OJPC_REQUIRE_PUBLISHED_RULESET", raising=False)

    from api import server as api_server

    with TestClient(api_server.app) as test_client:
        yield test_client


@pytest.fixture
def criminal_html() -> str:
    return (FIXTURES / "B_1700608_summary.html").read_text()


def _clerk_returning(pages: dict[str, str]):
    """Patch the case scraper so each case number gets its own page."""
    import scraper.hamilton_clerk as hc

    real = hc.search_case_by_number

    def fake(num, session=None, timeout=45):
        page = pages[num]
        fake_session = MagicMock()
        fake_session.get.return_value = MagicMock(
            status_code=200, url="u", text=SEARCH_PAGE_HTML,
            content=SEARCH_PAGE_HTML.encode(),
        )
        fake_session.post.return_value = MagicMock(
            status_code=200, url="u", text=page, content=page.encode(),
        )
        return real(num, session=fake_session)

    return patch.object(hc, "search_case_by_number", fake)


def test_a_name_search_writes_nothing(client):
    """Searching is looking. Nothing is attached until someone picks."""
    from api import server as api_server
    from scraper.hamilton_names import NameSearchResult

    before = api_server._connection.execute(
        "SELECT COUNT(*) FROM clients"
    ).fetchone()[0]

    with patch(
        "api.server.search_by_name",
        return_value=NameSearchResult(status="not_found", query={}, message="none"),
    ):
        body = client.post(
            "/api/processing/search/name", json={"last_name": "NOBODY"}
        ).json()

    assert body["status"] == "not_found"
    assert body["groups"] == []
    assert api_server._connection.execute(
        "SELECT COUNT(*) FROM clients"
    ).fetchone()[0] == before


def test_results_come_back_grouped_with_their_doubts(client):
    from scraper.hamilton_names import NameCandidate, NameSearchResult

    candidates = (
        NameCandidate("SYNTH, ALEX B", "01/02/1980", "Common Pleas Criminal",
                      ("B 1700608",)),
        NameCandidate("SYNTH, ALEX B", "09/09/1991", "Common Pleas Criminal",
                      ("B 2200111",)),
        NameCandidate("SYNTH, DANA", None, "Municipal Criminal",
                      ("/19/CRA/0042",)),
    )
    with patch(
        "api.server.search_by_name",
        return_value=NameSearchResult(
            status="found", query={"last_name": "SYNTH"},
            candidates=candidates,
            anomalies=("1 of 3 results print no date of birth, so they cannot "
                       "be told apart by date.",),
            message="3 results.",
        ),
    ):
        body = client.post(
            "/api/processing/search/name", json={"last_name": "SYNTH"}
        ).json()

    assert body["result_count"] == 3
    # Two dated listings under one spelling, plus the undated row on its
    # own -- undated rows are never collapsed together.
    assert len(body["groups"]) == 3
    assert any("no date of birth" in a for a in body["anomalies"])
    undated = next(g for g in body["groups"] if g["undated"])
    assert "No date of birth is printed" in undated["caution"]
    # Every listing is pickable. A date of birth is often unknown and the
    # Clerk's own site works fine without one.
    assert all(g["case_numbers"] for g in body["groups"])


def test_a_reviewers_choice_puts_every_case_on_one_record(
    client, criminal_html
):
    """The point of the whole feature: one person, one record, one tally."""
    second = criminal_html.replace("B 1700608", "B 2200111")

    with _clerk_returning({"B 1700608": criminal_html, "B 2200111": second}):
        body = client.post(
            "/api/processing/clients/from-name",
            json={
                "full_name": "SYNTH, ALEX B",
                "date_of_birth": "01/02/1980",
                "case_numbers": ["B 1700608", "B 2200111"],
            },
        ).json()

    assert sorted(body["pulled"]) == ["B 1700608", "B 2200111"]
    assert body["failed"] == []

    people = client.get("/api/processing/clients").json()["clients"]
    assert len(people) == 1
    assert people[0]["full_name"] == "SYNTH, ALEX B"
    assert people[0]["case_count"] == 2


def test_the_confirmed_identity_is_recorded(client, criminal_html):
    """What a later search by name will have to match against."""
    with _clerk_returning({"B 1700608": criminal_html}):
        body = client.post(
            "/api/processing/clients/from-name",
            json={
                "full_name": "SYNTH, ALEX B",
                "date_of_birth": "01/02/1980",
                "case_numbers": ["B 1700608"],
            },
        ).json()

    from api import server as api_server

    row = api_server._connection.execute(
        "SELECT full_name, date_of_birth FROM clients WHERE id = ?",
        (body["client_id"],),
    ).fetchone()
    assert row[0] == "SYNTH, ALEX B"
    # ISO, like every other date in the database.
    assert row[1] == "1980-01-02"


def test_a_case_that_cannot_be_retrieved_is_reported_not_hidden(
    client, criminal_html
):
    missing = "<html><body>Case number B 9999999 was not found in Common Pleas Criminal</body></html>"

    with _clerk_returning({"B 1700608": criminal_html, "B 9999999": missing}):
        body = client.post(
            "/api/processing/clients/from-name",
            json={
                "full_name": "SYNTH, ALEX B",
                "date_of_birth": "01/02/1980",
                "case_numbers": ["B 1700608", "B 9999999"],
            },
        ).json()

    assert body["pulled"] == ["B 1700608"]
    assert [f["case_number"] for f in body["failed"]] == ["B 9999999"]
    assert "could not be retrieved" in body["message"]


def test_choosing_nothing_is_refused(client):
    response = client.post(
        "/api/processing/clients/from-name",
        json={"full_name": "SYNTH, ALEX B", "case_numbers": ["  "]},
    )

    assert response.status_code == 400


def test_a_case_naming_somebody_else_is_flagged_and_can_be_separated(
    client, criminal_html
):
    mine = criminal_html.replace("SYNTHETIC DEFENDANT", "ALEX B SYNTH")
    other = criminal_html.replace("B 1700608", "B 2200111").replace(
        "SYNTHETIC DEFENDANT", "BOB OTHERPERSON"
    )
    with _clerk_returning({"B 1700608": mine, "B 2200111": other}):
        pulled = client.post(
            "/api/processing/clients/from-name",
            json={
                "full_name": "SYNTH, ALEX B",
                "case_numbers": ["B 1700608", "B 2200111"],
            },
        ).json()

    from api import server as api_server

    # As the old shared record would be: no alias vouching for the name.
    api_server._connection.execute("UPDATE clients SET aliases = NULL")
    api_server._connection.commit()

    def conflicts():
        # Scoped to the case that is fine: the count still spans the record.
        return client.get(
            "/api/processing/eligibility", params={"case_number": "B 1700608"}
        ).json()["name_conflicts"]

    assert conflicts() == [
        {"case_number": "B 2200111", "docket_name": "BOB OTHERPERSON"}
    ]
    stored = client.get("/api/processing/cases").json()["cases"]
    case_id = next(c["id"] for c in stored if c["case_number"] == "B 2200111")
    moved = client.post(f"/api/processing/cases/{case_id}/separate").json()

    assert moved["client_id"] != pulled["client_id"]
    assert conflicts() == []
    assert client.post(
        f"/api/processing/cases/{case_id}/separate"
    ).status_code == 400


def test_continuing_on_a_record_that_does_not_exist_is_refused(client):
    response = client.post(
        "/api/processing/clients/from-name",
        json={"full_name": "X", "case_numbers": ["B 1"], "client_id": 9999},
    )

    assert response.status_code == 400
