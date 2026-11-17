# Microsoft authentication and organization access

The joint application uses one React SPA and two independently protected APIs.
Microsoft sign-in uses MSAL and authorization code flow with PKCE. The SPA is a
public client: it has **no client secret**, and this application never collects
Microsoft passwords. A Microsoft session does not by itself grant application access.

## Temporary local development mode

This opt-in sandbox lets the team test while Microsoft app registration and IT
approval are pending. **It is not a Microsoft identity and is not a deployment mode.**
The default remains `AUTH_MODE=entra`; missing Entra settings still deny access.
No Microsoft code or access-token validation is replaced.

Install Python 3.11+ (3.12 recommended), the repository Python dependencies,
Java 25, and a current Node.js version supported by Vite. On macOS, from the repo root:

```bash
python3.12 -m venv .venv                 # first time only; keep an existing .venv
.venv/bin/python -m pip install -r requirements.txt
export JAVA_HOME=$(/usr/libexec/java_home -v 25)
cd frontend
npm ci
npm run setup:dev
npm run dev:local
```

`setup:dev` creates any missing ignored `.env` files and sets `AUTH_MODE=dev` plus
`APP_ENV=development` in the two backend files. It preserves existing Microsoft
configuration and generates no persistent secret. `dev:local` verifies those
settings, creates a random capability only in the three child-process environments,
and starts Processing on `127.0.0.1:8000`, Submission on `127.0.0.1:8080`, and
Vite on `127.0.0.1:5173`. Stop old services first. Ctrl+C stops all three; a failure
in any one shuts down the others. `dev:all` and individually launched servers do
not generate the capability and cannot silently activate developer authentication.

Open **http://localhost:5173/login**, using `localhost` exactly. The frontend
discovers developer mode from both APIs; an unavailable or mismatched backend does
not grant a developer session. Choose one of the clearly labeled synthetic profiles:

| Profile | Permissions |
| --- | --- |
| Synthetic OSU Developer | Processing workflows, rule reading/editing, spreadsheet upload and PDF generation |
| Synthetic OJPC Staff | Processing workflows, rule reading, spreadsheet upload and PDF generation; rule mutations return 403 |

These are fixed server-defined identities with `example.invalid` addresses.
The browser submits only an allowed profile key, never an email or a role list.
Each API creates its own cryptographically random opaque bearer session, retains
the identity and permissions in memory, and expires the session after 15 minutes.
Tokens are specific to the issuing API's session store. They are not Microsoft
tokens and are rejected by Entra mode. Frontend tokens stay in memory; refresh
requires a new Developer Login. Logout revokes both API sessions and clears drafts,
selected files, document caches, pending responses, and tracked download URLs.
Expiry requires explicit login again. Cross-tab logout clears the other tab's
application session as well.

### Synthetic workflows and data isolation

- Processing always uses a **new in-memory SQLite database** with the bundled
  synthetic seed, ignoring `OJPC_DB_PATH`. It never opens the existing case
  database. Start with **SYN-1001** or browse the 12 seeded cases in Stored.
  Stored synthetic validation, eligibility and CHS export use the normal workflow.
- Live court searching, force refreshes and real court document downloads are
  disabled. Document previews come from synthetic fixtures. Restart resets the
  database and document cache.
- Download the synthetic CHS sample from Upload Spreadsheet, or export a CHS
  workbook from Processing in the same run. Upload that downloaded workbook to
  test the real parser, then continue through Client Info, Review & Edit and PDF/ZIP
  download with synthetic values only.
- Developer workbooks carry a ZIP-comment HMAC, verified by Submission before
  parsing, using the per-run server capability. Unsigned workbooks, modified files
  and files from a previous run are rejected. Editing synthetic fields in the UI
  remains possible; use only invented values. PDF/preview requests must reference
  synthetic `SYN-*` cases. Already downloaded files remain on your computer.

For the sample's required Client Info fields, use invented values such as SSN
`000-00-0000`, phone `202-555-0100`, street `123 Synthetic Way`, city/residential
history `Example City`, state `OH`, ZIP `00000`, unemployed with income
`Synthetic assistance`, and reason `Housing`. These values satisfy form-format
checks for a local UI test; they are not a real identity. Use `Synthetic Attorney`
for the demo sign-off. Do not submit these generated forms to a court.

### Local-only enforcement

Developer mode is rejected without the explicit backend settings, development
runtime and fresh launcher capability. Python requires a registered, actually
listening loopback socket before application startup. Java requires the isolated
`dev` profile and loopback connector. Neither trusts a browser flag.

Vite rejects foreign Host/Origin values, remote peers, cross-site requests and
forwarding headers before proxying. Only then does its server-side proxy attach
the capability and localhost Origin. Both APIs independently check local connection
addresses, exact Host/Origin and the capability. It is never returned to the browser,
placed in `VITE_*`, written to `.env`, or committed. Nonlocal requests fail even if
they contain a developer token. Do not use this sandbox behind a tunnel or public
reverse proxy. Production builds and preview cannot enable the developer UI/proxy.

### Disable or remove the temporary mode

Stop the sandbox with Ctrl+C, then run from `frontend/`:

```bash
npm run setup:entra
npm run dev:all
```

`setup:entra` sets both backend modes back to `entra`. Complete the Microsoft
registration/settings described below before signing in; no developer fallback is
available if Entra is unconfigured. Restarting invalidates every developer token
and workbook signature. Clear old synthetic downloads when no longer needed.
To retire the feature entirely, remove the local launcher/proxy/session modules,
Developer Login UI and corresponding tests in a reviewed change; leaving it disabled
does not introduce an alternate production authentication path.

Stop `dev:local` with Ctrl+C before running the checks: the Python security tests
verify a real listener on port 8000, so that port must be free. Run all
authentication/workflow tests plus launcher checks:

```bash
# From repository root
PYTHONPATH=src .venv/bin/python -m pytest tests -q
cd backend
./mvnw test
cd ../frontend
npm run test:local-dev
npm run test:run
npm run build
```

## Architecture and access policy

| Component | Authentication boundary |
| --- | --- |
| React/Vite, port 5173 | Microsoft account plus authorization from the API for the requested route |
| Processing, FastAPI on 8000 | Processing API access token; protects cases, search, documents, rules, validation, export, and client-data reads/writes |
| Submission, Spring Boot on 8080 | Submission API access token; protects spreadsheet upload, case preview, forms, and development PDF demos |

The public browser routes are `/login`, `/auth/callback`, and `/access-restricted`.
Only the APIs' health endpoints are anonymous. `/api/processing/auth/me` and
`/api/auth/me` are protected authorization checks; they return the verified `tid`
and `oid`. Direct requests to the APIs undergo the same checks as browser requests.

Each API validates a Microsoft-signed RS256 **v2 access token**: issuer, its own
audience, expiration and other token times, allowed tenant, the SPA client (`azp`),
required delegated scope (`scp`), and stable tenant/user identifiers (`tid`, `oid`).
The browser requests each API's scope separately. Neither API accepts a Microsoft
Graph token, SPA ID token, or the other API's access token.

The two permitted organizations are configured by tenant ID: OJPC (`ohiojpc.org`)
and OSU (`osu.edu`). **Every user who can obtain a valid delegated token for this
application from either configured tenant is allowed.** This is an intentional
organization-wide access policy; OSU access is no longer limited to project
developers. No individual user IDs, groups, or application roles are maintained
by this application. The former `AUTH_APPROVED_USERS` setting is removed and has
no effect; remove it from existing deployments to avoid suggesting it restricts access.

The API still checks `tid` and `oid` and returns this stable identity from
`/auth/me`. Email, UPN, display name, and `preferred_username` are **never runtime
authorization keys**. A tenant's guest identities may also qualify if that tenant
issues them a permitted token for this app. This policy checks the issuing directory,
not employment status, student status, home tenant, or an email suffix. Tenant
administrators control guest access and enterprise-application restrictions.
In Microsoft mode there is no password fallback or developer authentication. Missing or malformed tenant,
application, or scope configuration denies access.

The APIs use bearer headers, not authentication cookies or server login sessions.
They do not accept tokens in query strings. No cookie-authenticated mutations are
introduced, so there is no application login-session cookie requiring a CSRF token.
Missing or invalid authentication receives **401**; a verified token without the
required permission receives **403**. An untrusted tenant cannot authenticate to
these APIs and receives 401 without fetching keys from its supplied issuer.

## Organization confirmation and Microsoft Entra registration

These steps need authorized OJPC/OSU administrators. This repository supplies no
tenant IDs, deployed hostnames, credentials, or evidence of administrator approval.

1. **Confirm OJPC's identity provider first.** Ask OJPC IT whether staff
   `@ohiojpc.org` accounts use Microsoft 365/Microsoft Entra ID, and obtain the
   confirmed directory (tenant) ID from an administrator. Confirm OSU's tenant ID
   and its policy for this project with OSU IT. A mail domain or MX record is not
   sufficient proof of tenant ownership. If OJPC does not use Entra, this integration
   cannot authenticate its staff until the identity-provider plan is resolved.
2. Choose the organization that will own and maintain registrations. Register
   **three distinct applications**: the browser SPA, Processing API, and Submission
   API. For each, choose **Accounts in any organizational directory**
   (`AzureADMultipleOrgs`), excluding personal Microsoft accounts. Runtime tenant
   and delegated-token checks narrow this multitenant registration to the
   two organizations. Record all three application/client IDs separately.
3. For each API, set the manifest's `api.requestedAccessTokenVersion` to `2`.
   Under **Expose an API**, set its Application ID URI to `api://<that-api-client-id>`.
   Add the delegated scope `access_as_user`, enabled, with administrator consent
   required and a description of the client records accessible through that API.
   The two resulting scope URIs must have different API IDs. APIs need no browser
   redirect URI and no client secret for signature validation.
4. On the SPA registration, add a **Single-page application** platform. Register
   `http://localhost:5173/auth/callback` and `http://localhost:5173/login` for local
   development. The latter is the post-logout return URI. Do not enable implicit
   access-token/ID-token grants or password grants. PKCE is handled by MSAL.
5. Once an actual production origin has been chosen, also register exactly
   `https://<production-host>/auth/callback` and
   `https://<production-host>/login`, replacing the placeholders with that origin.
   Set frontend redirect/logout configuration to those exact URLs and rebuild.
   Do not use wildcard URLs. Localhost and `127.0.0.1` are different origins;
   the provided configuration uses localhost consistently.
6. On the SPA's **API permissions**, add delegated `access_as_user` permission
   for **both** custom APIs. Do not use Graph `User.Read` as a substitute. MSAL
   also uses standard OpenID Connect sign-in scopes. Administrators must consent
   to the custom API permissions in **both organizations**, establishing the
   necessary enterprise applications/service principals. Tenant consent policies,
   cross-tenant restrictions, Conditional Access, or verified-publisher requirements
   may require additional administrator action; this code cannot approve them.
7. Agree the organization-wide policy with the administrators. The application
   itself requires no per-user or group assignment. An enterprise application's
   assignment requirement, guest restrictions, or Conditional Access can still
   narrow access; only the organization may change those policies. Do not remove
   organization-managed restrictions just to make a local test pass.

Microsoft documents [SPA authorization code with PKCE](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow),
[multitenant registrations and consent](https://learn.microsoft.com/en-us/entra/identity-platform/howto-convert-app-to-be-multi-tenant),
and [exposing custom API scopes](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-configure-app-expose-web-apis).

## What the settings mean

- **Tenant ID:** Microsoft's identifier for an organization's directory. OSU and
  OJPC have different tenant IDs. It is not an email address or a password.
- **SPA client ID / `AUTH_SPA_CLIENT_ID`:** the application ID of the browser UI.
  SPA means "single-page application." Each API checks that the token was issued
  to this browser app, using the signed `azp` claim.
- **Processing API audience:** the application ID of the Python backend. An
  access token must name this API as its intended recipient (`aud`). This prevents
  using a Microsoft Graph, browser-login, or Submission token against Processing.
- **Submission API audience:** the same recipient check for the Java backend.
- **Scope:** the permission the browser requests to call a backend. The full
  frontend value is `api://<that-api-client-id>/access_as_user`; the backend checks
  the short permission name `access_as_user`.
- **Redirect URI:** the local browser address Microsoft returns to after login.
  **Logout URI:** the address it returns to after sign-out.
- **CORS origins:** the exact browser origins allowed to call the API.
- **User Object ID:** still present in Microsoft-issued tokens as `oid`, but
  nobody needs to copy it into configuration or maintain a user list.

These identifiers are configuration, not client secrets. The SPA and both APIs
need **no client secret**. Microsoft creates the application IDs when the three
applications are registered; an email address cannot supply those application IDs.
Use an organizational owner and document ownership so future teams can manage
registrations without depending on a departing developer's personal credentials.
Removing access is handled by the organization's Microsoft account/application
policies. Previously issued access tokens may remain valid until expiration.

Microsoft explains audience, tenant, user, and client validation in its
[claims-validation guidance](https://learn.microsoft.com/en-us/entra/identity-platform/claims-validation).

## Configuration ownership

Copy the placeholder-only examples to untracked `.env` files. The values below are
configuration names, not real credentials. Replace angle-bracket placeholders;
leaving them in place intentionally prevents access.

| Setting | Location / purpose |
| --- | --- |
| `VITE_ENTRA_CLIENT_ID` | `frontend/.env`: SPA application/client ID |
| `VITE_OJPC_TENANT_ID`, `VITE_OSU_TENANT_ID` | `frontend/.env`: expected organizations; server checks remain authoritative |
| `VITE_PROCESSING_API_SCOPE` | `frontend/.env`: `api://<processing-api-client-id>/access_as_user` |
| `VITE_SUBMISSION_API_SCOPE` | `frontend/.env`: `api://<submission-api-client-id>/access_as_user` |
| `VITE_AUTH_REDIRECT_URI` | `frontend/.env`: exact registered callback URL |
| `VITE_AUTH_LOGOUT_URI` | `frontend/.env`: exact registered `/login` return URL |
| `VITE_API_URL` | Leave unset for the shared-origin proxy |
| `AUTH_OJPC_TENANT_ID`, `AUTH_OSU_TENANT_ID` | Root `.env` and `backend/.env`: confirmed tenant UUIDs |
| `AUTH_SPA_CLIENT_ID` | Both API environments: same SPA client ID as the frontend |
| `PROCESSING_API_AUDIENCE` | Root `.env`: Processing API application/client UUID |
| `SUBMISSION_API_AUDIENCE` | `backend/.env`: Submission API application/client UUID |
| `AUTH_REQUIRED_SCOPE` | Both API environments: `access_as_user` (scope name, not full URI) |
| `AUTH_CORS_ORIGINS` | Both APIs: `http://localhost:5173` for development; exact public HTTPS SPA origin in production |

For v2 access tokens the API audience is its **application/client UUID**, whereas
the requested scope includes the `api://` URI. All three app IDs must be distinct.
Tenant authorization belongs to both APIs; browser configuration alone cannot
grant access. There is no user allowlist to synchronize. These components need
no confidential-client secret. Do not introduce one into frontend configuration.

On macOS/Linux, from the repository root:

```bash
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
cp .env.example .env
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
# Edit the three .env files using administrator-provided settings.
export JAVA_HOME=$(/usr/libexec/java_home -v 25)  # macOS
cd frontend
npm ci
npm run dev:all
```

Use an installed Python 3.11+ interpreter if its executable is not `python3.12`.
The Processing launcher loads the root `.env`; Spring's dev profile reads
`backend/.env`; Vite reads `frontend/.env`. Restart after changing API configuration,
and restart Vite after changing frontend environment values. Frontend values are
compiled into production builds. In production, supply API settings through the
deployment environment rather than relying on the development profile.

From `frontend/`, `npm run dev:processing` and `npm run dev:submission` still start
the chosen API and UI. Navigate to `/processing` or `/upload` respectively. Access
to the other workflow requires its API to be running and its permission consented.

## Deployment, browser state, and logout

No production hosting/deployment configuration was present in this checkout.
Deploy the SPA and proxy both APIs behind one HTTPS origin: route
`/api/processing/*` to Python **before** routing other `/api/*` to Java.
Serve the SPA entry point for browser routes including `/auth/callback` and
`/access-restricted`. The `/auth/callback` entry also uses MSAL's redirect bridge
when loaded in its silent-renewal iframe; it must load its JavaScript assets and
must not be rewritten to a login challenge. If configuring frame restrictions,
permit the application's own origin to frame that callback (for example,
`frame-ancestors 'self'`). The application UI is not mounted inside the callback
iframe. Preserve `Authorization` headers. Vite changes the upstream
Host but forwards the browser's Origin, so configure `AUTH_CORS_ORIGINS` to
`http://localhost:5173` locally. A production proxy may likewise forward a public
Origin that differs from the API's perceived origin: allow that exact public HTTPS
origin. Empty CORS configuration denies cross-origin requests and is appropriate
only when the proxy preserves the browser's scheme and host as seen by the API.
Do not place protected
API responses or rendered client records in a CDN/browser cache; API responses
use `Cache-Control: no-store`. If different origins are necessary, configure only
their exact HTTPS origins in `AUTH_CORS_ORIGINS`; CORS never replaces authentication.

The application keeps workflow drafts and document previews in browser memory.
Sign-out clears application state, pending API work, document/blob URLs, and
application-owned authentication cache; same-origin tabs receive a logout signal.
Route guards prevent returning to protected screens through browser history.
Microsoft logout then clears the identity-provider session when that navigation
completes and returns to the configured login URL. The user must explicitly start
sign-in again; expired sessions and access denial do not trigger redirect loops.

Processing's SQLite case records and server working-document cache are shared
application data, not browser login sessions, and are retained behind API
authorization. Submission stores no client workflow or generated PDF server-side.
Already downloaded files and documents already opened in a separate viewer cannot
be recalled by logout. Previously issued access tokens can remain valid until
expiration; logout is not instantaneous token revocation. See Microsoft's
[MSAL sign-out behavior](https://learn.microsoft.com/en-us/entra/msal/javascript/browser/logout).

## Automated and live verification

Run from the repository root after installing dependencies:

```bash
PYTHONPATH=src .venv/bin/python -m pytest tests -q
cd backend
./mvnw test
cd ../frontend
npm run test:run
npm run build
```

API security tests generate synthetic RSA-signed access tokens and exercise
authentication without contacting Microsoft. Existing workflow tests stay synthetic;
test-only authentication fixtures do not enable a production bypass. Frontend
tests mock MSAL interactions and test route restrictions, API token selection,
failure handling, and logout cleanup. CI runs all three suites and the frontend
build. There is no separate lint/type-check script configured in this JavaScript
repository.

The frontend dependency changes also include compatible security patches for Vite,
Vitest and the test tooling's `undici` dependency. This avoids retaining known
development-server file-access and code-injection issues while introducing real
Microsoft sessions. The maintainers document the affected paths in the
[Vite advisory](https://github.com/vitejs/vite/security/advisories/GHSA-rq7h-c2jc-7f22)
and [Vitest advisory](https://github.com/vitest-dev/vitest/security/advisories/GHSA-qxg6-89mg-rqv8).
Run `npm audit` from `frontend/` when reviewing dependency updates.

After administrators complete setup, perform these live acceptance checks using
synthetic client data:

- Multiple users in each verified OJPC/OSU tenant can sign in without individual
  application enrollment, switch workflows, and consent to each API when prompted.
- A token from another organization or a personal Microsoft directory cannot
  reach client data. An allowed-looking email suffix never changes the outcome.
  Review guests represented inside an allowed tenant under that tenant's policies.
- Missing API permission is denied even for an allowed-tenant user. App-only
  tokens do not qualify as delegated user sessions.
- Direct signed-out links to `/stored`, `/laws`, `/upload`, `/client-info`,
  `/applications`, and `/download` lead to login without rendering client data.
- With no bearer header, directly request upload, forms, cases, documents, rules,
  and export. Expect 401, including through the reverse proxy. Swapping the two
  API tokens or using a Graph/ID token must fail.
- Cancel Microsoft sign-in or deny consent: the user sees a recoverable message.
  Let a session expire/revoke refresh access: the app clears protected state and
  offers explicit sign-in without a redirect loop.
- Sign out while data and previews are open, including a pending download and a
  second browser tab. Confirm drafts, previews, selections, and cached responses
  disappear and Back/Forward/refresh does not restore protected client data.
- Verify exact production callback/post-logout URLs, HTTPS proxy behavior,
  administrator consent, and both API scopes with actual organization accounts.

Those live identity-provider and organization-policy checks require real OJPC/OSU
accounts and administrator setup. Passing synthetic tests does not establish that
tenant consent, organization access policies, or production sign-in has been completed.
