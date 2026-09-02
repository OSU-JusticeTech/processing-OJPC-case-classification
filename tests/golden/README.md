# tests/golden/ — the golden suite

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
