"""Hamilton County Clerk court-document listing and PDF retrieval.

Documents appear on case_summary.php?sec=doc as rows in #case_docs_table.
Each openable row posts hidden fields to image_view_stream.php and returns a PDF.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlencode

import requests
from bs4 import BeautifulSoup

from scraper.hamilton_clerk import (
    ClerkSession,
    build_search_params,
    clerk_base_url,
    normalize_case_number,
    search_url,
)


def doc_list_url() -> str:
    """Case summary page; the documents table lives on ?sec=doc."""
    return f"{clerk_base_url()}/data/case_summary.php"


def doc_stream_url() -> str:
    """Endpoint that streams one document's PDF bytes."""
    return f"{clerk_base_url()}/data/image_view_stream.php"


@dataclass(frozen=True)
class CourtDocumentMeta:
    """One row from the Clerk documents table."""

    doc_id: str
    date_filed: str
    document_type: str
    notes: str
    pages: str
    path_link: str | None
    case_number: str
    must_redact: str
    doc_token: str | None
    available: bool
    unavailable_reason: str | None = None


@dataclass(frozen=True)
class DocumentListing:
    """Documents for a case, plus any reason the list should not be trusted.

    The listing used to be a bare list, and every failure -- a 500 from the
    site, a renamed table -- came back as an empty one. On screen that is
    indistinguishable from a case that genuinely has no filings, which is
    the same silent-smaller answer the case summary parser was fixed for.
    """

    documents: list[CourtDocumentMeta]
    anomalies: list[str]


def fetch_case_documents(
    case_number: str,
    *,
    session: requests.Session | None = None,
    timeout: float = 45,
) -> DocumentListing:
    """Document metadata for a case, and whether the list can be trusted."""
    case_number = normalize_case_number(case_number)
    if not case_number:
        return DocumentListing([], [])

    _, courts = build_search_params(case_number)
    owns_session = session is None
    session = session or ClerkSession()

    try:
        # Establish cookies the same way a browser search would.
        session.get(search_url(), timeout=timeout)
        params: dict[str, str] = {
            "sec": "doc",
            "casenumber": case_number,
        }
        for court in courts:
            params[court] = "on"
        url = f"{doc_list_url()}?{urlencode(params)}"
        response = session.get(
            url, headers={"Referer": search_url()}, timeout=timeout
        )
        if response.status_code != 200:
            return DocumentListing(
                [],
                [
                    "The court documents list could not be loaded "
                    f"(HTTP {response.status_code}). This case may have "
                    "filings that are not shown."
                ],
            )
        soup = BeautifulSoup(response.text, "html.parser")
        table = soup.find("table", id="case_docs_table")
        if not table:
            return DocumentListing(
                [],
                [
                    "No court documents table was on the page. Either this "
                    "case has no filings, or the Clerk has changed the page "
                    "-- check the case on the Clerk's own site."
                ],
            )

        docs: list[CourtDocumentMeta] = []
        rows_seen = 0
        for tr in table.find_all("tr"):
            cells = tr.find_all("td")
            # Counted before the shape check, not after: a table whose
            # columns shrank has data rows that parse to nothing, and
            # counting only the ones we understood would report no rows at
            # all and no anomaly either.
            if cells:
                rows_seen += 1
            if len(cells) < 5:
                continue
            date_filed = cells[0].get_text(" ", strip=True)
            document_type = cells[1].get_text(" ", strip=True)
            notes = cells[2].get_text(" ", strip=True)
            pages = cells[3].get_text(" ", strip=True)
            form = cells[4].find("form")
            if form is None:
                docs.append(
                    CourtDocumentMeta(
                        doc_id=f"unavailable-{len(docs)}",
                        date_filed=date_filed,
                        document_type=document_type,
                        notes=notes,
                        pages=pages,
                        path_link=None,
                        case_number=case_number,
                        must_redact="",
                        doc_token=None,
                        available=False,
                        unavailable_reason="Not available for public download.",
                    )
                )
                continue

            fields = {
                (inp.get("name") or ""): (inp.get("value") or "")
                for inp in form.find_all("input")
                if inp.get("name")
            }
            doc_no = fields.get("doc_no") or fields.get("path_link") or str(len(docs))
            docs.append(
                CourtDocumentMeta(
                    doc_id=str(doc_no),
                    date_filed=date_filed,
                    document_type=document_type,
                    notes=notes,
                    pages=pages,
                    path_link=fields.get("path_link") or None,
                    case_number=fields.get("case_number") or case_number,
                    must_redact=fields.get("must_redact") or "",
                    doc_token=fields.get("doc_token") or None,
                    available=True,
                )
            )

        anomalies: list[str] = []
        if rows_seen and not docs:
            anomalies.append(
                f"The documents table held {rows_seen} "
                f"{'row' if rows_seen == 1 else 'rows'} but none could be "
                "read. The Clerk has most likely changed its columns."
            )
        return DocumentListing(docs, anomalies)
    finally:
        if owns_session:
            session.close()


@dataclass(frozen=True)
class HistoryRow:
    """One line of the case history. doc_id is set when it has a document."""

    date: str
    title: str
    doc_id: str | None


def parse_case_history(html: str, case_number: str) -> list[HistoryRow]:
    """Rows of #case_history_table, each title without its case number.

    The history gives a document its real title ("JUDGMENT ENTRY: SENTENCE")
    where the documents list says only "Entry". The two share doc_no.
    """
    table = BeautifulSoup(html, "html.parser").find("table", id="case_history_table")
    if table is None:
        return []
    suffix = re.compile(
        r"\s*" + r"\s*".join(map(re.escape, case_number.split())) + r"\s*$", re.I
    )
    rows: list[HistoryRow] = []
    for tr in table.find_all("tr"):
        cells = tr.find_all("td")
        if len(cells) < 5:
            continue
        lines = [
            " ".join(line.split()) for line in cells[1].get_text("\n").splitlines()
        ]
        title = suffix.sub("", "\n".join(line for line in lines if line))
        doc_no = cells[4].find("input", attrs={"name": "doc_no"})
        rows.append(
            HistoryRow(
                date=cells[0].get_text(" ", strip=True),
                title=title,
                doc_id=(doc_no.get("value") or None) if doc_no else None,
            )
        )
    return rows


def fetch_case_history(
    case_number: str,
    *,
    session: requests.Session | None = None,
    timeout: float = 45,
) -> list[HistoryRow]:
    """The case history, or RuntimeError when the page does not load."""
    case_number = normalize_case_number(case_number)
    _, courts = build_search_params(case_number)
    owns_session = session is None
    session = session or ClerkSession()
    try:
        params = {"sec": "history", "casenumber": case_number}
        params.update({court: "on" for court in courts})
        response = session.get(
            f"{doc_list_url()}?{urlencode(params)}",
            headers={"Referer": search_url()},
            timeout=timeout,
        )
        if response.status_code != 200:
            raise RuntimeError(f"Case history failed (HTTP {response.status_code}).")
        return parse_case_history(response.text, case_number)
    finally:
        if owns_session:
            session.close()


class AwaitingRedaction(RuntimeError):
    """The Clerk has not released this document, and has now queued it."""


def list_case_documents(
    case_number: str,
    *,
    session: requests.Session | None = None,
    timeout: float = 45,
) -> list[CourtDocumentMeta]:
    """Just the documents. Prefer fetch_case_documents, which says when the
    list is empty for a bad reason rather than a real one."""
    return fetch_case_documents(
        case_number, session=session, timeout=timeout
    ).documents


def fetch_document_bytes(
    meta: CourtDocumentMeta,
    *,
    session: requests.Session | None = None,
    timeout: float = 90,
) -> tuple[bytes, str]:
    """Download a court document PDF/image stream for the given metadata.

    Returns (content_bytes, content_type).
    """
    # doc_token is deliberately not required. The Clerk's per-row form posts
    # case_number, path_link, doc_no and must_redact and nothing else, so
    # requiring a token made every openable document fail with
    # "Document is not available" while its own metadata said available=true.
    # The field is still carried in case the site starts sending one.
    if not meta.available or not meta.path_link:
        raise ValueError(meta.unavailable_reason or "Document is not available.")

    owns_session = session is None
    session = session or ClerkSession()

    try:
        session.get(search_url(), timeout=timeout)
        data = {
            "case_number": meta.case_number,
            "path_link": meta.path_link,
            "doc_no": meta.doc_id,
            "must_redact": meta.must_redact or "Y",
            # The image input the form actually submits.
            "submit.x": "1",
            "submit.y": "1",
        }
        if meta.doc_token:
            data["doc_token"] = meta.doc_token
        response = session.post(
            doc_stream_url(),
            data=data,
            headers={"Referer": doc_list_url()},
            timeout=timeout,
        )
        if response.status_code != 200 or not response.content:
            raise RuntimeError(
                f"Document download failed (HTTP {response.status_code})."
            )
        content_type = response.headers.get("content-type", "application/pdf")
        content = response.content
        # The Clerk prefixes the stream with a CRLF, so %PDF is not at byte 0.
        # Lenient viewers cope; strict ones refuse to open the file at all.
        header = content.find(b"%PDF")
        if 0 < header <= 4:
            content = content[header:]
        # Asking for an unreleased document queues it for redaction and
        # answers with a page saying so. The listing gives no warning.
        if b"%PDF" not in content[:20] and re.search(
            rb"redaction\s+(?:needed|queue)", content, re.I
        ):
            raise AwaitingRedaction(
                "The Clerk has to redact this document before it can be viewed "
                "online. It is now in their queue, so try again later."
            )
        # Clerk sometimes returns an HTML error page.
        if b"%PDF" not in content[:20] and "html" in content_type.lower():
            raise RuntimeError(
                "The Clerk site returned an error page instead of a document."
            )
        return content, content_type.split(";")[0].strip()
    finally:
        if owns_session:
            session.close()


def document_meta_to_dict(meta: CourtDocumentMeta) -> dict[str, Any]:
    return {
        "doc_id": meta.doc_id,
        "date_filed": meta.date_filed,
        "document_type": meta.document_type,
        "notes": meta.notes,
        "pages": meta.pages,
        "available": meta.available,
        "unavailable_reason": meta.unavailable_reason,
        # Needed by the fetch endpoint; not shown as technical fields in the UI.
        "path_link": meta.path_link,
        "case_number": meta.case_number,
        "must_redact": meta.must_redact,
        "doc_token": meta.doc_token,
    }
