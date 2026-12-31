# docs/ — technical documentation

Documentation about how the system works: data model, architecture decisions, the eligibility
rule mapping, and setup notes.

Course and client artifacts (meeting minutes, the team process document, sponsor deliverables)
live outside this repository in the team's shared `Docs/` folder. This directory is for
documentation that belongs with the code and should change when the code changes.

## Why this matters here

Documentation is a graded deliverable on this project, not overhead, and it is part of what OJPC
is being handed at the end. It also has a specific job on this project: the eligibility rules
encode Ohio statute, and the mapping from R.C. 2953.32 through 2953.54 to the logic that
implements it needs to be written down somewhere an attorney can follow. That mapping belongs
here.

## What is here

- **`authentication.md`** — Microsoft Entra registrations, approved OJPC/OSU users,
  separate API audiences, local configuration, logout behavior, and live verification.

The rest is split by the team that owns each document.

**`processing/`** — Processing Team docs:

- **`changing-the-law.md`** — how a statutory change gets into the tool, from the Law Rules tab
  through the exported seed file to attorney sign-off. Start here when Ohio amends R.C. 2953.32.
- **`eligibility-validation.md`** — what has been checked against the statute, what has not, and
  the open legal questions. The record of where the encoding is known to be uncertain.

**`submission/`** — Submission Team docs: the requirements list (`REQUIREMENTS.md`), the court
PDF field inventory (`PDF_FIELDS.md`), the integrated source SHA (`SOURCE.md`), blank CHS
spreadsheet templates (`templates/`), synthetic sample workbooks (`samples/`), block diagrams
and UI mockups.

The blank **court** PDFs are deliberately not here. They are build inputs, not reference
documents, so they live in `submission/src/main/resources/pdf-templates/` and Maven packages
them straight onto the classpath. Keeping them under `docs/` meant the Spring Boot build reached
across the tree to compile.

## No client data

Screenshots, examples, and sample outputs use synthetic data only. A real case number in a
documentation screenshot is the same confidentiality problem as one in a spreadsheet.
