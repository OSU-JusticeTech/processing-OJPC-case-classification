"""One prosecution under a municipal and a Common Pleas number counts once."""

from __future__ import annotations

import pytest

from db import initialize_database
from eligibility import ensure_rules_ready
from eligibility.linked_cases import counted_once
from eligibility.loader import _conviction_counts

ROBBERY = ("2911-02A2", "2018-06-25")
THEFT = ("2913-02A1", "2018-06-25")


@pytest.fixture
def conn():
    connection = initialize_database(":memory:")
    ensure_rules_ready(connection)
    yield connection
    connection.close()


def _case(conn, number, charges, names=None, label="Municipal Case Number"):
    html = f"<table id='case_summary_table'><tr><td>Case Number:</td><td>{number}</td></tr>"
    if names:
        html += f"<tr><td>{label}:</td><td>{names}</td></tr>"
    snapshot = conn.execute(
        "INSERT INTO snapshots (source, url, retrieved_at, content_sha256, raw_content)"
        " VALUES ('t', 'u', '2026-01-01', 'x', ?) RETURNING id",
        ((html + "</table>").encode(),),
    ).fetchone()[0]
    case = conn.execute(
        "INSERT INTO cases (client_id, court, case_number, snapshot_id)"
        " VALUES (1, 'c', ?, ?) RETURNING id", (number, snapshot),
    ).fetchone()[0]
    for count, (code, date) in enumerate(charges, 1):
        conn.execute(
            "INSERT INTO charges (case_id, count_number, raw_offense_text,"
            " raw_statute_code, degree, outcome, disposition_date)"
            " VALUES (?, ?, 'x', ?, 'F3', 'convicted', ?)", (case, count, code, date),
        )


@pytest.fixture(autouse=True)
def person(conn):
    conn.execute("INSERT INTO clients (id, full_name) VALUES (1, 'ALEX SYNTH')")


def _felonies(conn):
    return _conviction_counts(conn, 1)[0].felony


@pytest.mark.parametrize("named_by", ["felony docket", "municipal docket", "both"])
def test_the_same_conviction_on_both_dockets_counts_once(conn, named_by):
    _case(conn, "B 1700608", [ROBBERY],
          "/17/CRA/1937" if named_by != "municipal docket" else None)
    _case(conn, "C/17/CRA/1937", [ROBBERY],
          "B 1700608" if named_by != "felony docket" else None,
          "Common Pleas Case Number")

    counts = _conviction_counts(conn, 1)[0]
    assert (counts.felony, counts.third_degree_felony, counts.total) == (1, 1, 1)
    assert counted_once(conn, 1) == [
        {"case_number": "B 1700608", "same_as": "C/17/CRA/1937"}
    ]


def test_cases_that_do_not_name_each_other_both_count(conn):
    _case(conn, "B 1700608", [ROBBERY])
    _case(conn, "/17/CRA/1937", [ROBBERY])

    assert _felonies(conn) == 2
    assert counted_once(conn, 1) == []


def test_only_matching_convictions_are_paired_one_for_one(conn):
    _case(conn, "B 1700608", [ROBBERY, ROBBERY, THEFT], "/17/CRA/1937")
    _case(conn, "/17/CRA/1937", [ROBBERY, (THEFT[0], "2019-01-01")])

    # Two robberies and a theft, plus a theft decided on another day.
    assert _felonies(conn) == 4
