# Setup: running the tool on one computer

This is the install guide for a temporary, single-computer deployment of the
OJPC Application Prep Tool. Everything runs on that one machine. There is no
server, no hosting account, and no cloud database.

Works on **macOS (Apple Silicon)** and **Windows 10/11**. Pick your section
below. The two differ only in prerequisites; after that both are one
double-click.

- [What you are installing](#what-you-are-installing)
- [Before you start](#before-you-start)
- [macOS (Apple Silicon)](#macos-apple-silicon)
- [Windows 10 or 11](#windows-10-or-11)
- [Confirming it works](#confirming-it-works)
- [Day-to-day use](#day-to-day-use)
- [Deleting the collected records](#deleting-the-collected-records)
- [Troubleshooting](#troubleshooting)
- [Uninstalling](#uninstalling)
- [What this deployment is not](#what-this-deployment-is-not)

---

## What you are installing

Three programs that run together in containers, plus a small web server that
joins them so the browser sees one address:

| Piece | What it does |
|---|---|
| Processing API | Searches the Hamilton County Clerk site, records validation, evaluates eligibility, exports the CHS workbook |
| Submission API | Reads an uploaded CHS workbook and fills the court application PDFs |
| Web | Serves the user interface and routes requests to the right API |

You reach it at **http://localhost:3000** (type `localhost`, not `127.0.0.1`,
or Microsoft sign-in will not work), which means *this computer only*. It
is not published to the office network and not reachable from the internet.

Docker builds for whatever processor the machine has, so the same files work on
an Apple Silicon Mac and on an Intel or ARM Windows PC with no changes.

---

## Before you start

**Administrator rights are required once**, to install Docker Desktop. Nothing
can automate that step: it is a signed installer that asks for a password. On a
managed work computer, IT may need to do it or approve it.

If administrator rights are not available at all, this deployment will not work
on that machine. The options then are to have IT install Docker Desktop, or to
set the tool up on a different OJPC-managed computer that someone technical can
reach.

**Docker Desktop licensing.** Docker Desktop is free for personal use, small
businesses, education and non-commercial open source. Paid subscriptions begin
at 250 employees or US$10M annual revenue. OJPC is comfortably under both, but
confirm it against Docker's current terms before installing on work equipment.

**Disk space and time.** About 4 GB of disk, and 10–15 minutes for the first
start while it downloads and builds. Later starts take a few seconds.

**You also need the project files.** Either clone the repository with git, or
download it from GitHub as a ZIP (green **Code** button → **Download ZIP**) and
unzip it somewhere permanent, such as your Documents folder. Do not run it from
inside the Downloads folder, where it may be cleaned up.

**You need the Microsoft sign-in identifiers.** In the `deploy` folder, copy
`.env.example` to a new file named `.env` and fill in the five IDs. They come
from whoever registered the app with Microsoft: see
[Microsoft authentication](../docs/authentication.md#organization-confirmation-and-microsoft-entra-registration).
They are not passwords. Without them the tool starts, but nobody can sign in.
After changing `.env`, run the launcher again.

---

## macOS (Apple Silicon)

### 1. Install Docker Desktop

Download the **Apple Silicon** build from
<https://www.docker.com/products/docker-desktop/>, open the `.dmg`, and drag
**Docker** into your Applications folder. Open it from Applications, accept the
terms, and enter your Mac password when it asks. Wait until the whale icon in
the menu bar stops animating and the dashboard reads **Engine running**.

To confirm from Terminal:

```bash
docker --version
```

### 2. Start the tool

In Finder, open the project folder, then the `deploy` folder, and double-click:

```
start-ojpc.command
```

The first time, macOS may refuse to open it because it came from the internet.
**Right-click the file, choose Open, then choose Open again** in the dialog
that appears. You only do this once.

A Terminal window opens and shows progress. The first run downloads and builds
everything, which takes 10–15 minutes. When it finishes, your browser opens the
tool automatically.

Leave that Terminal window open while you use the tool.

### 3. Stop it when finished

Double-click:

```
stop-ojpc.command
```

### For a technical setter-upper

The same thing without the double-clicks:

```bash
cd deploy
docker compose up -d --build     # build and start
bash check-ojpc.sh               # confirm it works
docker compose logs -f           # watch the logs
docker compose down              # stop
```

---

## Windows 10 or 11

### 1. Turn on WSL2

Docker Desktop on Windows runs containers inside WSL2, which has to be enabled
first. Open **PowerShell as Administrator** (right-click Start → Terminal
(Admin) or Windows PowerShell (Admin)) and run:

```powershell
wsl --install
```

**Restart the computer** when it tells you to. If WSL is already installed, run
`wsl --update` instead.

### 2. Install Docker Desktop

Download **Docker Desktop for Windows** from
<https://www.docker.com/products/docker-desktop/> and run the installer. Leave
**Use WSL 2 instead of Hyper-V** ticked. It needs an administrator password and
asks you to sign out or restart at the end.

Open Docker Desktop from the Start menu, accept the terms, and wait until the
dashboard reads **Engine running**.

To confirm, open Command Prompt and run:

```
docker --version
```

### 3. Start the tool

In File Explorer, open the project folder, then the `deploy` folder, and
double-click:

```
start-ojpc.bat
```

Windows SmartScreen may warn that it does not recognise the file. Choose
**More info**, then **Run anyway**. You only do this once.

A Command Prompt window opens and shows progress. The first run takes 10–15
minutes. When it finishes, your browser opens the tool automatically.

Leave that window open while you use the tool.

### 4. Stop it when finished

Double-click:

```
stop-ojpc.bat
```

### Windows notes

- **No folder sharing to configure.** The database lives in a Docker-managed
  volume, not in your project folder, so you do not need to add the project to
  Docker Desktop's File Sharing list.
- **Keep the project on the C: drive.** A network drive or mapped share can
  make the build fail or run very slowly.
- **Corporate antivirus** sometimes blocks Docker's networking. If the build
  fails with network errors, that is the first thing to ask IT about.

### For a technical setter-upper

```
cd deploy
docker compose up -d --build
docker compose logs -f
docker compose down
```

`check-ojpc.sh` is a shell script. On Windows run it from **Git Bash** or a WSL
shell:

```bash
bash check-ojpc.sh
```

---

## Confirming it works

Open <http://localhost:3000>. You should see the OJPC sign-in screen.

Choose **Sign in with Microsoft**, use your OJPC or OSU account, then accept the
disclaimer. If the button is greyed out, `deploy/.env` is missing or incomplete.

Then try a real case: go to **Case search** and look up a Hamilton County case
number. A successful lookup proves the whole chain works, because it reaches the
Clerk's website, parses the result, and stores it locally.

To check the installation without signing in, run
the verification script:

```bash
bash deploy/check-ojpc.sh
```

It prints a pass or fail line per check. All passing means the install is good.

---

## Day-to-day use

1. Double-click `start-ojpc.command` (macOS) or `start-ojpc.bat` (Windows).
2. Use the tool in the browser.
3. Double-click `stop-ojpc.command` or `stop-ojpc.bat` when finished.

Cases you look up are saved on this computer, so looking up the same case again
is instant and does not contact the Clerk a second time.

**Applications are not saved.** The Application side keeps work in the browser
tab only. Closing or refreshing the tab clears it, and so does signing out. Finish an
application in one sitting, and download anything you want to keep.

---

## Deleting the collected records

Case searches accumulate real court records on this computer, including the raw
docket page for each case. To erase them, stop the tool and then run:

```bash
docker volume rm ojpc_ojpc-data
```

The next start begins with an empty database. Do this at the end of the trial
period, along with deleting any CHS workbooks and PDFs that were downloaded.

---

## Troubleshooting

| Problem | What to do |
|---|---|
| Double-click does nothing, or opens a text editor | macOS: right-click → Open. Windows: right-click → Run. |
| "Docker Desktop does not appear to be installed" | Install it, then run the launcher again. |
| "Docker Desktop did not finish starting" | Open Docker Desktop yourself, wait for **Engine running**, then run the launcher again. |
| Build fails with download or network errors | Run the launcher again first. The build downloads from public servers, and one of them being briefly out of step ("File has unexpected size", "failed to fetch") fixes itself. If it fails the same way twice, a proxy or antivirus is probably blocking Docker: ask IT. |
| Browser shows "can't connect" | Give it another minute, then reload http://localhost:3000. If it persists, run `docker compose logs` in `deploy`. |
| Uploading the eligibility spreadsheet fails | Check the Submission container is healthy: `docker compose ps` in `deploy`. |
| Case search fails on every case | The Clerk site may be down, or its page layout may have changed. Run `bash deploy/check-ojpc.sh`; if only the Clerk check fails, that is what happened. |
| "Microsoft sign-in is not configured" | Fill in `deploy/.env` and run the launcher again. Also check that the address starts with `http://localhost:3000`. |
| Port 3000 already in use | Something else on the machine is using it. Stop that program. Using another port also means changing the sign-in addresses in `docker-compose.yml` and in the Microsoft app registration. |
| Everything is slow | Give Docker Desktop more memory in its Settings → Resources (4 GB or more). |

To see what any container is doing:

```bash
cd deploy
docker compose ps
docker compose logs processing
docker compose logs submission
docker compose logs web
```

---

## Uninstalling

```bash
cd deploy
docker compose down                  # stop it
docker volume rm ojpc_ojpc-data      # delete the collected records
docker image rm ojpc-web ojpc-processing ojpc-submission
```

Then uninstall Docker Desktop normally: drag it to the Trash on macOS, or use
Add or Remove Programs on Windows.

---

## What this deployment is not

Worth being explicit, because it is easy to mistake a working app for a
finished one:

- **No separation between users.** Every person using this install shares one
  case list. That is fine for one user and wrong for several.
- **No verified audit trail.** The tool records who validated or overrode a
  determination, but it takes that name from the browser and does not yet check
  it against the signed-in account.
- **Eligibility answers are provisional.** They come from a ruleset no attorney
  has approved, with open legal questions still recorded against it. The tool
  does not make the legal decision.
- **No backups.** The only copies of exported work are the files you download.
- **Not encrypted by this setup.** The database inherits whatever full-disk
  encryption the computer has, so FileVault or BitLocker should be on.

The remaining work before this could be a real deployment is tracked in the
root [`HANDOFF.md`](../HANDOFF.md).
