"""A flagged case must stay flagged when it is read back out again.

The checks the scraper runs are only worth having if they survive the trip
through the database. A case stored from a bad scrape is opened again
tomorrow, and if it loads clean the reviewer sees a criminal case with no
charges under a reassuring notice -- the same failure the checks exist to
stop, one step later.
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

import pytest

from db import ingest_case_search, initialize_database
from scraper.hamilton_clerk import search_case_by_number
from workflow import get_cases_from_db, resolve_case_for_ui

FIXTURES = (
    Path(__file__).resolve().parents[1] / "scraper" / "fixtures" / "clerk"
)
SEARCH_PAGE_HTML = (
    '<html><body><form id="cc_frm" method="post" action="/s"></form></body></html>'
)


def _search(case_number: str, summary_html: str):
    session = MagicMock()
    session.get.return_value = MagicMock(
        status_code=200, url="u", text=SEARCH_PAGE_HTML,
        content=SEARCH_PAGE_HTML.encode(),
    )
    session.post.return_value = MagicMock(
        status_code=200, url="u", text=summary_html,
        content=summary_html.encode(),
    )
    return search_case_by_number(case_number, session=session)


@pytest.fixture
def conn():
    connection = initialize_database(":memory:")
    yield connection
    connection.close()


@pytest.fixture
def client_id(conn):
    return conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Stored Flags') RETURNING id"
    ).fetchone()[0]


@pytest.fixture
def criminal_html() -> str:
    return (FIXTURES / "B_1700608_summary.html").read_text()


def test_a_clean_case_is_not_flagged_on_read(conn, client_id, criminal_html):
    ingest_case_search(
        conn, client_id=client_id, result=_search("B 1700608", criminal_html)
    )

    payload = resolve_case_for_ui(conn, client_id=client_id, case_number="B 1700608")

    assert payload["search"]["status"] == "found"
    assert payload["search"]["anomalies"] == []
    assert payload["case"]["anomalies"] == []
    assert payload["notice"] == "Loaded stored case B 1700608."


def test_a_suspect_case_is_still_suspect_when_loaded_from_the_database(
    conn, client_id, criminal_html
):
    """The gap this exists to close."""
    drifted = criminal_html.replace("Count:", "Charge ")
    scrape = _search("B 1700608", drifted)
    assert scrape.status == "suspect"
    ingest_case_search(conn, client_id=client_id, result=scrape)

    payload = resolve_case_for_ui(conn, client_id=client_id, case_number="B 1700608")

    assert payload["source"] == "database"
    assert payload["search"]["status"] == "suspect"
    assert payload["search"]["anomalies"]
    assert payload["case"]["anomalies"]
    # No reassuring green notice over a warning.
    assert payload["notice"] is None


def test_every_case_payload_carries_its_own_anomalies(
    conn, client_id, criminal_html
):
    """Any screen that shows a case can show the flag, so none can lose it."""
    ingest_case_search(
        conn,
        client_id=client_id,
        result=_search("B 1700608", criminal_html.replace("Count:", "Charge ")),
    )

    (case,) = get_cases_from_db(conn, "B 1700608")

    assert "anomalies" in case
    assert any("relabelled" in a for a in case["anomalies"])


def test_a_case_with_no_snapshot_is_never_flagged(conn, client_id):
    """Seeded and hand-entered cases have no page to be judged against."""
    conn.execute(
        """
        INSERT INTO cases (client_id, court, case_number, status, case_category)
        VALUES (?, 'Common Pleas Criminal', 'SYN-1001', 'closed', 'criminal')
        """,
        (client_id,),
    )
    conn.commit()

    (case,) = get_cases_from_db(conn, "SYN-1001")

    assert case["anomalies"] == []


def test_charges_entered_by_staff_clear_the_no_charges_flag(
    conn, client_id, criminal_html
):
    """The flag describes the record, not the parse that made it.

    If the page yielded nothing but a reviewer has since entered the
    charges, the record is whole and repeating the warning is noise.
    """
    scrape = _search("B 1700608", criminal_html.replace("Count:", "Charge "))
    ingest = ingest_case_search(conn, client_id=client_id, result=scrape)
    assert get_cases_from_db(conn, "B 1700608")[0]["anomalies"]

    conn.execute(
        """
        INSERT INTO charges (case_id, count_number, raw_offense_text, outcome)
        VALUES (?, 1, 'ROBBERY 2911-02A2 ORCN', 'convicted')
        """,
        (ingest.case_id,),
    )
    conn.commit()

    assert get_cases_from_db(conn, "B 1700608")[0]["anomalies"] == []


def test_a_parser_fix_clears_the_flag_without_a_migration(
    conn, client_id, criminal_html
):
    """Recomputed, not persisted.

    The stored page is the evidence; the verdict on it is always today's.
    """
    ingest = ingest_case_search(
        conn,
        client_id=client_id,
        result=_search("B 1700608", criminal_html.replace("Count:", "Charge ")),
    )
    assert get_cases_from_db(conn, "B 1700608")[0]["anomalies"]

    # Stand in for the parser learning to read the new markup: the same case,
    # rescraped from a page it does understand.
    ingest_case_search(
        conn, client_id=client_id, result=_search("B 1700608", criminal_html)
    )

    case = get_cases_from_db(conn, "B 1700608")[0]
    assert case["anomalies"] == []
    assert case["id"] == ingest.case_id
