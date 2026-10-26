"""Tests for scrape → database ingest (synthetic data only)."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from db import classify_outcome, initialize_database, ingest_case_search  # noqa: E402
from scraper.hamilton_clerk import (  # noqa: E402
    CaseSearchResult,
    ParsedConviction,
)


@pytest.fixture
def conn():
    connection = initialize_database(":memory:")
    yield connection
    connection.close()


def _synthetic_found_result() -> CaseSearchResult:
    html = b"<html>synthetic case summary</html>"
    return CaseSearchResult(
        case_number="SYN-9009",
        status="found",
        court_keys=["court[CCR]"],
        court_labels=["Common Pleas Criminal"],
        fields=[
            ("Case Number", "SYN-9009"),
            ("Court", "Common Pleas Criminal"),
            ("Case Status", "Closed"),
            ("Judge", "SYNTHETIC JUDGE"),
            ("Count:1", "THEFT M1"),
            ("Disposition", "01/15/2020 - GUILTY"),
        ],
        convictions=[
            ParsedConviction(
                count_number=1,
                raw_offense_text="THEFT M1",
                degree="M1",
                disposition_raw="01/15/2020 - GUILTY",
                disposition_date="2020-01-15",
            ),
        ],
        case_status="closed",
        case_category="criminal",
        court_name="Common Pleas Criminal",
        url="https://example.test/case/SYN-9009",
        retrieved_at="2025-10-01T12:00:00+00:00",
        content_sha256="a" * 64,
        raw_content=html,
        parser_version="2",
        message="ok",
    )


def test_ingest_found_case_writes_snapshot_case_charges(conn):
    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Taylor Synthetic') RETURNING id"
    ).fetchone()[0]

    result = _synthetic_found_result()
    ingest = ingest_case_search(conn, client_id=client_id, result=result)

    assert ingest.case_id is not None
    assert ingest.snapshot_id is not None
    assert len(ingest.charge_ids) == 1
    assert ingest.created_case is True

    snapshot = conn.execute(
        "SELECT source, content_sha256, length(raw_content) AS n FROM snapshots WHERE id = ?",
        (ingest.snapshot_id,),
    ).fetchone()
    assert snapshot["source"] == "Hamilton County Clerk"
    assert snapshot["content_sha256"] == "a" * 64
    assert snapshot["n"] == len(result.raw_content)

    case = conn.execute(
        "SELECT court, case_number, judge, status, case_category, client_id FROM cases WHERE id = ?",
        (ingest.case_id,),
    ).fetchone()
    assert case["court"] == "Common Pleas Criminal"
    assert case["case_number"] == "SYN-9009"
    assert case["judge"] == "SYNTHETIC JUDGE"
    assert case["status"] == "closed"
    assert case["case_category"] == "criminal"
    assert case["client_id"] == client_id

    charge = conn.execute(
        """
        SELECT raw_offense_text, raw_statute_code, degree, outcome,
               disposition_raw, disposition_date
        FROM charges WHERE id = ?
        """,
        (ingest.charge_ids[0],),
    ).fetchone()
    assert charge["raw_offense_text"] == "THEFT M1"
    assert charge["degree"] == "M1"
    # Convictions are never auto-classified; staff confirm them.
    assert charge["outcome"] == "unknown"
    assert charge["disposition_raw"] == "01/15/2020 - GUILTY"
    assert charge["disposition_date"] == "2020-01-15"

    issues = {
        row["issue"]
        for row in conn.execute(
            "SELECT issue FROM review_queue WHERE client_id = ?",
            (client_id,),
        )
    }
    assert "unknown_outcome" in issues


@pytest.mark.parametrize(
    "disposition, expected",
    [
        ("06/25/2018 - JUDGMENT ENTRY OF ACQUITTAL", "acquitted"),
        ("01/02/2019 - FOUND NOT GUILTY", "acquitted"),
        ("09/09/2026 - DISMISSAL", "dismissed"),
        ("03/03/2017 - NOLLE PROSEQUI", "dismissed"),
        ("05/05/2016 - IGNORED", "ignored"),
        ("01/15/2020 - GUILTY", "unknown"),
        ("07/03/2018 - DEPARTMENT OF CORRECTIONS", "unknown"),
        ("06/19/2018 - MERGED WITH ANOTHER COUNT", "unknown"),
        (None, "unknown"),
    ],
)
def test_classify_outcome(disposition, expected):
    assert classify_outcome(disposition) == expected


def test_reingest_keeps_staff_judge_when_scrape_has_none(conn):
    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Judge Synthetic') RETURNING id"
    ).fetchone()[0]
    first = ingest_case_search(conn, client_id=client_id, result=_synthetic_found_result())
    second_result = _synthetic_found_result()
    second_result.fields = [f for f in second_result.fields if f[0] != "Judge"]
    ingest_case_search(conn, client_id=client_id, result=second_result)
    judge = conn.execute(
        "SELECT judge FROM cases WHERE id = ?", (first.case_id,)
    ).fetchone()["judge"]
    assert judge == "SYNTHETIC JUDGE"


def test_ingest_civil_case_has_no_charges(conn):
    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Civil Synthetic') RETURNING id"
    ).fetchone()[0]
    result = CaseSearchResult(
        case_number="A 1111111",
        status="found",
        fields=[
            ("Case Number", "A 1111111"),
            ("Court", "Common Pleas Civil"),
            ("Case Type", "E520 - FORECLOSURE - TAXES"),
        ],
        convictions=[],
        case_status="unknown",
        case_category="civil",
        court_name="Common Pleas Civil",
        url="https://example.test/civil",
        retrieved_at="2025-10-01T12:00:00+00:00",
        content_sha256="f" * 64,
        raw_content=b"<html>civil</html>",
    )
    ingest = ingest_case_search(conn, client_id=client_id, result=result)
    assert ingest.case_id is not None
    assert ingest.charge_ids == ()
    assert (
        conn.execute(
            "SELECT case_category FROM cases WHERE id = ?",
            (ingest.case_id,),
        ).fetchone()["case_category"]
        == "civil"
    )
    assert (
        conn.execute(
            "SELECT COUNT(*) AS n FROM charges WHERE case_id = ?",
            (ingest.case_id,),
        ).fetchone()["n"]
        == 0
    )


def test_ingest_not_found_stores_snapshot_only(conn):
    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Quinn Synthetic') RETURNING id"
    ).fetchone()[0]

    result = CaseSearchResult(
        case_number="SYN-9010",
        status="not_found",
        court_keys=["court[CCR]"],
        url="https://example.test/none",
        retrieved_at="2025-10-01T12:00:00+00:00",
        content_sha256="b" * 64,
        raw_content=b"no results",
        message="No case found",
    )
    ingest = ingest_case_search(conn, client_id=client_id, result=result)

    assert ingest.snapshot_id is not None
    assert ingest.case_id is None
    assert conn.execute("SELECT COUNT(*) AS n FROM cases").fetchone()["n"] == 0
    assert conn.execute("SELECT COUNT(*) AS n FROM snapshots").fetchone()["n"] == 1


def test_ingest_upserts_same_court_case_number(conn):
    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Jamie Synthetic') RETURNING id"
    ).fetchone()[0]
    first = ingest_case_search(conn, client_id=client_id, result=_synthetic_found_result())
    second_result = _synthetic_found_result()
    second_result.raw_content = b"<html>updated</html>"
    second_result.content_sha256 = "c" * 64
    second_result.convictions = [
        ParsedConviction(1, "THEFT M1", degree="M1"),
        ParsedConviction(2, "RSP F5", degree="F5"),
    ]
    second = ingest_case_search(conn, client_id=client_id, result=second_result)

    assert second.created_case is False
    assert second.case_id == first.case_id
    assert len(second.charge_ids) == 2
    assert conn.execute("SELECT COUNT(*) AS n FROM cases").fetchone()["n"] == 1
    assert conn.execute("SELECT COUNT(*) AS n FROM snapshots").fetchone()["n"] == 2


def test_reingest_does_not_move_the_case_to_another_client(conn):
    """A refresh must not hand a stored case to whoever asked for it.

    The felony count in R.C. 2953.32(A)(1)(h) is computed across one client's
    whole record, so moving a case to a second client row silently changes the
    eligibility answer for every charge left behind.
    """
    owner = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Original Owner') RETURNING id"
    ).fetchone()[0]
    other = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Session Client') RETURNING id"
    ).fetchone()[0]

    first = ingest_case_search(conn, client_id=owner, result=_synthetic_found_result())

    refreshed = _synthetic_found_result()
    refreshed.content_sha256 = "e" * 64
    second = ingest_case_search(conn, client_id=other, result=refreshed)

    assert second.case_id == first.case_id
    assert second.created_case is False
    assert (
        conn.execute(
            "SELECT client_id AS c FROM cases WHERE id = ?", (first.case_id,)
        ).fetchone()["c"]
        == owner
    )
