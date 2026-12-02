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
refreshes resume the active workflow. A new application stays a draft until the
user clicks Next or saves it from the leave prompt. Closing the tab clears all
workflows; sign-out does not clear them yet (see the TODO in
[`frontend/README.md`](frontend/README.md)).
Each download posts the reviewed data to `POST /api/forms`, which returns the
filled Common Pleas or Municipal PDF; nothing is stored server-side.
`GET /api/pdf-demo/common-pleas` and
`GET /api/pdf-demo/municipal` still fill both forms with synthetic data under the
`dev` profile (see [`backend/README.md`](backend/README.md)).

## User guide

1. Sign in. Authentication is currently bypassed; do not treat the sign-in screen as access control.
2. In **Case Search**, search for a Hamilton County case, review the retrieved record, complete validation, and inspect the eligibility result and its reasoning.
3. Export the reviewed case as a CHS workbook.
4. Open **Application** in the navigation, choose **New application**, and upload the CHS workbook.
5. Review the imported client information, then review each Common Pleas or Municipal application. Correct or complete any fields as needed.
6. On **Sign & Download**, review the disclaimer and sign-off, then download an individual PDF or all supported PDFs as a ZIP.
7. Use the Application Dashboard to resume or remove workflows. Workflows are scoped to this browser tab; use synthetic records unless OJPC has approved your access to real records.

## Client-data handling

OJPC's decision is to keep client records and case notes in its own client-management systems rather than create a second hosted client database in this tool. OJPC's files are managed in its approved storage (currently SharePoint); access is controlled by OJPC. The app is not deployed and does not provide production access control.

The Submission API processes uploaded workbooks and PDF requests in memory and does not persist them server-side. The Processing API uses a local SQLite database for case-search data; the database and real working files belong in the gitignored `data/` directory and must never be committed. The UI stores in-progress Submission workflows in tab-scoped `sessionStorage`, which is cleared when the tab closes. Do not copy client data into tests, documentation, issue trackers, or third-party AI tools.

## Updating court PDF templates and mappings

Only use a current, OJPC-approved court form. When a court supplies a revised template:

1. Replace or add the approved PDF in `docs/submission/templates/`, preserving the source form and recording its revision date.
2. Re-inspect the AcroForm field names and rendered layout; update the [PDF field inventory](docs/submission/PDF_FIELDS.md). Field names are case-sensitive and can differ from their visible labels.
3. Update the matching mapping in `backend/src/main/java/com/ojpc/backend/service/CommonPleasPdfService.java` or `MunicipalPdfService.java`. Check `PdfGenerationService.java` if the request/response behavior also changes.
4. Confirm the resource include/path in `backend/pom.xml`, then update the corresponding service tests under `backend/src/test/java/com/ojpc/backend/service/` using synthetic values only.
5. Run `.\mvnw.cmd test` from `backend/`, generate synthetic PDFs, and visually verify each field, checkbox, date, and signature area against the approved form before shipping.

The backend's template-to-resource packaging and endpoint contract are documented in the [backend README](backend/README.md). Never use real client values to test template mappings.

## Deployment and future work

There is no production deployment or hosting provider selected. A separate deployment plan is being prepared; TODO: link it here when available. The [handoff document](HANDOFF.md) tracks known limitations and categorized next steps.

## Troubleshooting

- **Upload returns 502:** start the Submission API with `npm run dev:all`.
- **Java startup/version error:** verify Java 25 with `.\mvnw.cmd -v`.
- **Old or unexpected applications after an update:** close the app tab completely and open a new one. Alternatively, delete `ojpc.submission.sessions` under DevTools → Application → Session Storage for the app's origin. See the [frontend troubleshooting notes](frontend/README.md#troubleshooting).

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
