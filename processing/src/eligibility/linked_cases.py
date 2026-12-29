"""One prosecution filed under two case numbers.

A felony that starts in Municipal Court keeps its municipal case after it
moves to Common Pleas, and each docket names the other. Both cases belong on
the record, but both can show the same conviction, and counting it twice in
R.C. 2953.32(A)(1)(h) makes a person look worse than they are.
"""

from __future__ import annotations

import re
import sqlite3
from collections import defaultdict

from bs4 import BeautifulSoup

from scraper.hamilton_clerk import parse_case_summary


def _key(case_number: str) -> str:
    """For comparing only: the Clerk prints both C/17/CRA/1 and /17/CRA/1."""
    compact = re.sub(r"[^A-Z0-9]", "", case_number.upper())
    return re.sub(r"^C(?=\d{2}(?:CR|TR))", "", compact)


def linked_cases(
    connection: sqlite3.Connection, client_id: int
) -> list[tuple[sqlite3.Row, sqlite3.Row]]:
    """Pairs of this person's cases where one docket names the other."""
    cases = connection.execute(
        "SELECT ca.id, ca.case_number, s.raw_content FROM cases ca "
        "LEFT JOIN snapshots s ON s.id = ca.snapshot_id "
        "WHERE ca.client_id = ? ORDER BY ca.id",
        (client_id,),
    ).fetchall()
    if len(cases) < 2:
        return []

    by_key = {_key(case["case_number"]): case for case in cases}
    pairs: dict[frozenset[int], tuple[sqlite3.Row, sqlite3.Row]] = {}
    for case in cases:
        if not case["raw_content"]:
            continue
        soup = BeautifulSoup(case["raw_content"], "html.parser")
        for label, value in parse_case_summary(soup):
            # "Municipal Case Number" and its Common Pleas counterpart.
            if not label.strip().lower().endswith(" case number"):
                continue
            other = by_key.get(_key(value))
            if other is not None and other["id"] != case["id"]:
                earlier, later = sorted((case, other), key=lambda c: c["id"])
                pairs[frozenset((earlier["id"], later["id"]))] = (earlier, later)
    return list(pairs.values())


def repeated_convictions(
    connection: sqlite3.Connection, client_id: int
) -> dict[int, int]:
    """Charge id to the charge it repeats, across linked cases.

    Only where statute and disposition date both match, one for one: two
    counts of the same offense in one case stay two.
    """
    repeats: dict[int, int] = {}
    for first, second in linked_cases(connection, client_id):
        sides = []
        for case in (first, second):
            charges: dict[tuple[str, str], list[int]] = defaultdict(list)
            for row in connection.execute(
                "SELECT id, raw_statute_code, disposition_date FROM charges "
                "WHERE case_id = ? AND outcome = 'convicted' "
                "ORDER BY count_number, id",
                (case["id"],),
            ):
                code = re.sub(r"[^A-Z0-9]", "", (row["raw_statute_code"] or "").upper())
                if code and row["disposition_date"] and row["id"] not in repeats:
                    charges[code, row["disposition_date"]].append(int(row["id"]))
            sides.append(charges)
        for key, originals in sides[0].items():
            for original, repeat in zip(originals, sides[1].get(key, [])):
                repeats[repeat] = original
    return repeats


def counted_once(
    connection: sqlite3.Connection, client_id: int
) -> list[dict[str, str]]:
    """What to tell the reviewer: which cases overlap, and that it was used."""
    repeats = repeated_convictions(connection, client_id)
    if not repeats:
        return []
    owner = {
        int(r["id"]): r["case_number"]
        for r in connection.execute(
            "SELECT ch.id, ca.case_number FROM charges ch "
            "JOIN cases ca ON ca.id = ch.case_id WHERE ca.client_id = ?",
            (client_id,),
        )
    }
    pairs = {(owner[a], owner[b]) for b, a in repeats.items()}
    return [{"case_number": a, "same_as": b} for a, b in sorted(pairs)]
