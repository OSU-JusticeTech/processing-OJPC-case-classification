"""Tests for SQLite schema initialization and relationships.

Uses synthetic fixture data only — no real client identifiers.
"""

from __future__ import annotations

import sqlite3
import sys
from pathlib import Path

import pytest

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from db import (  # noqa: E402
    EXPECTED_TABLES,
    EXPECTED_VIEWS,
    SqliteVersionError,
    initialize_database,
    list_user_tables,
    list_user_views,
    require_sqlite_version,
    sqlite_version_tuple,
)


@pytest.fixture
def conn():
    connection = initialize_database(":memory:")
    yield connection
    connection.close()


def test_sqlite_meets_strict_requirement():
    require_sqlite_version()
    assert sqlite_version_tuple() >= (3, 37, 0)


def test_initialize_creates_expected_tables_and_views(conn):
    assert list_user_tables(conn) == sorted(EXPECTED_TABLES)
    assert list_user_views(conn) == sorted(EXPECTED_VIEWS)


def test_pragmas_enabled(conn):
    assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1
    # WAL may report as "wal" on files; :memory: often stays "memory"
    mode = conn.execute("PRAGMA journal_mode").fetchone()[0].lower()
    assert mode in {"wal", "memory"}


def test_foreign_key_rejects_orphan_case(conn):
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(
            """
            INSERT INTO cases (client_id, court, case_number, status)
            VALUES (999, 'Test Municipal Court', 'SYN-1001', 'closed')
            """
        )


def test_client_case_conviction_relationship(conn):
    client_id = conn.execute(
        """
        INSERT INTO clients (external_ref, full_name, date_of_birth)
        VALUES ('crm-syn-001', 'Alex Synthetic', '1990-01-15')
        RETURNING id
        """
    ).fetchone()[0]

    case_id = conn.execute(
        """
        INSERT INTO cases (client_id, court, case_number, status)
        VALUES (?, 'Test Common Pleas', 'SYN-2002', 'closed')
        RETURNING id
        """,
        (client_id,),
    ).fetchone()[0]

    conviction_id = conn.execute(
        """
        INSERT INTO convictions (case_id, count_number, raw_offense_text, degree)
        VALUES (?, 1, 'Theft (synthetic fixture)', 'M1')
        RETURNING id
        """,
        (case_id,),
    ).fetchone()[0]

    row = conn.execute(
        """
        SELECT cl.full_name, ca.case_number, cv.raw_offense_text
        FROM convictions cv
        JOIN cases ca ON ca.id = cv.case_id
        JOIN clients cl ON cl.id = ca.client_id
        WHERE cv.id = ?
        """,
        (conviction_id,),
    ).fetchone()

    assert row["full_name"] == "Alex Synthetic"
    assert row["case_number"] == "SYN-2002"
    assert row["raw_offense_text"] == "Theft (synthetic fixture)"


def test_unique_case_number_per_court(conn):
    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Jordan Synthetic') RETURNING id"
    ).fetchone()[0]
    conn.execute(
        """
        INSERT INTO cases (client_id, court, case_number, status)
        VALUES (?, 'Test Court A', 'SYN-3003', 'closed')
        """,
        (client_id,),
    )
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(
            """
            INSERT INTO cases (client_id, court, case_number, status)
            VALUES (?, 'Test Court A', 'SYN-3003', 'pending')
            """,
            (client_id,),
        )


def test_check_constraint_on_case_status(conn):
    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Sam Synthetic') RETURNING id"
    ).fetchone()[0]
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(
            """
            INSERT INTO cases (client_id, court, case_number, status)
            VALUES (?, 'Test Court', 'SYN-4004', 'open')
            """,
            (client_id,),
        )


def test_current_facts_view_latest_wins(conn):
    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Riley Synthetic') RETURNING id"
    ).fetchone()[0]

    conn.execute(
        """
        INSERT INTO facts (client_id, conviction_id, fact_name, value, status, recorded_by, recorded_at)
        VALUES (?, NULL, 'discharge_date', '2020-01-01', 'scraped', 'tester', '2024-01-01 10:00:00')
        """,
        (client_id,),
    )
    conn.execute(
        """
        INSERT INTO facts (client_id, conviction_id, fact_name, value, status, recorded_by, recorded_at)
        VALUES (?, NULL, 'discharge_date', '2021-06-15', 'staff_confirmed', 'tester', '2024-02-01 10:00:00')
        """,
        (client_id,),
    )
    conn.commit()

    rows = conn.execute(
        """
        SELECT value, status FROM current_facts
        WHERE client_id = ? AND fact_name = 'discharge_date' AND conviction_id IS NULL
        """,
        (client_id,),
    ).fetchall()

    assert len(rows) == 1
    assert rows[0]["value"] == "2021-06-15"
    assert rows[0]["status"] == "staff_confirmed"


def test_review_queue_flags_unmapped_and_pending(conn):
    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Casey Synthetic') RETURNING id"
    ).fetchone()[0]
    case_id = conn.execute(
        """
        INSERT INTO cases (client_id, court, case_number, status)
        VALUES (?, 'Test Municipal', 'SYN-5005', 'pending')
        RETURNING id
        """,
        (client_id,),
    ).fetchone()[0]
    conn.execute(
        """
        INSERT INTO convictions (case_id, raw_offense_text, offense_id, degree)
        VALUES (?, 'Unknown synthetic charge', NULL, 'unknown')
        """,
        (case_id,),
    )
    conn.commit()

    issues = {
        row["issue"]
        for row in conn.execute(
            "SELECT issue FROM review_queue WHERE client_id = ?",
            (client_id,),
        )
    }
    assert "unmapped_offense" in issues
    assert "unknown_degree" in issues
    assert "pending_case" in issues


def test_ruleset_offense_flag_and_waiting_period(conn):
    ruleset_id = conn.execute(
        """
        INSERT INTO rulesets (version, effective_from, source_citation, status)
        VALUES ('2025-10', '2025-10-01', 'R.C. 2953.32', 'draft')
        RETURNING id
        """
    ).fetchone()[0]
    offense_id = conn.execute(
        """
        INSERT INTO offenses (section, subsection, name)
        VALUES ('2913.02', '', 'Theft (synthetic)')
        RETURNING id
        """
    ).fetchone()[0]
    conn.execute(
        """
        INSERT INTO offense_flags (ruleset_id, offense_id, flag, needs_fact_check)
        VALUES (?, ?, 'theft_in_office', 0)
        """,
        (ruleset_id, offense_id),
    )
    conn.execute(
        """
        INSERT INTO waiting_periods (ruleset_id, remedy, level, months, measured_from)
        VALUES (?, 'seal', 'M', 12, 'discharge')
        """,
        (ruleset_id,),
    )
    conn.commit()

    flag = conn.execute(
        "SELECT flag FROM offense_flags WHERE ruleset_id = ? AND offense_id = ?",
        (ruleset_id, offense_id),
    ).fetchone()
    wait = conn.execute(
        "SELECT months FROM waiting_periods WHERE ruleset_id = ? AND remedy = 'seal'",
        (ruleset_id,),
    ).fetchone()
    assert flag["flag"] == "theft_in_office"
    assert wait["months"] == 12


def test_evaluation_result_links_ruleset_and_conviction(conn):
    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Morgan Synthetic') RETURNING id"
    ).fetchone()[0]
    ruleset_id = conn.execute(
        """
        INSERT INTO rulesets (version, effective_from, source_citation, status)
        VALUES ('2025-10', '2025-10-01', 'R.C. 2953.32', 'published')
        RETURNING id
        """
    ).fetchone()[0]
    case_id = conn.execute(
        """
        INSERT INTO cases (client_id, court, case_number, status)
        VALUES (?, 'Test Court', 'SYN-6006', 'closed')
        RETURNING id
        """,
        (client_id,),
    ).fetchone()[0]
    conviction_id = conn.execute(
        """
        INSERT INTO convictions (case_id, raw_offense_text, degree)
        VALUES (?, 'Synthetic misdemeanor', 'M1')
        RETURNING id
        """,
        (case_id,),
    ).fetchone()[0]
    evaluation_id = conn.execute(
        """
        INSERT INTO evaluations (
            client_id, ruleset_id, engine_version, as_of_date,
            input_json, input_sha256, run_by
        )
        VALUES (?, ?, 'test-engine', '2025-10-01', '{}', 'abc', 'tester')
        RETURNING id
        """,
        (client_id, ruleset_id),
    ).fetchone()[0]
    conn.execute(
        """
        INSERT INTO evaluation_results (
            evaluation_id, conviction_id, remedy, scenario, outcome, reasons_json
        )
        VALUES (?, ?, 'seal', 'default', 'needs_review', '[]')
        """,
        (evaluation_id, conviction_id),
    )
    conn.commit()

    row = conn.execute(
        """
        SELECT outcome FROM evaluation_results
        WHERE evaluation_id = ? AND conviction_id = ? AND remedy = 'seal'
        """,
        (evaluation_id, conviction_id),
    ).fetchone()
    assert row["outcome"] == "needs_review"


def test_clump_members_require_existing_group_and_conviction(conn):
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(
            "INSERT INTO clump_members (clump_group_id, conviction_id) VALUES (1, 1)"
        )


def test_initialize_on_temp_file(tmp_path):
    db_path = tmp_path / "ojpc_test.sqlite"
    connection = initialize_database(db_path)
    try:
        assert db_path.exists()
        assert "clients" in list_user_tables(connection)
    finally:
        connection.close()


def test_initialize_database_is_idempotent(tmp_path):
    db_path = tmp_path / "ojpc_idempotent.sqlite"
    first = initialize_database(db_path)
    first.execute(
        "INSERT INTO clients (full_name) VALUES ('Idempotent Fixture')"
    )
    first.commit()
    first.close()

    second = initialize_database(db_path)
    try:
        assert "clients" in list_user_tables(second)
        row = second.execute(
            "SELECT full_name FROM clients WHERE full_name = 'Idempotent Fixture'"
        ).fetchone()
        assert row is not None
    finally:
        second.close()


def test_sqlite_version_error_message():
    # Sanity check the exception type is importable and subclass of RuntimeError
    assert issubclass(SqliteVersionError, RuntimeError)
