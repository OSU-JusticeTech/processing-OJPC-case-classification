# OJPC Application Prep Tool — Backend

Spring Boot 4.1 (Java 25) backend for the OJPC capstone project. See the [root README](../README.md) for the full project picture.

For the MVP the app runs locally only: no database, no cloud services, and login is bypassed. Uploaded spreadsheets and generated PDFs are processed in memory and never stored. Use synthetic data only (MR-14).

## Running locally

Requires Java 25 and Node.js.

**Quick start: both in one terminal** (from `frontend/`):

```bash
cp ../backend/.env.example ../backend/.env           # first time only
npm install                                           # first time only
npm run dev:all
```

This starts the backend (`api`, blue) and the frontend (`web`, green) together; Ctrl+C stops both. To run them separately instead:

**Backend** (from `backend/`):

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

The Vite dev server (http://localhost:5173) proxies `/api/*` to the backend, so http://localhost:5173/api/health should also return `{"status":"ok"}`.

> Leave `VITE_API_URL` empty (or unset) in `frontend/.env` so API calls use relative `/api/...` paths and go through the proxy. Pointing it at `http://localhost:8080` bypasses the proxy and the browser will block the requests (CORS).

## CHS spreadsheet upload

`POST /api/upload` accepts one `.xlsx` file as multipart form data under the `file` field. The workbook is parsed in memory and is not saved.

```bash
curl -F "file=@../docs/submission/templates/Blank CHS.xlsx" http://localhost:8080/api/upload
```

The JSON response contains `client` (`fullName`, ISO `dateOfBirth`, and `aliases`), `cases`, and `warnings`. Each case has a `resultType` (`CONVICTION` or `NON_CONVICTION`), source spreadsheet fields, the original `eligibility` text, and a nullable `eligible` boolean. Eligibility is copied/interpreted from Team 2's spreadsheet; this endpoint does not make an independent legal eligibility determination. Rows with blank case numbers are combined with the preceding case as additional charges. Invalid or non-CHS workbooks return HTTP 400.

The parser follows the CHS template currently checked into `docs/submission/`. Confirming that Processing exports this template (MR-16) remains a coordination step outside the endpoint.

## PDF fill proof of concept

With the backend running under the `dev` profile, download either court form
filled with hardcoded synthetic data:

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
own maps. The original templates in `docs/submission/templates/` are packaged as
classpath resources during the Maven build.

The [complete PDF field inventory](../docs/PDF_FIELDS.md) documents all **67
fields**, including `fill_3`, `Text3`, `undefined`, checkbox export values, date
pairings, and misplaced Common Pleas attorney/signature widgets. Those misplaced
widgets are left untouched by the demo.

Run backend checks from `backend/` with Java 25:

```bash
./mvnw test
```

## Troubleshooting

**`class file has wrong version 61.0, should be 52.0`** (or similar): Maven is using an older JDK. Check with `./mvnw -v` — it must say Java 25. Install one (e.g. `brew install --cask temurin@25`), then point your shell at it:

```bash
export JAVA_HOME=$(/usr/libexec/java_home -v 25)    # add to ~/.zshrc to make it permanent
```

**`zsh: permission denied: ./mvnw`**: run `chmod +x mvnw` once.

**`Port 8080 was already in use`**: an old backend is still running. Stop it with Ctrl+C in its terminal (Ctrl+Z only pauses it — use `kill %1` in that terminal), or find it with `lsof -i :8080` and `kill <PID>`.

## Configuration

The `dev` profile (`src/main/resources/application-dev.properties`) reads settings from environment variables, falling back to a `.env` file in `backend/`. Every setting is listed in [`.env.example`](.env.example). `.env` is gitignored — never commit it or put real secrets/client data in it.
