# processing/tests/golden/ — the golden suite

The eligibility regression suite. Each fixture pairs a case record with the eligibility outcome
an attorney has confirmed is correct, including the explanation the tool is expected to produce.

## Synthetic or de-identified records only

This is the one place in the repository where structured case records belong, and only because
they are not real. **Nothing here comes from an actual client file.** Real records live in
`data/`, which is gitignored.

Provenance of these fixtures is still being settled with Lindsay Baruffa at OJPC. Until that
conversation happens, do not add anything that originated from a real case, even partially
redacted.

## Why the suite is built this way

Ohio's record sealing and expungement law has changed roughly four times in recent years and
will change again. When a statute changes, the correct answer for some cases changes with it.

Because expected outcomes live in version control, a law change shows up as a diff on these
files, and that diff is a written record of exactly which cases the change affected and why.
That is an audit trail we would otherwise have no way to produce, and it matters for a tool
whose output an attorney has to be willing to stand behind.

## Rules

**Never edit an expected outcome to make a failing test pass.** If a test fails, either the code
is wrong or the law changed. Find out which before touching the file.

When an expectation legitimately changes, change it in the same pull request as the rule change,
and explain in the PR which cases moved and what makes the new answer correct. The pull request
template has a section for this.

Check the explanation the tool produces, not just the verdict. An eligibility answer an attorney
cannot check is an answer they cannot use.

## How to add a case

Fixtures live in `cases/`, one JSON file per record, run by `test_golden_suite.py`.

**Derive the expected outcome from the statute, not from the engine.** Capturing what the code
currently returns and calling it expected makes the suite circular: it would lock in a bug as
correct and could never catch one. Write down what the law says should happen, then run it. If
the engine disagrees, one of you is wrong and that is the whole value of the exercise. Both
findings recorded in `docs/processing/eligibility-validation.md` on 2026-10-28 came out of a fixture
disagreeing with the code.

Record where the expectation came from in `legal_validation.derivation`, citing divisions. That
field is what a reviewer reads to check the expectation itself, and a test enforces its presence.

**`as_of_date` and `ruleset_version` are pinned in every fixture and must stay pinned.** Waiting
periods are arithmetic on the assessment date, so a suite running against today's date would
change its own answers as time passed: a case written to sit inside its waiting period would
quietly become eligible one day, and the suite would stay green having stopped testing the thing
it was written for. Pinning the ruleset is what makes a law change show up here as a failure
before it reaches an attorney.

State `earliest_date` explicitly on every remedy, `null` included. It is the field that separates
"not yet eligible" from "barred", and an omitted key asserting nothing is how an expectation goes
quietly vacuous.

## What a green run does and does not mean

It means the engine still answers the way it did when each expectation was written, and that each
answer carries its citations. It does **not** mean the answers are legally correct. Every fixture
carries its own `legal_validation` block and **none is attorney-confirmed yet**, so a passing run
is not sign-off. Correctness is the third testing layer, not this one.
