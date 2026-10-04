-- Ohio record sealing / expungement decision support
-- SQLite schema (requires SQLite 3.37+ for STRICT tables)
--
-- Run on EVERY connection:
--   PRAGMA foreign_keys = ON;
--   PRAGMA journal_mode = WAL;
--
-- Dates are stored as ISO-8601 TEXT ('YYYY-MM-DD').

------------------------------------------------------------
-- 1. RULE PARAMETERS (edited by staff, versioned by effective date)
------------------------------------------------------------

CREATE TABLE rulesets (
    id              INTEGER PRIMARY KEY,
    version         TEXT NOT NULL UNIQUE,          -- e.g. '2025-10'
    effective_from  TEXT NOT NULL,
    effective_to    TEXT,                          -- NULL = currently in force
    source_citation TEXT NOT NULL,                 -- e.g. 'R.C. 2953.32, 2953.34'
    status          TEXT NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft', 'in_review', 'published', 'retired')),
    approved_by     TEXT,
    approved_at     TEXT,
    notes           TEXT
) STRICT;

-- One row per statute section/subsection, independent of ruleset.
CREATE TABLE offenses (
    id          INTEGER PRIMARY KEY,
    section     TEXT NOT NULL,                     -- TEXT so '2911.10' keeps its zero
    subsection  TEXT NOT NULL DEFAULT '',          -- '' = whole section
    name        TEXT NOT NULL,
    UNIQUE (section, subsection)
) STRICT;

-- Flags can change between rulesets (e.g. Swatting added to offenses of violence).
CREATE TABLE offense_flags (
    ruleset_id  INTEGER NOT NULL REFERENCES rulesets(id),
    offense_id  INTEGER NOT NULL REFERENCES offenses(id),
    flag        TEXT NOT NULL CHECK (flag IN (
                    'offense_of_violence', 'sexually_oriented', 'traffic',
                    'theft_in_office', 'domestic_violence',
                    'protection_order_violation', 'rc_2921_43')),
    needs_fact_check INTEGER NOT NULL DEFAULT 0     -- 1 = asterisked / extended definition
                    CHECK (needs_fact_check IN (0, 1)),
    note        TEXT,
    PRIMARY KEY (ruleset_id, offense_id, flag)
) STRICT;

CREATE TABLE waiting_periods (
    ruleset_id  INTEGER NOT NULL REFERENCES rulesets(id),
    remedy      TEXT NOT NULL CHECK (remedy IN ('seal', 'expunge')),
    level       TEXT NOT NULL CHECK (level IN (
                    'MM', 'M', 'F4_F5', 'F3', 'registry', 'rc_2921_43')),
    months      INTEGER NOT NULL CHECK (months >= 0),  -- months handles the 6-month case
    measured_from TEXT NOT NULL DEFAULT 'discharge'
                CHECK (measured_from IN ('discharge', 'registry_end')),
    citation    TEXT,
    PRIMARY KEY (ruleset_id, remedy, level)
) STRICT;

------------------------------------------------------------
-- 2. SCRAPED SOURCE DATA (append-only evidence)
------------------------------------------------------------

CREATE TABLE sources (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE,              -- e.g. 'Hamilton County Clerk'
    base_url    TEXT NOT NULL,
    parser_name TEXT NOT NULL                      -- which parser handles this site
) STRICT;

CREATE TABLE snapshots (
    id            INTEGER PRIMARY KEY,
    source_id     INTEGER NOT NULL REFERENCES sources(id),
    url           TEXT NOT NULL,
    retrieved_at  TEXT NOT NULL,
    content_sha256 TEXT NOT NULL,
    raw_content   BLOB NOT NULL,                   -- exactly what the site returned
    parser_version TEXT
) STRICT;

------------------------------------------------------------
-- 3. CLIENTS, CASES, CONVICTIONS
------------------------------------------------------------

CREATE TABLE clients (
    id          INTEGER PRIMARY KEY,
    external_ref TEXT UNIQUE,                      -- your intake/CRM id
    full_name   TEXT NOT NULL,
    date_of_birth TEXT,
    created_at  TEXT NOT NULL DEFAULT (date('now'))
) STRICT;

CREATE TABLE cases (
    id           INTEGER PRIMARY KEY,
    client_id    INTEGER NOT NULL REFERENCES clients(id),
    court        TEXT NOT NULL,
    case_number  TEXT NOT NULL,
    status       TEXT NOT NULL CHECK (status IN ('closed', 'pending', 'unknown')),
    -- criminal vs civil (etc.): civil cases live here + snapshots, not in convictions
    case_category TEXT NOT NULL DEFAULT 'unknown'
                  CHECK (case_category IN ('criminal', 'civil', 'traffic', 'unknown')),
    snapshot_id  INTEGER REFERENCES snapshots(id),
    UNIQUE (court, case_number)
) STRICT;

-- Charge/count rows for criminal (and similar) cases only. Civil dockets must not
-- create rows here. Disposition and statute code are preserved as scraped; degree
-- stays NULL until known (never invent from an ORC code alone).
CREATE TABLE convictions (
    id              INTEGER PRIMARY KEY,
    case_id         INTEGER NOT NULL REFERENCES cases(id),
    count_number    INTEGER,
    raw_offense_text TEXT NOT NULL,                -- as it appeared on the site
    raw_statute_code TEXT,                         -- e.g. '2911-01A1' parsed from raw text
    offense_id      INTEGER REFERENCES offenses(id), -- NULL = not yet mapped -> review
    degree          TEXT CHECK (degree IN (
                        'F1','F2','F3','F4','F5','M1','M2','M3','M4','MM','unknown')),
    disposition_raw TEXT,                          -- e.g. '06/25/2018 - JUDGMENT ENTRY OF ACQUITTAL'
    disposition_date TEXT,                         -- ISO 'YYYY-MM-DD' when parseable
    conviction_date TEXT,                          -- only when a conviction date is known
    was_amended     INTEGER CHECK (was_amended IN (0, 1)),
    snapshot_id     INTEGER REFERENCES snapshots(id)
) STRICT;

------------------------------------------------------------
-- 4. FACTS WITH PROVENANCE (append-only; latest row wins)
-- Anything the rules need that the docket may not show.
------------------------------------------------------------

CREATE TABLE facts (
    id            INTEGER PRIMARY KEY,
    client_id     INTEGER NOT NULL REFERENCES clients(id),
    conviction_id INTEGER REFERENCES convictions(id), -- NULL = client-level fact
    fact_name     TEXT NOT NULL CHECK (fact_name IN (
                      'discharge_date', 'victim_under_13', 'offense_subsection',
                      'registry_subject', 'registry_end_date',
                      'pending_charges_elsewhere')),
    value         TEXT,                            -- NULL allowed when status = 'unknown'
    status        TEXT NOT NULL CHECK (status IN (
                      'scraped', 'staff_confirmed', 'client_reported', 'unknown')),
    source_note   TEXT,                            -- e.g. 'probation dept letter 2024-05-02'
    snapshot_id   INTEGER REFERENCES snapshots(id),
    recorded_by   TEXT NOT NULL,
    recorded_at   TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE VIEW current_facts AS
SELECT f.*
FROM facts f
WHERE f.id = (
    SELECT f2.id FROM facts f2
    WHERE f2.client_id = f.client_id
      AND f2.conviction_id IS f.conviction_id
      AND f2.fact_name = f.fact_name
    ORDER BY f2.recorded_at DESC, f2.id DESC
    LIMIT 1
);

------------------------------------------------------------
-- 5. CLUMPING (convictions a reviewer groups as one for F3 counting)
------------------------------------------------------------

CREATE TABLE clump_groups (
    id          INTEGER PRIMARY KEY,
    client_id   INTEGER NOT NULL REFERENCES clients(id),
    basis       TEXT NOT NULL CHECK (basis IN (
                    'same_act_or_time',             -- counted as one, no discretion
                    'same_proceeding_3_months')),   -- court may refuse -> evaluate both ways
    note        TEXT,
    created_by  TEXT NOT NULL
) STRICT;

CREATE TABLE clump_members (
    clump_group_id INTEGER NOT NULL REFERENCES clump_groups(id),
    conviction_id  INTEGER NOT NULL REFERENCES convictions(id),
    PRIMARY KEY (clump_group_id, conviction_id)
) STRICT;

------------------------------------------------------------
-- 6. EVALUATIONS (every model run, reproducible)
------------------------------------------------------------

CREATE TABLE evaluations (
    id              INTEGER PRIMARY KEY,
    client_id       INTEGER NOT NULL REFERENCES clients(id),
    ruleset_id      INTEGER NOT NULL REFERENCES rulesets(id),
    engine_version  TEXT NOT NULL,                 -- Catala build / git commit
    as_of_date      TEXT NOT NULL,                 -- date eligibility was computed for
    input_json      TEXT NOT NULL,                 -- exact facts passed to Catala
    input_sha256    TEXT NOT NULL,
    run_at          TEXT NOT NULL DEFAULT (datetime('now')),
    run_by          TEXT NOT NULL
) STRICT;

CREATE TABLE evaluation_results (
    evaluation_id   INTEGER NOT NULL REFERENCES evaluations(id),
    conviction_id   INTEGER NOT NULL REFERENCES convictions(id),
    remedy          TEXT NOT NULL CHECK (remedy IN ('seal', 'expunge')),
    scenario        TEXT NOT NULL DEFAULT 'default'
                    CHECK (scenario IN ('default', 'clumped', 'not_clumped')),
    outcome         TEXT NOT NULL CHECK (outcome IN (
                        'likely_eligible', 'likely_ineligible', 'needs_review')),
    earliest_date   TEXT,
    reasons_json    TEXT NOT NULL,                 -- rule ids + citations that fired
    PRIMARY KEY (evaluation_id, conviction_id, remedy, scenario)
) STRICT;

------------------------------------------------------------
-- 7. REVIEW QUEUE: what a paralegal needs to look at
------------------------------------------------------------

CREATE VIEW review_queue AS
SELECT c.client_id, cv.id AS conviction_id, 'unmapped_offense' AS issue,
       cv.raw_offense_text AS detail
FROM convictions cv JOIN cases c ON c.id = cv.case_id
WHERE cv.offense_id IS NULL
UNION ALL
SELECT c.client_id, cv.id, 'unknown_degree', cv.raw_offense_text
FROM convictions cv JOIN cases c ON c.id = cv.case_id
WHERE cv.degree IS NULL OR cv.degree = 'unknown'
UNION ALL
SELECT client_id, conviction_id, 'unknown_fact:' || fact_name, source_note
FROM current_facts
WHERE status = 'unknown'
UNION ALL
SELECT client_id, NULL, 'pending_case', court || ' ' || case_number
FROM cases WHERE status IN ('pending', 'unknown');

CREATE INDEX idx_cases_client ON cases(client_id);
CREATE INDEX idx_convictions_case ON convictions(case_id);
CREATE INDEX idx_facts_lookup ON facts(client_id, conviction_id, fact_name, recorded_at);
