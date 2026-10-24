"""HTTP API for the Processing/Classification UI.

Wraps processing_workflow (same path as the temporary CLI). Run from repo root:

    PYTHONPATH=src py -3.11 -m uvicorn api_server:app --reload --port 8000

The React frontend proxies /api/processing/* here during development.
"""

from __future__ import annotations

import os
import sqlite3
import sys
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

_SRC = Path(__file__).resolve().parent
if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))

from db.connection import DEFAULT_DB_PATH  # noqa: E402
from eligibility import RulesetUnavailable, ensure_rules_ready, evaluate_client  # noqa: E402
from eligibility.seed import map_charges_to_offenses  # noqa: E402
from processing_workflow import (  # noqa: E402
    get_cases_from_db,
    list_stored_cases,
    open_workflow_db,
    search_and_store_case,
)

_connection: sqlite3.Connection | None = None
_client_id: int | None = None

# Facts a reviewer may record from the UI. Mirrors the facts.fact_name CHECK.
BOOLEAN_FACTS = frozenset(
    {"victim_under_13", "registry_subject", "pending_charges_elsewhere"}
)
DATE_FACTS = frozenset({"registry_end_date"})


def _db_path() -> str:
    return os.environ.get("OJPC_DB_PATH", str(DEFAULT_DB_PATH))


def _require_published() -> bool:
    """Whether only an attorney-approved ruleset may produce answers.

    Defaults to off so development and demos work against the seeded
    in_review ruleset. The payload always reports which ruleset was used and
    whether legal validation is still pending, so this never hides itself.
    """
    return os.environ.get("OJPC_REQUIRE_PUBLISHED_RULESET", "0") == "1"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global _connection, _client_id
    # FastAPI may run sync endpoints on worker threads; allow shared use.
    _connection, _client_id = open_workflow_db(
        _db_path(), check_same_thread=False
    )
    # Layer the rules tables and seed the bundled ruleset. Idempotent.
    ensure_rules_ready(_connection)
    try:
        yield
    finally:
        if _connection is not None:
            _connection.close()
            _connection = None
            _client_id = None


app = FastAPI(
    title="OJPC Processing API",
    description="Case search, storage, and retrieval for the Processing team UI.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class SearchRequest(BaseModel):
    case_number: str = Field(..., min_length=1)


class FactRequest(BaseModel):
    """One reviewer-supplied fact the docket cannot provide.

    Facts are append-only; the current_facts view takes the latest row. That
    keeps provenance for every answer instead of overwriting it.
    """

    fact_name: str = Field(..., min_length=1)
    value: str | None = None
    charge_id: int | None = None
    status: str = Field("staff_confirmed")
    source_note: str | None = None
    recorded_by: str = Field("ui")


def _require_db() -> tuple[sqlite3.Connection, int]:
    if _connection is None or _client_id is None:
        raise HTTPException(status_code=503, detail="Database is not initialized.")
    return _connection, _client_id


@app.get("/api/processing/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/processing/cases")
def list_cases() -> dict[str, Any]:
    connection, _ = _require_db()
    return {"cases": list_stored_cases(connection)}


@app.get("/api/processing/cases/lookup")
def lookup_case(
    case_number: str = Query(..., min_length=1),
) -> dict[str, Any]:
    connection, _ = _require_db()
    trimmed = case_number.strip()
    stored = get_cases_from_db(connection, trimmed)
    if not stored:
        raise HTTPException(
            status_code=404,
            detail=f"No case found in the database for {trimmed!r}.",
        )
    return {"case_number": trimmed, "stored_cases": stored}


@app.post("/api/processing/search")
def search_case(body: SearchRequest) -> dict[str, Any]:
    connection, client_id = _require_db()
    trimmed = body.case_number.strip()
    if not trimmed:
        raise HTTPException(status_code=400, detail="Case number is required.")

    try:
        payload = search_and_store_case(
            connection,
            client_id=client_id,
            case_number=trimmed,
            timeout=45,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - surface scraper/DB failures to UI
        raise HTTPException(
            status_code=502,
            detail=f"Search or store failed: {type(exc).__name__}: {exc}",
        ) from exc

    # Newly ingested charges need statute mapping before they can be evaluated.
    map_charges_to_offenses(connection)
    return payload


@app.get("/api/processing/eligibility")
def eligibility(
    case_number: str | None = Query(None),
    as_of_date: str | None = Query(None, description="ISO date; defaults to today"),
    ruleset_version: str | None = Query(None),
) -> dict[str, Any]:
    """Evaluate sealing/expungement eligibility for stored convictions.

    Scoped to one case when `case_number` is given, otherwise the whole
    client record — the felony count in R.C. 2953.32(A)(1)(i) is a
    record-level question, so it is always computed across every case.
    """
    connection, client_id = _require_db()

    case_id: int | None = None
    if case_number:
        trimmed = case_number.strip()
        rows = connection.execute(
            "SELECT id FROM cases WHERE case_number = ? ORDER BY id LIMIT 1",
            (trimmed,),
        ).fetchone()
        if rows is None:
            raise HTTPException(
                status_code=404,
                detail=f"No case stored for {trimmed!r}. Search for it first.",
            )
        case_id = int(rows[0])

    parsed_as_of: date | None = None
    if as_of_date:
        try:
            parsed_as_of = date.fromisoformat(as_of_date)
        except ValueError as exc:
            raise HTTPException(
                status_code=400, detail="as_of_date must be ISO-8601 (YYYY-MM-DD)."
            ) from exc

    try:
        return evaluate_client(
            connection,
            client_id=client_id,
            as_of_date=parsed_as_of,
            ruleset_version=ruleset_version,
            require_published=_require_published(),
            case_id=case_id,
            run_by="api",
        )
    except RulesetUnavailable as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.post("/api/processing/facts")
def record_fact(body: FactRequest) -> dict[str, Any]:
    """Record a reviewer-supplied fact, then re-evaluate.

    This is the loop the sponsor asked for: the engine names what it is
    missing, a human supplies it, and the determination updates with that
    answer's provenance recorded.
    """
    connection, client_id = _require_db()

    if body.fact_name not in BOOLEAN_FACTS | DATE_FACTS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported fact_name {body.fact_name!r}. "
            f"Expected one of: {', '.join(sorted(BOOLEAN_FACTS | DATE_FACTS))}.",
        )
    if body.status not in {"scraped", "staff_confirmed", "client_reported", "unknown"}:
        raise HTTPException(status_code=400, detail=f"Invalid status {body.status!r}.")
    if body.status != "unknown" and body.value is None:
        raise HTTPException(
            status_code=400,
            detail="value is required unless status is 'unknown'.",
        )
    if body.fact_name in DATE_FACTS and body.value is not None:
        try:
            date.fromisoformat(body.value)
        except ValueError as exc:
            raise HTTPException(
                status_code=400,
                detail=f"{body.fact_name} must be an ISO-8601 date.",
            ) from exc

    if body.charge_id is not None:
        owned = connection.execute(
            """
            SELECT 1 FROM charges ch JOIN cases ca ON ca.id = ch.case_id
            WHERE ch.id = ? AND ca.client_id = ?
            """,
            (body.charge_id, client_id),
        ).fetchone()
        if owned is None:
            raise HTTPException(
                status_code=404, detail=f"No charge {body.charge_id} for this client."
            )

    connection.execute(
        """
        INSERT INTO facts
            (client_id, charge_id, fact_name, value, status, source_note, recorded_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            client_id,
            body.charge_id,
            body.fact_name,
            body.value,
            body.status,
            body.source_note,
            body.recorded_by,
        ),
    )
    connection.commit()

    return evaluate_client(
        connection,
        client_id=client_id,
        require_published=_require_published(),
        run_by="api",
    )
