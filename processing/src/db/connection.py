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
RULES_SCHEMA_PATH = Path(__file__).resolve().parent / "rules_schema.sql"
PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DB_PATH = PROJECT_ROOT / "data" / "ojpc.sqlite"

# STRICT tables need 3.37.0+
MIN_SQLITE_VERSION = (3, 37, 0)

# Core schema: mirrors the conviction history spreadsheet.
EXPECTED_TABLES = (
    "snapshots",
    "clients",
    "cases",
    "charges",
)

EXPECTED_VIEWS = (
    "conviction_sheet",
    "non_conviction_sheet",
    "review_queue",
)

# Optional rules engine layer (rules_schema.sql), applied separately.
EXPECTED_RULES_TABLES = (
    "rulesets",
    "offenses",
    "charge_offenses",
    "offense_flags",
    "rule_change_requests",
    "rule_change_reviews",
    "ruleset_offense_degrees",
    "waiting_periods",
    "facts",
    "clump_groups",
    "clump_members",
    "evaluations",
    "evaluation_results",
    "eligibility_overrides",
)

EXPECTED_RULES_VIEWS = ("current_facts",)


class SqliteVersionError(RuntimeError):
    """Raised when the linked SQLite is too old for this schema."""


class LegacySchemaError(RuntimeError):
    """Raised when a database file predates the simplified core schema."""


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


def connect(
    db_path: Path | str = DEFAULT_DB_PATH,
    *,
    check_same_thread: bool = True,
) -> sqlite3.Connection:
    """Open a connection with project PRAGMAs enabled.

    Creates the parent directory if needed. Does not create tables; call
    initialize_database() for a new file.

    Set check_same_thread=False for long-lived connections shared across
    worker threads (e.g. the FastAPI app). Prefer one connection per request
    when practical.
    """
    require_sqlite_version()
    if str(db_path) == ":memory:":
        connection = sqlite3.connect(
            ":memory:", check_same_thread=check_same_thread
        )
    else:
        path = Path(db_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(
            path, check_same_thread=check_same_thread
        )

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


def apply_rules_schema(
    connection: sqlite3.Connection,
    schema_path: Path | str = RULES_SCHEMA_PATH,
) -> None:
    """Layer the rules engine tables onto an initialized core schema."""
    if not is_initialized(connection):
        raise RuntimeError("Apply the core schema before the rules schema.")
    apply_schema(connection, schema_path=schema_path)


def has_rules_schema(connection: sqlite3.Connection) -> bool:
    """Return True if the rules engine tables are present."""
    return "rulesets" in set(list_user_tables(connection))


def is_initialized(connection: sqlite3.Connection) -> bool:
    """Return True if the core schema tables are already present."""
    tables = set(list_user_tables(connection))
    return {"clients", "cases", "charges"} <= tables


def initialize_database(
    db_path: Path | str = DEFAULT_DB_PATH,
    *,
    schema_path: Path | str = SCHEMA_PATH,
    check_same_thread: bool = True,
) -> sqlite3.Connection:
    """Open a database and create schema tables if they are missing.

    Returns an open connection with foreign keys and WAL enabled.
    Safe to call repeatedly — already-initialized databases are left alone.
    Raises LegacySchemaError for a file built from the pre-CHS schema
    (has a `convictions` table); delete it and re-run to rebuild.
    """
    connection = connect(db_path, check_same_thread=check_same_thread)
    if not is_initialized(connection):
        if "convictions" in set(list_user_tables(connection)):
            connection.close()
            raise LegacySchemaError(
                f"{db_path} uses the old schema (convictions table). It holds "
                "only local test data: delete the file and re-run to rebuild."
            )
        apply_schema(connection, schema_path=schema_path)
    else:
        # Already-initialized databases do not get the schema re-applied, so
        # any constraint change since they were built has to be migrated in.
        # No-op once current.
        from .migrate import migrate  # local import: migrate reads schema.sql

        migrate(connection, schema_path=schema_path)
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
