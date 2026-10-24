# Eligibility engine: what still needs legal validation

The engine runs and is tested, but the ruleset it runs against is
`status = 'in_review'` with no recorded attorney approval. Until that changes,
every answer the UI shows is labelled provisional, and
`OJPC_REQUIRE_PUBLISHED_RULESET=1` refuses to produce answers at all.

Promoting the ruleset to `published` is the gate. This file is the list of what
has to be settled first.

## How the pieces relate

| Artifact | Role |
|---|---|
| `src/Decision_Logic/ohio_record_eligibility.catala_en` | Normative legal spec. When it and the code disagree, the code is the bug. |
| `src/eligibility/rules.py` | Python mirror of the spec, 1:1 on predicate names. |
| `src/eligibility/seed/ruleset_2025_10.json` | The offence classifications and waiting periods, versioned. Staff edit this when the law changes. |
| `tests/test_eligibility_rules.py` | Unit tests of the rules. |
| `tests/golden/` | Attorney-confirmed case outcomes. Still empty. |

The seed JSON is the audit trail: when a statute changes, its git diff shows
exactly which classifications and periods moved, and the golden suite then
shows which cases that affected.

## Blocking questions

### 1. Are the offence flag lists complete?

An offence listed in the ruleset with an empty `flags` object is a positive
statement that it carries no R.C. 2953.32(A)(1) exclusion. **21 offences are
currently marked `needs_legal_validation: true`** on exactly that basis
(theft, drug possession, forgery, criminal trespass and similar). Each needs
checking against R.C. 2901.01(A)(9) and R.C. 2950.01.

A statute **absent** from the list is reported as `needs_review`, never assumed
unflagged. That is the safe default, but it also means the tool stays silent on
any offence nobody has classified. Coverage of the statutes OJPC actually sees
is what makes the tool useful.

### 2. The eight dual-flagged statutes

Eight statutes carry both `offense_of_violence` and `sexually_oriented`:

| Statute | Offence | `needs_fact_check` |
|---|---|---|
| 2903.01 | Aggravated murder | 1 |
| 2903.02 | Murder | 1 |
| 2903.11 | Felonious assault | 1 |
| 2905.01 | Kidnapping | 1 |
| 2905.32 | Trafficking in persons | 1 |
| 2907.02 | Rape | 0 |
| 2907.03 | Sexual battery | 0 |
| 2907.05 | Gross sexual imposition | 0 |

This matters because the spec defines

```
violence_excluded = is_felony_offense_of_violence AND NOT is_sexually_oriented
```

so dual membership routes the charge to the registry branch instead of the
violence branch. Confirm each pair. A wrong pairing here flips a verdict.

`needs_fact_check: 1` means the sexually-oriented character turns on case facts
(sexual motivation, victim age) rather than the statute alone. **12 statutes**
carry that marker in total: the five above plus `2903.03`, `2903.04`,
`2903.211`, `2905.02`, `2905.03`, `2905.05`, `2919.22`. Every one of them is
currently unanswerable — see the next item.

### 3. There is no fact for sexual motivation

`facts.fact_name` is a CHECK enum of `victim_under_13`, `offense_subsection`,
`registry_subject`, `registry_end_date`, `pending_charges_elsewhere`. None of
these records *whether the felony had sexual motivation*, which is what
`needs_fact_check: 1` requires a human to supply.

Consequence today: any charge on a `needs_fact_check` statute is permanently
`needs_review` — a reviewer cannot answer the question even if they know it.
Fixing this means adding a fact name to `rules_schema.sql`, so it is a schema
change and needs Bojan's sign-off alongside the legal answer.

### 4. Does outstanding restitution bar discharge?

`charges.restitution_owed` exists and the engine deliberately does **not** read
it. The spec models only "a fine or fee that is a penalty for the conviction",
and the OJPC handout notes court costs are not part of a sentence. Whether
restitution sits on the sentence side is unresolved, so reading it would be
inventing law. `src/eligibility/loader.py` says so at the SELECT.

### 5. Third-degree felony counting

The engine uses **two or more** felonies after the clumping rule, per
R.C. 2953.32(A)(1)(i) and the spec's own predicate name. The earlier draft used
three. Confirm the threshold.

Where a `same_proceeding_3_months` clump group exists, the court may decline to
apply it, so the engine reports **both** outcomes (`clumped` and
`not_clumped`) rather than picking one. `same_act_or_time` groups are treated as
mandatory. Confirm that split.

### 6. Open questions the spec declines to answer

Carried over from `ohio_record_eligibility.catala_en` and still open:

- Post-2023 effective-date and transition rules.
- Whether a pre-2023 "expungement" order permits a new application.
- Certificates of qualification for employment and their interaction.
- Whether pending charges in another state or in federal court count.
- Rehabilitation factors and the public-interest balancing standard.
- Municipal-ordinance similarity for the named traffic chapters. The engine
  currently sets `is_substantially_similar_municipal_ordinance = False`, since
  the scraper cannot judge similarity.

## What the engine will never do

Unknown facts are never coerced to `False`. A charge with a missing degree,
missing discharge date or unresolved fact returns `needs_review` with the
unresolved fields named, not `likely_ineligible`. A data-collection failure must
never present as a legal conclusion — that is the property most of the unit
tests exist to protect.

Non-convictions (`dismissed`, `acquitted`, `ignored`, `unknown`) are out of
scope: R.C. 2953.32 governs convictions, and sealing a dismissal runs under a
different section.
