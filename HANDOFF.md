# OJPC Processing/Submission Tool: Project Handoff


## 1. Quick Overview

- **What it does:** A unified web app for the Ohio Justice & Policy Center (OJPC), currently supporting Hamilton County. Processing searches the Hamilton County Clerk site, evaluates record sealing/expungement eligibility under R.C. 2953.32 et seq. with cited reasoning, and exports a CHS `.xlsx` workbook. Application / Submission uploads that workbook and prepares Common Pleas or Municipal court application PDFs. The tool does not make legal decisions; the attorney does.
- **Repo:** https://github.com/OSU-JusticeTech/processing-OJPC-case-classification 
- **Previous CS Team:** CSE 5911-0040, Autumn 2026, The Ohio State University. Two OJPC teams were merged into this repo (Processing and Application).
    | Name | Role | Email |
    |---|---|---|
  | Nicholas Mamais | Processing team lead | mamais.5@osu.edu |
  | Bojan Stepanovski | Processing developer | stepanovski.1@osu.edu |
  | Luke Howard | Processing developer | howard.1862@osu.edu |
  | Jigyasa Gupta | Processing scribe/documentation | gupta.1235@osu.edu |
  | JJ Kiratikosolrak | Application team lead, frontend developer | kiratikosolrak.2@osu.edu |
  | Camila Gutierrez | Application developer/scribe | gutierrez.318@osu.edu |
  | Jake Maheras | Application backend developer | maheras.3@osu.edu |
  | Tamer Khrawesh | Application backend developer | khrawesh.3@osu.edu |
  
- **Sponsor:** Lindsay Baruffa, Senior Attorney, Ohio Justice & Policy Center: lbaruffa@ohiojpc.org. She is also the person who grants access to real client files.
- **Advisor:** Alan Gilbert, gilbert.719@osu.edu

## 2. How to Run It Locally

- **Tech Stack:**

  | Layer | Tech | Port |
  |---|---|---|
  | Frontend | React 18, Vite, React Router 7 (plain CSS, React Context) | 5173 |
  | Processing API | Python 3.11+, FastAPI, uvicorn, SQLite | 8000 |
  | Submission API | Spring Boot 4.1.1, Java 25, Apache POI, PDFBox | 8080 |

  The Application side's backend is called the Submission API in the code and commands.

- Node.js 24 (the version used by our automated tests on GitHub). The README doesn't specify a minimum version, so use 24 to be safe. The two backends do not share a database. They hand off through the CHS `.xlsx` file.

- **Setup:** Requires Python 3.11+, Node.js, and Java 25 (Submission API only). From the repo root:

  ```bash
  pip install -r processing/requirements.txt   # Windows: py -3 -m pip install -r processing\requirements.txt
  cd frontend
  npm install
  cp ../submission/.env.example ../submission/.env   # first time only (Windows: copy)
  npm run dev:all                              # starts Processing API + Submission API + UI
  ```

  Open http://localhost:5173, enter any email and password (nothing is checked), click **Sign In**, accept the disclaimer, then **Case Search** to get started or **Application** if you already have a CHS spreadsheet.

  Script variants (run from `frontend/`):

  | Script | Starts |
  |---|---|
  | `npm run dev:all` | Processing `:8000` + Submission `:8080` + UI |
  | `npm run dev:processing` | Processing API + UI (no upload/PDF features) |
  | `npm run dev:submission` | Submission API + UI (no case search) |
  | `npm run dev` | UI only |
  | `vite --mode mock` | UI with a synthetic upload response, no Java needed |

  Run the pieces separately (see root `README.md`):
  - Processing API: from repo root, `PYTHONPATH=processing/src python3 -m uvicorn api.server:app --app-dir processing/src --reload --port 8000`
  - Submission API: from `submission/`, `./mvnw spring-boot:run -Dspring-boot.run.profiles=dev`

  Run tests:
  - Python: `PYTHONPATH=processing/src python3 -m pytest processing/tests -q`
  - Frontend: `cd frontend && npm run test:run && npm run build`
  - Java: `cd submission && ./mvnw test`

- **API Keys / Accounts:** No third-party API keys are needed. The only environment variables are:
  - `submission/.env` (copy from `submission/.env.example`): `SERVER_PORT=8080`, `MAX_UPLOAD_SIZE=10MB`
  - Optional, Processing API: `OJPC_DB_PATH` (default `processing/data/ojpc.sqlite`), `OJPC_REQUIRE_PUBLISHED_RULESET=1` (refuses to give eligibility answers until a ruleset is `published`)
  - Leave `VITE_API_URL` unset so the browser uses the Vite proxy.
  - Any real client files (SQLite DB, blue sheets, CHS spreadsheets) live in `data/` (gitignored, never committed). OJPC typically stores client files in their SharePoint behind a login, with a VPN required offsite.
  - There are no logins or accounts in the app itself yet (auth is bypassed) - More details in the Microsoft Authentication section.

## 3. Where Everything Lives

Current layout, for reference:

- `frontend/` - React UI for both workflows
- `submission/` - Submission Spring Boot API (CHS upload parsing, PDF filling)
- `processing/` - Self-contained Processing Python service: `src/` (FastAPI app, SQLite DB, scraper, eligibility engine, Catala spec), `tests/` and `tests/golden/` (test suite and eligibility regression cases, synthetic only), `scripts/` (API launcher, demo seeds), `requirements.txt`
- `docs/processing/` - Processing docs (eligibility validation, changing the law)
- `docs/submission/` - Submission requirements, PDF field inventory, blank CHS templates, samples, mockups and diagrams. The blank court PDFs are not here: they are build inputs and live in `submission/src/main/resources/pdf-templates/`.
- `data/` - Local-only confidential files (gitignored)
- `.github/workflows/ci.yml` - CI on pull requests: `no-client-data`, `unit-tests`, `golden-suite`, `catala-spec`, `backend-tests`, `frontend-tests`
- Database / Hosting: SQLite file only, local use. No cloud hosting or deployment exists yet.

## 4. Handoff Status

### Completed and working locally

- **Processing:** Hamilton County case search and document retrieval; case validation and storage; eligibility explanations; ruleset viewing/editing; CHS workbook export.
- **Application:** CHS workbook upload; client information with format checks; Hamilton County Common Pleas and Municipal application review, with a tab per application labeled by case number; staff sign-off with an acknowledgement disclaimer (written by the law student team) that must be confirmed; Common Pleas and Municipal Court record sealing / expungement application PDF generation; individual downloads and Download all as a ZIP file.
- **Workflow:** Application Dashboard supports multiple client workflows, resuming saved steps, removing applications, and keeping a new application as a draft until the user continues or saves it. Closing the tab clears the session. 
- **Tests:** Python pytest, frontend Vitest/build, and backend JUnit suites exist, and CI runs all of them. The Python suite is split into two checks on purpose: `unit-tests` runs pytest with the golden suite excluded, `golden-suite` runs the golden cases alone, so a law change shows up as its own failing check. `no-client-data` is the confidentiality gate.
- **Local setup:** The application can run locally with the Processing API, Submission API, and Vite frontend. It has not been deployed.

### Not completed or deferred

- **Authentication and authorization:** On `main`, login is a stub; any email and password are accepted, but both must be filled in. Microsoft sign-in is built on a separate branch that still needs live testing before it can be merged. See [Microsoft authentication (feature/microsoft-authentication branch)](#microsoft-authentication-featuremicrosoft-authentication-branch) below.
- **Sign-out data clearing:** On `main`, sign-out does not clear the tab's application workflows, so the next person to use that tab can see the previous user's applications. The authentication branch fixes this.
- **Deployment:** Website deployment was deferred. No production host has been selected and no deployment exists. Hosting options and costs are compared in the [Deployment and Hosting Cost Analysis](https://buckeyemailosu-my.sharepoint.com/:w:/r/personal/mamais_5_osu_edu/Documents/OJPC-case-classification/Transition%20Folder/Joint/OJPC_Cost_Analysis.docx?d=w0dd6b4198344497ab6eab6bea468677d&csf=1&web=1&e=8PH8sO) doc.
- **Legal approval:** The ruleset remains `in_review`, without recorded attorney approval. Outputs are provisional until the open questions and rules are reviewed.
- **Municipal questionnaire:** The Municipal form workflow has no probation questionnaire because the required questionnaire template/specification is not available.

### Microsoft authentication (feature/microsoft-authentication branch)

Real sign-in is built on the [`feature/microsoft-authentication`](https://github.com/OSU-JusticeTech/processing-OJPC-case-classification/tree/feature/microsoft-authentication) branch, not on `main`. It was merged in #17 and reverted in #20 because it needs live testing with real OJPC and OSU accounts first. The full design, setup steps and test plan are in [`docs/authentication.md`](https://github.com/OSU-JusticeTech/processing-OJPC-case-classification/blob/feature/microsoft-authentication/docs/authentication.md) on that branch.

**What the branch adds:**

- **Microsoft sign-in** for the browser app (MSAL, authorization code flow with PKCE). There is no client secret, and the app never sees Microsoft passwords.
- **Both APIs check every request.** Processing and Submission each verify their own Microsoft access token: signature, issuer, audience, client and scope. A missing or invalid token gets 401; a valid token without access gets 403.
- **Access rules:** anyone in the configured OJPC or OSU Microsoft directory can use the app. Personal Microsoft accounts get access only if they are added by ID to `AUTH_APPROVED_PERSONAL_USERS`. Accounts from any other organization are denied.
- **Developer Mode** (`npm run setup:dev`, then `npm run dev:local`): a localhost-only sign-in for testing with synthetic data, without a Microsoft account.
- **Client data cleared on sign-out.** Application drafts are kept in memory only, never in `sessionStorage`. Signing out, session expiry, an account change, refreshing or closing the tab clears them. A refresh now loses unsaved work; this is deliberate.
- **Tests:** Python, Java and frontend tests for sign-in, token checks and sign-out clearing, all using synthetic tokens.

**What is left before it can be merged:**

- Confirm with OJPC IT that staff accounts use Microsoft 365 / Microsoft Entra ID, and get the OJPC and OSU directory (tenant) IDs from their administrators.
- Register the three Microsoft Entra applications (the browser app and the two APIs) under an organizational owner, not a student's personal account, and get administrator consent where each organization requires it.
- Once a production host is chosen, register its exact HTTPS sign-in and sign-out URLs.
- Run the live checks listed under "Automated and live verification" in `docs/authentication.md`, using real OJPC and OSU accounts and synthetic client data.
- Bring the branch up to date with `main`. It doesn't yet have the changes merged after the revert, such as #21 (case-number tabs).

**Merge note:** because #20 reverted the earlier merge, merging the branch again will not bring the authentication code back, since Git treats those commits as already merged. Revert the revert first (`git revert 1a2bc7e`), then merge the branch's newer commits.

### Known limitations

#### Scope set by OJPC

These limits were set by the OJPC sponsor. Any feature that goes beyond them needs OJPC's agreement first.

- **Hamilton County only.** OJPC scoped the project to Hamilton County, so case search covers the Hamilton County Clerk site and the supported court forms are the Hamilton County Common Pleas and Municipal forms only.
- **No data storage.** OJPC does not want the tool to use any cloud database or file storage, because they already keep client records in their own client management system and don't want a duplicate. That is why the Application side keeps workflows only in the browser session, cleared when the tab closes, and stores nothing server-side. It also rules out many features that would need saved data, such as resuming work on another day or computer, sharing applications between staff, and history or reporting.

#### Legal

- The eligibility result is an aid for attorney review, not a legal decision; the current ruleset is provisional.
- Open legal questions are tracked in [eligibility validation](docs/processing/eligibility-validation.md): whether R.C. 2903.16 needs its own ruleset row; the degree for repealed R.C. 2907.12; and attorney validation of division citations for the 16 fixed-degree offences.

#### Technical

- Processing data uses a local SQLite database. Application workflow data is kept in this browser tab's `sessionStorage`; it survives refreshes, but closing the tab clears it.
- There is no hosted service, shared database, or production authentication.
- The Clerk scraper depends on the structure and availability of `courtclerk.org`.

### Categorized next steps (Backlog)

**Application side:** the required features are done. Apart from authentication and deployment, the Application items in the table are nice-to-have improvements, not requirements.

**Connecting Processing and Application:** the two teams worked in separate repositories until the last sprint, so the two sides are only connected through the shared UI. They still hand data to each other through the exported CHS `.xlsx` file, and the Processing output has not been fully tested on the Application side. More work is needed to connect them. Start by testing the full flow: export a CHS file from Case Search, upload it on the Application side, and check that the client and case details carry through correctly to the PDFs (see also "Link Case Search to Applications" in the table).

Each item in the table has one category, and full details are on each team's Trello board: [Processing](https://trello.com/invite/b/6a95a66dc9aeb93ddcffc19d/ATTI7c69cdbd70b1ff18d1931bfa78ff0ba0447F5FF2/processing-ojpc-case-classification) and [Application](https://trello.com/invite/b/6a9774b297d80a66878c85a6/ATTIeaac17343d2ebf6d375a429e9001dba52C336853/ojpc-application-submission).

| Category | One-line summary | Reference |
|---|---|---|
| feature / improvement | Add role-specific workflows, attorney approval/notes, and an audit history. | Backlog card link pending |
| feature / improvement | Improve court-record association and docket navigation; assess direct spreadsheet-to-form transfer. | Backlog card link pending |
| testing | Obtain attorney validation of the open legal questions and test workflows with paralegal and attorney roles. | [Eligibility validation](docs/processing/eligibility-validation.md) |
| deployment / infrastructure | Select an OJPC-approved hosting model and complete deployment readiness work. | [Trello Card](https://trello.com/c/mgWdoTru) - Blocked due to authentication not implemented |
| security | Implement authentication/access controls; finish live testing of the Microsoft authentication branch and merge it. | See [Microsoft authentication](#microsoft-authentication-featuremicrosoft-authentication-branch) and [Trello Card](https://trello.com/c/wlS5o1Zy) |
| security | Clear Client Cases on Sign-Out: clear all applications on sign-out (done on the authentication branch). | [Backlog Trello Card](https://trello.com/c/c9zNwinI) |
| security | Session Timeout for Client Data: clear applications after a period of inactivity. | [Backlog Trello Card](https://trello.com/c/fGCQJBdQ)  |
| testing | Security & Accessibility Review: review data handling, keyboard and screen reader use before real client data is used. | [Backlog Trello Card](https://trello.com/c/OXlHeKxX) |
| bug fix | Keep Sign-Off on Done Applications: don't ask for sign-off again when reopening an unchanged Done application. | [Backlog Trello Card](https://trello.com/c/8aa2spu4) |
| feature / improvement | Sort Dashboard by Date: sort the Dashboard by created and last-updated dates. | [Backlog Trello Card](https://trello.com/c/WSlAKLxH) |
| feature / improvement | Address Autocomplete API: autocomplete and validate addresses on Client Information. | [Backlog Trello Card](https://trello.com/c/usZOy1er) |
| feature / improvement | Link Case Search to Applications: start an application directly from a Case Search result. | [Backlog Trello Card](https://trello.com/c/ML0u1Lsu) |

### Related handoff documents

- [Project README and local setup](README.md)
- [Frontend README](frontend/README.md)
- [Backend README](submission/README.md)
- [Deployment and Hosting Cost Analysis](https://buckeyemailosu-my.sharepoint.com/:w:/r/personal/mamais_5_osu_edu/Documents/OJPC-case-classification/Transition%20Folder/Joint/OJPC_Cost_Analysis.docx?d=w0dd6b4198344497ab6eab6bea468677d&csf=1&web=1&e=8PH8sO)
- [PDF field inventory](docs/submission/PDF_FIELDS.md)
- [Submission requirements](docs/submission/REQUIREMENTS.md)
- [Eligibility validation](docs/processing/eligibility-validation.md)
- [Changing the law](docs/processing/changing-the-law.md)
- [Integrated Submission source](docs/submission/SOURCE.md)

## 5. Heads Up / Gotchas

- **Java 25 is required** for the Submission API. An older JDK gives `class file has wrong version` or `JAVA_HOME not found`. Check with `./mvnw -v`. On macOS/Linux you may need `chmod +x mvnw`.
- **Upload Spreadsheet fails with a 502** if the Spring Boot API isn't running. `/api/upload` is served by Java, not Python. Use `npm run dev:all`.
- **Leave `VITE_API_URL` unset.** Pointing it at `http://localhost:8080` bypasses the proxy and the browser blocks the requests (CORS).
- **Port 8080 already in use** means an old backend is still running. Stop it with (Ctrl+C).
- **Never commit client data.** `data/` is gitignored. Use `git status` rather than `git add -A`. Agent configs (`.cursor/`, `.claude/`, `AGENTS.md`) are gitignored. Do not paste client data into any AI tool. Use only synthetic fixtures in `processing/tests/golden/` and public Clerk demo case numbers. The `no-client-data` CI job enforces this, but it is a backstop, not a substitute for checking.
- **The Clerk scraper depends on courtclerk.org** (`processing/src/scraper/hamilton_clerk.py`, `hamilton_docs.py`). If the site's HTML changes, scraping breaks. Test fixtures live in `processing/tests/scraper/fixtures/clerk/`.
- **Ruleset edits:** Only `draft` rulesets are editable on the Law Rules tab. The bundled `in_review` ruleset is reloaded from `processing/src/eligibility/seed/ruleset_2025_10.json` on every restart, so browser edits to it would vanish. Export the seed file and open a PR instead (`docs/processing/changing-the-law.md`).
- **Golden suite rule:** Never edit an expected outcome to make a failing test pass. Either the code is wrong or the law changed. Find out which first (`processing/tests/golden/README.md`).
