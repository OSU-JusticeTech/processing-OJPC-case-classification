# OJPC Application Prep Tool — Backend

Spring Boot 4.1 (Java 25) backend for the OJPC capstone project. See the [root README](../README.md) for the full project picture.

For the MVP the app runs locally only: no database, no cloud services, and login is bypassed. Uploaded spreadsheets and generated PDFs are processed in memory and never stored. Use synthetic data only (MR-14).

## Running locally

Requires Java 25 and Node.js (plus Python 3.11+ for the Processing API that `dev:all` also starts).

**Quick start: everything in one terminal** (from `frontend/`):

```bash
cp ../submission-api/.env.example ../submission-api/.env           # first time only
npm install                                           # first time only
npm run dev:all
```

This starts the Processing API (`processing`, blue), this backend (`submission`, magenta), and the frontend (`web`, green) together; Ctrl+C stops all three. `npm run dev:submission` starts just this backend and the frontend. To run them separately instead:

**Backend** (from `submission-api/`):

```bash
cp .env.example .env                                  # first time only; edit values if needed
./mvnw spring-boot:run -Dspring-boot.run.profiles=dev
```

The backend starts on http://localhost:8080. Check it with:

```bash
curl http://localhost:8080/api/health                 # {"status":"ok"}
```

**Frontend** (from `frontend/`, in a second terminal):

```bash
npm install                                           # first time only
npm run dev
```

The Vite dev server (http://localhost:5173) proxies `/api/*` (except `/api/processing/*`, which goes to the Python API on `:8000`) to the backend, so http://localhost:5173/api/health should also return `{"status":"ok"}`.

> Leave `VITE_API_URL` empty (or unset) in `frontend/.env` so API calls use relative `/api/...` paths and go through the proxy. Pointing it at `http://localhost:8080` bypasses the proxy and the browser will block the requests (CORS).

## Endpoints

| Method & path | Profile | Purpose |
|---|---|---|
| `GET /api/health` | all | Health check, returns `{"status":"ok"}` |
| `POST /api/upload` | all | Parse a CHS `.xlsx` into client + cases (see below) |
| `POST /api/forms` | all | Fill one court's PDF from reviewed data (see below) |
| `GET /api/pdf-demo/common-pleas`, `GET /api/pdf-demo/municipal` | `dev` only | Synthetic filled PDFs (see below) |
| `POST /api/cases/preview` | `dev` only | Echoes a `CaseRequest` back, for checking request binding |

## CHS spreadsheet upload

`POST /api/upload` accepts one `.xlsx` file as multipart form data under the `file` field. The workbook is parsed in memory and is not saved.

```bash
curl -F "file=@../docs/submission/templates/Blank CHS.xlsx" http://localhost:8080/api/upload
```

The JSON response contains `client` (`fullName`, ISO `dateOfBirth`, and `aliases`), `cases`, and `warnings`. Each case has a `resultType` (`CONVICTION` or `NON_CONVICTION`), source spreadsheet fields, the original `eligibility` text, and a nullable `eligible` boolean. Eligibility is copied/interpreted from Team 2's spreadsheet; this endpoint does not make an independent legal eligibility determination. Rows with blank case numbers are combined with the preceding case as additional charges. Invalid or non-CHS workbooks return HTTP 400.

The parser follows the CHS template currently checked into `docs/submission/templates/`. Workbooks exported by the Processing API (`POST /api/processing/cases/export`) parse through this endpoint, so the Case Search → export → upload handoff works end to end (MR-16).

## PDF generation

`POST /api/forms` is the single endpoint for generating either court's PDF. Set
`courtForm` to `COMMON_PLEAS` or `MUNICIPAL`; include the shared client object
and that court's edited form from Review & Edit. Every client and form field is
optional, so missing or incomplete data never blocks a download: blanks print
blank, and values print as typed (a malformed SSN, phone or date is not
rejected). The request is processed in memory only, and the response is marked
`Cache-Control: no-store`. Only a missing or unknown `courtForm` or malformed
JSON returns HTTP 400, with an `application/problem+json` body that never echoes
submitted values.
PDF template/read/write failures return HTTP 500 with a safe retry message in
the same format. Both success and error responses use `Cache-Control: no-store`.

On Sign & Download, confirm the sign-off and use a case's download button or
Download all. Each case posts the latest reviewed data to this endpoint; a
case's button saves its PDF with the court and case number in the filename.
Download all generates every supported case in turn and saves them as one ZIP
(`sealing-expungement-applications-<client>.zip`, with a
`hamilton-county-court-of-common-pleas/` and a `hamilton-county-municipal-court/`
folder), so there is no limit on the number of cases and
browsers don't block a burst of separate downloads. Failed cases are left out
of the ZIP and their errors are listed. Nothing is
stored by the server. Review & Edit and Sign & Download mark missing fields in
amber but never block downloads. The frontend displays connection and
generation failures without downloading an error page as a PDF.

For a local check, run `npm run dev:all` from `frontend/`, upload a synthetic
spreadsheet, complete Client Info and Review & Edit, then sign and download a
Common Pleas and a Municipal application. After a failed download, the same
download button can be used to retry.

```json
{
  "courtForm": "COMMON_PLEAS",
  "client": {
    "fullName": "James T.",
    "dateOfBirth": "1989-04-12",
    "ssn": "900-00-1234",
    "phoneNumber": "(513) 555-0142",
    "email": "james.t@example.com",
    "aliases": ["Jimmy T."],
    "residentialHistory": ["Cincinnati, OH"],
    "address": {
      "street": "123 Elm St",
      "city": "Cincinnati",
      "state": "OH",
      "zipCode": "45202",
      "movingBeforeHearing": false,
      "futureAddressNote": ""
    },
    "employment": {
      "isEmployed": true,
      "currentEmployer": "Example Co.",
      "incomeSourcesIfUnemployed": ""
    }
  },
  "form": {
    "caseNumber": "B-1900000",
    "action": "SEAL",
    "resultDate": "2020-03-14",
    "charges": "Possession of a Controlled Substance",
    "resultType": "CONVICTION",
    "reasons": ["EMPLOYMENT"],
    "otherReason": ""
  }
}
```

ISO dates print as MM/DD/YYYY and nine-digit SSNs as 000-00-0000; anything else
prints as typed. The generated form maps the reviewed case and client data to
the exact Common Pleas AcroForm field names documented in the
[PDF field inventory](../docs/submission/PDF_FIELDS.md). The Judge field, attorney
signature and signing date remain blank; the judge is filled in at filing.

## Municipal PDF generation

For `courtForm: "MUNICIPAL"`, use the same client object and a form with
`caseNumber`, `applicationType`, `resultDate`, and `charges`. For
`COMMON_PLEAS`, the form contains `caseNumber`, `action`, `resultDate`,
`charges`, `resultType`, `reasons`, and `otherReason`. All are optional; with no
application type, no application box or date is filled. The JUDGE field is left
blank for filing.

The address is split into the Municipal PDF's street, city, state, and ZIP
fields. The form has one address box, which asks for the new address if the
client is moving before the hearing, so it gets the new address when there is
one and the current street otherwise.
The selected application type checks exactly one of the
four application boxes and fills only that application's matching result-date
field. The request is processed in memory and the response uses
`Cache-Control: no-store`. The applicant signature/date and attorney details
remain blank. The current one-page Municipal PDF has no probation questionnaire
questions or fields, so no separate questionnaire data is included. That part
of the Municipal ticket remains pending a questionnaire template/specification.
The application's existing aliases, residence history, and employment/income
questions are filled from the reviewed client data.

## Updating court PDF templates and mappings

Only update templates from a current, OJPC-approved court form. The source PDFs
are in `src/main/resources/pdf-templates/`, so standard Maven resource packaging
puts them on the classpath under that same prefix. No `pom.xml` entry is needed
per template; keep the filename stable or update the constant in the matching
service.

1. Replace or add the approved PDF and record its revision date. Do not edit the
   source form itself.
2. Inspect the PDF's AcroForm field names and rendered layout. Update the
   [PDF field inventory](../docs/submission/PDF_FIELDS.md); field names are
   case-sensitive and may not match the visible labels.
3. Update the court-specific mappings in `CommonPleasPdfService.java` or
   `MunicipalPdfService.java`. Update `PdfGenerationService.java` if the request
   mapping or generation flow changes.
4. Update the corresponding service tests under
   `src/test/java/com/ojpc/backend/service/` using synthetic values only.
5. Run `.\mvnw.cmd test` on Windows or `./mvnw test` on macOS/Linux. Generate
   synthetic PDFs and visually verify fields, checkboxes, dates, and signature
   areas against the approved form.

## PDF fill proof of concept

The dev-only endpoints below remain synthetic demonstrations of the shared
PDFBox fill service; use the PDF generation endpoint above for reviewed client
data:

```bash
curl --fail http://localhost:8080/api/pdf-demo/common-pleas -o /tmp/common-pleas-synthetic-demo.pdf
curl --fail http://localhost:8080/api/pdf-demo/municipal -o /tmp/municipal-synthetic-demo.pdf
```

Both examples use Alex Example and request sealing a conviction. The downloads
remain editable and printable, with applicant signatures, signing dates, and
office-use identifiers blank. They are synthetic review examples, not filings.
The endpoints exist only under the `dev` profile and require no database, cloud
services, spreadsheet upload, or request body. The backend processes the PDFs
in memory; `curl -o` saves the downloaded examples on your machine.

`PdfFormService.fill(InputStream, Map<String, String>)` is the shared PDFBox
implementation. `CourtFormDemoService` supplies the court-specific template and
example map. Future court workflows can call the same fill service with their
own maps. The templates in `src/main/resources/pdf-templates/` are packaged as
classpath resources during the Maven build.

The [complete PDF field inventory](../docs/submission/PDF_FIELDS.md) documents all **67
fields**, including `fill_3`, `Text3`, `undefined`, checkbox export values, date
pairings, and misplaced Common Pleas attorney/signature widgets. Those misplaced
widgets are left untouched by the demo.

Run backend checks from `submission-api/` with Java 25:

```bash
./mvnw test
```

## Troubleshooting

**`class file has wrong version 61.0, should be 52.0`** (or similar), or **`JAVA_HOME not found`**: Maven is using an older JDK or none. Check with `./mvnw -v` — it must say Java 25. Install one, then point your shell at it:

```bash
# macOS
brew install --cask temurin@25
export JAVA_HOME=$(/usr/libexec/java_home -v 25)    # add to ~/.zshrc to make it permanent
```

```powershell
# Windows
winget install EclipseAdoptium.Temurin.25.JDK
# the installer sets JAVA_HOME; open a new terminal, then check
.\mvnw.cmd -v
```

**Upload Spreadsheet fails with a 502 in the browser**: this backend is not running. The upload page always calls `POST /api/upload` here, never the Python API.

**`zsh: permission denied: ./mvnw`**: run `chmod +x mvnw` once.

**`Port 8080 was already in use`**: an old backend is still running. Stop it with Ctrl+C in its terminal (Ctrl+Z only pauses it — use `kill %1` in that terminal), or find it with `lsof -i :8080` and `kill <PID>` (Windows: `netstat -ano | findstr :8080`, then `taskkill /PID <PID> /F`).

## Configuration

The `dev` profile (`src/main/resources/application-dev.properties`) reads settings from environment variables, falling back to a `.env` file in `submission-api/`. Every setting is listed in [`.env.example`](.env.example). `.env` is gitignored — never commit it or put real secrets/client data in it.
