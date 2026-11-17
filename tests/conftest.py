"""Explicit authentication substitution for existing workflow unit tests only.

Security tests do not request this fixture: they run the real middleware and
PyJWT validation using synthetic signed access tokens and a local JWKS fixture.
There is intentionally no production environment switch to bypass auth.
"""

import os

import pytest

# Test collection imports the production application. Keep that application in
# Entra mode even when pytest is launched from a local-demo shell. Local-mode
# tests create a separate app with the actual socket/runtime guards enabled.
os.environ["AUTH_MODE"] = "entra"


@pytest.fixture
def authorized_processing_api(monkeypatch):
    import api_auth

    principal = {
        "tid": "11111111-1111-4111-8111-111111111111",
        "oid": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    }
    monkeypatch.setattr(api_auth, "authenticate_bearer", lambda _header: principal)
    return principal
