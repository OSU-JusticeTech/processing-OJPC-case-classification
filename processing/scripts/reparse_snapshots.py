"""Re-run the current parser over stored Clerk pages and report what changed.

Every scrape keeps its page in the `snapshots` table. This asks what today's
parser makes of those pages and whether the stored records still match them.
It reads; it never writes.

Usage (from the processing/ directory):

    python scripts/reparse_snapshots.py
    python scripts/reparse_snapshots.py --db data/ojpc.sqlite
    python scripts/reparse_snapshots.py --include-history

Exits 1 when any stored record no longer matches its own source page, so a
scheduled run can report without anyone watching it.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

# Allow running as a script without installing the package.
# This file lives at processing/scripts/, so parents[1] is the processing/ root.
_SRC = Path(__file__).resolve().parents[1] / "src"
if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))

from db import DEFAULT_DB_PATH, connect, format_report, is_initialized, reparse_all


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Reparse stored Clerk snapshots and report records that no "
            "longer match their source page."
        )
    )
    parser.add_argument(
        "--db",
        type=Path,
        default=DEFAULT_DB_PATH,
        help=f"SQLite database to read (default: {DEFAULT_DB_PATH})",
    )
    parser.add_argument(
        "--include-history",
        action="store_true",
        help=(
            "Also reparse superseded pages. Noisier: an older page "
            "legitimately holds fewer charges than the case has now."
        ),
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Stop after this many snapshots.",
    )
    args = parser.parse_args(argv)

    if not args.db.exists():
        print(f"No database at {args.db}", file=sys.stderr)
        return 2

    connection = connect(args.db)
    try:
        if not is_initialized(connection):
            print(f"{args.db} is not an initialized OJPC database.", file=sys.stderr)
            return 2
        report = reparse_all(
            connection,
            include_history=args.include_history,
            limit=args.limit,
        )
    finally:
        connection.close()

    print(format_report(report))
    return 0 if report.ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
