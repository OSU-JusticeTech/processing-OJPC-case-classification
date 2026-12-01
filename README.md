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

macOS / Linux equivalent:

```bash
python3 -m pip install -r requirements.txt
cd frontend
npm install
cp ../backend/.env.example ../backend/.env   # first time only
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
$env:PYTHONPATH = "src"
py -3 -m uvicorn api_server:app --app-dir src --reload --port 8000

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
| `/login` | Sign in | Stub — credentials not checked |
| `/processing` | Case Search → validate → eligibility → CHS export | Working |
| `/stored` | Browse stored cases | Working |
| `/dashboard` | Application Dashboard | Working — start, resume, and remove saved applications |
| `/laws` | Eligibility ruleset editor | Working |
| `/upload` | Upload a CHS `.xlsx`, pick cases to file | Working (needs Submission API) |
| `/client-info` | Client details for the court forms | Working (UI only, nothing saved server-side) |
| `/applications` | Review & Edit: separate by court, one tab per application (labelled by case number) | Working (UI only) |
| `/download` | Sign & Download: staff sign-off (with disclaimer popup), then a PDF per case or all as one ZIP | Working (needs Submission API) |

Submission wizard state (upload → client info → applications → download) and
multiple client workflows live in this tab's `sessionStorage`. The dashboard
lists saved workflows so staff can start, resume, or remove an application;
refreshes resume the active workflow. Closing the tab clears them; sign-out does
not clear them yet (see the TODO in [`frontend/README.md`](frontend/README.md)).
Each download posts the reviewed data to `POST /api/forms`, which returns the
filled Common Pleas or Municipal PDF; nothing is stored server-side.
`GET /api/pdf-demo/common-pleas` and
`GET /api/pdf-demo/municipal` still fill both forms with synthetic data under the
`dev` profile (see [`backend/README.md`](backend/README.md)).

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
.github/workflows/   CI: JUnit + Vitest on pull requests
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
- [ ] Add the Python test suite to CI.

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
