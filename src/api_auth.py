"""Microsoft Entra access-token authentication for the Processing API.

The browser's sign-in state is never an authorization source. Each request is
verified against tenant-specific Microsoft signing keys, this API's audience,
and the two configured organizational tenants. Any valid delegated user in
either tenant may access the API; email claims never grant access. Configuration
is read once per process; restart the API after changing the tenant policy.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from functools import lru_cache
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID

import jwt
from jwt import PyJWKClient
from starlette.concurrency import run_in_threadpool
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse


class AuthConfigurationError(ValueError):
    """A missing or unsafe setting must deny access, never enable a demo mode."""


class AccessDenied(Exception):
    def __init__(self, status: int, detail: str):
        self.status = status
        self.detail = detail


def authentication_mode() -> str:
    mode = os.environ.get("AUTH_MODE", "entra")
    if mode not in ("entra", "dev"):
        raise AuthConfigurationError("AUTH_MODE must be entra or dev; authentication cannot be disabled.")
    return mode


def _uuid(value: Any) -> str:
    if not isinstance(value, str) or not re.fullmatch(
        r"[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}", value
    ):
        raise ValueError("Expected a UUID")
    identifier = UUID(value)
    if identifier.int == 0:
        raise ValueError("An empty UUID is not a configured identity")
    return str(identifier)


@dataclass(frozen=True)
class AuthSettings:
    tenant_ids: frozenset[str]
    audience: str
    spa_client_id: str
    required_scope: str

    @classmethod
    def from_environment(cls) -> "AuthSettings":
        try:
            ojpc = _uuid(os.environ.get("AUTH_OJPC_TENANT_ID", ""))
            osu = _uuid(os.environ.get("AUTH_OSU_TENANT_ID", ""))
            if ojpc == osu:
                raise ValueError("Configure both organizations' tenant IDs")
            tenants = frozenset((ojpc, osu))
            audience = _uuid(os.environ.get("PROCESSING_API_AUDIENCE", ""))
            spa_client_id = _uuid(os.environ.get("AUTH_SPA_CLIENT_ID", ""))
            if audience in (spa_client_id, "00000003-0000-0000-c000-000000000000"):
                raise ValueError("The SPA and API require separate registrations")
            scope = os.environ.get("AUTH_REQUIRED_SCOPE", "access_as_user").strip()
            if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_.-]*", scope):
                raise ValueError("Configure one delegated scope name")
            return cls(tenants, audience, spa_client_id, scope)
        except (TypeError, ValueError) as exc:
            raise AuthConfigurationError("Microsoft authentication is not configured.") from exc


def cors_origins() -> list[str]:
    """No cross-origin access by default; reject wildcards and URL paths."""
    values = os.environ.get("AUTH_CORS_ORIGINS", "").strip()
    if not values:
        return []
    origins = []
    for value in values.split(","):
        origin = value.strip()
        parsed = urlsplit(origin)
        if (
            parsed.scheme not in ("https", "http")
            or not parsed.netloc
            or parsed.hostname is None
            or parsed.username is not None
            or parsed.password is not None
            or parsed.path
            or parsed.query
            or parsed.fragment
            or "*" in origin
            or (parsed.scheme == "http" and parsed.hostname not in ("localhost", "127.0.0.1"))
        ):
            raise AuthConfigurationError("AUTH_CORS_ORIGINS must contain exact HTTPS origins (HTTP localhost is allowed).")
        origins.append(origin)
    return origins


class TenantJwkClient(PyJWKClient):
    """Also bind each Microsoft JWK's issuer metadata to the trusted tenant.

    PyJWT handles key caching and rotation. Filtering at get_jwk_set (including
    cached reads) prevents a key for a different issuer from being selected.
    Microsoft publishes either a tenant-specific issuer or a {tenantid} template.
    """

    def __init__(self, tenant_id: str):
        self.issuer = f"https://login.microsoftonline.com/{tenant_id}/v2.0"
        self.tenant_id = tenant_id
        super().__init__(
            f"https://login.microsoftonline.com/{tenant_id}/discovery/v2.0/keys",
            cache_jwk_set=True,
            lifespan=300,
            timeout=5,
        )

    def get_jwk_set(self, refresh: bool = False):
        jwk_set = super().get_jwk_set(refresh)
        # PyJWT exposes standard JWK properties publicly. Microsoft's issuer
        # extension is retained in _jwk_data; never accept a key without it.
        # Check after the library cache lookup so a cached key is also bound.
        keys = [
            key for item in jwk_set.keys
            if isinstance(key := getattr(item, "_jwk_data", None), dict)
            and isinstance(key.get("issuer"), str)
            and key["issuer"].replace("{tenantid}", self.tenant_id) == self.issuer
            and key.get("kty") == "RSA"
            and key.get("use", "sig") == "sig"
            and key.get("alg", "RS256") == "RS256"
        ]
        if not keys:
            raise jwt.PyJWKClientError("No trusted signing keys")
        return jwt.PyJWKSet.from_dict({"keys": keys})


class EntraTokenValidator:
    def __init__(self, settings: AuthSettings):
        self.settings = settings
        self.key_clients = {tenant: TenantJwkClient(tenant) for tenant in settings.tenant_ids}

    def authenticate(self, token: str) -> dict[str, str]:
        try:
            header = jwt.get_unverified_header(token)
            if header.get("alg") != "RS256" or not isinstance(header.get("kid"), str) or not header["kid"]:
                raise jwt.InvalidTokenError("An RSA signing key is required")
            # The unverified tid only selects from a fixed, configured key map.
            # No URL, issuer, permission, or identity is trusted at this point.
            hint = jwt.decode(token, options={"verify_signature": False})
            tenant = _uuid(hint.get("tid"))
            if tenant not in self.settings.tenant_ids:
                raise jwt.InvalidIssuerError("Untrusted tenant")
            signing_key = self.key_clients[tenant].get_signing_key_from_jwt(token)
            claims = jwt.decode(
                token,
                signing_key.key,
                algorithms=["RS256"],
                audience=self.settings.audience,
                issuer=f"https://login.microsoftonline.com/{tenant}/v2.0",
                options={
                    "require": ["exp", "nbf", "iat", "iss", "aud", "tid", "oid", "azp", "ver"],
                    "strict_aud": True,
                },
                leeway=30,
            )
            actual_tenant = _uuid(claims.get("tid"))
            user = _uuid(claims.get("oid"))
            client_id = _uuid(claims.get("azp"))
            if actual_tenant != tenant or claims.get("ver") != "2.0":
                raise jwt.InvalidTokenError("Invalid identity claims")
            if client_id != self.settings.spa_client_id or claims.get("idtyp", "user") != "user":
                raise jwt.InvalidTokenError("A delegated token for the approved SPA is required")
            if any(type(claims[name]) not in (int, float) for name in ("exp", "nbf", "iat")):
                raise jwt.InvalidTokenError("Invalid token timestamps")
            if claims["exp"] <= claims["iat"] or claims["exp"] <= claims["nbf"]:
                raise jwt.InvalidTokenError("Invalid token lifetime")
        except (jwt.PyJWTError, ValueError, TypeError, KeyError, OverflowError) as exc:
            raise AccessDenied(401, "Sign in with Microsoft to access this API.") from exc

        scopes = claims.get("scp")
        if (
            not isinstance(scopes, str)
            or self.settings.required_scope not in scopes.split()
        ):
            raise AccessDenied(403, "Access restricted. The access token lacks the required delegated application permission.")
        return {"tid": tenant, "oid": user}


@lru_cache(maxsize=1)
def get_validator() -> EntraTokenValidator:
    return EntraTokenValidator(AuthSettings.from_environment())


def authenticate_bearer(authorization: str | None) -> dict[str, str]:
    parts = authorization.split() if authorization else []
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise AccessDenied(401, "Sign in with Microsoft to access this API.")
    try:
        return get_validator().authenticate(parts[1])
    except AuthConfigurationError as exc:
        raise AccessDenied(401, "Microsoft authentication is not configured. Contact your administrator.") from exc


class EntraAuthenticationMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, *, mode: str = "entra"):
        super().__init__(app)
        self.mode = mode

    async def dispatch(self, request: Request, call_next):
        if self.mode == "entra" and request.url.path == "/api/processing/health" and request.method in ("GET", "HEAD"):
            return await call_next(request)
        try:
            if self.mode == "dev":
                from dev_auth import check_local_request, sessions

                check_local_request(request)
                public = (
                    (request.method == "GET" and request.url.path in ("/api/processing/auth/dev", "/api/processing/health"))
                    or (request.method == "POST" and request.url.path == "/api/processing/auth/dev/login")
                )
                if not public:
                    request.state.principal = sessions.authenticate(request.headers.get("authorization"))
                    if (
                        request.url.path.startswith("/api/processing/rulesets")
                        and request.method not in ("GET", "HEAD")
                        and "rules:write" not in request.state.principal["permissions"]
                    ):
                        raise AccessDenied(403, "Access restricted. Only the synthetic OSU developer may edit local rules.")
            else:
                request.state.principal = await run_in_threadpool(
                    authenticate_bearer, request.headers.get("authorization")
                )
        except AccessDenied as exc:
            headers = {"Cache-Control": "no-store"}
            if exc.status == 401:
                headers["WWW-Authenticate"] = "Bearer"
            return JSONResponse({"detail": exc.detail}, status_code=exc.status, headers=headers)
        response = await call_next(request)
        # Includes documents and exports; do not let browser caches outlive logout.
        response.headers["Cache-Control"] = "no-store"
        return response
