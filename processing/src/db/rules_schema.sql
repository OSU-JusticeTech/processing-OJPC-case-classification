-- Rules engine / evaluation schema (NOT applied by default).
--
-- Layered on top of schema.sql once the eligibility engine exists. Apply with
-- db.apply_rules_schema(connection) after the core schema is in place.
-- Everything here references core tables; nothing in the core references these.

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
    -- The degree the statute itself fixes. Degree sets both the (A)(1)
    -- exclusions and the (B)(1) waiting period, but the docket often prints
    -- only an ORC code with no F/M token. The scraper is right to refuse to
    -- infer one; this is where that inference belongs instead, as reviewable
    -- data with a citation.
    --   'varies'       statute turns on value, priors, or circumstances
    --                  (theft, robbery by subsection). Never derive one.
    --   'unclassified' statute carries no degree (murder, R.C. 2929.02).
    --   NULL           not yet classified; behaves as today.
    degree      TEXT CHECK (degree IN (
                    'F1', 'F2', 'F3', 'F4', 'F5',
                    'M1', 'M2', 'M3', 'M4', 'MM',
                    'unclassified', 'varies')),
    degree_citation TEXT,                          -- the division that sets it
    -- Why a 'varies' statute varies: the fact the division turns on, e.g.
    -- property value, victim's occupation, a prior conviction. This is the
    -- actionable half of the research. Knowing a degree cannot be derived is
    -- only useful alongside what a reviewer would have to go and find out, and
    -- most of Title 29 derives degree from case facts rather than fixing one.
    degree_note TEXT,
    UNIQUE (section, subsection)
) STRICT;

-- Which statute a scraped charge maps to. Absent row = not yet mapped -> review.
CREATE TABLE charge_offenses (
    charge_id   INTEGER PRIMARY KEY REFERENCES charges(id) ON DELETE CASCADE,
    offense_id  INTEGER NOT NULL REFERENCES offenses(id)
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

-- The degree one ruleset assigns a statute, where it departs from the shared
-- offenses.degree above.
--
-- Two reasons this is not just a column on `offenses`. First, a degree can
-- genuinely change between rulesets: the legislature re-grades offences, which
-- is already why flags are per-ruleset. Second, and the reason it exists now,
-- `offenses` rows are shared by every ruleset, so writing a draft's edit there
-- would change the degree the live ruleset uses the moment someone typed into
-- a draft. A draft must not be able to move an answer an attorney is reading.
--
-- Only drafts carry rows today. eligibility.rules_admin.export_seed is what
-- consumes them, writing them into the seed JSON that gets committed; a reseed
-- then lands them on `offenses` in the ordinary way.
CREATE TABLE ruleset_offense_degrees (
    ruleset_id  INTEGER NOT NULL REFERENCES rulesets(id),
    offense_id  INTEGER NOT NULL REFERENCES offenses(id),
    degree      TEXT CHECK (degree IN (
                    'F1', 'F2', 'F3', 'F4', 'F5',
                    'M1', 'M2', 'M3', 'M4', 'MM',
                    'unclassified', 'varies')),
    degree_citation TEXT,
    degree_note TEXT,
    edited_by   TEXT NOT NULL,
    edited_at   TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (ruleset_id, offense_id)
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
-- 2. FACTS WITH PROVENANCE (append-only; latest row wins)
-- Anything the rules need that the docket and CHS columns do not cover.
------------------------------------------------------------

CREATE TABLE facts (
    id            INTEGER PRIMARY KEY,
    client_id     INTEGER NOT NULL REFERENCES clients(id),
    charge_id     INTEGER REFERENCES charges(id),  -- NULL = client-level fact
    -- 'degree' and 'sexual_motivation' are the two findings the law team
    -- confirmed an attorney may supply from the court record rather than the
    -- tool reconstructing them: the degree is already fixed by the judgment of
    -- conviction, and R.C. 2950.01 turns on whether the judgment, plea or
    -- verdict establishes sexual motivation or a qualifying victim age. Both
    -- are readings of a document, not evaluations of disputed conduct.
    --
    -- 'offense_subsection' was removed, never having been written or read. It
    -- was meant for the one statute where a subsection alone fixes the degree
    -- (R.C. 2911.02(B): robbery under (A)(1) or (A)(2) is F2, (A)(3) is F3),
    -- but the ruleset already carries a row per robbery subsection, so a
    -- docket coded 2911-02A3 resolves to F3 through statute mapping with no
    -- fact involved. A docket that omits the subsection now asks for 'degree'
    -- instead, which is the answer the reviewer actually has.
    --
    -- The last three came from the law team's review of the decision diagram
    -- and are all attorney findings, not paralegal data entry:
    --   'traffic_exception'            R.C. 2953.16(B). A charge caught by
    --                                  (A)(1)(a) is not barred until this is
    --                                  ruled out.
    --   'municipal_dv_similarity'      Whether a municipal ordinance is
    --                                  substantially similar to R.C. 2919.25,
    --                                  for (A)(1)(g).
    --   'same_act_other_disposition'   Whether the same act also produced a
    --                                  different disposition on another count,
    --                                  which under R.C. 2953.61 blocks all of
    --                                  them until all can be sealed.
    -- 'no_bill_report_date' starts the two-year wait in R.C. 2953.33(A)(2).
    fact_name     TEXT NOT NULL CHECK (fact_name IN (
                      'victim_under_13', 'registry_subject',
                      'registry_end_date', 'pending_charges_elsewhere',
                      'degree', 'sexual_motivation',
                      'traffic_exception', 'municipal_dv_similarity',
                      'same_act_other_disposition',
                      'no_bill_report_date')),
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
      AND f2.charge_id IS f.charge_id
      AND f2.fact_name = f.fact_name
    ORDER BY f2.recorded_at DESC, f2.id DESC
    LIMIT 1
);

------------------------------------------------------------
-- 3. CLUMPING (charges a reviewer groups as one for F3 counting)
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
    charge_id      INTEGER NOT NULL REFERENCES charges(id),
    PRIMARY KEY (clump_group_id, charge_id)
) STRICT;

------------------------------------------------------------
-- 4. EVALUATIONS (every model run, reproducible)
------------------------------------------------------------

CREATE TABLE evaluations (
    id              INTEGER PRIMARY KEY,
    client_id       INTEGER NOT NULL REFERENCES clients(id),
    ruleset_id      INTEGER NOT NULL REFERENCES rulesets(id),
    engine_version  TEXT NOT NULL,                 -- Catala build / git commit
    as_of_date      TEXT NOT NULL,                 -- date eligibility was computed for
    input_json      TEXT NOT NULL,                 -- exact facts passed to the engine
    input_sha256    TEXT NOT NULL,
    run_at          TEXT NOT NULL DEFAULT (datetime('now')),
    run_by          TEXT NOT NULL
) STRICT;

CREATE TABLE evaluation_results (
    evaluation_id   INTEGER NOT NULL REFERENCES evaluations(id),
    charge_id       INTEGER NOT NULL REFERENCES charges(id),
    remedy          TEXT NOT NULL CHECK (remedy IN ('seal', 'expunge')),
    scenario        TEXT NOT NULL DEFAULT 'default'
                    CHECK (scenario IN ('default', 'clumped', 'not_clumped')),
    outcome         TEXT NOT NULL CHECK (outcome IN (
                        'likely_eligible', 'likely_ineligible', 'needs_review')),
    earliest_date   TEXT,
    reasons_json    TEXT NOT NULL,                 -- rule ids + citations that fired
    PRIMARY KEY (evaluation_id, charge_id, remedy, scenario)
) STRICT;

CREATE INDEX idx_facts_lookup ON facts(client_id, charge_id, fact_name, recorded_at);

------------------------------------------------------------
-- 5. LAWYER ELIGIBILITY OVERRIDES (append-only)
--
-- A manual attorney outcome for one charge+remedy+scenario. The engine result
-- is never deleted: each set/clear is a new row, and the latest row wins.
-- input_sha256_at_override lets the UI flag when case facts changed after the
-- override was recorded so a stale manual outcome is not presented as current.
--
-- engine_reasons_json holds the engine's reasoning at the moment it was
-- overruled: the conditions it evaluated, their statuses and citations, and the
-- earliest date it had computed. Snapshotted rather than pointed at by
-- evaluation_id, because the override route evaluates with persist=False so
-- there is no evaluation row to reference, and a later re-run must not be able
-- to change what the record says the attorney disagreed with. It is the "what
-- did the tool say" half of the audit trail; `reason` is the "why the attorney
-- disagreed" half, and a determination that cannot show both is not reviewable.
--
-- overridden_by_account is the verified Microsoft identity, tenant:object ID.
-- overridden_by is the name that account carried, for a reader. NULL on rows
-- written before sign-in existed, when the name was whatever the caller sent.
--
-- Column comments are kept out here on purpose. SQLite's ALTER TABLE DROP
-- COLUMN rewrites the stored DDL, and a comment sitting between the last two
-- columns becomes a dangling trailer once the final column goes, which older
-- SQLite rejects with "incomplete input".
------------------------------------------------------------

CREATE TABLE eligibility_overrides (
    id                      INTEGER PRIMARY KEY,
    charge_id               INTEGER NOT NULL REFERENCES charges(id),
    remedy                  TEXT NOT NULL CHECK (remedy IN ('seal', 'expunge')),
    scenario                TEXT NOT NULL DEFAULT 'default'
                            CHECK (scenario IN ('default', 'clumped', 'not_clumped')),
    action                  TEXT NOT NULL CHECK (action IN ('set', 'clear')),
    overridden_outcome      TEXT CHECK (
                                overridden_outcome IS NULL
                                OR overridden_outcome IN (
                                    'likely_eligible',
                                    'likely_ineligible',
                                    'needs_review'
                                )
                            ),
    reason                  TEXT NOT NULL,
    overridden_by           TEXT NOT NULL,
    recorded_at             TEXT NOT NULL DEFAULT (datetime('now')),
    engine_outcome          TEXT NOT NULL CHECK (engine_outcome IN (
                                'likely_eligible',
                                'likely_ineligible',
                                'needs_review'
                            )),
    input_sha256_at_override TEXT,
    engine_reasons_json     TEXT,
    overridden_by_account   TEXT
) STRICT;

CREATE INDEX idx_eligibility_overrides_lookup
    ON eligibility_overrides(charge_id, remedy, scenario, recorded_at);

------------------------------------------------------------
-- 6. RULE CHANGE REQUESTS (append-only, apart from live_at)
--
-- Somebody says one rule looks wrong. Until it is reviewed, every result that
-- goes through that rule is held. See eligibility/rule_requests.py.
--
-- rule_snapshot is what the rule said when the request was made. An accepted
-- request ends when the live ruleset says something else, and live_at records
-- when that was noticed. live_after_evaluation_id is the last assessment made
-- before then, so an older one is not exported as though it used the new rule.
--
-- Reviews are rows of their own because a decision can be reversed, and the
-- record has to show both. The latest one counts.
------------------------------------------------------------

CREATE TABLE rule_change_requests (
    id                      INTEGER PRIMARY KEY,
    ruleset_id              INTEGER NOT NULL REFERENCES rulesets(id),
    target_kind             TEXT NOT NULL
                            CHECK (target_kind IN ('offense', 'waiting_period')),
    offense_id              INTEGER REFERENCES offenses(id),
    remedy                  TEXT CHECK (remedy IN ('seal', 'expunge')),
    level                   TEXT,
    rule_snapshot           TEXT NOT NULL,
    description             TEXT NOT NULL,
    requested_by            TEXT NOT NULL,
    requested_by_account    TEXT NOT NULL,
    requested_at            TEXT NOT NULL DEFAULT (datetime('now')),
    live_at                 TEXT,
    live_after_evaluation_id INTEGER,
    CHECK ((target_kind = 'offense' AND offense_id IS NOT NULL)
        OR (target_kind = 'waiting_period'
            AND remedy IS NOT NULL AND level IS NOT NULL))
) STRICT;

CREATE TABLE rule_change_reviews (
    id                      INTEGER PRIMARY KEY,
    request_id              INTEGER NOT NULL REFERENCES rule_change_requests(id),
    decision                TEXT NOT NULL CHECK (decision IN ('accept', 'reject')),
    note                    TEXT NOT NULL,
    reviewed_by             TEXT NOT NULL,
    reviewed_by_account     TEXT NOT NULL,
    reviewed_at             TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
