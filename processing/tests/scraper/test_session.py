"""How the scraper talks to the Clerk: retries, pacing, and request count.

These are the properties that decide whether a lookup of one client's eight
cases is a steady walk or a burst that earns an access_denied, and whether a
dropped connection reaches the reviewer as "Search failed" for a case that
would have loaded a second later.
"""

from __future__ import annotations

import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest.mock import MagicMock

import pytest
import requests

from scraper.hamilton_clerk import (
    DEFAULT_MIN_INTERVAL,
    DEFAULT_RETRIES,
    RETRY_STATUSES,
    ClerkSession,
    clerk_session,
    search_case_by_number,
)

SEARCH_PAGE_HTML = (
    '<html><body><form id="cc_frm" method="post" action="/s"></form></body></html>'
)
SUMMARY_HTML = """<table id="case_summary_table">
  <tr><td>Case Number:</td><td>B 1700608</td></tr>
  <tr><td>Court:</td><td>Common Pleas Criminal</td></tr>
  <tr><td>Case Type:</td><td>5 - WARRANT ON INDICTMENT</td></tr>
  <tr><td>Count:1</td><td>ROBBERY 2911-02A2 ORCN</td></tr>
</table>"""


# --- retry configuration -------------------------------------------------


def test_retries_are_mounted_for_both_schemes():
    session = ClerkSession(min_interval=0)
    try:
        for scheme in ("https://", "http://"):
            retry = session.get_adapter(scheme + "www.courtclerk.org").max_retries
            assert retry.total == DEFAULT_RETRIES
    finally:
        session.close()


def test_the_search_post_is_retried():
    """The search is a POST, but it is a read.

    requests does not retry POST by default, which would leave the one
    request that matters unprotected.
    """
    session = ClerkSession(min_interval=0)
    try:
        retry = session.get_adapter("https://www.courtclerk.org").max_retries
        assert "POST" in retry.allowed_methods
        assert "GET" in retry.allowed_methods
    finally:
        session.close()


def test_only_transient_statuses_are_retried():
    """403 and 404 are answers, not failures."""
    session = ClerkSession(min_interval=0)
    try:
        retry = session.get_adapter("https://www.courtclerk.org").max_retries
        assert tuple(retry.status_forcelist) == RETRY_STATUSES
        assert 403 not in retry.status_forcelist
        assert 404 not in retry.status_forcelist
        # The callers read status codes and build a CaseSearchResult from
        # them; raising would bypass that.
        assert retry.raise_on_status is False
    finally:
        session.close()


def test_retry_count_and_interval_come_from_the_environment(monkeypatch):
    monkeypatch.setenv("OJPC_CLERK_RETRIES", "7")
    monkeypatch.setenv("OJPC_CLERK_MIN_INTERVAL", "0.25")
    session = ClerkSession()
    try:
        assert session.get_adapter("https://x").max_retries.total == 7
        assert session._min_interval == 0.25
    finally:
        session.close()


@pytest.mark.parametrize("bad", ["", "   ", "soon", "-1"])
def test_unusable_overrides_fall_back_to_the_defaults(monkeypatch, bad):
    """A set-but-nonsense value must not disable pacing silently."""
    monkeypatch.setenv("OJPC_CLERK_MIN_INTERVAL", bad)
    session = ClerkSession()
    try:
        assert session._min_interval == DEFAULT_MIN_INTERVAL
    finally:
        session.close()


# --- pacing --------------------------------------------------------------


def _stub_transport(monkeypatch, calls: list[str]):
    """Replace the real transport, keeping ClerkSession.request on top."""

    def fake(self, method, url, *args, **kwargs):
        calls.append(f"{method} {url}")
        response = MagicMock()
        response.status_code = 200
        response.url = url
        response.text = SEARCH_PAGE_HTML if "case-number-search" in url else SUMMARY_HTML
        response.content = response.text.encode()
        return response

    monkeypatch.setattr(requests.Session, "request", fake)


def test_the_first_request_is_not_delayed(monkeypatch):
    calls: list[str] = []
    _stub_transport(monkeypatch, calls)
    session = ClerkSession(min_interval=5)
    started = time.monotonic()
    session.get("https://www.courtclerk.org/x")
    assert time.monotonic() - started < 1
    assert len(calls) == 1


def test_later_requests_on_one_session_are_spaced(monkeypatch):
    calls: list[str] = []
    _stub_transport(monkeypatch, calls)
    session = ClerkSession(min_interval=0.2)

    started = time.monotonic()
    session.get("https://www.courtclerk.org/a")
    session.get("https://www.courtclerk.org/b")
    session.get("https://www.courtclerk.org/c")
    elapsed = time.monotonic() - started

    # Two gaps between three requests.
    assert elapsed >= 0.4
    assert len(calls) == 3


def test_separate_sessions_share_one_gap(monkeypatch):
    """The Clerk sees one server, however many sessions are behind it."""
    calls: list[str] = []
    _stub_transport(monkeypatch, calls)

    started = time.monotonic()
    for _ in range(3):
        session = ClerkSession(min_interval=0.2)
        session.get("https://www.courtclerk.org/x")
        session.close()

    assert time.monotonic() - started >= 0.4


def test_simultaneous_pulls_take_turns(monkeypatch):
    """Two reviewers at once must not double the rate, or overlap."""
    spans: list[tuple[float, float]] = []

    def fake(self, method, url, *args, **kwargs):
        began = time.monotonic()
        time.sleep(0.02)
        spans.append((began, time.monotonic()))
        return MagicMock(status_code=200, url=url)

    monkeypatch.setattr(requests.Session, "request", fake)

    def pull():
        with clerk_session(min_interval=0.05) as session:
            for _ in range(3):
                session.get("https://www.courtclerk.org/x")

    threads = [threading.Thread(target=pull) for _ in range(3)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    spans.sort()
    assert len(spans) == 9
    for (_, ended), (began, _) in zip(spans, spans[1:]):
        assert began - ended >= 0.045


# --- request count across a multi-case lookup ----------------------------


def test_a_shared_session_stops_refetching_the_search_page(monkeypatch):
    """Two requests for the first case, one for every case after it."""
    calls: list[str] = []
    _stub_transport(monkeypatch, calls)

    with clerk_session(min_interval=0) as session:
        for number in ("B 1700608", "B 1700609", "B 1700610"):
            search_case_by_number(number, session=session)

    gets = [c for c in calls if c.startswith("GET")]
    posts = [c for c in calls if c.startswith("POST")]
    assert len(gets) == 1, "the search page should be fetched once per session"
    assert len(posts) == 3, "each case still needs its own search"


def test_an_unshared_session_fetches_the_search_page_every_time(monkeypatch):
    monkeypatch.setenv("OJPC_CLERK_MIN_INTERVAL", "0")
    calls: list[str] = []
    _stub_transport(monkeypatch, calls)

    for number in ("B 1700608", "B 1700609", "B 1700610"):
        search_case_by_number(number)

    assert len([c for c in calls if c.startswith("GET")]) == 3


def test_a_plain_session_still_works(monkeypatch):
    """Callers passing their own Session must not hit the cache path."""
    calls: list[str] = []
    _stub_transport(monkeypatch, calls)

    result = search_case_by_number("B 1700608", session=requests.Session())

    assert result.status == "found"
    assert len([c for c in calls if c.startswith("GET")]) == 1


# --- retries, against a server that actually fails -----------------------


class _FlakyHandler(BaseHTTPRequestHandler):
    """503 for the first `failures` requests, then 200."""

    failures = 2
    seen = 0
    status = 503
    retry_after: str | None = None

    def do_GET(self):  # noqa: N802 - BaseHTTPRequestHandler's spelling
        type(self).seen += 1
        if type(self).seen <= type(self).failures:
            self.send_response(type(self).status)
            if type(self).retry_after:
                self.send_header("Retry-After", type(self).retry_after)
            self.end_headers()
            self.wfile.write(b"busy")
            return
        body = b"recovered"
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):  # keep the test output quiet
        return


@pytest.fixture
def flaky_server():
    _FlakyHandler.seen = 0
    server = HTTPServer(("127.0.0.1", 0), _FlakyHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()
        server.server_close()


def test_a_transient_503_is_retried_not_surfaced(flaky_server):
    """The point of the whole exercise.

    Without retries this is "Search failed" in front of a reviewer, for a
    site that was fine a second later.
    """
    session = ClerkSession(min_interval=0, retries=3)
    try:
        response = session.get(flaky_server + "/anything", timeout=10)
    finally:
        session.close()

    assert response.status_code == 200
    assert response.content == b"recovered"
    assert _FlakyHandler.seen == 3


def test_retries_give_up_rather_than_hammer(flaky_server):
    """A site that is down stays down; two attempts and we report it."""
    _FlakyHandler.failures = 99
    try:
        session = ClerkSession(min_interval=0, retries=1)
        try:
            response = session.get(flaky_server + "/anything", timeout=10)
        finally:
            session.close()
        assert response.status_code == 503
        assert _FlakyHandler.seen == 2
    finally:
        _FlakyHandler.failures = 2


def test_retries_keep_the_gap_too(flaky_server):
    """urllib3 sends its first retry at once unless told otherwise."""
    session = ClerkSession(min_interval=0.3, retries=1)
    started = time.monotonic()
    try:
        session.get(flaky_server + "/anything", timeout=10)
    finally:
        session.close()

    assert _FlakyHandler.seen == 2
    assert time.monotonic() - started >= 0.3


def test_a_long_retry_after_is_handed_back_not_waited_out(
    flaky_server, monkeypatch
):
    """Everybody queues behind the request in flight, so it cannot sleep an hour."""
    monkeypatch.setattr(_FlakyHandler, "status", 429)
    monkeypatch.setattr(_FlakyHandler, "retry_after", "3600")
    session = ClerkSession(min_interval=0, retries=3)
    started = time.monotonic()
    try:
        response = session.get(flaky_server + "/anything", timeout=10)
    finally:
        session.close()

    assert response.status_code == 429
    assert _FlakyHandler.seen == 1
    assert session.refused is True
    assert time.monotonic() - started < 5
