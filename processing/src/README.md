# src/ — application code

The Processing team's tool: collects and organizes case data from county blue sheets and the
Clerk of Courts website, and produces a record sealing and expungement eligibility
determination with the reasoning behind it.

Current pieces:

- `db/` — SQLite schema (`schema.sql`), connection helpers, and scrape ingest
  (`ingest_case_search` / `search_and_store`). Default DB file: `data/ojpc.sqlite`.
  The core schema mirrors the conviction history spreadsheet: `clients` holds the header,
  `charges` holds every count, and the `conviction_sheet` / `non_conviction_sheet` views
  return the two Excel tables column-for-column. The rules engine tables live in
  `rules_schema.sql` (applied via `apply_rules_schema()`); `migrate.py` handles schema
  upgrades. Initialize with `python -m db` from `processing/src/`.
  Re-scraping an existing case with staff edits (validation fields, facts, or
  eligibility overrides) keeps charge IDs and reviewer values; a new snapshot is
  still stored. Cases without staff edits still replace charges from the scrape.
- `scraper/` — callable Hamilton County Clerk search (`search_case_by_number`) plus a
  thin CLI demo (`test_clerk.py`). Parsing returns structured results; persistence is
  separate in `db.ingest`.
- `eligibility/` — the eligibility engine. `rules.py` evaluates sealing/expungement under
  R.C. 2953.32 et seq. with cited reasoning; `loader.py` loads a versioned ruleset from the
  DB; `rules_admin.py` backs the Law Rules tab (only drafts are editable); `flowchart.py`
  draws the same logic for people and is tested against `rules.py`; `overrides.py`
  stores lawyer manual outcomes (append-only, engine result preserved); `seed/` holds the
  committed ruleset JSON. See `docs/processing/changing-the-law.md`.
- Reviewer overrides (Stored → View decision logic): `POST /api/processing/eligibility/overrides`
  and `.../overrides/clear`. Stale when case inputs or the automatic outcome change after the
  override was saved. Only an attorney or an admin may call them, and the API records the
  signed-in account. `signed_by` on a validation is still a name the browser sends.
- `rule_requests.py` — rule change requests and their reviews. While one is open, `service.py`
  shows the results that used the rule as `on_hold`. The recorded evaluation keeps the engine's
  answer.
- `decision_logic/` — `ohio_record_eligibility.catala_en`, the normative Catala spec, and
  `ohio_non_conviction_eligibility.catala_en` for charges that did not end in a conviction.
  `eligibility/rules.py` mirrors it 1:1 on predicate names and `service.py` records its path
  on every result. What is and is not checked:
  - **Checked, and gates merges:** `tests/decision_logic/test_catala_spec.py` — every declared
    value is defined, every identifier resolves, and every reviewer fact the API accepts is
    modelled in the spec. That last one exists because the spec did fall behind once.
  - **Checked, reporting only:** the `catala-spec` CI job runs `catala typecheck`. See the
    comment on that job; it is `continue-on-error` until a real run confirms it.
  - **Not checked:** that the spec and `rules.py` produce the same answer. Nothing runs both.
    The spec is the statement of what the rules should say, not a second implementation known
    to agree. To compile it yourself:
    `docker run --rm -v "$PWD:/w" -w /w catalalang/catala:latest catala typecheck <spec>`
  - **Not checked by anything mechanical:** whether either one matches Ohio law. That is the
    golden suite plus the law students plus OJPC.

  Two known mismatches if this spec ever becomes the engine, both recorded in its header
  notes 7 and 8: its inputs are two-valued so it cannot represent "not answered yet", and its
  waiting-period lengths are literals where the engine reads them per ruleset from the DB.

  `ohio_catala_input_data.py` is the inspection/CSV-export gatherer (one wide DataFrame per
  client); it is not in the request path, which is what `eligibility/loader.py` exists for.
- `workflow.py` — shared search/store/view helpers used by the CLI and API
  (including smart Search: load stored case or Clerk → store).
- `api/server.py` — FastAPI app exposing `/api/processing/*` for the React UI
  (search, documents, validation save, eligibility, CHS export, rulesets for Law Rules).
- `api/auth.py` — verifies Microsoft access tokens and decides who may use the API: accounts
  with a role in the configured OJPC or OSU directory, plus personal accounts approved by ID. See
  [authentication setup](../../docs/authentication.md).
- `api/roles.py` — the four roles and what each may do. Every route that changes something
  declares the permission it needs with `requires(...)`.
- `api/dev_auth.py` / `api/dev_data.py` — Developer Mode only: short-lived local sessions, an
  temporary synthetic database, and signed CHS exports. Runs only under the loopback launcher
  and never touches the real database or the Clerk site.
- `scraper/hamilton_docs.py` — Clerk court-document list + PDF retrieval.
- `export/chs.py` — builds a CHS-format `.xlsx` for the Submission upload workflow.
- `cli.py` — temporary interactive CLI (same core search/store path as the UI).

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
Use the synthetic fixtures in `../tests/golden/`.
