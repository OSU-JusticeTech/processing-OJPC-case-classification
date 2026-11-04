# OJPC Application Prep Tool — Frontend

Unified React (Vite) frontend. See the [root README](../README.md) for the full
install and run story; this file covers the frontend specifically.

## Overview

After login (bypassed for the MVP), users land on **Case Search** (`/processing`).
The shared nav reaches every screen:

- **Processing** (Processing Team): Case Search, Stored, Law Rules
- **Submission** (Submission Team): Upload Spreadsheet → Client Info → Applications → Download

API calls go through the Vite proxy:

- `/api/processing/*` → Processing FastAPI on `:8000` (case search, documents,
  validation, eligibility, CHS export, rulesets)
- every other `/api/*` → Submission Spring Boot on `:8080` (`POST /api/upload`)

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
npm run dev:processing-api  # Processing FastAPI on :8000 (scripts/run-processing-api.js)
npm run dev:backend         # Submission Spring Boot on :8080 (needs Java 25)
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
| `/stored` | `pages/stored/` | Stored cases from the Processing DB |
| `/laws` | `pages/laws/` | Ruleset viewer/editor (degrees, flags, waiting periods) |
| `/upload` | `pages/upload/` | Upload a CHS `.xlsx`; eligible cases start selected |
| `/client-info` | `pages/client-info/` | Client details for the court forms, prefilled from the spreadsheet |
| `/applications` | `pages/applications/` | Per-court form review (Common Pleas, Municipal) |
| `/download` | `pages/download/` | Attorney sign-off; PDF download buttons are placeholders (MR-17) |

`/client-info`, `/applications`, and `/download` redirect to `/upload` when no
spreadsheet has been uploaded. Wizard state is in memory only, so a refresh resets it.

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
      mocks/uploadMock.js     synthetic upload response used in `--mode mock`
    pages/
      auth/                   login screen + AuthContext
      processing/             Case Search wizard steps + eligibility panel
      stored/                 stored cases
      laws/                   ruleset editor
      upload/                 dropzone, extracted info, application summary
      client-info/            client form + spreadsheet → client mapping
      applications/           Common Pleas / Municipal form review
      download/               sign-off and download
    shared/AppNav.jsx         shared top navigation
    state/WorkflowContext.jsx Submission wizard state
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

## Not Yet Built

- Real authentication — Sign In skips the credential check (`TODO(auth)`); `src/api/auth.js`
  has the `fetch()` ready for a backend `POST /api/auth/login`
- PDF generation from the Download page (MR-17) — the Submission API's
  `PdfFormService` can fill both court PDFs, but the buttons are not wired to it
- Applications "Next" gating on every form being complete (TODO in `ApplicationsScreen.jsx`)
- Persisting wizard state across refreshes
- Dashboard and Clients list screens from the mockups (`docs/submission/mockups/`)
