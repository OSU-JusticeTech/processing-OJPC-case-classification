# OJPC Application Prep Tool — Frontend

Unified React (Vite) frontend. See the [root README](../README.md) for the full
install and run story.

## Overview

After login (stubbed for MVP), users land on **Case Search** (`/processing`).
Shared nav reaches Processing (Stored, Law Rules) and Submission (Upload →
Client Info → Applications → Download).

- Processing APIs: `/api/processing/*` → FastAPI `:8000`
- Submission APIs: `/api/*` → Spring Boot `:8080`

Leave `VITE_API_URL` unset so calls go through the Vite proxy.

## Scripts

```bash
npm install
npm run dev                 # UI only
npm run dev:processing-api  # Python API
npm run dev:backend         # Spring Boot
npm run dev:all             # both APIs + UI
npm run dev:processing      # Processing API + UI
npm run dev:submission      # Spring Boot + UI
npm run test:run
npm run build
```

## Structure

```
src/
  App.jsx                 routes + AuthProvider + WorkflowProvider
  api/                    processing.js, laws.js, auth.js, upload.js
  pages/
    processing/           Case Search wizard
    stored/ laws/         Processing tabs
    auth/ upload/         Submission login + CHS upload
    client-info/ applications/ download/
  shared/AppNav.jsx       shared navigation
  state/WorkflowContext.jsx   Submission wizard state
tests/                    Vitest, mirrors src/
```
React (Vite) frontend for the OJPC capstone project. See the [root README](../README.md) for the full project and team picture; this file covers the frontend specifically.

## Overview

This frontend is vendored from the Submission Team and extended here with a
**Case Search** page owned by the Processing Team. After login, users land on
`/processing`. The upload workflow at `/upload` is unchanged.

OJPC staff can also **manually upload** a CHS eligibility workbook (`.xlsx`).
The upload page sends the workbook to `POST /api/upload` (Submission Spring Boot
backend on `:8080`). Case search uses `POST /api/processing/search` (Processing
FastAPI on `:8000`). This frontend is responsible for:

- Displaying case and client data alongside application status
- Surfacing missing required info before anything moves forward
- Letting attorneys review and correct data before it's finalized
- Driving the flow that produces a signable, downloadable, printable PDF (the backend does the actual PDF filling)

This frontend is primarily responsible for MR-07, MR-09, MR-10, MR-11, and MR-17, and shares MR-08, MR-12 through MR-15 with the backend — see [`docs/REQUIREMENTS.md`](../docs/REQUIREMENTS.md) for the full list.

## Tech Stack

- **Vite + React 18** — no meta-framework
- **Plain CSS** with custom properties — no Tailwind, no CSS-in-JS, no component library yet
- **React Context** for state (`AuthContext`) — no Redux/Zustand
- **React Router v6** (`react-router-dom`) for page routes

## Project Setup

```bash
npm install
npm run dev                  # Vite UI on http://localhost:5173
npm run dev:processing-api   # Processing FastAPI on :8000
npm run dev:all              # both together (Ctrl+C stops both)
npm run build
npm run preview
npm test
npm run test:run
npm run coverage
```

In development, Vite proxies `/api/processing/*` to `http://localhost:8000` and
other `/api/*` calls to `http://localhost:8080` (Submission Spring Boot, optional).
Leave `VITE_API_URL` empty so the proxy is used.

## Development Workflow

Tests use **Vitest** (runner, shares `vite.config.js`), **React Testing Library** + **user-event** (render components and interact like a user), and **jsdom** (a fake browser DOM so components can render in Node). Test files live in `tests/`, mirroring `src/`:

- `tests/api/` — unit tests for the response mapping in `src/api/` (`fetch` is mocked, no backend needed)
- `tests/pages/<page>/` — component tests, plus a page-level test of the full upload flow in `UploadScreen.test.jsx`
- `tests/fixtures.js` — synthetic upload responses and helpers shared by tests; `tests/setup.js` — global test setup

Before committing:

1. `npm run test:run` — all tests pass.
2. `npm run build` — catches import-path and syntax errors that `npm run dev` can silently tolerate.
3. For UI changes, also check the flow in the browser (see Project Setup).

## Project Structure

```
frontend/
  src/
    main.jsx                  entry point
    App.jsx                   root component and routes (/login, /processing, /upload)
    api/                      all backend calls
      auth.js                 login() — stubbed (Submission Team; do not rewrite)
      processing.js           search/lookup/list for Case Search
      upload.js               uploadSpreadsheet() — POST /api/upload
      mocks/
        uploadMock.js         legacy synthetic response (not used by the upload flow)
    pages/
      auth/                   Submission Team login + AuthContext
      processing/             Processing Team case search UI
      upload/                 Submission Team spreadsheet upload
    shared/
      AppNav.jsx              shared top nav between Case Search and Upload
    styles/                   global styles only
      index.css               global reset, imports colors.css
      colors.css              OJPC brand colors and UI colors as CSS custom properties
  tests/                      Vitest tests, mirroring src/ (e.g. tests/pages/upload/FileDropzone.test.jsx)
    setup.js                  global test setup (jest-dom matchers, cleanup)
    fixtures.js               synthetic test data and helpers
```

**Where things will go as more of the app gets built:**
- New pages get their own folder under `pages/` (e.g. `pages/review/`) — Dashboard, Clients, Client Detail, Application Prep, Review & Edit, Final Review. See [`docs/mockups/`](../docs/mockups/) for the reference designs.
- A `shared/` folder for anything used by more than one page (sidebar, buttons), once the first one exists.

## Design Decisions

- **API calls are isolated in `src/api/`** — components never call `fetch()` directly. When the Spring Boot backend is ready, only files in `src/api/` change.
- **Auth state lives in a React Context**, not prop-drilled through components.
- **Colors follow OJPC's brand style**, defined once as CSS variables in `colors.css` and referenced everywhere else (`var(--color-navy)`, etc.) — no hardcoded hex values in component CSS.
- **`.env` holds `VITE_API_URL`**, so switching backend environments is a config change, not a code change. It stays empty in local development, where the Vite proxy handles `/api`.

## Data Handling

Per MR-14: **no real client data in this repo or in any AI tool.** Use synthetic/de-identified data only for development and testing.

## Not Yet Built

- CHS parser coordination — confirm with Team 2 that their output follows the CHS template (MR-16)
- Real authentication — "Sign In" currently skips the credential check and goes straight to `/upload` (see the `TODO(auth)` in `LoginScreen.jsx`)
- Continue button and `/review` route from the upload page
- Dashboard, Application Prep, Review & Edit, Final Review, Clients list, Client Detail screens
- Form field matching, PDF generation logic

## Next Steps

Not decided, just where things were left off:

- Confirm with Team 2 that their CHS output matches the parser's expected template
- Add a real auth endpoint to `backend/` matching what `src/api/auth.js` already expects, then uncomment the real `fetch()` call and restore the login check
- Add the Continue button and a `/review` page that receives the selected data
