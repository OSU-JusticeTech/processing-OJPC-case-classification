"""Fixture-based tests: Clerk summaries → parse → DB without data loss."""

from __future__ import annotations

import hashlib
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest
from bs4 import BeautifulSoup

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from db import initialize_database, ingest_case_search  # noqa: E402
from scraper.hamilton_clerk import (  # noqa: E402
    CaseSearchResult,
    extract_convictions,
    extract_statute_code,
    infer_case_category,
    parse_case_summary,
)

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "clerk"


def _result_from_fixture(path: Path, case_number: str) -> CaseSearchResult:
    raw = path.read_bytes()
    fields = parse_case_summary(BeautifulSoup(raw, "html.parser"))
    court = next((v for k, v in fields if k.lower() == "court"), "")
    category = infer_case_category(fields, court_name=court)
    convictions = extract_convictions(fields) if category != "civil" else []
    return CaseSearchResult(
        case_number=case_number,
        status="found",
        fields=fields,
        convictions=convictions,
        case_category=category,
        court_name=court,
        url=f"https://example.test/{case_number}",
        retrieved_at=datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        content_sha256=hashlib.sha256(raw).hexdigest(),
        raw_content=raw,
        parser_version="2",
        message="fixture",
    )


@pytest.fixture
def conn():
    connection = initialize_database(":memory:")
    yield connection
    connection.close()


@pytest.fixture
def client_id(conn):
    return conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Fixture Client') RETURNING id"
    ).fetchone()[0]


def test_statute_code_extracted_not_as_degree():
    text = "AGGRAVATED ROBBERY    2911-01A1   ORCN"
    assert extract_statute_code(text) == "2911-01A1"
    convictions = extract_convictions([("Count:1", text)])
    assert convictions[0].degree is None
    assert convictions[0].raw_statute_code == "2911-01A1"


def test_b_1700608_fixture_parse_and_ingest(conn, client_id):
    result = _result_from_fixture(FIXTURES / "B_1700608_summary.html", "B 1700608")
    assert result.case_number == "B 1700608"
    assert result.case_category == "criminal"
    assert result.court_name == "Common Pleas Criminal"
    assert len(result.convictions) == 6

    expected = [
        (1, "2911-01A1", "06/25/2018 - JUDGMENT ENTRY OF ACQUITTAL", "2018-06-25"),
        (2, "2911-02A2", "06/25/2018 - JUDGMENT ENTRY OF ACQUITTAL", "2018-06-25"),
        (3, "2911-01A1", "06/25/2018 - JUDGMENT ENTRY OF ACQUITTAL", "2018-06-25"),
        (4, "2911-02A2", "06/25/2018 - JUDGMENT ENTRY OF ACQUITTAL", "2018-06-25"),
        (5, "2911-01A1", "07/03/2018 - DEPARTMENT OF CORRECTIONS", "2018-07-03"),
        (6, "2911-02A2", "06/19/2018 - MERGED WITH ANOTHER COUNT", "2018-06-19"),
    ]
    for conviction, (num, code, disp, date) in zip(result.convictions, expected, strict=True):
        assert conviction.count_number == num
        assert conviction.raw_statute_code == code
        assert conviction.degree is None
        assert conviction.disposition_raw == disp
        assert conviction.disposition_date == date
        assert code in conviction.raw_offense_text

    ingest = ingest_case_search(conn, client_id=client_id, result=result)
    assert ingest.case_id is not None
    assert len(ingest.charge_ids) == 6

    case = conn.execute(
        "SELECT case_number, court, case_category FROM cases WHERE case_number = ?",
        ("B 1700608",),
    ).fetchone()
    assert case["case_number"] == "B 1700608"
    assert case["court"] == "Common Pleas Criminal"
    assert case["case_category"] == "criminal"

    rows = conn.execute(
        """
        SELECT count_number, raw_offense_text, raw_statute_code, degree,
               disposition_raw, disposition_date, outcome
        FROM charges
        WHERE case_id = ?
        ORDER BY count_number
        """,
        (ingest.case_id,),
    ).fetchall()
    assert len(rows) == 6
    assert rows[0]["raw_statute_code"] == "2911-01A1"
    assert rows[0]["degree"] is None
    assert rows[0]["disposition_raw"] == "06/25/2018 - JUDGMENT ENTRY OF ACQUITTAL"
    assert rows[4]["disposition_date"] == "2018-07-03"
    assert rows[5]["disposition_raw"] == "06/19/2018 - MERGED WITH ANOTHER COUNT"
    assert [r["outcome"] for r in rows] == ["acquitted"] * 4 + ["unknown"] * 2

    judge = conn.execute(
        "SELECT judge FROM cases WHERE id = ?", (ingest.case_id,)
    ).fetchone()["judge"]
    assert judge == "SYNTHETIC JUDGE"


def test_b_2602699_a_fixture_parse_and_ingest(conn, client_id):
    result = _result_from_fixture(FIXTURES / "B_2602699-A_summary.html", "B 2602699-A")
    assert result.case_number == "B 2602699-A"
    assert len(result.convictions) == 2
    assert all(c.raw_statute_code == "2911-02A2" for c in result.convictions)
    assert all(c.degree is None for c in result.convictions)
    assert all(c.disposition_raw == "09/09/2026 - DISMISSAL" for c in result.convictions)
    assert all(c.disposition_date == "2026-09-09" for c in result.convictions)

    ingest = ingest_case_search(conn, client_id=client_id, result=result)
    rows = conn.execute(
        "SELECT case_number FROM cases WHERE case_number = ?",
        ("B 2602699-A",),
    ).fetchall()
    assert len(rows) == 1
    assert rows[0]["case_number"] == "B 2602699-A"
    assert len(ingest.charge_ids) == 2
    outcomes = {
        r["outcome"]
        for r in conn.execute(
            "SELECT outcome FROM charges WHERE case_id = ?", (ingest.case_id,)
        )
    }
    assert outcomes == {"dismissed"}


def test_civil_case_not_inserted_as_charges(conn, client_id):
    result = _result_from_fixture(FIXTURES / "A_9707417_summary.html", "A 9707417")
    assert result.case_number == "A 9707417"
    assert result.case_category == "civil"
    assert result.court_name == "Common Pleas Civil"
    assert result.convictions == []

    ingest = ingest_case_search(conn, client_id=client_id, result=result)
    assert ingest.case_id is not None
    assert ingest.charge_ids == ()

    case = conn.execute(
        "SELECT case_number, court, case_category FROM cases WHERE case_number = ?",
        ("A 9707417",),
    ).fetchone()
    assert case["case_number"] == "A 9707417"
    assert case["case_category"] == "civil"
    assert (
        conn.execute(
            "SELECT COUNT(*) AS n FROM charges WHERE case_id = ?",
            (ingest.case_id,),
        ).fetchone()["n"]
        == 0
    )
    # Evidence retained on the case via snapshot, not forced into charges.
    assert case is not None
    snap = conn.execute(
        "SELECT id FROM snapshots WHERE id = (SELECT snapshot_id FROM cases WHERE id = ?)",
        (ingest.case_id,),
    ).fetchone()
    assert snap is not None


def test_three_formats_coexist_after_ingest(conn, client_id):
    for path, number in (
        (FIXTURES / "B_1700608_summary.html", "B 1700608"),
        (FIXTURES / "B_2602699-A_summary.html", "B 2602699-A"),
        (FIXTURES / "A_9707417_summary.html", "A 9707417"),
    ):
        ingest_case_search(conn, client_id=client_id, result=_result_from_fixture(path, number))

    numbers = [
        row["case_number"]
        for row in conn.execute("SELECT case_number FROM cases ORDER BY case_number")
    ]
    assert numbers == ["A 9707417", "B 1700608", "B 2602699-A"]
    assert (
        conn.execute("SELECT COUNT(*) AS n FROM charges").fetchone()["n"] == 8
    )  # 6 + 2 + 0 civil
