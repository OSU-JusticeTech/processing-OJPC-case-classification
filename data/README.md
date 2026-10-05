# data/ — CONFIDENTIAL, NOT IN VERSION CONTROL

**Everything in this directory except this README is gitignored and must stay that way.**

## What belongs here

Real client and case material used while developing and testing against actual records:

- Local SQLite database files (default: `ojpc.sqlite`, created by `python -m db`)
- Conviction history spreadsheets
- County blue sheets
- Clerk of Courts exports
- Completed or partially completed court forms
- Any file containing a real name, case number, date of birth, or address

## Why it is not in the repository

This project is built for the Ohio Justice & Policy Center, and the records involved are covered
by attorney-client confidentiality. OJPC raised this directly as a requirement. Committing a
client record here would put it in the repository history permanently, where deleting the file
in a later commit does not remove it.

The same rule covers third-party services: **do not paste client data into any external tool,
including AI assistants.**

## How to get access to these files

The files are not distributed through this repository, and nobody should be emailing them
around either. To get access:

1. Talk to **Nicholas Mamais**, team lead (mamais.5@osu.edu).
2. Access is granted by **Lindsay Baruffa**, Senior Attorney at OJPC (lbaruffa@ohiojpc.org),
   who is the sponsor and the person who decides who sees client material.

OJPC stores client files in SharePoint behind a login, and offsite access requires their VPN.
Expect to go through their process rather than getting a copy handed to you.

**If you need to test something and do not have access yet, use the synthetic fixtures in
`tests/golden/` instead.** Most development work does not require real records, and if you think
yours does, raise it at standup before going looking for them.

## Before you commit

Run `git status` rather than `git add -A`. If you ever see a file from this directory staged,
stop and unstage it.
