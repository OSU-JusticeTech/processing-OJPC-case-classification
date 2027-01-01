"""HTTP API for the Processing/Classification UI.

Wraps workflow (same path as the temporary CLI). Run from repo root:

    PYTHONPATH=processing/src py -3.11 -m uvicorn api.server:app --reload --port 8000

The React frontend proxies /api/processing/* here during development.
"""

from __future__ import annotations

import json
import os
import sqlite3
import sys
import tempfile
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from contextvars import ContextVar
from datetime import date
from pathlib import Path
from typing import Any, Literal

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field

_SRC = Path(__file__).resolve().parent
if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))

from api import auth
from api.roles import DENIED_HEADER, account_id, account_name, permission_denied, requires
from db.connection import DEFAULT_DB_PATH, connect, database_file
from db.reparse import reparse_all
from scraper.hamilton_names import group_candidates, search_by_name
from eligibility import RulesetUnavailable, ensure_rules_ready, evaluate_client
from eligibility import rule_requests, rules_admin
from eligibility.service import select_ruleset
from eligibility.linked_cases import counted_once
from eligibility.flowchart import flowchart_payload
from eligibility.inputs import DEGREE_MAP
from eligibility.loader import load_waiting_periods
from eligibility.overrides import (
    OverrideError,
    clear_override,
    current_override,
    set_override,
)
from eligibility.seed import map_charges_to_offenses
from documents.extract import extract_findings, history_findings, worth_reading
from documents.reader import (
    UnreadableDocument,
    ocr_available,
    read_pages,
    render_page,
)
from workflow import (
    export_case_chs_xlsx,
    get_cases_from_db,
    anomalies_for_client,
    attach_named_cases,
    list_people,
    merge_clients,
    name_conflicts,
    separate_case,
    list_stored_cases,
    open_workflow_db,
    resolve_case_for_ui,
    save_validation,
    search_and_store_case,
)
from scraper.hamilton_docs import (
    AwaitingRedaction,
    CourtDocumentMeta,
    document_meta_to_dict,
    fetch_case_documents,
    fetch_case_history,
    fetch_document_bytes,
)

AUTH_MODE = auth.authentication_mode()
if AUTH_MODE == "dev":
    from api import dev_auth, dev_data

    # An env variable alone can never enable local auth under an arbitrary ASGI
    # host. The runner must already own the actual loopback listening socket.
    dev_auth.require_local_runtime()

# Startup's own connection: schema, migrations and seeding. Request handlers
# must not use it; they get one each from _require_db.
_connection: sqlite3.Connection | None = None
_client_id: int | None = None
_database_file: str | None = None
# The connection the current request has opened, if any. A list because the
# handler runs in a worker thread with a copy of this context: it can add to
# the list it was given, but a value it set here would not be seen outside.
_request_connections: ContextVar[list[sqlite3.Connection]] = ContextVar(
    "request_connections"
)
# Session-level document cache for this API process (doc_id -> (bytes, content_type, meta)).
_document_cache: dict[str, tuple[bytes, str]] = {}
_document_meta: dict[str, CourtDocumentMeta] = {}
# What each document was read to say. Reading a scan takes seconds a page.
_document_facts: dict[str, dict[str, Any]] = {}
# Documents the Clerk is redacting. Reading ahead must not ask for them again;
# a person opening one still does.
_awaiting_redaction: set[str] = set()

# Facts a reviewer may record from the UI, grouped by how their value is
# validated. These names and the facts.fact_name CHECK are kept in step: a
# name the endpoint accepts but no rule consults would report an answer as
# recorded while changing no determination, which is worse than refusing it.
BOOLEAN_FACTS = frozenset(
    {
        "victim_under_13",
        "registry_subject",
        "pending_charges_elsewhere",
        "sexual_motivation",
        # The three the law team added when they reviewed the decision diagram.
        # All attorney findings, so the UI must be able to post them: leaving
        # them out would make the engine ask three questions with no way to
        # answer, which is the exact drift the allowlist test exists to catch.
        "traffic_exception",
        "municipal_dv_similarity",
        "same_act_other_disposition",
    }
)
DATE_FACTS = frozenset({"registry_end_date", "no_bill_report_date"})
# Facts whose value is one of a fixed set of codes rather than a boolean or a
# date. 'degree' takes the charges.degree enum: the attorney reads it off the
# judgment of conviction, so the tool never has to reconstruct a degree from
# the underlying facts of the offence.
ENUM_FACTS: dict[str, frozenset[str]] = {"degree": frozenset(DEGREE_MAP)}


def _db_path() -> str:
    return os.environ.get("OJPC_DB_PATH", str(DEFAULT_DB_PATH))


def _require_published() -> bool:
    """Whether only an attorney-approved ruleset may produce answers.

    Defaults to off so development and demos work against the seeded
    in_review ruleset. The payload always reports which ruleset was used and
    whether legal validation is still pending, so this never hides itself.
    """
    return os.environ.get("OJPC_REQUIRE_PUBLISHED_RULESET", "0") == "1"


# The Vite dev server's two spellings. Deployed, the UI is served from some
# other origin, so hardcoding these would reject every real request.
DEV_ALLOWED_ORIGINS = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
)


def _allowed_origins() -> list[str]:
    """Origins permitted to call this API.

    AUTH_CORS_ORIGINS is the name both APIs share and wins when set;
    OJPC_ALLOWED_ORIGINS still works for Processing alone. Comma-separated, no
    wildcard: only the UI's own origin should be able to send a signed-in
    user's token here. Unset falls back to the dev origins, which keeps
    `npm run dev:all` working.
    """
    if os.environ.get("AUTH_CORS_ORIGINS", "").strip():
        return auth.cors_origins()
    raw = os.environ.get("OJPC_ALLOWED_ORIGINS", "").strip()
    if not raw:
        return list(DEV_ALLOWED_ORIGINS)
    origins = [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]
    if "*" in origins:
        raise RuntimeError(
            "OJPC_ALLOWED_ORIGINS cannot be '*': any website could then call "
            "this API with a signed-in user's token. "
            "List the UI's origin explicitly."
        )
    return origins or list(DEV_ALLOWED_ORIGINS)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global _connection, _client_id, _database_file
    demo_directory: tempfile.TemporaryDirectory[str] | None = None
    # Opened here and closed here, but tests may use it from another thread.
    if AUTH_MODE == "dev":
        dev_auth.require_local_runtime()
        dev_auth.sessions.clear()
        # Each request opens its own connection, so the synthetic data needs a
        # file. It lives in a temporary directory deleted at shutdown.
        demo_directory = tempfile.TemporaryDirectory(prefix="ojpc-local-demo-")
        _connection, _client_id = dev_data.open_demo_database(
            Path(demo_directory.name)
        )
    else:
        _connection, _client_id = open_workflow_db(
            _db_path(), check_same_thread=False
        )
    # Layer the rules tables and seed the bundled ruleset. Idempotent.
    ensure_rules_ready(_connection)
    _database_file = database_file(_connection)
    if _database_file is None:
        _connection.close()
        _connection = _client_id = None
        raise RuntimeError(
            "The API needs a database file. Each request opens its own "
            "connection, and an in-memory database is visible to only one."
        )
    try:
        yield
    finally:
        if _connection is not None:
            _connection.close()
            _connection = None
            _client_id = None
            _database_file = None
        if demo_directory is not None:
            demo_directory.cleanup()
        _document_cache.clear()
        _document_meta.clear()
        _document_facts.clear()
        _awaiting_redaction.clear()
        if AUTH_MODE == "dev":
            dev_auth.sessions.clear()


async def _close_request_connection() -> AsyncIterator[None]:
    """Close whatever connection this request opened, however it ended.

    Closing also rolls back anything the handler wrote and did not commit, so
    a request that fails part way leaves nothing for a later one to commit.
    """
    opened: list[sqlite3.Connection] = []
    token = _request_connections.set(opened)
    try:
        yield
    finally:
        _request_connections.reset(token)
        for connection in opened:
            connection.close()


app = FastAPI(
    title="OJPC Processing API",
    description="Case search, storage, and retrieval for the Processing team UI.",
    lifespan=lifespan,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    dependencies=[Depends(_close_request_connection)],
)

app.add_middleware(auth.EntraAuthenticationMiddleware, mode=AUTH_MODE)
if AUTH_MODE == "entra":
    # In Entra, CORS wraps authentication so permitted preflights need no token.
    # Local mode accepts only its same-origin Vite proxy, never cross-origin
    # requests that could skip the local request gates via CORS middleware.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=_allowed_origins(),
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
        # Tells the UI a refused button from a lost session. See api/roles.py.
        expose_headers=[DENIED_HEADER],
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


class FactInput(BaseModel):
    """One reviewer-supplied fact, as submitted alongside a validation.

    Same shape as FactRequest minus `recorded_by`, which the validation
    endpoint takes from the signature instead of the caller.
    """

    fact_name: str = Field(..., min_length=1)
    value: str | None = None
    charge_id: int | None = None
    status: str = Field("staff_confirmed")
    source_note: str | None = None


class ValidationSaveRequest(BaseModel):
    case_id: int
    client: dict[str, Any]
    case: dict[str, Any]
    charges: list[ChargeUpdate] = Field(default_factory=list)
    signed_by: str | None = None
    # Facts the docket cannot supply, collected on the validation screen. The
    # engine reports these as missing_facts until a human answers them, so they
    # are gathered at the same moment the reviewer signs.
    facts: list[FactInput] = Field(default_factory=list)
    as_of_date: str | None = None


class ExportRequest(BaseModel):
    case_id: int
    signed_by: str | None = None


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


class OverrideRequest(BaseModel):
    """Manual reviewer outcome for one charge + remedy (+ scenario).

    There is no author field: an override is recorded against the account that
    is signed in, taken from the verified token.
    """

    model_config = ConfigDict(extra="forbid")

    charge_id: int
    remedy: Literal["seal", "expunge"]
    scenario: Literal["default", "clumped", "not_clumped"] = "default"
    overridden_outcome: Literal[
        "likely_eligible", "likely_ineligible", "needs_review"
    ]
    reason: str = Field(..., min_length=3)


class DraftRequest(BaseModel):
    """Start an editable draft from an existing ruleset."""

    source_version: str = Field(..., min_length=1)
    new_version: str = Field(..., min_length=1)
    effective_from: str = Field(..., min_length=1)
    source_citation: str | None = None
    notes: str | None = None


class RulesetMetaRequest(BaseModel):
    """A draft's own fields. Only the ones sent are changed."""

    effective_from: str | None = None
    source_citation: str | None = None
    notes: str | None = None


class DegreeRequest(BaseModel):
    """The degree a draft assigns one statute.

    `degree=None` is a real value meaning the statute has not been read yet,
    which is not the same as 'unclassified' (read, and fixes no degree). So it
    cannot be distinguished from an omitted field, and the UI always sends it.
    """

    section: str = Field(..., min_length=1)
    subsection: str = ""
    degree: str | None = None
    degree_citation: str | None = None
    degree_note: str | None = None


class FlagRequest(BaseModel):
    """One statute-identity flag on a draft. `present=False` removes it."""

    section: str = Field(..., min_length=1)
    subsection: str = ""
    flag: str = Field(..., min_length=1)
    present: bool = True
    needs_fact_check: bool = False
    note: str | None = None


class WaitingPeriodRequest(BaseModel):
    remedy: str = Field(..., min_length=1)
    level: str = Field(..., min_length=1)
    months: int = Field(..., ge=0)
    measured_from: str = Field("discharge")
    citation: str | None = None


def _require_db() -> tuple[sqlite3.Connection, int]:
    """This request's own database connection, opened on first use.

    Never shared. Requests run on several threads at once, and on one shared
    connection they reset each other's reads and commit each other's
    half-finished writes: lists came back short, long or blank, often with no
    error. On separate connections SQLite keeps them apart.
    """
    if _database_file is None or _client_id is None:
        raise HTTPException(status_code=503, detail="Database is not initialized.")
    opened = _request_connections.get()
    if not opened:
        # Opened on a worker thread and closed on the event loop, but only
        # ever used by one of them at a time.
        opened.append(connect(_database_file, check_same_thread=False))
    return opened[0], _client_id


def _client_for_case(connection: sqlite3.Connection, case_id: int) -> int:
    """The client who owns this case.

    Not the session's demo client. Case lookup by number is deliberately not
    client-scoped (find_cases_by_number), so a case opened in the UI may belong
    to a client other than the one ensure_demo_client returns — every seeded
    case does. Evaluating the session client in that situation silently returns
    an empty assessment, because the charges hang off a different client_id.
    The record-level counts in R.C. 2953.32(A)(3) also have to be computed over
    the owning client's whole record to be correct.
    """
    row = connection.execute(
        "SELECT client_id FROM cases WHERE id = ?", (case_id,)
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail=f"No case {case_id}.")
    return int(row[0])


def _client_for_charge(connection: sqlite3.Connection, charge_id: int) -> int:
    """The client who owns the case this charge sits on.

    Same reasoning as _client_for_case, one level down. A reviewer answering
    "was the victim under 13?" on a stored case is answering it about that
    case's client, who is usually not the session's demo client. Recording the
    answer against the session client would be worse than the 404 it currently
    raises: the fact would land on a client row the engine never reads for this
    charge, so the question would come back unanswered with no sign that
    anything went wrong.
    """
    row = connection.execute(
        """
        SELECT ca.client_id FROM charges ch
        JOIN cases ca ON ca.id = ch.case_id
        WHERE ch.id = ?
        """,
        (charge_id,),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail=f"No charge {charge_id}.")
    return int(row[0])


def _check_fact(
    connection: sqlite3.Connection,
    client_id: int,
    fact: FactInput | FactRequest,
) -> None:
    """Reject a fact the schema would not accept, with a usable message.

    Mirrors the facts.fact_name / status CHECK constraints so the UI gets a
    400 naming the problem instead of an opaque IntegrityError.
    """
    accepted = BOOLEAN_FACTS | DATE_FACTS | set(ENUM_FACTS)
    if fact.fact_name not in accepted:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported fact_name {fact.fact_name!r}. "
            f"Expected one of: {', '.join(sorted(accepted))}.",
        )
    if fact.status not in {"scraped", "staff_confirmed", "client_reported", "unknown"}:
        raise HTTPException(status_code=400, detail=f"Invalid status {fact.status!r}.")
    if fact.status != "unknown" and fact.value is None:
        raise HTTPException(
            status_code=400,
            detail="value is required unless status is 'unknown'.",
        )
    if fact.fact_name in DATE_FACTS and fact.value is not None:
        try:
            date.fromisoformat(fact.value)
        except ValueError as exc:
            raise HTTPException(
                status_code=400,
                detail=f"{fact.fact_name} must be an ISO-8601 date.",
            ) from exc
    if fact.fact_name in ENUM_FACTS and fact.value is not None:
        allowed = ENUM_FACTS[fact.fact_name]
        if fact.value not in allowed:
            raise HTTPException(
                status_code=400,
                detail=f"{fact.fact_name} must be one of: "
                f"{', '.join(sorted(allowed))}.",
            )
    # A degree is a property of one charge, and the whole point of collecting
    # it is that this charge's degree is unknown. Letting it be recorded
    # client-level would apply one judgment of conviction to every charge on
    # the record.
    if fact.fact_name == "degree" and fact.charge_id is None:
        raise HTTPException(
            status_code=400,
            detail="degree must name a charge_id; it is a per-charge finding.",
        )

    if fact.charge_id is not None:
        owned = connection.execute(
            """
            SELECT 1 FROM charges ch JOIN cases ca ON ca.id = ch.case_id
            WHERE ch.id = ? AND ca.client_id = ?
            """,
            (fact.charge_id, client_id),
        ).fetchone()
        if owned is None:
            raise HTTPException(
                status_code=404, detail=f"No charge {fact.charge_id} for this client."
            )


def _insert_fact(
    connection: sqlite3.Connection,
    client_id: int,
    fact: FactInput | FactRequest,
    recorded_by: str,
) -> None:
    """Append one fact. Append-only: current_facts takes the latest row."""
    connection.execute(
        """
        INSERT INTO facts
            (client_id, charge_id, fact_name, value, status, source_note, recorded_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            client_id,
            fact.charge_id,
            fact.fact_name,
            fact.value,
            fact.status,
            fact.source_note,
            recorded_by,
        ),
    )


@app.get("/api/processing/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/processing/auth/me")
def current_user(request: Request) -> dict[str, Any]:
    return request.state.principal


@app.get("/api/processing/auth/identity")
def current_identity(request: Request) -> dict[str, str]:
    """Verified stable IDs for enrollment; this endpoint never returns client data."""
    return {name: request.state.principal[name] for name in ("tid", "oid")}


if AUTH_MODE == "dev":
    class DevLoginRequest(BaseModel):
        model_config = ConfigDict(extra="forbid")
        profile: Literal["osu-developer", "ojpc-staff", "ojpc-attorney", "ojpc-rule-editor"]

    @app.get("/api/processing/auth/dev")
    def dev_discovery() -> dict[str, Any]:
        return dev_auth.discovery()

    @app.post("/api/processing/auth/dev/login")
    def dev_login(body: DevLoginRequest) -> dict[str, Any]:
        return dev_auth.sessions.login(body.profile)

    @app.post("/api/processing/auth/dev/logout")
    def dev_logout(request: Request) -> dict[str, str]:
        dev_auth.sessions.logout(request.headers.get("authorization"))
        return {"status": "signed_out"}


@app.get("/api/processing/cases")
def list_cases() -> dict[str, Any]:
    connection, _ = _require_db()
    return {"cases": list_stored_cases(connection)}


class NameSearchRequest(BaseModel):
    last_name: str = Field(..., min_length=1)
    first_name: str = ""
    date_of_birth: str = ""
    filed_from: str = ""
    filed_to: str = ""
    courts: list[str] | None = None


@app.post("/api/processing/search/name", dependencies=[Depends(requires("processing:write"))])
def search_by_person_name(body: NameSearchRequest) -> dict[str, Any]:
    """Candidates matching a name. Never an identification.

    Returns what the Clerk prints and how little it settles. A sample
    search for one common name came back with 709 rows, 91 printing no
    date of birth and 40 name spellings each covering several dates of
    birth. Nothing here is written to the database: a person is attached
    to cases only after a reviewer picks, on /clients/from-name.
    """
    if AUTH_MODE == "dev":
        dev_data.refuse_live_search()
    result = search_by_name(
        last_name=body.last_name,
        first_name=body.first_name,
        date_of_birth=body.date_of_birth,
        courts=body.courts,
        filed_from=body.filed_from,
        filed_to=body.filed_to,
    )
    return {
        "status": result.status,
        "message": result.message,
        "query": result.query,
        "anomalies": list(result.anomalies),
        "result_count": len(result.candidates),
        "groups": group_candidates(result.candidates),
    }


class AttachNamedCasesRequest(BaseModel):
    full_name: str = Field(..., min_length=1)
    date_of_birth: str | None = None
    case_numbers: list[str] = Field(..., min_length=1)
    # The record an earlier batch of the same pull landed on.
    client_id: int | None = None


@app.post("/api/processing/clients/from-name", dependencies=[Depends(requires("processing:write"))])
def attach_cases_from_name(body: AttachNamedCasesRequest) -> dict[str, Any]:
    """Pull the cases a reviewer confirmed, all onto one person.

    A few at a time: send `deferred` back, with the `client_id`, until it is
    empty or `stopped` says why to wait.
    """
    if AUTH_MODE == "dev":
        dev_data.refuse_live_search()
    connection, _ = _require_db()
    try:
        return attach_named_cases(
            connection,
            full_name=body.full_name,
            date_of_birth=body.date_of_birth,
            case_numbers=body.case_numbers,
            client_id=body.client_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/processing/clients")
def list_clients() -> dict[str, Any]:
    """Everyone with at least one stored case."""
    connection, _ = _require_db()
    return {"clients": list_people(connection)}


class MergeClientsRequest(BaseModel):
    source_client_id: int
    target_client_id: int


@app.post("/api/processing/clients/merge", dependencies=[Depends(requires("processing:write"))])
def merge_client_records(body: MergeClientsRequest) -> dict[str, Any]:
    """Put one person's cases onto another, because they are the same person.

    Explicit on purpose. Matching people up by name automatically is how two
    different John Smiths come to share a felony tally, which is the bug
    per-case ownership exists to prevent.
    """
    connection, _ = _require_db()
    try:
        result = merge_clients(
            connection,
            source_client_id=body.source_client_id,
            target_client_id=body.target_client_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return result


@app.post("/api/processing/cases/{case_id}/separate", dependencies=[Depends(requires("processing:write"))])
def separate_case_record(case_id: int) -> dict[str, Any]:
    """Move one case onto its own record: it is not this person's."""
    connection, _ = _require_db()
    try:
        return separate_case(connection, case_id=case_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/processing/cases/integrity")
def cases_integrity(
    limit: int = Query(200, ge=1, le=5000),
) -> dict[str, Any]:
    """Re-read every stored page with today's parser and report the drift.

    This is the reparse harness, reachable without anyone remembering to run
    a script. It has to live here rather than in CI because the thing it
    checks -- a database of collected cases -- never leaves the machine the
    app runs on, by design.

    Read-only. Nothing is rewritten on the strength of a reparse: a parser
    that has got worse would otherwise overwrite good records with its own
    mistake. It reports, and a person decides.
    """
    connection, _ = _require_db()
    report = reparse_all(connection, limit=limit)
    return {
        "checked": len(report.results),
        "skipped_unparsable": report.skipped_unparsable,
        "ok": report.ok,
        "findings": [
            {
                "case_number": r.stored_case_number or r.parsed_case_number,
                "retrieved_at": r.retrieved_at,
                "status": r.status,
                "stored_charges": r.stored_charges,
                "parsed_charges": r.parsed_charges,
                "findings": list(r.findings),
            }
            for r in report.flagged
        ],
    }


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


@app.post("/api/processing/search", dependencies=[Depends(requires("processing:write"))])
def search_case(body: SearchRequest) -> dict[str, Any]:
    connection, client_id = _require_db()
    trimmed = body.case_number.strip()
    if not trimmed:
        raise HTTPException(status_code=400, detail="Case number is required.")
    if AUTH_MODE == "dev":
        dev_data.require_synthetic_case(trimmed)
        # Do not let a force-refresh request reach the live court scraper.
        if not get_cases_from_db(connection, trimmed):
            raise HTTPException(status_code=404, detail="Synthetic case not found.")

    try:
        if body.force_refresh and AUTH_MODE != "dev":
            payload = search_and_store_case(
                connection,
                client_id=client_id,
                case_number=trimmed,
                timeout=45,
            )
        else:
            payload = resolve_case_for_ui(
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
    # Harmless on the stored-case path, where nothing new was ingested.
    map_charges_to_offenses(connection)
    return payload


def _with_case_anomalies(
    payload: dict[str, Any],
    connection: sqlite3.Connection,
    client_id: int,
    case_id: int | None = None,
) -> dict[str, Any]:
    """Attach the parse warnings of every case this assessment covers.

    An assessment is only as complete as the cases under it, and it spans
    every case the client has. The warning travels on the payload so no
    screen has to work out for itself which cases were counted -- and so
    none of them can show a full set of charge cards for a client whose
    other case failed to parse.
    """
    payload["case_anomalies"] = anomalies_for_client(
        connection, client_id=client_id, case_id=case_id
    )
    # Not narrowed to case_id: the felony count spans the whole record even
    # when one case is on screen.
    payload["name_conflicts"] = name_conflicts(connection, client_id)
    payload["counted_once"] = counted_once(connection, client_id)
    return payload


@app.get("/api/processing/eligibility")
def eligibility(
    case_number: str | None = Query(None),
    client_id_param: int | None = Query(None, alias="client_id"),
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
    if client_id_param is not None:
        # The whole record: every case this person has, which is what the
        # felony tally in R.C. 2953.32(A)(1)(i) is counted over anyway.
        client_id = client_id_param
    if case_number:
        trimmed = case_number.strip()
        rows = connection.execute(
            "SELECT id, client_id FROM cases WHERE case_number = ? ORDER BY id LIMIT 1",
            (trimmed,),
        ).fetchone()
        if rows is None:
            raise HTTPException(
                status_code=404,
                detail=f"No case stored for {trimmed!r}. Search for it first.",
            )
        case_id = int(rows[0])
        # Evaluate the client who owns the case, not the session demo client.
        # See _client_for_case.
        client_id = int(rows[1])

    parsed_as_of: date | None = None
    if as_of_date:
        try:
            parsed_as_of = date.fromisoformat(as_of_date)
        except ValueError as exc:
            raise HTTPException(
                status_code=400, detail="as_of_date must be ISO-8601 (YYYY-MM-DD)."
            ) from exc

    try:
        payload = evaluate_client(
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

    return _with_case_anomalies(payload, connection, client_id, case_id)


@app.post("/api/processing/facts", dependencies=[Depends(requires("processing:write"))])
def record_fact(body: FactRequest) -> dict[str, Any]:
    """Record a reviewer-supplied fact, then re-evaluate.

    This is the loop the sponsor asked for: the engine names what it is
    missing, a human supplies it, and the determination updates with that
    answer's provenance recorded.
    """
    connection, client_id = _require_db()

    # The fact belongs to whoever owns the charge, and so does the
    # re-evaluation. A client-level fact (no charge_id) has nothing to resolve
    # against, so it stays with the session client.
    if body.charge_id is not None:
        client_id = _client_for_charge(connection, body.charge_id)

    _check_fact(connection, client_id, body)
    _insert_fact(connection, client_id, body, body.recorded_by)
    connection.commit()

    return _with_case_anomalies(
        evaluate_client(
            connection,
            client_id=client_id,
            require_published=_require_published(),
            run_by="api",
        ),
        connection,
        client_id,
    )


def _determination_from_payload(
    payload: dict[str, Any], *, charge_id: int, remedy: str, scenario: str
) -> tuple[dict[str, Any], dict[str, Any]]:
    """The engine's result for one charge/remedy/scenario, plus its charge entry."""
    entry = next(
        (c for c in payload.get("charges") or [] if c.get("charge_id") == charge_id),
        None,
    )
    if entry is None:
        raise HTTPException(status_code=404, detail=f"No charge {charge_id} in evaluation.")
    if scenario == "default":
        determination = entry.get("default") or {}
    else:
        determination = (entry.get("scenarios") or {}).get(scenario) or {}
    return determination.get(remedy) or {}, entry


def _engine_reasons_from_payload(
    payload: dict[str, Any], *, charge_id: int, remedy: str, scenario: str
) -> dict[str, Any]:
    """What the engine concluded and why, for the override record.

    Stored on the override row so the file can always show what the attorney
    disagreed with. Re-running the engine later cannot reconstruct this: the
    ruleset is chosen by date and the facts may have moved on.
    """
    result, entry = _determination_from_payload(
        payload, charge_id=charge_id, remedy=remedy, scenario=scenario
    )
    ruleset = payload.get("ruleset") or {}
    return {
        "outcome": result.get("outcome"),
        "earliest_date": result.get("earliest_date"),
        "explanation": result.get("explanation"),
        "reasons": result.get("reasons") or [],
        "conditions": result.get("conditions") or [],
        "facts_used": entry.get("facts_used") or [],
        "missing_facts": entry.get("missing_facts") or [],
        "ruleset_version": ruleset.get("version"),
        "ruleset_status": ruleset.get("status"),
        "engine_version": payload.get("engine_version"),
        "spec": payload.get("spec"),
        "as_of_date": payload.get("as_of_date"),
    }


def _engine_outcome_from_payload(
    payload: dict[str, Any], *, charge_id: int, remedy: str, scenario: str
) -> str:
    result, _ = _determination_from_payload(
        payload, charge_id=charge_id, remedy=remedy, scenario=scenario
    )
    outcome = result.get("outcome")
    if outcome not in ("likely_eligible", "likely_ineligible", "needs_review"):
        raise HTTPException(
            status_code=409,
            detail="Could not resolve the automatic engine outcome for this remedy.",
        )
    return outcome


@app.post("/api/processing/eligibility/overrides")
def save_eligibility_override(
    body: OverrideRequest,
    user: dict[str, Any] = Depends(requires("results:override")),
) -> dict[str, Any]:
    """Save a manual reviewer outcome for one charge/remedy without changing rules."""
    connection, _ = _require_db()
    client_id = _client_for_charge(connection, body.charge_id)

    try:
        payload = evaluate_client(
            connection,
            client_id=client_id,
            require_published=_require_published(),
            persist=False,
            run_by="api",
            # The engine's own answer goes on the record even while the
            # result is on hold for everyone.
            holds=[],
        )
    except RulesetUnavailable as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    engine_outcome = _engine_outcome_from_payload(
        payload,
        charge_id=body.charge_id,
        remedy=body.remedy,
        scenario=body.scenario,
    )
    try:
        set_override(
            connection,
            charge_id=body.charge_id,
            remedy=body.remedy,
            scenario=body.scenario,
            overridden_outcome=body.overridden_outcome,
            reason=body.reason,
            overridden_by=account_name(user),
            overridden_by_account=account_id(user),
            engine_outcome=engine_outcome,
            input_sha256=payload.get("input_sha256"),
            engine_reasons=_engine_reasons_from_payload(
                payload,
                charge_id=body.charge_id,
                remedy=body.remedy,
                scenario=body.scenario,
            ),
        )
    except OverrideError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return _with_case_anomalies(
        evaluate_client(
            connection,
            client_id=client_id,
            require_published=_require_published(),
            run_by="api",
        ),
        connection,
        client_id,
    )


class ClearOverrideRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    charge_id: int
    remedy: Literal["seal", "expunge"]
    scenario: Literal["default", "clumped", "not_clumped"] = "default"
    reason: str | None = None


@app.post("/api/processing/eligibility/overrides/clear")
def clear_eligibility_override(
    body: ClearOverrideRequest,
    user: dict[str, Any] = Depends(requires("results:override")),
) -> dict[str, Any]:
    """Remove an active override and return to the automatic engine outcome."""
    connection, _ = _require_db()
    client_id = _client_for_charge(connection, body.charge_id)

    try:
        payload = evaluate_client(
            connection,
            client_id=client_id,
            require_published=_require_published(),
            persist=False,
            run_by="api",
            # The engine's own answer goes on the record even while the
            # result is on hold for everyone.
            holds=[],
        )
    except RulesetUnavailable as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    engine_outcome = _engine_outcome_from_payload(
        payload,
        charge_id=body.charge_id,
        remedy=body.remedy,
        scenario=body.scenario,
    )
    try:
        clear_override(
            connection,
            charge_id=body.charge_id,
            remedy=body.remedy,
            scenario=body.scenario,
            reason=body.reason or "Override removed; return to automatic result.",
            overridden_by=account_name(user),
            overridden_by_account=account_id(user),
            engine_outcome=engine_outcome,
            input_sha256=payload.get("input_sha256"),
        )
    except OverrideError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return _with_case_anomalies(
        evaluate_client(
            connection,
            client_id=client_id,
            require_published=_require_published(),
            run_by="api",
        ),
        connection,
        client_id,
    )


@app.get("/api/processing/cases/documents")
def case_documents(
    case_number: str = Query(..., min_length=1),
) -> dict[str, Any]:
    trimmed = case_number.strip()
    try:
        if AUTH_MODE == "dev":
            docs, anomalies = dev_data.synthetic_documents(trimmed), []
        else:
            listing = fetch_case_documents(trimmed, timeout=45)
            docs, anomalies = listing.documents, list(listing.anomalies)
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=502,
            detail=f"Could not load court documents: {type(exc).__name__}: {exc}",
        ) from exc

    for meta in docs:
        _document_meta[meta.doc_id] = meta

    # Titles and typed sentences. Without them the reviewer still has the
    # documents, so a failure here only costs the autofill.
    history: list[Any] = []
    history_error = None
    # The history is on the live Clerk site, so local development has none.
    if AUTH_MODE != "dev":
        try:
            history = fetch_case_history(trimmed, timeout=45)
        except Exception as exc:  # noqa: BLE001
            history_error = f"{type(exc).__name__}: {exc}"
    titles = {row.doc_id: row.title for row in history if row.doc_id}
    can_read = ocr_available()
    # Nearly all of these are scans. Without OCR, downloading them would only
    # cost the Clerk requests.
    reading = worth_reading(docs, titles) if can_read else []

    return {
        "case_number": trimmed,
        "documents": [
            {**document_meta_to_dict(d), "title": titles.get(d.doc_id)}
            for d in docs
        ],
        # The documents to read for autofill, in order, and what the typed
        # history already says.
        "autofill": {
            "doc_ids": [d for d in reading if d not in _awaiting_redaction],
            "history_findings": history_findings(history),
            "can_read_scans": can_read,
            "error": history_error,
        },
        # An empty list for a bad reason must not look like a case with no
        # filings.
        "anomalies": anomalies,
    }


def _document_bytes(doc_id: str) -> tuple[bytes, str, bool]:
    """A listed document's bytes and type, and whether they were cached."""
    if AUTH_MODE == "dev":
        return dev_data.synthetic_pdf(doc_id), "application/pdf", False
    if doc_id in _document_cache:
        return (*_document_cache[doc_id], True)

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
    except AwaitingRedaction as exc:
        _awaiting_redaction.add(doc_id)
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=502,
            detail=f"Document download failed: {type(exc).__name__}: {exc}",
        ) from exc

    _awaiting_redaction.discard(doc_id)
    _document_cache[doc_id] = (content, content_type)
    return content, content_type, False


@app.get("/api/processing/cases/documents/{doc_id}")
def get_document(doc_id: str) -> Response:
    content, content_type, cached = _document_bytes(doc_id)
    return Response(
        content=content,
        media_type=content_type,
        headers={
            "Cache-Control": "private, max-age=3600",
            "X-Document-Cache": "HIT" if cached else "MISS",
        },
    )


@app.get("/api/processing/cases/documents/{doc_id}/facts")
def document_facts(doc_id: str) -> dict[str, Any]:
    """What a document says that the validation form asks for, and where.

    Read on this machine and not written to the database. These are
    suggestions: nothing is stored until a reviewer checks and signs them.
    """
    if doc_id in _document_facts:
        return _document_facts[doc_id]
    content, _, _ = _document_bytes(doc_id)
    meta = _document_meta.get(doc_id)
    try:
        pages, page_count = read_pages(content)
    except UnreadableDocument as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    facts = {
        "doc_id": doc_id,
        "page_count": page_count,
        # A page past the limit or one OCR failed on is a page whose facts
        # are missing, which must not look like a page that states none.
        "unread_pages": page_count - sum(1 for p in pages if p.text.strip()),
        "findings": extract_findings(pages, meta),
    }
    _document_facts[doc_id] = facts
    return facts


@app.get("/api/processing/cases/documents/{doc_id}/pages/{page}")
def document_page(doc_id: str, page: int) -> Response:
    """One page as an image, for the browser to draw a highlight over."""
    content, _, _ = _document_bytes(doc_id)
    try:
        image = render_page(content, page)
    except UnreadableDocument as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except IndexError as exc:
        raise HTTPException(status_code=404, detail=f"No page {page}.") from exc
    return Response(
        content=image,
        media_type="image/png",
        headers={"Cache-Control": "private, max-age=3600"},
    )


@app.post("/api/processing/cases/validate", dependencies=[Depends(requires("processing:write"))])
def validate_case(body: ValidationSaveRequest) -> dict[str, Any]:
    """Save the reviewer's validation, then run eligibility on what they signed.

    The run happens here rather than on the summary screen so the determination
    is tied to the exact signed inputs: the reviewer confirms the facts, signs,
    and the engine evaluates that state in the same request. evaluate_client
    records the input hash, so the verdict shown stays reproducible.
    """
    connection, _ = _require_db()
    client_id = _client_for_case(connection, body.case_id)

    # Validate every fact before writing anything, so a bad one cannot leave
    # the validation half-saved.
    for fact in body.facts:
        _check_fact(connection, client_id, fact)

    parsed_as_of: date | None = None
    if body.as_of_date:
        try:
            parsed_as_of = date.fromisoformat(body.as_of_date)
        except ValueError as exc:
            raise HTTPException(
                status_code=400, detail="as_of_date must be ISO-8601 (YYYY-MM-DD)."
            ) from exc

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

    recorded_by = body.signed_by or "ui"
    for fact in body.facts:
        _insert_fact(connection, client_id, fact, recorded_by)
    if body.facts:
        connection.commit()

    # Charges edited on the validation screen may now carry a statute code that
    # maps to a ruleset offense, which gates the violence / sexually-oriented
    # classification.
    map_charges_to_offenses(connection)

    # The validation is committed at this point. An evaluation failure must not
    # discard it, so the error is reported alongside the saved case instead of
    # replacing the response with a 4xx/5xx.
    eligibility_payload: dict[str, Any] | None = None
    eligibility_error: str | None = None
    try:
        eligibility_payload = _with_case_anomalies(
            evaluate_client(
                connection,
                client_id=client_id,
                as_of_date=parsed_as_of,
                require_published=_require_published(),
                case_id=body.case_id,
                run_by=recorded_by,
            ),
            connection,
            client_id,
            body.case_id,
        )
    except RulesetUnavailable as exc:
        eligibility_error = str(exc)
    except Exception as exc:  # noqa: BLE001 - surface engine failures to the UI
        eligibility_error = f"{type(exc).__name__}: {exc}"

    return {
        "case": case,
        "signed_by": body.signed_by,
        "notice": "Validation saved.",
        "eligibility": eligibility_payload,
        "eligibility_error": eligibility_error,
    }


def _active_overrides_for_case(
    connection: sqlite3.Connection, case_id: int
) -> list[dict[str, Any]]:
    """Charges on this case whose latest override row is still a `set`.

    A cleared override is not active, so clearing one unblocks the export
    without any extra step.
    """
    charges = connection.execute(
        "SELECT id FROM charges WHERE case_id = ? ORDER BY count_number, id",
        (case_id,),
    ).fetchall()

    found: list[dict[str, Any]] = []
    for row in charges:
        charge_id = int(row["id"])
        for remedy in ("seal", "expunge"):
            for scenario in ("default", "clumped", "not_clumped"):
                active = current_override(
                    connection,
                    charge_id=charge_id,
                    remedy=remedy,
                    scenario=scenario,
                )
                if active:
                    found.append(
                        {
                            "charge_id": charge_id,
                            "remedy": remedy,
                            "scenario": scenario,
                            "overridden_outcome": active["overridden_outcome"],
                            "overridden_by": active["overridden_by"],
                        }
                    )
    return found


def _refuse_held_export(connection: sqlite3.Connection, case_id: int) -> None:
    """Refuse a workbook that would carry a result from a questioned rule.

    The workbook is built from the recorded assessment, which holds the
    engine's own answer, so the hold on screen has to be applied here too. An
    assessment made before a rule was corrected is refused for the same reason.
    """
    client_id = _client_for_case(connection, case_id)
    latest = connection.execute(
        "SELECT MAX(id) FROM evaluations WHERE client_id = ?", (client_id,)
    ).fetchone()[0]
    if latest is None:
        return
    try:
        live = select_ruleset(connection, require_published=_require_published())
    except RulesetUnavailable:
        return
    rule_requests.settle(connection, live["id"])

    def affected(holds: list[dict[str, Any]]) -> str:
        if not holds:
            return ""
        payload = evaluate_client(
            connection,
            client_id=client_id,
            case_id=case_id,
            require_published=_require_published(),
            persist=False,
            holds=holds,
        )
        return "; ".join(dict.fromkeys(hold["rule"] for hold in payload["holds"]))

    if rules := affected(rule_requests.active_holds(connection)):
        raise HTTPException(
            status_code=409,
            detail=(
                "This case has results on hold, because a rule they use is "
                f"under review: {rules}. It can be exported once the hold is "
                "lifted."
            ),
        )
    if rules := affected(rule_requests.corrected_since(connection, int(latest))):
        raise HTTPException(
            status_code=409,
            detail=(
                "A rule this case uses has been corrected since it was last "
                f"assessed: {rules}. Open the case again to assess it under the "
                "corrected rule, then export."
            ),
        )


@app.post("/api/processing/cases/export", dependencies=[Depends(requires("processing:write"))])
def export_case(body: ExportRequest) -> Response:
    connection, _ = _require_db()

    # The workbook is built from `evaluation_results`, which records what the
    # engine decided and knows nothing about overrides. Exporting a case with
    # an active override therefore hands the Submission team the engine's
    # answer and silently drops the attorney's, and the Submission side picks
    # the filing by matching words in that cell. Rather than ship an artifact
    # that contradicts the screen, refuse, and say which charge is holding it.
    blocking = _active_overrides_for_case(connection, body.case_id)
    if blocking:
        listed = ", ".join(
            f"charge {o['charge_id']} ({o['remedy']} -> {o['overridden_outcome']}"
            f", by {o['overridden_by']})"
            for o in blocking
        )
        raise HTTPException(
            status_code=409,
            detail=(
                "This case has an attorney override the CHS workbook cannot yet "
                "carry, so exporting it would send the Submission team the "
                f"automatic result instead of the override: {listed}. "
                "The override and the engine's reasoning at the time are saved "
                "on the record. Remove the override to export the automatic "
                "determination, or export once the workbook carries overrides."
            ),
        )

    _refuse_held_export(connection, body.case_id)

    try:
        content = export_case_chs_xlsx(
            connection,
            case_id=body.case_id,
            signed_by=body.signed_by,
        )
        if AUTH_MODE == "dev":
            content = dev_data.sign_dev_workbook(content)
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


# ---------------------------------------------------------------------------
# Law rules: read any ruleset, edit a draft, export the seed file to commit.
# See eligibility/rules_admin.py for why only a draft is writable.
# ---------------------------------------------------------------------------


def _admin_error(exc: rules_admin.RulesetAdminError) -> HTTPException:
    """400 for a malformed request, 409 for a target that is not writable.

    The distinction matters to the UI: a 400 means fix the input, and a 409
    means the ruleset itself is the problem and the remedy is to start a draft.
    """
    status = 409 if isinstance(exc, rules_admin.RulesetNotEditable) else 400
    return HTTPException(status_code=status, detail=str(exc))


@app.get("/api/processing/rulesets")
def list_rulesets() -> dict[str, Any]:
    connection, _ = _require_db()
    return {
        "rulesets": rules_admin.list_rulesets(connection),
        "degrees": list(rules_admin.DEGREES),
        "flags": list(rules_admin.FLAGS),
        "remedies": list(rules_admin.REMEDIES),
        "levels": list(rules_admin.LEVELS),
        "measured_from": list(rules_admin.MEASURED_FROM),
    }


@app.get("/api/processing/rulesets/{version}")
def get_ruleset(version: str) -> dict[str, Any]:
    connection, _ = _require_db()
    try:
        return rules_admin.ruleset_detail(connection, version)
    except rules_admin.RulesetAdminError as exc:
        raise _admin_error(exc) from exc


@app.get("/api/processing/rulesets/{version}/flowchart")
def get_ruleset_flowchart(version: str) -> dict[str, Any]:
    """The decision logic as a chart, drawn with this ruleset's periods."""
    connection, _ = _require_db()
    try:
        detail = rules_admin.ruleset_detail(connection, version)
    except rules_admin.RulesetAdminError as exc:
        raise _admin_error(exc) from exc
    return {
        **detail,
        "charts": flowchart_payload(
            load_waiting_periods(connection, detail["ruleset"]["id"])
        ),
    }


@app.post("/api/processing/rulesets", dependencies=[Depends(requires("rules:write"))])
def create_ruleset_draft(body: DraftRequest) -> dict[str, Any]:
    connection, _ = _require_db()
    try:
        return rules_admin.create_draft(
            connection,
            source_version=body.source_version,
            new_version=body.new_version,
            effective_from=body.effective_from,
            source_citation=body.source_citation,
            notes=body.notes,
        )
    except rules_admin.RulesetAdminError as exc:
        raise _admin_error(exc) from exc


@app.patch("/api/processing/rulesets/{version}", dependencies=[Depends(requires("rules:write"))])
def patch_ruleset_meta(version: str, body: RulesetMetaRequest) -> dict[str, Any]:
    connection, _ = _require_db()
    try:
        return rules_admin.update_ruleset_meta(
            connection,
            version=version,
            effective_from=body.effective_from,
            source_citation=body.source_citation,
            notes=body.notes,
        )
    except rules_admin.RulesetAdminError as exc:
        raise _admin_error(exc) from exc


@app.delete("/api/processing/rulesets/{version}", dependencies=[Depends(requires("rules:write"))])
def delete_ruleset_draft(version: str) -> dict[str, Any]:
    connection, _ = _require_db()
    try:
        rules_admin.discard_draft(connection, version=version)
    except rules_admin.RulesetAdminError as exc:
        raise _admin_error(exc) from exc
    return {"discarded": version}


@app.put("/api/processing/rulesets/{version}/degree", dependencies=[Depends(requires("rules:write"))])
def put_offense_degree(
    version: str, body: DegreeRequest, request: Request
) -> dict[str, Any]:
    connection, _ = _require_db()
    try:
        return rules_admin.set_offense_degree(
            connection,
            version=version,
            section=body.section,
            subsection=body.subsection,
            degree=body.degree,
            degree_citation=body.degree_citation,
            degree_note=body.degree_note,
            edited_by=account_name(request.state.principal),
        )
    except rules_admin.RulesetAdminError as exc:
        raise _admin_error(exc) from exc


@app.put("/api/processing/rulesets/{version}/flag", dependencies=[Depends(requires("rules:write"))])
def put_offense_flag(version: str, body: FlagRequest) -> dict[str, Any]:
    connection, _ = _require_db()
    try:
        return rules_admin.set_offense_flag(
            connection,
            version=version,
            section=body.section,
            subsection=body.subsection,
            flag=body.flag,
            present=body.present,
            needs_fact_check=body.needs_fact_check,
            note=body.note,
        )
    except rules_admin.RulesetAdminError as exc:
        raise _admin_error(exc) from exc


@app.put("/api/processing/rulesets/{version}/waiting-period", dependencies=[Depends(requires("rules:write"))])
def put_waiting_period(
    version: str, body: WaitingPeriodRequest
) -> dict[str, Any]:
    connection, _ = _require_db()
    try:
        return rules_admin.set_waiting_period(
            connection,
            version=version,
            remedy=body.remedy,
            level=body.level,
            months=body.months,
            measured_from=body.measured_from,
            citation=body.citation,
        )
    except rules_admin.RulesetAdminError as exc:
        raise _admin_error(exc) from exc


@app.get("/api/processing/rulesets/{version}/export")
def export_ruleset_seed(version: str) -> Response:
    """The seed JSON to commit. This file, not the browser, is the audit trail."""
    connection, _ = _require_db()
    try:
        seed = rules_admin.export_seed(connection, version)
    except rules_admin.RulesetAdminError as exc:
        raise _admin_error(exc) from exc

    filename = f"ruleset_{version.replace('-', '_').replace('.', '_')}.json"
    return Response(
        content=json.dumps(seed, indent=1, ensure_ascii=False) + "\n",
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ---------------------------------------------------------------------------
# Rule change requests: anyone may question a rule, which holds the results
# that use it until somebody else reviews it. See eligibility/rule_requests.py.
# ---------------------------------------------------------------------------


class RuleChangeRequest(BaseModel):
    """One rule that looks wrong, and why. Always about a specific rule."""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["offense", "waiting_period"]
    section: str | None = None
    subsection: str = ""
    remedy: Literal["seal", "expunge"] | None = None
    level: str | None = None
    description: str = Field(..., min_length=3, max_length=2000)


class RuleReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: Literal["accept", "reject"]
    note: str = Field(..., min_length=3, max_length=2000)


def _actor(user: dict[str, Any]) -> rule_requests.Actor:
    return rule_requests.Actor(account=account_id(user), name=account_name(user))


def _live_ruleset_id(connection: sqlite3.Connection) -> int:
    try:
        return select_ruleset(connection, require_published=_require_published())["id"]
    except RulesetUnavailable as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


def _rule_requests_for(
    connection: sqlite3.Connection, user: dict[str, Any]
) -> dict[str, Any]:
    """The list, with what this account may do about each one."""
    may_review = "rules:review" in user["permissions"]
    may_review_own = "rules:review_own" in user["permissions"]
    requests = rule_requests.list_requests(connection)
    for item in requests:
        own = item.pop("requested_by_account") == account_id(user)
        for review in item["reviews"]:
            review.pop("reviewed_by_account")
        item["own"] = own
        item["can_review"] = (
            item["holding"] and may_review and (may_review_own or not own)
        )
    return {"requests": requests}


@app.get("/api/processing/rule-requests")
def list_rule_requests(
    user: dict[str, Any] = Depends(requires("rules:read")),
) -> dict[str, Any]:
    connection, _ = _require_db()
    rule_requests.settle(connection, _live_ruleset_id(connection))
    return _rule_requests_for(connection, user)


@app.post("/api/processing/rule-requests")
def create_rule_request(
    body: RuleChangeRequest,
    user: dict[str, Any] = Depends(requires("rules:request")),
) -> dict[str, Any]:
    connection, _ = _require_db()
    try:
        rule_requests.create_request(
            connection,
            live_ruleset_id=_live_ruleset_id(connection),
            target_kind=body.kind,
            section=body.section,
            subsection=body.subsection,
            remedy=body.remedy,
            level=body.level,
            description=body.description,
            actor=_actor(user),
        )
    except rule_requests.RuleRequestError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _rule_requests_for(connection, user)


@app.post("/api/processing/rule-requests/{request_id}/review")
def review_rule_request(
    request_id: int,
    body: RuleReviewRequest,
    user: dict[str, Any] = Depends(requires("rules:review")),
) -> dict[str, Any]:
    connection, _ = _require_db()
    live = _live_ruleset_id(connection)
    # A correction may have landed since the reviewer opened the page.
    rule_requests.settle(connection, live)
    try:
        rule_requests.review_request(
            connection,
            request_id=request_id,
            decision=body.decision,
            note=body.note,
            actor=_actor(user),
            may_review_own="rules:review_own" in user["permissions"],
        )
    except rule_requests.OwnRequest as exc:
        raise permission_denied(str(exc)) from exc
    except rule_requests.RuleRequestClosed as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except rule_requests.RuleRequestError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    rule_requests.settle(connection, live)
    return _rule_requests_for(connection, user)
