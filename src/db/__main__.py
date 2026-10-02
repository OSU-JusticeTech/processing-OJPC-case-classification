"""Initialize the default local SQLite database.

Usage (from the repository root):

    PYTHONPATH=src python -m db
    PYTHONPATH=src python -m db path/to/file.sqlite
"""

from __future__ import annotations

import sys
from pathlib import Path

from .connection import DEFAULT_DB_PATH, EXPECTED_TABLES, EXPECTED_VIEWS, initialize_database


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    db_path = Path(args[0]) if args else DEFAULT_DB_PATH

    if db_path.exists() and db_path.stat().st_size > 0:
        print(f"Database already exists: {db_path}")
        print("Refusing to overwrite. Delete the file first if you want a fresh schema.")
        return 1

    connection = initialize_database(db_path)
    try:
        tables = connection.execute(
            """
            SELECT name FROM sqlite_master
            WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
            ORDER BY name
            """
        ).fetchall()
        views = connection.execute(
            """
            SELECT name FROM sqlite_master
            WHERE type = 'view'
            ORDER BY name
            """
        ).fetchall()
        print(f"Initialized {db_path}")
        print(f"Tables ({len(tables)}): {', '.join(row[0] for row in tables)}")
        print(f"Views  ({len(views)}): {', '.join(row[0] for row in views)}")
        missing_tables = sorted(set(EXPECTED_TABLES) - {row[0] for row in tables})
        missing_views = sorted(set(EXPECTED_VIEWS) - {row[0] for row in views})
        if missing_tables or missing_views:
            print(f"Missing tables: {missing_tables}")
            print(f"Missing views: {missing_views}")
            return 1
    finally:
        connection.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
