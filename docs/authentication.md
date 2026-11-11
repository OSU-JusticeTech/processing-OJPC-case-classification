# Microsoft authentication and approved-user access

The joint application uses one React SPA and two independently protected APIs.
Microsoft sign-in uses MSAL and authorization code flow with PKCE. The SPA is a
public client: it has **no client secret**, and this application never collects
Microsoft passwords. A Microsoft session does not by itself grant application access.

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
required delegated scope (`scp`), and an approved tenant/user identity pair.
The browser requests each API's scope separately. Neither API accepts a Microsoft
Graph token, SPA ID token, or the other API's access token.

The two permitted organizations are configured by tenant ID. Approved users are
explicit `(tid, oid)` pairs in `AUTH_APPROVED_USERS`, not everyone in either tenant.
The enrollment email-domain policy is `ohiojpc.org` for OJPC staff and `osu.edu`
for approved OSU project developers. Email, UPN, display name, and
`preferred_username` are **never runtime authorization keys**. There is no
registration UI, password fallback, development bypass, or automatic domain enrollment.
Missing or malformed security configuration denies access.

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
   checks and the approved-user list narrow this multitenant registration to the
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
7. Where tenant policy supports it, require assignment to the enterprise
   application and assign only reviewed project users or a deliberately maintained
   group. Such assignment is an additional control; the implemented API policy
   remains the explicit identity allowlist. No existing application roles/groups
   were present in this checkout, and none are silently treated as authorization.

Microsoft documents [SPA authorization code with PKCE](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow),
[multitenant registrations and consent](https://learn.microsoft.com/en-us/entra/identity-platform/howto-convert-app-to-be-multi-tenant),
and [exposing custom API scopes](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-configure-app-expose-web-apis).

## Enrolling and removing approved users

Enrollment is an administrative process outside the application's public UI:

1. An authorized project/OJPC administrator confirms the person is current OJPC
   staff or an approved OSU project developer. OSU affiliation alone is insufficient.
2. The organization's directory administrator verifies the organization's tenant
   ID and the user's **Object ID** in that tenant. Obtain the object ID from the
   Entra user record, not a display name, application ID, browser-submitted claim,
   or an unverified pasted JWT. The `oid` is tenant-specific; a guest object is not
   interchangeable with the user's home-tenant object.
3. Verify the person's institutional email against the directory and organization
   administrator: an OJPC account must have an approved `@ohiojpc.org` address;
   an OSU developer must have an approved `@osu.edu` address. Do not enroll a
   personal/guest account solely because its UPN, alias, or display text resembles
   one of those domains. Resolve guest or alternate-login arrangements with both
   administrators before enrolling the exact identity that will issue the token.
4. Record the verification, approver, role, and review date in the organization's
   access record outside Git. Add the verified pair to **both backends'**
   `AUTH_APPROVED_USERS`, separated by commas:

   ```dotenv
   AUTH_APPROVED_USERS=<ojpc-tenant-id>:<approved-ojpc-user-object-id>,<osu-tenant-id>:<approved-osu-developer-object-id>
   ```

5. Restart both APIs after changing configuration. Test `/auth/me` in each API
   with that user's corresponding access token. Review access periodically and
   remove developers when their project involvement ends.

Removing a pair from both running APIs' configuration and restarting denies that
identity on subsequent API requests, even if its access token has not expired.
Logout alone does not perform this administrative removal. Never put real user
identity lists or client records into example files or test fixtures.

Microsoft recommends immutable `tid` plus `oid` for authorization and warns against
authorizing by mutable identity names in its [claims-validation guidance](https://learn.microsoft.com/en-us/entra/identity-platform/claims-validation).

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
| `AUTH_APPROVED_USERS` | Both API environments: reviewed `tid:oid` pairs |
| `AUTH_CORS_ORIGINS` | Both APIs: `http://localhost:5173` for development; exact public HTTPS SPA origin in production |

For v2 access tokens the API audience is its **application/client UUID**, whereas
the requested scope includes the `api://` URI. All three app IDs must be distinct.
The allowlist belongs only to API configuration, never in `VITE_*` variables.
The domain policy is documented in the examples for enrollment; it is deliberately
not a browser-controlled or email-claim authorization setting. These components
need no confidential-client secret. Do not introduce one into frontend configuration.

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

- Approved OJPC staff and approved OSU developer can sign in, use their authorized
  workflow, switch workflows, and consent to each API when prompted.
- An unenrolled user in either tenant is restricted; another organization and a
  personal Microsoft account cannot reach client data. An email suffix alone
  never changes the outcome.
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
tenant consent, enrollment, or production sign-in has been completed.
