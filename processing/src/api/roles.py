"""Application roles, and what each one may do.

The role comes from the `roles` claim of the verified Microsoft access token.
A Microsoft administrator assigns it to the person; nothing in this
application can grant one. The values below are the app role *values* to define
on both API registrations: see docs/authentication.md.

Developer Mode profiles carry the same roles and pass through the same checks,
so what works there works with a real account.
"""

from __future__ import annotations

from typing import Any, Iterable

from fastapi import HTTPException, Request

_EVERYONE = frozenset(
    {
        "processing:read",
        "processing:write",
        "rules:read",
        "rules:request",
        "submission:upload",
        "submission:pdf",
    }
)

ROLE_PERMISSIONS: dict[str, frozenset[str]] = {
    "staff": _EVERYONE,
    "attorney": _EVERYONE | {"results:override", "rules:review"},
    "rule_editor": _EVERYONE | {"rules:write", "rules:review"},
    # The only role that may review its own request.
    "admin": _EVERYONE
    | {"results:override", "rules:write", "rules:review", "rules:review_own"},
}

# What to say when a permission is missing. Names the roles that have it, so
# the reader knows what to ask for.
_NEEDED = {
    "results:override": "Only an attorney or an admin can override a result.",
    "rules:write": "Only a rule editor or an admin can change draft rules.",
    "rules:review": (
        "Only an attorney, a rule editor or an admin can review a rule "
        "change request."
    ),
}

# Marks a 403 as "this account may not do this one thing". The UI treats any
# other 403 as lost access and ends the session, which would throw away a
# signed-in user's drafts over one refused button.
DENIED_HEADER = "X-OJPC-Denied"


def known_roles(values: Any) -> list[str]:
    """The recognised roles in a token's `roles` claim. Anything else grants nothing."""
    if not isinstance(values, (list, tuple)):
        return []
    return sorted({v for v in values if isinstance(v, str) and v in ROLE_PERMISSIONS})


def permissions_for(roles: Iterable[str]) -> list[str]:
    granted: set[str] = set()
    for role in roles:
        granted |= ROLE_PERMISSIONS.get(role, frozenset())
    return sorted(granted)


def permission_denied(detail: str) -> HTTPException:
    return HTTPException(
        status_code=403, detail=detail, headers={DENIED_HEADER: "permission"}
    )


def requires(permission: str):
    """A route dependency: refuse unless the caller holds `permission`."""

    def check(request: Request) -> dict[str, Any]:
        principal = request.state.principal
        if permission not in principal.get("permissions", ()):
            raise permission_denied(
                _NEEDED.get(permission, "Your role does not allow this.")
            )
        return principal

    check.permission = permission
    return check


def account_id(principal: dict[str, Any]) -> str:
    """The verified, permanent identity. Names and emails can change."""
    return f"{principal['tid']}:{principal['oid']}"


def account_name(principal: dict[str, Any]) -> str:
    """What to show a reader. The account ID is what identifies the person."""
    return (
        principal.get("name") or principal.get("email") or f"Account {principal['oid']}"
    )
