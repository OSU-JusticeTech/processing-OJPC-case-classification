"""A record-level assessment needs a record-level warning.

Eligibility is computed across every case a client has -- the felony count
in R.C. 2953.32(A)(1)(i) is a record-level question -- so reading the
warning off the one case a reviewer happens to be looking at misses the
shape that matters: one readable case and one that failed to parse produces
a full set of charge cards, and charge cards read as the whole picture.
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

import pytest

from db import ingest_case_search, initialize_database
from scraper.hamilton_clerk import search_case_by_number
from workflow import anomalies_for_client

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
        "INSERT INTO clients (full_name) VALUES ('Two Cases') RETURNING id"
    ).fetchone()[0]


@pytest.fixture
def criminal_html() -> str:
    return (FIXTURES / "B_1700608_summary.html").read_text()


def test_a_client_with_no_drift_is_not_flagged(conn, client_id, criminal_html):
    ingest_case_search(
        conn, client_id=client_id, result=_search("B 1700608", criminal_html)
    )

    assert anomalies_for_client(conn, client_id=client_id) == []


def test_one_bad_case_among_good_ones_is_reported(
    conn, client_id, criminal_html
):
    """The dangerous shape: the assessment looks populated and is not."""
    ingest_case_search(
        conn, client_id=client_id, result=_search("B 1700608", criminal_html)
    )
    drifted = criminal_html.replace("Count:", "Charge ").replace(
        "B 1700608", "B 1700609"
    )
    ingest_case_search(
        conn, client_id=client_id, result=_search("B 1700609", drifted)
    )

    flagged = anomalies_for_client(conn, client_id=client_id)

    assert [entry["case_number"] for entry in flagged] == ["B 1700609"]
    assert flagged[0]["anomalies"]


def test_a_scoped_assessment_gets_a_scoped_warning(
    conn, client_id, criminal_html
):
    """Scoped to one case, so the two always agree about what they describe."""
    ingest_case_search(
        conn, client_id=client_id, result=_search("B 1700608", criminal_html)
    )
    drifted = criminal_html.replace("Count:", "Charge ").replace(
        "B 1700608", "B 1700609"
    )
    ingest_case_search(
        conn, client_id=client_id, result=_search("B 1700609", drifted)
    )
    good_id = int(
        conn.execute(
            "SELECT id FROM cases WHERE case_number = 'B 1700608'"
        ).fetchone()[0]
    )

    assert anomalies_for_client(conn, client_id=client_id, case_id=good_id) == []


def test_another_client_s_drift_is_not_borrowed(conn, client_id, criminal_html):
    other = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Someone Else') RETURNING id"
    ).fetchone()[0]
    ingest_case_search(
        conn,
        client_id=other,
        result=_search("B 1700608", criminal_html.replace("Count:", "Charge ")),
    )

    assert anomalies_for_client(conn, client_id=client_id) == []
    assert anomalies_for_client(conn, client_id=other)


def test_a_seeded_case_with_no_snapshot_is_never_flagged(conn, client_id):
    """Hand-entered and demo cases have no page to be judged against."""
    conn.execute(
        """
        INSERT INTO cases (client_id, court, case_number, status, case_category)
        VALUES (?, 'Hamilton County', 'SYN-1001', 'closed', 'criminal')
        """,
        (client_id,),
    )
    conn.commit()

    assert anomalies_for_client(conn, client_id=client_id) == []
