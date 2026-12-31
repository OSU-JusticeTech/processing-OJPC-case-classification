"""The document endpoints behind autofill (made-up documents, no network)."""

from __future__ import annotations

import sys
from pathlib import Path
from unittest.mock import MagicMock

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent / "documents"))

import court_forms as forms

from scraper.hamilton_docs import (
    AwaitingRedaction,
    CourtDocumentMeta,
    DocumentListing,
    HistoryRow,
    fetch_document_bytes,
)

pytestmark = pytest.mark.usefixtures("authorized_processing_api")

ENTRY = CourtDocumentMeta(
    "7", "08/12/2019", "Entry", "", "1", "x.pdf", forms.CASE, "Y", None, True
)
LISTING = "/api/processing/cases/documents?case_number=B 9900001"
FACTS = "/api/processing/cases/documents/7/facts"


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("OJPC_DB_PATH", str(tmp_path / "api.sqlite"))
    from api import server
    from fastapi.testclient import TestClient

    monkeypatch.setattr(
        server, "fetch_case_documents", lambda *a, **k: DocumentListing([ENTRY], [])
    )
    monkeypatch.setattr(
        server,
        "fetch_case_history",
        lambda *a, **k: [HistoryRow("08/12/2019", "JUDGMENT ENTRY: SENTENCE", "7")],
    )
    monkeypatch.setattr(server, "ocr_available", lambda: True)
    download = MagicMock(
        return_value=(forms.typed(forms.SENTENCING), "application/pdf")
    )
    monkeypatch.setattr(server, "fetch_document_bytes", download)
    with TestClient(server.app) as client:
        client.download = download
        client.server = server
        yield client


def test_reads_a_document_once_and_shows_its_page(api):
    listing = api.get(LISTING).json()
    assert listing["autofill"]["doc_ids"] == ["7"]
    assert listing["documents"][0]["title"] == "JUDGMENT ENTRY: SENTENCE"

    facts = api.get(FACTS).json()
    assert facts["page_count"] == 1 and facts["unread_pages"] == 0
    assert {f["field"] for f in facts["findings"]} >= {"degree", "sentence"}
    api.get(FACTS)
    page = api.get("/api/processing/cases/documents/7/pages/1")
    assert page.headers["content-type"] == "image/png"
    assert api.get("/api/processing/cases/documents/7/pages/2").status_code == 404
    assert api.download.call_count == 1


def test_a_document_in_the_redaction_queue_is_not_asked_for_again(api):
    api.download.side_effect = AwaitingRedaction("try again later")
    api.get(LISTING)
    assert api.get(FACTS).status_code == 409
    assert api.get(LISTING).json()["autofill"]["doc_ids"] == []


def test_without_ocr_nothing_is_downloaded(api, monkeypatch):
    monkeypatch.setattr(api.server, "ocr_available", lambda: False)
    autofill = api.get(LISTING).json()["autofill"]
    assert autofill["doc_ids"] == [] and autofill["can_read_scans"] is False


def test_documents_still_list_when_the_history_fails(api, monkeypatch):
    def fail(*_a, **_k):
        raise RuntimeError("HTTP 500")

    monkeypatch.setattr(api.server, "fetch_case_history", fail)
    listing = api.get(LISTING).json()
    assert len(listing["documents"]) == 1
    assert "HTTP 500" in listing["autofill"]["error"]


def test_the_clerks_redaction_page_is_recognised():
    session = MagicMock()
    session.post.return_value = MagicMock(
        status_code=200,
        content=b"<html>Redaction Needed. added to our redaction queue.</html>",
        headers={"content-type": "text/html"},
    )
    with pytest.raises(AwaitingRedaction):
        fetch_document_bytes(ENTRY, session=session)
