"""Isolated, synthetic-only Processing data and local CHS export signatures."""

from __future__ import annotations

import hashlib
import hmac
import importlib.util
import io
import sqlite3
import struct
import zipfile
from contextlib import redirect_stdout
from pathlib import Path

from fastapi import HTTPException

from api.dev_auth import local_secret
from workflow import open_workflow_db
from scraper.hamilton_docs import CourtDocumentMeta

CASE_NUMBERS = frozenset(f"SYN-{number}" for number in range(1001, 1013))


def open_demo_database(directory: Path) -> tuple[sqlite3.Connection, int]:
    """Seed a new database in `directory`, which the caller deletes.

    Never consults OJPC_DB_PATH or opens the real database in local mode.
    """
    connection, client_id = open_workflow_db(
        directory / "demo.sqlite", check_same_thread=False
    )
    seed_path = Path(__file__).resolve().parents[2] / "scripts" / "seed_demo_data.py"
    spec = importlib.util.spec_from_file_location("ojpc_local_demo_seed", seed_path)
    if spec is None or spec.loader is None:
        connection.close()
        raise RuntimeError("The bundled synthetic seed is missing")
    try:
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        with redirect_stdout(io.StringIO()):
            module.seed(connection)
    except Exception:
        connection.close()
        raise
    return connection, client_id


def require_synthetic_case(case_number: str) -> None:
    if case_number not in CASE_NUMBERS:
        raise HTTPException(
            # Not 403: the UI treats that as lost access and ends the session.
            status_code=422,
            detail="Local development uses only synthetic cases SYN-1001 through SYN-1012. Live court access is disabled.",
        )


def refuse_live_search() -> None:
    """Name search reads the live court site, which has no synthetic stand-in."""
    raise HTTPException(
        status_code=422,
        detail="Name search is not available in local development, because it searches the live court site. Search for a synthetic case number, SYN-1001 through SYN-1012.",
    )


def synthetic_documents(case_number: str) -> list[CourtDocumentMeta]:
    require_synthetic_case(case_number)
    return [CourtDocumentMeta(
        doc_id=f"local-{case_number}", date_filed="2020-01-01",
        document_type="Synthetic docket fixture", notes="Invented local demo document. Not a court record.",
        pages="1", path_link=None, case_number=case_number, must_redact="",
        doc_token=None, available=True,
    )]


def synthetic_pdf(doc_id: str) -> bytes:
    if not doc_id.startswith("local-") or doc_id[6:] not in CASE_NUMBERS:
        raise HTTPException(status_code=404, detail="Synthetic document not found.")
    case_number = doc_id[6:]
    # A small, valid one-page PDF built entirely from fixed synthetic strings.
    stream = (
        "BT /F1 18 Tf 50 740 Td (SYNTHETIC LOCAL DEVELOPMENT) Tj "
        f"0 -30 Td /F1 12 Tf (Case {case_number} - invented fixture) Tj "
        "0 -25 Td (Not client data. Not a court record.) Tj ET"
    ).encode("ascii")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length " + str(len(stream)).encode("ascii") + b" >>\nstream\n" + stream + b"\nendstream",
    ]
    content = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for number, value in enumerate(objects, start=1):
        offsets.append(len(content))
        content.extend(f"{number} 0 obj\n".encode("ascii") + value + b"\nendobj\n")
    xref = len(content)
    content.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode("ascii"))
    for offset in offsets[1:]:
        content.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
    content.extend(f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode("ascii"))
    return bytes(content)


def sign_dev_workbook(content: bytes) -> bytes:
    """Bind a generated XLSX to this launcher; Java verifies before parsing it.

    HMAC covers the original ZIP with an empty comment. Only the final EOCD
    comment length and comment bytes change, so Java can recover exact bytes.
    """
    if len(content) < 22 or content[-22:-18] != b"PK\x05\x06" or content[-2:] != b"\x00\x00":
        raise ValueError("Expected an XLSX ZIP archive with an empty comment")
    with zipfile.ZipFile(io.BytesIO(content)) as workbook:
        if workbook.comment or "[Content_Types].xml" not in workbook.namelist():
            raise ValueError("Expected an XLSX archive")
    signature = hmac.new(local_secret(), content, hashlib.sha256).hexdigest()
    comment = f"OJPC-LOCAL-DEV:v1:{signature}".encode("ascii")
    return content[:-2] + struct.pack("<H", len(comment)) + comment
