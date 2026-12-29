"""The reparse harness: does a stored record still match its own source page?

Every test here works by storing a case from a real fixture and then
changing the page underneath it. In production the page stays put and the
parser changes; the comparison being exercised is the same either way, and
this direction is the one a test can actually stage.
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

import pytest

from db import (
    format_report,
    ingest_case_search,
    initialize_database,
    reparse_all,
)
from scraper.hamilton_clerk import search_case_by_number

FIXTURES = (
    Path(__file__).resolve().parents[1] / "scraper" / "fixtures" / "clerk"
)

SEARCH_PAGE_HTML = (
    '<html><body><form id="cc_frm" method="post" action="/s"></form></body></html>'
)


def _search(case_number: str, summary_html: str):
    session = MagicMock()
    page = MagicMock(
        status_code=200,
        url="https://www.courtclerk.org/records-search/case-number-search/",
        text=SEARCH_PAGE_HTML,
        content=SEARCH_PAGE_HTML.encode(),
    )
    summary = MagicMock(
        status_code=200,
        url="https://www.courtclerk.org/data/case_summary.php",
        text=summary_html,
        content=summary_html.encode(),
    )
    session.get.return_value = page
    session.post.return_value = summary
    return search_case_by_number(case_number, session=session)


@pytest.fixture
def conn():
    connection = initialize_database(":memory:")
    yield connection
    connection.close()


@pytest.fixture
def client_id(conn):
    return conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Reparse Client') RETURNING id"
    ).fetchone()[0]


@pytest.fixture
def criminal_html() -> str:
    return (FIXTURES / "B_1700608_summary.html").read_text()


def _swap_snapshot(conn, snapshot_id: int, html: str) -> None:
    """Stand in for the parser changing under a page that never moved."""
    conn.execute(
        "UPDATE snapshots SET raw_content = ? WHERE id = ?",
        (html.encode(), snapshot_id),
    )
    conn.commit()


def test_clean_case_reports_no_findings(conn, client_id, criminal_html):
    result = _search("B 1700608", criminal_html)
    ingest_case_search(conn, client_id=client_id, result=result)

    report = reparse_all(conn)

    assert len(report.results) == 1
    assert report.ok
    assert report.flagged == []
    assert report.results[0].parsed_charges == 6
    assert report.results[0].stored_charges == 6


def test_charges_no_longer_readable_is_flagged(conn, client_id, criminal_html):
    """The case the harness exists for.

    Six charges stored, and the page they came from no longer yields any.
    """
    result = _search("B 1700608", criminal_html)
    ingest = ingest_case_search(conn, client_id=client_id, result=result)
    _swap_snapshot(conn, ingest.snapshot_id, criminal_html.replace("Count:", "Charge "))

    report = reparse_all(conn)

    assert not report.ok
    (flagged,) = report.flagged
    assert flagged.parsed_charges == 0
    assert flagged.stored_charges == 6
    assert any("6 are stored" in f for f in flagged.findings)
    assert any("Fails its checks today" in f for f in flagged.findings)


def test_page_for_a_different_case_is_flagged(conn, client_id, criminal_html):
    result = _search("B 1700608", criminal_html)
    ingest = ingest_case_search(conn, client_id=client_id, result=result)
    _swap_snapshot(
        conn,
        ingest.snapshot_id,
        (FIXTURES / "B_2602699-A_summary.html").read_text(),
    )

    report = reparse_all(conn)

    assert not report.ok
    (flagged,) = report.flagged
    assert any(
        "B 1700608" in f and "B 2602699-A" in f for f in flagged.findings
    )


def test_more_charges_than_stored_is_not_flagged(conn, client_id, criminal_html):
    """A gain is ordinary -- a staff edit, or a partial first ingest.

    Flagging it would bury the loss, which is the finding that matters.
    """
    result = _search("B 1700608", criminal_html)
    ingest = ingest_case_search(conn, client_id=client_id, result=result)
    conn.execute(
        "DELETE FROM charges WHERE case_id = ? AND count_number > 2",
        (ingest.case_id,),
    )
    conn.commit()

    report = reparse_all(conn)

    assert report.ok
    assert report.results[0].parsed_charges == 6
    assert report.results[0].stored_charges == 2


def test_pages_holding_no_summary_are_skipped_not_flagged(conn, client_id):
    """not_found and blocked pages are kept as evidence too."""
    miss = _search("B 0000000", "<html><body>No results found</body></html>")
    assert miss.status == "not_found"
    ingest_case_search(conn, client_id=client_id, result=miss)

    report = reparse_all(conn, include_history=True)

    assert report.results == []
    assert report.skipped_unparsable == 1
    assert report.ok


def test_default_sweep_covers_only_current_pages(conn, client_id, criminal_html):
    """Two scrapes of one case: the superseded page is not swept by default."""
    first = _search("B 1700608", criminal_html)
    ingest_case_search(conn, client_id=client_id, result=first)
    second = _search("B 1700608", criminal_html)
    ingest_case_search(conn, client_id=client_id, result=second)

    assert conn.execute("SELECT COUNT(*) FROM snapshots").fetchone()[0] == 2
    assert len(reparse_all(conn).results) == 1
    assert len(reparse_all(conn, include_history=True).results) == 2


def test_the_harness_never_writes(conn, client_id, criminal_html):
    """A reparse that silently rewrote records would be its own hazard."""
    result = _search("B 1700608", criminal_html)
    ingest = ingest_case_search(conn, client_id=client_id, result=result)
    _swap_snapshot(conn, ingest.snapshot_id, criminal_html.replace("Count:", "Charge "))

    before = conn.execute(
        "SELECT id, count_number, raw_offense_text FROM charges ORDER BY id"
    ).fetchall()
    reparse_all(conn)
    after = conn.execute(
        "SELECT id, count_number, raw_offense_text FROM charges ORDER BY id"
    ).fetchall()

    assert [tuple(r) for r in before] == [tuple(r) for r in after]


def test_report_reads_as_prose(conn, client_id, criminal_html):
    result = _search("B 1700608", criminal_html)
    ingest = ingest_case_search(conn, client_id=client_id, result=result)
    _swap_snapshot(conn, ingest.snapshot_id, criminal_html.replace("Count:", "Charge "))

    text = format_report(reparse_all(conn))

    assert "Reparsed 1 stored page" in text
    assert "1 of 1 no longer match their own source page" in text
    assert "B 1700608" in text
    assert "nothing in the database was touched" in text


def test_clean_report_says_so(conn, client_id, criminal_html):
    ingest_case_search(
        conn, client_id=client_id, result=_search("B 1700608", criminal_html)
    )
    text = format_report(reparse_all(conn))
    assert "Every stored record still matches the page it came from." in text


def test_empty_database_reports_nothing_to_check(conn):
    text = format_report(reparse_all(conn))
    assert "Nothing to check" in text
