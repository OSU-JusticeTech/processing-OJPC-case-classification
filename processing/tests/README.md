# tests/ — unit tests

Component-level tests: parsing, data transformation, and individual rule checks. Add them
alongside the code they cover, not afterward.

`golden/` is separate and holds the eligibility regression suite. See its own README.
`api/test_auth.py` exercises the real authentication middleware using generated
RSA-signed tokens, synthetic OJPC/OSU identities, and a local Microsoft JWKS
response fixture. It covers multiple users in both configured organizations,
untrusted tenants and missing permissions,
signature/issuer/audience/lifetime/scope checks, closed configuration, and direct
unauthenticated requests to every registered sensitive route. It needs no Entra
credentials or network access. Existing API workflow tests explicitly request
the `authorized_processing_api` fixture to isolate their business behavior;
that substitution exists only in tests. There is no production auth bypass.

`api/test_roles.py` checks what each role may do and that every route that changes
something names a permission. `api/test_rule_requests.py` checks which results a rule
change request holds, who may review it, and when the hold lifts.

`api/test_local_dev_auth.py` exercises the temporary sandbox's actual loopback listener,
Host/Origin/capability restrictions, sessions and role checks. It proves an existing
database stays untouched and live court network functions are never called.
The local runner/proxy checks run with `npm run test:local-dev` from `frontend/`.

Run all Python checks from the repository root with Python 3.11 or later:

```bash
PYTHONPATH=processing/src python3 -m pytest processing/tests -q
```

See [authentication setup](../../docs/authentication.md) for configuration and the
separate live OJPC/OSU account checks needed before deployment.

## Three layers of verification

Unit tests here cover components in isolation.

The **golden suite** in `golden/` is the regression gate, and it must pass before anything
merges into a protected branch.

**Legal validation** is the layer tests cannot cover. A green suite proves the tool agrees with
what we encoded, not that we read the statute correctly. Eligibility rules get checked against
the statute text by the law team and reviewed with OJPC.

## No client data

Test fixtures are synthetic. No real names, case numbers, or dates of birth, anywhere in this
directory.
