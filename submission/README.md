# OJPC Application Prep Tool — Backend

Spring Boot 4.1 (Java 25) backend for the OJPC capstone project. See the [root README](../README.md) for the full project picture.

The Submission API has no database or file storage. Uploaded spreadsheets and generated PDFs are processed in memory and never stored. Case workflows require a delegated Submission API token and an authorized organizational or personal identity by default, including in the `dev` profile. The explicit temporary local sandbox below is the only alternative. Use synthetic data for development and tests (MR-14).

## Temporary local sandbox

Stop any previous OJPC run with Ctrl+C. From `frontend/`, run `npm run setup:dev`
and `npm run dev:local` to test without Microsoft credentials. At
http://localhost:5173/login, click **Continue in Developer Mode** to use the
synthetic developer session for Submission uploads and PDFs. Processing issues
its own session for case workflows and Law Rules draft editing.
The shared [sandbox guide](../docs/authentication.md#temporary-local-development-mode)
describes the loopback/profile/capability restrictions, 15-minute opaque sessions,
signed synthetic spreadsheets, and return to Entra mode. Ordinary `spring-boot:run`
does not generate the required local capability. Developer login is unavailable
in production; an unsafe dev configuration stops startup. Legacy `/api/pdf-demo/*`
routes are disabled in this sandbox; use its synthetic sample and normal `/api/forms`.

## Microsoft authentication (default)

Complete the shared [Microsoft Entra setup](../docs/authentication.md) before using protected endpoints. This API uses Spring Security's stateless OAuth2 resource server and Nimbus JWT validation. The SPA must send a **Submission API access token** as `Authorization: Bearer <token>`; an ID token, Microsoft Graph token, or Processing API token is not accepted.

Configure `AUTH_OJPC_TENANT_ID`, `AUTH_OSU_TENANT_ID`, `AUTH_SPA_CLIENT_ID`, `SUBMISSION_API_AUDIENCE`, and `AUTH_REQUIRED_SCOPE` from [`.env.example`](.env.example). Only `dev` loads `submission/.env`; production supplies server environment variables. Missing or malformed authorization configuration denies every protected request while leaving `GET /api/health` available. Startup does not contact Microsoft. The first valid-tenant token request loads Microsoft's signing keys, which Nimbus caches and refreshes.

Validation checks RS256 signatures, the signed tenant's exact Microsoft v2 issuer, the Submission API audience, expiration/not-before/issued-at (with 30 seconds of clock tolerance), v2 token version, the SPA's `azp`, and UUID `tid`/`oid` claims. Microsoft's signing-key issuer metadata must bind the key to that tenant or the standard `{tenantid}` issuer template; keys intended for encryption or another tenant are rejected. Authorization also requires the exact delegated scope. The token's `roles` claim must also hold `staff`, `attorney`, `rule_editor` or `admin`; see [roles](../docs/authentication.md#roles). Any of the four may use every endpoint. Guests of a configured tenant are treated the same way. Personal users need no role but require explicit enrollment in `AUTH_APPROVED_PERSONAL_USERS`. An authenticated user with the delegated scope may use `GET /api/auth/identity` to see their own verified identifiers. Email, UPN, and display-name claims cannot grant access. Keep the tenant and scope settings synchronized across the two APIs and restart them after changes.

Every endpoint except `GET /api/health` is protected, including uploads, PDF generation, dev PDF demonstrations, dev case preview, and `GET /api/auth/me`. The latter returns only `{ "tid": "...", "oid": "..." }` after authorization. Missing/invalid tokens return **401**; authenticated users without the required scope or record permission return **403** with an access-restricted message. Responses are not cached. Cookies, HTTP Basic, and form login never authenticate API requests. Because authentication only uses explicit bearer headers and there are no server sessions, cookie-based CSRF protection is not needed here.

The browser uses same-origin access through the Vite/production proxy. Vite's `changeOrigin` rewrites the upstream Host while forwarding the browser's Origin, so Spring sees a cross-origin request: set `AUTH_CORS_ORIGINS=http://localhost:5173` for development, as shown in `.env.example`. If a production proxy also rewrites Host, allow the exact public SPA HTTPS origin there; the same rule applies to explicitly cross-origin API access. The setting accepts a comma-separated list of exact origins (HTTP only for localhost/127.0.0.1 development), with no credentials or wildcards. An empty list is appropriate only when Origin and Host match at the API. CORS does not replace token validation.

Application logout is handled by the shared SPA and MSAL. There is no Submission server session to destroy or draft database to clear. An already issued access token remains usable until expiry unless authorization is removed or Microsoft otherwise invalidates it; browser logout is not instant token revocation.

## Running locally

Requires Java 25 and Node.js (plus Python 3.11+ for the Processing API that `dev:all` also starts).

**Quick start: everything in one terminal** (from `frontend/`):

```bash
cp ../submission/.env.example ../submission/.env           # first time only; configure Entra identifiers
npm install                                           # first time only
npm run dev:all
```

This starts the Processing API (`processing`, blue), this backend (`submission`, magenta), and the frontend (`web`, green) together; Ctrl+C stops all three. `npm run dev:submission` starts just this backend and the frontend. To run them separately instead:

**Backend** (from `submission/`):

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

> Leave `VITE_API_URL` empty (or unset) in `frontend/.env` so both APIs use relative `/api/...` paths through the proxy. Pointing the shared API base at `http://localhost:8080` bypasses the proxy's routing to the separate Processing service.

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

For the command below, `SUBMISSION_ACCESS_TOKEN` must already hold an authorized
user's short-lived access token for this API. Use the signed-in application for
normal use; never commit a token or use an ID/Graph token here.

```bash
curl --fail -H "Authorization: Bearer ${SUBMISSION_ACCESS_TOKEN}" \
  -F "file=@../docs/submission/templates/Blank CHS.xlsx" http://localhost:8080/api/upload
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
curl --fail -H "Authorization: Bearer ${SUBMISSION_ACCESS_TOKEN}" \
  http://localhost:8080/api/pdf-demo/common-pleas -o /tmp/common-pleas-synthetic-demo.pdf
curl --fail -H "Authorization: Bearer ${SUBMISSION_ACCESS_TOKEN}" \
  http://localhost:8080/api/pdf-demo/municipal -o /tmp/municipal-synthetic-demo.pdf
```

Both examples use Alex Example and request sealing a conviction. The downloads
remain editable and printable, with applicant signatures, signing dates, and
office-use identifiers blank. They are synthetic review examples, not filings.
The endpoints exist only under the `dev` profile and require an approved user's
Submission API access token, but no database, spreadsheet upload, or request body. The backend processes the PDFs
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

Run backend checks from `submission/` with Java 25:

```bash
./mvnw test
```

The security integration suite generates synthetic RSA keys and access tokens and
serves its own local JWKS. It runs the real Spring Security filter chain against
the real controllers: multiple OJPC/OSU identities without enrollment, incorrect audience/issuer/signature,
expired/missing/malformed claims, missing scope, untrusted tenants, unauthenticated
upload/PDF/preview requests, fail-closed configuration, and narrow CORS. Existing
controller and PDF tests remain domain-level tests. No real Microsoft credentials
or tenant connection is needed for automated tests; a live Microsoft sign-in and
organization administrator consent still require manual verification.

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

The `dev` profile (`src/main/resources/application-dev.properties`) reads settings from environment variables, falling back to a `.env` file in `submission/`. Every setting is listed in [`.env.example`](.env.example). `.env` is gitignored — never commit it or put real secrets/client data in it.
