"""Shared case-search workflow used by the CLI and the HTTP API.

Reuses db.ingest.search_and_store and the SQLite schema — no parallel
persistence path. Civil cases never invent charge rows.
"""

from __future__ import annotations

import sqlite3
from typing import Any

from db import initialize_database, search_and_store
from db.connection import DEFAULT_DB_PATH
from db.ingest import IngestResult
from scraper.hamilton_clerk import CaseSearchResult

DEMO_CLIENT_NAME = "UI Test Client"


def ensure_demo_client(connection: sqlite3.Connection) -> int:
    """Return a client row id for interactive/UI sessions."""
    row = connection.execute(
        "SELECT id FROM clients WHERE full_name = ? ORDER BY id LIMIT 1",
        (DEMO_CLIENT_NAME,),
    ).fetchone()
    if row:
        return int(row[0])
    client_id = int(
        connection.execute(
            """
            INSERT INTO clients (full_name)
            VALUES (?)
            RETURNING id
            """,
            (DEMO_CLIENT_NAME,),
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
            SELECT id, client_id, court, case_number, judge, status, case_category, snapshot_id
            FROM cases
            WHERE case_number = ?
            ORDER BY id
            """,
            (case_number,),
        )
    )


def list_stored_cases(connection: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = connection.execute(
        """
        SELECT id, case_number, court, case_category, status, judge
        FROM cases
        ORDER BY case_number, id
        """
    )
    return [
        {
            "id": int(row["id"]),
            "case_number": row["case_number"],
            "court": row["court"],
            "case_category": row["case_category"],
            "status": row["status"],
            "judge": row["judge"],
        }
        for row in rows
    ]


def _snapshot_dict(
    connection: sqlite3.Connection, snapshot_id: int | None
) -> dict[str, Any] | None:
    if snapshot_id is None:
        return None
    snap = connection.execute(
        """
        SELECT id, retrieved_at, url, content_sha256, parser_version, source
        FROM snapshots WHERE id = ?
        """,
        (snapshot_id,),
    ).fetchone()
    if not snap:
        return None
    return {
        "id": int(snap["id"]),
        "retrieved_at": snap["retrieved_at"],
        "url": snap["url"],
        "content_sha256": snap["content_sha256"],
        "parser_version": snap["parser_version"],
        "source": snap["source"],
    }


def _charges_for_case(
    connection: sqlite3.Connection, case_id: int
) -> list[dict[str, Any]]:
    charges = connection.execute(
        """
        SELECT count_number, raw_offense_text, raw_statute_code, degree,
               disposition_raw, disposition_date, outcome
        FROM charges
        WHERE case_id = ?
        ORDER BY count_number NULLS LAST, id
        """,
        (case_id,),
    )
    return [
        {
            "count_number": row["count_number"],
            "raw_offense_text": row["raw_offense_text"],
            "raw_statute_code": row["raw_statute_code"],
            "degree": row["degree"],
            "disposition_raw": row["disposition_raw"],
            "disposition_date": row["disposition_date"],
            "outcome": row["outcome"],
        }
        for row in charges
    ]


def case_record_from_row(
    connection: sqlite3.Connection, case: sqlite3.Row
) -> dict[str, Any]:
    """Serialize one cases row plus related snapshot/charges for the UI."""
    category = case["case_category"]
    charges = (
        []
        if category == "civil"
        else _charges_for_case(connection, int(case["id"]))
    )
    return {
        "id": int(case["id"]),
        "client_id": int(case["client_id"]),
        "case_number": case["case_number"],
        "court": case["court"],
        "judge": case["judge"],
        "status": case["status"],
        "case_category": category,
        "snapshot_id": case["snapshot_id"],
        "snapshot": _snapshot_dict(connection, case["snapshot_id"]),
        "charges": charges,
        # Civil dockets are never shown as conviction tables.
        "charges_applicable": category != "civil",
    }


def get_cases_from_db(
    connection: sqlite3.Connection, case_number: str
) -> list[dict[str, Any]]:
    return [
        case_record_from_row(connection, case)
        for case in find_cases_by_number(connection, case_number)
    ]


def search_result_payload(
    result: CaseSearchResult, ingest: IngestResult
) -> dict[str, Any]:
    """Shape a live Clerk search for the API (before/alongside DB view)."""
    return {
        "case_number": result.case_number,
        "status": result.status,
        "court": result.court_name or None,
        "case_category": result.case_category,
        "case_status": result.case_status,
        "message": result.message or None,
        "fields": [{"label": label, "value": value} for label, value in result.fields],
        "convictions": [
            {
                "count_number": c.count_number,
                "raw_offense_text": c.raw_offense_text,
                "raw_statute_code": c.raw_statute_code,
                "degree": c.degree,
                "disposition_raw": c.disposition_raw,
                "disposition_date": c.disposition_date,
            }
            for c in result.convictions
        ]
        if result.case_category != "civil"
        else [],
        "charges_applicable": result.case_category != "civil",
        "ingest": {
            "snapshot_id": ingest.snapshot_id,
            "case_id": ingest.case_id,
            "created_case": ingest.created_case,
            "message": ingest.message,
            "charge_ids": list(ingest.charge_ids),
        },
    }


def search_and_store_case(
    connection: sqlite3.Connection,
    *,
    client_id: int,
    case_number: str,
    timeout: float = 45,
) -> dict[str, Any]:
    """Run Clerk search → ingest, then return search + stored case payloads."""
    trimmed = case_number.strip()
    if not trimmed:
        raise ValueError("Case number is required.")

    existing = find_cases_by_number(connection, trimmed)
    result, ingest = search_and_store(
        connection,
        client_id=client_id,
        case_number=trimmed,
        timeout=timeout,
    )
    stored = get_cases_from_db(connection, trimmed)
    return {
        "search": search_result_payload(result, ingest),
        "stored_cases": stored,
        "was_already_stored": len(existing) > 0,
        "created_case": ingest.created_case,
    }


def open_workflow_db(
    db_path: str | None = None,
    *,
    check_same_thread: bool = True,
) -> tuple[sqlite3.Connection, int]:
    """Initialize DB (if needed) and return (connection, demo client_id)."""
    path = db_path or str(DEFAULT_DB_PATH)
    connection = initialize_database(
        path, check_same_thread=check_same_thread
    )
    client_id = ensure_demo_client(connection)
    return connection, client_id
