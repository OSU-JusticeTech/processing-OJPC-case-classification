"""Temporary interactive CLI for testing Clerk search → DB → view.

Not the final application UI. Reuses existing scraper + ingest code.

Usage (from repository root):

    PYTHONPATH=src py -3.11 -m testing_cli
"""

from __future__ import annotations

import sqlite3
import sys
from pathlib import Path

_SRC = Path(__file__).resolve().parent
if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))

from db import DEFAULT_DB_PATH, initialize_database, search_and_store
from db.ingest import IngestResult
from scraper.hamilton_clerk import CaseSearchResult


DEMO_CLIENT_REF = "cli-test-demo"
DEMO_CLIENT_NAME = "CLI Test Client"


def _hr(char: str = "=", width: int = 72) -> str:
    return char * width


def _print_table(headers: list[str], rows: list[list[str]]) -> None:
    """Simple fixed-width table using only the standard library."""
    str_rows = [[("" if c is None else str(c)) for c in row] for row in rows]
    widths = [len(h) for h in headers]
    for row in str_rows:
        for i, cell in enumerate(row):
            widths[i] = max(widths[i], len(cell))

    def fmt(cells: list[str]) -> str:
        return " | ".join(cell.ljust(widths[i]) for i, cell in enumerate(cells))

    print(fmt(headers))
    print("-+-".join("-" * w for w in widths))
    if not str_rows:
        print("(none)")
        return
    for row in str_rows:
        print(fmt(row))


def ensure_demo_client(connection: sqlite3.Connection) -> int:
    row = connection.execute(
        "SELECT id FROM clients WHERE external_ref = ?",
        (DEMO_CLIENT_REF,),
    ).fetchone()
    if row:
        return int(row[0])
    client_id = int(
        connection.execute(
            """
            INSERT INTO clients (external_ref, full_name)
            VALUES (?, ?)
            RETURNING id
            """,
            (DEMO_CLIENT_REF, DEMO_CLIENT_NAME),
        ).fetchone()[0]
    )
    connection.commit()
    return client_id


def find_cases_by_number(
    connection: sqlite3.Connection, case_number: str
) -> list[sqlite3.Row]:
    return list(
        connection.execute(
            """
            SELECT id, client_id, court, case_number, status, case_category, snapshot_id
            FROM cases
            WHERE case_number = ?
            ORDER BY id
            """,
            (case_number,),
        )
    )


def print_search_summary(result: CaseSearchResult, ingest: IngestResult) -> None:
    print()
    print(_hr())
    print("SEARCH RESULT")
    print(_hr())
    print(f"Case number : {result.case_number}")
    print(f"Status      : {result.status}")
    print(f"Court        : {result.court_name or '(unknown)'}")
    print(f"Category     : {result.case_category}")
    print(f"Case status  : {result.case_status}")
    if result.message:
        print(f"Message      : {result.message}")
    print(f"Snapshot id  : {ingest.snapshot_id}")
    print(f"Case id      : {ingest.case_id}")
    print(
        f"DB action    : "
        f"{'created new case' if ingest.created_case else 'updated existing case'}"
    )
    print(f"Ingest note  : {ingest.message}")

    if result.fields:
        print()
        print("Case summary fields (from Clerk)")
        print(_hr("-"))
        _print_table(
            ["Field", "Value"],
            [[label, value] for label, value in result.fields],
        )

    print()
    if result.case_category == "civil":
        print("Charges / counts: none (civil case - not stored as convictions)")
    elif result.convictions:
        print("Charges / counts (parsed)")
        print(_hr("-"))
        _print_table(
            ["Count", "Offense", "Statute", "Degree", "Disposition"],
            [
                [
                    c.count_number,
                    c.raw_offense_text,
                    c.raw_statute_code,
                    c.degree,
                    c.disposition_raw,
                ]
                for c in result.convictions
            ],
        )
    else:
        print("Charges / counts: none parsed")


def print_case_from_db(connection: sqlite3.Connection, case_number: str) -> None:
    cases = find_cases_by_number(connection, case_number)
    if not cases:
        print(f"\nNo case found in the database for case number {case_number!r}.")
        return

    for case in cases:
        print()
        print(_hr())
        print("CASE (from database)")
        print(_hr())
        print(f"Case id       : {case['id']}")
        print(f"Case number   : {case['case_number']}")
        print(f"Court         : {case['court']}")
        print(f"Category      : {case['case_category']}")
        print(f"Status        : {case['status']}")
        print(f"Client id     : {case['client_id']}")
        print(f"Snapshot id   : {case['snapshot_id']}")

        if case["snapshot_id"] is not None:
            snap = connection.execute(
                """
                SELECT id, retrieved_at, url, content_sha256, parser_version
                FROM snapshots WHERE id = ?
                """,
                (case["snapshot_id"],),
            ).fetchone()
            if snap:
                print()
                print("Latest linked snapshot")
                print(_hr("-"))
                print(f"Snapshot id   : {snap['id']}")
                print(f"Retrieved at  : {snap['retrieved_at']}")
                print(f"Parser        : {snap['parser_version']}")
                print(f"URL           : {snap['url']}")
                print(f"Content SHA   : {snap['content_sha256']}")

        convictions = list(
            connection.execute(
                """
                SELECT count_number, raw_offense_text, raw_statute_code, degree,
                       disposition_raw, disposition_date, offense_id
                FROM convictions
                WHERE case_id = ?
                ORDER BY count_number NULLS LAST, id
                """,
                (case["id"],),
            )
        )

        print()
        if case["case_category"] == "civil":
            print("Charges / counts")
            print(_hr("-"))
            print("Civil case - no conviction/count rows (by design).")
        else:
            print("Charges / counts")
            print(_hr("-"))
            _print_table(
                [
                    "Count",
                    "Offense",
                    "Statute",
                    "Degree",
                    "Disposition",
                    "Disp. date",
                    "Offense id",
                ],
                [
                    [
                        row["count_number"],
                        row["raw_offense_text"],
                        row["raw_statute_code"],
                        row["degree"],
                        row["disposition_raw"],
                        row["disposition_date"],
                        row["offense_id"],
                    ]
                    for row in convictions
                ],
            )


def prompt_case_number(prompt: str = "Enter case number: ") -> str | None:
    raw = input(prompt).strip()
    if not raw:
        print("No case number entered.")
        return None
    return raw


def search_and_store_flow(connection: sqlite3.Connection, client_id: int) -> None:
    case_number = prompt_case_number()
    if case_number is None:
        return

    existing = find_cases_by_number(connection, case_number)
    if existing:
        print(
            f"\nNote: {case_number!r} is already in the database "
            f"({len(existing)} row(s))."
        )
        print(
            "Re-searching the Clerk site will update the case row and replace "
            "charge rows; a new snapshot will be appended (append-only evidence)."
        )
        answer = input("Continue with Clerk search? [Y/n]: ").strip().lower()
        if answer in {"n", "no"}:
            print("Cancelled. Use 'View a case' to inspect the stored record.")
            return

    print(f"\nSearching Clerk for {case_number!r} ...")
    try:
        result, ingest = search_and_store(
            connection,
            client_id=client_id,
            case_number=case_number,
            timeout=45,
        )
    except Exception as exc:  # noqa: BLE001 - CLI should show failures cleanly
        print(f"Search/store failed: {type(exc).__name__}: {exc}")
        return

    print_search_summary(result, ingest)


def list_stored_cases(connection: sqlite3.Connection) -> None:
    rows = list(
        connection.execute(
            """
            SELECT case_number, court, case_category, status, id
            FROM cases
            ORDER BY case_number, id
            """
        )
    )
    print()
    print(_hr())
    print("CASES IN DATABASE")
    print(_hr())
    _print_table(
        ["Case number", "Court", "Category", "Status", "Case id"],
        [
            [
                row["case_number"],
                row["court"],
                row["case_category"],
                row["status"],
                row["id"],
            ]
            for row in rows
        ],
    )


def main_menu() -> str:
    print()
    print(_hr())
    print("OJPC testing CLI (temporary)")
    print(_hr())
    print("1) Search Clerk and store a case")
    print("2) View / print a case from the database")
    print("3) List cases in the database")
    print("4) Exit")
    return input("Choose an option [1-4]: ").strip()


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    db_path = Path(args[0]) if args else DEFAULT_DB_PATH

    print(f"Database: {db_path}")
    connection = initialize_database(db_path)
    try:
        # Re-open via connect path is unnecessary; initialize already migrated.
        client_id = ensure_demo_client(connection)
        print(f"Using client_id={client_id} ({DEMO_CLIENT_NAME})")

        while True:
            choice = main_menu()
            if choice == "1":
                search_and_store_flow(connection, client_id)
            elif choice == "2":
                case_number = prompt_case_number("Case number to view: ")
                if case_number is not None:
                    print_case_from_db(connection, case_number)
            elif choice == "3":
                list_stored_cases(connection)
            elif choice in {"4", "q", "quit", "exit"}:
                print("Bye.")
                return 0
            else:
                print("Please choose 1, 2, 3, or 4.")
    finally:
        connection.close()


if __name__ == "__main__":
    raise SystemExit(main())
