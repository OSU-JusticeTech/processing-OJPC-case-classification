# tests/ — unit tests

Component-level tests: parsing, data transformation, and individual rule checks. Add them
alongside the code they cover, not afterward.

`tests/golden/` is separate and holds the eligibility regression suite. See its own README.

## Three layers of verification

Unit tests here cover components in isolation.

The **golden suite** in `tests/golden/` is the regression gate, and it must pass before anything
merges into a protected branch.

**Legal validation** is the layer tests cannot cover. A green suite proves the tool agrees with
what we encoded, not that we read the statute correctly. Eligibility rules get checked against
the statute text by the law team and reviewed with OJPC.

## No client data

Test fixtures are synthetic. No real names, case numbers, or dates of birth, anywhere in this
directory.
