"""HTTP security boundary tests with generated keys and synthetic identities.

Only the Microsoft JWKS HTTP response is replaced. The actual bearer parsing,
key selection, RSA verification, claims validation, tenant policy, and middleware
run for every request. No network or real account is needed.
"""

from __future__ import annotations

import io
import json
import time
import urllib.request

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from api import auth as api_auth
from api import server as api_server

OJPC = "11111111-1111-4111-8111-111111111111"
OSU = "22222222-2222-4222-8222-222222222222"
OTHER_TENANT = "33333333-3333-4333-8333-333333333333"
OJPC_USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
OTHER_USER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
AUDIENCE = "44444444-4444-4444-8444-444444444444"
SPA = "55555555-5555-4555-8555-555555555555"
SUBMISSION = "66666666-6666-4666-8666-666666666666"
PERSONAL_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad"


@pytest.fixture(scope="module")
def signing_keys():
    return (
        rsa.generate_private_key(public_exponent=65537, key_size=2048),
        rsa.generate_private_key(public_exponent=65537, key_size=2048),
    )


@pytest.fixture
def auth_environment(monkeypatch, tmp_path):
    # Tenant-wide access must work without any per-user enrollment setting.
    monkeypatch.delenv("AUTH_APPROVED_USERS", raising=False)
    monkeypatch.delenv("AUTH_APPROVED_PERSONAL_USERS", raising=False)
    for name, value in {
        "AUTH_OJPC_TENANT_ID": OJPC,
        "AUTH_OSU_TENANT_ID": OSU,
        "AUTH_SPA_CLIENT_ID": SPA,
        "PROCESSING_API_AUDIENCE": AUDIENCE,
        "AUTH_REQUIRED_SCOPE": "access_as_user",
        "OJPC_DB_PATH": str(tmp_path / "synthetic-auth.sqlite"),
    }.items():
        monkeypatch.setenv(name, value)
    api_auth.get_validator.cache_clear()
    yield
    api_auth.get_validator.cache_clear()


@pytest.fixture
def jwks(monkeypatch, signing_keys):
    public_jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(signing_keys[0].public_key()))
    public_jwk.update({
        "kid": "synthetic-key-1",
        "alg": "RS256",
        "use": "sig",
        "issuer": "https://login.microsoftonline.com/{tenantid}/v2.0",
    })
    document = {"keys": [public_jwk]}
    requested_urls = []

    def local_keys(request, **_kwargs):
        requested_urls.append(request.full_url)
        assert request.full_url == "https://login.microsoftonline.com/common/discovery/v2.0/keys"
        return io.BytesIO(json.dumps(document).encode())

    monkeypatch.setattr(urllib.request, "urlopen", local_keys)
    monkeypatch.setattr(
        urllib.request.OpenerDirector, "open",
        lambda _opener, request, **kwargs: local_keys(request, **kwargs),
    )
    return document, requested_urls


@pytest.fixture
def security_client(auth_environment, jwks):
    with TestClient(api_server.app) as client:
        yield client


@pytest.fixture
def token(signing_keys):
    def create(*, tenant=OJPC, user=OJPC_USER, overrides=None, omit=(), bad_key=False, headers=None):
        now = int(time.time())
        claims = {
            "iss": f"https://login.microsoftonline.com/{tenant}/v2.0",
            "aud": AUDIENCE,
            "iat": now - 10,
            "nbf": now - 10,
            "exp": now + 300,
            "tid": tenant,
            "oid": user,
            "sub": "synthetic-pairwise-subject",
            "azp": SPA,
            "ver": "2.0",
            "scp": "access_as_user",
            "preferred_username": "synthetic@example.invalid",
            "name": "Synthetic User",
            "roles": ["staff"],
        }
        claims.update(overrides or {})
        for name in omit:
            claims.pop(name, None)
        return jwt.encode(
            claims, signing_keys[int(bad_key)], algorithm="RS256",
            headers=headers or {"kid": "synthetic-key-1"},
        )
    return create


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize("tenant", [OJPC, OSU])
@pytest.mark.parametrize("user", [OJPC_USER, OTHER_USER])
def test_any_user_in_either_configured_tenant_passes_without_an_allowlist(security_client, token, tenant, user):
    response = security_client.get(
        "/api/processing/auth/me", headers=bearer(token(tenant=tenant, user=user))
    )
    assert response.status_code == 200
    body = response.json()
    assert (body["tid"], body["oid"], body["roles"]) == (tenant, user, ["staff"])
    assert response.headers["cache-control"] == "no-store"
    # No email claim is required or used to grant access.
    without_email = security_client.get(
        "/api/processing/cases",
        headers=bearer(token(tenant=tenant, user=user, omit=("preferred_username",))),
    )
    assert without_email.status_code == 200


@pytest.mark.parametrize("username", ["someone@osu.edu", "someone@ohiojpc.org", "someone@example.invalid"])
def test_email_suffix_never_approves_an_unrelated_tenant(security_client, token, jwks, username):
    response = security_client.get(
        "/api/processing/auth/me",
        headers=bearer(token(tenant=OTHER_TENANT, user=OTHER_USER,
                             overrides={"preferred_username": username, "email": username})),
    )
    assert response.status_code == 403
    assert jwks[1] == [api_auth.MICROSOFT_JWKS_URL]


def test_same_object_id_keeps_its_tenant_identity(security_client, token):
    identities = []
    for tenant in (OJPC, OSU):
        response = security_client.get(
            "/api/processing/auth/me", headers=bearer(token(tenant=tenant, user=OJPC_USER))
        )
        assert response.status_code == 200
        identities.append({name: response.json()[name] for name in ("tid", "oid")})
    assert identities == [{"tid": OJPC, "oid": OJPC_USER}, {"tid": OSU, "oid": OJPC_USER}]


def test_retired_user_allowlist_does_not_restrict_tenant_access(security_client, token, monkeypatch):
    monkeypatch.setenv("AUTH_APPROVED_USERS", f"{OJPC}:{OJPC_USER}")
    api_auth.get_validator.cache_clear()
    response = security_client.get(
        "/api/processing/cases", headers=bearer(token(tenant=OSU, user=OTHER_USER))
    )
    assert response.status_code == 200


@pytest.mark.parametrize("authorization", [None, "", "Bearer", "Basic abc", "Bearer a.b.c", "Bearer token extra"])
def test_missing_or_malformed_bearer_denied(security_client, authorization):
    response = security_client.get(
        "/api/processing/auth/me",
        headers={"Authorization": authorization} if authorization is not None else {},
    )
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("overrides", [
    {"exp": 1},
    {"nbf": 4102444800},
    {"iat": 4102444800},
    {"exp": "4102444800"},
    {"aud": SPA},  # ID token / SPA audience.
    {"aud": SUBMISSION},  # A valid token for the other API is still rejected.
    {"aud": "00000003-0000-0000-c000-000000000000"},  # Microsoft Graph.
    {"aud": [AUDIENCE, SPA]},
    {"iss": f"https://login.microsoftonline.com/{OSU}/v2.0"},
    {"iss": "https://attacker.example.invalid/v2.0"},
    {"ver": "1.0"},
    {"oid": "not-a-uuid"},
    {"tid": "not-a-uuid"},
    {"azp": "not-a-uuid"},
    {"azp": SUBMISSION},
    {"idtyp": "app"},
])
def test_invalid_claims_are_unauthenticated(security_client, token, overrides):
    response = security_client.get("/api/processing/cases", headers=bearer(token(overrides=overrides)))
    assert response.status_code == 401


@pytest.mark.parametrize("claim", ["exp", "nbf", "iat", "iss", "aud", "tid", "oid", "azp", "ver"])
def test_required_claims_cannot_be_omitted(security_client, token, claim):
    assert security_client.get(
        "/api/processing/auth/me", headers=bearer(token(omit=(claim,)))
    ).status_code == 401


def test_bad_signature_is_rejected(security_client, token):
    assert security_client.get(
        "/api/processing/cases", headers=bearer(token(bad_key=True))
    ).status_code == 401


def test_unknown_signing_key_is_rejected(security_client, token):
    assert security_client.get(
        "/api/processing/cases", headers=bearer(token(headers={"kid": "unknown-key"}))
    ).status_code == 401


def test_symmetric_and_unsigned_tokens_are_rejected(security_client):
    for algorithm, key in (("HS256", "synthetic-test-secret-which-is-not-a-real-secret"), ("none", "")):
        value = jwt.encode({"tid": OJPC}, key, algorithm=algorithm, headers={"kid": "synthetic-key-1"})
        assert security_client.get("/api/processing/cases", headers=bearer(value)).status_code == 401


def test_unapproved_tenant_uses_only_fixed_microsoft_keys_and_is_forbidden(security_client, token, jwks):
    response = security_client.get(
        "/api/processing/cases", headers=bearer(token(tenant=OTHER_TENANT))
    )
    assert response.status_code == 403
    assert jwks[1] == [api_auth.MICROSOFT_JWKS_URL]


@pytest.mark.parametrize("issuer", [None, "https://attacker.example.invalid/v2.0", f"https://login.microsoftonline.com/{OSU}/v2.0"])
def test_jwk_must_be_bound_to_token_tenant(security_client, token, jwks, issuer):
    jwks[0]["keys"][0]["issuer"] = issuer
    assert security_client.get("/api/processing/auth/me", headers=bearer(token())).status_code == 401


def test_tenant_specific_jwk_and_jwks_cache(security_client, token, jwks):
    jwks[0]["keys"][0]["issuer"] = f"https://login.microsoftonline.com/{OJPC}/v2.0"
    for _ in range(2):
        assert security_client.get("/api/processing/auth/me", headers=bearer(token())).status_code == 200
    assert len(jwks[1]) == 1


@pytest.mark.parametrize("overrides", [
    {"scp": None}, {"scp": ""}, {"scp": "User.Read"}, {"scp": ["access_as_user"]},
    {"scp": "access_as_user_extra"},
])
def test_authenticated_but_unauthorized_tokens_are_forbidden(security_client, token, overrides):
    assert security_client.get(
        "/api/processing/auth/me", headers=bearer(token(overrides=overrides))
    ).status_code == 403


def test_app_role_does_not_replace_delegated_scope(security_client, token):
    assert security_client.get(
        "/api/processing/auth/me",
        headers=bearer(token(overrides={"roles": ["access_as_user"]}, omit=("scp",))),
    ).status_code == 403


@pytest.mark.parametrize("name,value", [
    ("AUTH_OJPC_TENANT_ID", ""), ("AUTH_OSU_TENANT_ID", ""),
    ("AUTH_OSU_TENANT_ID", OJPC), ("AUTH_OJPC_TENANT_ID", "organizations"),
    ("AUTH_OSU_TENANT_ID", PERSONAL_TENANT), ("AUTH_OJPC_TENANT_ID", PERSONAL_TENANT),
    ("PROCESSING_API_AUDIENCE", ""), ("PROCESSING_API_AUDIENCE", SPA),
    ("PROCESSING_API_AUDIENCE", "00000003-0000-0000-c000-000000000000"),
    ("AUTH_SPA_CLIENT_ID", ""), ("AUTH_REQUIRED_SCOPE", ""),
])
def test_missing_or_invalid_configuration_denies_access(security_client, token, monkeypatch, name, value):
    monkeypatch.setenv(name, value)
    api_auth.get_validator.cache_clear()
    assert security_client.get("/api/processing/auth/me", headers=bearer(token())).status_code == 401
    assert security_client.get("/api/processing/health").status_code == 200


def test_every_registered_sensitive_route_denies_direct_unauthenticated_access(security_client):
    for route in api_server.app.routes:
        if route.path == "/api/processing/health":
            continue
        for method in route.methods:
            path = route.path.replace("{doc_id}", "synthetic-document").replace("{version}", "synthetic-version")
            # Intentionally no JSON/query input: authentication must happen before
            # request validation, database access, document fetching, or mutation.
            response = security_client.request(method, path)
            assert response.status_code == 401, (method, path, response.text)


@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json", "/api/processing/not-yet-implemented"])
def test_no_unguarded_docs_or_future_paths(security_client, path):
    assert security_client.get(path).status_code == 401


def test_credentials_in_query_or_cookie_do_not_authenticate(security_client, token):
    value = token()
    assert security_client.get("/api/processing/cases", params={"access_token": value}).status_code == 401
    security_client.cookies.set("access_token", value)
    assert security_client.get("/api/processing/cases").status_code == 401


def test_sensitive_success_and_validation_errors_are_not_cacheable(security_client, token):
    headers = bearer(token())
    for method, path in (("GET", "/api/processing/cases"), ("POST", "/api/processing/cases/export")):
        response = security_client.request(method, path, headers=headers)
        assert response.status_code in (200, 422)
        assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("origin", ["*", "https://*.example.test", "https://example.test/path", "http://example.test", "https://user:password@example.test"])
def test_cors_rejects_unsafe_configuration(monkeypatch, origin):
    monkeypatch.setenv("AUTH_CORS_ORIGINS", origin)
    with pytest.raises(api_auth.AuthConfigurationError):
        api_auth.cors_origins()


def test_cors_defaults_to_same_origin_and_accepts_only_exact_configured_origins(monkeypatch):
    monkeypatch.delenv("AUTH_CORS_ORIGINS", raising=False)
    assert api_auth.cors_origins() == []
    monkeypatch.setenv("AUTH_CORS_ORIGINS", "https://synthetic.example.test,http://localhost:5173")
    assert api_auth.cors_origins() == ["https://synthetic.example.test", "http://localhost:5173"]


def test_default_cors_does_not_allow_cross_origin_calls(security_client):
    response = security_client.options("/api/processing/cases", headers={
        "Origin": "https://untrusted.example.test",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "authorization",
    })
    assert response.status_code == 400
    assert "access-control-allow-origin" not in response.headers
    assert "access-control-allow-credentials" not in response.headers


@pytest.mark.parametrize("tenant", [OJPC, OSU, OTHER_TENANT, PERSONAL_TENANT])
def test_valid_identity_endpoint_returns_only_verified_ids(security_client, token, tenant):
    response = security_client.get("/api/processing/auth/identity", headers=bearer(token(
        tenant=tenant, user=OTHER_USER,
        overrides={"name": "Synthetic Person", "email": "person@osu.edu", "roles": ["admin"]},
    )))
    assert response.status_code == 200
    assert response.json() == {"tid": tenant, "oid": OTHER_USER}
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("tenant", [OTHER_TENANT, PERSONAL_TENANT])
def test_valid_unapproved_identity_cannot_access_any_other_sensitive_route(security_client, token, tenant):
    headers = bearer(token(tenant=tenant, user=OTHER_USER))
    assert security_client.get("/api/processing/auth/identity", headers=headers).status_code == 200
    for route in api_server.app.routes:
        if route.path in ("/api/processing/health", "/api/processing/auth/identity"):
            continue
        for method in route.methods:
            path = route.path.replace("{doc_id}", "synthetic-document").replace("{version}", "synthetic-version")
            response = security_client.request(method, path, headers=headers)
            assert response.status_code == 403, (method, path, response.text)
            assert response.headers["cache-control"] == "no-store"


def test_identity_exception_is_exact_get_route_only(security_client, token):
    headers = bearer(token(tenant=OTHER_TENANT))
    for method, path in [
        ("POST", "/api/processing/auth/identity"), ("HEAD", "/api/processing/auth/identity"),
        ("GET", "/api/processing/auth/identity/"), ("GET", "/api/processing/auth/identity/extra"),
    ]:
        assert security_client.request(method, path, headers=headers).status_code == 403


@pytest.mark.parametrize("kwargs,status", [
    ({"bad_key": True}, 401), ({"overrides": {"aud": SPA}}, 401),
    ({"overrides": {"aud": SUBMISSION}}, 401),
    ({"overrides": {"aud": "00000003-0000-0000-c000-000000000000"}}, 401),
    ({"overrides": {"azp": SUBMISSION}}, 401), ({"overrides": {"exp": 1}}, 401),
    ({"overrides": {"iss": "https://attacker.example.invalid/v2.0"}}, 401),
    ({"overrides": {"oid": "not-an-object-id"}}, 401),
    ({"overrides": {"scp": "User.Read"}}, 403), ({"omit": ("scp",)}, 403),
])
def test_identity_endpoint_requires_full_api_token_validation(security_client, token, kwargs, status):
    response = security_client.get("/api/processing/auth/identity", headers=bearer(token(tenant=PERSONAL_TENANT, **kwargs)))
    assert response.status_code == status
    assert "tid" not in response.json()
    assert "oid" not in response.json()


def test_only_explicit_personal_tid_oid_pair_gains_data_access(security_client, token, monkeypatch):
    monkeypatch.setenv("AUTH_APPROVED_PERSONAL_USERS", f"{PERSONAL_TENANT}:{OTHER_USER}")
    api_auth.get_validator.cache_clear()
    for tenant, user, expected in [
        (PERSONAL_TENANT, OTHER_USER, 200), (PERSONAL_TENANT, OJPC_USER, 403),
        (OTHER_TENANT, OTHER_USER, 403), (OJPC, OJPC_USER, 200), (OSU, OTHER_USER, 200),
    ]:
        headers = bearer(token(tenant=tenant, user=user, omit=("preferred_username",)))
        assert security_client.get("/api/processing/auth/me", headers=headers).status_code == expected
        assert security_client.get("/api/processing/cases", headers=headers).status_code == expected


def test_multiple_personal_pairs_and_canonical_identity_matching(security_client, token, monkeypatch):
    monkeypatch.setenv("AUTH_APPROVED_PERSONAL_USERS", f" {PERSONAL_TENANT.upper()}:{OTHER_USER.upper()}, {PERSONAL_TENANT}:{OJPC_USER} ")
    api_auth.get_validator.cache_clear()
    for user in (OTHER_USER, OJPC_USER):
        response = security_client.get("/api/processing/auth/me", headers=bearer(token(tenant=PERSONAL_TENANT, user=user)))
        assert response.status_code == 200
        assert response.json()["oid"] == user
        # No directory administrator can assign a personal account a role.
        assert response.json()["roles"] == ["staff"]


@pytest.mark.parametrize("value", [
    "*", PERSONAL_TENANT, f"{PERSONAL_TENANT}:*", f"{PERSONAL_TENANT}:invalid",
    f"{PERSONAL_TENANT}:00000000-0000-0000-0000-000000000000",
    f"{OTHER_TENANT}:{OTHER_USER}", f"{OJPC}:{OTHER_USER}",
    f"{PERSONAL_TENANT}:{OTHER_USER},", f",{PERSONAL_TENANT}:{OTHER_USER}",
    f"{PERSONAL_TENANT}:{OTHER_USER}:extra", f"{PERSONAL_TENANT}:{OTHER_USER},bad",
])
def test_malformed_personal_policy_denies_identity_and_client_data(security_client, token, monkeypatch, value):
    monkeypatch.setenv("AUTH_APPROVED_PERSONAL_USERS", value)
    api_auth.get_validator.cache_clear()
    for path in ("/api/processing/auth/identity", "/api/processing/auth/me", "/api/processing/cases"):
        assert security_client.get(path, headers=bearer(token())).status_code == 401


def test_common_keys_cache_does_not_grow_or_fetch_per_arbitrary_tenant(security_client, token, jwks):
    for tenant in [OJPC, OSU, PERSONAL_TENANT, *[f"{number:08x}-1111-4111-8111-111111111111" for number in range(1, 51)]]:
        assert security_client.get("/api/processing/auth/identity", headers=bearer(token(tenant=tenant))).status_code == 200
    assert jwks[1] == [api_auth.MICROSOFT_JWKS_URL]
    validator = api_auth.get_validator()
    assert validator.key_client.jwk_set_cache.lifespan == 300
    assert validator.key_client.cooldown_duration == 30


def test_unknown_kids_respect_shared_refresh_cooldown(security_client, token, jwks):
    for number in range(10):
        response = security_client.get("/api/processing/auth/identity", headers=bearer(token(
            tenant=PERSONAL_TENANT, headers={"kid": f"unknown-{number}", "jku": "https://attacker.example.invalid/keys"},
        )))
        assert response.status_code == 401
    assert jwks[1] == [api_auth.MICROSOFT_JWKS_URL]


def test_same_kid_different_tenant_keys_are_selected_before_signature_verification(security_client, token, jwks, signing_keys):
    jwks[0]["keys"][0]["issuer"] = f"https://login.microsoftonline.com/{OJPC}/v2.0"
    personal_key = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(signing_keys[1].public_key()))
    personal_key.update({"kid": "synthetic-key-1", "alg": "RS256", "use": "sig", "issuer": f"https://login.microsoftonline.com/{PERSONAL_TENANT}/v2.0"})
    jwks[0]["keys"].append(personal_key)
    for tenant, bad_key in [(OJPC, False), (PERSONAL_TENANT, True), (OJPC, False)]:
        response = security_client.get("/api/processing/auth/identity", headers=bearer(token(tenant=tenant, bad_key=bad_key)))
        assert response.status_code == 200
    # A cached key bound to OJPC still cannot authenticate a personal identity.
    response = security_client.get("/api/processing/auth/identity", headers=bearer(token(tenant=PERSONAL_TENANT)))
    assert response.status_code == 401
    assert jwks[1] == [api_auth.MICROSOFT_JWKS_URL]


@pytest.mark.parametrize("operations,expected", [
    (["verify"], 200), (["sign", "verify"], 200),
    ([], 401), (["sign"], 401), (["encrypt"], 401),
    (None, 401), ("verify", 401), ({"verify": True}, 401),
])
def test_signing_key_operations_must_allow_verification(security_client, token, jwks, operations, expected):
    jwks[0]["keys"][0]["key_ops"] = operations
    response = security_client.get("/api/processing/auth/identity", headers=bearer(token()))
    assert response.status_code == expected


@pytest.mark.parametrize("issuer_tenant", [PERSONAL_TENANT, PERSONAL_TENANT.upper()])
def test_signed_tenant_must_be_canonical_without_issuer_case_normalization(security_client, token, jwks, issuer_tenant):
    response = security_client.get("/api/processing/auth/identity", headers=bearer(token(
        tenant=PERSONAL_TENANT.upper(),
        overrides={"iss": f"https://login.microsoftonline.com/{issuer_tenant}/v2.0"},
    )))
    assert response.status_code == 401
    assert jwks[1] == []


def test_issuer_casing_must_match_exact_signed_canonical_tenant(security_client, token):
    response = security_client.get("/api/processing/auth/identity", headers=bearer(token(
        tenant=PERSONAL_TENANT,
        overrides={"iss": f"https://login.microsoftonline.com/{PERSONAL_TENANT.upper()}/v2.0"},
    )))
    assert response.status_code == 401


@pytest.mark.parametrize("claim", ["iat", "nbf", "exp"])
@pytest.mark.parametrize("value", [float("nan"), float("inf"), float("-inf"), True])
def test_timestamps_must_be_finite_numbers(security_client, token, claim, value):
    response = security_client.get("/api/processing/auth/identity", headers=bearer(token(
        tenant=PERSONAL_TENANT, overrides={claim: value},
    )))
    assert response.status_code == 401
