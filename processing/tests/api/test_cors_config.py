"""CORS origin configuration for the Processing API.

Deployed, the UI is served from somewhere other than the Vite dev server, so
the allowed origins have to come from the environment. These tests pin the
three cases that matter: the dev fallback still works with no env file, a
configured list is honoured, and a wildcard is refused rather than silently
breaking every credentialed request.
"""

from __future__ import annotations

import pytest

from api.server import DEV_ALLOWED_ORIGINS, _allowed_origins


def test_unset_falls_back_to_the_dev_origins(monkeypatch):
    monkeypatch.delenv("OJPC_ALLOWED_ORIGINS", raising=False)
    assert _allowed_origins() == list(DEV_ALLOWED_ORIGINS)


def test_blank_falls_back_to_the_dev_origins(monkeypatch):
    monkeypatch.setenv("OJPC_ALLOWED_ORIGINS", "   ")
    assert _allowed_origins() == list(DEV_ALLOWED_ORIGINS)


def test_single_origin(monkeypatch):
    monkeypatch.setenv("OJPC_ALLOWED_ORIGINS", "https://ojpc-ui.example.org")
    assert _allowed_origins() == ["https://ojpc-ui.example.org"]


def test_comma_separated_list_is_split_and_trimmed(monkeypatch):
    monkeypatch.setenv(
        "OJPC_ALLOWED_ORIGINS",
        " https://a.example.org , https://b.example.org ",
    )
    assert _allowed_origins() == [
        "https://a.example.org",
        "https://b.example.org",
    ]


def test_trailing_slash_is_stripped(monkeypatch):
    """A browser's Origin header never has a trailing slash, so one in the
    config would never match and the failure would look like a CORS bug."""
    monkeypatch.setenv("OJPC_ALLOWED_ORIGINS", "https://ojpc-ui.example.org/")
    assert _allowed_origins() == ["https://ojpc-ui.example.org"]


def test_wildcard_is_refused(monkeypatch):
    monkeypatch.setenv("OJPC_ALLOWED_ORIGINS", "*")
    with pytest.raises(RuntimeError, match="cannot be"):
        _allowed_origins()


def test_wildcard_mixed_into_a_list_is_refused(monkeypatch):
    monkeypatch.setenv(
        "OJPC_ALLOWED_ORIGINS", "https://ojpc-ui.example.org,*"
    )
    with pytest.raises(RuntimeError, match="cannot be"):
        _allowed_origins()
