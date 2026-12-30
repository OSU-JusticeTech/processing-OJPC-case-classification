"""One person's record must not absorb another person's cases.

Every lookup used to attach to a single shared client row. That was not
just untidy: the felony tally in R.C. 2953.32(A)(1)(i) is counted across a
person's whole record, so an assessment counted the felonies of everybody
else who had ever been looked up on the same installation. The same case,
on the same screen, produced a different legal answer depending on who had
been searched before it.
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

import scraper.hamilton_clerk as hc
from db import initialize_database
from eligibility import ensure_rules_ready
from eligibility.loader import load_charge_inputs
from eligibility.seed import map_charges_to_offenses
from eligibility.service import select_ruleset
from workflow import client_for_case, resolve_case_for_ui

FIXTURES = (
    Path(__file__).resolve().parents[1] / "scraper" / "fixtures" / "clerk"
)
SEARCH_PAGE_HTML = (
    '<html><body><form id="cc_frm" method="post" action="/s"></form></body></html>'
)


@pytest.fixture
def conn():
    connection = initialize_database(":memory:")
    ensure_rules_ready(connection)
    yield connection
    connection.close()


@pytest.fixture
def criminal_html() -> str:
    return (FIXTURES / "B_1700608_summary.html").read_text()


def _lookup(connection, case_number: str, name: str, criminal_html: str):
    page = criminal_html.replace("B 1700608", case_number).replace(
        "SYNTHETIC DEFENDANT", name
    )
    session = MagicMock()
    session.get.return_value = MagicMock(
        status_code=200, url="u", text=SEARCH_PAGE_HTML,
        content=SEARCH_PAGE_HTML.encode(),
    )
    session.post.return_value = MagicMock(
        status_code=200, url="u", text=page, content=page.encode(),
    )
    real = hc.search_case_by_number

    # Named apart from the lambda's own parameter on purpose: binding them to
    # the same name makes the fake fall through to the real Clerk.
    def fake(num, session=None, timeout=45):
        return real(num, session=fake_session)

    fake_session = session
    with patch.object(hc, "search_case_by_number", fake):
        return resolve_case_for_ui(connection, case_number=case_number)


def test_each_new_case_gets_its_own_person(conn, criminal_html):
    _lookup(conn, "B 1700608", "ALICE EXAMPLE", criminal_html)
    _lookup(conn, "B 9900002", "BOB OTHERPERSON", criminal_html)

    people = conn.execute(
        "SELECT c.full_name, ca.case_number FROM clients c "
        "JOIN cases ca ON ca.client_id = c.id ORDER BY ca.id"
    ).fetchall()

    assert [(r[0], r[1]) for r in people] == [
        ("ALICE EXAMPLE", "B 1700608"),
        ("BOB OTHERPERSON", "B 9900002"),
    ]


def test_the_person_is_named_from_the_docket(conn, criminal_html):
    """The name a search by name will later have to match against."""
    _lookup(conn, "B 1700608", "ALICE EXAMPLE", criminal_html)

    assert conn.execute(
        "SELECT full_name FROM clients WHERE id = "
        "(SELECT client_id FROM cases WHERE case_number = 'B 1700608')"
    ).fetchone()[0] == "ALICE EXAMPLE"


def test_a_case_with_no_readable_caption_says_so(conn):
    """Never a guessed name: a wrong one would attract somebody else's case."""
    client_id = client_for_case(conn, case_number="B 1700608", defendant_name=None)

    name = conn.execute(
        "SELECT full_name FROM clients WHERE id = ?", (client_id,)
    ).fetchone()[0]
    assert name == "Unidentified (B 1700608)"


def test_looking_the_same_case_up_twice_makes_one_person(conn, criminal_html):
    _lookup(conn, "B 1700608", "ALICE EXAMPLE", criminal_html)
    before = conn.execute("SELECT COUNT(*) FROM clients").fetchone()[0]

    _lookup(conn, "B 1700608", "ALICE EXAMPLE", criminal_html)

    assert conn.execute("SELECT COUNT(*) FROM clients").fetchone()[0] == before


def test_a_felony_tally_counts_only_this_person(conn):
    """The bug that changed legal answers, in the form it reached a reviewer."""
    ruleset = select_ruleset(conn, version=None, require_published=False)

    def add(name: str, case_number: str, statute: str, degree: str) -> int:
        client_id = int(
            conn.execute(
                "INSERT INTO clients (full_name) VALUES (?) RETURNING id", (name,)
            ).fetchone()[0]
        )
        case_id = int(
            conn.execute(
                "INSERT INTO cases (client_id, court, case_number, status,"
                " case_category) VALUES (?, 'Hamilton County', ?, 'closed',"
                " 'criminal') RETURNING id",
                (client_id, case_number),
            ).fetchone()[0]
        )
        conn.execute(
            "INSERT INTO charges (case_id, raw_offense_text, raw_statute_code,"
            " degree, outcome, final_discharge_date, money_owed)"
            " VALUES (?, ?, ?, ?, 'convicted', '2015-01-15', 0)",
            (case_id, statute, statute, degree),
        )
        conn.commit()
        map_charges_to_offenses(conn)
        return client_id, case_id

    alice, alice_case = add("ALICE", "B 1000001", "2913.02", "F3")
    pairs = load_charge_inputs(
        conn, client_id=alice, ruleset_id=ruleset["id"], as_of_date=None,
        case_id=alice_case,
    )
    assert pairs[0][0].felony_count == 1

    # Two other people are looked up afterwards.
    add("BOB", "B 2000002", "2911.01", "F1")
    add("CAROL", "B 3000003", "2925.11", "F2")

    pairs = load_charge_inputs(
        conn, client_id=alice, ruleset_id=ruleset["id"], as_of_date=None,
        case_id=alice_case,
    )
    # Was 3 when every lookup shared one client row.
    assert pairs[0][0].felony_count == 1
    assert pairs[0][0].total_conviction_count == 1
