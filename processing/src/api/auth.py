"""Microsoft Entra access-token authentication for the Processing API.

The browser's sign-in state is never an authorization source. Microsoft access
tokens are verified independently of the application's access policy. Client
data requires either configured organizational tenant or an explicitly approved
personal tid/oid pair; email claims never grant access. The identity endpoint
returns only verified IDs so an administrator can enroll a personal account.
Configuration is read once per process; restart after changing access policy.
"""

from __future__ import annotations

import os
import re
import math
from contextvars import ContextVar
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

from api.roles import known_roles, permissions_for

PERSONAL_TENANT_ID = "9188040d-6c67-4c5b-b112-36a304b66dad"
MICROSOFT_JWKS_URL = "https://login.microsoftonline.com/common/discovery/v2.0/keys"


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


def _display_claim(claims: dict[str, Any], name: str) -> str:
    value = claims.get(name)
    return value.strip()[:200] if isinstance(value, str) else ""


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
    approved_personal_users: frozenset[tuple[str, str]] = frozenset()

    @classmethod
    def from_environment(cls) -> "AuthSettings":
        try:
            ojpc = _uuid(os.environ.get("AUTH_OJPC_TENANT_ID", ""))
            osu = _uuid(os.environ.get("AUTH_OSU_TENANT_ID", ""))
            if ojpc == osu or PERSONAL_TENANT_ID in (ojpc, osu):
                raise ValueError("Configure both organizations' tenant IDs")
            tenants = frozenset((ojpc, osu))
            audience = _uuid(os.environ.get("PROCESSING_API_AUDIENCE", ""))
            spa_client_id = _uuid(os.environ.get("AUTH_SPA_CLIENT_ID", ""))
            if audience in (spa_client_id, "00000003-0000-0000-c000-000000000000"):
                raise ValueError("The SPA and API require separate registrations")
            scope = os.environ.get("AUTH_REQUIRED_SCOPE", "access_as_user").strip()
            if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_.-]*", scope):
                raise ValueError("Configure one delegated scope name")
            approved_personal_users = set()
            configured_users = os.environ.get("AUTH_APPROVED_PERSONAL_USERS", "").strip()
            if configured_users:
                for entry in configured_users.split(","):
                    pair = entry.strip().split(":")
                    if len(pair) != 2:
                        raise ValueError("Approved personal identities must be tid:oid pairs")
                    tenant, user = (_uuid(part.strip()) for part in pair)
                    if tenant != PERSONAL_TENANT_ID:
                        raise ValueError("Only Microsoft's personal-account tenant may appear in the personal allowlist")
                    approved_personal_users.add((tenant, user))
            return cls(tenants, audience, spa_client_id, scope, frozenset(approved_personal_users))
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


class MicrosoftJwkClient(PyJWKClient):
    """One bounded common JWKS cache, with per-request issuer binding.

    PyJWT handles signatures, caching, unknown-kid refresh cooldown and rotation.
    Each request filters even cached keys before kid selection: common JWKS may
    contain tenant-specific keys with the same kid. ContextVar keeps concurrent
    requests independent, without accumulating clients or caches per token tid.
    """

    def __init__(self):
        self._token_tenant = ContextVar("microsoft_token_tenant")
        super().__init__(
            MICROSOFT_JWKS_URL,
            cache_keys=False,
            cache_jwk_set=True,
            lifespan=300,
            timeout=5,
            cooldown_duration=30,
        )

    def get_signing_key_for_tenant(self, kid: str, tenant: str):
        context = self._token_tenant.set(tenant)
        try:
            return super().get_signing_key(kid)
        finally:
            self._token_tenant.reset(context)

    def get_signing_keys(self, refresh: bool = False):
        tenant = self._token_tenant.get(None)
        if tenant is None:
            raise jwt.PyJWKClientError("A token tenant is required for signing-key selection")
        expected_issuer = f"https://login.microsoftonline.com/{tenant}/v2.0"
        signing_keys = super().get_signing_keys(refresh)
        # PyJWT exposes standard JWK properties publicly. Microsoft's issuer
        # extension is retained in _jwk_data; never accept a key without it.
        # Check after the library cache lookup so a cached key is also bound.
        return [
            item for item in signing_keys
            if isinstance(key := getattr(item, "_jwk_data", None), dict)
            and isinstance(key.get("issuer"), str)
            and key["issuer"].replace("{tenantid}", tenant) == expected_issuer
            and key.get("kty") == "RSA"
            and key.get("use", "sig") == "sig"
            and key.get("alg", "RS256") == "RS256"
            and (
                "key_ops" not in key
                or (isinstance(key["key_ops"], list) and "verify" in key["key_ops"])
            )
        ]


class EntraTokenValidator:
    def __init__(self, settings: AuthSettings):
        self.settings = settings
        self.key_client = MicrosoftJwkClient()

    def authenticate(self, token: str) -> dict[str, Any]:
        try:
            header = jwt.get_unverified_header(token)
            if header.get("alg") != "RS256" or not isinstance(header.get("kid"), str) or not header["kid"]:
                raise jwt.InvalidTokenError("An RSA signing key is required")
            # Unverified tid only selects eligible keys from the fixed common
            # JWKS and constructs the issuer we subsequently verify. It never
            # drives a network URL, grows a cache, or grants authorization.
            hint = jwt.decode(token, options={"verify_signature": False})
            tenant = _uuid(hint.get("tid"))
            if hint.get("tid") != tenant:
                raise jwt.InvalidTokenError("A canonical tenant ID is required")
            signing_key = self.key_client.get_signing_key_for_tenant(header["kid"], tenant)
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
            if actual_tenant != tenant or claims.get("tid") != actual_tenant or claims.get("ver") != "2.0":
                raise jwt.InvalidTokenError("Invalid identity claims")
            if client_id != self.settings.spa_client_id or claims.get("idtyp", "user") != "user":
                raise jwt.InvalidTokenError("A delegated token for the approved SPA is required")
            if any(
                type(claims[name]) not in (int, float) or not math.isfinite(claims[name])
                for name in ("exp", "nbf", "iat")
            ):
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
        # Name and email are for display and the audit trail. Only the verified
        # IDs and roles ever decide access.
        return {
            "tid": tenant,
            "oid": user,
            "name": _display_claim(claims, "name"),
            "email": _display_claim(claims, "preferred_username"),
            "roles": known_roles(claims.get("roles")),
        }

    def authorize(self, identity: dict[str, Any]) -> dict[str, Any]:
        """The caller with their roles and permissions, or AccessDenied.

        Any configured directory may assign any role: the role in the verified
        token decides, not the email domain.
        """
        if identity["tid"] in self.settings.tenant_ids:
            roles = identity["roles"]
        elif (identity["tid"], identity["oid"]) in self.settings.approved_personal_users:
            # Microsoft's personal-account directory has no administrator to
            # assign roles, so an approved personal account is staff and no more.
            roles = ["staff"]
        else:
            raise AccessDenied(403, "Access restricted. This Microsoft account has not been approved for client-data access.")
        if not roles:
            raise AccessDenied(403, "Access restricted. This Microsoft account has no role in this application. Ask your Microsoft administrator to assign one.")
        return {**identity, "roles": roles, "permissions": permissions_for(roles)}


@lru_cache(maxsize=1)
def get_validator() -> EntraTokenValidator:
    return EntraTokenValidator(AuthSettings.from_environment())


def authenticate_bearer(authorization: str | None, *, require_authorization: bool = True) -> dict[str, Any]:
    parts = authorization.split() if authorization else []
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise AccessDenied(401, "Sign in with Microsoft to access this API.")
    try:
        validator = get_validator()
        identity = validator.authenticate(parts[1])
        return validator.authorize(identity) if require_authorization else identity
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
                from api.dev_auth import check_local_request, sessions

                check_local_request(request)
                public = (
                    (request.method == "GET" and request.url.path in ("/api/processing/auth/dev", "/api/processing/health"))
                    or (request.method == "POST" and request.url.path == "/api/processing/auth/dev/login")
                )
                if not public:
                    request.state.principal = sessions.authenticate(request.headers.get("authorization"))
            else:
                if request.method == "GET" and request.url.path == "/api/processing/auth/identity":
                    request.state.principal = await run_in_threadpool(
                        authenticate_bearer, request.headers.get("authorization"),
                        require_authorization=False,
                    )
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
