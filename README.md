# OJPC Application Prep Tool

Unified Processing + Submission application for the Ohio Justice & Policy Center
capstone (CSE 5911-0040, Autumn 2026, The Ohio State University).

This repository is the **single source of truth** for the combined app. Staff search
and classify cases (Processing), export a CHS workbook, then upload that workbook
and prepare court applications (Submission) — all from one UI.

Submission Team `main` was integrated from
[`cgutierrez2/OJPC-Submission-Team`](https://github.com/cgutierrez2/OJPC-Submission-Team)
@ `4643a96` (see [`docs/submission/SOURCE.md`](docs/submission/SOURCE.md)).

**The tool does not make the legal decision.** Eligibility answers always carry
checkable reasoning. The attorney decides.

---

## Stack

| Layer | Tech | Port |
|---|---|---|
| Frontend | React 18 + Vite + React Router 7 | `5173` |
| Processing API | Python 3.11+, FastAPI, uvicorn, SQLite | `8000` |
| Submission API | Spring Boot 4.1 (Java **25**), Apache POI, PDFBox | `8080` |

Handoff between halves is the CHS `.xlsx` (Processing export → Submission upload).
The two backends stay separate for the MVP; they do not share a database.

Vite proxies API calls so the browser only talks to `:5173`:

- `/api/processing/*` → Processing API `http://localhost:8000`
- every other `/api/*` → Submission API `http://localhost:8080`

Leave `VITE_API_URL` unset so the browser uses relative `/api/...` paths.

---

## Run locally

For the temporary **synthetic local sandbox without Microsoft credentials**, see
[local development authentication](docs/authentication.md#temporary-local-development-mode).
After installing the requirements below, run `npm run setup:dev` and
`npm run dev:local` from `frontend/`. Both APIs must explicitly opt in; there is
no production bypass. The launcher binds only loopback addresses, uses a fresh
in-memory database and developer sessions, and disables live court lookups.
Use `npm run setup:entra` and restart with `npm run dev:all` to return to Microsoft.

Requirements: **Python 3.11+**, **Node.js**, and **Java 25** (Submission API only).
On Windows, `winget install EclipseAdoptium.Temurin.25.JDK` installs a suitable JDK;
make sure `JAVA_HOME` points at it (`.\mvnw.cmd -v` must report Java 25).

```powershell
# From repo root
py -3 -m pip install -r requirements.txt
cd frontend
npm install

# First time only — Microsoft sign-in / API configuration
copy ..\.env.example ..\.env
copy .env.example .env
copy ..\backend\.env.example ..\backend\.env

# Fill the three local .env files using docs/authentication.md before signing in.

# All three: Processing API + Submission API + Vite UI
npm run dev:all
```

Open http://localhost:5173 → **Sign in with Microsoft** → **Case Search**.
Microsoft Entra configuration and an OSU/OJPC organizational account are required; missing
configuration denies access. Follow [Microsoft authentication setup](docs/authentication.md)
for both organizations' tenant IDs, the SPA and two API registrations, administrator
consent, and server-side tenant validation. No per-user list is maintained. No passwords or client secrets are
collected by the frontend.

Script variants (from `frontend/`):

| Script | What it starts |
|---|---|
| `npm run dev:local` | Temporary synthetic sandbox: both loopback APIs + Developer Login UI |
| `npm run dev:all` | Processing `:8000` + Submission `:8080` + UI |
| `npm run dev:processing` | Processing API + UI (no upload / PDF features) |
| `npm run dev:submission` | Submission API + UI (no case search) |
| `npm run dev` | Vite UI only |

Without the Submission API running, **Upload Spreadsheet fails** (the proxy returns
502), because `/api/upload` is served by Spring Boot, not the Python API.

### Pieces separately

```powershell
# Processing API (from repo root)
$env:PYTHONPATH = "src"
py -3 -m uvicorn api_server:app --app-dir src --env-file .env --reload --port 8000

# Submission API (Java 25)
cd backend
.\mvnw.cmd spring-boot:run "-Dspring-boot.run.profiles=dev"

# UI
cd frontend
npm run dev
```

Optional headless Processing smoke test (same search/store path as the API):

```powershell
$env:PYTHONPATH = "src"
py -3 -m testing_cli
```

---

## App routes

| Path | Screen | Status |
|---|---|---|
| `/login` | Microsoft sign-in | Public; OJPC/OSU organizational users only |
| `/auth/callback` | Microsoft authentication response | Public callback; no client data |
| `/access-restricted` | Access denied | Public explanation and account switching |
| `/processing` | Case Search → validate → eligibility → CHS export | Working |
| `/stored` | Browse stored cases | Working |
| `/laws` | Eligibility ruleset editor | Working |
| `/upload` | Upload a CHS `.xlsx`, pick cases to file | Working (needs Submission API) |
| `/client-info` | Client details for the court forms | Working (UI only, nothing saved server-side) |
| `/applications` | Review / edit each court application | Working (UI only) |
| `/download` | Attorney sign-off, then PDF download | Working (needs Submission API) |

Submission wizard state (upload → client info → applications → download) lives in
memory in `WorkflowContext`; a page refresh starts the wizard over. Each download
posts the reviewed data to `POST /api/forms`, which returns the filled Common Pleas
or Municipal PDF; nothing is stored server-side. `GET /api/pdf-demo/common-pleas` and
`GET /api/pdf-demo/municipal` still fill both forms with synthetic data under the
`dev` profile (see [`backend/README.md`](backend/README.md)).

All functional routes and both APIs require authorization. Processing and Submission
use separate API access tokens; signing into Microsoft alone does not grant access.
Sign out clears this browser's application data and Microsoft token cache and starts
Microsoft logout. SQLite case records are shared application records and are retained.
Previously issued access tokens are not instantly revoked by logout. See the
[authentication guide](docs/authentication.md) for policy, deployment, and verification.

---

## Tests

```powershell
# Processing (Python)
$env:PYTHONPATH = "src"
py -3 -m pytest tests -q

# Frontend
cd frontend
npm run test:run
npm run build        # catches syntax errors the dev server can hide

# Submission (Java 25)
cd backend
.\mvnw.cmd test
```

---

## Layout

```
frontend/            Unified React UI
backend/             Submission Spring Boot API (upload parsing, PDF filling)
src/                 Processing Python (API, DB, scraper, eligibility engine)
scripts/             helpers (Processing API launcher, demo data seeding)
tests/               Processing pytest suite
tests/golden/        golden-suite eligibility cases (synthetic only)
docs/                Processing docs (eligibility, changing the law)
docs/submission/     Submission docs, CHS + court PDF templates, samples, mockups
data/                local working files and SQLite DB (never committed)
.github/workflows/   CI: pytest + JUnit + Vitest + frontend build on pull requests
```

### TODO: reorganise the layout

The layout grew out of two repos being combined and should be cleaned up in its own
PR, agreed by both teams (moves and path fixes only, no behaviour changes):

- [ ] Give each backend its own top-level folder, e.g. `processing-api/` (Python
      `src/`, `tests/`, `requirements.txt`, `scripts/`) and `submission-api/`
      (rename of `backend/`). Root-level `src/` and `tests/` read as "the whole app".
- [ ] Move the court PDF templates out of `docs/submission/templates/` into
      `submission-api/src/main/resources/pdf-templates/`, so the build no longer
      reaches into `docs/` (see `backend/pom.xml`).
- [ ] Split docs evenly: `docs/processing/` and `docs/submission/`.
- [ ] Use one naming style in the Python package (`Decision_Logic/`, `Excel/` vs
      `eligibility/`, `db/`).
- [ ] Update everything that hard-codes the old paths: `PYTHONPATH=src`,
      `scripts/run-processing-api.js`, the `dev:*` scripts in `frontend/package.json`,
      the Vite proxy, test fixture paths, CI, and these READMEs.
- [x] Add the Python test suite to CI.

---

## Confidentiality

This repository is private and covered by attorney-client confidentiality.

**No client data goes in it.** Keep real files in `data/` (gitignored). Use synthetic
fixtures and public Clerk demo case numbers only.

**No client data into third-party AI tools.** Agent config (`.cursor/`, `.claude/`,
`AGENTS.md`, etc.) is gitignored — run `git status` before committing; prefer not
`git add -A`.

---

## Team process

- Prefer feature branches + PRs; `main` is demo/handoff.
- Before merging, run all three test suites and `npm run build`.
- Every PR links a Trello card when your team uses that convention.

Sponsor: Lindsay Baruffa, Senior Attorney, Ohio Justice & Policy Center.
