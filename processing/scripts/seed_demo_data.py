#!/usr/bin/env python3
"""Load synthetic cases so the Processing UI has something to show.

NOT CLIENT DATA. Every name, case number and date here is invented. This
exists so the eligibility panel can be reviewed without calling the live
Hamilton County Clerk site.

The charges are chosen to exercise every path the UI renders: eligible,
excluded by degree, excluded by traffic chapter, sealing-only, waiting period
pending, unknown degree, an unmapped statute, a non-conviction, and a
discretionary clump that produces the two-scenario view.

    python3 processing/scripts/seed_demo_data.py            # writes data/demo.sqlite
    python3 processing/scripts/seed_demo_data.py --reset    # wipe demo rows first

Point the API at the same file: OJPC_DB_PATH=data/demo.sqlite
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
from eligibility import ensure_rules_ready
from eligibility.seed import map_charges_to_offenses
from workflow import DEMO_CLIENT_NAME, ensure_demo_client

# Its own file on purpose. data/ojpc.sqlite may hold whatever someone was last
# testing against, including a pre-CHS schema, and demo rows should not land in
# the same place as that.
DEMO_DB_PATH = PROJECT_ROOT / "data" / "demo.sqlite"

# (case_number, statute, degree, outcome, discharge, money_owed, what it shows)
CHARGES = [
    ("SYN-1001", "2913-02", "M1", "convicted", "2015-01-15", 0,
     "clean misdemeanour: likely eligible for both remedies"),
    ("SYN-1002", "4511-19", "M1", "convicted", "2016-03-01", 0,
     "OVI: excluded by traffic chapter, R.C. 2953.32(A)(1)(a)"),
    ("SYN-1003", "2903-02", "F1", "convicted", "2008-07-20", 0,
     "murder F1: excluded by degree, R.C. 2953.32(A)(1)(b)"),
    ("SYN-1004", "2919-25", "M4", "convicted", "2018-06-30", 0,
     "domestic violence M4: sealing only, R.C. 2953.32(A)(2)(a)"),
    ("SYN-1005", "2919-27", "M1", "convicted", "2017-02-11", 0,
     "protection order violation: sealing only, R.C. 2953.32(A)(2)(b)"),
    ("SYN-1006", "2913-31", "F5", "convicted", "2026-06-01", 0,
     "recent F5: waiting period pending, with earliest dates"),
    ("SYN-1007", "2925-11", "M1", "convicted", "2019-09-05", 1,
     "outstanding sentence-related fine: blocked until paid"),
    ("SYN-1008", "2913-51", "M2", "convicted", "2014-04-04", 0,
     "clean M2: second likely-eligible row"),
    ("SYN-1009", "2988-77", "M2", "convicted", "2013-08-08", 0,
     "statute absent from the ruleset: needs review"),
    ("SYN-1010", "2913-02", "M1", "dismissed", None, None,
     "dismissed: R.C. 2953.33, likely eligible with no waiting period"),
    # These two share a proceeding, so the F3 count is ambiguous and the panel
    # shows both the clumped and not-clumped outcomes.
    ("SYN-1011", "2913-02", "F3", "convicted", "2012-05-01", 0,
     "F3 in a discretionary clump: two-scenario view"),
    ("SYN-1012", "2913-31", "F5", "convicted", "2012-05-20", 0,
     "second felony in the same clump group"),
]

# An unknown degree anywhere on the record blocks the R.C. 2953.32(A)(1)(i)
# felony count for every charge, which in turn suppresses the two-scenario
# clump view. That is correct behaviour, but it hides a UI state, so this row
# is opt-in via --include-unknown-degree.
UNKNOWN_DEGREE_CHARGE = (
    "SYN-1013", "2913-43", "unknown", "convicted", "2014-04-04", 0,
    "unknown degree: needs review, and blocks felony counting record-wide",
)

# Facts a paralegal would normally answer in the UI. Left deliberately
# incomplete on SYN-1001 so the gap-resolution flow has something to do.
RESOLVE_ALL_EXCEPT = {"SYN-1001"}


def seed(
    connection: sqlite3.Connection,
    *,
    reset: bool = False,
    include_unknown_degree: bool = False,
) -> None:
    # The core schema is already applied by initialize_database in main();
    # this layers the rules tables and seeds the bundled ruleset.
    ensure_rules_ready(connection)
    client_id = ensure_demo_client(connection)

    if reset:
        connection.executescript(
            f"""
            DELETE FROM evaluation_results;
            DELETE FROM evaluations;
            DELETE FROM clump_members;
            DELETE FROM clump_groups;
            DELETE FROM facts;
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

    clump_charges: list[int] = []
    created = 0
    charges = list(CHARGES)
    if include_unknown_degree:
        charges.append(UNKNOWN_DEGREE_CHARGE)

    for case_number, statute, degree, outcome, discharge, owed, note in charges:
        existing = connection.execute(
            "SELECT id FROM cases WHERE court = ? AND case_number = ?",
            ("Hamilton County Common Pleas", case_number),
        ).fetchone()
        if existing is not None:
            case_id = int(existing[0])
        else:
            case_id = int(
                connection.execute(
                    """
                    INSERT INTO cases
                        (client_id, court, case_number, judge, status, case_category)
                    VALUES (?, ?, ?, 'Hon. A. Synthetic', 'closed', 'criminal')
                    RETURNING id
                    """,
                    (client_id, "Hamilton County Common Pleas", case_number),
                ).fetchone()[0]
            )
            created += 1

        charge_id = int(
            connection.execute(
                """
                INSERT INTO charges
                    (case_id, count_number, raw_offense_text, raw_statute_code,
                     degree, outcome, disposition_date, final_discharge_date,
                     money_owed, notes)
                VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
                RETURNING id
                """,
                (
                    case_id,
                    f"SYNTHETIC — {note}",
                    statute,
                    degree,
                    outcome,
                    discharge,
                    discharge,
                    owed,
                    "Synthetic demo row. Not client data.",
                ),
            ).fetchone()[0]
        )

        if case_number in {"SYN-1011", "SYN-1012"}:
            clump_charges.append(charge_id)

        if case_number not in RESOLVE_ALL_EXCEPT:
            names = ["victim_under_13", "registry_subject"]
            if outcome != "convicted":
                names.append("same_act_other_disposition")
            for fact_name in names:
                connection.execute(
                    """
                    INSERT INTO facts
                        (client_id, charge_id, fact_name, value, status,
                         source_note, recorded_by)
                    VALUES (?, ?, ?, 'false', 'staff_confirmed',
                            'synthetic demo seed', 'seed_demo_data')
                    """,
                    (client_id, charge_id, fact_name),
                )

    # Client-level: no pending charges anywhere.
    connection.execute(
        """
        INSERT INTO facts
            (client_id, charge_id, fact_name, value, status, source_note, recorded_by)
        VALUES (?, NULL, 'pending_charges_elsewhere', 'false', 'staff_confirmed',
                'synthetic demo seed', 'seed_demo_data')
        """,
        (client_id,),
    )

    if len(clump_charges) == 2:
        group_id = int(
            connection.execute(
                """
                INSERT INTO clump_groups (client_id, basis, note, created_by)
                VALUES (?, 'same_proceeding_3_months',
                        'Synthetic: same proceeding, within three months.',
                        'seed_demo_data')
                RETURNING id
                """,
                (client_id,),
            ).fetchone()[0]
        )
        for charge_id in clump_charges:
            connection.execute(
                "INSERT INTO clump_members (clump_group_id, charge_id) VALUES (?, ?)",
                (group_id, charge_id),
            )

    connection.commit()
    stats = map_charges_to_offenses(connection)

    print(f"Client: {DEMO_CLIENT_NAME} (id {client_id})")
    print(f"Cases created: {created}  (charges added: {len(charges)})")
    print(f"Statute mapping: {stats}")
    print("\nCase numbers to try in the UI:")
    for case_number, _, _, _, _, _, note in charges:
        print(f"  {case_number}  — {note}")
    print(
        "\nLeave the case number blank and open the assessment to see the whole "
        "record at once.\nSYN-1001 has unanswered facts on purpose so you can "
        "try the Yes/No gap flow."
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--db",
        default=os.environ.get("OJPC_DB_PATH", str(DEMO_DB_PATH)),
        help="SQLite path (default: data/demo.sqlite)",
    )
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Delete the demo client's existing cases, charges and facts first",
    )
    parser.add_argument(
        "--include-unknown-degree",
        action="store_true",
        help="Add a charge with an unknown degree. Shows the needs-review "
             "state, but blocks felony counting record-wide and so hides the "
             "two-scenario clump view.",
    )
    args = parser.parse_args()

    # initialize_database applies the core schema when the file is new, and
    # raises LegacySchemaError on a pre-CHS file instead of failing partway
    # through the schema script.
    connection = initialize_database(args.db)
    try:
        seed(
            connection,
            reset=args.reset,
            include_unknown_degree=args.include_unknown_degree,
        )
    finally:
        connection.close()
    print(f"\nDatabase: {args.db}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
