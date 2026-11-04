# OJPC Case Classification Tool

Processing team, Team 2, CSE 5911-0040, Autumn 2026, The Ohio State University.
Built for the Ohio Justice & Policy Center.

---

## What this is

OJPC helps people in Ohio pursue record sealing, expungement, and certificates of qualification
under R.C. 2953.32 through 2953.54. Building a client's conviction history is manual today:
records come from two sources that each carry different fields, county blue sheets and the
Clerk of Courts website, and every case has to be reviewed individually against current law. A
client may have dozens of cases. A recent clinic took roughly 18 months to complete intake for
27 people.

This repository holds the **Processing** half of the project. It collects and organizes case
data and produces an eligibility determination with the reasoning behind it. A companion
Submission team handles generating the application forms.

**The tool does not make the legal decision.** It gives an attorney an organized record and an
explained recommendation, and the attorney decides. Every eligibility output has to carry the
reasoning that produced it, because an answer a lawyer cannot check is an answer they cannot
use.

---

## Stack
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

## Confidentiality

This repository is private and covered by attorney-client confidentiality.

**No client data goes in it.** No conviction histories, blue sheets, completed forms, names,
case numbers, or dates of birth. Keep real files in `data/`, which is gitignored in full and
stays on your machine.

**No client data goes into any third-party service, including AI tools.** OJPC raised this
directly and it is a project requirement.

**No AI agent tool files either.** `CLAUDE.md`, `AGENTS.md`, `.claude/`, `.cursor/`, `.aider*`
and their equivalents are gitignored. Agent config, session state, and index caches can contain
verbatim excerpts of whatever files were open during a session. Use whatever tools help you,
just keep their state files out of the repo.

Run `git status` before committing rather than `git add -A`.

---

## Setup

```bash
git clone https://github.com/scala-anon/processing-OJPC-case-classification.git
cd processing-OJPC-case-classification
py -3.11 -m pip install -r requirements.txt
cd frontend && npm install
```

---

## Layout

```
frontend/       React UI (Submission login/upload + Processing case search)
src/            Python application code (db, scraper, API, CLI)
scripts/        helpers (e.g. Processing API launcher for npm)
tests/          unit tests
tests/golden/   golden suite fixtures (synthetic or de-identified only)
docs/           technical documentation
data/           local working files, never committed
```

---

## Working here

- `main` is what we demo and what we hand to OJPC.
- Branch for your work, open a pull request, get it reviewed before merging to `main`.
- Every pull request links a Trello card.

Fuller branching, review, and testing rules are in the team process document and get added here
as we adopt them.

---

## Team

| | |
|---|---|
| Nicholas Mamais | Team lead |
| Jigyasa Gupta | Requirements, legal logic, test design, documentation |
| Luke Howard | Application architecture, collection pipeline, deployment |
| Bojan Stepanovski | Data model, schema, shared database |

Sponsor: Lindsay Baruffa, Senior Attorney, Ohio Justice & Policy Center.
