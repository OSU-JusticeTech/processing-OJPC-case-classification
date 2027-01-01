# Changing the law

Ohio has changed its record sealing and expungement law roughly four times in recent years and
will change it again. This is how a change gets into the tool, and why the path is shaped the
way it is.

The short version: the **Law Rules** tab is where you edit, and the **seed JSON file in git** is
the record. Editing in the browser is a proposal. Committing the exported file is the change.

---

## What the rules actually are

Three things, all stored as data rather than written into code:

1. **Which statutes each exclusion catches.** R.C. 2953.32(A)(1) and (A)(2) exclude convictions
   by statute identity: an offence of violence under the R.C. 2901.01(A)(9)(a) enumeration, a
   sexually oriented offence under R.C. 2950.01(A), theft in office under R.C. 2921.41, and so
   on. Each of those is a flag on a statute row, per ruleset.
2. **The degree each statute carries.** Degree sets both the (A)(1) exclusions and the (B)(1)
   waiting period, and the docket usually prints only an ORC code with no F or M token. Most of
   Title 29 does not fix a degree at all; it derives one from case facts, which is what
   `varies` means, and the note on the row records which fact decides it.
3. **The waiting periods.** R.C. 2953.32(B)(1)(a) for sealing, (B)(1)(b) for expungement, in
   months because (B)(1)(a) sets six months for a minor misdemeanour.

All three live in `processing/src/eligibility/seed/ruleset_2025_10.json` and get loaded into the
`rulesets`, `offenses`, `offense_flags`, `waiting_periods` and `ruleset_offense_degrees` tables
on startup.

---

## Why you cannot just edit the ruleset on screen

Every ruleset has a status, and only one of them is editable.

| Status | Editable here | Why |
|---|---|---|
| `draft` | **yes** | Not used to answer any question, so work in progress cannot reach an attorney. |
| `in_review` | no | Reloaded from its seed file on every restart. An edit made in the browser would work until the next restart and then vanish with no trace. |
| `published` | no, permanently | Answers already given have to stay reproducible against the rules that produced them. `evaluations.ruleset_id` is what makes that possible. |
| `retired` | no | Superseded by a later ruleset. |

The `in_review` row is the one that matters day to day, because that is what the bundled
ruleset is. Refusing the edit is the honest behaviour: a change that silently disappears on the
next deploy is worse than one the screen declines to make.

---

## Questioning a rule

Anyone with access can say a rule looks wrong. In **Law Rules**, open the offence or find
the waiting period, and choose **Request a change**. The request is always about one rule.

**What is held.** Until the request is settled, every result that goes through that rule shows
**On hold** for everyone, without the engine's answer, and the case cannot be exported. Other
results are unaffected. For an offence, that is each conviction under the statute, and where the
statute is R.C. 2921.43, also the other convictions whose waiting period it sets. For a waiting
period, it is each result that used that period. An attorney can still record their own
determination as an override.

**Who reviews it.** An attorney, a rule editor or an admin, with a reason. Only an admin can
review their own request.

| Decision | The hold |
|---|---|
| Declined | Lifts straight away. |
| Accepted | Stays until the rule in use has changed. Make the change by the path below. The app notices once the new rules are loaded. |

An accepted request can still be declined later, if the rule turns out to be right. A case
assessed before the correction has to be opened again before it can be exported.

Every request and review is kept with the account that made it. Do not put client details in one.

---

## The path a change takes

1. **Start a draft** (a rule editor or an admin) from the ruleset currently in force. The draft copies every flag, waiting
   period and degree, and can then diverge. The source stays in force and keeps answering
   questions; closing its effective window is part of publishing the new rules, not of drafting
   them.
2. **Make the change** on the draft. Degrees, flags and waiting periods are all editable, and
   each save returns the whole ruleset so the screen cannot show a stale row next to a saved one.
3. **Export the seed file** and save it into `processing/src/eligibility/seed/`.
4. **Open a pull request** with that file. Its diff is the audit trail: it shows exactly which
   classifications moved.
5. **The golden suite runs** and reports which cases the change affected. Expected outcomes that
   legitimately move get updated in the same pull request, with an explanation of what makes the
   new answer correct. See `processing/tests/golden/README.md`.
6. **The law students check the rules against the statute** and OJPC reviews the outcomes. A
   green suite only proves the engine agrees with what we encoded.
7. **Promotion to `published`** happens after attorney sign-off. That is a deliberate act and
   nothing in the UI does it.

A draft can be discarded at any point and nothing else is touched.

---

## Why a draft cannot move a live answer

`offenses` rows are statute identities shared by every ruleset, so `offenses.degree` is global.
Writing a draft's degree edit there would change the degree the live ruleset uses the instant
somebody typed into a draft. For a tool an attorney relies on, that is the wrong direction to be
wrong in.

So a draft's degrees go to `ruleset_offense_degrees`, keyed by ruleset. Flags and waiting periods
were already per-ruleset for the same reason: the legislature re-grades offences and moves them
in and out of the enumerations.

The export is what collapses the override back onto the shared row, by way of the seed file and
an ordinary reseed. There is a test for that round trip
(`processing/tests/eligibility/test_rules_admin.py::test_the_export_round_trips_through_the_seeder`), because an export
the seeder cannot read would break the promotion path exactly where the change is supposed to
become the audit trail.

The draft is also invisible to `select_ruleset`, which accepts `published` and `in_review` only.
That is belt and braces: even a draft nobody remembered to discard cannot produce an answer.

---

## Removing a flag is not the same as leaving it off

Adding a flag says the statute is caught by that exclusion. Removing one says it is **not**.
Both change a client's answer, and the second direction is the dangerous one: it reports a
charge as clear when the statute may bar it.

Four flags in the current ruleset are not named in R.C. 2901.01(A)(9)(a) and have deliberately
**not** been removed, because R.C. 2901.01(A)(9)(c) can still reach them on the facts of the
case. They are recorded in `processing/tests/eligibility/test_ruleset_against_statute.py` and
`docs/processing/eligibility-validation.md` and are a question for the law students, not a unilateral edit.

The `needs_fact_check` marker on a flag is the middle ground: the tool asks a question rather
than barring the charge. That is how the R.C. 2950.01 extended definition is handled, where an
offence is sexually oriented only if the case facts establish sexual motivation or a qualifying
victim age.

---

## The decision flowchart

**View decision flowchart** on the Law Rules tab shows every question the engine asks, every
answer, and where each one leads. It draws whichever ruleset is selected, so a draft can be
checked as a picture before it is exported.

| Change | What happens to the chart |
|---|---|
| A waiting period, a flag or a degree | Nothing to do. Periods and statute lists are read from the ruleset. |
| The logic in `rules.py`: a new exclusion, a new fact, a different order | Update `processing/src/eligibility/flowchart.py` in the same pull request. |

`processing/tests/eligibility/test_flowchart.py` follows the chart for thousands of generated
charges and compares each one with the engine: same steps, same answer, same date. It fails when
the two disagree. It cannot judge wording, so a person should read any changed text.

---

## What the screen does not do

- **It does not publish.** Promotion needs attorney sign-off.
- **It does not add a statute.** A section absent from `offenses` is refused rather than
  created, because mapping charges runs off that table and a typo would become a silently
  unflagged offence. A charge whose statute is not in the ruleset is reported as `needs_review`
  on purpose.
- **It does not write the exported file for you.** The export downloads; committing it is a
  deliberate act by someone with repository access.
- **It does not change R.C. 2953.33.** The rules for charges that did not end in a conviction,
  including the two-year wait after a no bill, are in code. Offence flags still feed its
  expungement list.
