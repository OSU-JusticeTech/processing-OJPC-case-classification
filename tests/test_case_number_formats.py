"""Regression: Hamilton case-number formats store and query exactly.

Synthetic fixture labels only — these numbers are format samples for schema
verification, not live client records pulled into the repository.
"""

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
    normalize_case_number,
)

CASE_NUMBERS = (
    "B 1700608",
    "B 2602699-A",
    "A 9707417",
)

COURT_FOR = {
    "B 1700608": "Common Pleas Criminal",
    "B 2602699-A": "Common Pleas Criminal",
    "A 9707417": "Common Pleas Civil",
}


@pytest.fixture
def conn():
    connection = initialize_database(":memory:")
    yield connection
    connection.close()


@pytest.mark.parametrize("case_number", CASE_NUMBERS)
def test_normalize_leaves_fixture_formats_unchanged(case_number):
    assert normalize_case_number(case_number) == case_number


def test_insert_query_exact_and_coexist(conn):
    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Format Fixture Client') RETURNING id"
    ).fetchone()[0]

    inserted: dict[str, int] = {}
    for case_number in CASE_NUMBERS:
        case_id = conn.execute(
            """
            INSERT INTO cases (client_id, court, case_number, status)
            VALUES (?, ?, ?, 'unknown')
            RETURNING id
            """,
            (client_id, COURT_FOR[case_number], case_number),
        ).fetchone()[0]
        inserted[case_number] = case_id
    conn.commit()

    for case_number in CASE_NUMBERS:
        rows = conn.execute(
            """
            SELECT id, case_number, court, client_id
            FROM cases
            WHERE case_number = ?
            """,
            (case_number,),
        ).fetchall()
        assert len(rows) == 1
        row = rows[0]
        assert row["case_number"] == case_number
        assert row["id"] == inserted[case_number]
        assert row["court"] == COURT_FOR[case_number]
        assert row["client_id"] == client_id

    assert conn.execute("SELECT COUNT(*) AS n FROM cases").fetchone()["n"] == 3
    assert (
        conn.execute("SELECT COUNT(DISTINCT case_number) AS n FROM cases").fetchone()[
            "n"
        ]
        == 3
    )

    # Spaces and hyphens are part of the stored value, not stripped by SQLite.
    assert (
        conn.execute(
            "SELECT COUNT(*) AS n FROM cases WHERE case_number = ?",
            ("B1700608",),
        ).fetchone()["n"]
        == 0
    )
    assert (
        conn.execute(
            "SELECT COUNT(*) AS n FROM cases WHERE case_number = ?",
            ("B 2602699A",),
        ).fetchone()["n"]
        == 0
    )


def test_ingest_preserves_exact_case_numbers_and_relationships(conn):
    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Ingest Format Client') RETURNING id"
    ).fetchone()[0]

    for case_number in CASE_NUMBERS:
        result = CaseSearchResult(
            case_number=case_number,
            status="found",
            fields=[("Case Number", case_number)],
            convictions=[
                ParsedConviction(
                    count_number=1,
                    raw_offense_text="SYNTHETIC CHARGE",
                    degree="unknown",
                )
            ],
            case_status="unknown",
            case_category="criminal",
            court_name=COURT_FOR[case_number],
            url="https://example.test/synthetic",
            retrieved_at="2025-10-01T12:00:00+00:00",
            content_sha256="e" * 64,
            raw_content=b"<html>synthetic</html>",
        )
        ingest = ingest_case_search(conn, client_id=client_id, result=result)
        assert ingest.case_id is not None

        row = conn.execute(
            "SELECT case_number, client_id, snapshot_id FROM cases WHERE case_number = ?",
            (case_number,),
        ).fetchone()
        assert row is not None
        assert row["case_number"] == case_number
        assert row["client_id"] == client_id
        assert row["snapshot_id"] == ingest.snapshot_id

        conviction = conn.execute(
            """
            SELECT c.raw_offense_text
            FROM convictions c
            JOIN cases ca ON ca.id = c.case_id
            WHERE ca.case_number = ?
            """,
            (case_number,),
        ).fetchone()
        assert conviction["raw_offense_text"] == "SYNTHETIC CHARGE"

    assert (
        conn.execute("SELECT COUNT(DISTINCT case_number) AS n FROM cases").fetchone()[
            "n"
        ]
        == 3
    )
