"""Database package: SQLite schema, connection helpers, and scrape ingest."""

from .connection import (
    DEFAULT_DB_PATH,
    EXPECTED_TABLES,
    EXPECTED_VIEWS,
    SCHEMA_PATH,
    SqliteVersionError,
    apply_schema,
    connect,
    initialize_database,
    is_initialized,
    list_user_tables,
    list_user_views,
    load_schema_sql,
    migrate_schema,
    require_sqlite_version,
    sqlite_version_tuple,
)
from .ingest import IngestResult, ensure_source, ingest_case_search, search_and_store

__all__ = [
    "DEFAULT_DB_PATH",
    "EXPECTED_TABLES",
    "EXPECTED_VIEWS",
    "IngestResult",
    "SCHEMA_PATH",
    "SqliteVersionError",
    "apply_schema",
    "connect",
    "ensure_source",
    "ingest_case_search",
    "initialize_database",
    "is_initialized",
    "list_user_tables",
    "list_user_views",
    "load_schema_sql",
    "migrate_schema",
    "require_sqlite_version",
    "search_and_store",
    "sqlite_version_tuple",
]
