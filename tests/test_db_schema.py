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
    EXPECTED_RULES_TABLES,
    EXPECTED_RULES_VIEWS,
    EXPECTED_TABLES,
    EXPECTED_VIEWS,
    LegacySchemaError,
    SqliteVersionError,
    apply_rules_schema,
    has_rules_schema,
    initialize_database,
    list_user_tables,
    list_user_views,
    require_sqlite_version,
    sqlite_version_tuple,
)

CONVICTION_SHEET_COLUMNS = [
    "client_id",
    "Court",
    "Case number",
    "Charge",
    "Degree",
    "Restitution owed?",
    "Money owed?",
    "Conviction Date",
    "Sentence",
    "Final Discharge Date",
    "Judge",
    "Eligible",
    "Notes",
]

NON_CONVICTION_SHEET_COLUMNS = [
    "client_id",
    "Court",
    "Case number",
    "Charge",
    "Degree",
    "Disposition",
    "Date of decision",
    "Judge",
    "Eligible",
    "Notes",
]


@pytest.fixture
def conn():
    connection = initialize_database(":memory:")
    yield connection
    connection.close()


@pytest.fixture
def rules_conn(conn):
    apply_rules_schema(conn)
    return conn


def _client_case(conn, name="Synthetic Client", case_number="SYN-0001", status="closed"):
    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES (?) RETURNING id", (name,)
    ).fetchone()[0]
    case_id = conn.execute(
        """
        INSERT INTO cases (client_id, court, case_number, judge, status)
        VALUES (?, 'Test Common Pleas', ?, 'SYNTHETIC JUDGE', ?)
        RETURNING id
        """,
        (client_id, case_number, status),
    ).fetchone()[0]
    return client_id, case_id


def test_sqlite_meets_strict_requirement():
    require_sqlite_version()
    assert sqlite_version_tuple() >= (3, 37, 0)


def test_initialize_creates_expected_tables_and_views(conn):
    assert list_user_tables(conn) == sorted(EXPECTED_TABLES)
    assert list_user_views(conn) == sorted(EXPECTED_VIEWS)
    assert not has_rules_schema(conn)


def test_rules_schema_is_layered_on_core(rules_conn):
    assert list_user_tables(rules_conn) == sorted(EXPECTED_TABLES + EXPECTED_RULES_TABLES)
    assert list_user_views(rules_conn) == sorted(EXPECTED_VIEWS + EXPECTED_RULES_VIEWS)
    assert has_rules_schema(rules_conn)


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


def test_client_case_charge_relationship(conn):
    client_id = conn.execute(
        """
        INSERT INTO clients (full_name, date_of_birth, aliases, notes)
        VALUES ('Alex Synthetic', '1990-01-15', 'A. Synthetic', 'synthetic note')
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

    charge_id = conn.execute(
        """
        INSERT INTO charges (case_id, count_number, raw_offense_text, degree)
        VALUES (?, 1, 'Theft (synthetic fixture)', 'M1')
        RETURNING id
        """,
        (case_id,),
    ).fetchone()[0]

    row = conn.execute(
        """
        SELECT cl.full_name, cl.aliases, ca.case_number, ch.raw_offense_text, ch.outcome
        FROM charges ch
        JOIN cases ca ON ca.id = ch.case_id
        JOIN clients cl ON cl.id = ca.client_id
        WHERE ch.id = ?
        """,
        (charge_id,),
    ).fetchone()

    assert row["full_name"] == "Alex Synthetic"
    assert row["aliases"] == "A. Synthetic"
    assert row["case_number"] == "SYN-2002"
    assert row["raw_offense_text"] == "Theft (synthetic fixture)"
    assert row["outcome"] == "unknown"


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


@pytest.mark.parametrize(
    "column, value",
    [
        ("outcome", "guilty"),
        ("restitution_owed", 2),
        ("money_owed", "yes"),
        ("eligible", -1),
    ],
)
def test_check_constraints_on_charge_columns(conn, column, value):
    _, case_id = _client_case(conn)
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(
            f"INSERT INTO charges (case_id, raw_offense_text, {column}) VALUES (?, 'x', ?)",
            (case_id, value),
        )


def test_charge_degree_accepts_unclassified(conn):
    """Murder carries no degree; 'unclassified' says that, 'unknown' does not."""
    _, case_id = _client_case(conn)
    conn.execute(
        """
        INSERT INTO charges (case_id, raw_offense_text, raw_statute_code, degree)
        VALUES (?, 'MURDER (synthetic)', '2903-02', 'unclassified')
        """,
        (case_id,),
    )
    conn.commit()

    row = conn.execute(
        "SELECT degree FROM charges WHERE raw_statute_code = '2903-02'"
    ).fetchone()
    assert row["degree"] == "unclassified"


def test_charge_degree_still_rejects_nonsense(conn):
    _, case_id = _client_case(conn)
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(
            "INSERT INTO charges (case_id, raw_offense_text, degree) VALUES (?, 'x', 'F9')",
            (case_id,),
        )


def test_offense_degree_records_what_the_statute_fixes(rules_conn):
    """A fixed degree, a statute that varies, and one not yet classified."""
    conn = rules_conn
    rows = [
        ("2911.01", "", "Aggravated robbery (synthetic)", "F1", "R.C. 2911.01(C)"),
        ("2913.02", "", "Theft (synthetic)", "varies", "value-based"),
        ("2903.02", "", "Murder (synthetic)", "unclassified", "R.C. 2929.02"),
        ("2905.01", "", "Kidnapping (synthetic)", None, None),
    ]
    for section, subsection, name, degree, citation in rows:
        conn.execute(
            """
            INSERT INTO offenses (section, subsection, name, degree, degree_citation)
            VALUES (?, ?, ?, ?, ?)
            """,
            (section, subsection, name, degree, citation),
        )
    conn.commit()

    stored = {
        r["section"]: r["degree"]
        for r in conn.execute("SELECT section, degree FROM offenses")
    }
    assert stored == {
        "2911.01": "F1",
        "2913.02": "varies",
        "2903.02": "unclassified",
        # NULL is "not yet classified", which must stay distinguishable from
        # a statute we have positively determined has no fixed degree.
        "2905.01": None,
    }


def test_offense_degree_rejects_unknown(rules_conn):
    """'unknown' is the absence of a value, not a classification."""
    conn = rules_conn
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(
            "INSERT INTO offenses (section, subsection, name, degree) "
            "VALUES ('2903.02', '', 'Murder (synthetic)', 'unknown')"
        )


def test_sheet_views_match_excel_columns(conn):
    for view, expected in (
        ("conviction_sheet", CONVICTION_SHEET_COLUMNS),
        ("non_conviction_sheet", NON_CONVICTION_SHEET_COLUMNS),
    ):
        cursor = conn.execute(f'SELECT * FROM "{view}"')
        assert [d[0] for d in cursor.description] == expected


def test_sheet_views_route_by_outcome(conn):
    client_id, case_id = _client_case(conn)
    conn.executemany(
        """
        INSERT INTO charges (
            case_id, count_number, raw_offense_text, degree, outcome, disposition_date,
            sentence, final_discharge_date, restitution_owed, money_owed, eligible, notes
        )
        VALUES (?, ?, ?, 'M1', ?, '2020-01-01', ?, ?, ?, ?, ?, ?)
        """,
        [
            (case_id, 1, "Theft (synthetic)", "convicted",
             "180 days", "2020-07-01", 0, 1, 1, None),
            (case_id, 2, "Menacing (synthetic)", "dismissed",
             None, None, None, None, 1, None),
            (case_id, 3, "Assault (synthetic)", "unknown",
             None, None, None, None, None, None),
        ],
    )
    conn.commit()

    convicted = conn.execute(
        "SELECT * FROM conviction_sheet WHERE client_id = ?", (client_id,)
    ).fetchall()
    assert len(convicted) == 1
    row = convicted[0]
    assert row["Charge"] == "Theft (synthetic)"
    assert row["Judge"] == "SYNTHETIC JUDGE"
    assert row["Sentence"] == "180 days"
    assert row["Final Discharge Date"] == "2020-07-01"
    assert (row["Restitution owed?"], row["Money owed?"]) == (0, 1)

    non_convicted = conn.execute(
        "SELECT * FROM non_conviction_sheet WHERE client_id = ?", (client_id,)
    ).fetchall()
    assert [r["Charge"] for r in non_convicted] == ["Menacing (synthetic)"]
    assert non_convicted[0]["Disposition"] == "dismissed"
    assert non_convicted[0]["Date of decision"] == "2020-01-01"

    # Unknown outcome lands in neither sheet, only the review queue.
    issues = conn.execute(
        "SELECT issue, detail FROM review_queue WHERE client_id = ? AND issue = 'unknown_outcome'",
        (client_id,),
    ).fetchall()
    assert len(issues) == 1


def test_review_queue_flags_unknowns_and_pending(conn):
    client_id, case_id = _client_case(conn, case_number="SYN-5005", status="pending")
    conn.execute(
        """
        INSERT INTO charges (case_id, raw_offense_text, degree)
        VALUES (?, 'Unknown synthetic charge', 'unknown')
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
    assert issues == {"unknown_outcome", "unknown_degree", "pending_case"}


def test_current_facts_view_latest_wins(rules_conn):
    conn = rules_conn
    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Riley Synthetic') RETURNING id"
    ).fetchone()[0]

    conn.execute(
        """
        INSERT INTO facts (client_id, charge_id, fact_name, value, status, recorded_by, recorded_at)
        VALUES (?, NULL, 'registry_end_date', '2020-01-01', 'scraped', 'tester', '2024-01-01 10:00:00')
        """,
        (client_id,),
    )
    conn.execute(
        """
        INSERT INTO facts (client_id, charge_id, fact_name, value, status, recorded_by, recorded_at)
        VALUES (?, NULL, 'registry_end_date', '2021-06-15', 'staff_confirmed', 'tester', '2024-02-01 10:00:00')
        """,
        (client_id,),
    )
    conn.commit()

    rows = conn.execute(
        """
        SELECT value, status FROM current_facts
        WHERE client_id = ? AND fact_name = 'registry_end_date' AND charge_id IS NULL
        """,
        (client_id,),
    ).fetchall()

    assert len(rows) == 1
    assert rows[0]["value"] == "2021-06-15"
    assert rows[0]["status"] == "staff_confirmed"


def test_ruleset_offense_flag_and_waiting_period(rules_conn):
    conn = rules_conn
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


def test_charge_offense_mapping(rules_conn):
    conn = rules_conn
    _, case_id = _client_case(conn)
    charge_id = conn.execute(
        "INSERT INTO charges (case_id, raw_offense_text) VALUES (?, 'Theft') RETURNING id",
        (case_id,),
    ).fetchone()[0]
    offense_id = conn.execute(
        "INSERT INTO offenses (section, name) VALUES ('2913.02', 'Theft') RETURNING id"
    ).fetchone()[0]
    conn.execute(
        "INSERT INTO charge_offenses (charge_id, offense_id) VALUES (?, ?)",
        (charge_id, offense_id),
    )
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(
            "INSERT INTO charge_offenses (charge_id, offense_id) VALUES (?, ?)",
            (charge_id, offense_id),
        )


def test_evaluation_result_links_ruleset_and_charge(rules_conn):
    conn = rules_conn
    client_id, case_id = _client_case(conn, name="Morgan Synthetic", case_number="SYN-6006")
    ruleset_id = conn.execute(
        """
        INSERT INTO rulesets (version, effective_from, source_citation, status)
        VALUES ('2025-10', '2025-10-01', 'R.C. 2953.32', 'published')
        RETURNING id
        """
    ).fetchone()[0]
    charge_id = conn.execute(
        """
        INSERT INTO charges (case_id, raw_offense_text, degree)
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
            evaluation_id, charge_id, remedy, scenario, outcome, reasons_json
        )
        VALUES (?, ?, 'seal', 'default', 'needs_review', '[]')
        """,
        (evaluation_id, charge_id),
    )
    conn.commit()

    row = conn.execute(
        """
        SELECT outcome FROM evaluation_results
        WHERE evaluation_id = ? AND charge_id = ? AND remedy = 'seal'
        """,
        (evaluation_id, charge_id),
    ).fetchone()
    assert row["outcome"] == "needs_review"


def test_clump_members_require_existing_group_and_charge(rules_conn):
    with pytest.raises(sqlite3.IntegrityError):
        rules_conn.execute(
            "INSERT INTO clump_members (clump_group_id, charge_id) VALUES (1, 1)"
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


def test_legacy_database_is_rejected(tmp_path):
    db_path = tmp_path / "ojpc_legacy.sqlite"
    legacy = sqlite3.connect(db_path)
    legacy.executescript(
        """
        CREATE TABLE clients (id INTEGER PRIMARY KEY, full_name TEXT);
        CREATE TABLE cases (id INTEGER PRIMARY KEY);
        CREATE TABLE convictions (id INTEGER PRIMARY KEY);
        """
    )
    legacy.close()
    with pytest.raises(LegacySchemaError):
        initialize_database(db_path)


def test_sqlite_version_error_message():
    # Sanity check the exception type is importable and subclass of RuntimeError
    assert issubclass(SqliteVersionError, RuntimeError)
