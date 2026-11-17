# OJPC Processing/Submission Tool: Project Handoff


## 1. Quick Overview

- **What it does:** A unified web app for the Ohio Justice & Policy Center (OJPC) built to serve Hamilton County. Staff can search and classify cases.(Processing: scrapes the Hamilton County Clerk site and evaluates record sealing/expungement eligibility under R.C. 2953.32 et seq., with cited reasoning), export a CHS `.xlsx` workbook, then Submission: upload it and prepare filled Common Pleas / Municipal court application PDFs. The tool does not make any legal decisions; the attorney does.
- **Repo:** https://github.com/scala-anon/processing-OJPC-case-classification 
- **Previous CS Team:** CSE 5911-0040, Autumn 2026, The Ohio State University. Two OJPC teams were merged into this repo (Processing and Submission).
    | Name | Role | Email |
    |---|---|---|
  | Nicholas Mamais | Processing team lead | mamais.5@osu.edu |
  | Bojan Stepanovski | Processing developer | stepanovski.1@osu.edu |
  | Luke Howard | Processing developer | howard.1862@osu.edu |
  | Jigyasa Gupta | Processing scribe/documentation | gupta.1235@osu.edu |
  | JJ Kiratikosolrak | Submission team lead | kiratikosolrak.2@osu.edu |
  | Camila Gutierrez | Submission developer/scribe | gutierrez.318@osu.edu |
  | Jake Maheras | Submission developer | maheras.3@osu.edu |
  | Tamer Khrawesh | Submission developer | khrawesh.3@osu.edu |
  
- **Sponsor:** Lindsay Baruffa, Senior Attorney, Ohio Justice & Policy Center: lbaruffa@ohiojpc.org. She is also the person who grants access to real client files.
- **Advisor:** Alan Gilbert, gilbert.719@osu.edu

## 2. How to Run It Locally

- **Tech Stack:**

  | Layer | Tech | Port |
  |---|---|---|
  | Frontend | React 18, Vite, React Router 7 (plain CSS, React Context) | 5173 |
  | Processing API | Python 3.11+, FastAPI, uvicorn, SQLite | 8000 |
  | Submission API | Spring Boot 4.1.1, Java 25, Apache POI, PDFBox | 8080 |

- Node.js 24 (the version used by our automated tests on GitHub). The README doesn't specify a minimum version, so use 24 to be safe. The two backends do not share a database. They hand off through the CHS `.xlsx` file.

- **Setup:** Requires Python 3.11+, Node.js, and Java 25 (Submission API only). From the repo root:

  ```bash
  pip install -r requirements.txt        # Windows: py -3 -m pip install -r requirements.txt
  cd frontend
  npm install
  cp ../backend/.env.example ../backend/.env   # first time only (Windows: copy)
  npm run dev:all                              # starts Processing API + Submission API + UI
  ```

  Open http://localhost:5173, click **Sign In** (any email/password works), then **Case Search**.

  Script variants (run from `frontend/`):

  | Script | Starts |
  |---|---|
  | `npm run dev:all` | Processing `:8000` + Submission `:8080` + UI |
  | `npm run dev:processing` | Processing API + UI (no upload/PDF features) |
  | `npm run dev:submission` | Submission API + UI (no case search) |
  | `npm run dev` | UI only |
  | `vite --mode mock` | UI with a synthetic upload response, no Java needed |

  Run the pieces separately (see root `README.md`):
  - Processing API: from repo root, `PYTHONPATH=src python3 -m uvicorn api_server:app --app-dir src --reload --port 8000`
  - Submission API: from `backend/`, `./mvnw spring-boot:run -Dspring-boot.run.profiles=dev`

  Run tests:
  - Python: `PYTHONPATH=src python3 -m pytest tests -q`
  - Frontend: `cd frontend && npm run test:run && npm run build`
  - Java: `cd backend && ./mvnw test`

- **API Keys / Accounts:** No third-party API keys are needed. The only environment variables are:
  - `backend/.env` (copy from `backend/.env.example`): `SERVER_PORT=8080`, `MAX_UPLOAD_SIZE=10MB`
  - Optional, Processing API: `OJPC_DB_PATH` (default `data/ojpc.sqlite`), `OJPC_REQUIRE_PUBLISHED_RULESET=1` (refuses to give eligibility answers until a ruleset is `published`)
  - Leave `VITE_API_URL` unset so the browser uses the Vite proxy.
  - Any real client files (SQLite DB, blue sheets, CHS spreadsheets) live in `data/` (gitignored, never committed). OJPC typically stores client files in their SharePoint behind a login, with a VPN required offsite.
  - There are no logins or accounts in the app itself yet (auth is bypassed).

## 3. Where Everything Lives

Current layout, for reference:

- `frontend/` - React UI for both workflows
- `backend/` - Submission Spring Boot API (CHS upload parsing, PDF filling)
- `src/` - Processing Python code (FastAPI app, SQLite DB, scraper, eligibility engine)
- `tests/` and `tests/golden/` - Python test suite and eligibility regression cases (synthetic only)
- `docs/` - Technical docs; `docs/submission/` holds requirements, court PDF templates, blank CHS templates, mockups and diagrams
- `scripts/` - Processing API launcher, demo data seeding
- `data/` - Local-only confidential files (gitignored)
- `.github/workflows/ci.yml` - CI on pull requests
- Database / Hosting: SQLite file only, local use. No cloud hosting or deployment exists yet.

## 4. Current Status

- **Working:**
  - Case Search → validate → eligibility → CHS export (`/processing`)
  - Stored cases (`/stored`)
  - Law Rules ruleset editor (`/laws`)
  - CHS spreadsheet upload (`/upload`)
  - Client Info and Applications review (`/client-info`, `/applications`)
  - Attorney sign-off and PDF download, per case or all as one ZIP (`/download`; Common Pleas and Municipal forms)
  - Test suites: Python (pytest), Vitest, JUnit. CI runs JUnit and Vitest on pull requests.

- **In Progress:**
  - Repo reorganisation (see README "TODO: reorganise the layout")
  
- **Known Bugs / Limitations:**
  - Login is a stub: any email/password is accepted (`TODO(auth)` in `frontend/src/pages/auth/LoginScreen.jsx`; `frontend/src/api/auth.js` has the real fetch commented out).
  - Submission wizard state is in memory only, so a page refresh resets it. Nothing is saved server-side.
  - Municipal PDF has no probation questionnaire fields yet (pending a questionnaire template).
  - Eligibility ruleset is `in_review` with no recorded attorney approval, so every answer is labelled provisional.
  - Open legal questions (see `docs/eligibility-validation.md`): whether R.C. 2903.16 needs its own ruleset row; the degree for the repealed R.C. 2907.12; the division cites on the 16 fixed-degree offences need attorney validation.

- **Recommended Next Steps:**
  1. Add real authentication (MR-14 is a High-priority requirement and the app currently has none).
  2. Get the attorney validation needed to move the ruleset from `in_review` to `published` (`docs/eligibility-validation.md`).
  3. Do the agreed repo reorganisation PR and add the Python tests to CI (CI currently only runs Java and frontend tests).

## 5. **Desired Features (not built):**
  
  **User roles and views**
  - Separate views for paralegals and attorneys, with different screens and permissions for each role.
  - Test the tool with all user roles, including paralegals and attorneys.

  **Review roles, approvals, and accountability**
  - Separate paralegal verification from attorney approval, with clear statuses showing who approved a record and whether it is ready for eligibility review.
  - Distinguish the system's eligibility assessment from the attorney's final determination.
  - Add an attorney notes section documenting any changes to the system's assessment and the basis for the final decision.
  - Keep a history of who accessed, edited, or approved information. *Open question:* should this history appear in the interface or stay on the back end only?
  - Keep client notes with OJPC rather than the service provider. This affects where data is stored and hosted.

  **Case information and workflow**
  - Distinguish municipal court records from common pleas records, and make sure the displayed case number matches the correct case.
  - Make docket links easy to find, and open them in a separate tab to reduce clicks.
  - Transfer information directly from the spreadsheet into the application portion of the tool. Keep the current download-and-transfer option as a fallback if needed.
 
  **Signatures, terms, and disclosures**
  - Explore an "/s/" signature field, and clarify the correct sign-off process for paralegals.

## 6. Heads Up / Gotchas

- **Java 25 is required** for the Submission API. An older JDK gives `class file has wrong version` or `JAVA_HOME not found`. Check with `./mvnw -v`. On macOS/Linux you may need `chmod +x mvnw`.
- **Upload Spreadsheet fails with a 502** if the Spring Boot API isn't running. `/api/upload` is served by Java, not Python. Use `npm run dev:all`.
- **Leave `VITE_API_URL` unset.** Pointing it at `http://localhost:8080` bypasses the proxy and the browser blocks the requests (CORS).
- **Port 8080 already in use** means an old backend is still running. Stop it with (Ctrl+C).
- **Never commit client data.** `data/` is gitignored. Use `git status` rather than `git add -A`. Agent configs (`.cursor/`, `.claude/`, `AGENTS.md`) are gitignored. Do not paste client data into any AI tool. Use only synthetic fixtures in `tests/golden/` and public Clerk demo case numbers.
- **The Clerk scraper depends on courtclerk.org** (`src/scraper/hamilton_clerk.py`, `hamilton_docs.py`). If the site's HTML changes, scraping breaks. Test fixtures live in `tests/fixtures/clerk/`.
- **Ruleset edits:** Only `draft` rulesets are editable on the Law Rules tab. The bundled `in_review` ruleset is reloaded from `src/eligibility/seed/ruleset_2025_10.json` on every restart, so browser edits to it would vanish. Export the seed file and open a PR instead (`docs/changing-the-law.md`).
- **Golden suite rule:** Never edit an expected outcome to make a failing test pass. Either the code is wrong or the law changed. Find out which first (`tests/golden/README.md`).
- **Code naming:** The Python package mixes naming styles (`Decision_Logic/`, `Excel/` vs `eligibility/`, `db/`). The repo has a planned cleanup for this.
