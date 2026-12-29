"""The one check that can notice the Clerk changing its site.

Everything else in this suite parses pages we saved. That proves the parser
still does what it did, which is not the same as proving it still
understands courtclerk.org. Only a real request can tell us that, and the
cost of finding out late is that a reviewer finds out instead.

Deliberately not part of a merge gate: this fails when the Clerk is simply
down, which is not a reason to block anybody's pull request. It runs on a
schedule, with OJPC_LIVE_CANARY=1 set, and reports.

The case below is the public demo case this repository already uses in its
own examples and in deploy/check-ojpc.sh. One request per run.
"""

from __future__ import annotations

import os

import pytest

from scraper.hamilton_clerk import clerk_session, search_case_by_number

DEMO_CASE = os.environ.get("OJPC_DEMO_CASE", "B 2602699-A")

pytestmark = pytest.mark.live


@pytest.fixture(scope="module")
def live_result():
    with clerk_session() as session:
        return search_case_by_number(DEMO_CASE, session=session, timeout=60)


def test_the_clerk_still_answers(live_result):
    """A blocked result means we have been refused, not that the case is gone."""
    assert live_result.status != "blocked", live_result.message
    assert live_result.status != "form_missing", (
        "the search form moved or was renamed: " + live_result.message
    )
    assert live_result.status == "found", (
        f"{DEMO_CASE} did not come back found: "
        f"{live_result.status} -- {live_result.message}"
    )


def test_the_summary_still_parses_into_the_shape_we_expect(live_result):
    """Structure, not just a 200.

    deploy/check-ojpc.sh already proves the request round-trips; it asserts
    the response mentions a case number. That would pass on the day the
    charge rows stop parsing, which is the failure worth catching.
    """
    assert live_result.case_category == "criminal"
    assert live_result.convictions, "no charges parsed from a criminal docket"
    assert all(c.raw_offense_text for c in live_result.convictions)
    assert any(c.raw_statute_code for c in live_result.convictions), (
        "no ORC code parsed from any charge"
    )


def test_the_live_page_passes_its_own_checks(live_result):
    """The invariants must not false-positive on the real site either.

    A check that fires on a good page is worse than no check, and the only
    page that can prove it does not is the real one.
    """
    assert live_result.anomalies == [], live_result.anomalies
