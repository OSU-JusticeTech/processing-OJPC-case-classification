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

    connection.commit()
    return stats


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
        row = connection.execute(
            "SELECT id FROM offenses WHERE section = ? AND subsection = ?",
            (section, subsection),
        ).fetchone()
        if row is None:
            offense_id = int(
                connection.execute(
                    """
                    INSERT INTO offenses (section, subsection, name)
                    VALUES (?, ?, ?) RETURNING id
                    """,
                    (section, subsection, offense["name"]),
                ).fetchone()[0]
            )
        else:
            offense_id = int(row[0])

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
