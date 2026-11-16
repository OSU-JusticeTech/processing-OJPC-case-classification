"""Read and edit a ruleset from the UI, without breaking the audit trail.

Ohio's sealing law has changed roughly four times in recent years, so the
rules have to be updatable by the people who read the statute rather than by
whoever can edit Python. That is what this module is for.

Three constraints shape it, and all three come from the existing design rather
than from a preference:

A *published* ruleset is immutable. An answer already given to an attorney has
to stay reproducible, and `evaluations.ruleset_id` is what makes it so.
Correcting published rules means a new version with its own effective date.

The *seeded* ruleset is refreshed from `seed/ruleset_2025_10.json` on every
startup whenever it is not published (see seed.seed_ruleset). Writing an edit
into those rows would therefore survive until the next restart and then vanish
with no trace. That is worse than refusing the edit, so edits to it are
refused.

That leaves `status='draft'`, which is the only status this module will write
to. A draft is also the one status `select_ruleset` will never choose, so a
half-finished draft cannot reach an attorney even by accident.

The output of editing a draft is `export_seed`, a JSON document in exactly the
shape `seed_ruleset` consumes. Committing that file is what promotes the work:
its git diff is the audit trail, the golden suite then reports which cases the
change moved, and the law students and OJPC review it there. The UI proposes a
change; git and the golden suite and an attorney dispose of it.
"""

from __future__ import annotations

import sqlite3
from datetime import date
from typing import Any, Optional

# Mirrors the offenses.degree CHECK in rules_schema.sql. `None` is also valid
# and means the statute has not been read yet, which is not the same as
# 'unclassified' (read, and fixes no degree).
DEGREES = (
    "F1", "F2", "F3", "F4", "F5",
    "M1", "M2", "M3", "M4", "MM",
    "unclassified", "varies",
)

# Mirrors the offense_flags.flag CHECK.
FLAGS = (
    "offense_of_violence",
    "sexually_oriented",
    "traffic",
    "theft_in_office",
    "domestic_violence",
    "protection_order_violation",
    "rc_2921_43",
)

# Mirrors the waiting_periods CHECKs.
REMEDIES = ("seal", "expunge")
LEVELS = ("MM", "M", "F4_F5", "F3", "registry", "rc_2921_43")
MEASURED_FROM = ("discharge", "registry_end")

# The only status this module writes to. See the module docstring.
EDITABLE_STATUS = "draft"


class RulesetAdminError(ValueError):
    """The request is malformed: unknown statute, bad degree, bad level."""


class RulesetNotEditable(RulesetAdminError):
    """The ruleset exists but may not be edited in place.

    Separate from RulesetAdminError so the API can answer 409 rather than 400:
    nothing about the request is wrong, the target is simply not writable.
    """


def _ruleset_row(connection: sqlite3.Connection, version: str) -> sqlite3.Row:
    row = connection.execute(
        """
        SELECT id, version, status, effective_from, effective_to,
               source_citation, approved_by, approved_at, notes
        FROM rulesets WHERE version = ?
        """,
        (version,),
    ).fetchone()
    if row is None:
        raise RulesetAdminError(f"No ruleset with version {version!r}.")
    return row


def _editable(connection: sqlite3.Connection, version: str) -> int:
    """The ruleset's id, or an explanation of why it cannot be written to.

    The two refusals say different things on purpose, because the remedy
    differs: a published ruleset needs a new version, and the seeded one needs
    its JSON file edited.
    """
    row = _ruleset_row(connection, version)
    status = row["status"]
    if status == EDITABLE_STATUS:
        return int(row["id"])
    if status == "published":
        raise RulesetNotEditable(
            f"Ruleset {version} is published, so it is fixed. Every answer "
            "already given to an attorney has to stay reproducible against "
            "the rules that produced it. Start a draft from it instead; the "
            "change then carries its own effective date."
        )
    raise RulesetNotEditable(
        f"Ruleset {version} has status {status!r} and is reloaded from its "
        "seed file on every restart, so an edit made here would be silently "
        "discarded. Start a draft from it, edit that, and export the result."
    )


def _offense_id(
    connection: sqlite3.Connection, section: str, subsection: str
) -> int:
    row = connection.execute(
        "SELECT id FROM offenses WHERE section = ? AND subsection = ?",
        (section, subsection),
    ).fetchone()
    if row is None:
        label = f"{section}({subsection})" if subsection else section
        raise RulesetAdminError(f"No offence row for R.C. {label}.")
    return int(row[0])


def list_rulesets(connection: sqlite3.Connection) -> list[dict[str, Any]]:
    """Every ruleset with enough detail to pick one, newest effective first."""
    rows = connection.execute(
        """
        SELECT r.id, r.version, r.status, r.effective_from, r.effective_to,
               r.source_citation, r.approved_by, r.approved_at, r.notes,
               (SELECT COUNT(DISTINCT offense_id) FROM offense_flags f
                 WHERE f.ruleset_id = r.id) AS flagged_offenses,
               (SELECT COUNT(*) FROM waiting_periods w
                 WHERE w.ruleset_id = r.id) AS waiting_periods,
               (SELECT COUNT(*) FROM evaluations e
                 WHERE e.ruleset_id = r.id) AS evaluations
        FROM rulesets r
        ORDER BY date(r.effective_from) DESC, r.id DESC
        """
    ).fetchall()
    return [
        {
            **dict(row),
            "editable": row["status"] == EDITABLE_STATUS,
        }
        for row in rows
    ]


def ruleset_detail(
    connection: sqlite3.Connection, version: str
) -> dict[str, Any]:
    """One ruleset's full contents: every offence, its flags, and the periods.

    Every offence row is returned, not only the flagged ones, because "this
    statute is caught by no exclusion" is itself a classification a reviewer
    has to be able to see and change. The degree reported is the one this
    ruleset assigns, which is the override when it has one.
    """
    row = _ruleset_row(connection, version)
    ruleset_id = int(row["id"])

    overrides = {
        int(o["offense_id"]): o
        for o in connection.execute(
            """
            SELECT offense_id, degree, degree_citation, degree_note
            FROM ruleset_offense_degrees WHERE ruleset_id = ?
            """,
            (ruleset_id,),
        ).fetchall()
    }

    flags: dict[int, dict[str, dict[str, Any]]] = {}
    for flag_row in connection.execute(
        """
        SELECT offense_id, flag, needs_fact_check, note
        FROM offense_flags WHERE ruleset_id = ?
        """,
        (ruleset_id,),
    ).fetchall():
        flags.setdefault(int(flag_row["offense_id"]), {})[flag_row["flag"]] = {
            "needs_fact_check": int(flag_row["needs_fact_check"]),
            "note": flag_row["note"],
        }

    offenses = []
    for offense in connection.execute(
        """
        SELECT id, section, subsection, name, degree, degree_citation,
               degree_note
        FROM offenses
        ORDER BY section, subsection
        """
    ).fetchall():
        offense_id = int(offense["id"])
        override = overrides.get(offense_id)
        offenses.append(
            {
                "id": offense_id,
                "section": offense["section"],
                "subsection": offense["subsection"],
                "name": offense["name"],
                "degree": (override or offense)["degree"],
                "degree_citation": (override or offense)["degree_citation"],
                "degree_note": (override or offense)["degree_note"],
                # Whether this ruleset departs from the shared statute row, so
                # the UI can show an unsaved-looking change as a real one.
                "degree_overridden": override is not None,
                "flags": flags.get(offense_id, {}),
            }
        )

    periods = [
        dict(period)
        for period in connection.execute(
            """
            SELECT remedy, level, months, measured_from, citation
            FROM waiting_periods WHERE ruleset_id = ?
            ORDER BY remedy DESC, level
            """,
            (ruleset_id,),
        ).fetchall()
    ]

    return {
        "ruleset": {
            **dict(row),
            "editable": row["status"] == EDITABLE_STATUS,
        },
        "offenses": offenses,
        "waiting_periods": periods,
    }


def create_draft(
    connection: sqlite3.Connection,
    *,
    source_version: str,
    new_version: str,
    effective_from: str,
    source_citation: Optional[str] = None,
    notes: Optional[str] = None,
) -> dict[str, Any]:
    """Copy a ruleset to a new draft that can be edited.

    The source is left completely alone, including its `effective_to`. Closing
    the old window is part of publishing the new rules, not of drafting them,
    and doing it here would retire the rules currently answering questions the
    moment someone opened a draft.
    """
    if not new_version.strip():
        raise RulesetAdminError("A draft needs a version string.")
    try:
        date.fromisoformat(effective_from)
    except ValueError:
        raise RulesetAdminError(
            f"effective_from must be YYYY-MM-DD, got {effective_from!r}."
        ) from None

    source = _ruleset_row(connection, source_version)
    clash = connection.execute(
        "SELECT status FROM rulesets WHERE version = ?", (new_version,)
    ).fetchone()
    if clash is not None:
        raise RulesetAdminError(
            f"Version {new_version!r} already exists with status "
            f"{clash['status']!r}. Pick a version string that is not in use."
        )

    draft_id = int(
        connection.execute(
            """
            INSERT INTO rulesets
                (version, effective_from, effective_to, source_citation,
                 status, approved_by, approved_at, notes)
            VALUES (?, ?, NULL, ?, 'draft', NULL, NULL, ?)
            RETURNING id
            """,
            (
                new_version,
                effective_from,
                source_citation or source["source_citation"],
                notes or f"Draft started from ruleset {source_version}.",
            ),
        ).fetchone()[0]
    )

    # Flags and waiting periods are per-ruleset, so the draft gets its own
    # copies and can diverge freely. Offence rows themselves are statute
    # identities shared by every ruleset and are deliberately not copied.
    connection.execute(
        """
        INSERT INTO offense_flags
            (ruleset_id, offense_id, flag, needs_fact_check, note)
        SELECT ?, offense_id, flag, needs_fact_check, note
        FROM offense_flags WHERE ruleset_id = ?
        """,
        (draft_id, int(source["id"])),
    )
    connection.execute(
        """
        INSERT INTO waiting_periods
            (ruleset_id, remedy, level, months, measured_from, citation)
        SELECT ?, remedy, level, months, measured_from, citation
        FROM waiting_periods WHERE ruleset_id = ?
        """,
        (draft_id, int(source["id"])),
    )
    # Degree overrides carry across too, so a draft of a draft keeps the
    # degrees its parent assigned rather than falling back to the statute row.
    connection.execute(
        """
        INSERT INTO ruleset_offense_degrees
            (ruleset_id, offense_id, degree, degree_citation, degree_note,
             edited_by)
        SELECT ?, offense_id, degree, degree_citation, degree_note, edited_by
        FROM ruleset_offense_degrees WHERE ruleset_id = ?
        """,
        (draft_id, int(source["id"])),
    )
    connection.commit()
    return ruleset_detail(connection, new_version)


def set_offense_degree(
    connection: sqlite3.Connection,
    *,
    version: str,
    section: str,
    subsection: str = "",
    degree: Optional[str],
    degree_citation: Optional[str] = None,
    degree_note: Optional[str] = None,
    edited_by: str = "ui",
) -> dict[str, Any]:
    """Set the degree this ruleset assigns one statute.

    Written to `ruleset_offense_degrees` rather than to `offenses.degree`,
    which is shared by every ruleset. Editing the shared row would change the
    degree the live ruleset uses the instant someone typed into a draft, which
    for a legal tool is the wrong direction to be wrong in. It is also simply
    true that a degree can change between rulesets: the legislature re-grades
    offences, which is why flags are already per-ruleset.
    """
    ruleset_id = _editable(connection, version)
    if degree is not None and degree not in DEGREES:
        raise RulesetAdminError(
            f"{degree!r} is not a degree. Use one of {', '.join(DEGREES)}, or "
            "clear it to mean the statute has not been read yet."
        )
    offense_id = _offense_id(connection, section, subsection)
    connection.execute(
        """
        INSERT INTO ruleset_offense_degrees
            (ruleset_id, offense_id, degree, degree_citation, degree_note,
             edited_by, edited_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT (ruleset_id, offense_id) DO UPDATE SET
            degree = excluded.degree,
            degree_citation = excluded.degree_citation,
            degree_note = excluded.degree_note,
            edited_by = excluded.edited_by,
            edited_at = excluded.edited_at
        """,
        (
            ruleset_id,
            offense_id,
            degree,
            degree_citation,
            degree_note,
            edited_by,
        ),
    )
    connection.commit()
    return ruleset_detail(connection, version)


def set_offense_flag(
    connection: sqlite3.Connection,
    *,
    version: str,
    section: str,
    subsection: str = "",
    flag: str,
    present: bool,
    needs_fact_check: bool = False,
    note: Optional[str] = None,
) -> dict[str, Any]:
    """Add, amend or remove one statute-identity flag on a draft.

    `present=False` removes the flag, which asserts the opposite of adding it:
    that the statute is NOT caught by that exclusion. Both directions change a
    client's answer, so neither is a safe default and the caller has to say
    which it means.
    """
    ruleset_id = _editable(connection, version)
    if flag not in FLAGS:
        raise RulesetAdminError(
            f"{flag!r} is not a flag. Use one of {', '.join(FLAGS)}."
        )
    offense_id = _offense_id(connection, section, subsection)
    if present:
        connection.execute(
            """
            INSERT OR REPLACE INTO offense_flags
                (ruleset_id, offense_id, flag, needs_fact_check, note)
            VALUES (?, ?, ?, ?, ?)
            """,
            (ruleset_id, offense_id, flag, int(needs_fact_check), note),
        )
    else:
        connection.execute(
            """
            DELETE FROM offense_flags
            WHERE ruleset_id = ? AND offense_id = ? AND flag = ?
            """,
            (ruleset_id, offense_id, flag),
        )
    connection.commit()
    return ruleset_detail(connection, version)


def set_waiting_period(
    connection: sqlite3.Connection,
    *,
    version: str,
    remedy: str,
    level: str,
    months: int,
    measured_from: str = "discharge",
    citation: Optional[str] = None,
) -> dict[str, Any]:
    """Set one waiting period on a draft.

    Months rather than years because R.C. 2953.32(B)(1)(a) sets six months for
    a minor misdemeanour, so years cannot express the shortest period.
    """
    ruleset_id = _editable(connection, version)
    if remedy not in REMEDIES:
        raise RulesetAdminError(
            f"{remedy!r} is not a remedy. Use one of {', '.join(REMEDIES)}."
        )
    if level not in LEVELS:
        raise RulesetAdminError(
            f"{level!r} is not a level. Use one of {', '.join(LEVELS)}."
        )
    if measured_from not in MEASURED_FROM:
        raise RulesetAdminError(
            f"{measured_from!r} is not a starting point. Use one of "
            f"{', '.join(MEASURED_FROM)}."
        )
    if months < 0:
        raise RulesetAdminError("A waiting period cannot be negative.")
    connection.execute(
        """
        INSERT OR REPLACE INTO waiting_periods
            (ruleset_id, remedy, level, months, measured_from, citation)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (ruleset_id, remedy, level, int(months), measured_from, citation),
    )
    connection.commit()
    return ruleset_detail(connection, version)


def update_ruleset_meta(
    connection: sqlite3.Connection,
    *,
    version: str,
    effective_from: Optional[str] = None,
    source_citation: Optional[str] = None,
    notes: Optional[str] = None,
) -> dict[str, Any]:
    """Edit a draft's own fields. Only the ones passed are touched."""
    _editable(connection, version)
    if effective_from is not None:
        try:
            date.fromisoformat(effective_from)
        except ValueError:
            raise RulesetAdminError(
                f"effective_from must be YYYY-MM-DD, got {effective_from!r}."
            ) from None
        connection.execute(
            "UPDATE rulesets SET effective_from = ? WHERE version = ?",
            (effective_from, version),
        )
    if source_citation is not None:
        connection.execute(
            "UPDATE rulesets SET source_citation = ? WHERE version = ?",
            (source_citation, version),
        )
    if notes is not None:
        connection.execute(
            "UPDATE rulesets SET notes = ? WHERE version = ?",
            (notes, version),
        )
    connection.commit()
    return ruleset_detail(connection, version)


def discard_draft(connection: sqlite3.Connection, *, version: str) -> None:
    """Delete a draft and its contents. Refuses anything that is not a draft."""
    ruleset_id = _editable(connection, version)
    for table in (
        "ruleset_offense_degrees",
        "offense_flags",
        "waiting_periods",
    ):
        connection.execute(
            f"DELETE FROM {table} WHERE ruleset_id = ?", (ruleset_id,)
        )
    connection.execute("DELETE FROM rulesets WHERE id = ?", (ruleset_id,))
    connection.commit()


def export_seed(
    connection: sqlite3.Connection,
    version: str,
    *,
    status: str = "in_review",
) -> dict[str, Any]:
    """The ruleset as a seed JSON document, ready to commit.

    This is how a change leaves the UI and becomes reviewable. The file goes to
    `src/eligibility/seed/`, and from there its git diff is the record of which
    classifications moved and the golden suite reports which cases that
    affected. Nothing about editing in the browser is the audit trail; this
    file is.

    Exported as `in_review`, not `draft`, because committing it is what submits
    it for review, and because `select_ruleset` ignores a draft entirely, so a
    file exported as one would load and then never be used. It is still not
    `published`: promoting it to that needs attorney sign-off, which is a
    deliberate act and not this function's.

    Offences with no degree and no flags are included rather than dropped. The
    seed's own notes record that a statute absent from the list is reported as
    needs_review, so dropping a row would change its meaning from "checked
    against every exclusion and caught by none" to "never looked at".
    """
    detail = ruleset_detail(connection, version)
    meta = detail["ruleset"]
    return {
        "version": meta["version"],
        "effective_from": meta["effective_from"],
        "effective_to": meta["effective_to"],
        "source_citation": meta["source_citation"],
        "status": status,
        "notes": meta["notes"],
        "offenses": [
            {
                "section": offense["section"],
                "subsection": offense["subsection"],
                "name": offense["name"],
                "flags": offense["flags"],
                "degree": offense["degree"],
                "degree_citation": offense["degree_citation"],
                "degree_note": offense["degree_note"],
            }
            for offense in detail["offenses"]
        ],
        "waiting_periods": detail["waiting_periods"],
    }
