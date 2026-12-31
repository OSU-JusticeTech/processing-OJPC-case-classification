# Microsoft authentication and organization access

The joint application uses one React SPA and two independently protected APIs.
Microsoft sign-in uses MSAL and authorization code flow with PKCE. The SPA is a
public client: it has **no client secret**, and this application never collects
Microsoft passwords. A Microsoft session does not by itself grant application access.

<a id="temporary-local-development-mode"></a>

## Local Development Without Microsoft Sign-In

Developer Mode is exclusively for trusted local testing with fictional cases.
Anyone using the local sandbox can test Processing, Submission, and Law Rules
draft editing without a Microsoft account or Azure subscription. Use invented
form entries and keep the sandbox off tunnels and public proxies.

**First-time setup (macOS).** Install Python 3.11+ (3.12 recommended), Node.js 24
and JDK 25. From the repository root:

```bash
python3.12 -m venv .venv  # first time only
.venv/bin/python -m pip install -r processing/requirements.txt
export JAVA_HOME=$(/usr/libexec/java_home -v 25)
npm ci --prefix frontend
```

**Start the sandbox.** Stop any previous OJPC run with Ctrl+C. Run these
commands from the repository root.

```bash
cd frontend
npm run setup:dev
npm run dev:local
```

`setup:dev` sets `AUTH_MODE=dev` and `APP_ENV=development` in
`processing/.env` and `submission/.env`, preserving Microsoft settings
and approved users. The frontend discovers both APIs. Only `dev:local` supplies
the required `NODE_ENV=development` and fresh server-side `OJPC_LOCAL_DEV_KEY`.
Leave that key unset. The launcher sets `AUTH_CORS_ORIGINS=http://localhost:5173`
and an empty `VITE_API_URL`. Vite and both APIs bind to `127.0.0.1`.

**Verify both workflows.** Wait for both APIs to finish starting, then open
[Developer Login](http://localhost:5173/login) and click **Continue in Developer
Mode**. After both APIs confirm local mode, the button signs you in and returns
you to the page you requested. **Role to test** picks which of the four
[roles](#roles) you sign in with; it starts on Admin.

1. In **Case Search**, search for `SYN-1001`. Processing loads the fictional case.
2. Open **Application** in the navigation and choose **New application**. Click
   **Download synthetic CHS spreadsheet**, upload that same file, and choose
   **Next**. Submission parses two fictional cases and opens Client Info.
3. In **Law Rules**, choose **Start a draft from this**, create a draft, and edit
   it. Published rules stay read-only.
4. To try a rule review, sign in as **Staff**, request a change to R.C. 2913.02
   in **Law Rules**, and open `SYN-1001` in **Stored cases**: its results are on
   hold. Sign out, sign in as **Attorney**, and accept or decline the request.
   Restarting the sandbox clears requests.

Each API checks the local proxy and issues its own 15-minute session. Signing
out or reloading returns you to Developer Login. Restarting the sandbox resets
the synthetic cases, drafts, and workbook signatures. Real Microsoft users sign
in through Entra and each API checks their access independently.

**Switch back to Microsoft.** Stop the entire launcher with Ctrl+C, then from
`frontend/` run:

```bash
npm run setup:entra
npm run dev:all
```

This restores `AUTH_MODE=entra` (the default) and `APP_ENV=production` in the
two local backend files. Use `dev:all` for Microsoft and `dev:local` for Developer
Login. Restart all three services after switching.

| Problem | Fix |
| --- | --- |
| Port already in use (including macOS `Errno 48`) | Stop the old OJPC run in its terminal. Vite needs 5173, Processing needs 8000 and Submission needs 8080. |
| Developer Login is missing or shows a configuration error | Wait for both APIs, then reload **http://localhost:5173/login**. Use the hostname `localhost` exactly. Check both backend files, and use `dev:local`. |
| Local launcher refuses the environment | Clear conflicting shell overrides for `AUTH_MODE`, `APP_ENV` or `NODE_ENV`, and remove any manually set `OJPC_LOCAL_DEV_KEY`. Rerun the setup and start commands. |
| Upload rejects a workbook (the message appears on the upload screen; your session and drafts are kept) | Download a new sample from the same run and upload it as downloaded. Editing the workbook or restarting invalidates its signature. |

### Synthetic workflows and data isolation

- Processing always uses a **new temporary SQLite database** with the bundled
  synthetic seed, ignoring `OJPC_DB_PATH`. The file is deleted at shutdown. It never opens the existing case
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

Use the switch-back commands in [Local Development Without Microsoft Sign-In](#local-development-without-microsoft-sign-in).
Clear old synthetic downloads when no longer needed.
To retire the feature entirely, remove the local launcher/proxy/session modules,
Developer Login UI and corresponding tests in a reviewed change; leaving it disabled
does not introduce an alternate production authentication path.

Stop `dev:local` with Ctrl+C before running the checks: the Python security tests
verify a real listener on port 8000, so that port must be free. Run all
authentication/workflow tests plus launcher checks:

```bash
# From repository root
PYTHONPATH=processing/src .venv/bin/python -m pytest processing/tests -q
cd submission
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
and `oid`. The Processing check also returns the account's name, roles and permissions. Direct requests to the APIs undergo the same checks as browser requests.

MSAL uses the Microsoft public-cloud `/common` authority for both work/school
and personal accounts, unless `VITE_ENTRA_TENANT_ID` names one directory. Each receiving API authenticates its own delegated v2
access token. It verifies the Microsoft RS256 signature, the exact issuer for
the signed tenant UUID, the signing key's issuer, audience, SPA client (`azp`),
token times, user object ID and delegated scope. Both use the fixed Microsoft
[common v2 key set and issuer validation rules](https://learn.microsoft.com/en-us/entra/identity-platform/access-tokens#validate-tokens).
A token cannot select a key server. Each API uses its own client UUID as audience.

After authentication, each API applies the same record access policy:

| Verified identity | Record access |
| --- | --- |
| Issued by the configured OJPC or OSU directory | What the [roles](#roles) in the token allow. No role, no access. Guests of that directory are treated the same way |
| Issued by the Microsoft personal-account directory | Only an exact `tid:oid` pair in that API's `AUTH_APPROVED_PERSONAL_USERS`, always as staff |
| Issued by any other organization | Denied |

Email, UPN and display name are unsuitable for granting record access. The directory
that owns the three registrations has no special authorization. Both organization
IDs remain required and must be distinct from the personal-account directory.
Missing or invalid tokens receive **401**. A valid user token without record
authorization or without the required scope receives **403**.

<a id="roles"></a>

### Roles

A Microsoft administrator gives each person one or more roles. The app reads them
from the verified access token and has no screen for assigning them. The email
domain does not matter: an account has the roles its directory gave it.

| | Staff | Attorney | Rule editor | Admin |
| --- | --- | --- | --- | --- |
| Search, validate, export, PDFs, view rules | Yes | Yes | Yes | Yes |
| Request a rule change, which holds the results that use the rule | Yes | Yes | Yes | Yes |
| Override a client's result | | Yes | | Yes |
| Create and edit draft rules | | | Yes | Yes |
| Review a rule change request | | Yes | Yes | Yes |
| Review their own request | | | | Yes |

Publishing rules stays outside the app for every role. See
[Changing the law](processing/changing-the-law.md).

`processing/src/api/roles.py` is the source of this table, and the API enforces it
on every request. The screens only hide what an account cannot do. Submission
requires any one of the four roles. Overrides, rule edits, requests and reviews
record the signed-in account, not a name sent by the browser.

#### Set up the roles in Microsoft

1. On **both** API registrations, not the SPA, open **App roles** and create these
   four. Allowed member type is **Users/Groups**. The values must match exactly.

   | Display name | Value |
   | --- | --- |
   | Staff | `staff` |
   | Attorney | `attorney` |
   | Rule editor | `rule_editor` |
   | Admin | `admin` |

2. In each directory whose people will sign in, open **Enterprise applications**,
   choose the API, then **Users and groups**, and assign each person a role. Do it
   for both APIs: each API's token carries only that API's roles. Processing's
   role decides what the person can do there.
3. A change applies when the person's token is next issued. Signing out and in again
   gets a new one.

Microsoft documents [adding app roles and reading them from the token](https://learn.microsoft.com/en-us/entra/identity-platform/howto-add-app-roles-in-apps)
and [assigning people](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/assign-user-or-group-access-portal).
Assigning needs at least the Cloud Application Administrator role. Assigning a role
to a group needs Microsoft Entra ID P1 or P2, and nested groups are not supported.

#### Who assigns roles when OJPC and OSU have separate directories

| Setup | Who assigns roles |
| --- | --- |
| People sign in through their own directory (`VITE_ENTRA_TENANT_ID` empty) | Each directory's administrator, for that directory's people. OSU IT would assign the students' roles, and could make someone an admin |
| Everyone signs in through OJPC's directory (`VITE_ENTRA_TENANT_ID` set to OJPC's tenant ID), with students invited there as guests | OJPC's administrator, for everyone |

For OJPC to control every role, use the second setup. Inviting guests is not enough
without the setting: through `/common`, Microsoft signs a student in to OSU's
directory, and the token carries OSU's roles. If only OJPC should be trusted, do not
leave OSU's directory assigning roles: a token from it is still accepted.

This follows from Microsoft's description of
[multitenant applications](https://learn.microsoft.com/en-us/entra/identity-platform/howto-convert-app-to-be-multi-tenant)
and [token claims](https://learn.microsoft.com/en-us/entra/identity-platform/access-token-claims-reference).
**It has not been tried with real directories.** Test a guest's roles before relying
on it.

A student testing space is a separate deployment with its own registrations or
directory settings, and synthetic data. A role in one deployment's registrations
gives nothing in another's.

### Microsoft sign-in and each API's approval

The first **Sign in with Microsoft** request establishes the browser's Microsoft
identity using `openid`, `profile`, and MSAL's default `offline_access` scope.
When a protected route opens, the app
separately requests that API's `api://<api-client-id>/access_as_user` scope and
calls its `/auth/me` endpoint. Processing and Submission always receive separate
access tokens. See [Microsoft's OpenID Connect scope guidance](https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc#openid-connect-scopes).

If Microsoft requires a further step to issue an API token, the login screen
shows the signed-in account, the affected API, and the available actions.

| Situation | Available action |
| --- | --- |
| The resource API needs provisioning in the signed-in directory | **Set up Processing API** or **Set up Submission API** |
| User consent or another Microsoft interaction is needed | **Continue with Microsoft** |
| Administrator approval or policy denial | Ask the directory administrator to review the named API and the displayed error reference |
| IT completed setup or a temporary failure was resolved | **Check API access again** |

The setup action requests only the affected API's `api://<api-client-id>/.default`
with `prompt=consent`. Microsoft uses this to present the statically configured
permissions for consent. The ordinary consent action requests the named `access_as_user`
scope. Both actions use the selected account and its tenant-specific authority.
An API still requires its own audience and the delegated `access_as_user` claim
after setup. Microsoft's consent screen can include other permissions configured
on the client registration, so review that registration's API permissions.
See [Microsoft's bundled consent procedure for AADSTS650052](https://learn.microsoft.com/en-us/troubleshoot/entra/entra-id/app-integration/bundle-consent-application-registrations).

Setup can provision the resource through the API's configured
`api.knownClientApplications` relationship when Microsoft permits that account to
consent. Each organization controls its user consent and Conditional Access policies.
When OSU requires approval, an authorized administrator in the OSU directory must
review the SPA's access to **both** APIs. An admin-consent URL targets the receiving
organization's tenant. The same process applies to OJPC.
See [Microsoft's multitenant consent guidance](https://learn.microsoft.com/en-us/entra/identity-platform/howto-convert-app-to-be-multi-tenant#consent-and-multi-tier-applications)
and [administrator-consent requirements](https://learn.microsoft.com/en-us/entra/identity-platform/v2-admin-consent).

**Check API access again** retries the affected API and returns to the intended
route after authorization. Cancelling API consent leaves the user in control of
the next attempt. If a service returns HTTP 403, the app shows **Access restricted**.

### Test and enroll a personal account locally

1. With the services stopped, set `AUTH_MODE=entra` and configure the registration
   IDs and scopes below. Start all three from `frontend/` with `npm run dev:all`.
2. Keep `AUTH_APPROVED_PERSONAL_USERS=` empty on both APIs for the first test.
   Open **http://localhost:5173/login** and choose **Sign in with Microsoft**.
   Select the personal account and complete any Microsoft consent prompts.
3. Expect **Access restricted**. Choose **Show my verified Microsoft identity**. It
   requests only the caller's own verified `tid` and `oid` from the receiving
   API. The two endpoints are `GET /api/processing/auth/identity` and
   `GET /api/auth/identity`. Both require a valid delegated token for that API
   with the required scope. They take no identity argument and return no records.
4. The person approving access should verify that the displayed pair belongs to
   the intended account, for example by witnessing sign-in and the identity
   screen in a fresh browser session. Only share the two identifiers. A screenshot,
   typed email address or request from an unknown person is insufficient for enrollment.
5. Once approved, add the same setting to the ignored **`processing/.env`** and
   **`submission/.env`**, replacing the placeholder with the displayed object UUID:

   ```dotenv
   AUTH_APPROVED_PERSONAL_USERS=9188040d-6c67-4c5b-b112-36a304b66dad:<verified-object-uuid>
   ```

   The first UUID is Microsoft's personal-account tenant. Additional approved pairs
   are comma-separated. Keep this policy on the servers.
6. Restart both APIs, sign out and sign in again. Open **Case Search** and **Upload
   Spreadsheet** to exercise both API permissions. If the second API needs consent,
   choose **Continue with Microsoft**. Use synthetic data for testing.
   Remove the pair from both APIs and restart to remove its personal-account access.

## Organization confirmation and Microsoft Entra registration

These steps need authorized OJPC/OSU administrators for organization-specific consent. Public tenant metadata can confirm a domain mapping. Only the organization can confirm its access policies.

1. **Confirm OJPC's identity provider first.** Ask OJPC IT whether staff
   `@ohiojpc.org` accounts use Microsoft 365/Microsoft Entra ID, and obtain the
   confirmed directory (tenant) ID from an administrator. Confirm OSU's tenant ID
   and its policy for this project with OSU IT. A mail domain or MX record is not
   sufficient proof of tenant ownership. If OJPC does not use Entra, this integration
   cannot authenticate its staff until the identity-provider plan is resolved.
2. Keep one SPA registration and two separate resource registrations for
   Processing and Submission. For direct sign-in and delegated API access from
   work, school and personal accounts, verify that **all three** use
   `AzureADandPersonalMicrosoftAccount`. The registration directory identifies
   their owner and is separate from both organizational access settings.
3. For each API, configure `api.requestedAccessTokenVersion=2`, the default
   Application ID URI `api://<that-api-client-id>`, and an enabled delegated
   scope named `access_as_user`. Verify that the SPA can obtain those delegated
   scopes as a personal user (for user consent, select **Admins and users**).
   Organizational consent policies still apply. Both APIs only validate tokens
   and need neither a client secret nor a redirect URI.
4. On the SPA registration, add a **Single-page application** platform. Register
   `http://localhost:5173/auth/callback` and `http://localhost:5173/login` for local
   development. The latter is the post-logout return URI. Do not enable implicit
   access-token/ID-token grants or password grants. PKCE is handled by MSAL.
   For the packaged install in `deploy/`, also register
   `http://localhost:3000/auth/callback` and `http://localhost:3000/login`. Its
   identifiers go in `deploy/.env`.
5. Once an actual production origin has been chosen, also register exactly
   `https://<production-host>/auth/callback` and
   `https://<production-host>/login`, replacing the placeholders with that origin.
   Set frontend redirect/logout configuration to those exact URLs and rebuild.
   Do not use wildcard URLs. Localhost and `127.0.0.1` are different origins;
   the provided configuration uses localhost consistently.
6. On the SPA's **API permissions**, add delegated `access_as_user` permission
   for **both** custom APIs. Do not use Graph `User.Read` as a substitute. MSAL
   also uses standard OpenID Connect sign-in scopes. Establish the necessary enterprise applications/service principals in both
   organizations and obtain administrator consent wherever tenant policies require it. Tenant consent policies,
   cross-tenant restrictions, Conditional Access, or verified-publisher requirements
   may require additional administrator action; this code cannot approve them.
   If an external tenant reports that a resource principal is missing, ask its
   administrator to provision/consent to both APIs and the SPA. For these three
   registrations in one home directory, bundled consent is also supported via
   each API's `api.knownClientApplications` with the SPA client ID. See
   [Microsoft's multitenant consent guidance](https://learn.microsoft.com/en-us/entra/identity-platform/howto-convert-app-to-be-multi-tenant).
7. Agree the organization-wide policy with the administrators. The application
   keeps personal approvals separately from organizational access. An enterprise application's
   assignment requirement, guest restrictions, or Conditional Access can still
   narrow access; only the organization may change those policies. Do not remove
   organization-managed restrictions just to make a local test pass.

Microsoft documents [SPA authorization code with PKCE](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow),
[multitenant registrations and consent](https://learn.microsoft.com/en-us/entra/identity-platform/howto-convert-app-to-be-multi-tenant),
and [exposing custom API scopes](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-configure-app-expose-web-apis).

## Disclaimer

After signing in, the user must accept the disclaimer before any page opens,
whichever page they were heading for. The app asks again at each sign-in, and a
refresh within the same Microsoft session does not repeat it.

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
  personal accounts require this ID for explicit enrollment.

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
| `VITE_ENTRA_TENANT_ID` | `frontend/.env`: optional. One directory's tenant ID, to sign everyone in through it. See [who assigns roles](#who-assigns-roles-when-ojpc-and-osu-have-separate-directories) |
| `VITE_PROCESSING_API_SCOPE` | `frontend/.env`: `api://<processing-api-client-id>/access_as_user` |
| `VITE_SUBMISSION_API_SCOPE` | `frontend/.env`: `api://<submission-api-client-id>/access_as_user` |
| `VITE_AUTH_REDIRECT_URI` | `frontend/.env`: exact registered callback URL |
| `VITE_AUTH_LOGOUT_URI` | `frontend/.env`: exact registered `/login` return URL |
| `VITE_API_URL`, `VITE_PROCESSING_API_URL` | Leave unset for the shared-origin proxy. Set them to the Submission and Processing origins only when the APIs are hosted separately |
| `AUTH_OJPC_TENANT_ID`, `AUTH_OSU_TENANT_ID` | `processing/.env` and `submission/.env`: confirmed tenant UUIDs |
| `AUTH_SPA_CLIENT_ID` | Both API environments: same SPA client ID as the frontend |
| `PROCESSING_API_AUDIENCE` | `processing/.env`: Processing API application/client UUID |
| `SUBMISSION_API_AUDIENCE` | `submission/.env`: Submission API application/client UUID |
| `AUTH_APPROVED_PERSONAL_USERS` | Both APIs: identical approved personal `tid:oid` pairs, empty by default |
| `AUTH_REQUIRED_SCOPE` | Both API environments: `access_as_user` (scope name, not full URI) |
| `AUTH_CORS_ORIGINS` | Both APIs: `http://localhost:5173` for development; exact public HTTPS SPA origin in production |

For v2 access tokens the API audience is its **application/client UUID**, whereas
the requested scope includes the `api://` URI. All three app IDs must be distinct.
Tenant authorization belongs to both APIs; browser configuration alone cannot
grant access. These components need
no confidential-client secret. Do not introduce one into frontend configuration.

On macOS/Linux, from the repository root:

```bash
python3.12 -m venv .venv
.venv/bin/python -m pip install -r processing/requirements.txt
cp -n processing/.env.example processing/.env
cp -n submission/.env.example submission/.env
cp -n frontend/.env.example frontend/.env
# Edit the three .env files using administrator-provided settings.
export JAVA_HOME=$(/usr/libexec/java_home -v 25)  # macOS
cd frontend
npm ci
npm run dev:all
```

Use an installed Python 3.11+ interpreter if its executable is not `python3.12`.
The Processing launcher loads the `processing/.env`; Spring's dev profile reads
`submission/.env`; Vite reads `frontend/.env`. Restart after changing API configuration,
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

The Application Dashboard and wizard keep all Submission drafts in memory for
the current tab and account, including uploaded case data, SSNs, form edits,
and sign-off details. **Save** lets you switch applications and resume editing
in that session. Refreshing or closing the tab, signing out of Microsoft or
Developer Mode, session expiration, access denial, and account changes clear
all drafts. A Microsoft session can survive a refresh with an empty Dashboard.
The app never writes workflow data to `sessionStorage`, `localStorage`, or
IndexedDB. It removes the old `ojpc.submission.sessions` entry without loading
its contents. Document previews also stay in memory.
Sign-out clears application state, pending API work, document/blob URLs, and
application-owned authentication cache; same-origin tabs receive a logout signal.
Route guards prevent returning to protected screens through browser history.
Microsoft logout then clears the identity-provider session when that navigation
completes. The app requests a return to its login URL. For personal accounts, Microsoft also requires a registered HTTPS front-channel logout URL for automatic return. The local HTTP app has no front-channel handler. If Microsoft stays on the signed-out screen, reopen the application login page. The user must explicitly start
sign-in again; expired sessions and access denial do not trigger redirect loops.

Processing's SQLite case records and server working-document cache are shared
application data, not browser login sessions, and are retained behind API
authorization. Submission stores no client workflow or generated PDF server-side.
Already downloaded files and documents already opened in a separate viewer cannot
be recalled by logout. Previously issued access tokens can remain valid until
expiration; logout is not instantaneous token revocation. See Microsoft's
[MSAL sign-out behavior](https://learn.microsoft.com/en-us/entra/msal/javascript/browser/logout).

## Automated and live verification

Run from the repository root after installing dependencies. Use Java 25; on macOS,
set `JAVA_HOME` with `export JAVA_HOME=$(/usr/libexec/java_home -v 25)` first.

```bash
PYTHONPATH=processing/src .venv/bin/python -m pytest processing/tests -q
(cd submission && ./mvnw test)
(cd frontend && npm run test:local-dev)
(cd frontend && npm run test:run)
(cd frontend && npm run build)
```

To run the focused Microsoft sign-in, route-authorization, and API-approval UI
tests from the repository root:

```bash
cd frontend
npm run test:run -- tests/pages/auth/LoginScreen.test.jsx tests/microsoftIdentity.test.jsx tests/authentication.test.jsx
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

- A person with each role in each verified tenant can sign in, switch workflows, and
  consent to each API when prompted, and can do only what the [roles](#roles) table says.
- A person with no role is refused by both APIs, and gets access after a role is
  assigned and they sign in again. Removing the role removes access.
- If guests are used, a student invited to OJPC's directory gets the role OJPC gave
  them, not one from OSU.
- A token from another organization or an unapproved personal Microsoft account cannot
  reach client data. An allowed-looking email suffix never changes the outcome.
  Review guests represented inside an allowed tenant under that tenant's policies.
- Missing API permission is denied even for an allowed-tenant user. App-only
  tokens do not qualify as delegated user sessions.
- Direct signed-out links to `/stored`, `/laws`, `/dashboard`, `/upload`, `/client-info`,
  `/applications`, and `/download` lead to login without rendering client data.
- With no bearer header, directly request upload, forms, cases, documents, rules,
  and export. Expect 401, including through the reverse proxy. Swapping the two
  API tokens or using a Graph/ID token must fail.
- Cancel Microsoft sign-in or deny consent: the user sees a recoverable message.
  Let a session expire/revoke refresh access: the app clears protected state and
  offers explicit sign-in without a redirect loop.
- Test an external account whose directory permits SPA sign-in and still needs
  an API provisioned. Verify the screen names the affected API. After authorized
  IT setup, **Check API access again** should return to the intended route.
- Sign out while data and previews are open, including a pending download and a
  second browser tab. Confirm drafts, previews, selections, and cached responses
  disappear and Back/Forward/refresh does not restore protected client data.
- Verify exact production callback/post-logout URLs, HTTPS proxy behavior,
  administrator consent, and both API scopes with actual organization accounts.

Those live identity-provider and organization-policy checks require real OJPC/OSU
accounts and administrator setup. Passing synthetic tests does not establish that
tenant consent, organization access policies, or production sign-in has been completed.
