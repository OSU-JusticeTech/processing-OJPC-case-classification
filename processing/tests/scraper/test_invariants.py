"""Parse invariants: the scraper must say so when it quietly found less.

The failure these guard against is not a crash. When the Clerk changes its
markup the parser keeps working and returns a smaller answer -- a criminal
docket with no counts reads downstream exactly like a criminal docket with
nothing on it. Every test here is a page the old parser accepted happily.
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

import pytest

from db import ingest_case_search, initialize_database
from scraper.hamilton_clerk import (
    PARSED_STATUSES,
    CaseSearchResult,
    ParsedConviction,
    check_invariants,
    search_case_by_number,
)

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "clerk"

SEARCH_PAGE_HTML = (
    '<html><body><form id="cc_frm" method="post" action="/s"></form></body></html>'
)


def _search(case_number: str, summary_html: str) -> CaseSearchResult:
    """Drive the real entry point with a canned search page and summary."""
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
def criminal_html() -> str:
    return (FIXTURES / "B_1700608_summary.html").read_text()


@pytest.fixture
def civil_html() -> str:
    return (FIXTURES / "A_9707417_summary.html").read_text()


# --- the pages as they are today must stay clean -------------------------
# A check that fires on a good page is worse than no check: the warning stops
# being read.


def test_real_criminal_fixture_has_no_anomalies(criminal_html):
    result = _search("B 1700608", criminal_html)
    assert result.status == "found"
    assert result.anomalies == []
    assert len(result.convictions) == 6


def test_real_civil_fixture_has_no_anomalies(civil_html):
    """A civil docket legitimately has no counts, so absence is not suspect."""
    result = _search("A 9707417", civil_html)
    assert result.status == "found"
    assert result.anomalies == []
    assert result.convictions == []


# --- the drift the checks exist for --------------------------------------


def test_relabelled_count_rows_become_suspect(criminal_html):
    """The whole reason for this file.

    Six felony counts, one renamed column, and the old parser returned a
    clean "found" with nothing to seal.
    """
    drifted = criminal_html.replace("Count:", "Charge ")
    result = _search("B 1700608", drifted)

    assert result.status == "suspect"
    assert result.convictions == []
    assert any("relabelled" in a for a in result.anomalies)


def test_charge_bearing_docket_with_no_counts_is_suspect():
    """No count-ish words on the page, so the generic message applies."""
    html = """<table id="case_summary_table">
      <tr><td>Case Number:</td><td>B 9900001</td></tr>
      <tr><td>Court:</td><td>Common Pleas Criminal</td></tr>
      <tr><td>Case Caption:</td><td>STATE OF OHIO vs. SYNTHETIC</td></tr>
      <tr><td>Filed Date:</td><td>01/01/2020</td></tr>
    </table>"""
    result = _search("B 9900001", html)

    assert result.status == "suspect"
    assert any("criminal case" in a for a in result.anomalies)


def test_summary_for_a_different_case_is_suspect(criminal_html):
    """Asking for one case and being handed another is never acceptable."""
    other = (FIXTURES / "B_2602699-A_summary.html").read_text()
    result = _search("B 1700608", other)

    assert result.status == "suspect"
    assert any("B 2602699-A" in a and "B 1700608" in a for a in result.anomalies)


def test_gutted_summary_table_is_suspect():
    html = (
        '<table id="case_summary_table">'
        "<tr><td>Case Number:</td><td>B 1700608</td></tr>"
        "</table>"
    )
    result = _search("B 1700608", html)

    assert result.status == "suspect"
    assert any("layout" in a for a in result.anomalies)


def test_case_number_comparison_ignores_spacing_and_punctuation():
    """'B 2602699-A' and 'B2602699A' are the same case, not a mismatch."""
    anomalies = check_invariants(
        requested_case_number="B2602699A",
        fields=[
            ("Case Number", "B 2602699-A"),
            ("Court", "Common Pleas Criminal"),
            ("Case Type", "5 - WARRANT ON INDICTMENT"),
        ],
        convictions=[ParsedConviction(count_number=1, raw_offense_text="THEFT M1")],
        case_category="criminal",
    )
    assert anomalies == []


# --- what a suspect result does to the database --------------------------


@pytest.fixture
def conn():
    connection = initialize_database(":memory:")
    yield connection
    connection.close()


@pytest.fixture
def client_id(conn):
    return conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Invariant Client') RETURNING id"
    ).fetchone()[0]


def test_suspect_result_is_still_stored(conn, client_id, criminal_html):
    """Refusing to store it would tell the reviewer the case does not exist."""
    result = _search("B 1700608", criminal_html.replace("Count:", "Charge "))
    assert result.status == "suspect"

    ingest = ingest_case_search(conn, client_id=client_id, result=result)

    assert ingest.case_id is not None
    assert ingest.snapshot_id is not None
    assert "did not pass its checks" in ingest.message
    stored = conn.execute(
        "SELECT raw_content FROM snapshots WHERE id = ?", (ingest.snapshot_id,)
    ).fetchone()
    assert stored["raw_content"], "the page itself must be kept for reparsing"


def test_suspect_refresh_does_not_delete_known_charges(
    conn, client_id, criminal_html
):
    """The data-loss case.

    Good scrape today, site drifts tomorrow, reviewer hits Refresh. Replacing
    charges on a parse we have already flagged would turn a caught failure
    into six deleted charge rows.
    """
    good = _search("B 1700608", criminal_html)
    first = ingest_case_search(conn, client_id=client_id, result=good)
    assert len(first.charge_ids) == 6

    drifted = _search("B 1700608", criminal_html.replace("Count:", "Charge "))
    assert drifted.status == "suspect"
    ingest_case_search(conn, client_id=client_id, result=drifted)

    remaining = conn.execute(
        "SELECT COUNT(*) AS n FROM charges WHERE case_id = ?", (first.case_id,)
    ).fetchone()["n"]
    assert remaining == 6


def test_parsed_statuses_cover_found_and_suspect():
    """Anything gating on 'did we get a case' must accept both."""
    assert PARSED_STATUSES == {"found", "suspect"}
    assert _search("B 1700608", "<html><body>No results</body></html>").status not in (
        PARSED_STATUSES
    )
