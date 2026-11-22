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

Requirements: **Python 3.11+**, **Node.js**, and **Java 25** (Submission API only).
On Windows, `winget install EclipseAdoptium.Temurin.25.JDK` installs a suitable JDK;
make sure `JAVA_HOME` points at it (`.\mvnw.cmd -v` must report Java 25).

```powershell
# From repo root
py -3 -m pip install -r requirements.txt
cd frontend
npm install

# First time only — Submission backend env
copy ..\backend\.env.example ..\backend\.env

# All three: Processing API + Submission API + Vite UI
npm run dev:all
```

Open http://localhost:5173 → **Sign In** → **Case Search**. Login is bypassed for
the MVP: there are no accounts, and any email/password is accepted (see
`TODO(auth)` in `frontend/src/pages/auth/LoginScreen.jsx`).

Script variants (from `frontend/`):

| Script | What it starts |
|---|---|
| `npm run dev:all` | Processing `:8000` + Submission `:8080` + UI |
| `npm run dev:processing` | Processing API + UI (no upload / PDF features) |
| `npm run dev:submission` | Submission API + UI (no case search) |
| `npm run dev` | Vite UI only |

Without the Submission API running, **Upload Spreadsheet fails** (the proxy returns
502), because `/api/upload` is served by Spring Boot, not the Python API.

### Pieces separately

```powershell
# Processing API (from repo root)
$env:PYTHONPATH = "processing/src"
py -3 -m uvicorn api.server:app --app-dir processing/src --reload --port 8000

# Submission API (Java 25)
cd backend
.\mvnw.cmd spring-boot:run "-Dspring-boot.run.profiles=dev"

# UI
cd frontend
npm run dev
```

Optional headless Processing smoke test (same search/store path as the API):

```powershell
$env:PYTHONPATH = "processing/src"
py -3 -m cli
```

---

## App routes

| Path | Screen | Status |
|---|---|---|
| `/login` | Sign in | Stub — credentials not checked |
| `/processing` | Case Search → validate → eligibility → CHS export | Working |
| `/stored` | Browse stored cases; lawyer eligibility overrides via decision logic | Working |
| `/laws` | Eligibility ruleset editor | Working |
| `/dashboard` | Start, switch, resume, or remove applications in this tab | Working (needs Submission API) |
| `/upload` | Upload a CHS `.xlsx`, pick cases to file | Working (needs Submission API) |
| `/client-info` | Client details for the court forms | Working (UI only, nothing saved server-side) |
| `/applications` | Review / edit each court application | Working (UI only) |
| `/download` | Staff sign-off, then PDF download | Working (needs Submission API) |

Submission wizard state (upload → client info → applications → download) and
multiple client cases live in this tab's `sessionStorage`; refreshes resume the
active case. Closing the tab clears them; sign-out does not clear them yet (see
the TODO in [`frontend/README.md`](frontend/README.md)). Each download posts the reviewed data to `POST /api/forms`, which returns
the filled Common Pleas or Municipal PDF; nothing is stored server-side.
`GET /api/pdf-demo/common-pleas` and
`GET /api/pdf-demo/municipal` still fill both forms with synthetic data under the
`dev` profile (see [`backend/README.md`](backend/README.md)).

---

## Tests

```powershell
# Processing (Python)
$env:PYTHONPATH = "processing/src"
py -3 -m pytest processing/tests -q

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
processing/          Processing Python service, self-contained
  src/api/           FastAPI app exposing /api/processing/*
  src/db/            schema, migrations, ingest
  src/eligibility/   the rules engine and its versioned ruleset
  src/scraper/       Hamilton County Clerk of Courts
  src/export/        CHS workbook output
  src/decision_logic/  normative Catala spec
  src/workflow.py    shared search/store/view helpers
  tests/             pytest suite, grouped to mirror src/
  tests/golden/      golden-suite eligibility cases (synthetic only)
  requirements.txt   Processing Python dependencies
scripts/             helpers (Processing API launcher, demo data seeding)
docs/                Processing docs (eligibility, changing the law)
docs/submission/     Submission docs, CHS + court PDF templates, samples, mockups
data/                local working files and SQLite DB (never committed)
.github/workflows/   CI: pytest + JUnit + Vitest + frontend build on pull requests
```

### TODO: reorganise the layout

The layout grew out of two repos being combined. The **Processing half is done**
(moves and path fixes only, no behaviour changes); the remaining items touch paths
the Submission team owns and need their agreement before anyone moves them.

- [x] Give the Processing service its own top-level folder: `processing/`
      (`src/`, `tests/`, `requirements.txt`). Root-level `src/` and `tests/` read
      as "the whole app", which they never were.
- [x] Use one naming style in the Python package — `Decision_Logic/` is now
      `decision_logic/`, `Excel/ExcelWriter.py` is `export/excel_writer.py`, and
      the loose modules are grouped into `api/`, `export/` and `workflow.py`.
- [x] Update everything that hard-coded the old Processing paths: `PYTHONPATH`,
      `scripts/run-processing-api.js`, `scripts/seed_demo_data.py`, the golden-suite
      and fixture paths, CI, and these READMEs.
- [x] Add the Python test suite to CI (`unit-tests` and `golden-suite`).
- [ ] Rename `backend/` to `submission-api/` for symmetry. **Submission team's call.**
- [ ] Move the court PDF templates out of `docs/submission/templates/` into
      `submission-api/src/main/resources/pdf-templates/`, so the build no longer
      reaches into `docs/` (see `backend/pom.xml`). **Submission team's call.**
- [ ] Split docs evenly: `docs/processing/` and `docs/submission/`.
- [ ] Decide where `scripts/` belongs. It stayed at the root because
      `frontend/package.json` invokes `../scripts/run-processing-api.js`, so moving
      it under `processing/` means editing a file both teams share.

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
