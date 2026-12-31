"""Synthetic local sessions, available only behind the dedicated loopback runner.

The launcher key is a server-to-server request gate, never a browser token.
It cannot enable this mode without a live, registered loopback listening socket.
These opaque sessions are deliberately unrelated to Microsoft access tokens.
"""

from __future__ import annotations

import errno
import hashlib
import hmac
import ipaddress
import os
import re
import secrets
import socket
import threading
import time
from dataclasses import dataclass
from typing import Any, Callable

from starlette.requests import Request

from api.auth import AccessDenied, AuthConfigurationError
from api.roles import permissions_for

LOCAL_ORIGIN = "http://localhost:5173"
LOCAL_HOSTS = frozenset({"localhost:8000", "127.0.0.1:8000"})
SESSION_SECONDS = 15 * 60
_listener: socket.socket | None = None

# One profile per role, checked exactly as a Microsoft account with that role.
_PROFILES = {
    "osu-developer": {
        "tid": "22222222-2222-4222-8222-222222222222",
        "oid": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        "name": "Synthetic OSU Developer",
        "email": "osu-developer@example.invalid",
        "roles": ["admin"],
    },
    "ojpc-staff": {
        "tid": "11111111-1111-4111-8111-111111111111",
        "oid": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        "name": "Synthetic OJPC Staff",
        "email": "ojpc-staff@example.invalid",
        "roles": ["staff"],
    },
    "ojpc-attorney": {
        "tid": "11111111-1111-4111-8111-111111111111",
        "oid": "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        "name": "Synthetic OJPC Attorney",
        "email": "ojpc-attorney@example.invalid",
        "roles": ["attorney"],
    },
    "ojpc-rule-editor": {
        "tid": "11111111-1111-4111-8111-111111111111",
        "oid": "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        "name": "Synthetic OJPC Rule Editor",
        "email": "ojpc-rule-editor@example.invalid",
        "roles": ["rule_editor"],
    },
}


def _check_listener(listener: socket.socket | None) -> None:
    try:
        if (
            listener is None
            or listener.fileno() < 0
            or listener.family != socket.AF_INET
            or listener.getsockopt(socket.SOL_SOCKET, socket.SO_TYPE) != socket.SOCK_STREAM
            or listener.getsockname() != ("127.0.0.1", 8000)
        ):
            raise ValueError("A dedicated loopback listener is required")
    except (OSError, ValueError) as exc:
        raise AuthConfigurationError(
            "Local development authentication requires scripts/run_processing_api.py "
            "with its registered 127.0.0.1:8000 listening socket."
        ) from exc


def register_local_listener(listener: socket.socket) -> None:
    """Called by the runner after bind/listen, before importing api.server."""
    global _listener
    _check_listener(listener)
    try:
        if listener.getsockopt(socket.SOL_SOCKET, socket.SO_ACCEPTCONN) != 1:
            raise OSError("The socket is not listening")
    except OSError as exc:
        if exc.errno not in (errno.ENOPROTOOPT, errno.EINVAL):
            raise AuthConfigurationError("The local socket must already be listening.") from exc
        # macOS exposes SO_ACCEPTCONN but may reject getsockopt for it. Verify
        # listen/accept on the actual socket before handing it to Uvicorn. This
        # occurs only at registration, never alongside the running server.
        timeout = listener.gettimeout()
        try:
            listener.settimeout(0.5)
            with socket.create_connection(("127.0.0.1", 8000), timeout=0.5) as probe:
                connection, peer = listener.accept()
                with connection:
                    if peer != probe.getsockname():
                        raise OSError("Listener did not accept its local startup probe")
        except OSError as probe_error:
            raise AuthConfigurationError("The local socket must already be listening.") from probe_error
        finally:
            listener.settimeout(timeout)
    _listener = listener


def local_secret() -> bytes:
    if os.environ.get("APP_ENV") != "development":
        raise AuthConfigurationError("Local authentication requires APP_ENV=development.")
    value = os.environ.get("OJPC_LOCAL_DEV_KEY", "")
    if not re.fullmatch(r"[0-9a-fA-F]{64}", value):
        raise AuthConfigurationError("Local authentication requires the launcher's 64-hex ephemeral key.")
    return bytes.fromhex(value)


def require_local_runtime() -> None:
    local_secret()
    _check_listener(_listener)


def check_local_request(request: Request) -> None:
    """Every local API route, including discovery, independently checks the proxy."""
    try:
        require_local_runtime()
        peer = ipaddress.ip_address(request.client.host) if request.client else None
        exact_headers = all(
            len(request.headers.getlist(name)) == 1
            for name in ("host", "origin", "x-ojpc-local-dev")
        )
        supplied = request.headers.get("x-ojpc-local-dev", "")
        expected = os.environ["OJPC_LOCAL_DEV_KEY"]
        server = request.scope.get("server")
        if (
            peer is None
            or not peer.is_loopback
            or (server is not None and tuple(server) != ("127.0.0.1", 8000))
            or any(name == "forwarded" or name.startswith("x-forwarded-") for name in request.headers)
            or not exact_headers
            or request.headers.get("host") not in LOCAL_HOSTS
            or request.headers.get("origin") != LOCAL_ORIGIN
            or not hmac.compare_digest(supplied.encode("utf-8"), expected.encode("ascii"))
        ):
            raise ValueError("The request did not come through the local development proxy")
    except (AuthConfigurationError, KeyError, ValueError) as exc:
        raise AccessDenied(403, "Local development access is restricted to the dedicated localhost launcher.") from exc


def profile_user(profile: str) -> dict[str, Any]:
    if profile not in _PROFILES:
        raise AccessDenied(400, "Choose a provided synthetic development profile.")
    user = _PROFILES[profile]
    return {**user, "permissions": permissions_for(user["roles"])}


def discovery() -> dict[str, Any]:
    return {
        "mode": "dev",
        "profiles": [{"id": key, "name": value["name"]} for key, value in _PROFILES.items()],
    }


@dataclass(frozen=True)
class DevSession:
    profile: str
    expires_at: int


class DevSessionStore:
    def __init__(self, clock: Callable[[], float] = time.time):
        self.clock = clock
        self._sessions: dict[str, DevSession] = {}
        self._lock = threading.Lock()

    @staticmethod
    def _digest(token: str) -> str:
        return hashlib.sha256(token.encode("utf-8")).hexdigest()

    def login(self, profile: str) -> dict[str, Any]:
        user = profile_user(profile)
        token = secrets.token_urlsafe(32)
        now = int(self.clock())
        session = DevSession(profile, now + SESSION_SECONDS)
        with self._lock:
            self._sessions = {
                key: value for key, value in self._sessions.items() if value.expires_at > now
            }
            # A local demo should not accumulate unlimited sessions.
            if len(self._sessions) >= 256:
                del self._sessions[next(iter(self._sessions))]
            self._sessions[self._digest(token)] = session
        return {"access_token": token, "expires_at": session.expires_at, "user": user}

    @staticmethod
    def bearer_token(authorization: str | None) -> str:
        parts = authorization.split() if authorization else []
        if len(parts) != 2 or parts[0].lower() != "bearer" or not re.fullmatch(r"[A-Za-z0-9_-]{43}", parts[1]):
            raise AccessDenied(401, "Sign in with a synthetic local development profile.")
        return parts[1]

    def authenticate(self, authorization: str | None) -> dict[str, Any]:
        digest = self._digest(self.bearer_token(authorization))
        with self._lock:
            session = self._sessions.get(digest)
            if session is None or self.clock() >= session.expires_at:
                self._sessions.pop(digest, None)
                raise AccessDenied(401, "Your local development session expired. Sign in again.")
        return profile_user(session.profile)

    def logout(self, authorization: str | None) -> None:
        digest = self._digest(self.bearer_token(authorization))
        with self._lock:
            self._sessions.pop(digest, None)

    def clear(self) -> None:
        with self._lock:
            self._sessions.clear()


sessions = DevSessionStore()
