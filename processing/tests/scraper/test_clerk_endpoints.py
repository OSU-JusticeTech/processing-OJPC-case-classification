"""Clerk endpoint configuration.

The three Clerk URLs derive from one overridable base so the retrieval path
can run against saved fixture pages instead of courtclerk.org. The default
must stay the real site: a scraper that silently pointed somewhere else would
be worse than one that is hard to test.
"""

from __future__ import annotations

from scraper.hamilton_clerk import SOURCE_BASE_URL, clerk_base_url, search_url
from scraper.hamilton_docs import doc_list_url, doc_stream_url

ENV = "OJPC_CLERK_BASE_URL"


def test_defaults_to_the_real_clerk(monkeypatch):
    monkeypatch.delenv(ENV, raising=False)
    assert clerk_base_url() == "https://www.courtclerk.org"
    assert clerk_base_url() == SOURCE_BASE_URL
    assert search_url() == (
        "https://www.courtclerk.org/records-search/case-number-search/"
    )
    assert doc_list_url() == "https://www.courtclerk.org/data/case_summary.php"
    assert doc_stream_url() == (
        "https://www.courtclerk.org/data/image_view_stream.php"
    )


def test_override_redirects_all_three_endpoints(monkeypatch):
    monkeypatch.setenv(ENV, "http://localhost:8799")
    assert clerk_base_url() == "http://localhost:8799"
    assert search_url() == (
        "http://localhost:8799/records-search/case-number-search/"
    )
    assert doc_list_url() == "http://localhost:8799/data/case_summary.php"
    assert doc_stream_url() == (
        "http://localhost:8799/data/image_view_stream.php"
    )


def test_trailing_slashes_are_stripped(monkeypatch):
    """Otherwise the joined paths double up the separator."""
    monkeypatch.setenv(ENV, "http://localhost:8799///")
    assert clerk_base_url() == "http://localhost:8799"
    assert "//data" not in doc_list_url().removeprefix("http://")


def test_read_per_call_not_at_import(monkeypatch):
    """A test or demo sets this after the module is already imported."""
    monkeypatch.setenv(ENV, "http://first.example")
    assert clerk_base_url() == "http://first.example"
    monkeypatch.setenv(ENV, "http://second.example")
    assert clerk_base_url() == "http://second.example"


def test_blank_override_falls_back_to_the_real_clerk(monkeypatch):
    """An empty env var is how a shell exports an unset variable; treating it
    as a base would produce relative URLs and fail confusingly."""
    monkeypatch.setenv(ENV, "")
    assert clerk_base_url() == SOURCE_BASE_URL
