# OJPC Application Prep Tool — Frontend

Unified React (Vite) frontend. See the [root README](../README.md) for the full
install and run story; this file covers the frontend specifically.

## Overview

After Microsoft sign-in and API authorization, users return to the requested screen
(default **Case Search**, `/processing`).
The shared nav reaches every screen:

- **Processing** (Processing Team): Case Search, Stored, Law Rules
- **Submission** (Submission Team, the **Application** nav link): Application Dashboard → Upload Spreadsheet → Client Info → Review & Edit → Sign & Download

### Lawyer eligibility overrides (Stored Cases)

From **Stored**, open a case → **View decision logic** on a sealing or
expungement result. The automatic outcome can be overridden (same outcome
categories the engine uses) with a required explanation. The engine result stays
visible; the override is saved in SQLite and reloads when the case is reopened.
Clear the override to return to the automatic result. If facts change after an
override, the UI marks it stale.

Every override records who made it: the modal sends the signed-in user's email
as `overridden_by`, and the API rejects a blank one, so the override controls
are disabled until someone is signed in. The email comes from the Microsoft
account.

**It is attribution, not permission.** The API requires a signed-in user, but
the recorded name is still what the browser sends, and overriding is not
restricted to lawyers. OJPC has not defined a lawyer role to check against.

API calls go through the Vite proxy:

- `/api/processing/*` → Processing FastAPI on `:8000` (case search, documents,
  validation, eligibility, CHS export, rulesets)
- every other `/api/*` → Submission Spring Boot on `:8080` (`POST /api/upload`, `POST /api/forms`)

Leave `VITE_API_URL` unset so calls use relative paths and go through the proxy.
Both backend environment examples permit the exact development origin
`http://localhost:5173` for CORS; the Vite server uses strict port 5173 because
registered redirect URLs must match exactly.

This frontend is primarily responsible for MR-07, MR-09, MR-10, MR-11, and MR-17,
and shares MR-08, MR-12 through MR-15 with the backend — see
[`docs/submission/REQUIREMENTS.md`](../docs/submission/REQUIREMENTS.md).

## Tech Stack

- **Vite + React 18** — no meta-framework
- **React Router 7** (`react-router-dom`) for page routes
- **React Context** for state — `AuthContext` (login) and `WorkflowContext`
  (Submission wizard); no Redux/Zustand
- **Plain CSS** with custom properties — no Tailwind, CSS-in-JS, or component library

## Scripts

```bash
npm install
cp .env.example .env         # fill public Entra IDs/URLs before sign-in
npm run dev                 # Vite UI on http://localhost:5173
npm run dev:processing-api  # Processing FastAPI on :8000 (processing/scripts/run-processing-api.js)
npm run dev:submission-api         # Submission Spring Boot on :8080 (needs Java 25)
npm run dev:all             # both APIs + UI (Ctrl+C stops all)
npm run dev:processing      # Processing API + UI
npm run dev:submission      # Spring Boot + UI
npm run build
npm run preview
npm test                    # Vitest watch mode
npm run test:run            # Vitest once
npm run coverage
```

`vite --mode mock` makes the upload page return the synthetic
`src/api/mocks/uploadMock.js` response instead of calling the Submission API —
useful for synthetic UI fixtures. It still requires Microsoft sign-in and a
successful Submission API authorization check; mock mode never bypasses access control.

## Screens

| Route | Folder | Notes |
|---|---|---|
| `/login` | `pages/auth/` | Public Microsoft sign-in; no password collection. The disclaimer opens after sign-in, before any page |
| `/auth/callback` | `pages/auth/` | Public MSAL redirect callback; hidden iframe renewal uses the MSAL bridge |
| `/access-restricted` | `pages/auth/` | Public explanation and sign-out for an unsupported organization or missing API permission |
| `/processing` | `pages/processing/` | Case Search wizard: search → validate → eligibility → result/export |
| `/stored` | `pages/stored/` | Stored cases from the Processing DB (lookup restores saved edits, facts, overrides) |
| `/laws` | `pages/laws/` | Ruleset viewer/editor (degrees, flags, waiting periods) |
| `/dashboard` | `pages/dashboard/` | Submission authorization required. Start, switch, resume, or remove applications in this tab. |
| `/upload` | `pages/upload/` | Upload a CHS `.xlsx`; eligible cases start selected |
| `/client-info` | `pages/client-info/` | Client details for the court forms, prefilled from the spreadsheet; blank fields are flagged and can be confirmed to continue |
| `/applications` | `pages/applications/` | Review & Edit: One tab per court (Common Pleas, Municipal), shows a Formatted Client Information tab and one tab per application, labelled by case number (or "Application N" if the case has none); every field optional, missing ones marked amber with a count |
| `/download` | `pages/download/` | Sign & Download: staff sign-off, confirmed in a disclaimer popup, then a PDF per case or Download all as one ZIP, via `POST /api/forms` (MR-17) |

`/client-info`, `/applications`, and `/download` redirect to `/upload` when no
spreadsheet has been uploaded. **Next** or **Save** adds an application to the
Dashboard for the current session. You can switch between applications and
resume each at its last step. All Submission drafts, including SSNs, stay in
this tab's memory. Refreshing, closing the tab, signing out, losing access, or
switching accounts clears every application on the Dashboard.

## Microsoft authentication

For local testing without Microsoft registration, stop the previous OJPC run
with Ctrl+C, then run `npm run setup:dev` and `npm run dev:local` from this
directory. At http://localhost:5173/login, **Continue in Developer Mode** signs
you in as the synthetic developer for both workflows and Law Rules draft editing.
Use this mode only for trusted local testing. See the
[local sandbox guide](../docs/authentication.md#temporary-local-development-mode).
To return to Microsoft sign-in, stop the launcher, then run `npm run setup:entra`
and `npm run dev:all` with Entra settings configured.
The Developer Login UI appears only in the dedicated loopback Vite run after both
APIs confirm developer mode. A build-time hint is not an authentication credential;
the servers independently guard their sessions and permissions. Production builds,
preview, and ordinary Entra development do not activate it.

Follow [the shared Entra setup guide](../docs/authentication.md) for the three app
registrations, tenant verification, and administrator consent.
Copy `.env.example` to `.env`; frontend values are public build-time configuration.
The APIs enforce organizational access and the personal-account allowlist. Rebuild
after changing the public SPA client ID, either API scope, or a redirect URL.
Configure both scopes even when running only one backend locally.

`@azure/msal-browser` uses the Microsoft `/common` authority and authorization-code/PKCE
flow with redirect interaction. `AuthProvider` initializes MSAL and completes its
redirect once. `/auth/callback` must be served by the same SPA in development and
production; the production server must rewrite application routes to `index.html`.
`main.jsx`/`pages/auth/bootstrap.js` use the maintained MSAL redirect bridge **only**
inside a hidden callback iframe, without mounting protected application pages.
Top-level redirects use `handleRedirectPromise`. Host the Vite build's bridge
chunk alongside its other assets; any CSP must permit Microsoft's sign-in/token
endpoints and the same-origin callback iframe needed by MSAL.

Initial sign-in requests OpenID Connect identity scopes. Each workflow then asks
for its own API's `access_as_user` token and authorization. If a resource needs
provisioning, the login screen offers **Set up Processing API** or **Set up
Submission API**, using that resource's `/.default` consent request. User consent
and additional interaction use **Continue with Microsoft**. Administrator-only,
denied, or unknown failures show guidance and **Check API access again**, without
an automatic redirect. The signed-in identity and intended route are retained.
These actions cannot override OSU/OJPC administrator policies; see the
[approval-flow guide](../docs/authentication.md#microsoft-sign-in-and-each-apis-approval).

`RequireAuth` waits for the relevant backend's `/auth/me` authorization before
mounting a protected route. Processing pages check `/api/processing/auth/me`;
Submission pages check `/api/auth/me`. Thus either team's development command can
run independently. API authorization uses validated stable `tid`/`oid` identity;
username/email is display text only. The APIs remain the security boundary even
if browser state is modified.

Every client-data request uses `authorizedFetch(service, ...)`. It asks MSAL for
that service's **access token**, restricts where the bearer header may be sent,
omits cookies, disallows fetch redirects, and bypasses HTTP caches. Law-rule seed
exports also use authenticated fetches before downloading. No ID token or Graph
token is substituted. A missing/expired session leads to explicit sign-in; an API
403 leads to Access restricted. Token renewal never starts an interactive redirect
in the background. Microsoft cancellation/failure and API unavailability offer
explicit retry without redirect loops.

Sign out immediately clears both workflows' React state, selected uploads, form
drafts, cached documents, and tracked blob URLs. Outstanding requests, body
reads, and ZIP downloads are invalidated so late results cannot restore client data. MSAL clears
the entire SPA token/account cache and performs Microsoft's logout redirect to
`/login`; no unrelated browser storage is cleared. An opaque logout notification
coordinates other tabs. Tabs returning from Microsoft compare the notification
against their pre-login value; restored back/forward-cache pages clear their local
session. If Microsoft logout fails, the app remains locally signed out and says so.
Previously downloaded files and durable Processing database records are retained;
logout does not instantly revoke previously issued access tokens.

## Testing

Tests use **Vitest** (shares `vite.config.js`), **React Testing Library** +
**user-event**, and **jsdom**. Test files live in `tests/`, mirroring `src/`:

- `tests/authentication.test.jsx` — real guards/transport with synthetic MSAL and API fixtures:
  multiple OJPC/OSU identities, restricted/missing sessions, direct routes, token
  separation, expiry, failed configuration, logout races and cross-tab cleanup
- `tests/pages/auth/` — sign-in/callback screens, provider and iframe bridge
- `tests/api/` — unit tests for response mapping (`authorizedFetch` delegates to mocked `fetch` only inside these tests)
- `tests/pages/<page>/` — component and page-level tests
- `tests/shared/` — shared nav
- `tests/fixtures.js` — synthetic upload responses and helpers; `tests/setup.js` — global setup

Before committing:

1. `npm run test:run` — all tests pass.
2. `npm run build` — catches syntax and import errors that `npm run dev` can hide
   (a broken file only blanks the page at runtime).
3. For UI changes, also click through the flow in the browser.

## Project Structure

```
frontend/
  src/
    main.jsx                  entry point
    App.jsx                   routes + AuthProvider + WorkflowProvider
    api/                      all backend calls — components never call fetch() directly
      auth.js                 MSAL session, per-API tokens, API authorization checks, logout
      processing.js           Case Search: search, lookup, documents, validate, eligibility, export
      laws.js                 Law Rules: rulesets and draft edits
      upload.js               uploadSpreadsheet() — POST /api/upload, maps the response for the UI
      forms.js                POST /api/forms — fetches a filled court PDF for one case
      mocks/uploadMock.js     synthetic upload response used in `--mode mock`
    pages/
      auth/                   login screen + AuthContext
      processing/             Case Search wizard steps + eligibility panel
      stored/                 stored cases
      laws/                   ruleset editor
      dashboard/              saved application workflow dashboard
      upload/                 dropzone, extracted info, application summary
      client-info/            client form + spreadsheet → client mapping
      applications/           Review & Edit: Common Pleas / Municipal forms
      download/               Sign & Download, disclaimer popup
    shared/AppNav.jsx         shared top navigation
    shared/ApplicationLayout.jsx  Submission wizard step bar + leave/save prompt
    state/WorkflowContext.jsx Submission wizard state (multiple workflows, kept in memory only)
    state/sessionData.js      session-scoped download URLs; clearSessionData()
    styles/                   global styles (index.css, colors.css, utils.css)
  tests/                      Vitest tests, mirroring src/
```

## Design Decisions

- **API calls are isolated in `src/api/`** — when a backend changes, only those files change.
- **State lives in React Context**, not prop-drilled through components.
- **Colors follow OJPC's brand style**, defined once as CSS variables in `colors.css`
  (`var(--color-navy)`, etc.) — no hardcoded hex values in component CSS.
- **`VITE_API_URL`** switches backend environments via config. It stays empty in local
  development, where the Vite proxy handles `/api`.

## Data Handling

Per MR-14: **no real client data in this repo or in any AI tool.** Use synthetic or
de-identified data only for development and testing.

Submission writes no workflow data to `sessionStorage`, `localStorage`, or IndexedDB.
On startup it removes the old `ojpc.submission.sessions` entry left by earlier
versions. Download any completed PDFs you need before ending the session.
