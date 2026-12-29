"""Pulling a person's cases by name: in batches, and only the ticked ones."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

import pytest

import scraper.hamilton_clerk as hc
from db import initialize_database
from db.ingest import ingest_case_search
from eligibility import ensure_rules_ready
from workflow import (
    DEMO_CLIENT_NAME,
    attach_named_cases,
    ensure_demo_client,
    list_people,
    merge_clients,
    name_conflicts,
    open_workflow_db,
    save_validation,
    separate_case,
)

PAGE = (
    Path(__file__).resolve().parents[1]
    / "scraper" / "fixtures" / "clerk" / "B_1700608_summary.html"
).read_text()


@pytest.fixture
def conn():
    connection = initialize_database(":memory:")
    ensure_rules_ready(connection)
    yield connection
    connection.close()


def _page(number: str, name: str = "ALEX SYNTH") -> hc.CaseSearchResult:
    html = PAGE.replace("B 1700608", number).replace("SYNTHETIC DEFENDANT", name)
    return hc.parse_summary_page(html.encode(), case_number=number, url="u")


def _store(conn, client_id: int, number: str, name: str = "ALEX SYNTH") -> int:
    return ingest_case_search(
        conn, client_id=client_id, result=_page(number, name)
    ).case_id


def _person(conn, name: str) -> int:
    return conn.execute(
        "INSERT INTO clients (full_name) VALUES (?) RETURNING id", (name,)
    ).fetchone()[0]


class FakeClerk:
    """Answers lookups from memory and counts them. Nothing leaves the test."""

    def __init__(self, answers=None):
        self.asked: list[str] = []
        self.answers = answers or {}

    def __call__(self, number, session=None, timeout=45):
        self.asked.append(number)
        status = self.answers.get(number)
        if status == "refused":
            session.refused = True
            status = "error"
        if status:
            return hc.CaseSearchResult(case_number=number, status=status, message="x")
        return _page(number)


@pytest.fixture
def clerk():
    fake = FakeClerk()
    with patch.object(hc, "search_case_by_number", fake):
        yield fake


def _attach(conn, numbers, **kwargs):
    kwargs.setdefault("date_of_birth", None)
    return attach_named_cases(
        conn, full_name="SYNTH ALEX", case_numbers=numbers, **kwargs
    )


def _cases_by_person(conn):
    return {p["full_name"]: sorted(p["case_numbers"]) for p in list_people(conn)}


# --- batches --------------------------------------------------------------


def test_a_large_record_is_finished_over_several_batches(conn, clerk):
    numbers = [f"B 99000{i:02d}" for i in range(32)]
    remaining, client_id, calls = numbers, None, 0
    while remaining:
        out = _attach(conn, remaining, client_id=client_id)
        remaining, client_id = out["deferred"], out["client_id"]
        calls += 1

    assert calls == 4
    assert clerk.asked == numbers
    assert _cases_by_person(conn) == {"SYNTH ALEX": numbers}


def test_choosing_the_same_listing_again_moves_forward(conn, clerk):
    """What the reviewer does after closing the page half way."""
    numbers = [f"B 99000{i:02d}" for i in range(15)]
    first = _attach(conn, numbers)
    second = _attach(conn, numbers)

    assert len(first["deferred"]) == 5
    assert second["deferred"] == []
    assert second["client_id"] == first["client_id"]
    assert len(clerk.asked) == 15, "a stored case must not be requested again"


def test_a_refusal_stops_the_pull_at_once(conn, clerk):
    clerk.answers = {"B 2": "refused"}
    out = _attach(conn, ["B 1", "B 2", "B 3"])

    assert clerk.asked == ["B 1", "B 2"]
    assert out["pulled"] == ["B 1"]
    assert out["deferred"] == ["B 2", "B 3"]
    assert "refusing" in out["stopped"]


def test_repeated_errors_stop_the_pull(conn, clerk):
    clerk.answers = {f"B {i}": "error" for i in range(1, 9)}
    out = _attach(conn, [f"B {i}" for i in range(1, 9)])

    assert len(clerk.asked) == 3
    assert len(out["deferred"]) == 5
    assert out["stopped"]
    assert out["client_id"] is None


# --- only the ticked cases ------------------------------------------------


@pytest.mark.parametrize("pool_name", [DEMO_CLIENT_NAME, "FIRST VALIDATED CLIENT"])
def test_a_pull_leaves_strangers_cases_where_they_are(conn, clerk, pool_name):
    pool = _person(conn, pool_name)
    _store(conn, pool, "B 1")
    _store(conn, pool, "B 2", "BOB OTHERPERSON")

    out = _attach(conn, ["B 1"])

    assert _cases_by_person(conn) == {"SYNTH ALEX": ["B 1"], pool_name: ["B 2"]}
    assert out["left_behind"] == [
        {"client_id": pool, "name": pool_name, "case_count": 1}
    ]
    assert "not chosen" in out["message"]
    assert clerk.asked == []


def test_what_was_recorded_about_a_charge_moves_with_it(conn, clerk):
    pool = _person(conn, "POOL")
    cases = [_store(conn, pool, n) for n in ("B 1", "B 2", "B 3")]
    charges = [
        conn.execute(
            "SELECT MIN(id) FROM charges WHERE case_id = ?", (c,)
        ).fetchone()[0]
        for c in cases
    ]
    for charge in (charges[0], charges[2], None):
        conn.execute(
            "INSERT INTO facts (client_id, charge_id, fact_name, value, status,"
            " recorded_by) VALUES (?, ?, 'victim_under_13', 'false',"
            " 'staff_confirmed', 't')",
            (pool, charge),
        )

    def group(*members):
        gid = conn.execute(
            "INSERT INTO clump_groups (client_id, basis, created_by)"
            " VALUES (?, 'same_act_or_time', 't') RETURNING id", (pool,)
        ).fetchone()[0]
        conn.executemany(
            "INSERT INTO clump_members VALUES (?, ?)", [(gid, m) for m in members]
        )
        return gid

    together = group(charges[0], charges[1])
    split = group(charges[1], charges[2])

    target = _attach(conn, ["B 1", "B 2"])["client_id"]

    assert [
        tuple(r) for r in conn.execute(
            "SELECT charge_id, client_id FROM facts ORDER BY id"
        )
    ] == [(charges[0], target), (charges[2], pool), (None, pool)]
    groups = {
        r[0]: (r[1], r[2]) for r in conn.execute(
            "SELECT g.id, g.client_id, COUNT(m.charge_id) FROM clump_groups g"
            " LEFT JOIN clump_members m ON m.clump_group_id = g.id GROUP BY g.id"
        )
    }
    assert groups == {together: (target, 2), split: (pool, 1)}


def test_a_record_already_identified_as_this_client_is_continued(conn, clerk):
    born = "01/02/1980"
    first = _attach(conn, ["B 1", "B 2"], date_of_birth=born)
    out = _attach(conn, ["B 1", "B 3"], date_of_birth=born)

    assert out["client_id"] == first["client_id"]
    assert out["left_behind"] == []
    assert _cases_by_person(conn) == {"SYNTH ALEX": ["B 1", "B 2", "B 3"]}


def test_an_undated_listing_does_not_erase_what_is_known(conn, clerk):
    owner = _person(conn, "ALEX OLDNAME")
    conn.execute(
        "UPDATE clients SET date_of_birth = '01/02/1980' WHERE id = ?", (owner,)
    )
    _store(conn, owner, "B 1")
    _attach(conn, ["B 1"])

    row = conn.execute(
        "SELECT full_name, aliases, date_of_birth FROM clients WHERE id = ?", (owner,)
    ).fetchone()
    assert tuple(row) == ("SYNTH ALEX", "ALEX OLDNAME", "01/02/1980")


# --- databases from before cases had owners -------------------------------


def test_opening_an_old_database_splits_the_shared_record(tmp_path):
    path = str(tmp_path / "old.sqlite")
    conn, pool = open_workflow_db(path)
    ensure_rules_ready(conn)
    _store(conn, pool, "B 1", "ALICE EXAMPLE")
    _store(conn, pool, "B 2", "BOB OTHERPERSON")
    # A seeded demo case has no page behind it and is meant to be there.
    conn.execute(
        "INSERT INTO cases (client_id, court, case_number) VALUES (?, 'X', 'DEMO')",
        (pool,),
    )
    conn.commit()
    conn.close()

    for _ in range(2):  # the second open must change nothing
        conn, again = open_workflow_db(path)
        assert again == pool
        assert _cases_by_person(conn) == {
            "ALICE EXAMPLE": ["B 1"],
            "BOB OTHERPERSON": ["B 2"],
            DEMO_CLIENT_NAME: ["DEMO"],
        }
        conn.close()


def test_a_renamed_shared_record_is_flagged_and_can_be_separated(conn):
    """Validating a case used to rename the shared record after that client."""
    pool = _person(conn, "SYNTH, ALEX B")
    _store(conn, pool, "B 1")
    other = _store(conn, pool, "B 2", "BOB OTHERPERSON")

    assert name_conflicts(conn, pool) == [
        {"case_number": "B 2", "docket_name": "BOB OTHERPERSON"}
    ]
    separate_case(conn, case_id=other)

    assert name_conflicts(conn, pool) == []
    assert _cases_by_person(conn) == {
        "SYNTH, ALEX B": ["B 1"], "BOB OTHERPERSON": ["B 2"],
    }
    with pytest.raises(ValueError):
        separate_case(conn, case_id=other)


def test_merging_on_purpose_is_not_flagged(conn):
    one, two = _person(conn, "ALEX SYNTH"), _person(conn, "ALEX MARRIEDNAME")
    _store(conn, one, "B 1")
    _store(conn, two, "B 2", "ALEX MARRIEDNAME")
    merge_clients(conn, source_client_id=two, target_client_id=one)

    assert name_conflicts(conn, one) == []


def test_validating_with_a_blank_name_does_not_make_a_shared_record(conn):
    owner = _person(conn, "ALEX SYNTH")
    case_id = _store(conn, owner, "B 1")
    save_validation(conn, case_id=case_id, client={}, case_fields={}, charges=[])

    assert conn.execute(
        "SELECT full_name FROM clients WHERE id = ?", (owner,)
    ).fetchone()[0] == "ALEX SYNTH"


def test_merging_the_default_record_away_keeps_the_row(conn):
    default, target = ensure_demo_client(conn), _person(conn, "ALEX SYNTH")
    _store(conn, default, "B 1")
    merge_clients(conn, source_client_id=default, target_client_id=target)

    assert ensure_demo_client(conn) == default
    assert _cases_by_person(conn) == {"ALEX SYNTH": ["B 1"]}


def test_the_same_name_in_another_order_is_not_an_alias(conn, clerk):
    """Results print the surname first; captions print it last."""
    out = _attach(conn, ["B 1", "B 2"])

    assert conn.execute(
        "SELECT aliases FROM clients WHERE id = ?", (out["client_id"],)
    ).fetchone()[0] is None
