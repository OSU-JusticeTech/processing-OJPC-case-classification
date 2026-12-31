"""Load a versioned ruleset from JSON into the rules tables.

The JSON under seed/ is the artifact staff edit when Ohio law changes. Its git
diff is the audit trail: when a statute changes, the diff shows exactly which
offence classifications and waiting periods moved, and the golden suite then
shows which cases that affected.

Seeded rulesets land with status='in_review'. Promoting one to 'published' is
a deliberate act that should follow attorney sign-off, so it is not done here.
"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any, Optional

SEED_DIR = Path(__file__).resolve().parent / "seed"
DEFAULT_SEED = SEED_DIR / "ruleset_2025_10.json"


def load_seed_file(path: Path | str = DEFAULT_SEED) -> dict[str, Any]:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def seed_ruleset(
    connection: sqlite3.Connection,
    seed: dict[str, Any] | Path | str = DEFAULT_SEED,
    *,
    replace: bool = False,
) -> int:
    """Insert one ruleset with its offences, flags and waiting periods.

    Returns the rulesets.id. Idempotent: an existing ruleset of the same
    version is returned untouched unless `replace` is set.
    """
    if not isinstance(seed, dict):
        seed = load_seed_file(seed)

    version = seed["version"]
    existing = connection.execute(
        "SELECT id, status FROM rulesets WHERE version = ?", (version,)
    ).fetchone()
    if existing is not None:
        ruleset_id = int(existing["id"])
        published = existing["status"] == "published"
        # A published ruleset is authoritative and immutable: an answer already
        # given to an attorney must stay reproducible. Correcting published
        # rules means adding a new version with its own effective date, not
        # editing this one. An unpublished ruleset is refreshed from the file,
        # so correcting the seed actually reaches databases that already have
        # it -- otherwise a statutory edit would silently never take effect.
        if published and not replace:
            return ruleset_id
        # Refresh in place rather than delete and re-insert: `evaluations` holds
        # a foreign key to this row, and dropping it would take the audit trail
        # with it. The id is therefore stable across a refresh.
        connection.execute(
            "DELETE FROM offense_flags WHERE ruleset_id = ?", (ruleset_id,)
        )
        connection.execute(
            "DELETE FROM waiting_periods WHERE ruleset_id = ?", (ruleset_id,)
        )
        connection.execute(
            """
            UPDATE rulesets
            SET effective_from = ?, effective_to = ?, source_citation = ?,
                status = ?, notes = ?
            WHERE id = ?
            """,
            (
                seed["effective_from"],
                seed.get("effective_to"),
                seed["source_citation"],
                seed.get("status", "in_review"),
                seed.get("notes"),
                ruleset_id,
            ),
        )
        _load_offenses_and_periods(connection, seed, ruleset_id)
        connection.commit()
        return ruleset_id

    ruleset_id = int(
        connection.execute(
            """
            INSERT INTO rulesets
                (version, effective_from, effective_to, source_citation,
                 status, approved_by, approved_at, notes)
            VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)
            RETURNING id
            """,
            (
                version,
                seed["effective_from"],
                seed.get("effective_to"),
                seed["source_citation"],
                seed.get("status", "in_review"),
                seed.get("notes"),
            ),
        ).fetchone()[0]
    )

    _load_offenses_and_periods(connection, seed, ruleset_id)

    connection.commit()
    return ruleset_id


def map_charges_to_offenses(connection: sqlite3.Connection) -> dict[str, int]:
    """Link charges to offences by parsing charges.raw_statute_code.

    Only charges that are not already mapped are touched, so a reviewer's
    manual correction in charge_offenses is never overwritten. A charge whose
    statute is absent from the ruleset is left unmapped on purpose: the engine
    reports that as needs_review rather than guessing a classification.
    """
    from .loader import split_statute_code

    # Take the write lock before looking for unmapped charges. Two requests that
    # both found the same one would otherwise both try to insert its mapping.
    if not connection.in_transaction:
        connection.execute("BEGIN IMMEDIATE")

    stats = {"mapped": 0, "already_mapped": 0, "unmatched": 0, "unparseable": 0}
    rows = connection.execute(
        """
        SELECT ch.id, ch.raw_statute_code
        FROM charges ch
        LEFT JOIN charge_offenses co ON co.charge_id = ch.id
        WHERE co.charge_id IS NULL
        """
    ).fetchall()

    for row in rows:
        chapter, section, subsection = split_statute_code(row["raw_statute_code"])
        if chapter is None or section is None:
            stats["unparseable"] += 1
            continue
        full_section = f"{chapter}.{section}"
        # Prefer an exact subsection match, then the whole-section row.
        match = connection.execute(
            """
            SELECT id FROM offenses
            WHERE section = ? AND subsection IN (?, '')
            ORDER BY CASE WHEN subsection = ? THEN 0 ELSE 1 END
            LIMIT 1
            """,
            (full_section, subsection, subsection),
        ).fetchone()
        if match is None:
            stats["unmatched"] += 1
            continue
        connection.execute(
            "INSERT INTO charge_offenses (charge_id, offense_id) VALUES (?, ?)",
            (int(row["id"]), int(match[0])),
        )
        stats["mapped"] += 1

    stats["upgraded"] = _upgrade_to_subsection_rows(connection)
    connection.commit()
    return stats


def _upgrade_to_subsection_rows(connection: sqlite3.Connection) -> int:
    """Re-point a charge from a whole-section row to its exact subsection row.

    A charge mapped before the ruleset gained subsection rows sits on the
    whole-section fallback, and nothing would ever move it: mapping only
    considers unmapped charges. That matters because the section row is often
    the one that cannot fix a degree while the subsection row can. Robbery is
    the case in point: R.C. 2911.02(B) makes (A)(1) and (A)(2) second-degree
    felonies and (A)(3) a third, so the section is 'varies' and each
    subsection is exact.

    Only ever moves from less specific to more specific, and only when the
    statute code names the subsection, so it cannot undo a reviewer who picked
    a different statute. It can still override a reviewer who deliberately
    chose the whole-section row for a charge whose code names a subsection;
    charge_offenses has no column recording whether a mapping was automatic or
    manual, which is what would settle that. Worth adding.
    """
    from .loader import split_statute_code

    rows = connection.execute(
        """
        SELECT ch.id, ch.raw_statute_code, o.section, o.subsection
        FROM charge_offenses co
        JOIN charges ch ON ch.id = co.charge_id
        JOIN offenses o ON o.id = co.offense_id
        WHERE o.subsection = ''
        """
    ).fetchall()

    upgraded = 0
    for row in rows:
        _, _, subsection = split_statute_code(row["raw_statute_code"])
        if not subsection:
            continue
        better = connection.execute(
            "SELECT id FROM offenses WHERE section = ? AND subsection = ?",
            (row["section"], subsection),
        ).fetchone()
        if better is None:
            continue
        connection.execute(
            "UPDATE charge_offenses SET offense_id = ? WHERE charge_id = ?",
            (int(better[0]), int(row["id"])),
        )
        upgraded += 1
    return upgraded


def _load_offenses_and_periods(
    connection: sqlite3.Connection, seed: dict[str, Any], ruleset_id: int
) -> None:
    """Insert the seed's offences, flags and waiting periods for one ruleset.

    Offence rows are shared across rulesets (they are statute identities, not
    classifications), so they are reused when already present. Flags and
    waiting periods are per-ruleset and are the part that changes when the law
    does.
    """
    for offense in seed.get("offenses", []):
        section = offense["section"]
        subsection = offense.get("subsection", "")
        # Absent means not yet classified, which is not the same as a statute
        # positively determined to fix no degree. Only the latter is written.
        degree = offense.get("degree")
        degree_citation = offense.get("degree_citation")
        degree_note = offense.get("degree_note")
        row = connection.execute(
            "SELECT id FROM offenses WHERE section = ? AND subsection = ?",
            (section, subsection),
        ).fetchone()
        if row is None:
            offense_id = int(
                connection.execute(
                    """
                    INSERT INTO offenses
                        (section, subsection, name, degree, degree_citation, degree_note)
                    VALUES (?, ?, ?, ?, ?, ?) RETURNING id
                    """,
                    (
                        section,
                        subsection,
                        offense["name"],
                        degree,
                        degree_citation,
                        degree_note,
                    ),
                ).fetchone()[0]
            )
        else:
            offense_id = int(row[0])
            # Offence rows are shared across rulesets, so a reseed has to be
            # able to carry a newly researched classification onto a row that
            # already exists. An absent degree never clears a stored one: that
            # would silently undo the research when an older seed is replayed.
            if degree is not None:
                connection.execute(
                    """
                    UPDATE offenses
                    SET degree = ?, degree_citation = ?, degree_note = ?
                    WHERE id = ?
                    """,
                    (degree, degree_citation, degree_note, offense_id),
                )
            # A name correction has to reach a row that already exists, since
            # offence rows are shared across rulesets and are never re-inserted.
            connection.execute(
                "UPDATE offenses SET name = ? WHERE id = ?",
                (offense["name"], offense_id),
            )

        for flag, meta in offense.get("flags", {}).items():
            connection.execute(
                """
                INSERT OR REPLACE INTO offense_flags
                    (ruleset_id, offense_id, flag, needs_fact_check, note)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    ruleset_id,
                    offense_id,
                    flag,
                    int(meta.get("needs_fact_check", 0)),
                    meta.get("note"),
                ),
            )

    for period in seed.get("waiting_periods", []):
        connection.execute(
            """
            INSERT OR REPLACE INTO waiting_periods
                (ruleset_id, remedy, level, months, measured_from, citation)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                ruleset_id,
                period["remedy"],
                period["level"],
                int(period["months"]),
                period.get("measured_from", "discharge"),
                period.get("citation"),
            ),
        )
