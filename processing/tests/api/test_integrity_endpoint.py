"""The reparse harness, reachable without anyone remembering a script.

It has to run from the app rather than from CI, because the thing it checks
-- a database of collected cases -- never leaves the machine the app runs
on, by design.
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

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


def _store(connection, client_id: int, case_number: str, summary_html: str):
    from db import ingest_case_search
    from scraper.hamilton_clerk import search_case_by_number

    session = MagicMock()
    session.get.return_value = MagicMock(
        status_code=200, url="u", text=SEARCH_PAGE_HTML,
        content=SEARCH_PAGE_HTML.encode(),
    )
    session.post.return_value = MagicMock(
        status_code=200, url="u", text=summary_html,
        content=summary_html.encode(),
    )
    ingest_case_search(
        connection,
        client_id=client_id,
        result=search_case_by_number(case_number, session=session),
    )


@pytest.fixture
def criminal_html() -> str:
    return (FIXTURES / "B_1700608_summary.html").read_text()


def test_an_empty_database_is_clean(client):
    body = client.get("/api/processing/cases/integrity").json()

    assert body["ok"] is True
    assert body["findings"] == []


def test_a_matching_record_is_clean(client, criminal_html):
    from api import server as api_server

    _store(api_server._connection, api_server._client_id, "B 1700608", criminal_html)

    body = client.get("/api/processing/cases/integrity").json()

    assert body["ok"] is True
    assert body["checked"] >= 1
    assert body["findings"] == []


def test_charges_lost_since_the_scrape_are_reported(client, criminal_html):
    """Stored six charges, and today's parser reads none off the same page."""
    from api import server as api_server

    connection = api_server._connection
    _store(connection, api_server._client_id, "B 1700608", criminal_html)
    # Rewrite the stored page so today's parser cannot find the counts, which
    # is what a change on the Clerk's side looks like from in here.
    connection.execute(
        "UPDATE snapshots SET raw_content = ?",
        (criminal_html.replace("Count:", "Charge ").encode(),),
    )
    connection.commit()

    body = client.get("/api/processing/cases/integrity").json()

    assert body["ok"] is False
    assert len(body["findings"]) == 1
    finding = body["findings"][0]
    assert finding["case_number"] == "B 1700608"
    assert finding["stored_charges"] == 6
    assert finding["parsed_charges"] == 0
    assert any("charge" in f.lower() for f in finding["findings"])


def test_the_check_rewrites_nothing(client, criminal_html):
    """A parser that has got worse must not overwrite good records."""
    from api import server as api_server

    connection = api_server._connection
    _store(connection, api_server._client_id, "B 1700608", criminal_html)
    connection.execute(
        "UPDATE snapshots SET raw_content = ?",
        (criminal_html.replace("Count:", "Charge ").encode(),),
    )
    connection.commit()

    before = connection.execute("SELECT COUNT(*) FROM charges").fetchone()[0]
    client.get("/api/processing/cases/integrity")
    after = connection.execute("SELECT COUNT(*) FROM charges").fetchone()[0]

    assert before == after == 6


# --- the same warning, on the assessment itself -------------------------


def test_the_assessment_names_the_case_that_did_not_parse(client, criminal_html):
    """Eligibility spans every case, so its warning must too.

    A client with one readable case and one that failed to parse gets a
    full set of charge cards, and charge cards read as the whole picture.
    """
    from api import server as api_server

    connection = api_server._connection
    _store(connection, api_server._client_id, "B 1700608", criminal_html)
    drifted = criminal_html.replace("Count:", "Charge ").replace(
        "B 1700608", "B 1700609"
    )
    _store(connection, api_server._client_id, "B 1700609", drifted)

    body = client.get("/api/processing/eligibility").json()

    flagged = body["case_anomalies"]
    assert [entry["case_number"] for entry in flagged] == ["B 1700609"]
    assert flagged[0]["anomalies"]
    # The assessment still carries the charges it could read.
    assert body["charges"]


def test_a_clean_client_carries_an_empty_warning_list(client, criminal_html):
    from api import server as api_server

    _store(api_server._connection, api_server._client_id, "B 1700608", criminal_html)

    body = client.get("/api/processing/eligibility").json()

    assert body["case_anomalies"] == []
