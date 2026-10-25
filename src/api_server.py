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
from fastapi.responses import Response
from pydantic import BaseModel, Field

_SRC = Path(__file__).resolve().parent
if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))

from db.connection import DEFAULT_DB_PATH  # noqa: E402
from processing_workflow import (  # noqa: E402
    export_case_chs_xlsx,
    get_cases_from_db,
    list_stored_cases,
    open_workflow_db,
    resolve_case_for_ui,
    save_validation,
    search_and_store_case,
)
from scraper.hamilton_docs import (  # noqa: E402
    CourtDocumentMeta,
    document_meta_to_dict,
    fetch_document_bytes,
    list_case_documents,
)

_connection: sqlite3.Connection | None = None
_client_id: int | None = None
# Session-level document cache for this API process (doc_id -> (bytes, content_type, meta)).
_document_cache: dict[str, tuple[bytes, str]] = {}
_document_meta: dict[str, CourtDocumentMeta] = {}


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
        _document_cache.clear()
        _document_meta.clear()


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
    force_refresh: bool = False


class ChargeUpdate(BaseModel):
    id: int
    count_number: int | None = None
    raw_offense_text: str = ""
    raw_statute_code: str | None = None
    degree: str | None = None
    outcome: str | None = None
    disposition_raw: str | None = None
    disposition_date: str | None = None
    sentence: str | None = None
    final_discharge_date: str | None = None
    restitution_owed: bool | None = None
    money_owed: bool | None = None
    eligible: bool | None = None
    notes: str | None = None


class ValidationSaveRequest(BaseModel):
    case_id: int
    client: dict[str, Any]
    case: dict[str, Any]
    charges: list[ChargeUpdate] = Field(default_factory=list)
    signed_by: str | None = None


class ExportRequest(BaseModel):
    case_id: int
    signed_by: str | None = None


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
    return {
        "case_number": trimmed,
        "stored_cases": stored,
        "case": stored[0],
    }


@app.post("/api/processing/search")
def search_case(body: SearchRequest) -> dict[str, Any]:
    connection, client_id = _require_db()
    trimmed = body.case_number.strip()
    if not trimmed:
        raise HTTPException(status_code=400, detail="Case number is required.")

    try:
        if body.force_refresh:
            return search_and_store_case(
                connection,
                client_id=client_id,
                case_number=trimmed,
                timeout=45,
            )
        return resolve_case_for_ui(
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


@app.get("/api/processing/cases/documents")
def case_documents(
    case_number: str = Query(..., min_length=1),
) -> dict[str, Any]:
    trimmed = case_number.strip()
    try:
        docs = list_case_documents(trimmed, timeout=45)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=502,
            detail=f"Could not load court documents: {type(exc).__name__}: {exc}",
        ) from exc

    for meta in docs:
        _document_meta[meta.doc_id] = meta

    return {
        "case_number": trimmed,
        "documents": [document_meta_to_dict(d) for d in docs],
    }


@app.get("/api/processing/cases/documents/{doc_id}")
def get_document(doc_id: str) -> Response:
    if doc_id in _document_cache:
        content, content_type = _document_cache[doc_id]
        return Response(
            content=content,
            media_type=content_type,
            headers={
                "Cache-Control": "private, max-age=3600",
                "X-Document-Cache": "HIT",
            },
        )

    meta = _document_meta.get(doc_id)
    if meta is None:
        raise HTTPException(
            status_code=404,
            detail=(
                "Document metadata was not found. "
                "Reload the court documents list and try again."
            ),
        )
    if not meta.available:
        raise HTTPException(
            status_code=403,
            detail=meta.unavailable_reason or "Document is not available.",
        )

    try:
        content, content_type = fetch_document_bytes(meta, timeout=90)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=502,
            detail=f"Document download failed: {type(exc).__name__}: {exc}",
        ) from exc

    _document_cache[doc_id] = (content, content_type)
    return Response(
        content=content,
        media_type=content_type,
        headers={
            "Cache-Control": "private, max-age=3600",
            "X-Document-Cache": "MISS",
        },
    )


@app.post("/api/processing/cases/validate")
def validate_case(body: ValidationSaveRequest) -> dict[str, Any]:
    connection, _ = _require_db()
    try:
        case = save_validation(
            connection,
            case_id=body.case_id,
            client=body.client,
            case_fields=body.case,
            charges=[c.model_dump() for c in body.charges],
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=500,
            detail=f"Could not save validation: {type(exc).__name__}: {exc}",
        ) from exc

    return {
        "case": case,
        "signed_by": body.signed_by,
        "notice": "Validation saved.",
    }


@app.post("/api/processing/cases/export")
def export_case(body: ExportRequest) -> Response:
    connection, _ = _require_db()
    try:
        content = export_case_chs_xlsx(
            connection,
            case_id=body.case_id,
            signed_by=body.signed_by,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=500,
            detail=f"Export failed: {type(exc).__name__}: {exc}",
        ) from exc

    filename = f"CHS_case_{body.case_id}.xlsx"
    return Response(
        content=content,
        media_type=(
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        ),
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
