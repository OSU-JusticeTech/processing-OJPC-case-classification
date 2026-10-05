"""Unit tests for the Hamilton Clerk scraper component (no live network)."""

from __future__ import annotations

import sys
from pathlib import Path
from unittest.mock import MagicMock

import pytest
from bs4 import BeautifulSoup

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from scraper.hamilton_clerk import (  # noqa: E402
    extract_convictions,
    infer_case_status,
    normalize_case_number,
    parse_case_summary,
    search_case_by_number,
    detect_courts,
)

SYNTHETIC_SUMMARY_HTML = """
<html><body>
<form id="cc_frm" method="post" action="/records-search/case-number-search/"></form>
<table id="case_summary_table">
  <tr><td>Case Number:</td><td>SYN-7007</td></tr>
  <tr><td>Court:</td><td>Common Pleas Criminal</td></tr>
  <tr><td>Case Status:</td><td>Closed</td></tr>
  <tr><td>Count:1</td><td>THEFT M1</td></tr>
  <tr><td>Count:2</td><td>RECEIVING STOLEN PROPERTY F5</td></tr>
</table>
</body></html>
"""

SEARCH_PAGE_HTML = """
<html><body>
<form id="cc_frm" method="post" action="/records-search/case-number-search/"></form>
</body></html>
"""


def test_normalize_and_detect_courts():
    assert normalize_case_number("  B   2602699-A ") == "B 2602699-A"
    assert detect_courts("B 2602699-A") == ["court[CCR]"]
    assert detect_courts("A 9707417") == ["court[CCV]"]
    assert detect_courts("98CV04000") == ["court[MCV]"]


def test_parse_case_summary_and_convictions():
    soup = BeautifulSoup(SYNTHETIC_SUMMARY_HTML, "html.parser")
    fields = parse_case_summary(soup)
    assert ("Case Number", "SYN-7007") in fields
    convictions = extract_convictions(fields)
    assert len(convictions) == 2
    assert convictions[0].count_number == 1
    assert convictions[0].degree == "M1"
    assert convictions[1].degree == "F5"
    assert infer_case_status(fields) == "closed"


def test_search_case_by_number_found_with_mock_session():
    session = MagicMock()

    search_response = MagicMock()
    search_response.status_code = 200
    search_response.url = "https://www.courtclerk.org/records-search/case-number-search/"
    search_response.text = SEARCH_PAGE_HTML
    search_response.content = SEARCH_PAGE_HTML.encode("utf-8")

    result_response = MagicMock()
    result_response.status_code = 200
    result_response.url = "https://www.courtclerk.org/records-search/case-number-search/?q=1"
    result_response.text = SYNTHETIC_SUMMARY_HTML
    result_response.content = SYNTHETIC_SUMMARY_HTML.encode("utf-8")

    session.get.return_value = search_response
    session.post.return_value = result_response

    result = search_case_by_number("SYN-7007", session=session)

    assert result.status == "found"
    assert result.case_number == "SYN-7007"
    assert result.case_status == "closed"
    assert result.court_name == "Common Pleas Criminal"
    assert len(result.convictions) == 2
    assert result.content_sha256
    assert result.raw_content
    session.post.assert_called_once()


def test_search_case_by_number_blocked():
    session = MagicMock()
    search_response = MagicMock()
    search_response.status_code = 200
    search_response.url = "https://www.courtclerk.org/records-search/case-number-search/"
    search_response.text = SEARCH_PAGE_HTML
    search_response.content = SEARCH_PAGE_HTML.encode("utf-8")

    blocked = MagicMock()
    blocked.status_code = 200
    blocked.url = "https://www.courtclerk.org/access_denied.php"
    blocked.content = b"denied"
    blocked.text = "denied"

    session.get.return_value = search_response
    session.post.return_value = blocked

    result = search_case_by_number("SYN-8008", session=session)
    assert result.status == "blocked"
