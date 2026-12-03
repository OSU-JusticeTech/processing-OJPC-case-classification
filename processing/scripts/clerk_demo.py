"""
CLI demo for Hamilton County Clerk case-number search.

Uses the callable scraper component; optionally stores into the local DB.

Not a test despite its former name (it lived at src/scraper/test_clerk.py and
pytest never collected a single case from it).

Usage:
  python scripts/clerk_demo.py
  python scripts/clerk_demo.py "B 2602699-A"
  python scripts/clerk_demo.py --store --client-id 1 "SYN-0001"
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

from db import DEFAULT_DB_PATH, connect, initialize_database, search_and_store
from scraper.hamilton_clerk import ALL_COURTS, search_case_by_number


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Hamilton County Clerk case-number search demo"
    )
    parser.add_argument(
        "case_number",
        nargs="*",
        help="Case number (prompted if omitted)",
    )
    parser.add_argument(
        "--store",
        action="store_true",
        help="Persist the scrape into the local SQLite database",
    )
    parser.add_argument(
        "--client-id",
        type=int,
        default=None,
        help="Client id to attach the case to when using --store",
    )
    parser.add_argument(
        "--db",
        type=Path,
        default=DEFAULT_DB_PATH,
        help=f"SQLite path (default: {DEFAULT_DB_PATH})",
    )
    args = parser.parse_args(argv)

    if args.case_number:
        case_number = " ".join(args.case_number).strip()
    else:
        case_number = input("Enter case number: ").strip()

    if not case_number:
        print("No case number entered.")
        return 1

    if args.store and args.client_id is None:
        print("--store requires --client-id")
        return 1

    print("Case number:", case_number)

    if args.store:
        if not args.db.exists() or args.db.stat().st_size == 0:
            print(f"Initializing database at {args.db} ...")
            connection = initialize_database(args.db)
        else:
            connection = connect(args.db)
        try:
            result, ingest = search_and_store(
                connection,
                client_id=args.client_id,
                case_number=case_number,
            )
        finally:
            connection.close()
    else:
        result = search_case_by_number(case_number)
        ingest = None

    print(
        "Detected courts:",
        ", ".join(
            f"{key} ({ALL_COURTS.get(key, '?')})" for key in result.court_keys
        )
        or "(none)",
    )
    print("Search status:", result.status)
    if result.message:
        print("Message:", result.message)

    if result.fields:
        print("\n--- Case Summary ---")
        for label, value in result.fields:
            print(f"{label}: {value}")
        print("--- End ---")

    if result.convictions:
        print("\nParsed charges:")
        for conviction in result.convictions:
            print(
                f"  count={conviction.count_number} "
                f"degree={conviction.degree} "
                f"text={conviction.raw_offense_text}"
            )

    if ingest is not None:
        print("\nIngest:")
        print(f"  snapshot_id={ingest.snapshot_id}")
        print(f"  case_id={ingest.case_id}")
        print(f"  charge_ids={list(ingest.charge_ids)}")
        print(f"  {ingest.message}")

    print("\nDone.")
    return 0 if result.status in {"found", "not_found"} else 1


if __name__ == "__main__":
    raise SystemExit(main())
