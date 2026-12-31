# The app without Microsoft sign-in

This is `main` plus one commit that skips Microsoft sign-in, for testing on one
computer. **Never merge it into `main` or open a pull request from it.** On
GitHub it is the `temp-deployment` branch. Nicholas's local branch is
`local/no-microsoft-sign-in`.

Anyone who can use the computer can use the app: it asks for no password. Only
that computer can reach it.

## Start and stop

Double-click these in the top folder:

| | Mac | Windows |
|---|---|---|
| Start | **Start OJPC.command** | **Start OJPC.bat** |
| Stop | **Stop OJPC.command** | **Stop OJPC.bat** |

Nothing has to be installed first. The first start gets what is missing, so it
needs internet and can take 10 minutes or more. Later starts are quick. Keep the
window open while you use the app. The page, http://localhost:5173, opens by itself.
Ctrl+C in the window also stops the app.

If you downloaded a ZIP, unzip it first. Windows may then say it protected your
PC: choose **More info**, then **Run anyway**. A Mac may refuse to open the file:
allow it in System Settings, under Privacy & Security.

### What the first start downloads

| | Used for | From |
|---|---|---|
| Node.js 24 | the page | nodejs.org |
| Python 3.13 | the case data and reading documents | github.com/astral-sh/python-build-standalone |
| Java 25 (Temurin) | spreadsheet upload and court PDFs | github.com/adoptium |

They go into `tools.local` in this folder, and with the packages take about 1.2 GB. Nothing
is installed on the computer itself and no administrator is needed. Each download
is checked against its publisher's checksum before use. A computer that already
has a suitable version uses its own. It then gets the app's packages from
npmjs.org, pypi.org and repo.maven.apache.org. If Java cannot be downloaded, the
rest of the app still works.

To remove all of it, stop the app and delete this folder. Saved cases are in it too.

You are signed in as an admin, who can do everything. To see the app as someone
else, start it from a terminal with their role: `"./Start OJPC.command" staff` on a Mac
or `"Start OJPC.bat" staff` on Windows. The others are `attorney` and `rule_editor`.

## Where searches and cases go

It uses the real app: case and name searches go to the real Clerk site, and
cases are saved in `processing/data/ojpc.sqlite` in this folder (git ignores it).
To use another file, set `OJPC_DB_PATH`.

## Update it (Mac, on `local/no-microsoft-sign-in`)

**Update and start OJPC.command** gets the latest `main` first. In Terminal:

    ./local/use.sh                              # the latest main
    ./local/use.sh feature/clerk-pdf-autofill   # a branch on GitHub

This moves the no-sign-in commit on top of that branch. It changes nothing on
GitHub or in your other folders. Do real work on a branch made from `main`, not here.

## What differs from `main`

- `local/` and the `.command` and `.bat` files in the top folder
- `frontend/local/` and `frontend/vite.local.config.js`
- `submission/src/main/java/com/ojpc/backend/LocalNoSignIn.java`
- `.github/workflows/local-start.yml`, which tests a clean start on `temp-deployment`
- `deploy/`, the packaged version with Microsoft sign-in, is left out
