"""Persist scraped case-search results into the OJPC SQLite schema.

Maps scraper.CaseSearchResult onto snapshots → cases → charges.
Civil cases are stored as cases (+ snapshot evidence) only — never as charges.
Degree is never invented from an ORC code; statute text is preserved separately.
Outcome is only set when the disposition text is unambiguous; anything else
stays 'unknown' for staff review.
"""

from __future__ import annotations

import re
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass

from scraper.hamilton_clerk import (
    SOURCE_BASE_URL,
    SOURCE_NAME,
    CaseSearchResult,
)

# Checked in order; first match wins. Convictions are deliberately absent:
# sentencing text (e.g. 'DEPARTMENT OF CORRECTIONS') is left for staff.
_OUTCOME_PATTERNS = (
    # Not an acquittal for sealing: State v. Johnson, 2026-Ohio-5072.
    ("other", re.compile(r"\bINSANITY\b|\bNGRI\b", re.I)),
    ("acquitted", re.compile(r"\bACQUIT|\bNOT GUILTY\b", re.I)),
    ("dismissed", re.compile(r"\bDISMISS|\bNOLLE\b", re.I)),
    ("ignored", re.compile(r"\bIGNORED\b|\bNO (?:TRUE )?BILL\b", re.I)),
)

_DEGREES = {"F1", "F2", "F3", "F4", "F5", "M1", "M2", "M3", "M4", "MM", "unknown"}


@dataclass(frozen=True)
class IngestResult:
    """IDs written (or updated) for one scrape."""

    snapshot_id: int | None
    case_id: int | None
    charge_ids: tuple[int, ...]
    created_case: bool
    message: str


def classify_outcome(disposition_raw: str | None) -> str:
    """Map clerk disposition text to charges.outcome; 'unknown' unless certain."""
    if disposition_raw:
        for outcome, pattern in _OUTCOME_PATTERNS:
            if pattern.search(disposition_raw):
                return outcome
    return "unknown"


def _judge(result: CaseSearchResult) -> str | None:
    for label, value in result.fields:
        if label.strip().rstrip(":").lower() == "judge" and value.strip():
            return value.strip()
    return None


def _insert_snapshot(
    connection: sqlite3.Connection,
    *,
    result: CaseSearchResult,
) -> int:
    return int(
        connection.execute(
            """
            INSERT INTO snapshots (
                source, url, retrieved_at, content_sha256, raw_content, parser_version
            )
            VALUES (?, ?, ?, ?, ?, ?)
            RETURNING id
            """,
            (
                SOURCE_NAME,
                result.url or SOURCE_BASE_URL,
                result.retrieved_at,
                result.content_sha256
                or "0" * 64,  # empty scrape still needs a hash column
                result.raw_content or b"",
                result.parser_version,
            ),
        ).fetchone()[0]
    )


def case_has_staff_edits(
    connection: sqlite3.Connection, case_id: int
) -> bool:
    """True when validation / facts / staff charge columns exist for this case.

    Used so a Clerk refresh can store a new snapshot without wiping reviewer
    work. Charge IDs stay stable when this is true (replace_charges=False).
    """
    staff_charge = connection.execute(
        """
        SELECT 1
        FROM charges
        WHERE case_id = ?
          AND (
                sentence IS NOT NULL
             OR final_discharge_date IS NOT NULL
             OR restitution_owed IS NOT NULL
             OR money_owed IS NOT NULL
             OR eligible IS NOT NULL
             OR (notes IS NOT NULL AND TRIM(notes) != '')
          )
        LIMIT 1
        """,
        (case_id,),
    ).fetchone()
    if staff_charge is not None:
        return True

    client_row = connection.execute(
        "SELECT client_id FROM cases WHERE id = ?",
        (case_id,),
    ).fetchone()
    if client_row is None:
        return False
    client_id = int(client_row[0])

    # Rules-layer tables may be absent on a core-only database.
    tables = {
        row[0]
        for row in connection.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        )
    }
    if "facts" in tables:
        fact = connection.execute(
            """
            SELECT 1
            FROM facts
            WHERE client_id = ?
              AND (
                    charge_id IS NULL
                 OR charge_id IN (SELECT id FROM charges WHERE case_id = ?)
              )
            LIMIT 1
            """,
            (client_id, case_id),
        ).fetchone()
        if fact is not None:
            return True

    if "eligibility_overrides" in tables:
        override = connection.execute(
            """
            SELECT 1
            FROM eligibility_overrides
            WHERE charge_id IN (SELECT id FROM charges WHERE case_id = ?)
            LIMIT 1
            """,
            (case_id,),
        ).fetchone()
        if override is not None:
            return True

    return False


def _upsert_case(
    connection: sqlite3.Connection,
    *,
    client_id: int,
    court: str,
    case_number: str,
    judge: str | None,
    status: str,
    case_category: str,
    snapshot_id: int,
    preserve_staff_fields: bool = False,
) -> tuple[int, bool]:
    existing = connection.execute(
        """
        SELECT id FROM cases
        WHERE court = ? AND case_number = ?
        """,
        (court, case_number),
    ).fetchone()

    if existing:
        case_id = int(existing[0])
        # client_id is deliberately not updated. Re-scraping a stored case used
        # to hand it to whichever client asked for the refresh, which detached
        # it from the record it belongs to. That is not cosmetic: the felony
        # count in R.C. 2953.32(A)(1)(h) is computed across one client's whole
        # record, so splitting a person's cases across two client rows silently
        # changes the eligibility answer. A case moves to a different client
        # only by an explicit reassignment, never as a side effect of a refresh.
        if preserve_staff_fields:
            # Keep court / status / category / judge the reviewer saved; still
            # attach the new snapshot so Clerk evidence is not discarded.
            connection.execute(
                """
                UPDATE cases
                SET judge = COALESCE(judge, ?), snapshot_id = ?
                WHERE id = ?
                """,
                (judge, snapshot_id, case_id),
            )
        else:
            connection.execute(
                """
                UPDATE cases
                SET judge = COALESCE(?, judge), status = ?,
                    case_category = ?, snapshot_id = ?
                WHERE id = ?
                """,
                (judge, status, case_category, snapshot_id, case_id),
            )
        return case_id, False

    case_id = int(
        connection.execute(
            """
            INSERT INTO cases (
                client_id, court, case_number, judge, status, case_category, snapshot_id
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            RETURNING id
            """,
            (client_id, court, case_number, judge, status, case_category, snapshot_id),
        ).fetchone()[0]
    )
    return case_id, True


def _insert_charges(
    connection: sqlite3.Connection,
    *,
    case_id: int,
    snapshot_id: int,
    result: CaseSearchResult,
    replace_existing: bool,
) -> list[int]:
    """Insert or merge charge rows for criminal/traffic cases only.

    When replace_existing is False, existing rows (and their staff columns,
    facts FKs, and overrides) are kept. New Clerk counts are inserted; counts
    already present are left unchanged so reviewer edits are not wiped.
    """
    if replace_existing:
        connection.execute("DELETE FROM charges WHERE case_id = ?", (case_id,))

    # Civil (and unknown-without-counts) must not invent charge rows.
    if result.case_category == "civil":
        return []
    if result.case_category not in {"criminal", "traffic"}:
        # Only persist counts when we know this docket kind uses charge rows.
        if not result.convictions:
            return []

    existing_by_count: dict[int | None, int] = {}
    if not replace_existing:
        for row in connection.execute(
            "SELECT id, count_number FROM charges WHERE case_id = ?",
            (case_id,),
        ):
            existing_by_count[row["count_number"]] = int(row["id"])

    ids: list[int] = []
    for charge in result.convictions:
        if not replace_existing and charge.count_number in existing_by_count:
            ids.append(existing_by_count[charge.count_number])
            continue
        degree = charge.degree if charge.degree in _DEGREES else None
        ids.append(
            int(
                connection.execute(
                    """
                    INSERT INTO charges (
                        case_id, count_number, raw_offense_text, raw_statute_code,
                        degree, outcome, disposition_raw, disposition_date, snapshot_id
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    RETURNING id
                    """,
                    (
                        case_id,
                        charge.count_number,
                        charge.raw_offense_text,
                        charge.raw_statute_code,
                        degree,
                        classify_outcome(charge.disposition_raw),
                        charge.disposition_raw,
                        charge.disposition_date,
                        snapshot_id,
                    ),
                ).fetchone()[0]
            )
        )

    if not replace_existing:
        # Include pre-existing charges that the scrape no longer lists so
        # callers still see the full set of stable IDs.
        for charge_id in existing_by_count.values():
            if charge_id not in ids:
                ids.append(charge_id)

    return ids


def ingest_case_search(
    connection: sqlite3.Connection,
    *,
    client_id: int,
    result: CaseSearchResult,
    replace_charges: bool | None = None,
) -> IngestResult:
    """Write a CaseSearchResult into snapshots/cases[/charges].

    Always stores a snapshot when raw_content is present (append-only evidence).
    Only creates/updates a case row when the scrape produced a summary
    (status 'found' or 'suspect'; see scraper.PARSED_STATUSES).
    Charges are written only for criminal/traffic dockets with parsed counts.

    `replace_charges`:
      - True  — delete and re-insert charge rows (default for new cases).
      - False — keep existing charges / staff columns; only add new counts.
      - None  — auto: False when the case already has staff edits or facts.
    """
    client = connection.execute(
        "SELECT id FROM clients WHERE id = ?",
        (client_id,),
    ).fetchone()
    if client is None:
        raise ValueError(f"client_id {client_id} does not exist")

    snapshot_id: int | None = None
    if result.raw_content or result.content_sha256:
        snapshot_id = _insert_snapshot(connection, result=result)

    if not result.parsed:
        connection.commit()
        return IngestResult(
            snapshot_id=snapshot_id,
            case_id=None,
            charge_ids=(),
            created_case=False,
            message=f"Snapshot stored; no case row (status={result.status}).",
        )

    court = result.court_name or "Unknown"
    case_status = result.case_status if result.case_status in {
        "closed",
        "pending",
        "unknown",
    } else "unknown"
    case_category = result.case_category if result.case_category in {
        "criminal",
        "civil",
        "traffic",
        "unknown",
    } else "unknown"

    if snapshot_id is None:
        snapshot_id = _insert_snapshot(connection, result=result)

    existing = connection.execute(
        "SELECT id FROM cases WHERE court = ? AND case_number = ?",
        (court, result.case_number),
    ).fetchone()
    preserve_staff = False
    if existing is not None:
        preserve_staff = case_has_staff_edits(connection, int(existing[0]))
    if replace_charges is None:
        replace_charges = not preserve_staff

    # A suspect parse never deletes charges. The common anomaly is "this
    # criminal case came back with no counts", and replacing on that would
    # take a case that had six good charges yesterday and leave it with
    # none -- turning a detected failure into data loss. Keep what is there,
    # add anything new, and let the reviewer see the warning.
    if result.suspect:
        replace_charges = False

    case_id, created = _upsert_case(
        connection,
        client_id=client_id,
        court=court,
        case_number=result.case_number,
        judge=_judge(result),
        status=case_status,
        case_category=case_category,
        snapshot_id=snapshot_id,
        preserve_staff_fields=preserve_staff,
    )
    charge_ids = _insert_charges(
        connection,
        case_id=case_id,
        snapshot_id=snapshot_id,
        result=result,
        replace_existing=replace_charges,
    )
    connection.commit()

    if result.suspect:
        message = (
            "Case stored, but the scrape did not pass its checks: "
            + " ".join(result.anomalies)
        )
    elif case_category == "civil":
        message = "Civil case stored (snapshot + case; no charges)."
    elif preserve_staff and not replace_charges:
        message = (
            "Case refreshed; staff-edited charges and case fields preserved."
        )
    elif charge_ids:
        message = "Case and charges stored."
    else:
        message = "Case stored; no charge/count rows to insert."

    return IngestResult(
        snapshot_id=snapshot_id,
        case_id=case_id,
        charge_ids=tuple(charge_ids),
        created_case=created,
        message=message,
    )


def search_and_store(
    connection: sqlite3.Connection,
    *,
    client_id: int | None = None,
    case_number: str,
    session=None,
    timeout: float = 30,
    resolve_client: Callable[[CaseSearchResult], int] | None = None,
) -> tuple[CaseSearchResult, IngestResult]:
    """Run Hamilton Clerk search and persist the outcome for a client.

    Re-ingest auto-preserves staff edits (see ingest_case_search).

    `resolve_client` is given the scrape and returns the person it belongs
    to. It runs after the search rather than before so that a lookup which
    finds nothing does not leave an empty person behind -- and so the
    person can be named from the docket's own caption.
    """
    from scraper.hamilton_clerk import search_case_by_number

    result = search_case_by_number(case_number, session=session, timeout=timeout)
    if resolve_client is not None:
        client_id = resolve_client(result)
    if client_id is None:
        raise ValueError("search_and_store needs a client_id or resolve_client.")
    ingest = ingest_case_search(connection, client_id=client_id, result=result)
    return result, ingest
