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
| `ORC Ann. 2953.32/.33/.34.Pdf` | The statutory text, current through File 102 of the 136th General Assembly. |
| `OJPC_Questions_Partially Answered.docx` | OJPC's written answers. Authoritative over the client handout. |
| `tests/test_eligibility_rules.py` | Unit tests of the rules. |
| `tests/golden/` | Attorney-confirmed case outcomes. Still empty. |

The seed JSON is the audit trail: when a statute changes, its git diff shows
exactly which classifications and periods moved, and the golden suite then
shows which cases that affected.

## Degree is now read for every statute in the ruleset

All 96 offence rows have been read against the current text on codes.ohio.gov,
with the division that sets the degree recorded in `offenses.degree_citation`
and, where the degree is derived, the deciding fact in `offenses.degree_note`.

| Result | Rows |
|---|---|
| A fixed degree the engine can use | 15 |
| `varies` — statute derives degree from case facts | 74 |
| `unclassified` — statute carries no degree | 2 |
| Unreadable (repealed section) | 1 |

**The headline is that `varies` dominates, 74 rows against 15.** Most of Title 29
does not fix a degree; it derives one from property value, the victim's
occupation, a prior conviction, or drug quantity. So classifying offences was
never going to make the engine decide on its own, and the useful output is not
the degree but **which fact a reviewer has to go and find**. That is what
`degree_note` holds, and it is what reaches the reviewer: a charge on a
`varies` statute now reports `degree_source='ruleset_varies'` and its `degree`
gap names the deciding fact instead of only saying a degree is missing.

`degree_source` distinguishes four states, and the distinction is the point:
`docket` (the court printed it), `ruleset` (taken from the statute),
`ruleset_unclassified` (the statute fixes none), `ruleset_varies` (read, and it
derives). `None` means nobody has read it, which is now true of one row only.

Two data errors surfaced during the read and are worth separate attention:

1. **`2903.18` carried the wrong name.** The row paired section 2903.18 with
   "Failure to provide for a functionally impaired person". 2903.18 is
   strangulation, effective 2023-04-04; the named offence is 2903.16. The name
   was corrected to match the number, because the number is what a scraped
   charge maps on, and a charge coded 2903.18 was landing on a row labelled as
   a different offence. **Open:** whether 2903.16 should also be a row.
2. **`2907.12` is repealed.** codes.ohio.gov returns no such section, and
   R.C. 2907.06 refers to "former 2907.12". The row is kept, because a
   conviction under the former section can still sit on an old record, but no
   current text assigns it a degree so it stays unclassified and any charge on
   it goes to review. **Open:** what degree it carried, and whether to keep it.

What still needs a lawyer here is validation rather than research: the division
cites on the 15 fixed degrees, since a wrong one flips a verdict, and whether
the deciding fact recorded for each `varies` statute is the one that actually
governs in practice.

## Four offence-of-violence flags the statute does not authorise

Found by the golden suite, 2026-10-28. R.C. 2953.32(A)(1)(b) excludes a felony
offence of violence, and R.C. 2901.01(A)(9)(a) is the closed list it means.
Transcribed from codes.ohio.gov (effective 2023-10-03, HB 33 of the 135th GA),
it names 35 sections. The ruleset flags **four sections that are not in it**:

| Section | Offence | Effect of the wrong flag |
|---|---|---|
| 2903.34 | Patient abuse | F4, or F3 with a prior. Wrongly barred. |
| 2907.12 | Repealed | No current text to check. See the repealed-section note. |
| 2911.12 | Burglary | Only (A)(3) is affected: (A)(1) and (A)(2) are F2 and barred by (A)(1)(f) anyway. |
| 2919.22 | Endangering children | (B)(2)-(B)(4) are felonies, so the flag decides those. |

Nothing is flagged in the other direction: every one of the 35 enumerated
sections does carry the flag, so no bar is being missed. The error is only
over-barring, which is still the worse direction for a client, because the
tool reports a permanent bar where the statute imposes none.

**The flags have not been removed, deliberately.** Removing one asserts the
opposite, that the offence is *not* one of violence, and R.C. 2901.01(A)(9)(c)
can still catch any of these on the facts of the case: any non-traffic offence
committed purposely or knowingly involving physical harm or a risk of serious
physical harm. Burglary of an occupied structure, patient abuse and child
endangering causing serious harm are each plausible there. So the honest
engine answer is `needs_review`, not `False`, and reaching it means teaching
the loader to respect `needs_fact_check` on `offense_of_violence` the way it
already does on `sexually_oriented`. That is a legal-rule change and needs the
law students and OJPC, not a unilateral edit.

`tests/test_ruleset_against_statute.py` holds the enumeration and the four
known exceptions, so no fifth can be added without the test failing. The set
is only allowed to shrink.

**For the law students:** confirm the four against R.C. 2901.01(A)(9)(a), and
say for each whether (A)(9)(c) is expected to reach it in practice. If it is,
these become `needs_fact_check` and we add the question to the intake screen.
If it is not, the flag comes off.

## An unresolved bar used to disappear behind a running clock

Also found by the golden suite, same date, and now fixed. `_evaluate_remedy`
returned `likely_ineligible` with only the blocking reasons attached, dropping
every unresolved exclusion. So where a waiting period had not elapsed, an open
legal question was reported on one remedy and silently vanished on the other.

G-010 is the case: a third-degree felony on a record with exactly two
felonies, where the two readings of (A)(1)(h) diverge. Sealing reported the
divergence, because its clock had run. Expungement reported only "runs until
2028-01-15" and never mentioned that the charge might be barred outright, so
the date read as a promise the statute has not made. The verdict was right,
the explanation was not, and the explanation is the part an attorney checks.

## Blocking questions

### 1. Offence classification — verified by exhaustion, one question left

Every statute-**identity** exclusion in R.C. 2953.32 names a finite set:

| Provision | Set |
|---|---|
| (A)(1)(a) | Chapters 4506, 4507, 4510, 4511, 4549 |
| (A)(1)(b) | the R.C. 2901.01(A)(9)(a) enumeration |
| (A)(1)(c) | the R.C. 2950.01(A) enumeration |
| (A)(1)(e) | R.C. 2921.41 |
| (A)(1)(g), (A)(2)(a) | R.C. 2919.25 |
| (A)(2)(b) | R.C. 2919.27 |
| (B)(1)(a)(iii) | R.C. 2921.43 |

The remaining provisions turn on degree, counts, or case facts, not on which
statute it is. So the 21 offences carrying an empty `flags` object were checked
against all of the above and none is caught, except 4511.19, which is in
Chapter 4511 and now carries the `traffic` flag explicitly. `needs_legal_validation`
is therefore clear across the ruleset.

**The one question that survives is not per-statute.** R.C. 2901.01(A)(9)(c)
also makes an offence of violence out of *any* non-traffic offence under a law
of this state "committed purposely or knowingly, and involving physical harm to
persons or a risk of serious physical harm to persons", and (A)(9)(b) and (d)
reach equivalent municipal and out-of-state offences and attempt, conspiracy
and complicity. Those turn on the facts of the case, so no flag can represent
them, and the engine will not catch them. That is one cross-cutting legal
question rather than 21 individual ones.

A statute **absent** from the list is still reported as `needs_review`, never
assumed unflagged. Coverage of the statutes OJPC actually sees is what makes
the tool useful.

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
(sexual motivation, victim age) rather than the statute alone. OJPC's answer to
question 4 gives the R.C. 2950.01 extended-definition offences, and the seed now
matches it exactly — **eight** statutes:

`2903.01`, `2903.02`, `2903.04(A)`, `2903.11`, `2905.01`, `2905.32`, `2907.04`,
`2907.09`.

Six statutes previously carried the marker on the handout's authority alone and
are **not** in OJPC's list: `2903.03(B)`, `2903.211(A3)`, `2905.02(B)`,
`2905.03(B)`, `2905.05(B)`, `2919.22(B5)`. Their `needs_fact_check` is now 0 and
each is marked `needs_legal_validation` — the engine asserts neither that they
are fact-dependent nor that they are settled. Confirm against the statute.

OJPC also resolved the 2903.04 subsection question: R.C. 2901.01 covers **all**
of 2903.04 as an offence of violence and is not limited to subsection (A), but
only **2903.04(A)** can be a sexually oriented offence, and only where the
underlying felony had sexual motivation. The seed reflects this — the
whole-section row carries only `offense_of_violence`.

Every statute marked `needs_fact_check: 1` is currently unanswerable — see the
next item.

### 3. There is no fact for sexual motivation

`facts.fact_name` is a CHECK enum of `victim_under_13`, `offense_subsection`,
`registry_subject`, `registry_end_date`, `pending_charges_elsewhere`. None of
these records *whether the felony had sexual motivation*, which is what
`needs_fact_check: 1` requires a human to supply.

Consequence today: any charge on a `needs_fact_check` statute is permanently
`needs_review` — a reviewer cannot answer the question even if they know it.
Fixing this means adding a fact name to `rules_schema.sql`, so it is a schema
change and needs Bojan's sign-off alongside the legal answer.

### 4. Fines, fees, costs and restitution — no statutory basis for a bar

**R.C. 2953.32 never mentions fines, fees, costs or restitution as an
eligibility condition.** Its only fee reference is the fifty-dollar
application fee, and the grant conditions in division (D)(2) do not include
one. What an outstanding sentence obligation bears on is whether "final
discharge" has occurred at all — and that term is undefined in both
R.C. 2953.31 and R.C. 2953.32.

The engine therefore reports an outstanding sentence-related fine or fee as
**final discharge not established** (review required), not as a statutory bar,
and withholds the computed earliest date, since a date measured from a
discharge that may not have happened would read as authoritative. Earlier
behaviour was to report a bar citing (B)(1) and still print the date.

OJPC's questions 11 and 12 are the same issue from their side and remain
unanswered: where the fine/cost line sits, and whether a case can be
discharged with court costs outstanding.

Still open, and OJPC's questions 11 and 12 are the same issue from their side:
where the line sits between a fine or fee that is a "penalty for the
conviction" and a court cost, and whether a case can be discharged with court
costs outstanding. Both are unanswered in
`OJPC_Questions_Partially Answered.docx`.

`charges.restitution_owed` exists and the engine deliberately does **not**
read it, for the same reason: whether outstanding restitution sits on the
sentence side is unresolved. `src/eligibility/loader.py` says so at the SELECT.

### 5. Third-degree felony counting — the engine deliberately does not decide

R.C. 2953.32(A)(1)(h) reads:

> Convictions of a felony of the third degree if the offender has more than one
> other conviction of any felony or, if the person has exactly two convictions
> of a felony of the third degree, has more convictions in total than those two
> third degree felony convictions and two misdemeanor convictions.

OJPC's answer to question 2: *"This seemingly contradictory language was not
written by OJPC for the handout; it is taken directly from the statute ... We
don't know exactly what to make of it, either, and neither do other
practitioners we've spoken with."*

So the engine does not pick a reading. It answers only where the candidate
readings agree, and returns **review required**, stating both, where they
diverge:

| Felonies after (A)(3) grouping | Result |
|---|---|
| 1 (no other felony) | No bar — both readings agree |
| 2 | **Review required** — the literal text needs "more than one *other*" felony; a broader reading in circulation counts any two |
| 3 or more | Barred — both readings agree |

The second clause is implemented separately: exactly two third-degree felony
convictions plus more than four convictions in total.

Where a `same_proceeding_3_months` group exists the court may decline to apply
it, so the engine reports both the grouped and ungrouped outcomes rather than
picking one. `same_act_or_time` groups are mandatory under (A)(3)(a). Confirm
that split.

Still open: when (A)(3) grouping merges charges of different degrees into "one
conviction", the statute does not say which degree that conviction takes. The
engine treats a merged unit as a felony if any member is a felony, and as
third-degree if any member is third-degree. (A)(3)(b) also limits discretionary
grouping to "two or three convictions"; the engine does not enforce that cap,
since the reviewer builds the group.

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

## Resolved against the statutory text

**Felony expungement is derived, not flat.** R.C. 2953.32(B)(1)(b)(iii):
"If the offense is a felony, at the expiration of ten years after the time
specified in division (B)(1)(a) of this section at which the person may file an
application for sealing with respect to that felony offense."

So felony expungement is the charge's own sealing date plus ten years, which
carries the R.C. 2921.43 seven-year rule and the Chapter 2950 clock forward
into expungement. OJPC's answer 9 says the same thing — "Felony: 10 years after
the time when the person became eligible to apply for sealing of that felony" —
and their "do not apply the special 7-year rule" means do not use seven years
*as* the expungement period, which this does not. There is no conflict; an
earlier reading of their answer as mandating flat periods was wrong.

| Case | Sealing | Expungement |
|---|---|---|
| F4/F5 plain | 1 year | 11 years |
| F3 plain | 3 years | 13 years |
| F5, record includes 2921.43 | 7 years | **17 years** |
| F5, registry-subject | 5 years after requirements end | **15 years after** |

Misdemeanours stay flat under (B)(1)(b)(i) and (ii). The ten-year offset is
derived from the configured sealing/expungement pair rather than hardcoded, so
it remains a property of the ruleset.

**"Eligible offender" is no longer a separate gate.** R.C. 2953.32(B)(1) opens
"an eligible offender may apply", but the term is not defined in R.C. 2953.31
as amended effective 2023-10-03. The old conviction caps now live in
R.C. 2953.32(A)(1)(h), which the engine implements. No missing gate.

**Division (D) is the court's checklist, and most of it is correctly out of
scope.** (D)(1)(a) prohibited-conviction and timing, and (D)(1)(b) pending
proceedings, are modelled. (D)(1)(c) rehabilitation, (d) prosecutor objection,
(e) and (g) victim objection and statement, and (f) the balancing against the
government's needs are judicial and procedural determinations the engine should
not attempt. (D)(1)(i) is the public-interest clumping decision, which the
engine surfaces as the two-scenario output rather than resolving.

## Settled by OJPC's written answers

These were open and are now closed, with the engine matching:

| Question | Answer | Engine |
|---|---|---|
| 1 | DV M1/M2 barred (A)(1)(g); M3/M4 sealing-only (A)(2)(a) | matches |
| 3 | Traffic chapters 4506/4507/4510/4511/4549 only; **4513 is eligible** | matches |
| 5 | Under-13 turns on the facts of the case, not an offence list | matches |
| 6 | Only two sealing-only categories exist | matches |
| 7 | Waiting periods run **per conviction**, from that conviction's own final discharge | matches |
| 8 | The handout's "seal" in the expungement column was a typo; F3 expungement is 13 years | matches |
| 9 | The R.C. 2921.43 seven-year rule is **sealing only**; apply ordinary offence-level periods to expungement | matches |
| 10 | Chapter 2950 five-year period is **sealing only** | fixed — the `expunge`/`registry` row was removed |

Question 9 leaves one tension unresolved. R.C. 2953.32(B)(1)(b)(iii) sets felony
expungement at "ten years after the time specified in division (B)(1)(a)",
which would push felony expungement to 17 years on a record containing a
2921.43 conviction. OJPC instead says to apply the ordinary offence-level
period. The engine follows OJPC. Worth putting back to them explicitly.

Note also that R.C. 2921.43 is itself a first-degree misdemeanour, so it never
reaches the felony rule on its own account.

## Still unanswered by OJPC

Questions 11-20 in `OJPC_Questions_Partially Answered.docx`: the fine/court-cost
line, discharge with costs outstanding, the public-interest standard for
refusing to group convictions, whether grouping reaches counts beyond the
third-degree felony limit, whether pending charges include other states and
federal court, rehabilitation and balancing factors, which bill made the 2023
changes and its effective date, whether eligibility is assessed under current
law or the law at conviction, pre-2023 "expungements", and certificates of
qualification.

Question 14 is answerable from the text: (A)(3) opens "For purposes of division
(A)(1)(h) of this section", so the grouping rule is confined to the
third-degree felony limit. The engine applies it only there.

## Waiting period precedence

R.C. 2953.32(B)(1)(a) sets **one** period, not several to be combined. (i) and
(ii) each open "Except as otherwise provided in division (B)(1)(a)(iv)", so the
Chapter 2950 period **replaces** the ordinary one rather than running alongside
it, and OJPC's answer 10 reads it the same way: the registry rule "applies only
to people on the sex offense registry - none of the other rules apply". Taking
the later of the two, as an earlier draft did, told an applicant to wait when
the statute had already made them eligible.

(v) carries no such carve-out, so a minor misdemeanour keeps its six months.
(iii) displaces (i) and (ii) through their "so long as none of the offenses is
a violation of section 2921.43" provisos.

Nothing in the section says which of (iii) and (iv) governs when **both** could
apply, so the engine reports that combination as unresolved rather than picking
the later date.

## The gap extraction cannot close

**R.C. 2953.33 is a separate section with different rules.** It governs not
guilty findings, dismissals, grand jury no bills and pardons — all of which the
scraper collects and the `non_conviction_sheet` view already exposes. The
engine currently returns "out of scope" for every one of them. Implementing it
is a scope decision, not a small fix, because the rules genuinely differ:

- Sealing after a not-guilty finding or dismissal may be applied for **at any
  time**; there is no waiting period and no offence-based exclusion list.
- A no bill requires **two years** from the grand jury report.
- Expungement is restricted by (C)(1), which is close to 2953.32(A)(1) but not
  the same: **R.C. 2919.25 and 2919.27 are fully excluded rather than
  sealing-only**, 2919.25 carries no degree qualifier, and the third-degree
  felony count in (C)(1)(g) is phrased in terms of *prior* convictions with
  different thresholds.
- A dismissal requires determining whether it was with or without prejudice,
  and if without, whether the statute of limitations has expired.

New facts would be needed: dismissal with/without prejudice, statute of
limitations expiry, and the no-bill report date. `charges.outcome` already
distinguishes `dismissed`, `acquitted` and `ignored`.

## Which version of the law

The ruleset is built against the current text on codes.ohio.gov:

| Section | Effective | Act |
|---|---|---|
| R.C. 2953.32 | 2025-09-30 | HB 96, 136th GA |
| R.C. 2950.01 | 2025-03-21 | — |
| R.C. 2901.01 | 2023-10-03 | HB 33, 135th GA |

The current R.C. 2953.32 was compared against the downloaded PDFs
("current through File 102 of the 136th General Assembly") division by
division: the subdivision lettering of (A)(1)(a)-(h), (A)(2)(a)-(b) and
(A)(3)(a)-(b) is identical, and every waiting period in (B)(1)(a)(i)-(v) and
(B)(1)(b)(i)-(iii) matches. Nothing in this engine depends on which of the two
texts is used.

**Eligibility is assessed under current law**, not the law as it stood at the
time of conviction (OJPC question 18, decided 2026-10-23).

That separates two things the engine previously conflated. `as_of_date` is the
date eligibility is assessed *for*, and it drives the waiting-period
arithmetic only. Which rules apply is decided by the ruleset in force now. So
"had the waiting period run by 2020?" is answered under today's rules, where
before it was refused for want of a 2020-era ruleset.

Pinning `ruleset_version` still loads a superseded ruleset, which is what keeps
a past evaluation reproducible: `evaluations.ruleset_id` records the rules that
produced an answer already given to an attorney. Every payload carries a
`law_basis` line naming the ruleset and its effective date, and the UI shows
it.

## What the engine will never do

Unknown facts are never coerced to `False`. A charge with a missing degree,
missing discharge date or unresolved fact returns `needs_review` with the
unresolved fields named, not `likely_ineligible`. A data-collection failure must
never present as a legal conclusion — that is the property most of the unit
tests exist to protect.

Non-convictions (`dismissed`, `acquitted`, `ignored`, `unknown`) are out of
scope: R.C. 2953.32 governs convictions, and sealing a dismissal runs under a
different section.
