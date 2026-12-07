# GreenLoop local QA

The root `package.json` orchestrates the QA modules without replacing or moving
`frontend/package.json`.

## Commands

- `npm run qa:health` runs the existing root and versioned API health endpoint tests.
- `npm run qa:backend` runs the backend pytest suite, excluding both migration test files.
- `npm run qa:frontend` runs Vitest, frontend lint, the TypeScript/production build,
  and Chromium browser tests.
- `npm run qa:security` runs existing authentication, role, ownership, and security
  hardening tests.
- `npm run qa:e2e` runs the existing complete backend lifecycle integration test.
- `npm run qa:local` runs all five modules and writes timestamped Markdown and JSON
  reports under `qa/reports/`.

## Prerequisites

Use the existing backend virtual environment (`backend/.venv`) with backend test
dependencies installed, plus Node/npm. Root `npm install` installs the QA-only
Playwright dependency; install its Chromium browser once with
`npx playwright install chromium`.

## Isolation and limits

Backend test processes are forced to use `sqlite:///:memory:` and a temporary
upload directory. Cloud storage credentials are blanked, and the existing pytest
fixture mocks cloud uploads. Migration tests are intentionally excluded. Test
accounts and passwords are synthetic; no production credentials are used.

Playwright runs the actual frontend in Chromium, but intercepts API requests.
The backend lifecycle test separately exercises the real FastAPI routes using
`TestClient` and isolated test data. A browser connected to a live backend,
production deployment checks, live cloud-storage checks, and dependency advisory
feed checks are **NOT IMPLEMENTED**. The report also records known deployment
limitations, including public upload URLs and forwarded-IP rate-limit behavior.
