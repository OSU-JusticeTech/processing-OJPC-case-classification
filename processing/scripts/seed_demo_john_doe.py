#!/usr/bin/env python3
"""Seed one clean synthetic client for the final demo: John Doe.

NOT CLIENT DATA. The name, case numbers and dates are invented.

`seed_demo_data.py` exists to exercise every UI state, so most of its rows are
deliberately barred, pending or incomplete. This script is the opposite: one
client, two cases, every fact already answered, and both charges coming out
LIKELY ELIGIBLE for sealing and for expungement. Nothing to fill in on stage.

    python3 processing/scripts/seed_demo_john_doe.py            # writes data/demo.sqlite
    python3 processing/scripts/seed_demo_john_doe.py --reset    # wipe John Doe's rows first
    python3 processing/scripts/seed_demo_john_doe.py --verify   # print the determinations

Run the API against it with both variables set:

    OJPC_DB_PATH=data/demo.sqlite OJPC_DEMO_CLIENT="John Doe" <start the API>

The second one matters. The assessment view evaluates the case's owning client
when a case number is given, but falls back to the session demo client when the
case number is blank. Without OJPC_DEMO_CLIENT it falls back to "UI Test
Client", and the whole-record view renders as an empty record instead of John
Doe's two cases. Searching either case number works either way.

Why these two charges, and why these dates:

  * Both are Chapter 2913 property offences. Neither is an offence of violence
    under R.C. 2901.01, sexually oriented under R.C. 2950.01, theft in office,
    domestic violence, a protection-order violation, or in one of the
    R.C. 2953.32(A)(1)(a) traffic chapters, so no exclusion fires.
  * The degree is supplied on each charge, so it is read from the docket rather
    than derived, and the "what degree?" gap never opens. Theft derives its
    degree from the value of the property, which is why that matters here.
  * The felony is an F5. R.C. 2953.32(A)(1)(h) reaches third-degree felonies
    only, so the conviction-count question does not arise.
  * Felony expungement is not a flat period. Under R.C. 2953.32(B)(1)(b)(iii)
    it is ten years after the date the applicant became eligible to apply for
    sealing of that felony, so for an F5 that is discharge + 12 + 120 months,
    eleven years in total. The 2011 discharge clears it with room to spare.
"""

from __future__ import annotations

import argparse
import os
import sqlite3
import sys
from pathlib import Path

# This file lives at processing/scripts/, so parents[1] is the processing/ root.
ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

from db.connection import PROJECT_ROOT, initialize_database
from eligibility import ensure_rules_ready, evaluate_client
from eligibility.seed import map_charges_to_offenses

DEMO_DB_PATH = PROJECT_ROOT / "data" / "demo.sqlite"

CLIENT_NAME = "John Doe"

COMMON_PLEAS = "Hamilton County Common Pleas"
MUNICIPAL = "Hamilton County Municipal Court"

# (court, case_number, category, statute, degree, discharge, offence text)
CASES = [
    (
        COMMON_PLEAS,
        "SYN-JD-CP-01",
        "criminal",
        "2913-31",
        "F5",
        "2011-04-18",
        "FORGERY 2913-31 ORCN",
    ),
    (
        MUNICIPAL,
        "SYN-JD-MU-01",
        "criminal",
        "2913-02",
        "M1",
        "2016-09-12",
        "THEFT 2913-02 ORCN",
    ),
]

# Every per-charge fact the engine can ask of this record. Both are answered so
# nothing is outstanding on stage. The three facts added after the law team's
# 2026-11-16 diagram review are deliberately absent: the traffic exception is
# only asked of an (A)(1)(a) chapter, the municipal domestic-violence
# similarity only where the docket shows an ordinance we cannot classify, and
# the same-act scope gate only on a non-conviction. None applies here.
CHARGE_FACTS = ("victim_under_13", "registry_subject")


def _client_id(connection: sqlite3.Connection) -> int:
    row = connection.execute(
        "SELECT id FROM clients WHERE full_name = ? ORDER BY id LIMIT 1",
        (CLIENT_NAME,),
    ).fetchone()
    if row:
        return int(row[0])
    client_id = int(
        connection.execute(
            "INSERT INTO clients (full_name, notes) VALUES (?, ?) RETURNING id",
            (CLIENT_NAME, "Synthetic demo client. Not client data."),
        ).fetchone()[0]
    )
    connection.commit()
    return client_id


def seed(connection: sqlite3.Connection, *, reset: bool = False) -> int:
    ensure_rules_ready(connection)
    client_id = _client_id(connection)

    if reset:
        connection.executescript(
            f"""
            DELETE FROM evaluation_results WHERE evaluation_id IN (
                SELECT id FROM evaluations WHERE client_id = {client_id}
            );
            DELETE FROM evaluations WHERE client_id = {client_id};
            DELETE FROM facts WHERE client_id = {client_id};
            DELETE FROM charge_offenses WHERE charge_id IN (
                SELECT ch.id FROM charges ch JOIN cases ca ON ca.id = ch.case_id
                WHERE ca.client_id = {client_id}
            );
            DELETE FROM charges WHERE case_id IN (
                SELECT id FROM cases WHERE client_id = {client_id}
            );
            DELETE FROM cases WHERE client_id = {client_id};
            """
        )
        connection.commit()

    for court, number, category, statute, degree, discharge, text in CASES:
        existing = connection.execute(
            "SELECT id FROM cases WHERE court = ? AND case_number = ?",
            (court, number),
        ).fetchone()
        if existing is not None:
            case_id = int(existing[0])
        else:
            case_id = int(
                connection.execute(
                    """
                    INSERT INTO cases
                        (client_id, court, case_number, judge, status, case_category)
                    VALUES (?, ?, ?, 'Hon. A. Synthetic', 'closed', ?)
                    RETURNING id
                    """,
                    (client_id, court, number, category),
                ).fetchone()[0]
            )

        charge_id = int(
            connection.execute(
                """
                INSERT INTO charges
                    (case_id, count_number, raw_offense_text, raw_statute_code,
                     degree, outcome, disposition_date, final_discharge_date,
                     money_owed, notes)
                VALUES (?, 1, ?, ?, ?, 'convicted', ?, ?, 0, ?)
                RETURNING id
                """,
                (
                    case_id,
                    text,
                    statute,
                    degree,
                    discharge,
                    discharge,
                    "Synthetic demo row. Not client data.",
                ),
            ).fetchone()[0]
        )

        for fact_name in CHARGE_FACTS:
            connection.execute(
                """
                INSERT INTO facts
                    (client_id, charge_id, fact_name, value, status,
                     source_note, recorded_by)
                VALUES (?, ?, ?, 'false', 'staff_confirmed',
                        'synthetic demo seed', 'seed_demo_john_doe')
                """,
                (client_id, charge_id, fact_name),
            )

    connection.execute(
        """
        INSERT INTO facts
            (client_id, charge_id, fact_name, value, status, source_note, recorded_by)
        VALUES (?, NULL, 'pending_charges_elsewhere', 'false', 'staff_confirmed',
                'synthetic demo seed', 'seed_demo_john_doe')
        """,
        (client_id,),
    )

    connection.commit()
    map_charges_to_offenses(connection)
    return client_id


def verify(connection: sqlite3.Connection, client_id: int) -> bool:
    """Print the determination for each charge. Returns True if all are clean.

    A demo record that quietly stopped being eligible is worse than no demo
    record, so this runs the real engine rather than trusting the seed.
    """
    payload = evaluate_client(
        connection, client_id=client_id, require_published=False
    )
    ok = True
    for entry in payload["charges"]:
        row = connection.execute(
            """
            SELECT ca.court, ca.case_number, ch.raw_statute_code, ch.degree
            FROM charges ch JOIN cases ca ON ca.id = ch.case_id
            WHERE ch.id = ?
            """,
            (entry["charge_id"],),
        ).fetchone()
        gaps = [g["field"] for g in entry.get("missing_facts", [])]
        seal = entry["default"]["seal"]["outcome"]
        expunge = entry["default"]["expunge"]["outcome"]
        clean = (
            seal == "likely_eligible"
            and expunge == "likely_eligible"
            and not gaps
        )
        ok = ok and clean
        print(f"  {'OK ' if clean else 'BAD'} {row[1]:<14} {row[0]}")
        print(f"       R.C. {row[2]}  {row[3]}")
        print(f"       seal={seal}  expunge={expunge}")
        if gaps:
            print(f"       OUTSTANDING: {gaps}")
    return ok


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", default=os.environ.get("OJPC_DB_PATH", str(DEMO_DB_PATH)))
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Delete John Doe's existing cases, charges and facts first",
    )
    parser.add_argument(
        "--verify",
        action="store_true",
        help="Run the engine over the seeded record and print each determination",
    )
    args = parser.parse_args()

    connection = initialize_database(args.db)
    try:
        client_id = seed(connection, reset=args.reset)
        print(f"Client: {CLIENT_NAME} (id {client_id})")
        for court, number, _, statute, degree, discharge, _ in CASES:
            print(f"  {number:<14} {court}")
            print(f"       R.C. {statute}  {degree}  discharged {discharge}")
        if args.verify:
            print("\nDeterminations:")
            if not verify(connection, client_id):
                print("\nAt least one charge is not cleanly eligible.")
                return 1
            print("\nBoth charges are likely eligible for both remedies, "
                  "with no outstanding questions.")
    finally:
        connection.close()
    print(f"\nDatabase: {args.db}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
