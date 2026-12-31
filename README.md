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

Developer Mode is for trusted local testing with fictional data. After installing
the [sandbox prerequisites](docs/authentication.md#local-development-without-microsoft-sign-in),
stop any previous OJPC run with Ctrl+C. From the repository root, run

```bash
cd frontend
npm run setup:dev
npm run dev:local
```

Open [Developer Login](http://localhost:5173/login) and click **Continue in Developer Mode**.
One click opens Processing, Submission, and Law Rules draft editing as the synthetic developer.
To switch to Microsoft sign-in with your configured Entra settings, stop the launcher
with Ctrl+C and run these commands from the same `frontend/` terminal.

```bash
npm run setup:entra
npm run dev:all
```

Requirements: **Python 3.11+**, **Node.js**, and **Java 25** (Submission API only).
On Windows, `winget install EclipseAdoptium.Temurin.25.JDK` installs a suitable JDK;
make sure `JAVA_HOME` points at it (`.\mvnw.cmd -v` must report Java 25).

```powershell
# From repo root
py -3 -m pip install -r processing\requirements.txt
cd frontend
npm install

# First time only: sign-in / API configuration
copy ..\processing\.env.example ..\processing\.env
copy ..\submission\.env.example ..\submission\.env
copy .env.example .env

# Fill the three local .env files using docs/authentication.md before signing in.

# All three: Processing API + Submission API + Vite UI
npm run dev:all
```

macOS / Linux equivalent. Use a virtual environment: a Homebrew or system
Python refuses to install into itself (PEP 668), so a bare `pip install`
fails there. The npm scripts look for `.venv/` in the repository root, so
you do not have to activate it first.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r processing/requirements.txt
cd frontend
npm install
npm run setup:entra   # first time only: creates the three .env files
npm run dev:all
```

Fill in the Microsoft identifiers in the three `.env` files first; until then every
sign-in is refused. To run without a Microsoft account, use Developer Mode
(synthetic data only): `npm run setup:dev`, then `npm run dev:local`.

Open http://localhost:5173/login and choose **Sign in with Microsoft**. Anyone in
the configured OJPC or OSU directory can open case workflows, as can individually
approved personal Microsoft accounts. See
[Microsoft authentication](docs/authentication.md).

`.venv/` is gitignored. To run Python directly, either activate it
(`source .venv/bin/activate`) or call `.venv/bin/python`.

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
$env:PYTHONPATH = "processing/src"
py -3 -m uvicorn api.server:app --app-dir processing/src --env-file processing/.env --reload --port 8000

# Submission API (Java 25)
cd submission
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
| `/login` | Microsoft sign-in | Public; Microsoft work, school or personal account |
| `/auth/callback` | Microsoft authentication response | Public callback; no client data |
| `/access-restricted` | Access denied | Public explanation and account switching |
| `/processing` | Case Search → validate → eligibility → CHS export | Working |
| `/stored` | Browse stored cases; lawyer eligibility overrides via decision logic | Working |
| `/laws` | Eligibility ruleset editor | Working |
| `/laws/flowchart` | Decision logic as a flowchart, per ruleset and remedy | Working |
| `/dashboard` | Start, switch, resume, or remove applications in this tab | Working (needs Submission API) |
| `/upload` | Upload a CHS `.xlsx`, pick cases to file | Working (needs Submission API) |
| `/client-info` | Client details for the court forms | Working (UI only, nothing saved server-side) |
| `/applications` | Review & Edit: separate by court, one tab per application (labelled by case number) | Working (UI only) |
| `/download` | Sign & Download: staff sign-off (with disclaimer popup), then a PDF per case or all as one ZIP | Working (needs Submission API) |

The Application Dashboard keeps multiple Submission applications in memory during
the signed-in session. Switch between them to resume editing. Refreshing or closing
the tab, signing out, losing access, or switching accounts clears all drafts.
Each download posts the reviewed data to `POST /api/forms`, which returns
the filled Common Pleas or Municipal PDF; nothing is stored server-side.
`GET /api/pdf-demo/common-pleas` and
`GET /api/pdf-demo/municipal` still fill both forms with synthetic data under the
`dev` profile (see [`submission/README.md`](submission/README.md)).

## User guide

1. Sign in with Microsoft and accept the disclaimer.
2. In **Case Search**, search for a Hamilton County case, review the retrieved record, complete validation, and inspect the eligibility result and its reasoning.
3. Export the reviewed case as a CHS workbook.
4. Open **Application** in the navigation, choose **New application**, and upload the CHS workbook.
5. Review the imported client information, then review each Common Pleas or Municipal application. Correct or complete any fields as needed.
6. On **Sign & Download**, review the disclaimer and sign-off, then download an individual PDF or all supported PDFs as a ZIP.
7. Use the Application Dashboard to resume or remove workflows. Workflows are scoped to this browser tab; use synthetic records unless OJPC has approved your access to real records.

## Autofill from court documents

On the validation screen, blanks are filled from the Clerk's records. A filled
field is highlighted; clicking it opens the document at the words the value came
from. Each one has to be confirmed or edited before the case can be signed. A
value already on the form is never replaced; if a document disagrees, both are
shown.

- **What is read:** felony sentencing entries, indictments and entries ending
  community control, plus the sentence and end of probation in the typed case
  history. At most four documents are requested per case. Asking the Clerk for a
  document they have not released puts it in their redaction queue, so other
  documents are only fetched when someone opens them.
- **What is not read:** handwriting (plea forms, judge's sheets), dates of birth,
  and whether money is still owed.
- **Where it runs:** on the computer running the Processing API. No page is sent
  to an outside service.
- **Python version:** most documents are scans, and the OCR library has no build
  for Python 3.15 or for Intel Macs. There the app still runs, but fills in only
  from the case history. Use Python 3.11 to 3.14 (3.12 matches the Docker image),
  and recreate `.venv` after changing version.

The wording each form is matched on is in `processing/src/documents/extract.py`.

## Client-data handling

OJPC's decision is to keep client records and case notes in its own client-management systems rather than create a second hosted client database in this tool. OJPC's files are managed in its approved storage (currently SharePoint); access is controlled by OJPC. The app is not deployed and does not provide production access control.

The Submission API processes uploaded workbooks and PDF requests in memory and does not persist them server-side. The Processing API uses a local SQLite database for case-search data; the database and real working files belong in the gitignored `data/` directory and must never be committed. The UI stores in-progress Submission workflows in tab-scoped `sessionStorage`, which is cleared when the tab closes. Do not copy client data into tests, documentation, issue trackers, or third-party AI tools.

## Updating court PDF templates and mappings

Only use a current, OJPC-approved court form. When a court supplies a revised template:

1. Replace or add the approved PDF in `submission/src/main/resources/pdf-templates/`, preserving the source form and recording its revision date.
2. Re-inspect the AcroForm field names and rendered layout; update the [PDF field inventory](docs/submission/PDF_FIELDS.md). Field names are case-sensitive and can differ from their visible labels.
3. Update the matching mapping in `submission/src/main/java/com/ojpc/backend/service/CommonPleasPdfService.java` or `MunicipalPdfService.java`. Check `PdfGenerationService.java` if the request/response behavior also changes.
4. Update the corresponding service tests under `submission/src/test/java/com/ojpc/backend/service/` using synthetic values only. No `pom.xml` change is needed: templates now live in `src/main/resources/`, so standard resource packaging picks them up. Keep the filename stable, or update the constant in the matching service.
5. Run `.\mvnw.cmd test` from `submission/`, generate synthetic PDFs, and visually verify each field, checkbox, date, and signature area against the approved form before shipping.

The Submission API's template-to-resource packaging and endpoint contract are documented in the [Submission API README](submission/README.md). Never use real client values to test template mappings.

## Deployment and future work

There is no production deployment or hosting provider selected. Hosting options and costs are compared in the [Deployment and Hosting Cost Analysis](https://buckeyemailosu-my.sharepoint.com/:w:/r/personal/mamais_5_osu_edu/Documents/OJPC-case-classification/Transition%20Folder/Joint/OJPC_Cost_Analysis.docx?d=w0dd6b4198344497ab6eab6bea468677d&csf=1&web=1&e=8PH8sO) doc. The [handoff document](HANDOFF.md) tracks known limitations and categorized next steps.

## Troubleshooting

- **Upload returns 502:** start the Submission API with `npm run dev:all`.
- **Java startup/version error:** verify Java 25 with `.\mvnw.cmd -v`.
- **Old or unexpected applications after an update:** close the app tab completely and open a new one. Alternatively, delete `ojpc.submission.sessions` under DevTools → Application → Session Storage for the app's origin. See the [frontend troubleshooting notes](frontend/README.md#troubleshooting).

All functional routes and both APIs require authorization. Processing and Submission
use separate API access tokens; signing into Microsoft alone does not grant access.
Sign out clears this browser's application data and Microsoft token cache and starts
Microsoft logout. SQLite case records are shared application records and are retained.
Previously issued access tokens are not instantly revoked by logout. See the
[authentication guide](docs/authentication.md) for policy, deployment, and verification.

---

## Tests

```powershell
# Processing (Python) -- on macOS/Linux use .venv/bin/python in place of py -3
$env:PYTHONPATH = "processing/src"
py -3 -m pytest processing/tests -q

# Frontend
cd frontend
npm run test:run
npm run build        # catches syntax errors the dev server can hide

# Submission (Java 25)
cd submission
.\mvnw.cmd test
```

---

## Whose case is whose

Every lookup used to attach to a single shared client row. That was not
just untidy: the felony tally in R.C. 2953.32(A)(1)(i) is counted across a
person's whole record, so one person's assessment counted the felonies of
everybody else who had ever been looked up on the same installation. The
same case, on the same screen, gave a different legal answer depending on
who had been searched before it.

Cases now belong to people, case-first: a case that is new to the database
gets its own person, named from the docket's own caption where it has one
(`STATE OF OHIO vs. ...`) and `Unidentified (<case number>)` where it does
not -- never a guessed name, because a wrong name is what would attract
somebody else's case later. A reviewer puts cases together with **Same
person as another record?** on the Stored cases screen; the other name is
kept as an alias. Nothing is matched up automatically, because automatic
name matching is how two different John Smiths come to share a tally.

Where a person has more than one case, **Assess this person's whole
record** widens the assessment from the one case to all of them, which is
the scope the statute actually reads on. The two answers differ, so the
screen says which one is showing.

## Talking to the Clerk

Requests go through `ClerkSession`, which retries transient failures and
paces itself. Retries cover what is nobody's decision -- a dropped
connection, a 502 from a reverse proxy, a 429 -- because without them a
single blip reaches the reviewer as "Search failed" for a case that would
have loaded a second later. 403 and 404 are left alone: those are answers,
not failures, and retrying a block only makes it a worse block.

Pacing holds a gap between requests on the same session, one second by
default. A single lookup never notices it. **Reuse one session across a run
of lookups**, because both the pacing and the cookie jar live on the
session, and a loop that builds a fresh one per case defeats both:

```python
from scraper.hamilton_clerk import clerk_session, search_case_by_number

with clerk_session() as session:
    for number in case_numbers:
        result = search_case_by_number(number, session=session)
```

A shared session also stops re-fetching the search page for every case,
which halves the requests a multi-case lookup makes.

`OJPC_CLERK_MIN_INTERVAL` and `OJPC_CLERK_RETRIES` override the defaults;
an unusable value falls back rather than silently disabling pacing.

A "no such case" is checked before it is believed. The court is guessed from
the case-number format, and when that guess is wrong the site answers
correctly that the court we asked has no such case -- a false negative that
reads as authoritative and sends the reviewer away from a case that exists.
A narrowed search that misses is retried once against every court before the
miss is accepted. A page we cannot classify at all becomes an error rather
than a miss, for the same reason: "this case does not exist" is the worst
thing to say when the truth is "we stopped understanding the site".

The two checks answer different questions, and both are needed. The canary
asks whether today's parser can still read the live site. The reparse
harness asks whether the records already collected still match the pages
they came from. A Clerk change breaks the first on the day it happens and
the second for every case stored before it.

The harness runs from the app, not from CI, because the database it checks
never leaves the machine the app runs on. `GET /api/processing/cases/integrity`
re-reads every stored page and reports the drift; the Stored cases screen
calls it on load and shows what it finds, and `deploy/check-ojpc.sh` runs it
too. It is read-only in both places: nothing is rewritten on the strength of
a reparse, because a parser that has got worse would otherwise overwrite good
records with its own mistake. It reports, and a person decides.

One scheduled job, `.github/workflows/clerk-canary.yml`, asks the real site
for the public demo case once a day and checks that it still parses into the
shape we expect -- charges, ORC codes, no anomalies. It is not a required
check and never runs on a pull request, because it fails when the Clerk is
simply down. Run it by hand with:

```bash
cd processing
OJPC_LIVE_CANARY=1 python -m pytest tests/scraper/test_live_canary.py -v
```

---

## Checking stored cases against their source pages

Every Clerk scrape keeps the page it came from, verbatim, in the `snapshots`
table. That matters because the scraper's worst failure is not a crash: when
the Clerk changes its markup the parser keeps working and quietly returns
less, and a criminal docket with no counts reads downstream exactly like a
docket with nothing on it. The parser now refuses that silently-smaller
answer -- a result that fails its checks is stored with status `suspect` and
shown with a warning rather than presented as reliable.

The stored pages are what let that check reach backwards. To re-run today's
parser over them and see whether the records still match their own sources:

```bash
cd processing
python scripts/reparse_snapshots.py --db data/ojpc.sqlite
```

It reads and reports; it never writes. Exit 1 means at least one stored
record no longer matches the page it came from, so a scheduled run reports
without anyone watching it. `--include-history` also sweeps superseded
pages, which is noisier: an older page legitimately holds fewer charges than
the case has now.

Worth running after any change to the scraper, since it checks the parser
against every real page collected so far rather than the handful in
`processing/tests/scraper/fixtures/`.

---

## Layout

```
frontend/            Unified React UI
submission/          Submission Spring Boot API (upload parsing, PDF filling)
  src/main/resources/pdf-templates/   blank court PDFs, packaged onto the classpath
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
  scripts/           Processing API launcher, demo seeds, snapshot reparse
  requirements.txt   Processing Python dependencies
docs/processing/     Processing docs (eligibility validation, changing the law)
docs/submission/     Submission docs, blank CHS templates, samples, mockups, diagrams
data/                local working files and SQLite DB (never committed)
.github/workflows/   CI: pytest + golden suite + no-client-data + JUnit + Vitest + build
```

Each of the three services owns its own directory, and nothing reaches across
into another's. The Submission API packages its court PDFs from its own
`src/main/resources/`, the Processing service keeps its launcher and seed
scripts beside its code, and `docs/` is split by the team that owns each
document.

### Layout history

The layout grew out of two repos being combined, and was consolidated in two
passes. Both are complete; this is kept as a record of what moved and why.

- [x] Give the Processing service its own top-level folder: `processing/`
      (`src/`, `tests/`, `requirements.txt`). Root-level `src/` and `tests/` read
      as "the whole app", which they never were.
- [x] Use one naming style in the Python package — `Decision_Logic/` is now
      `decision_logic/`, `Excel/ExcelWriter.py` is `export/excel_writer.py`, and
      the loose modules are grouped into `api/`, `export/` and `workflow.py`.
- [x] Update everything that hard-coded the old Processing paths: `PYTHONPATH`,
      the API launcher, the seed scripts, the golden-suite and fixture paths,
      CI, and these READMEs.
- [x] Add the Python test suite to CI (`unit-tests` and `golden-suite`).
- [x] Rename `backend/` to `submission/` for symmetry with `processing/`.
      The Java package stays `com.ojpc.backend`; only the directory moved.
- [x] Move the court PDF templates into
      `submission/src/main/resources/pdf-templates/`. The Maven build no
      longer reaches into `docs/` for them, and the classpath prefix the PDF
      services load is unchanged. The blank CHS spreadsheet templates stay in
      `docs/submission/templates/` — they are reference documents, not build
      inputs.
- [x] Split docs by owning team: `docs/processing/` and `docs/submission/`.
- [x] Move `scripts/` under `processing/`. Everything in it was Processing's
      (the API launcher and the demo seeds), so root-level `scripts/` implied
      a shared ownership that never existed. `frontend/package.json` now calls
      `../processing/scripts/run-processing-api.js`.

---

## Confidentiality

This repository is public. The client work it supports is covered by attorney-client
confidentiality, so nothing confidential may ever enter it — not in files, not in
commit messages, not in history.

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
