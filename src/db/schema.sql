-- Ohio record sealing / expungement decision support
-- Core SQLite schema (requires SQLite 3.37+ for STRICT tables)
--
-- Mirrors the OJPC conviction history spreadsheet (CHS):
--   header            -> clients
--   conviction table  -> conviction_sheet view
--   non-conviction    -> non_conviction_sheet view
-- The sheet's "Date" is the export date and is not stored. The rules engine
-- tables (rulesets, offenses, evaluations, ...) live in rules_schema.sql.
--
-- Run on EVERY connection:
--   PRAGMA foreign_keys = ON;
--   PRAGMA journal_mode = WAL;
--
-- Dates are stored as ISO-8601 TEXT ('YYYY-MM-DD').

------------------------------------------------------------
-- 1. SCRAPED SOURCE DATA (append-only evidence)
------------------------------------------------------------

CREATE TABLE snapshots (
    id             INTEGER PRIMARY KEY,
    source         TEXT NOT NULL,                  -- e.g. 'Hamilton County Clerk'
    url            TEXT NOT NULL,
    retrieved_at   TEXT NOT NULL,
    content_sha256 TEXT NOT NULL,
    raw_content    BLOB NOT NULL,                  -- exactly what the site returned
    parser_version TEXT
) STRICT;

------------------------------------------------------------
-- 2. CLIENTS, CASES, CHARGES
------------------------------------------------------------

-- CHS header: Name, DOB, Aliases, Notes.
CREATE TABLE clients (
    id            INTEGER PRIMARY KEY,
    full_name     TEXT NOT NULL,
    date_of_birth TEXT,
    aliases       TEXT,                            -- free text, as staff record them
    notes         TEXT,
    created_at    TEXT NOT NULL DEFAULT (date('now'))
) STRICT;

CREATE TABLE cases (
    id            INTEGER PRIMARY KEY,
    client_id     INTEGER NOT NULL REFERENCES clients(id),
    court         TEXT NOT NULL,
    case_number   TEXT NOT NULL,
    judge         TEXT,
    status        TEXT NOT NULL DEFAULT 'unknown'
                  CHECK (status IN ('closed', 'pending', 'unknown')),
    -- civil cases live here + snapshots, never in charges
    case_category TEXT NOT NULL DEFAULT 'unknown'
                  CHECK (case_category IN ('criminal', 'civil', 'traffic', 'unknown')),
    snapshot_id   INTEGER REFERENCES snapshots(id),
    UNIQUE (court, case_number)
) STRICT;

-- One row per charge/count, convicted or not. `outcome` decides which CHS table
-- the row lands in. Scraped text is preserved as-is; degree and outcome stay
-- NULL/'unknown' until known (never invented from an ORC code alone).
-- Yes/no columns are 0/1, NULL = not yet known.
CREATE TABLE charges (
    id                   INTEGER PRIMARY KEY,
    case_id              INTEGER NOT NULL REFERENCES cases(id),
    count_number         INTEGER,
    raw_offense_text     TEXT NOT NULL,            -- CHS "Charge", as it appeared on the site
    raw_statute_code     TEXT,                     -- e.g. '2911-01A1'
    -- 'unclassified' is a real answer, not a missing one: murder and
    -- aggravated murder are felonies that carry no degree (R.C. 2929.02).
    -- Recording them as 'unknown' would understate what we know, and
    -- recording them as 'F1' is simply wrong.
    degree               TEXT CHECK (degree IN (
                             'F1','F2','F3','F4','F5','M1','M2','M3','M4','MM',
                             'unclassified','unknown')),
    outcome              TEXT NOT NULL DEFAULT 'unknown'
                         CHECK (outcome IN (
                             'convicted', 'dismissed', 'acquitted', 'ignored',
                             'other', 'unknown')),
    disposition_raw      TEXT,                     -- e.g. '06/25/2018 - JUDGMENT ENTRY OF ACQUITTAL'
    disposition_date     TEXT,                     -- CHS "Conviction Date" / "Date of decision"
    -- conviction-only CHS columns
    sentence             TEXT,
    final_discharge_date TEXT,
    restitution_owed     INTEGER CHECK (restitution_owed IN (0, 1)),
    money_owed           INTEGER CHECK (money_owed IN (0, 1)),
    -- staff / engine assessment
    eligible             INTEGER CHECK (eligible IN (0, 1)),
    notes                TEXT,
    snapshot_id          INTEGER REFERENCES snapshots(id)
) STRICT;

------------------------------------------------------------
-- 3. CHS VIEWS (column order matches the spreadsheet)
------------------------------------------------------------

CREATE VIEW conviction_sheet AS
SELECT ca.client_id,
       ca.court                 AS "Court",
       ca.case_number           AS "Case number",
       ch.raw_offense_text      AS "Charge",
       ch.degree                AS "Degree",
       ch.restitution_owed      AS "Restitution owed?",
       ch.money_owed            AS "Money owed?",
       ch.disposition_date      AS "Conviction Date",
       ch.sentence              AS "Sentence",
       ch.final_discharge_date  AS "Final Discharge Date",
       ca.judge                 AS "Judge",
       ch.eligible              AS "Eligible",
       ch.notes                 AS "Notes"
FROM charges ch JOIN cases ca ON ca.id = ch.case_id
WHERE ch.outcome = 'convicted'
ORDER BY ca.client_id, ch.disposition_date, ca.case_number, ch.count_number;

CREATE VIEW non_conviction_sheet AS
SELECT ca.client_id,
       ca.court                 AS "Court",
       ca.case_number           AS "Case number",
       ch.raw_offense_text      AS "Charge",
       ch.degree                AS "Degree",
       ch.outcome               AS "Disposition",
       ch.disposition_date      AS "Date of decision",
       ca.judge                 AS "Judge",
       ch.eligible              AS "Eligible",
       ch.notes                 AS "Notes"
FROM charges ch JOIN cases ca ON ca.id = ch.case_id
WHERE ch.outcome IN ('dismissed', 'acquitted', 'ignored', 'other')
ORDER BY ca.client_id, ch.disposition_date, ca.case_number, ch.count_number;

------------------------------------------------------------
-- 4. REVIEW QUEUE: what a paralegal needs to look at
------------------------------------------------------------

CREATE VIEW review_queue AS
SELECT ca.client_id, ch.id AS charge_id, 'unknown_outcome' AS issue,
       ch.disposition_raw AS detail
FROM charges ch JOIN cases ca ON ca.id = ch.case_id
WHERE ch.outcome = 'unknown'
UNION ALL
SELECT ca.client_id, ch.id, 'unknown_degree', ch.raw_offense_text
FROM charges ch JOIN cases ca ON ca.id = ch.case_id
WHERE ch.degree IS NULL OR ch.degree = 'unknown'
UNION ALL
SELECT client_id, NULL, 'pending_case', court || ' ' || case_number
FROM cases WHERE status IN ('pending', 'unknown');

CREATE INDEX idx_cases_client ON cases(client_id);
CREATE INDEX idx_charges_case ON charges(case_id);
