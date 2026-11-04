# Requirements — OJPC Application

Team 1's requirements write-up for CSE 591X, condensed from the full market requirements doc. Only the "Process Steps → Team" table and the MR table at the end are the version combined/shared with Team 2 (the Processing Team) — everything else here is Team 1's own framing.

## Problem

The OJPC team spends significant time manually collecting and retyping information that's already been collected during intake into court filing forms, because it's scattered across sources with no tool connecting intake data to the forms. This creates data-entry errors, delays, and caps how many clients OJPC can process. We're building a document-prep tool that pulls in already-collected client/case info, pre-fills the appropriate court form, lets the OJPC team review and edit it, and generates a completed PDF ready for the client's signature — without replacing the OJPC team's judgment or the existing intake/eligibility process.

## Who

- **Primary:** OJPC attorneys/staff — they collect client info, review eligibility, and prepare applications.
- **Secondary:** OJPC clients — benefit indirectly from faster processing.

**Personas:** Lindsay (OJPC director, wants throughput visibility), Jessica (OJPC attorney, prepares every application), James (OJPC client, unfamiliar with the legal process).

## User Stories

- As a client, I want my case processed quickly, without unnecessary delay.
- As an attorney, I want a client's eligibility and remaining required info in one place, instead of hunting down scattered details.
- As an attorney, I want to know exactly what's still missing so I can gather it in one client meeting.
- As an attorney, I want to verify a completed application is accurate before signing off, without re-checking every field by hand.
- As an attorney, I want the tool to be simple enough to use without extensive training.
- As a director, I want to see how many cases move through the program each month, to track whether the tool is helping.

## Must-Haves

- Populate the court filing form from previously collected info.
- Let OJPC staff edit before the form is finalized; require human review before submission.
- Flag missing required information.
- Generate a downloadable/printable completed PDF.
- Keep data accurate through the pipeline; restrict access to authorized OJPC users.

## Nice-to-Haves

Auto-updating/auto-saving forms, a smoother "return to a previous form" flow, extra print/signature conveniences, shared login with other OJPC services — tradeable if time is tight.

## Workflow

```
Client Info Collected → Eligibility Determined → Client Chooses to File →
Court Filing Form Prepared → Attorney Reviews → Client Signs → Form Submitted to Court
```

This tool supports the **Court Filing Form Prepared** step above.

## Risks & Assumptions

- **Privacy/security** is the biggest risk — the tool handles SSNs, addresses, and other sensitive info protected by attorney-client privilege. Access must be restricted to authorized users; no real client data in the repo, docs, or any AI tool (dev/test data must be synthetic or de-identified).
- **Accuracy** — transferred info (e.g. an address) may be stale; the attorney must verify before submitting.
- Assumes: intake/eligibility work happens before this tool is used, an OJPC attorney/paralegal always reviews before submission, court form fields are standardized enough to populate programmatically, and only authorized OJPC users get client-data access.

## Process Steps → Team

| Process Step | MRs | Team |
|---|---|---|
| Client intake + eligibility determination | — | OJPC legal team |
| Case info compiled into eligibility spreadsheet | MR-01–04, MR-12–14 | Team 2 |
| Software suggests eligibility determination + reasoning | MR-05–06, MR-15–16 | Team 2 |
| Legal team reviews & makes eligibility determination, confirms filing with client | — | OJPC legal team |
| **Fill client info into Common Pleas / Municipal Court forms, format final PDF** | **MR-07, MR-09–15, MR-17** | **Team 1 (this repo)** |
| Legal team reviews, prints for signature, submits to court | — | OJPC legal team |
| Workflow as a whole | MR-08, MR-18 | Both teams |

## Requirements Table

Bolded rows are owned primarily by Team 1 (this repo).

| ID | Requirement | Priority | Team |
|---|---|---|---|
| MR-01 | Collect case info from source systems (blue sheets, county clerk site), falling back to manual entry. | H | 2 |
| MR-02 | Produce one readable case record per client instead of scattered sources. | H | 2 |
| MR-03 | Combine/reconcile multi-source info; flag conflicts or gaps. | H | 2 |
| MR-04 | Identify the most recent disposition date when multiple exist. | H | 2 |
| MR-05 | Determine potential eligibility under R.C. 2953.32–2953.54 (not legal advice). | H | 2 |
| MR-06 | Explain eligibility results with reasoning + statutory citation. | H | 2 |
| **MR-07** | **Accept client personal info (OJPC intake) + case number/charges/disposition (Team 2's output), via integration or manual entry, for use in populating a court form.**[^1] | H | **1** |
| MR-08 | Let an OJPC user upload Team 2's eligibility spreadsheet and view it alongside application status, no direct system integration required. | M | 1 |
| **MR-09** | **Populate court filing form fields from MR-07's data.** | H | **1** |
| **MR-10** | **Produce a final document matching official Hamilton County court form formatting.** | H | **1** |
| **MR-11** | **Keep generated-form data matching source data unless an authorized user intentionally changes it.** | H | **1** |
| MR-12 | Flag missing required info at both the eligibility stage and before a form is finalized. | H | Both |
| MR-13 | Let an authorized OJPC user review/modify case info, eligibility reasoning, and form fields before anything is final. | H | Both |
| MR-14 | Require authentication; restrict client info to authorized accounts; no real client data in repo/docs/AI tools — synthetic/de-identified only. | H | Both |
| MR-15 | Usable by staff without deep technical/legal training. | H | Both |
| MR-16 | Write eligibility results into OJPC's existing case-tracking Excel template. | M | 2 |
| **MR-17** | **Generate a signable, downloadable, printable PDF.** | H | **1** |
| MR-18 | Reduce average manual processing time across the whole pipeline. | M | Both |

[^1]: Handoff happens via manual intervention by OJPC staff/attorneys — after eligibility is confirmed and the client chooses to file, it transitions to Team 1's form prep.
