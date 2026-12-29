"""Not-found handling: how we read a miss, and when we do not believe it.

A false "no such case" is the quietest wrong answer the search can give.
It looks authoritative, it sends the reviewer away from a case that exists,
and nothing about it looks like a failure.
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

import pytest

from scraper.hamilton_clerk import (
    ALL_COURTS,
    detect_courts,
    looks_like_a_miss,
    search_case_by_number,
)

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "clerk"
SEARCH_PAGE_HTML = (
    '<html><body><form id="cc_frm" method="post" action="/s"></form></body></html>'
)

# What the Clerk actually says for a case it does not have, verbatim.
MISS_HTML = (
    "<html><body><h1>Case Summary</h1><p>Case number B 9999999 was not "
    "found in Common Pleas Criminal</p></body></html>"
)


def _session(post_responses: list[str]):
    """A session whose POSTs answer with each page in turn."""
    session = MagicMock()
    session.get.return_value = MagicMock(
        status_code=200, url="u", text=SEARCH_PAGE_HTML,
        content=SEARCH_PAGE_HTML.encode(),
    )
    session.post.side_effect = [
        MagicMock(status_code=200, url="u", text=html, content=html.encode())
        for html in post_responses
    ]
    return session


# --- reading a miss ------------------------------------------------------


def test_the_real_miss_sentence_is_recognised():
    assert looks_like_a_miss(
        "Case number B 9999999 was not found in Common Pleas Criminal"
    )


def test_a_docket_that_merely_says_not_found_is_not_a_miss():
    """The old check sniffed for 'not found' anywhere on the page."""
    assert not looks_like_a_miss(
        "Count:1 THEFT 2913-02A1 Disposition: PROPERTY NOT FOUND AT SCENE"
    )


def test_the_other_known_empty_phrasing_is_recognised():
    assert looks_like_a_miss("No results were returned for your search.")


def test_a_page_we_cannot_classify_is_not_called_a_miss():
    """An unrecognised page must not become "this case does not exist".

    That is the worst answer available: it reads as authoritative and sends
    the reviewer away. It becomes an error instead, which is loud and keeps
    its snapshot for the reparse harness.
    """
    session = _session(["<html><body>Something new and unexpected</body></html>"])

    result = search_case_by_number("B 1700608", session=session)

    assert result.status == "error"
    assert result.status != "not_found"


# --- not believing a miss too quickly ------------------------------------


def test_a_narrow_search_is_widened_before_a_miss_is_accepted():
    """detect_courts reads the court off the number format. It can be wrong.

    When it is, the site answers correctly that the court we asked has no
    such case, and the reviewer is told the case does not exist.
    """
    assert detect_courts("B 1700608") == ["court[CCR]"]
    found_html = (FIXTURES / "B_1700608_summary.html").read_text()
    session = _session([MISS_HTML, found_html])

    result = search_case_by_number("B 1700608", session=session)

    assert result.status == "found"
    assert len(result.convictions) == 6
    assert session.post.call_count == 2
    assert set(result.court_keys) == set(ALL_COURTS)


def test_a_genuine_miss_stays_a_miss():
    session = _session([MISS_HTML, MISS_HTML])

    result = search_case_by_number("B 1700608", session=session)

    assert result.status == "not_found"
    assert session.post.call_count == 2
    # The first, narrower answer is the one reported: it names the court the
    # case number pointed at.
    assert result.court_keys == ["court[CCR]"]


def test_an_unrecognised_format_is_not_searched_twice():
    """detect_courts already asks every court, so there is nothing to widen."""
    session = _session([MISS_HTML])

    result = search_case_by_number("ZZ-404", session=session)

    assert result.status == "not_found"
    assert session.post.call_count == 1


def test_widening_does_not_override_a_real_failure():
    """A block on the second attempt must not become the answer."""
    blocked = MagicMock(
        status_code=200,
        url="https://www.courtclerk.org/access_denied.php",
        text="denied",
        content=b"denied",
    )
    session = MagicMock()
    session.get.return_value = MagicMock(
        status_code=200, url="u", text=SEARCH_PAGE_HTML,
        content=SEARCH_PAGE_HTML.encode(),
    )
    session.post.side_effect = [
        MagicMock(status_code=200, url="u", text=MISS_HTML, content=MISS_HTML.encode()),
        blocked,
    ]

    result = search_case_by_number("B 1700608", session=session)

    # Blocked is not "found", so it is returned rather than the miss: the
    # reviewer needs to know the site refused us, not that nothing is there.
    assert result.status == "blocked"
