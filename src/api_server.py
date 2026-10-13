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
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

_SRC = Path(__file__).resolve().parent
if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))

from db.connection import DEFAULT_DB_PATH  # noqa: E402
from processing_workflow import (  # noqa: E402
    get_cases_from_db,
    list_stored_cases,
    open_workflow_db,
    search_and_store_case,
)

_connection: sqlite3.Connection | None = None
_client_id: int | None = None


def _db_path() -> str:
    return os.environ.get("OJPC_DB_PATH", str(DEFAULT_DB_PATH))


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global _connection, _client_id
    # FastAPI may run sync endpoints on worker threads; allow shared use.
    _connection, _client_id = open_workflow_db(
        _db_path(), check_same_thread=False
    )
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
        return search_and_store_case(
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
