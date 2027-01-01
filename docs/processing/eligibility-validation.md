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
| `processing/src/decision_logic/ohio_record_eligibility.catala_en` | Normative legal spec. When it and the code disagree, the code is the bug. Typechecked by the `catala-spec` CI job; never executed. |
| `processing/src/decision_logic/ohio_non_conviction_eligibility.catala_en` | The same for charges that did not end in a conviction, under R.C. 2953.33. |
| `processing/src/eligibility/rules.py` | Python mirror of the spec, 1:1 on predicate names. Nothing runs both and compares answers, so agreement on any given case is still a human claim. |
| `processing/tests/decision_logic/test_catala_spec.py` | Holds the spec structurally well-formed and in step with the facts the API accepts. Says nothing about whether either matches the statute. |
| `processing/src/eligibility/seed/ruleset_2025_10.json` | The offence classifications and waiting periods, versioned. Staff edit this when the law changes. |
| `ORC Ann. 2953.32/.33/.34.Pdf` | The statutory text, current through File 102 of the 136th General Assembly. |
| `OJPC_Questions_Partially Answered.docx` | OJPC's written answers. Authoritative over the client handout. |
| `processing/tests/eligibility/test_rules.py` | Unit tests of the rules. |
| `processing/tests/golden/` | Attorney-confirmed case outcomes. 16 cases (G-001…G-016), run as their own CI gate. Outcomes are the team's statutory reading until OJPC signs them off. |

The seed JSON is the audit trail: when a statute changes, its git diff shows
exactly which classifications and periods moved, and the golden suite then
shows which cases that affected.

## Degree is now read for every statute in the ruleset

All 97 offence rows have been read against the current text on codes.ohio.gov,
with the division that sets the degree recorded in `offenses.degree_citation`
and, where the degree is derived, the deciding fact in `offenses.degree_note`.

| Result | Rows |
|---|---|
| A fixed degree the engine can use | 20 |
| `varies` — statute derives degree from case facts | 74 |
| `unclassified` — statute carries no degree | 2 |
| Unreadable (repealed section) | 1 |

**The headline is that `varies` dominates, 74 rows against 20.** Most of Title 29
does not fix a degree; it derives one from property value, the victim's
occupation, a prior conviction, or drug quantity. So classifying offences was
never going to make the engine decide on its own, and the useful output is not
the degree but **which fact a reviewer has to go and find**. That is what
`degree_note` holds, and it is what reaches the reviewer: a charge on a
`varies` statute now reports `degree_source='ruleset_varies'` and its `degree`
gap names the deciding fact instead of only saying a degree is missing.

`degree_source` distinguishes five states, and the distinction is the point:
`reviewer` (a human entered it from the judgment of conviction), `docket` (the
court printed it), `ruleset` (taken from the statute), `ruleset_unclassified`
(the statute fixes none), `ruleset_varies` (read, and it derives). `None` means
nobody has read it, which is now true of one row only.

A reviewer can now answer the `degree` gap, which is what the law team
recommended on 2026-11-11 for the seven variable-degree statutes OJPC raised.
The degree is already fixed by the judgment of conviction, so the tool does not
reconstruct it from property values, drug quantities or prior-offence
enhancements. It asks, and the attorney reads it off the judgment. An entered
degree outranks the docket token as well as the ruleset, on the ground that the
attorney is reading the document that fixed the degree while the docket token
is scraped text that can be wrong. Every override is visible, because the
source is recorded as `reviewer` and the UI labels it "entered from the
judgment" rather than "from statute".

**Needs confirmation:** that the override ordering is right. Letting an entered
degree beat a printed one is our reading of which source is more authoritative,
not something the law team was asked. The narrower alternative is to let the
reviewer fill only a gap and never contradict the docket.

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

**Currency check, 2026-11-04.** Every section in the seed was re-fetched from
codes.ohio.gov. Four were amended after the ruleset's 2025-09-30 baseline, all
effective 2026-10-06: R.C. 2903.22 and 2921.31 (HB 20, 136th GA) and R.C.
2913.02 and 2913.51 (HB 210, 136th GA). None changes a degree the seed records:
2903.22 adds probation officers to "emergency service responder" in (D)(1), and
2913.51 gains F5 divisions (E) and (F), now noted on the row. One name was
wrong: R.C. 2921.43 is headed "Soliciting or accepting improper compensation",
which is also how R.C. 2953.32(B)(1)(a)(iii) describes it, not "Unlawful
compensation of a public servant". Other seed names are abbreviations of the
official headings and match on the section number, which is what maps.

What still needs a lawyer here is validation rather than research: the division
cites on the 16 fixed degrees, since a wrong one flips a verdict, and whether
the deciding fact recorded for each `varies` statute is the one that actually
governs in practice.

## The four "unauthorised" offence-of-violence flags are authorised

*Corrected 2026-11-04.* An earlier version of this section reported that the
ruleset flags four sections R.C. 2901.01(A)(9)(a) does not name: 2903.34,
2907.12, 2911.12 and 2919.22. That came from a transcription that stopped after
the first part of the sentence. The full division reads, after the list of 35
whole sections:

> ... of division (A)(1) of section 2903.34, of division (A)(1), (2), or (3) of
> section 2911.12, or of division (B)(1), (2), (3), or (4) of section 2919.22 of
> the Revised Code or felonious sexual penetration in violation of former
> section 2907.12 of the Revised Code;

So all four are enumerated, and the seed already flags exactly the named
divisions: 2903.34(A)(1), 2911.12(A)(1)-(A)(3), 2919.22(B)(1)-(B)(4), and the
former 2907.12. 2919.22(B)(5) is correctly left unflagged here; it is a
sexually oriented offence under R.C. 2950.01(A)(10) instead. **No flag should
be removed.** Removing them, as this section used to propose, would have
reported felony child endangering and burglary of an occupied structure as
clear when R.C. 2953.32(A)(1)(b) bars them.

The same check found the one **missing** statute-identity offence of violence:
R.C. 2901.01(A)(9)(e), "a violation of division (C) of section 959.131"
(knowingly causing serious physical harm to a companion animal). R.C.
959.99(E)(2) makes it a flat F5, so it is a felony offence of violence and
barred by (A)(1)(b). It is now a seed row.

`processing/tests/eligibility/test_ruleset_against_statute.py` now transcribes all three parts of
(A)(9)(a) plus (A)(9)(e), checks that the division-limited sections are flagged
on exactly the named divisions, and has no exception list.

**For OJPC (confirmation only):** the 959.131(C) row, and that (A)(9)(c), the
facts-based catch-all, stays a reviewer question rather than a flag.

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

## Law team review of the decision diagram, 2026-11-16

The law team marked up the rendered decision logic and returned four changes to
the engine. All four are now implemented, with the two structural ones pinned by
golden fixtures. Each still wants OJPC's confirmation before the ruleset is
promoted; what follows is what was encoded and what remains open about it.

**1. A scope gate in front of the out-of-scope stop.** A non-conviction used to
go straight to "R.C. 2953.33 governs, not implemented". One act routinely carries
several counts, and a conviction on a sibling count keeps the charge inside
R.C. 2953.32, so closing it on the disposition alone loses a chargeable case.
The engine now asks whether the same act produced a different disposition on
another count. Yes **or unknown** routes to attorney review under the reason code
`same_act_multiple_dispositions`; only an explicit no goes on to R.C. 2953.33.
Fixtures: G-008 (answered no) and G-012 (answered yes, review). Fact name:
`same_act_other_disposition`. The rule behind this gate is R.C. 2953.61, which
the engine now cites: it holds back every charge from the act until all of them
can be sealed.

**2. (A)(1)(a) is not a bar until R.C. 2953.16(B) is ruled out.** Sitting in one
of the five traffic chapters now makes a charge *caught*, not barred. The bar
fires only once an attorney records that the exception does not apply; both "it
may apply" and "nobody has checked" leave the exclusion unknown. Fixtures: G-002
(exception ruled out, ineligible) and G-011 (unanswered, needs review). Fact
name: `traffic_exception`.

> **Open, and it needs OJPC.** The citation `R.C. 2953.16(B)` is taken verbatim
> from the markup and has **not** been verified against the statutory text. Every
> other citation in the diagram is in the 2953.32/2953.33 family. Confirm the
> section number before the ruleset is promoted; if it is wrong, the fact name
> and the condition citation both change.

**3. (A)(1)(e) gained its CANNOT TELL branch.** Theft in office was the only one
of the eight exclusions with no unknown branch: it was typed `bool = False`, so a
charge whose statute code could not be read reported "this is not theft in
office" off a fact nobody had. It is tri-state now, and resolves in two steps —
the ruleset classification if the charge is mapped, otherwise a comparison
against R.C. 2921.41, and unknown only when neither is available.

**4. (A)(1)(g) gained a municipal-ordinance input.** (A)(1)(a) already had one
and (A)(1)(g) did not, so a municipal domestic-violence conviction read as no
bar rather than as a question. The exclusion now reaches an ordinance
substantially similar to R.C. 2919.25; similar **or unclear** goes to an
attorney. The question is only raised where the docket actually shows a
municipal code, so an ORC statute is unaffected. Fact name:
`municipal_dv_similarity`.

> **Open.** The municipal input deliberately reaches **(A)(1)(g) only**. Whether
> an ordinance substantially similar to R.C. 2919.25 is also sealing-only under
> **(A)(2)(a)** is a question the law team was not asked and the engine does not
> answer; `_sealing_only_exception` still tests R.C. 2919.25 itself. Ask OJPC.

Two related notes from the same markup were wording changes to the diagram
rather than the engine, and needed no code: naming R.C. 2919.27 explicitly in
the (A)(2) node, which the Catala spec and the `protection_order_violation` flag
already did; and restating the F3/F4/F5 expungement question as a remedy
selector, which is how the code already branches.

The second of those was queried and **confirmed by the law team on 2026-11-19**:
the logic is right as it stands and only the labels change. It was worth asking,
because the markup replaced the `[NO]` branch with the single word "sealing" and
that branch carries two populations, sealing *and* expungement of a misdemeanour.
Felony expungement under (B)(1)(b)(iii) is derived, ten years after the date the
applicant became eligible to apply for sealing of that felony, carrying the
R.C. 2921.43 seven-year rule and the Chapter 2950 clock forward into it;
misdemeanour expungement is a flat period under (B)(1)(b)(i) and (ii). Taking
the label literally would have dropped the misdemeanours. The verbose diagram
now reads "[SEALING, or expungement of a misdemeanour]", which is what
`3-waiting-period` and the compact master already said.

One latent instance of the same bug class as item 3 is **left unfixed on
purpose**, because it was outside what the law team reviewed:
`is_protection_order_statute` and `is_nonsupport_statute` are still `bool =
False`, so an unreadable statute silently resolves them rather than reporting
unknown. Raise them with the law team before changing them, since widening them
moves verdicts.

## Blocking questions

### 1. Offence classification — verified by exhaustion, one question left

Every statute-**identity** exclusion in R.C. 2953.32 names a finite set:

| Provision | Set |
|---|---|
| (A)(1)(a) | Chapters 4506, 4507, 4510, 4511, 4549 |
| (A)(1)(b) | the R.C. 2901.01(A)(9)(a) enumeration, plus 959.131(C) under (A)(9)(e) |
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
`2905.03(B)`, `2905.05(B)`, `2919.22(B5)`. **Resolved against the text
(2026-11-04):** all six are sexually oriented offences *unconditionally*.
R.C. 2950.01(A)(6) names "division (A)(3) of section 2903.211", and (A)(10)
names division (B) of 2903.03, 2905.02, 2905.03 and 2905.05 and division (B)(5)
of 2919.22, with no sexual-motivation or victim-age condition. That is why they
are absent from OJPC's list, which is the *extended-definition* (fact-dependent)
offences, and it is why `needs_fact_check: 0` with the `sexually_oriented` flag
is correct for each. The text also confirms the fact-dependence of OJPC's
eight: (A)(4) 2903.01/.02/.11 and (A)(5) 2903.04(A) need sexual motivation;
(A)(7) 2905.01(A)(1)-(3), (5) need sexual motivation while (A)(8) 2905.01(A)(4)
is unconditional and (A)(9) 2905.01(B) turns on victim age; (A)(2)-(A)(3)
2907.04 turn on the age gap, consent and priors; (A)(11) 2905.32 on the purpose;
(A)(12) 2907.09(B)(4) on a tier I classification. The seed matches all of it.

OJPC also resolved the 2903.04 subsection question: R.C. 2901.01 covers **all**
of 2903.04 as an offence of violence and is not limited to subsection (A), but
only **2903.04(A)** can be a sexually oriented offence, and only where the
underlying felony had sexual motivation. The seed reflects this — the
whole-section row carries only `offense_of_violence`.

Each statute marked `needs_fact_check: 1` is now answerable by a reviewer. See
the next item.

### 3. Sexual motivation is recordable (resolved 2026-11-12)

`facts.fact_name` now accepts `sexual_motivation`, so a charge on a
`needs_fact_check: 1` statute is no longer permanently `needs_review`.

The question put to the reviewer is deliberately narrow: whether the judgment,
plea, verdict or other court document **expressly establishes** sexual
motivation or a qualifying victim age. It does not ask anyone to evaluate the
underlying conduct against the R.C. 2950.01 standard, which is the line the law
team drew on 2026-11-11, and the tool does not evaluate it either. Unanswered,
the classification stays unknown and the charge stays `needs_review`, same as
before.

This was a CHECK enum change, so it carries a migration
(`facts.fact_name accepts 'degree' and 'sexual_motivation'` in
`processing/src/db/migrate.py`) rather than reaching new databases only. Existing rows are
preserved through the table rebuild, which `test_migrate_preserves_recorded_facts`
covers. **Still wants Bojan's sign-off on the schema change**, since the facts
table is his.

The same change dropped `offense_subsection` from the enum, which nothing had
ever written or read.

It was meant for the one statute of the seven where a subsection alone fixes
the degree, R.C. 2911.02(B): robbery under (A)(1) or (A)(2) is F2 and under
(A)(3) is F3. It turned out to be unnecessary, because the ruleset already
carries a row per robbery subsection, so a docket coded `2911-02A3` resolves to
F3 with `degree_source='ruleset'` and no fact involved. Verified directly:

```
sub='A3'   degree='F3'   source='ruleset'          cite='R.C. 2911.02(B)'
sub='A1'   degree='F2'   source='ruleset'          cite='R.C. 2911.02(B)'
sub=''     degree=None   source='ruleset_varies'   cite='R.C. 2911.02(B)'
```

The third row is the case that used to have no route to an answer, and it now
asks for `degree`, which is the thing the reviewer can actually read off the
judgment. Narrowing a CHECK can orphan rows, so the migration counts any
`offense_subsection` rows first and stops with a message naming them rather
than deleting them to make itself pass.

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

**Related case law, for the attorneys (2026-11-04).** Hamilton County is in
the First Appellate District, which treats sentence obligations in *other*
cases as not blocking: *State v. Floyd*, 2018-Ohio-5107, ¶ 11 (1st Dist.)
(community control is not a pending proceeding once sentence is imposed) and
*State v. Quinn*, 2026 Ohio App. LEXIS 1340 (1st Dist.) ("unpaid fines in
unrelated offenses are not pending criminal proceedings; they are criminal
sanctions"), both as described in *State v. K.N.*, 2026-Ohio-3536, ¶ 23
(8th Dist.). That is the (D)(1)(b) pending-proceedings question, not the
final-discharge question for the conviction being sealed, so it does not
settle questions 11 and 12, but it narrows them.

Still open, and OJPC's questions 11 and 12 are the same issue from their side:
where the line sits between a fine or fee that is a "penalty for the
conviction" and a court cost, and whether a case can be discharged with court
costs outstanding. Both are unanswered in
`OJPC_Questions_Partially Answered.docx`.

`charges.restitution_owed` exists and the engine deliberately does **not**
read it, for the same reason: whether outstanding restitution sits on the
sentence side is unresolved. `processing/src/eligibility/loader.py` says so at the SELECT.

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

One appellate decision is close but not on point: *State v. K.O.*,
2024-Ohio-2582 (8th Dist.) held three third-degree felonies in three separate
cases ineligible, refusing to read "per case" into the **April 2023** text,
"more than two felonies of the third degree" (former (A)(5)). The current
(A)(1)(h) wording arrived with HB 33 on 2023-10-03 and has not been
construed in anything found. *K.O.* does support counting convictions across
cases rather than per case.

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
*as* the expungement period, which this does not.

That reconciliation is **one** reading of their answer, and the law team does
not share it. See question 9 under "Settled by OJPC's written answers" below
for the conflict and what still needs Lindsay's confirmation. An earlier
version of this paragraph asserted there was no conflict, which overstated it.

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
| 9 | The R.C. 2921.43 seven-year rule is **sealing only**; apply ordinary offence-level periods to expungement | **does not match — see below** |
| 10 | Chapter 2950 five-year period is **sealing only** | fixed — the `expunge`/`registry` row was removed |

**Question 9 is the one open conflict, and this section used to describe it
wrongly. The engine applies 17 years, not the ordinary offence-level period.**

Measured, not inferred. An F5 discharged 2010-01-01 on a record that also
carries a 2921.43 conviction returns:

| Remedy | Earliest date | Period | Citation |
|---|---|---|---|
| Seal | 2017-01-01 | 7 years | R.C. 2953.32(B)(1)(a) |
| Expunge | 2027-01-01 | **17 years** | R.C. 2953.32(B)(1)(b)(iii) |

That follows from expungement being derived rather than flat: (B)(1)(b)(iii)
sets it at "ten years after the time specified in division (B)(1)(a)", and
(B)(1)(a)(iii) sets that time at seven years for a record containing a 2921.43
conviction. The arithmetic carries the seven-year rule forward.

Two readings of OJPC's answer 9 are both recorded in this document, and they
are not compatible:

1. The reconciling reading, under "Resolved against the statutory text" above:
   their "do not apply the special 7-year rule" means do not use seven years
   *as* the expungement period, which the derivation does not do, so there is
   no conflict.
2. The law team's reading, 2026-11-11: reading (B)(1)(b)(iii) together with
   (B)(1)(a)(iii) "suggests a seventeen-year period after final discharge", and
   this "differs from Lindsay's earlier answer directing us to apply the
   ordinary offence-level period".

The law team agrees with the 17-year arithmetic and treats the divergence from
Lindsay's answer as real. Their recommendation is that until it is resolved the
tool should **flag these cases for attorney review and display the dates under
both approaches** rather than selecting one. **The engine does not do that
yet.** It picks 17 years silently, which is the behaviour to change if their
recommendation stands.

**For Lindsay:** is there authority for the ordinary offence-level period
notwithstanding the language of (B)(1)(b)(iii)? This needs an explicit answer,
because the two readings differ by six years on a real applicant.

Note also that R.C. 2921.43 is itself a first-degree misdemeanour, so it never
reaches the felony rule on its own account. The seven-year rule bites because
the conviction sits *on the record*, alongside the felony being sealed.

## Still unanswered by OJPC

Questions 11-20 in `OJPC_Questions_Partially Answered.docx`: the fine/court-cost
line, discharge with costs outstanding, the public-interest standard for
refusing to group convictions, whether grouping reaches counts beyond the
third-degree felony limit, whether pending charges include other states and
federal court, rehabilitation and balancing factors, which bill made the 2023
changes and its effective date, whether eligibility is assessed under current
law or the law at conviction, pre-2023 "expungements", and certificates of
qualification.

Researched 2026-11-04; each still wants an attorney's yes, but no longer an
open-ended answer:

- **Q15, pending charges elsewhere.** (D)(1)(b) says "whether criminal
  proceedings are pending against the applicant" with no limit to Ohio courts,
  and *State v. K.N.*, 2026-Ohio-3536, ¶ 17-18 (8th Dist.) treated a federal
  district court case and a municipal case as "criminal proceedings" under it.
  On *what* counts as pending, the districts split on supervision: pending per
  *J.M.S.* (10th), *Jones* (7th) and *C.S.* (2d); not pending per *Floyd* and
  *Baston* (1st, which covers Hamilton County) and now *K.N.* (8th). The engine
  cites (D)(1)(b) and (D)(2) and leaves the fact to the reviewer.
- **Q17, which bill.** The 2023 rewrite was **SB 288 (134th GA)**, effective
  2023-04-04 (codes.ohio.gov dates the section version 2023-04-06, with HB 343
  of the 134th). R.C. 2953.32 was then amended by HB 33 (135th, 2023-10-03),
  HB 234 (135th, 2025-03-20) and HB 96 (136th, 2025-09-30), the current text.
  R.C. 2953.32(D)(1)(h) itself refers to the law "as it existed prior to April
  4, 2023".
- **Q18, which law applies.** Settled by the Supreme Court: "the statutory law
  in effect at the time of the filing of an R.C. 2953.32 application to seal a
  record of conviction is controlling." *State v. LaSalle*, 96 Ohio St.3d 178,
  2002-Ohio-4009, ¶ 19, applied in *K.O.*, 2024-Ohio-2582, ¶ 5. That matches
  OJPC's 2026-10-23 decision for an application filed now; for one filed in
  the past, the ruleset in force on the **filing** date governs.

Still genuinely open: questions 11-13, 16, 19 and 20.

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

## Charges that did not end in a conviction (R.C. 2953.33)

R.C. 2953.33 covers acquittals, dismissals and no bills. It is its own set of rules, in
`_evaluate_non_conviction` and `ohio_non_conviction_eligibility.catala_en`, because it differs
from R.C. 2953.32:

| | Sealing | Expungement | Waiting period |
|---|---|---|---|
| Acquitted | No offence is barred | The (C)(1) list does not name acquittals | None |
| Dismissed | No offence is barred | Barred for offences on the (C)(1) list | None |
| No bill (`ignored`) | No offence is barred | Barred for offences on the (C)(1) list | Two years from the report to the court |

What the engine checks first, in order:

1. **The outcome is recorded.** `unknown` is not a non-conviction. The scraper leaves every
   conviction `unknown` for staff, so the tool asks for the outcome and applies neither section.
2. **The outcome is one the section covers.** `other` goes to an attorney. It holds pardons, whose
   conditions are not modeled, and verdicts of not guilty by reason of insanity, which the section
   does not cover (State v. Johnson, 2026-Ohio-5072). Ingest now reads that wording as `other`.
   Charges stored before this change may still say `acquitted` and need correcting by hand.
3. **No charge from the same act ended differently** (R.C. 2953.61). Otherwise an attorney reviews
   them together. The (B)(1) exception for a single traffic conviction is not modeled.
4. **No other charge in the case is a conviction** (State v. G.K., 2022-Ohio-2858). This is read
   from the record, so a wrong answer to step 3 cannot make a dismissed count look eligible.

A dismissal without prejudice is treated like any other. The limitations period in (B)(3) concerns
DNA records, not the order in (B)(4): State ex rel. Conomy v. Rohrer, 2025-Ohio-5296, paragraph 28.

The two years are a constant, `NO_BILL_WAIT_MONTHS`, not a ruleset row, so the Law Rules screen does
not edit them. `waiting_periods` holds R.C. 2953.32's periods, keyed by degree.

**For OJPC:**

- Does Conomy end the wait for dismissals without prejudice? OJPC's April 2025 guide predates it and
  says the limitations period must expire first.
- Can an acquittal be expunged when the offence is on the (C)(1) list? The text says so by omission.
  No case was found that decides it.
- Is a count "merged with another count" a conviction? It stays `unknown` until someone sets it.
- Is the docket date of an `ignored` charge the date the foreperson reported the no bill? Until that
  is confirmed a reviewer enters the date.
- What must a conviction come before to be "prior" under (C)(1)(g)? The tool clears a third-degree
  felony only when the limit could not be met even if every conviction counted. Otherwise an attorney
  decides.

The statute was read through a summarizing reader. Check each rule against the official PDF of
R.C. 2953.33 (effective 2023-10-03) before the ruleset is promoted.

## Which version of the law

The ruleset is built against the current text on codes.ohio.gov:

| Section | Effective | Act |
|---|---|---|
| R.C. 2953.32 | 2025-09-30 | HB 96, 136th GA |
| R.C. 2953.33 | 2023-10-03 | HB 33, 135th GA |
| R.C. 2953.61 | 2023-04-04 | SB 288, 134th GA |
| R.C. 2950.01 | 2025-03-21 | SB 109 and HB 289, 135th GA |
| R.C. 2901.01 | 2023-10-03 | HB 33, 135th GA |

The current R.C. 2953.32 was compared against the downloaded PDFs
("current through File 102 of the 136th General Assembly") division by
division: the subdivision lettering of (A)(1)(a)-(h), (A)(2)(a)-(b) and
(A)(3)(a)-(b) is identical, and every waiting period in (B)(1)(a)(i)-(v) and
(B)(1)(b)(i)-(iii) matches. Nothing in this engine depends on which of the two
texts is used.

**Eligibility is assessed under current law**, not the law as it stood at the
time of conviction (OJPC question 18, decided 2026-10-23). This is the
Supreme Court's rule too: the law in effect when the application is *filed*
controls (*State v. LaSalle*, 2002-Ohio-4009, ¶ 19).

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
