"""Bring an existing database up to the current schema.

Why this exists: SQLite cannot alter a CHECK constraint, and `apply_schema`
only runs on a database that has no tables yet. Without this, a schema change
reaches new databases only, and every existing one silently keeps the old
constraint. Deleting and rebuilding is fine while the data is synthetic and
stops being fine the moment it is not.

Every step is idempotent and decides for itself whether it has already run, so
`migrate` is safe to call on every open. Nothing here drops data.

The target shape is read back out of the canonical schema file rather than
restated here, so a migration cannot drift from `schema.sql`.
"""

from __future__ import annotations

import re
import sqlite3
from pathlib import Path

SCHEMA_PATH = Path(__file__).resolve().parent / "schema.sql"
RULES_SCHEMA_PATH = Path(__file__).resolve().parent / "rules_schema.sql"


def _columns(connection: sqlite3.Connection, table: str) -> list[str]:
    return [row[1] for row in connection.execute(f"PRAGMA table_info({table})")]


def _table_exists(connection: sqlite3.Connection, name: str) -> bool:
    return (
        connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (name,)
        ).fetchone()
        is not None
    )


def _strip_sql_comments(sql: str) -> str:
    """Drop comments so a probe cannot match prose instead of a constraint.

    sqlite_master stores the CREATE TABLE verbatim, comments included, and the
    comment above a column tends to mention the very value being checked for.
    """
    without_block = re.sub(r"/\*.*?\*/", "", sql, flags=re.DOTALL)
    return re.sub(r"--[^\n]*", "", without_block)


def _stored_sql(connection: sqlite3.Connection, name: str) -> str:
    row = connection.execute(
        "SELECT sql FROM sqlite_master WHERE name = ?", (name,)
    ).fetchone()
    return _strip_sql_comments(row[0]) if row and row[0] else ""


def _target_sql(table: str, schema_path: Path | str = SCHEMA_PATH) -> str:
    """The CREATE TABLE the canonical schema would produce for `table`."""
    probe = sqlite3.connect(":memory:")
    try:
        probe.executescript(Path(schema_path).read_text(encoding="utf-8"))
        row = probe.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
            (table,),
        ).fetchone()
        if row is None:
            raise RuntimeError(f"{table} is not defined in {schema_path}.")
        return row[0]
    finally:
        probe.close()


def _rebuild_table(
    connection: sqlite3.Connection,
    table: str,
    *,
    schema_path: Path | str = SCHEMA_PATH,
) -> None:
    """Rebuild one table in place, preserving rows, indexes and views.

    SQLite's documented 12-step ALTER procedure. Foreign keys are disabled for
    the swap because dropping the old table would otherwise be seen as orphaning
    its children, and re-checked before commit so a migration cannot leave the
    database referentially broken.
    """
    target = _target_sql(table, schema_path)
    temporary = f"{table}_migrate"
    create_temporary = target.replace(
        f"CREATE TABLE {table}", f"CREATE TABLE {temporary}", 1
    )
    if create_temporary == target:  # pragma: no cover - guards a silent no-op
        raise RuntimeError(f"Could not rename the CREATE TABLE for {table}.")

    # Carry over only the columns both shapes share: a column dropped by the
    # new schema has nowhere to go, and a new one takes its default.
    probe = sqlite3.connect(":memory:")
    try:
        probe.executescript(Path(schema_path).read_text(encoding="utf-8"))
        target_columns = _columns(probe, table)
    finally:
        probe.close()
    carried = [c for c in _columns(connection, table) if c in target_columns]
    column_list = ", ".join(f'"{c}"' for c in carried)

    # Captured from the live database rather than the schema file, so anything
    # added by hand survives the rebuild too.
    #
    # Views and triggers that mention the table must be dropped before it is
    # renamed: SQLite validates every view when a table is renamed, and a view
    # left pointing at the dropped name fails the whole statement. Indexes need
    # no drop, because DROP TABLE takes them with it, but they do need
    # recreating afterwards.
    # Positional access throughout: the caller's row_factory is not ours to
    # assume.
    derived = [
        (row[0], row[1], row[2])
        for row in connection.execute(
            """
            SELECT type, name, sql FROM sqlite_master
            WHERE type IN ('view', 'trigger') AND sql IS NOT NULL
              AND sql LIKE ?
            """,
            (f"%{table}%",),
        )
    ]
    indexes = [
        row[0]
        for row in connection.execute(
            """
            SELECT sql FROM sqlite_master
            WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL
            """,
            (table,),
        )
    ]

    foreign_keys_were_on = bool(
        connection.execute("PRAGMA foreign_keys").fetchone()[0]
    )
    # PRAGMA foreign_keys is a no-op inside a transaction, so it has to be set
    # before the BEGIN below.
    connection.execute("PRAGMA foreign_keys = OFF")
    try:
        connection.execute("BEGIN")
        connection.execute(create_temporary)
        connection.execute(
            f"INSERT INTO {temporary} ({column_list}) "
            f"SELECT {column_list} FROM {table}"
        )
        for kind, name, _ in derived:
            connection.execute(f"DROP {kind.upper()} IF EXISTS {name}")
        connection.execute(f"DROP TABLE {table}")
        connection.execute(f"ALTER TABLE {temporary} RENAME TO {table}")
        for statement in indexes:
            connection.execute(statement)
        for _, _, statement in derived:
            connection.execute(statement)

        violations = connection.execute("PRAGMA foreign_key_check").fetchall()
        if violations:
            raise RuntimeError(
                f"Rebuilding {table} would orphan {len(violations)} row(s); "
                "rolled back."
            )
        connection.execute("COMMIT")
    except Exception:
        connection.execute("ROLLBACK")
        raise
    finally:
        if foreign_keys_were_on:
            connection.execute("PRAGMA foreign_keys = ON")


def migrate(
    connection: sqlite3.Connection,
    *,
    schema_path: Path | str = SCHEMA_PATH,
    rules_schema_path: Path | str = RULES_SCHEMA_PATH,
) -> list[str]:
    """Apply every pending schema change. Returns the steps that ran.

    An empty list means the database was already current, which is the normal
    case and is why this is cheap to call on open.

    Two schema files, so two paths: the core tables come from schema.sql and
    the rules engine layer from rules_schema.sql. A rebuild has to be handed
    the file that actually defines the table, or `_target_sql` would not find
    it at all.
    """
    applied: list[str] = []

    # 1. charges.degree gained 'unclassified'. A CHECK cannot be altered, so
    #    the table is rebuilt from the canonical definition.
    if _table_exists(connection, "charges") and (
        "'unclassified'" not in _stored_sql(connection, "charges")
    ):
        _rebuild_table(connection, "charges", schema_path=schema_path)
        applied.append("charges.degree accepts 'unclassified'")

    # 2. offenses gained the statutory degree. A nullable column can simply be
    #    added, which is why degree lives here rather than in its own table.
    if _table_exists(connection, "offenses"):
        existing = _columns(connection, "offenses")
        if "degree" not in existing:
            connection.execute(
                """
                ALTER TABLE offenses ADD COLUMN degree TEXT
                CHECK (degree IN (
                    'F1', 'F2', 'F3', 'F4', 'F5',
                    'M1', 'M2', 'M3', 'M4', 'MM',
                    'unclassified', 'varies'))
                """
            )
            applied.append("offenses.degree added")
        if "degree_citation" not in existing:
            connection.execute(
                "ALTER TABLE offenses ADD COLUMN degree_citation TEXT"
            )
            applied.append("offenses.degree_citation added")
        if "degree_note" not in existing:
            connection.execute("ALTER TABLE offenses ADD COLUMN degree_note TEXT")
            applied.append("offenses.degree_note added")

    # 3. Per-ruleset degrees, so the law-rules screen can edit a draft without
    #    moving the degree the live ruleset uses. A whole new table rather than
    #    a column, for the reasons in rules_schema.sql.
    #
    #    Restated here rather than read out of rules_schema.sql because
    #    apply_rules_schema runs only when the rules tables are absent
    #    altogether, so a database that already has them would never see a new
    #    table from that file.
    if _table_exists(connection, "rulesets") and not _table_exists(
        connection, "ruleset_offense_degrees"
    ):
        connection.execute(
            """
            CREATE TABLE ruleset_offense_degrees (
                ruleset_id  INTEGER NOT NULL REFERENCES rulesets(id),
                offense_id  INTEGER NOT NULL REFERENCES offenses(id),
                degree      TEXT CHECK (degree IN (
                                'F1', 'F2', 'F3', 'F4', 'F5',
                                'M1', 'M2', 'M3', 'M4', 'MM',
                                'unclassified', 'varies')),
                degree_citation TEXT,
                degree_note TEXT,
                edited_by   TEXT NOT NULL,
                edited_at   TEXT NOT NULL DEFAULT (datetime('now')),
                PRIMARY KEY (ruleset_id, offense_id)
            ) STRICT
            """
        )
        applied.append("ruleset_offense_degrees added")

    # 4. facts.fact_name gained 'degree' and 'sexual_motivation', so a reviewer
    #    can answer the two gaps the engine was raising with no way to resolve
    #    them, and lost 'offense_subsection', which nothing ever wrote. Another
    #    CHECK, so another rebuild — this one out of rules_schema.sql, which is
    #    where facts is defined.
    # 5. facts.fact_name also gained the three attorney findings the law team
    #    added when they reviewed the decision diagram: 'traffic_exception',
    #    'municipal_dv_similarity' and 'same_act_other_disposition'.
    #
    #    And 'no_bill_report_date', for the two-year wait in R.C. 2953.33(A)(2).
    #
    #    The changes are reported separately but share one rebuild. The stored
    #    SQL is read once, before anything is rebuilt, because a rebuild for
    #    either reason brings the whole current CHECK across and would make the
    #    other look as though it had already been applied.
    if _table_exists(connection, "facts"):
        stored = _stored_sql(connection, "facts")
        reviewer_names = (
            "'sexual_motivation'" not in stored or "'offense_subsection'" in stored
        )
        law_team_names = "'traffic_exception'" not in stored
        no_bill_name = "'no_bill_report_date'" not in stored
        if reviewer_names or law_team_names or no_bill_name:
            # Narrowing a CHECK can orphan rows. Nothing ever wrote this name,
            # so finding one means an assumption is wrong somewhere; say so
            # rather than letting the rebuild fail on a constraint deep inside
            # a transaction, or worse, dropping the row to make it pass.
            stranded = connection.execute(
                "SELECT COUNT(*) FROM facts WHERE fact_name = 'offense_subsection'"
            ).fetchone()[0]
            if stranded:
                raise RuntimeError(
                    f"{stranded} facts row(s) use 'offense_subsection', which the "
                    "current schema drops. Nothing in the codebase writes that "
                    "name, so resolve these rows by hand before migrating."
                )
            _rebuild_table(connection, "facts", schema_path=rules_schema_path)
            if reviewer_names:
                applied.append(
                    "facts.fact_name accepts 'degree' and 'sexual_motivation', "
                    "drops 'offense_subsection'"
                )
            if law_team_names:
                applied.append(
                    "facts.fact_name accepts 'traffic_exception', "
                    "'municipal_dv_similarity' and 'same_act_other_disposition'"
                )
            if no_bill_name:
                applied.append("facts.fact_name accepts 'no_bill_report_date'")

    # 6. Lawyer eligibility overrides. Restated here (not only in rules_schema)
    #    so existing DBs that already have the rules tables still gain it.
    if _table_exists(connection, "rulesets") and not _table_exists(
        connection, "eligibility_overrides"
    ):
        connection.execute(
            """
            CREATE TABLE eligibility_overrides (
                id                      INTEGER PRIMARY KEY,
                charge_id               INTEGER NOT NULL REFERENCES charges(id),
                remedy                  TEXT NOT NULL CHECK (remedy IN ('seal', 'expunge')),
                scenario                TEXT NOT NULL DEFAULT 'default'
                                        CHECK (scenario IN (
                                            'default', 'clumped', 'not_clumped')),
                action                  TEXT NOT NULL CHECK (action IN ('set', 'clear')),
                overridden_outcome      TEXT CHECK (
                                            overridden_outcome IS NULL
                                            OR overridden_outcome IN (
                                                'likely_eligible',
                                                'likely_ineligible',
                                                'needs_review'
                                            )
                                        ),
                reason                  TEXT NOT NULL,
                overridden_by           TEXT NOT NULL,
                recorded_at             TEXT NOT NULL DEFAULT (datetime('now')),
                engine_outcome          TEXT NOT NULL CHECK (engine_outcome IN (
                                            'likely_eligible',
                                            'likely_ineligible',
                                            'needs_review'
                                        )),
                input_sha256_at_override TEXT
            ) STRICT
            """
        )
        connection.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_eligibility_overrides_lookup
                ON eligibility_overrides(charge_id, remedy, scenario, recorded_at)
            """
        )
        applied.append("eligibility_overrides added")

    # 7. eligibility_overrides gained the engine's reasoning at override time.
    #    Nullable, so it simply adds: rows written before this step keep the
    #    outcome they recorded and report no snapshot, which is honest. They
    #    cannot be backfilled, because the reasoning they were overruling was
    #    never written down.
    if _table_exists(connection, "eligibility_overrides") and (
        "engine_reasons_json" not in _columns(connection, "eligibility_overrides")
    ):
        connection.execute(
            "ALTER TABLE eligibility_overrides ADD COLUMN engine_reasons_json TEXT"
        )
        applied.append("eligibility_overrides.engine_reasons_json added")

    # 8. eligibility_overrides gained the verified account behind the name.
    #    Nullable for the same reason as step 7: earlier rows never had one.
    if _table_exists(connection, "eligibility_overrides") and (
        "overridden_by_account" not in _columns(connection, "eligibility_overrides")
    ):
        connection.execute(
            "ALTER TABLE eligibility_overrides ADD COLUMN overridden_by_account TEXT"
        )
        applied.append("eligibility_overrides.overridden_by_account added")

    # 9. Rule change requests and their reviews.
    for table in ("rule_change_requests", "rule_change_reviews"):
        if _table_exists(connection, "rulesets") and not _table_exists(
            connection, table
        ):
            connection.execute(_target_sql(table, rules_schema_path))
            applied.append(f"{table} added")

    if applied:
        connection.commit()
    return applied
