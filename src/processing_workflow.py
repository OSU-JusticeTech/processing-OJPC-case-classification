"""Shared case-search workflow used by the CLI and the HTTP API.

Reuses db.ingest.search_and_store and the SQLite schema — no parallel
persistence path. Civil cases never invent charge rows.
"""

from __future__ import annotations

import sqlite3
from typing import Any

from bs4 import BeautifulSoup

from chs_export import build_chs_workbook
from db import initialize_database, search_and_store
from db.connection import DEFAULT_DB_PATH
from db.ingest import IngestResult
from scraper.hamilton_clerk import CaseSearchResult, parse_case_summary

DEMO_CLIENT_NAME = "UI Test Client"

_SUMMARY_FIELD_KEYS = (
    "case caption",
    "filed date",
    "case type",
    "case status",
    "judge",
    "court",
    "party",
    "defendant",
)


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


def _summary_fields_from_snapshot(
    connection: sqlite3.Connection, snapshot_id: int | None
) -> list[dict[str, str]]:
    if snapshot_id is None:
        return []
    row = connection.execute(
        "SELECT raw_content FROM snapshots WHERE id = ?",
        (snapshot_id,),
    ).fetchone()
    if not row or not row["raw_content"]:
        return []
    try:
        soup = BeautifulSoup(row["raw_content"], "html.parser")
        pairs = parse_case_summary(soup)
    except Exception:  # noqa: BLE001 - snapshot may be incomplete
        return []
    return [{"label": label, "value": value} for label, value in pairs]


def _field_value(fields: list[dict[str, str]], *labels: str) -> str | None:
    wanted = {label.lower() for label in labels}
    for field in fields:
        if field.get("label", "").strip().rstrip(":").lower() in wanted:
            value = (field.get("value") or "").strip()
            if value:
                return value
    return None


def _charges_for_case(
    connection: sqlite3.Connection, case_id: int
) -> list[dict[str, Any]]:
    charges = connection.execute(
        """
        SELECT id, count_number, raw_offense_text, raw_statute_code, degree,
               disposition_raw, disposition_date, outcome, sentence,
               final_discharge_date, restitution_owed, money_owed, eligible, notes
        FROM charges
        WHERE case_id = ?
        ORDER BY count_number NULLS LAST, id
        """,
        (case_id,),
    )
    return [
        {
            "id": int(row["id"]),
            "count_number": row["count_number"],
            "raw_offense_text": row["raw_offense_text"],
            "raw_statute_code": row["raw_statute_code"],
            "degree": row["degree"],
            "disposition_raw": row["disposition_raw"],
            "disposition_date": row["disposition_date"],
            "outcome": row["outcome"],
            "sentence": row["sentence"],
            "final_discharge_date": row["final_discharge_date"],
            "restitution_owed": row["restitution_owed"],
            "money_owed": row["money_owed"],
            "eligible": (
                None
                if row["eligible"] is None
                else bool(row["eligible"])
            ),
            "notes": row["notes"],
        }
        for row in charges
    ]


def _client_dict(connection: sqlite3.Connection, client_id: int) -> dict[str, Any]:
    row = connection.execute(
        """
        SELECT id, full_name, date_of_birth, aliases, notes
        FROM clients WHERE id = ?
        """,
        (client_id,),
    ).fetchone()
    if not row:
        return {
            "id": client_id,
            "full_name": "",
            "date_of_birth": "",
            "aliases": "",
            "notes": "",
        }
    return {
        "id": int(row["id"]),
        "full_name": row["full_name"] or "",
        "date_of_birth": row["date_of_birth"] or "",
        "aliases": row["aliases"] or "",
        "notes": row["notes"] or "",
    }


def assess_charge_eligibility(charge: dict[str, Any]) -> dict[str, Any]:
    """Prototype eligibility assessment — not a finalized legal decision tree.

    Uses disposition outcome only to produce a transparent UI explanation.
    Staff should treat results as provisional until the rules engine lands.
    """
    outcome = (charge.get("outcome") or "unknown").lower()
    offense = charge.get("raw_offense_text") or ""
    degree = charge.get("degree") or "unknown"
    steps: list[dict[str, str]] = [
        {
            "condition": "Charge / count identified",
            "result": f"{offense} ({degree})" if degree else offense,
        },
        {
            "condition": "Disposition outcome recorded",
            "result": outcome,
        },
    ]

    if outcome in {"dismissed", "acquitted", "ignored"}:
        steps.append(
            {
                "condition": "Non-conviction disposition (prototype)",
                "result": "Provisional: may be eligible for sealing/expungement review",
            }
        )
        return {
            "eligible": True,
            "label": "Eligible (prototype)",
            "summary": (
                "Prototype assessment: non-conviction disposition. "
                "Attorney review still required."
            ),
            "steps": steps,
            "engine": "prototype_v1",
        }

    if outcome == "convicted":
        steps.append(
            {
                "condition": "Conviction disposition (prototype)",
                "result": (
                    "Full statutory rules (waiting periods, offense flags, "
                    "clumping) are not applied yet — marked for attorney review"
                ),
            }
        )
        return {
            "eligible": None,
            "label": "Needs review (prototype)",
            "summary": (
                "Prototype assessment: conviction recorded. "
                "Eligibility rules engine not yet applied."
            ),
            "steps": steps,
            "engine": "prototype_v1",
        }

    steps.append(
        {
            "condition": "Outcome unknown or incomplete",
            "result": "Cannot assess until disposition is confirmed",
        }
    )
    return {
        "eligible": None,
        "label": "Unknown",
        "summary": "Disposition outcome is unknown; staff must confirm before eligibility.",
        "steps": steps,
        "engine": "prototype_v1",
    }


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
    fields = _summary_fields_from_snapshot(connection, case["snapshot_id"])
    client = _client_dict(connection, int(case["client_id"]))

    # Prefer staff-entered client name; fall back to caption only as a hint.
    caption = _field_value(fields, "Case Caption", "case caption")
    if client["full_name"] in {"", DEMO_CLIENT_NAME} and caption:
        client = {**client, "full_name_hint": caption}

    enriched_charges = []
    for charge in charges:
        assessment = assess_charge_eligibility(charge)
        # Prefer staff-saved eligible when present; otherwise prototype.
        if charge.get("eligible") is None:
            charge = {**charge, "eligible": assessment["eligible"]}
            if not charge.get("notes"):
                charge = {**charge, "notes": assessment["label"]}
        enriched_charges.append({**charge, "eligibility": assessment})

    return {
        "id": int(case["id"]),
        "client_id": int(case["client_id"]),
        "client": client,
        "case_number": case["case_number"],
        "court": case["court"],
        "judge": case["judge"] or _field_value(fields, "Judge"),
        "status": case["status"],
        "case_category": category,
        "filed_date": _field_value(fields, "Filed Date"),
        "case_type": _field_value(fields, "Case Type"),
        "case_caption": caption,
        "snapshot_id": case["snapshot_id"],
        "snapshot": _snapshot_dict(connection, case["snapshot_id"]),
        "fields": [
            f
            for f in fields
            if f["label"].strip().rstrip(":").lower() in _SUMMARY_FIELD_KEYS
            or f["label"].lower().startswith("count")
            or f["label"].lower().startswith("disposition")
        ]
        or fields,
        "charges": enriched_charges,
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
    """Always scrape then ingest (CLI / forced refresh)."""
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
        "case": stored[0] if stored else None,
        "was_already_stored": len(existing) > 0,
        "created_case": ingest.created_case,
        "source": "clerk",
    }


def resolve_case_for_ui(
    connection: sqlite3.Connection,
    *,
    client_id: int,
    case_number: str,
    timeout: float = 45,
) -> dict[str, Any]:
    """Smart Search: load stored case if present, otherwise Clerk → store.

    This is the Case Search button behavior for the redesigned UI.
    """
    trimmed = case_number.strip()
    if not trimmed:
        raise ValueError("Case number is required.")

    existing = get_cases_from_db(connection, trimmed)
    if existing:
        case = existing[0]
        return {
            "source": "database",
            "was_already_stored": True,
            "created_case": False,
            "notice": f"Loaded stored case {trimmed}.",
            "case": case,
            "stored_cases": existing,
            "search": {
                "case_number": trimmed,
                "status": "found",
                "court": case.get("court"),
                "case_category": case.get("case_category"),
                "case_status": case.get("status"),
                "message": "Loaded from the Processing database.",
                "fields": case.get("fields") or [],
                "convictions": [
                    {
                        "count_number": c.get("count_number"),
                        "raw_offense_text": c.get("raw_offense_text"),
                        "raw_statute_code": c.get("raw_statute_code"),
                        "degree": c.get("degree"),
                        "disposition_raw": c.get("disposition_raw"),
                        "disposition_date": c.get("disposition_date"),
                    }
                    for c in (case.get("charges") or [])
                ],
                "charges_applicable": case.get("charges_applicable"),
                "ingest": {
                    "snapshot_id": case.get("snapshot_id"),
                    "case_id": case.get("id"),
                    "created_case": False,
                    "message": "Loaded from database (no Clerk request).",
                    "charge_ids": [c.get("id") for c in (case.get("charges") or [])],
                },
            },
        }

    payload = search_and_store_case(
        connection,
        client_id=client_id,
        case_number=trimmed,
        timeout=timeout,
    )
    search = payload["search"]
    if search.get("status") != "found":
        return {
            **payload,
            "source": "clerk",
            "notice": None,
            "case": None,
        }

    return {
        **payload,
        "source": "clerk",
        "notice": f"{trimmed} was retrieved from the Clerk and stored.",
        "case": payload.get("case") or (payload["stored_cases"][0] if payload["stored_cases"] else None),
    }


def save_validation(
    connection: sqlite3.Connection,
    *,
    case_id: int,
    client: dict[str, Any],
    case_fields: dict[str, Any],
    charges: list[dict[str, Any]],
) -> dict[str, Any]:
    """Persist clerk/attorney corrections from the validation page."""
    case_row = connection.execute(
        "SELECT id, client_id, case_number FROM cases WHERE id = ?",
        (case_id,),
    ).fetchone()
    if case_row is None:
        raise ValueError(f"Case id {case_id} was not found.")

    client_id = int(case_row["client_id"])
    full_name = (client.get("full_name") or "").strip() or DEMO_CLIENT_NAME
    connection.execute(
        """
        UPDATE clients
        SET full_name = ?, date_of_birth = ?, aliases = ?, notes = ?
        WHERE id = ?
        """,
        (
            full_name,
            (client.get("date_of_birth") or "").strip() or None,
            (client.get("aliases") or "").strip() or None,
            (client.get("notes") or "").strip() or None,
            client_id,
        ),
    )

    status = case_fields.get("status") or "unknown"
    if status not in {"closed", "pending", "unknown"}:
        status = "unknown"
    category = case_fields.get("case_category") or "unknown"
    if category not in {"criminal", "civil", "traffic", "unknown"}:
        category = "unknown"

    connection.execute(
        """
        UPDATE cases
        SET court = ?, judge = ?, status = ?, case_category = ?
        WHERE id = ?
        """,
        (
            (case_fields.get("court") or "Unknown").strip(),
            (case_fields.get("judge") or "").strip() or None,
            status,
            category,
            case_id,
        ),
    )

    for charge in charges:
        charge_id = charge.get("id")
        if not charge_id:
            continue
        eligible = charge.get("eligible")
        eligible_db = None if eligible is None else (1 if eligible else 0)
        restitution = charge.get("restitution_owed")
        money = charge.get("money_owed")
        connection.execute(
            """
            UPDATE charges
            SET count_number = ?,
                raw_offense_text = ?,
                raw_statute_code = ?,
                degree = ?,
                outcome = ?,
                disposition_raw = ?,
                disposition_date = ?,
                sentence = ?,
                final_discharge_date = ?,
                restitution_owed = ?,
                money_owed = ?,
                eligible = ?,
                notes = ?
            WHERE id = ? AND case_id = ?
            """,
            (
                charge.get("count_number"),
                (charge.get("raw_offense_text") or "").strip() or "UNKNOWN",
                (charge.get("raw_statute_code") or "").strip() or None,
                charge.get("degree") if charge.get("degree") in {
                    "F1", "F2", "F3", "F4", "F5",
                    "M1", "M2", "M3", "M4", "MM", "unknown", None,
                } else None,
                charge.get("outcome")
                if charge.get("outcome")
                in {
                    "convicted",
                    "dismissed",
                    "acquitted",
                    "ignored",
                    "other",
                    "unknown",
                }
                else "unknown",
                (charge.get("disposition_raw") or "").strip() or None,
                (charge.get("disposition_date") or "").strip() or None,
                (charge.get("sentence") or "").strip() or None,
                (charge.get("final_discharge_date") or "").strip() or None,
                None if restitution is None else (1 if restitution else 0),
                None if money is None else (1 if money else 0),
                eligible_db,
                (charge.get("notes") or "").strip() or None,
                int(charge_id),
                case_id,
            ),
        )

    connection.commit()
    refreshed = get_cases_from_db(connection, case_row["case_number"])
    return refreshed[0] if refreshed else {}


def export_case_chs_xlsx(
    connection: sqlite3.Connection,
    *,
    case_id: int,
    signed_by: str | None = None,
) -> bytes:
    case_row = connection.execute(
        "SELECT case_number FROM cases WHERE id = ?",
        (case_id,),
    ).fetchone()
    if case_row is None:
        raise ValueError(f"Case id {case_id} was not found.")
    cases = get_cases_from_db(connection, case_row["case_number"])
    case = next((c for c in cases if c["id"] == case_id), None)
    if case is None:
        raise ValueError(f"Case id {case_id} was not found.")
    return build_chs_workbook(
        {
            "client": case.get("client") or {},
            "case": case,
            "charges": case.get("charges") or [],
            "signed_by": signed_by,
        }
    )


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
