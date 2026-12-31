# deploy/ — single-computer packaging

Runs the OJPC Application Prep Tool on one machine with one double-click. No
server, no hosting account, no cloud database.

**Installing it? Read [SETUP.md](SETUP.md)** — step-by-step for macOS (Apple
Silicon) and Windows 10/11. This file is the reference for what is in here and
why it is built this way.

## Files

| File | Purpose |
|---|---|
| [SETUP.md](SETUP.md) | The install guide for both platforms |
| `.env.example` | Template for `deploy/.env`, the Microsoft sign-in identifiers |
| `docker-compose.yml` | The three services, the volume, and the published port |
| `processing.Dockerfile` | Python 3.12 + FastAPI + uvicorn |
| `submission.Dockerfile` | Temurin 25 JDK builds the jar, JRE runs it |
| `web.Dockerfile` | Node 24 builds the UI, Caddy serves it |
| `Caddyfile` | The `/api` path split and the single-page-app fallback |
| `start-ojpc.command` / `start-ojpc.bat` | Double-click to start |
| `stop-ojpc.command` / `stop-ojpc.bat` | Double-click to stop |
| `check-ojpc.sh` | Verifies a running install, end to end |

## What runs

| Container | What it is | Port |
|---|---|---|
| `processing` | Python / FastAPI / SQLite | 8000, internal only |
| `submission` | Spring Boot 4.1 on Java 25 | 8080, internal only |
| `web` | Caddy, serving the built UI and proxying `/api` | `127.0.0.1:3000` |

All four base images are multi-architecture, so the same files build natively on
Apple Silicon and on Intel or ARM Windows.

## Decisions baked in

- **One origin.** Each API answers only the origin it is configured for, so
  splitting the two APIs across separate hostnames would need more setup. Caddy
  replicating the Vite dev proxy's path split is what avoids that.
- **Bound to `127.0.0.1`.** Reachable from that computer only. Removing the
  `127.0.0.1:` prefix in `docker-compose.yml` would expose it to the whole LAN.
- **Microsoft sign-in is required.** Both APIs check every request against the
  identifiers in `deploy/.env`. Without them the app starts and refuses everyone;
  there is no switch that turns the check off. See
  [`docs/authentication.md`](../docs/authentication.md).
- **`localhost`, not `127.0.0.1`, in the browser.** Microsoft sends people back to
  the exact address registered for the app, `http://localhost:3000/auth/callback`.
- **No TLS.** Not needed for a loopback binding, and required before this is ever
  hosted.
- **Access logging off**, in both Caddy and uvicorn. Real case numbers travel in
  the query string on `/api/processing/cases/lookup` and
  `/api/processing/eligibility`, so access logs would record them in plain text.
- **`OJPC_REQUIRE_PUBLISHED_RULESET=0`**, so the seeded `in_review` ruleset can
  answer. Set it to `1` and the API refuses every eligibility result until an
  attorney has approved a ruleset and promoted it to `published`.
- **The `prod` Spring profile, not `dev`.** The dev profile also activates
  `PdfDemoController` and `CasePreviewController`. Its multipart limits are
  reproduced in `application-prod.properties`, without which Spring's 1 MB
  default rejects ordinary CHS workbooks with a 413.
- **One uvicorn worker.** The Processing API holds a single process-level SQLite
  connection, so a second worker would open a second connection to one file.

## Where the data lives

The `ojpc_ojpc-data` Docker volume, holding `ojpc.sqlite`. It accumulates the
cases searched, and `snapshots.raw_content` keeps the raw docket page for each
one, so it holds real court records as soon as real case numbers are used. This
setup does not encrypt it; it inherits the machine's full-disk encryption, which
is the right place for that control.

Nothing persists on the Submission side — uploads and PDFs are handled in memory.

To erase the collected records: `docker volume rm ojpc_ojpc-data`.

## Not a production deployment

No per-user separation, no verified audit identity, no
backups, no attorney-approved ruleset. See [SETUP.md](SETUP.md#what-this-deployment-is-not)
and the root [`HANDOFF.md`](../HANDOFF.md).
