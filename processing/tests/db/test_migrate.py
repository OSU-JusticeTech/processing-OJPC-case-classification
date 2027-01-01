"""Tests for migrating an already-built database up to the current schema.

Synthetic data only. The "legacy" schema is produced by editing the canonical
one, and every edit is asserted to have changed something, so these tests fail
loudly if schema.sql moves rather than quietly testing nothing.
"""

from __future__ import annotations

import sqlite3

import pytest


from db import (
    RULES_SCHEMA_PATH,
    SCHEMA_PATH,
    apply_rules_schema,
    initialize_database,
    migrate,
)


def _legacy_core_sql() -> str:
    """schema.sql as it stood before charges.degree gained 'unclassified'."""
    text = SCHEMA_PATH.read_text(encoding="utf-8")
    legacy = text.replace("'unclassified','unknown'", "'unknown'")
    assert legacy != text, "schema.sql no longer matches the pre-migration edit"
    return legacy


def _legacy_rules_sql() -> str:
    """rules_schema.sql as it stood before offenses gained a degree.

    Also rolls the facts CHECK back to the five names it accepted before a
    reviewer could supply a degree or a sexual-motivation finding, so the
    migration that widens it is actually exercised.
    """
    import re

    text = RULES_SCHEMA_PATH.read_text(encoding="utf-8")
    legacy = re.sub(
        r"\n    degree      TEXT CHECK \(degree IN \([^)]*\)\),"
        r"\n    degree_citation TEXT,[^\n]*",
        "",
        text,
    )
    assert legacy != text, "rules_schema.sql no longer matches the pre-migration edit"
    assert "degree_citation" not in legacy

    old_facts_check = legacy.replace(
        "'victim_under_13', 'registry_subject',\n"
        "                      'registry_end_date', 'pending_charges_elsewhere',\n"
        "                      'degree', 'sexual_motivation',\n"
        "                      'traffic_exception', 'municipal_dv_similarity',\n"
        "                      'same_act_other_disposition',\n"
        "                      'no_bill_report_date')),",
        "'victim_under_13', 'offense_subsection',\n"
        "                      'registry_subject', 'registry_end_date',\n"
        "                      'pending_charges_elsewhere')),",
    )
    assert old_facts_check != legacy, (
        "the facts.fact_name CHECK no longer matches the pre-migration edit"
    )
    return old_facts_check


@pytest.fixture
def legacy_db(tmp_path):
    """A populated database built from the pre-migration schema."""
    path = tmp_path / "legacy.sqlite"
    conn = sqlite3.connect(path)
    conn.executescript(_legacy_core_sql())
    conn.executescript(_legacy_rules_sql())

    client_id = conn.execute(
        "INSERT INTO clients (full_name) VALUES ('Synthetic Client') RETURNING id"
    ).fetchone()[0]
    case_id = conn.execute(
        """
        INSERT INTO cases (client_id, court, case_number, status)
        VALUES (?, 'Test Common Pleas', 'SYN-MIG-1', 'closed')
        RETURNING id
        """,
        (client_id,),
    ).fetchone()[0]
    for count, (text, degree, outcome) in enumerate(
        [
            ("THEFT (synthetic)", "M1", "convicted"),
            ("ROBBERY (synthetic)", None, "convicted"),
            ("OVI (synthetic)", "M1", "dismissed"),
        ],
        start=1,
    ):
        conn.execute(
            """
            INSERT INTO charges (case_id, count_number, raw_offense_text, degree, outcome)
            VALUES (?, ?, ?, ?, ?)
            """,
            (case_id, count, text, degree, outcome),
        )
    conn.execute(
        "INSERT INTO offenses (section, subsection, name) VALUES ('2911.01', '', 'Aggravated robbery')"
    )
    conn.commit()
    yield conn
    conn.close()


def test_legacy_database_rejects_the_new_value(legacy_db):
    """The starting condition these tests exist to fix."""
    case_id = legacy_db.execute("SELECT id FROM cases LIMIT 1").fetchone()[0]
    with pytest.raises(sqlite3.IntegrityError):
        legacy_db.execute(
            "INSERT INTO charges (case_id, raw_offense_text, degree) VALUES (?, 'x', 'unclassified')",
            (case_id,),
        )


def test_migrate_reports_each_step(legacy_db):
    applied = migrate(legacy_db)

    assert "charges.degree accepts 'unclassified'" in applied
    assert "offenses.degree added" in applied
    assert "offenses.degree_citation added" in applied
    assert (
        "facts.fact_name accepts 'degree' and 'sexual_motivation', "
        "drops 'offense_subsection'" in applied
    )
    assert (
        "facts.fact_name accepts 'traffic_exception', "
        "'municipal_dv_similarity' and 'same_act_other_disposition'" in applied
    )
    assert "facts.fact_name accepts 'no_bill_report_date'" in applied


def test_legacy_database_rejects_a_reviewer_degree_fact(legacy_db):
    """The starting condition for the facts migration."""
    client_id = legacy_db.execute("SELECT id FROM clients LIMIT 1").fetchone()[0]
    with pytest.raises(sqlite3.IntegrityError):
        legacy_db.execute(
            """
            INSERT INTO facts (client_id, fact_name, value, status, recorded_by)
            VALUES (?, 'degree', 'F3', 'staff_confirmed', 'test')
            """,
            (client_id,),
        )


def test_migrated_database_accepts_the_new_fact_names(legacy_db):
    """The two findings the law team confirmed an attorney may supply."""
    migrate(legacy_db)

    client_id = legacy_db.execute("SELECT id FROM clients LIMIT 1").fetchone()[0]
    charge_id = legacy_db.execute("SELECT id FROM charges LIMIT 1").fetchone()[0]
    for name, value in (("degree", "F3"), ("sexual_motivation", "false")):
        legacy_db.execute(
            """
            INSERT INTO facts
                (client_id, charge_id, fact_name, value, status, recorded_by)
            VALUES (?, ?, ?, ?, 'staff_confirmed', 'test')
            """,
            (client_id, charge_id, name, value),
        )
    # The append-only view still resolves after the table was replaced.
    assert legacy_db.execute(
        "SELECT COUNT(*) FROM current_facts WHERE client_id = ?", (client_id,)
    ).fetchone()[0] == 2


def test_migrated_database_accepts_the_law_team_fact_names(legacy_db):
    """The three attorney findings added after the decision-diagram review."""
    migrate(legacy_db)

    client_id = legacy_db.execute("SELECT id FROM clients LIMIT 1").fetchone()[0]
    charge_id = legacy_db.execute("SELECT id FROM charges LIMIT 1").fetchone()[0]
    names = (
        "traffic_exception",
        "municipal_dv_similarity",
        "same_act_other_disposition",
        "no_bill_report_date",
    )
    for name in names:
        legacy_db.execute(
            """
            INSERT INTO facts
                (client_id, charge_id, fact_name, value, status, recorded_by)
            VALUES (?, ?, ?, 'false', 'staff_confirmed', 'test')
            """,
            (client_id, charge_id, name),
        )
    assert legacy_db.execute(
        "SELECT COUNT(*) FROM current_facts WHERE client_id = ?", (client_id,)
    ).fetchone()[0] == len(names)


def test_migrate_drops_the_dead_subsection_fact_name(legacy_db):
    """'offense_subsection' was never written or read, so it goes.

    The subsection already resolves the degree through statute mapping: the
    ruleset carries a row per robbery subsection, so 2911-02A3 reaches F3
    under R.C. 2911.02(B) with no fact involved.
    """
    client_id = legacy_db.execute("SELECT id FROM clients LIMIT 1").fetchone()[0]
    # Accepted before the migration...
    legacy_db.execute(
        """
        INSERT INTO facts (client_id, fact_name, value, status, recorded_by)
        VALUES (?, 'offense_subsection', 'A3', 'staff_confirmed', 'test')
        """,
        (client_id,),
    )
    legacy_db.execute("DELETE FROM facts")
    legacy_db.commit()

    migrate(legacy_db)

    # ...and refused after it.
    with pytest.raises(sqlite3.IntegrityError):
        legacy_db.execute(
            """
            INSERT INTO facts (client_id, fact_name, value, status, recorded_by)
            VALUES (?, 'offense_subsection', 'A3', 'staff_confirmed', 'test')
            """,
            (client_id,),
        )


def test_migrate_refuses_to_strand_a_subsection_row(legacy_db):
    """Narrowing a CHECK must not silently delete the rows it orphans.

    Nothing writes this name, so a row existing means an assumption is wrong.
    The migration says which rows and stops.
    """
    client_id = legacy_db.execute("SELECT id FROM clients LIMIT 1").fetchone()[0]
    legacy_db.execute(
        """
        INSERT INTO facts (client_id, fact_name, value, status, recorded_by)
        VALUES (?, 'offense_subsection', 'A3', 'staff_confirmed', 'test')
        """,
        (client_id,),
    )
    legacy_db.commit()

    with pytest.raises(RuntimeError, match="1 facts row"):
        migrate(legacy_db)

    # The row is still there: nothing was dropped to force the migration.
    assert legacy_db.execute(
        "SELECT COUNT(*) FROM facts WHERE fact_name = 'offense_subsection'"
    ).fetchone()[0] == 1


def test_migrate_preserves_recorded_facts(legacy_db):
    """A rebuild of facts must not drop answers a reviewer already gave."""
    client_id = legacy_db.execute("SELECT id FROM clients LIMIT 1").fetchone()[0]
    charge_id = legacy_db.execute("SELECT id FROM charges LIMIT 1").fetchone()[0]
    legacy_db.execute(
        """
        INSERT INTO facts
            (client_id, charge_id, fact_name, value, status, source_note, recorded_by)
        VALUES (?, ?, 'victim_under_13', 'false', 'staff_confirmed', 'note', 'test')
        """,
        (client_id, charge_id),
    )
    legacy_db.commit()

    migrate(legacy_db)

    row = legacy_db.execute(
        "SELECT fact_name, value, status, source_note, recorded_by FROM facts"
    ).fetchall()
    assert row == [("victim_under_13", "false", "staff_confirmed", "note", "test")]


def test_migrate_preserves_every_row(legacy_db):
    before = {
        table: legacy_db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        for table in ("clients", "cases", "charges", "offenses")
    }
    charges_before = legacy_db.execute(
        "SELECT count_number, raw_offense_text, degree, outcome FROM charges ORDER BY count_number"
    ).fetchall()

    migrate(legacy_db)

    after = {
        table: legacy_db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        for table in before
    }
    assert after == before
    assert (
        legacy_db.execute(
            "SELECT count_number, raw_offense_text, degree, outcome FROM charges ORDER BY count_number"
        ).fetchall()
        == charges_before
    )
    # A NULL degree has to survive as NULL, not become a guess.
    assert legacy_db.execute(
        "SELECT degree FROM charges WHERE count_number = 2"
    ).fetchone()[0] is None


def test_migrate_restores_views_and_indexes(legacy_db):
    views_before = sorted(
        r[0] for r in legacy_db.execute("SELECT name FROM sqlite_master WHERE type='view'")
    )

    migrate(legacy_db)

    views_after = sorted(
        r[0] for r in legacy_db.execute("SELECT name FROM sqlite_master WHERE type='view'")
    )
    assert views_after == views_before
    assert legacy_db.execute(
        "SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_charges_case'"
    ).fetchone()
    # Rebuilt views must still resolve against the replaced table.
    legacy_db.execute("SELECT COUNT(*) FROM conviction_sheet").fetchone()
    legacy_db.execute("SELECT COUNT(*) FROM review_queue").fetchone()


def test_migrated_database_accepts_the_new_values(legacy_db):
    migrate(legacy_db)

    case_id = legacy_db.execute("SELECT id FROM cases LIMIT 1").fetchone()[0]
    legacy_db.execute(
        "INSERT INTO charges (case_id, raw_offense_text, degree) VALUES (?, 'MURDER', 'unclassified')",
        (case_id,),
    )
    legacy_db.execute(
        "UPDATE offenses SET degree = 'F1', degree_citation = 'R.C. 2911.01(C)'"
    )
    assert legacy_db.execute("SELECT degree FROM offenses").fetchone()[0] == "F1"


def test_migrate_leaves_foreign_keys_intact(legacy_db):
    migrate(legacy_db)
    assert legacy_db.execute("PRAGMA foreign_key_check").fetchall() == []


def test_migrate_is_idempotent(legacy_db):
    assert migrate(legacy_db) != []
    assert migrate(legacy_db) == []


def test_migrate_on_a_current_database_does_nothing(tmp_path):
    conn = initialize_database(tmp_path / "fresh.sqlite")
    apply_rules_schema(conn)
    try:
        assert migrate(conn) == []
    finally:
        conn.close()


def test_initialize_database_migrates_an_existing_file(legacy_db, tmp_path):
    """Opening an old database is enough; nobody has to remember to migrate."""
    legacy_db.commit()
    path = legacy_db.execute("PRAGMA database_list").fetchone()[2]
    legacy_db.close()

    conn = initialize_database(path)
    try:
        case_id = conn.execute("SELECT id FROM cases LIMIT 1").fetchone()[0]
        conn.execute(
            "INSERT INTO charges (case_id, raw_offense_text, degree) VALUES (?, 'x', 'unclassified')",
            (case_id,),
        )
        assert conn.execute("SELECT COUNT(*) FROM charges").fetchone()[0] == 4
    finally:
        conn.close()


def test_migrate_without_the_rules_schema_still_fixes_core(tmp_path):
    """A database that never had the rules tables layered on is not an error."""
    path = tmp_path / "core-only.sqlite"
    conn = sqlite3.connect(path)
    conn.executescript(_legacy_core_sql())
    conn.commit()
    try:
        applied = migrate(conn)
        assert applied == ["charges.degree accepts 'unclassified'"]
    finally:
        conn.close()


def test_migrate_adds_per_ruleset_degrees_to_a_database_that_predates_them(
    tmp_path,
):
    """A new rules *table* reaches an existing database only through migrate.

    apply_rules_schema runs the whole script and so only runs when the rules
    tables are absent altogether. Without this step, the law-rules screen would
    work on a freshly built database and fail on every database that already
    existed, which is the harder failure to notice.
    """
    conn = initialize_database(tmp_path / "pre-degrees.sqlite")
    apply_rules_schema(conn)
    try:
        conn.execute("DROP TABLE ruleset_offense_degrees")
        conn.commit()
        assert migrate(conn) == ["ruleset_offense_degrees added"]
        assert migrate(conn) == []

        # Usable, not merely present: the CHECK and the composite key are what
        # keep a draft's degree edits one-per-statute and inside the vocabulary.
        ruleset_id = int(
            conn.execute(
                """
                INSERT INTO rulesets (version, effective_from, source_citation)
                VALUES ('t', '2026-01-01', 'R.C. 2953.32') RETURNING id
                """
            ).fetchone()[0]
        )
        offense_id = int(
            conn.execute(
                """
                INSERT INTO offenses (section, subsection, name)
                VALUES ('2913.02', '', 'Theft') RETURNING id
                """
            ).fetchone()[0]
        )
        conn.execute(
            """
            INSERT INTO ruleset_offense_degrees
                (ruleset_id, offense_id, degree, edited_by)
            VALUES (?, ?, 'F5', 'test')
            """,
            (ruleset_id, offense_id),
        )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """
                INSERT INTO ruleset_offense_degrees
                    (ruleset_id, offense_id, degree, edited_by)
                VALUES (?, ?, 'F4', 'test')
                """,
                (ruleset_id, offense_id),
            )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """
                INSERT INTO ruleset_offense_degrees
                    (ruleset_id, offense_id, degree, edited_by)
                VALUES (?, ?, 'felony-5', 'test')
                """,
                (ruleset_id, offense_id + 1),
            )
    finally:
        conn.close()


def test_migrate_adds_the_override_reasoning_column_to_an_existing_database(
    tmp_path,
):
    """A column on an existing table reaches old databases only through migrate.

    apply_rules_schema runs the whole script, so it only fires when the rules
    tables are absent. Every database that already has eligibility_overrides
    would otherwise keep the old shape, and saving an override would fail on
    the insert - on exactly the deployments that have real overrides in them.
    """
    conn = initialize_database(tmp_path / "pre-reasoning.sqlite")
    apply_rules_schema(conn)
    try:
        # Rebuilt from explicit pre-migration DDL rather than ALTER TABLE DROP
        # COLUMN. Dropping depends on SQLite rewriting the stored CREATE, which
        # behaves differently across versions: this test passed on 3.53 locally
        # and failed on the runner's older build. The old shape is three lines,
        # so state it instead of depending on that.
        conn.executescript(
            """
            DROP TABLE eligibility_overrides;
            CREATE TABLE eligibility_overrides (
                id                      INTEGER PRIMARY KEY,
                charge_id               INTEGER NOT NULL REFERENCES charges(id),
                remedy                  TEXT NOT NULL
                                        CHECK (remedy IN ('seal', 'expunge')),
                scenario                TEXT NOT NULL DEFAULT 'default'
                                        CHECK (scenario IN (
                                            'default', 'clumped', 'not_clumped')),
                action                  TEXT NOT NULL
                                        CHECK (action IN ('set', 'clear')),
                overridden_outcome      TEXT CHECK (
                                            overridden_outcome IS NULL
                                            OR overridden_outcome IN (
                                                'likely_eligible',
                                                'likely_ineligible',
                                                'needs_review')),
                reason                  TEXT NOT NULL,
                overridden_by           TEXT NOT NULL,
                recorded_at             TEXT NOT NULL DEFAULT (datetime('now')),
                engine_outcome          TEXT NOT NULL CHECK (engine_outcome IN (
                                            'likely_eligible',
                                            'likely_ineligible',
                                            'needs_review')),
                input_sha256_at_override TEXT
            ) STRICT;
            CREATE INDEX IF NOT EXISTS idx_eligibility_overrides_lookup
                ON eligibility_overrides(charge_id, remedy, scenario, recorded_at);
            """
        )
        conn.commit()
        cols = [r[1] for r in conn.execute("PRAGMA table_info(eligibility_overrides)")]
        assert "engine_reasons_json" not in cols

        assert migrate(conn) == [
            "eligibility_overrides.engine_reasons_json added",
            "eligibility_overrides.overridden_by_account added",
        ]
        assert migrate(conn) == []

        # Present and writable, including NULL for a row recorded before the
        # column existed.
        client_id = int(
            conn.execute(
                "INSERT INTO clients (full_name) VALUES ('Probe') RETURNING id"
            ).fetchone()[0]
        )
        case_id = int(
            conn.execute(
                """
                INSERT INTO cases
                    (client_id, court, case_number, status, case_category)
                VALUES (?, 'Hamilton County', 'MIG-1', 'closed', 'criminal')
                RETURNING id
                """,
                (client_id,),
            ).fetchone()[0]
        )
        charge_id = int(
            conn.execute(
                """
                INSERT INTO charges (case_id, raw_offense_text, degree, outcome)
                VALUES (?, 'THEFT', 'M1', 'convicted') RETURNING id
                """,
                (case_id,),
            ).fetchone()[0]
        )
        conn.execute(
            """
            INSERT INTO eligibility_overrides
                (charge_id, remedy, scenario, action, overridden_outcome,
                 reason, overridden_by, engine_outcome, engine_reasons_json)
            VALUES (?, 'seal', 'default', 'set', 'likely_ineligible',
                    'Attorney found an unmodelled bar.', 'counsel@ohiojpc.org',
                    'likely_eligible', '{"outcome": "likely_eligible"}')
            """,
            (charge_id,),
        )
        conn.commit()
        stored = conn.execute(
            "SELECT engine_reasons_json FROM eligibility_overrides"
        ).fetchone()[0]
        assert '"likely_eligible"' in stored
    finally:
        conn.close()
