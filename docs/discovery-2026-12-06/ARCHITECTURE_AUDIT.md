# GreenLoop V2.0 architecture audit

## Runtime and request flow

GreenLoop is a React/TypeScript single-page application and a modular FastAPI monolith. The existing service and repository boundaries are adequate for this release. No architecture changes were made.

```mermaid
flowchart LR
  UI[React Router and role pages] --> S[Typed frontend services]
  S --> API[FastAPI v1 routes and dependencies]
  API --> SV[Domain services]
  SV --> R[SQLAlchemy repositories and session]
  R --> DB[(SQLite locally / PostgreSQL target)]
  SV --> M[Media storage]
  SV --> E[Activity and notifications]
  E --> R
  M --> F[Disk fallback or cloud object]
```

`frontend/src/main.tsx` composes BrowserRouter, ThemeProvider and AuthProvider. App owns health state and route declarations. ProtectedRoute checks auth and role, then pages render through Layout, which houses navigation, notification and search controls. Pages use local hooks and typed service modules. Auth bootstrap reads a bearer token from local storage and reloads the current user. Theme and some settings persist in the browser. There is no shared request cache, and several clients separately implement URL construction, bearer headers and error parsing.

FastAPI `main.py` constructs the app and registers CORS, rate limiting, security headers, static media and centralized exception handling. `api/v1/router.py` aggregates endpoints. Pydantic schemas provide input validation and response serialization. Dependencies resolve the user from the JWT subject and database, enforce active status and check role. Services enforce object ownership or membership and orchestrate changes, with SQLAlchemy sessions injected per request. Repositories handle queries and writes. Activity and notification writers can commit separately from the initiating write. Exceptions use a standard error envelope and validation details are sanitized. Review logging of location context, email and connection failures for privacy.

## API and state boundaries

All groups below are under `/api/v1`, except the root and application-level health aliases, OpenAPI/docs and `/uploads`.

| API group | Consumers and contract |
|---|---|
| Auth | Login and register, collector registration pending approval, current user, profile and password update. AuthContext bootstraps identity and role. |
| Reports and collectors | Citizen create/list/detail, collector metrics and queues, claim and status transitions. Multipart accepts optional image data. |
| Admin and pickups | Admin management and report overrides, citizen request/cancel, scheduling/assignment, collector accept/start/complete, admin pickup actions. |
| Activity, notifications and analytics | Timelines, per-user notification list/unread/read state and admin aggregate endpoints. Notification bell polls; unread state is independently refreshed by the list. |
| Messaging | Conversation list/create, message list/send, read state and unread aggregate. Participant validation on server. UI polls; no WebSocket or external delivery. |
| Location and recycling centers | User location/consent, role-filtered map features, directory and admin writes. Map only emits features with valid coordinates. |
| Search and rewards | Role-bounded resource search, citizen leaderboard from deduplicated activities. Personal reward calculations run in the browser. |
| Health | Public API and root aliases query DB connectivity. The root health response is explicitly HTTP 200, including degraded status in the body. A status-only liveness check can therefore miss DB readiness. |

Example write path: citizen submits a report → frontend sends multipart with bearer token → endpoint resolves the citizen and validates fields → storage validates/decodes optional image → report repository persists the record → activity and notification services write related records → response carries report metadata and image path → the detail view resolves the image URL. Storage and database writes lack a shared failure-recovery boundary. Reading the report checks ownership, while the current local image URL bypasses that report check.

## Data model and migrations

| Data | Relationships |
|---|---|
| Users, reports, pickups | Users have role, active state and unique email. Reports link a citizen and optional collector. Pickups belong to a report and citizen with optional collector and operational actors. Report location text and nullable coordinates coexist. |
| Activity and notifications | Activity records can link actor and target users; notifications link their owner and optional actor. Entity type/ID fields describe affected resources. |
| Conversations, participants, messages | Membership is unique per user/conversation pair. Messages link thread and sender. No dedicated reward ledger or support-ticket table. |
| User locations and recycling centers | At most one location row per user, with consent and coordinates. Centers are independent directory rows with active state. |

- Static chain `d7209a984f11 → a827f4d0c119`. The baseline already creates nullable report coordinates and the active-pickup partial index. The untracked follow-up adds either missing coordinate column when upgrading recorded baseline variants and deliberately retains these columns on downgrade. It expects the report table to exist and inspects the online connection. Unversioned preexisting schemas may stop at the initial create operations. Compare model metadata, actual revision and schema on an approved copy before any reconciliation.
- Application lifespan calls `metadata.create_all`, then SQLite-specific PRAGMA/ALTER and an index statement inside a broad exception handler. PostgreSQL can skip that startup index branch when PRAGMA fails; the baseline migration already owns the index. A database being connectable or startable cannot establish schema parity. SQLite session configuration shows no explicit foreign-key enforcement initialization. Validate intentional constraint behavior per dialect.
- PostgreSQL support is present in dependency/config code, migration runner, Compose and Render templates. SQLite tests cannot validate PostgreSQL enum evolution, DDL locking, transaction behavior, timezone interpretation, partial-index predicate semantics, query performance or tenant TLS and backups. Existing application databases and migration state are **NOT VERIFIED**.
- Phase 12 needs approval for inventory on a protected clone, representative fixtures, fresh and legacy upgrades, drift/constraints checks, row counts and coordinate preservation, and recovery rehearsal. Existing database files remain unopened. Backup planning must cover encrypted PostgreSQL and media exports plus manifests and a tested restore with recorded RPO/RTO.

## Deployment paths and risks

- Local Vite proxies `/api` and `/health` to port 8000. Its config has no `/uploads` proxy; developers using a blank API base can get broken local relative media URLs. Compose Nginx proxies all three paths and serves the SPA fallback. The frontend environment template expects a direct local API origin.
- Hosted configuration describes Vercel static frontend with SPA rewrite, Render FastAPI with Alembic on start, and an external PostgreSQL URL (history names Neon). Hosted Vite needs the correct public API base and matching HTTPS CORS. Local media fallback on a hosted instance has no verified persistent volume. No provider state or traffic was inspected.
- Compose uses PostgreSQL 16 and named database/upload volumes, a multi-stage Node/Nginx frontend and a Python 3.11 backend with a non-root user. Compose parsed with synthetic settings. The Docker builds themselves were withheld because the repository-root build contexts have no effective root exclusions. `backend/Dockerfile` copies the backend directory, which can include a developer's environment, SQLite files, uploads and virtual environment from a dirty checkout. The nested Docker ignore files do not scope the root context. Contain the context and verify artifact contents before building from this workspace.
- Volume backups are implemented as a Compose database dump and media archive in `scripts/backup.sh`. No execution, off-site retention, provider recovery or rollback rehearsal was verified.
- Readiness, logs, capacity and API contracts need production-like verification. Likely load drivers are polling in multiple surfaces, client-side dashboard counts, analytics iterating event timestamps, broad map projections, and multiple event commits per domain operation. Measure with representative data before adding infrastructure or optimizing queries.
