"""SQLite connection and schema initialization for OJPC case classification.

Requires SQLite 3.37+ (STRICT tables). Prefer a Python build whose bundled
SQLite meets that floor (e.g. CPython 3.11+ on many platforms).

On every connection this module sets:
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;

The default database file lives under data/ (gitignored). Never put real
client data in the repository.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

SCHEMA_PATH = Path(__file__).resolve().parent / "schema.sql"
PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DB_PATH = PROJECT_ROOT / "data" / "ojpc.sqlite"

# STRICT tables need 3.37.0+
MIN_SQLITE_VERSION = (3, 37, 0)

EXPECTED_TABLES = (
    "rulesets",
    "offenses",
    "offense_flags",
    "waiting_periods",
    "sources",
    "snapshots",
    "clients",
    "cases",
    "convictions",
    "facts",
    "clump_groups",
    "clump_members",
    "evaluations",
    "evaluation_results",
)

EXPECTED_VIEWS = (
    "current_facts",
    "review_queue",
)


class SqliteVersionError(RuntimeError):
    """Raised when the linked SQLite is too old for this schema."""


def sqlite_version_tuple(connection: sqlite3.Connection | None = None) -> tuple[int, ...]:
    """Return the linked SQLite version as an int tuple."""
    if connection is None:
        raw = sqlite3.sqlite_version
    else:
        raw = connection.execute("SELECT sqlite_version()").fetchone()[0]
    return tuple(int(part) for part in raw.split("."))


def require_sqlite_version(connection: sqlite3.Connection | None = None) -> None:
    """Raise SqliteVersionError if STRICT tables are unsupported."""
    version = sqlite_version_tuple(connection)
    if version < MIN_SQLITE_VERSION:
        raise SqliteVersionError(
            f"SQLite {'.'.join(map(str, MIN_SQLITE_VERSION))}+ required for STRICT "
            f"tables; linked version is {'.'.join(map(str, version))}. "
            "Use a newer Python build (often 3.11+) or another SQLite binding."
        )


def connect(db_path: Path | str = DEFAULT_DB_PATH) -> sqlite3.Connection:
    """Open a connection with project PRAGMAs enabled.

    Creates the parent directory if needed. Does not create tables; call
    initialize_database() for a new file.
    """
    require_sqlite_version()
    if str(db_path) == ":memory:":
        connection = sqlite3.connect(":memory:")
    else:
        path = Path(db_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(path)

    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA journal_mode = WAL")
    return connection


def load_schema_sql(schema_path: Path | str = SCHEMA_PATH) -> str:
    """Read the schema SQL file."""
    return Path(schema_path).read_text(encoding="utf-8")


def apply_schema(
    connection: sqlite3.Connection,
    schema_path: Path | str = SCHEMA_PATH,
) -> None:
    """Execute the full schema script on an open connection."""
    require_sqlite_version(connection)
    connection.executescript(load_schema_sql(schema_path))
    connection.commit()


def _table_columns(connection: sqlite3.Connection, table: str) -> set[str]:
    rows = connection.execute(f"PRAGMA table_info({table})").fetchall()
    return {row[1] for row in rows}


def migrate_schema(connection: sqlite3.Connection) -> list[str]:
    """Apply additive schema upgrades to an already-initialized database.

    Fresh databases should use apply_schema() / initialize_database() instead.
    Returns a list of migration steps that ran.
    """
    require_sqlite_version(connection)
    applied: list[str] = []
    if not is_initialized(connection):
        return applied

    case_cols = _table_columns(connection, "cases")
    if "case_category" not in case_cols:
        connection.execute(
            """
            ALTER TABLE cases ADD COLUMN case_category TEXT NOT NULL DEFAULT 'unknown'
                CHECK (case_category IN ('criminal', 'civil', 'traffic', 'unknown'))
            """
        )
        applied.append("cases.case_category")

    conviction_cols = _table_columns(connection, "convictions")
    for column, sql in (
        (
            "raw_statute_code",
            "ALTER TABLE convictions ADD COLUMN raw_statute_code TEXT",
        ),
        (
            "disposition_raw",
            "ALTER TABLE convictions ADD COLUMN disposition_raw TEXT",
        ),
        (
            "disposition_date",
            "ALTER TABLE convictions ADD COLUMN disposition_date TEXT",
        ),
    ):
        if column not in conviction_cols:
            connection.execute(sql)
            applied.append(f"convictions.{column}")

    # Backfill category from court name for rows still at the default.
    connection.execute(
        """
        UPDATE cases
        SET case_category = 'civil'
        WHERE case_category = 'unknown'
          AND lower(court) LIKE '%civil%'
        """
    )
    connection.execute(
        """
        UPDATE cases
        SET case_category = 'criminal'
        WHERE case_category = 'unknown'
          AND lower(court) LIKE '%criminal%'
        """
    )
    connection.execute(
        """
        UPDATE cases
        SET case_category = 'traffic'
        WHERE case_category = 'unknown'
          AND lower(court) LIKE '%traffic%'
        """
    )
    connection.commit()
    return applied


def is_initialized(connection: sqlite3.Connection) -> bool:
    """Return True if the core schema tables are already present."""
    tables = set(list_user_tables(connection))
    return "rulesets" in tables and "cases" in tables and "clients" in tables


def initialize_database(
    db_path: Path | str = DEFAULT_DB_PATH,
    *,
    schema_path: Path | str = SCHEMA_PATH,
) -> sqlite3.Connection:
    """Open a database and create schema tables if they are missing.

    Returns an open connection with foreign keys and WAL enabled.
    Safe to call repeatedly — already-initialized databases are left alone,
    then additive migrations are applied.
    """
    connection = connect(db_path)
    if not is_initialized(connection):
        apply_schema(connection, schema_path=schema_path)
    else:
        migrate_schema(connection)
    return connection


def list_user_tables(connection: sqlite3.Connection) -> list[str]:
    """Return user table names (excludes sqlite_* internals)."""
    rows = connection.execute(
        """
        SELECT name FROM sqlite_master
        WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
        ORDER BY name
        """
    ).fetchall()
    return [row[0] for row in rows]


def list_user_views(connection: sqlite3.Connection) -> list[str]:
    """Return user view names."""
    rows = connection.execute(
        """
        SELECT name FROM sqlite_master
        WHERE type = 'view'
        ORDER BY name
        """
    ).fetchall()
    return [row[0] for row in rows]
