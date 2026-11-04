# OJPC Application Prep Tool

Unified Processing + Submission application for the Ohio Justice & Policy Center
capstone (CSE 5911-0040, Autumn 2026, The Ohio State University).

This repository is the **single source of truth** for the combined app. Staff search
and classify cases (Processing), export a CHS workbook, then upload that workbook
and fill court PDFs (Submission) — all from one UI.

Submission Team `main` was integrated from
[`khraweshtk/OJPC-Sub-Team`](https://github.com/khraweshtk/OJPC-Sub-Team)
@ `852b9a6` (see [`docs/submission/SOURCE.md`](docs/submission/SOURCE.md)).

**The tool does not make the legal decision.** Eligibility answers always carry
checkable reasoning. The attorney decides.

---

## Stack

| Layer | Tech | Port |
|---|---|---|
| Frontend | React 18 + Vite + React Router | `5173` |
| Processing API | Python 3.11, FastAPI, uvicorn, SQLite | `8000` |
| Submission API | Spring Boot (Java **25**), PDFBox | `8080` |

Handoff between halves is the CHS `.xlsx` (Processing export → Submission upload).
The two backends stay separate for the MVP; they are not one shared database.

---

## Run locally
- **Processing backend:** Python (FastAPI) + SQLite + Hamilton County Clerk scraper
- **UI:** React (Vite) — Submission Team login/upload, Processing Team case search
- **Testing:** pytest (Python), Vitest (frontend)
- **Database:** SQLite (`data/ojpc.sqlite`, gitignored)
- **Documentation:** UML

---

## Integrated app (login → case search)

This repository vendors the Submission Team’s React UI (login, auth context, upload
workflow, OJPC brand styles) and adds a Processing/Classification page that talks to
our existing scraper and SQLite ingest path.

| Owner | Responsibility |
|---|---|
| Submission Team | Login screen, auth stubs, spreadsheet upload UI |
| Processing Team | Case search, Clerk scrape, DB storage/retrieval, classification workflow |

After sign-in, users land on **Case Search**. The upload page remains reachable from
the shared nav. Upload still expects the Submission Team’s Spring Boot API on
`:8080` when that backend is running; Processing API runs on `:8000`.

### Run locally

```bash
# Python deps (from repo root)
py -3.11 -m pip install -r requirements.txt

# Frontend deps
cd frontend
npm install

# Both Processing API + Vite UI
npm run dev:all
```

Open http://localhost:5173 — Sign In (MVP bypasses credentials) → Case Search.

Or run the pieces separately:

```bash
# Terminal 1 — Processing API
cd src
set PYTHONPATH=.
py -3.11 -m uvicorn api_server:app --reload --port 8000

# Terminal 2 — UI
cd frontend
npm run dev
```

The temporary CLI remains available for headless testing:

```bash
set PYTHONPATH=src
py -3.11 -m testing_cli
```

### Tests

```bash
# Python
set PYTHONPATH=src
py -3.11 -m pytest tests -q

# Frontend
cd frontend
npm run test:run
```

---

Requirements: **Python 3.11**, **Node.js**, and **Java 25** (for Submission).

```powershell
# From repo root
py -3.11 -m pip install -r requirements.txt
cd frontend
npm install

# First time only — Submission backend env
copy ..\backend\.env.example ..\backend\.env

# All three: Processing API + Submission API + Vite UI
npm run dev:all
```

Open http://localhost:5173 → Sign In (MVP bypasses credentials) → **Case Search**.

Useful script variants (from `frontend/`):

| Script | What it starts |
|---|---|
| `npm run dev:all` | Processing `:8000` + Submission `:8080` + UI |
| `npm run dev:processing` | Processing API + UI only |
| `npm run dev:submission` | Spring Boot + UI only |
| `npm run dev` | Vite only |

Vite proxies:

- `/api/processing/*` → `http://localhost:8000`
- other `/api/*` → `http://localhost:8080`

Leave `VITE_API_URL` unset so the browser uses relative `/api/...` paths.

### Pieces separately

```powershell
# Processing API
cd src
$env:PYTHONPATH = "."
py -3.11 -m uvicorn api_server:app --reload --port 8000

# Submission API (needs Java 25)
cd backend
.\mvnw.cmd spring-boot:run "-Dspring-boot.run.profiles=dev"

# UI
cd frontend
npm run dev
```

---

## App routes

| Path | Screen |
|---|---|
| `/login` | Auth stub (bypassed for MVP) |
| `/processing` | Case Search → validate → eligibility → CHS export |
| `/stored` | Browse stored cases |
| `/laws` | Eligibility ruleset editor |
| `/upload` | Upload CHS spreadsheet |
| `/client-info` | Client details for forms |
| `/applications` | Review / edit court applications |
| `/download` | Sign-off and PDF download |

Shared nav links all of the above after login.

```bash
git clone https://github.com/scala-anon/processing-OJPC-case-classification.git
cd processing-OJPC-case-classification
py -3.11 -m pip install -r requirements.txt
cd frontend && npm install
```

---

## Tests

```powershell
# Processing (Python)
$env:PYTHONPATH = "src"
py -3.11 -m pytest tests -q

# Frontend
cd frontend
npm run test:run

# Submission (Java 25 required)
cd backend
.\mvnw.cmd test
```

Optional headless Processing smoke (same search/store path as the API; UI is primary):

```powershell
$env:PYTHONPATH = "src"
py -3.11 -m testing_cli
frontend/       React UI (Submission login/upload + Processing case search)
src/            Python application code (db, scraper, API, CLI)
scripts/        helpers (e.g. Processing API launcher for npm)
tests/          unit tests
tests/golden/   golden suite fixtures (synthetic or de-identified only)
docs/           technical documentation
data/           local working files, never committed
```

---

## Confidentiality

This repository is private and covered by attorney-client confidentiality.

**No client data goes in it.** Keep real files in `data/` (gitignored). Use synthetic
fixtures and public Clerk demo case numbers only.

**No client data into third-party AI tools.** Agent config (`.cursor/`, `AGENTS.md`,
etc.) is gitignored — run `git status` before committing; prefer not `git add -A`.

---

## Layout

```
frontend/            Unified React UI
backend/             Submission Spring Boot API
src/                 Processing Python (API, DB, scraper, eligibility)
scripts/             helpers (Processing API launcher)
tests/               Processing pytest suite
docs/                Processing docs
docs/submission/     Submission docs, templates, samples
data/                local working files (never committed)
```

---

## Team process

- Prefer feature branches + PRs; `main` is demo/handoff.
- Every PR links a Trello card when your team uses that convention.

Sponsor: Lindsay Baruffa, Senior Attorney, Ohio Justice & Policy Center.
