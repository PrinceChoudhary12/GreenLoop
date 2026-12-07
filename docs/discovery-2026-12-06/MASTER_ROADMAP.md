# GreenLoop V2.0 master roadmap

The phase numbers below follow the requested release sequence. Phases 1–9 map the observed work by feature because the individual audit reports are unavailable. Historical milestones and Platform UI phases have their own numbering. Local implementation evidence and actual quality gates are summarized in [Project state](PROJECT_STATE.md) and [Production readiness](PRODUCTION_READINESS.md).

## Phase 11A — production signing-key validation complete

The discovery failure was reproduced and fixed in `backend/app/core/config.py`. Placeholder matching previously recognized an underscore spelling and missed the hyphenated spelling. One policy now checks strength, malformed characters and normalized placeholder spellings. The production aliases are checked case- and whitespace-insensitively. Valid key bytes are passed to JWT unchanged, and settings validation errors omit raw inputs. The original regression and focused suite passed, and combined QA recorded 406 passes with zero failures/skips. The production release remains blocked. See [production readiness](PRODUCTION_READINESS.md) for the verification record.

## Phase 11B — dependency security remediation complete

Updated the frontend resolution and backend dependency floors, including the multipart parser and compatible FastAPI/Starlette versions. The patched candidate graphs reported zero npm and Python findings, and combined QA recorded 406 passes. The developer's original Python environment and the Dockerfiles were preserved. See [production readiness](PRODUCTION_READINESS.md) for the per-advisory register and verification.

## Phase 11C — Docker build-context hardening and verification complete

Both repository-root contexts use one verified allowlist and narrow COPY paths. Linux ARM64 images built, ran as non-root and passed inspection and disposable PostgreSQL smoke testing. The patched frontend image scanned clean; Debian findings without vendor fixes and the upstream PostgreSQL image's critical/high findings remain release blockers. See [production readiness](PRODUCTION_READINESS.md) for candidates, scan dispositions and QA. Resolve or formally disposition remaining release image findings before promotion.

## Phase 11D — session revocation complete in isolation

SEC-02 uses a persisted per-user authentication version. Password changes rotate the version with the hash in a single conditional write, and the shared JWT dependency validates it. PostgreSQL migration, multi-instance revocation, restart and a signing-key rotation rollback rehearsal passed on disposable data. Combined QA passed 432 executions. Phase 12 must validate `b71d3c5f84e2` against an approved existing-data copy, plan the one-time reauthentication, and enforce the version-aware rollback policy.

## Phase 11E — trusted proxy identity and shared rate limiting complete locally

SEC-03 uses transport-peer trust and PostgreSQL-backed shared counters. Disposable two-instance PostgreSQL and Nginx checks passed, and combined QA passed 488 executions. Hosted ingress stays a staging gate. Phase 12 must include counter revision `c5924ef36ad1` after authentication revision `b71d3c5f84e2` and validate approved data copies and rollback.

## Phase 11F — report media privacy and lifecycle complete locally

Private local writes, report-scoped authorization, image normalization and cleanup passed isolated checks. Existing public provider objects still require separately approved migration and access cutoff. Hosted storage remains a release gate.

## Phase 11G — report concurrency and transaction consistency complete locally

Parent report locks serialize report and pickup mutations. Workflow changes, activity and in-app notifications commit together. Two PostgreSQL-backed API instances passed the claim, duplicate-pickup, closure and completion races. Combined QA recorded 499 passes. Target-architecture rescans and hosted verification still gate release.

## Phases 1–10 — recovered work and remaining verification

| Phase and status | Observed completion | Remaining work, dependencies and blockers | Acceptance, verification and deliverable |
|---|---|---|---|
| 1. Foundation — implemented | Layered FastAPI, React shell, health, ORM, test infrastructure. | Depends on installed runtimes. Readiness semantics and reproducible QA still open. | Unit and build gates, readiness distinguishes degraded DB; deliver runtime and API entry-point inventory. |
| 2. Citizen and authentication — remediation verified in isolation | Citizen and collector registration, active-user login, RBAC, profile, report entry/display, verified signing-key validation and password-change revocation. | Apply the auth-version migration under Phase 12 and validate staging behavior. Report client/server and media coverage depend on 12–13. | Citizen and collector sign-up, approval, sign-in and rejection journeys pass; deliver auth/report contracts and regressions. |
| 3. Collector workspace — implemented in isolation | Queues, metrics, self-claim and report status transitions. | Depends on 2 and 11 for permission and atomic claim, 12–13 for realistic integration. | One valid claimant, invalid roles denied, correct status UI; deliver collector journey and concurrency evidence. |
| 4. Admin workflows — implemented in isolation | Moderation, report controls, assignment and platform metrics. | Depends on 2–3 and 11 role/assignment remediation. Browser and database validation open. | Admin actions and cross-role negative paths pass; deliver approvals, assignment and audit workflow evidence. |
| 5. Pickups — implemented in isolation | Citizen request, schedule, assign, accept/start/complete/cancel, active uniqueness built into baseline. | Depends on report and collector workflows. Concurrent close/request and PostgreSQL constraints need 11–13. | No duplicate active pickups, invalid transitions fail, pickup/report state agrees; deliver lifecycle and race regression evidence. |
| 6. Notifications and activity — implemented in isolation | In-app bell/center and timelines; API scope and unread actions. | Depends on domain writes. Verify event consistency and retention in 11–13. | Valid events once, ownership enforced, read state converges; deliver event-to-UI checks. |
| 7. Analytics — implemented in isolation | Admin KPIs, categories, time trends and collector performance. | Needs production dialect, volumes and performance budget from 12 and 14. | Compare fixtures and expected metrics across date ranges and roles, verify budget; deliver analytics contract and measurements. |
| 8. Recycling and location — partial | Directory/admin CRUD, consent, role-filtered schematic map. | Depends on 11 privacy and 12 schema. Real report coordinates and consent consistency open; basemap optional. | Verify directory, valid coordinates, consent revocation and mobile permissions; deliver location policy and regression results. |
| 9. Platform UI and engagement — partial | Responsive shell, theme, profiles, messages, search, FAQ, rewards code. | Depends on 2, 6, 11 and 13–14. Verify client/server parity, accessibility and responsive flows. Decide scope for tickets and rewards enhancements. | Core role pages work at supported viewports with keyboard; help accurately reflects scope, rewards agree with API; deliver UI regression and scope record. |
| 10. Cross-module security/API audit — discovery complete | Phase 10 report recovered and rechecked; local QA and advisories reviewed. | Live ingress, media, dependencies and transaction behavior roll into 11–17. Historical module audit documents unavailable. | All findings have a disposition, owner phase and verification method; deliver this discovery package. |

## Phases 11–20 — release execution

| Phase and status | Existing work | Remaining work, dependencies and blockers | Acceptance, verification and deliverable |
|---|---|---|---|
| 11. Security remediation — COMPLETE LOCALLY | 11A–11G remediations and zero findings on the three tested ARM64 images in 11H. | Rebuild and scan the target architecture. Verify hosted ingress and any historical provider access cutoff in staging. | Candidate scans, proxy trust, media privacy and workflow concurrency evidence. |
| 12. Database reconciliation — BLOCKED for existing data | Fresh PostgreSQL initialization, populated baseline upgrade, disposable SQLite checks, PostgreSQL restore and media decode. | Authorize and identify a protected source copy. Inspect revision, schema drift, integrity, and media inventory, then rehearse the actual transfer. | Compare schema, rows, references and restore timing before approving rollout. |
| 13. Browser integration — PARTIAL | Real Chromium covers citizen signup, report and photo, pickup completion, and photo authorization. Admin and collector browser sign-in and citizen notification read state also passed. Staff mutations use the running API. | Expand live UI coverage for admin and collector and launch-critical messaging, notifications, map consent, directory and rewards. | Cover critical flows and negative paths across all roles. |
| 14. Performance and accessibility — PARTIAL | Staff routes split into lazy chunks. Initial JS is 439.02 kB minified. Mobile registration keyboard smoke passed. Loopback readiness p95 was 25.5 ms. | Representative API and SQL load, resource and pooling measurements, contrast and assistive technology checks, lint and upstream test client triage. | Confirm representative workload and WCAG 2.2 AA evidence. |
| 15. Production infrastructure — design COMPLETE LOCALLY | Recommended single Docker VPS with TLS and private volumes. | Approve provider, regions, data retention, budget and operating owner before provisioning. | Verify live TLS, secrets, ingress peer trust and recoverability. |
| 16. Docker and CI/CD — PARTIAL | Workflow for install, tests, audits, image build and scan, Chromium, migration and restore. Local candidate checks ran. | Review and publish clean Git revision with approval. Run GitHub Actions and target-architecture verification. Resolve build input pinning and promote exact artifacts by digest. | Required check recorded on the release SHA and immutable images. |
| 17. Staging — not verified | Hosted manifests and local deployment docs. | Obtain staging authorization, use synthetic users and isolated services; validate ingress, migrations, media and all critical journeys. Depends on 15–16. | Deployed revision confirmed, probes green, role and privacy tests pass under real TLS, alerts and recovery rehearsal exercised. Deliver staging URL and sign-off. |
| 18. Public HTTPS deployment — gated | Hosted routing and environment declarations. | Obtain explicit rollout approval. Configure DNS/TLS, apply reviewed migration workflow, release staged artifact, verify public browser/client and response health. Depends on 17, plus backup/rollback readiness from 19. | Public domain and certificate verified, production revision and readiness verified, launch journey works with authorized smoke identities. Deliver URL, version and rollout record. |
| 19. Monitoring, backup and rollback — partial | Health endpoint and Compose backup script. | Prepare alerts and recovery before Phase 18. After release validate probes and alert routing, encrypted DB/media backups, off-site/managed retention, restore and compatible rollback. Depends on 15–17, with production validation after 18. | Alert delivery and restoration evidenced, agreed RPO/RTO measured, real rollback path verified under an approved drill. Deliver operations dashboard, backup schedule and recovery/rollback runbooks. |
| 20. Stable release and handover — gated | Existing development and deployment guides and this audit. | Close release blockers, track remaining scope, ownership and incident contacts, record credentials locations without values, complete post-release watch. Depends on 18–19. | Release owner accepts quality and operation gates, public URL/version and verification are recorded, next maintenance window documented. Deliver stable release notes and operational handover. |

Phase 19 preparation is a precondition for Phase 18. Phase 19 production validation follows rollout. Continue through the defined acceptance gates and request authorization for destructive database operations, provisioning, costs or public changes.

## Final execution checkpoint

- Stage 1 is COMPLETE AND VERIFIED for the separate loopback stack. Its operator wrapper and synthetic credentials are under the Git-ignored local deployment directory.
- Stage 2 is COMPLETE LOCALLY for the tested role journeys. The additional live browser test covers profile, messaging, rewards, analytics and policy denials.
- Stage 3 is COMPLETE LOCALLY for the documented QA scope. Controlled load, browser workflows, automated accessibility, fresh source installation, scans, migrations, restore and frontend rollback passed. Manual assistive-technology checks and the hosted CI run remain open.
- Stage 4 is BLOCKED for protected data access. Source locations were identified from metadata and the copy plan is ready for approval.
- Stage 5 is COMPLETE LOCALLY for workflow and publication preparation, with the release SHA check pending authorized publication.
- Stage 6 is COMPLETE LOCALLY for architecture and pricing evaluation. Linux ARM64 is the intended platform.
- Stage 7 is BLOCKED pending external staging approval and independently approved public rollout.

### Publication and free staging preparation

- GitHub release publication is COMPLETE AND VERIFIED for the initial release commit with successful ARM64 hosted CI. Follow-up verification runs on the same dedicated branch.
- Local theme and deprecation remediation is COMPLETE LOCALLY within the documented scope. Manual screen-reader checks and behavior-preserving lint refactors remain open.
- OCI staging instructions, project-scoped Compose settings, and synthetic hosted browser tests are prepared. Staging and public production remain BLOCKED pending their respective approvals.
