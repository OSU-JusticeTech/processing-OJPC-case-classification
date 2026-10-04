"""Persist scraped case-search results into the OJPC SQLite schema.

Maps scraper.CaseSearchResult onto sources → snapshots → cases → convictions.
Civil cases are stored as cases (+ snapshot evidence) only — never as convictions.
Degree is never invented from an ORC code; statute text is preserved separately.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass

from scraper.hamilton_clerk import (
    PARSER_NAME,
    SOURCE_BASE_URL,
    SOURCE_NAME,
    CaseSearchResult,
)


@dataclass(frozen=True)
class IngestResult:
    """IDs written (or updated) for one scrape."""

    source_id: int
    snapshot_id: int | None
    case_id: int | None
    conviction_ids: tuple[int, ...]
    created_case: bool
    message: str


def ensure_source(
    connection: sqlite3.Connection,
    *,
    name: str = SOURCE_NAME,
    base_url: str = SOURCE_BASE_URL,
    parser_name: str = PARSER_NAME,
) -> int:
    """Return source id, inserting the Hamilton County Clerk row if needed."""
    row = connection.execute(
        "SELECT id FROM sources WHERE name = ?",
        (name,),
    ).fetchone()
    if row:
        return int(row[0])

    return int(
        connection.execute(
            """
            INSERT INTO sources (name, base_url, parser_name)
            VALUES (?, ?, ?)
            RETURNING id
            """,
            (name, base_url, parser_name),
        ).fetchone()[0]
    )


def _insert_snapshot(
    connection: sqlite3.Connection,
    *,
    source_id: int,
    result: CaseSearchResult,
) -> int:
    return int(
        connection.execute(
            """
            INSERT INTO snapshots (
                source_id, url, retrieved_at, content_sha256, raw_content, parser_version
            )
            VALUES (?, ?, ?, ?, ?, ?)
            RETURNING id
            """,
            (
                source_id,
                result.url or SOURCE_BASE_URL,
                result.retrieved_at,
                result.content_sha256
                or "0" * 64,  # empty scrape still needs a hash column
                result.raw_content or b"",
                result.parser_version,
            ),
        ).fetchone()[0]
    )


def _upsert_case(
    connection: sqlite3.Connection,
    *,
    client_id: int,
    court: str,
    case_number: str,
    status: str,
    case_category: str,
    snapshot_id: int,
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
        connection.execute(
            """
            UPDATE cases
            SET client_id = ?, status = ?, case_category = ?, snapshot_id = ?
            WHERE id = ?
            """,
            (client_id, status, case_category, snapshot_id, case_id),
        )
        return case_id, False

    case_id = int(
        connection.execute(
            """
            INSERT INTO cases (
                client_id, court, case_number, status, case_category, snapshot_id
            )
            VALUES (?, ?, ?, ?, ?, ?)
            RETURNING id
            """,
            (client_id, court, case_number, status, case_category, snapshot_id),
        ).fetchone()[0]
    )
    return case_id, True


def _insert_convictions(
    connection: sqlite3.Connection,
    *,
    case_id: int,
    snapshot_id: int,
    result: CaseSearchResult,
    replace_existing: bool,
) -> list[int]:
    """Insert charge rows for criminal/traffic cases only."""
    if replace_existing:
        connection.execute("DELETE FROM convictions WHERE case_id = ?", (case_id,))

    # Civil (and unknown-without-counts) must not invent conviction rows.
    if result.case_category == "civil":
        return []
    if result.case_category not in {"criminal", "traffic"}:
        # Only persist counts when we know this docket kind uses charge rows.
        if not result.convictions:
            return []

    ids: list[int] = []
    for conviction in result.convictions:
        degree = conviction.degree
        if degree is not None and degree not in {
            "F1",
            "F2",
            "F3",
            "F4",
            "F5",
            "M1",
            "M2",
            "M3",
            "M4",
            "MM",
            "unknown",
        }:
            degree = None  # refuse invented / malformed values

        cid = int(
            connection.execute(
                """
                INSERT INTO convictions (
                    case_id, count_number, raw_offense_text, raw_statute_code,
                    offense_id, degree, disposition_raw, disposition_date,
                    conviction_date, was_amended, snapshot_id
                )
                VALUES (?, ?, ?, ?, NULL, ?, ?, ?, NULL, NULL, ?)
                RETURNING id
                """,
                (
                    case_id,
                    conviction.count_number,
                    conviction.raw_offense_text,
                    conviction.raw_statute_code,
                    degree,
                    conviction.disposition_raw,
                    conviction.disposition_date,
                    snapshot_id,
                ),
            ).fetchone()[0]
        )
        ids.append(cid)

    return ids


def ingest_case_search(
    connection: sqlite3.Connection,
    *,
    client_id: int,
    result: CaseSearchResult,
    replace_convictions: bool = True,
) -> IngestResult:
    """Write a CaseSearchResult into sources/snapshots/cases[/convictions].

    Always stores a snapshot when raw_content is present (append-only evidence).
    Only creates/updates a case row when result.status == 'found'.
    Convictions are written only for criminal/traffic dockets with parsed counts.
    """
    client = connection.execute(
        "SELECT id FROM clients WHERE id = ?",
        (client_id,),
    ).fetchone()
    if client is None:
        raise ValueError(f"client_id {client_id} does not exist")

    source_id = ensure_source(connection)
    snapshot_id: int | None = None
    if result.raw_content or result.content_sha256:
        snapshot_id = _insert_snapshot(
            connection, source_id=source_id, result=result
        )

    if result.status != "found":
        connection.commit()
        return IngestResult(
            source_id=source_id,
            snapshot_id=snapshot_id,
            case_id=None,
            conviction_ids=(),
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
        snapshot_id = _insert_snapshot(
            connection, source_id=source_id, result=result
        )

    case_id, created = _upsert_case(
        connection,
        client_id=client_id,
        court=court,
        case_number=result.case_number,
        status=case_status,
        case_category=case_category,
        snapshot_id=snapshot_id,
    )
    conviction_ids = _insert_convictions(
        connection,
        case_id=case_id,
        snapshot_id=snapshot_id,
        result=result,
        replace_existing=replace_convictions,
    )
    connection.commit()

    if case_category == "civil":
        message = "Civil case stored (snapshot + case; no convictions)."
    elif conviction_ids:
        message = "Case and convictions stored."
    else:
        message = "Case stored; no charge/count rows to insert."

    return IngestResult(
        source_id=source_id,
        snapshot_id=snapshot_id,
        case_id=case_id,
        conviction_ids=tuple(conviction_ids),
        created_case=created,
        message=message,
    )


def search_and_store(
    connection: sqlite3.Connection,
    *,
    client_id: int,
    case_number: str,
    session=None,
    timeout: float = 30,
) -> tuple[CaseSearchResult, IngestResult]:
    """Run Hamilton Clerk search and persist the outcome for a client."""
    from scraper.hamilton_clerk import search_case_by_number

    result = search_case_by_number(case_number, session=session, timeout=timeout)
    ingest = ingest_case_search(connection, client_id=client_id, result=result)
    return result, ingest
