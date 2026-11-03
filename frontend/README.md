# OJPC Application Prep Tool — Frontend

Unified React (Vite) frontend. See the [root README](../README.md) for the full
install and run story.

## Overview

After login (stubbed for MVP), users land on **Case Search** (`/processing`).
Shared nav reaches Processing (Stored, Law Rules) and Submission (Upload →
Client Info → Applications → Download).

- Processing APIs: `/api/processing/*` → FastAPI `:8000`
- Submission APIs: `/api/*` → Spring Boot `:8080`

Leave `VITE_API_URL` unset so calls go through the Vite proxy.

## Scripts

```bash
npm install
npm run dev                 # UI only
npm run dev:processing-api  # Python API
npm run dev:backend         # Spring Boot
npm run dev:all             # both APIs + UI
npm run dev:processing      # Processing API + UI
npm run dev:submission      # Spring Boot + UI
npm run test:run
npm run build
```

## Structure

```
src/
  App.jsx                 routes + AuthProvider + WorkflowProvider
  api/                    processing.js, laws.js, auth.js, upload.js
  pages/
    processing/           Case Search wizard
    stored/ laws/         Processing tabs
    auth/ upload/         Submission login + CHS upload
    client-info/ applications/ download/
  shared/AppNav.jsx       shared navigation
  state/WorkflowContext.jsx   Submission wizard state
tests/                    Vitest, mirrors src/
```
