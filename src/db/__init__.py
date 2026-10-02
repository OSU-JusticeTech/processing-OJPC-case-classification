"""Database package: SQLite schema and connection helpers."""

from .connection import (
    DEFAULT_DB_PATH,
    EXPECTED_TABLES,
    EXPECTED_VIEWS,
    SCHEMA_PATH,
    SqliteVersionError,
    apply_schema,
    connect,
    initialize_database,
    list_user_tables,
    list_user_views,
    load_schema_sql,
    require_sqlite_version,
    sqlite_version_tuple,
)

__all__ = [
    "DEFAULT_DB_PATH",
    "EXPECTED_TABLES",
    "EXPECTED_VIEWS",
    "SCHEMA_PATH",
    "SqliteVersionError",
    "apply_schema",
    "connect",
    "initialize_database",
    "list_user_tables",
    "list_user_views",
    "load_schema_sql",
    "require_sqlite_version",
    "sqlite_version_tuple",
]
