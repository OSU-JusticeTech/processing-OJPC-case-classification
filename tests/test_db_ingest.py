"""Tests for scrape → database ingest (synthetic data only)."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from db import initialize_database, ingest_case_search  # noqa: E402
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


def test_ingest_found_case_writes_source_snapshot_case_convictions(conn):
    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Taylor Synthetic') RETURNING id"
    ).fetchone()[0]

    result = _synthetic_found_result()
    ingest = ingest_case_search(conn, client_id=client_id, result=result)

    assert ingest.case_id is not None
    assert ingest.snapshot_id is not None
    assert len(ingest.conviction_ids) == 1
    assert ingest.created_case is True

    source = conn.execute("SELECT name, parser_name FROM sources").fetchone()
    assert source["name"] == "Hamilton County Clerk"
    assert source["parser_name"] == "hamilton_clerk"

    snapshot = conn.execute(
        "SELECT content_sha256, length(raw_content) AS n FROM snapshots WHERE id = ?",
        (ingest.snapshot_id,),
    ).fetchone()
    assert snapshot["content_sha256"] == "a" * 64
    assert snapshot["n"] == len(result.raw_content)

    case = conn.execute(
        "SELECT court, case_number, status, case_category, client_id FROM cases WHERE id = ?",
        (ingest.case_id,),
    ).fetchone()
    assert case["court"] == "Common Pleas Criminal"
    assert case["case_number"] == "SYN-9009"
    assert case["status"] == "closed"
    assert case["case_category"] == "criminal"
    assert case["client_id"] == client_id

    conviction = conn.execute(
        """
        SELECT raw_offense_text, raw_statute_code, degree, offense_id,
               disposition_raw, disposition_date
        FROM convictions WHERE id = ?
        """,
        (ingest.conviction_ids[0],),
    ).fetchone()
    assert conviction["raw_offense_text"] == "THEFT M1"
    assert conviction["degree"] == "M1"
    assert conviction["offense_id"] is None
    assert conviction["disposition_raw"] == "01/15/2020 - GUILTY"
    assert conviction["disposition_date"] == "2020-01-15"

    issues = {
        row["issue"]
        for row in conn.execute(
            "SELECT issue FROM review_queue WHERE client_id = ?",
            (client_id,),
        )
    }
    assert "unmapped_offense" in issues


def test_ingest_civil_case_has_no_convictions(conn):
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
    assert ingest.conviction_ids == ()
    assert (
        conn.execute(
            "SELECT case_category FROM cases WHERE id = ?",
            (ingest.case_id,),
        ).fetchone()["case_category"]
        == "civil"
    )
    assert (
        conn.execute(
            "SELECT COUNT(*) AS n FROM convictions WHERE case_id = ?",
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
    assert len(second.conviction_ids) == 2
    assert conn.execute("SELECT COUNT(*) AS n FROM cases").fetchone()["n"] == 1
    assert conn.execute("SELECT COUNT(*) AS n FROM snapshots").fetchone()["n"] == 2
