# OJPC Application Prep Tool — Frontend

Unified React (Vite) frontend. See the [root README](../README.md) for the full
install and run story; this file covers the frontend specifically.

## Overview

After login (bypassed for the MVP), users land on **Case Search** (`/processing`).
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
are disabled until someone is signed in. The identity comes from the stub login
and is kept in this tab's `sessionStorage` so a refresh does not lose it.

**It is attribution, not permission.** The name is whatever the client asserts,
and overriding is not restricted to lawyers — the permission check this shipped
with depended on the reverted Microsoft sign-in work. Gate it once there is real
sign-in.

API calls go through the Vite proxy:

- `/api/processing/*` → Processing FastAPI on `:8000` (case search, documents,
  validation, eligibility, CHS export, rulesets)
- every other `/api/*` → Submission Spring Boot on `:8080` (`POST /api/upload`, `POST /api/forms`)

Leave `VITE_API_URL` unset so calls use relative paths and go through the proxy.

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
handy for UI work without Java installed.

## Screens

| Route | Folder | Notes |
|---|---|---|
| `/login` | `pages/auth/` | Sign In skips the credential check (`TODO(auth)` in `LoginScreen.jsx`) |
| `/processing` | `pages/processing/` | Case Search wizard: search → validate → eligibility → result/export |
| `/stored` | `pages/stored/` | Stored cases from the Processing DB (lookup restores saved edits, facts, overrides) |
| `/laws` | `pages/laws/` | Ruleset viewer/editor (degrees, flags, waiting periods) |
| `/laws/flowchart` | `pages/laws/` | Decision logic drawn as a UML-style flowchart; the server supplies the steps, `flowchartLayout.js` places them |
| `/dashboard` | `pages/dashboard/` | Application Dashboard: start, resume, or remove saved workflows |
| `/upload` | `pages/upload/` | Upload a CHS `.xlsx`; eligible cases start selected |
| `/client-info` | `pages/client-info/` | Client details for the court forms, prefilled from the spreadsheet; blank fields are flagged and can be confirmed to continue |
| `/applications` | `pages/applications/` | Review & Edit: One tab per court (Common Pleas, Municipal), shows a Formatted Client Information tab and one tab per application, labelled by case number (or "Application N" if the case has none); every field optional, missing ones marked amber with a count |
| `/download` | `pages/download/` | Sign & Download: staff sign-off, confirmed in a disclaimer popup, then a PDF per case or Download all as one ZIP, via `POST /api/forms` (MR-17) |

`/client-info`, `/applications`, and `/download` redirect to `/upload` when no
spreadsheet has been uploaded. Multiple client workflows are kept separately in
`sessionStorage` for this browser tab, so refreshes resume each case. A new
application stays a hidden draft until the user clicks Next or saves it from the
leave prompt. Closing the tab clears all cases; sign-out does not clear them yet
(see TODO below).

## Testing

Tests use **Vitest** (shares `vite.config.js`), **React Testing Library** +
**user-event**, and **jsdom**. Test files live in `tests/`, mirroring `src/`:

- `tests/api/` — unit tests for the response mapping in `src/api/` (`fetch` is mocked)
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
      auth.js                 login() stub (not called while login is bypassed)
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
    state/WorkflowContext.jsx Submission wizard state (multiple workflows, kept in sessionStorage)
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

## Troubleshooting

**The Dashboard shows old or unexpected applications after pulling new changes.**
Applications are saved in the browser tab's `sessionStorage`, which survives page
refreshes, so a tab opened before the change still holds data in the old format (for
example, blank "Untitled" applications). Close the tab completely and open the app in
a new tab to start with an empty session. Alternatively, in DevTools go to
**Application → Session Storage**, select the app's origin, and delete the
`ojpc.submission.sessions` key, then refresh.

## TODO (Before Handoff)

- Clear every saved application on sign-out. Sign-out currently leaves them in the tab's `sessionStorage`, so the next person to sign in on that tab can see them. Must be done once real login authentication is in (`TODO(auth)`); clear both the in-memory sessions in `WorkflowProvider` and `sessionStorage` (`clearSessionData()` in `src/state/sessionData.js` only does the latter)
