# src/ — application code

The Processing team's tool: collects and organizes case data from county blue sheets and the
Clerk of Courts website, and produces a record sealing and expungement eligibility
determination with the reasoning behind it.

Current pieces:

- `dev_auth.py` / `dev_data.py` — temporary local-only opaque sessions, synthetic
  in-memory database/document fixtures, and signed CHS export. Activated only by
  the verified loopback runner with explicit backend opt-in; no live court or
  existing database access. See [local development](../docs/authentication.md#temporary-local-development-mode).

- `db/` — SQLite schema (`schema.sql`), connection helpers, and scrape ingest
  (`ingest_case_search` / `search_and_store`). Default DB file: `data/ojpc.sqlite`.
  The core schema mirrors the conviction history spreadsheet: `clients` holds the header,
  `charges` holds every count, and the `conviction_sheet` / `non_conviction_sheet` views
  return the two Excel tables column-for-column. The rules engine tables live in
  `rules_schema.sql` (applied via `apply_rules_schema()`); `migrate.py` handles schema
  upgrades. Initialize with `python -m db` from `src/`.
- `scraper/` — callable Hamilton County Clerk search (`search_case_by_number`) plus a
  thin CLI demo (`test_clerk.py`). Parsing returns structured results; persistence is
  separate in `db.ingest`.
- `eligibility/` — the eligibility engine. `rules.py` evaluates sealing/expungement under
  R.C. 2953.32 et seq. with cited reasoning; `loader.py` loads a versioned ruleset from the
  DB; `rules_admin.py` backs the Law Rules tab (only drafts are editable); `overrides.py`
  stores lawyer manual outcomes (append-only, engine result preserved); `seed/` holds the
  committed ruleset JSON. See `docs/changing-the-law.md`.
- Lawyer overrides (Stored → View decision logic): `POST /api/processing/eligibility/overrides`
  and `.../overrides/clear`. Dev mode requires `eligibility:override`; Entra mode allows any
  authorized Processing user until a dedicated lawyer role exists. Stale when case inputs or
  the automatic outcome change after the override was saved.
- `Decision_Logic/` — `ohio_record_eligibility.catala_en`, the normative Catala spec the
  eligibility engine is checked against (the Python helpers here are the original prototype).
- `processing_workflow.py` — shared search/store/view helpers used by the CLI and API
  (including smart Search: load stored case or Clerk → store).
- `api_server.py` — FastAPI app exposing `/api/processing/*` for the React UI
  (search, documents, validation save, eligibility, CHS export, rulesets for Law Rules).
- `api_auth.py` verifies tenant-independent Microsoft signing keys and scoped
  Processing access tokens. Organizational access and the personal `tid:oid`
  allowlist guard record routes. See [authentication setup](../docs/authentication.md).
- `scraper/hamilton_docs.py` — Clerk court-document list + PDF retrieval.
- `chs_export.py` — builds a CHS-format `.xlsx` for the Submission upload workflow.
- `testing_cli.py` — temporary interactive CLI (same core search/store path as the UI).

## Two things that shape everything here

**The tool does not make the legal decision.** An attorney does. Every eligibility output has to
carry the reasoning that produced it, because an answer a lawyer cannot check is an answer they
cannot use. Any component that returns a verdict without an explanation is incomplete.

**Ohio law changes.** R.C. 2953.32 through 2953.54 have been amended roughly four times in
recent years. Eligibility rules should be written so they can be updated, not hardcoded into
logic that has to be rediscovered later. Anything implementing a statute should name it in a
comment.

## No client data

Never hardcode a real name, case number, or date of birth, including in a test or a docstring.
Use the synthetic fixtures in `tests/golden/`.
