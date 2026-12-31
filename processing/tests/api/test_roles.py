"""What each role may do, checked with Microsoft tokens rather than fixtures.

The tokens are synthetic but signed and verified for real: see test_auth.py.
"""

from __future__ import annotations

import pytest

from api import server as api_server
from api.roles import DENIED_HEADER, ROLE_PERMISSIONS
from test_auth import (  # noqa: F401 - fixtures
    OJPC,
    OSU,
    auth_environment,
    bearer,
    jwks,
    security_client,
    signing_keys,
    token,
)

OVERRIDE = ("POST", "/api/processing/eligibility/overrides")
DRAFT = ("POST", "/api/processing/rulesets")
REVIEW = ("POST", "/api/processing/rule-requests/1/review")
REQUEST = ("POST", "/api/processing/rule-requests")
SEARCH = ("POST", "/api/processing/search")
EVERYTHING = {OVERRIDE, DRAFT, REVIEW, REQUEST, SEARCH}

ALLOWED = {
    "staff": {REQUEST, SEARCH},
    "attorney": {REQUEST, SEARCH, OVERRIDE, REVIEW},
    "rule_editor": {REQUEST, SEARCH, DRAFT, REVIEW},
    "admin": EVERYTHING,
}


@pytest.mark.parametrize("tenant", [OJPC, OSU])
@pytest.mark.parametrize("role", list(ALLOWED))
def test_each_role_does_what_was_agreed(security_client, token, role, tenant):  # noqa: F811
    """The role decides. The directory or email domain it came from does not."""
    headers = bearer(token(tenant=tenant, overrides={"roles": [role]}))
    for method, path in EVERYTHING:
        # An empty body gets past the permission check and stops at 422.
        response = security_client.request(method, path, headers=headers, json={})
        allowed = (method, path) in ALLOWED[role]
        assert response.status_code == (422 if allowed else 403), (role, path)
        # The UI ends the session on any 403 without this.
        assert (response.headers.get(DENIED_HEADER) == "permission") is not allowed
    assert security_client.get("/api/processing/rulesets", headers=headers).status_code == 200


@pytest.mark.parametrize(
    "roles", [None, [], ["Admin"], ["owner"], "admin", {"admin": True}, [["admin"]]]
)
def test_an_account_without_a_known_role_gets_nothing(security_client, token, roles):  # noqa: F811
    headers = bearer(token(overrides={"roles": roles}))
    response = security_client.get("/api/processing/cases", headers=headers)
    assert response.status_code == 403
    assert "no role" in response.json()["detail"]
    assert DENIED_HEADER not in response.headers
    # It can still show its IDs to an administrator.
    assert security_client.get("/api/processing/auth/identity", headers=headers).status_code == 200


def test_roles_add_up(security_client, token):  # noqa: F811
    headers = bearer(token(overrides={"roles": ["rule_editor", "attorney", "unknown"]}))
    body = security_client.get("/api/processing/auth/me", headers=headers).json()
    assert body["roles"] == ["attorney", "rule_editor"]
    assert {"results:override", "rules:write"} <= set(body["permissions"])
    assert "rules:review_own" not in body["permissions"]


def test_every_route_that_changes_something_names_a_permission():
    """A new route cannot be added without deciding who may use it."""
    known = set().union(*ROLE_PERMISSIONS.values())

    def permissions(dependant):
        found = {getattr(d.call, "permission", None) for d in dependant.dependencies}
        return found - {None}

    for route in api_server.app.routes:
        if route.methods - {"GET", "HEAD"}:
            named = permissions(route.dependant)
            assert named and named <= known, route.path
