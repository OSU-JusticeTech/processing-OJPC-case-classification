"""Unit tests for Clerk document listing and retrieval (no live network).

The HTML below mirrors the real markup of one #case_docs_table row as the
Clerk serves it: the per-document form posts case_number, path_link, doc_no
and must_redact, and nothing else. There is no CSRF-style token in it. The
download path used to require one, so every openable document failed with
"Document is not available" while its own metadata said available=true.
"""

from __future__ import annotations

from unittest.mock import MagicMock

import pytest

from scraper.hamilton_docs import (
    CourtDocumentMeta,
    fetch_case_documents,
    fetch_document_bytes,
    list_case_documents,
)

DOC_LIST_HTML = """
<html><body>
<table id="case_docs_table">
  <tr><th>Date</th><th>Type</th><th>Notes</th><th>Pages</th><th>View</th></tr>
  <tr>
    <td>03/06/2025</td><td>Entry</td><td>MAY NEED REDACTION</td><td>2</td>
    <td>
      <form method="post" action="image_view_stream.php">
        <input type="hidden" name="case_number" value="B+9900001">
        <input type="hidden" name="path_link" value="12345678.pdf">
        <input type="hidden" name="doc_no" value="12345678">
        <input type="hidden" name="must_redact" value="Y">
        <input type="image" name="submit" value="">
      </form>
    </td>
  </tr>
  <tr>
    <td>01/02/2025</td><td>Sealed Entry</td><td>NOT PUBLIC</td><td>1</td>
    <td>Not available</td>
  </tr>
</table>
</body></html>
"""


def _listing_session():
    """A session whose GETs return the document table above."""
    session = MagicMock()
    response = MagicMock(status_code=200, text=DOC_LIST_HTML)
    session.get.return_value = response
    return session


def test_listing_marks_a_row_openable_without_a_token():
    docs = list_case_documents("B 9900001", session=_listing_session())

    assert len(docs) == 2
    openable, sealed = docs

    assert openable.doc_id == "12345678"
    assert openable.path_link == "12345678.pdf"
    assert openable.must_redact == "Y"
    assert openable.available is True
    # The site sends no token. Recording that as None is correct; refusing to
    # download because of it is not.
    assert openable.doc_token is None

    # A row with no form is not downloadable and says why.
    assert sealed.available is False
    assert sealed.path_link is None
    assert sealed.unavailable_reason


def _download_session(content: bytes, content_type: str = "application/pdf"):
    session = MagicMock()
    session.post.return_value = MagicMock(
        status_code=200, content=content, headers={"content-type": content_type}
    )
    return session


def _meta(**overrides) -> CourtDocumentMeta:
    base = dict(
        doc_id="12345678",
        date_filed="03/06/2025",
        document_type="Entry",
        notes="",
        pages="2",
        path_link="12345678.pdf",
        case_number="B+9900001",
        must_redact="Y",
        doc_token=None,
        available=True,
    )
    base.update(overrides)
    return CourtDocumentMeta(**base)


def test_download_posts_the_fields_the_form_has_and_omits_the_token():
    session = _download_session(b"%PDF-1.7\nbody")

    content, content_type = fetch_document_bytes(_meta(), session=session)

    assert content.startswith(b"%PDF")
    assert content_type == "application/pdf"

    posted = session.post.call_args.kwargs["data"]
    assert posted["case_number"] == "B+9900001"
    assert posted["path_link"] == "12345678.pdf"
    assert posted["doc_no"] == "12345678"
    assert posted["must_redact"] == "Y"
    # The view button is an <input type="image">, which submits as x/y.
    assert posted["submit.x"] and posted["submit.y"]
    assert "doc_token" not in posted


def test_download_still_sends_a_token_when_the_site_supplies_one():
    session = _download_session(b"%PDF-1.7\nbody")

    fetch_document_bytes(_meta(doc_token="abc123"), session=session)

    assert session.post.call_args.kwargs["data"]["doc_token"] == "abc123"


def test_download_strips_the_crlf_the_clerk_prefixes_to_the_stream():
    # Observed on the live site: the response body begins "\r\n%PDF-1".
    # Strict PDF readers want the header at byte 0.
    session = _download_session(b"\r\n%PDF-1.7\nbody")

    content, _ = fetch_document_bytes(_meta(), session=session)

    assert content.startswith(b"%PDF")


def test_unavailable_document_is_refused_before_any_request():
    session = _download_session(b"%PDF-1.7")
    meta = _meta(
        available=False,
        path_link=None,
        unavailable_reason="Not available for public download.",
    )

    with pytest.raises(ValueError, match="Not available for public download"):
        fetch_document_bytes(meta, session=session)

    session.post.assert_not_called()


def test_an_html_error_page_is_not_returned_as_a_document():
    session = _download_session(
        b"<html><body>Session expired</body></html>", content_type="text/html"
    )

    with pytest.raises(RuntimeError, match="error page"):
        fetch_document_bytes(_meta(), session=session)


# --- an empty list for a bad reason is not an empty case -----------------
#
# Every failure here used to come back as `[]`, which on screen is
# indistinguishable from a case that genuinely has no filings. That is the
# same silent-smaller answer the case summary parser was fixed for.


def _docs_session(*, status: int = 200, html: str = ""):
    session = MagicMock()
    session.get.return_value = MagicMock(status_code=status, text=html)
    return session


def test_a_clean_listing_reports_no_anomalies():
    listing = fetch_case_documents("B 9900001", session=_listing_session())

    assert len(listing.documents) == 2
    assert listing.anomalies == []


def test_a_failed_request_says_so_instead_of_returning_nothing():
    listing = fetch_case_documents(
        "B 9900001", session=_docs_session(status=503, html="busy")
    )

    assert listing.documents == []
    assert any("HTTP 503" in a for a in listing.anomalies)
    assert any("may have filings that are not shown" in a for a in listing.anomalies)


def test_a_missing_table_is_reported_as_ambiguous():
    """Either no filings or a changed page, and we cannot tell which."""
    listing = fetch_case_documents(
        "B 9900001",
        session=_docs_session(html="<html><body>nothing here</body></html>"),
    )

    assert listing.documents == []
    assert any("changed the page" in a for a in listing.anomalies)


def test_rows_that_cannot_be_read_are_reported():
    """The drift case: the table is there, its columns are not what we know."""
    html = """
    <html><body><table id="case_docs_table">
      <tr><td>03/06/2025</td><td>Entry</td><td>x</td></tr>
      <tr><td>01/02/2025</td><td>Entry</td><td>y</td></tr>
    </table></body></html>
    """
    listing = fetch_case_documents("B 9900001", session=_docs_session(html=html))

    assert listing.documents == []
    assert any("2 rows but none could be read" in a for a in listing.anomalies)


def test_list_case_documents_still_returns_just_the_documents():
    """The old signature stays, for callers that only want the rows."""
    assert len(list_case_documents("B 9900001", session=_listing_session())) == 2
