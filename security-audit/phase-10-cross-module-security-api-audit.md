# GreenLoop V2.0 — Phase 10 Cross-Module Security & API Audit

**Review date:** 2026-12-03

**Review mode:** Read-only static source review

**Overall assessment:** No confirmed critical or high-severity vulnerability. One confirmed medium-severity session invalidation weakness and several conditional or potential risks require attention. Deployment behavior and concurrency properties were not verified.

## Scope and method

The review covered the security-relevant authentication, authorization, API, storage, frontend, configuration, and repository areas cited below. It was static only: no tests, API requests, migrations, dependency advisory queries, or runtime checks were run. The previously reported 393-pass QA run is not treated as proof of the controls in this report.

The review did **not** access, read, stat, hash, query, migrate, or otherwise touch `backend/greenloop.db`. It did not inspect, enumerate, read, modify, or access existing uploads. No production credentials or real user data were used. Secret values are intentionally omitted.

## Executive summary

- **Confirmed:** Changing a password does not invalidate already-issued bearer tokens. The existing test at `backend/tests/test_auth.py:391-455` explicitly expects the prior token to remain accepted.
- **Conditional/high-risk:** Production may use a source-defined development signing-secret fallback if the deployment does not explicitly set production configuration. The actual deployment environment was unavailable, so exploitation is **not confirmed**.
- **Conditional risks:** The rate limiter trusts the first raw `X-Forwarded-For` value; `/uploads` is mounted without authentication; original image bytes (including possible EXIF/GPS metadata) are retained; failed report creation may leave an uploaded file; report-claim and closure checks may race under concurrent requests.
- Backend authorization and relevant ownership checks appear present in reviewed code. These are source-level observations, not runtime guarantees.
- Password recovery, refresh tokens, and server-side logout/revocation were not found in the reviewed auth routes.
- CORS, security headers, HTTPS/proxy configuration, storage ACLs, dependency advisories, deployment settings, and database concurrency behavior remain unverified.

## Area classifications

| # | Audit area | Classification | Assessment |
|---|---|---|---|
| 1 | Authentication and sessions | **FINDING / NOT IMPLEMENTED** | Password change leaves current bearer tokens valid (GL-AUTH-001). No password-recovery, refresh-token, or server-side revocation/logout route was found in the reviewed auth router. |
| 2 | Role-based authorization | **PASS** | Reviewed dependencies enforce active-account and role checks. The admin service protects the last active administrator in source. Runtime and database-lock behavior were not tested. |
| 3 | IDOR and ownership | **PASS** | Reviewed report, pickup, messaging, profile, and notification paths perform owner, assignment, or participant checks. This is a source review only. |
| 4 | API validation and error handling | **PASS / NOT VERIFIED** | Relevant schemas constrain inputs, errors are sanitized, and reviewed pagination is bounded. Unknown-field handling varies by schema. Invalid/oversized requests and concurrent transactions were not exercised. |
| 5 | CORS and HTTP security | **NOT VERIFIED** | CORS and security middleware exist, but deployed origins, proxy behavior, HTTPS termination, and runtime header enforcement were unavailable. See GL-CONFIG-001 and GL-RATE-001. |
| 6 | Data privacy | **FINDING / NOT VERIFIED** | Public media serving and possible EXIF/GPS retention are evidenced (GL-MEDIA-001, GL-EXIF-001). Messaging participant data, analytics/audit-log contents, and deployed media ACLs were not exhaustively verified. |
| 7 | File upload security | **FINDING / NOT VERIFIED** | Source contains content/size/image checks and generated filenames. Public access, EXIF retention, and possible orphan files need remediation or environment-specific verification. Existing uploads were not accessed. |
| 8 | Database and query safety | **PASS / NOT VERIFIED** | Reviewed query construction uses SQLAlchemy expressions and bounded pagination. Report claim/closure concurrency and migration/schema behavior were not runtime-tested (GL-RACE-001). No migrations were run. |
| 9 | Frontend security | **PASS / NOT VERIFIED** | Token storage and route checks were reviewed; no raw HTML injection sink was identified in reviewed frontend source. `localStorage` remains readable to successful same-origin script execution. Browser logs and all frontend code paths were not exhaustively verified. |
| 10 | Dependencies and configuration | **NOT VERIFIED** | No advisory feed or deployment configuration check was performed. Version ranges, source-defined development defaults, and conditional production checks are noted under GL-CONFIG-001. |

## Findings summary

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟡 MEDIUM | `backend/app/services/auth_service.py`; `backend/app/core/deps.py`; `backend/app/core/security.py` | 125-138; 19-55; 29-56 | Password changes do not invalidate existing bearer tokens (GL-AUTH-001) | 9/10 |
| 2 | 🟠 HIGH | `backend/app/core/config.py` | 15-16, 30, 91-101, 168-184 | Potential use of the source-defined development JWT signing-secret fallback if production configuration is omitted (GL-CONFIG-001) | 8/10 |
| 3 | 🟡 MEDIUM | `backend/app/core/rate_limit.py` | 100-118 | Raw forwarded-IP header can select the rate-limit identity if the ingress passes it through (GL-RATE-001) | 8/10 |
| 4 | ⚪ LOW | `backend/app/main.py` | 96-100 | `/uploads` is mounted without authentication; access is public to a URL holder (GL-MEDIA-001) | 9/10 |
| 5 | 🟡 MEDIUM | `backend/app/services/storage_service.py` | 113-129, 146-148 | Original image bytes are stored, preserving possible EXIF/GPS metadata (GL-EXIF-001) | 8/10 |
| 6 | ⚪ LOW | `backend/app/services/report_service.py` | 46-61 | A storage write before a report database write may leave an orphan file after failure (GL-STORAGE-001) | 7/10 |
| 7 | 🟡 MEDIUM | `backend/app/services/report_service.py` | 150-185, 244-262 | Report claim/closure checks may race under concurrent operations (GL-RACE-001) | 7/10 |

Severity for conditional findings reflects potential impact if their stated preconditions hold; it does not mean the production condition was observed.

## Complete findings register

### GL-AUTH-001 — Password change leaves existing bearer tokens valid

- **Severity:** MEDIUM
- **Affected files/lines:** `backend/app/services/auth_service.py:125-138`; `backend/app/core/deps.py:19-55`; `backend/app/core/security.py:29-56`.
- **Status:** Confirmed in source and asserted by an existing test.
- **Evidence:** Password change updates the password hash. Token validation checks signature/expiry and loads the active user, but the reviewed path does not check a session version, revocation record, or password-change timestamp. `backend/tests/test_auth.py:391-455` changes a password and expects the old token to continue working.
- **Safe reproduction approach:** In an isolated test using a synthetic account, issue a token, change the password through the test API, then request `/auth/me` with the original token. The existing test describes this behavior; this audit did not execute it.
- **Potential impact:** A stolen bearer token can remain usable for its remaining lifetime after the owner changes their password, including for administrative accounts.
- **Recommended remediation:** Add server-checked session invalidation, such as a per-user token version or password-change timestamp, and reject tokens issued against an older value.
- **Automated regression test:** An existing test covers the behavior but currently asserts acceptance, so it is not protective coverage. Change it to assert rejection after remediation.
- **Confidence:** 9/10.

### GL-CONFIG-001 — Development signing-secret fallback may be used if deployment mode is omitted

- **Severity:** HIGH (conditional)
- **Affected file/lines:** `backend/app/core/config.py:15-16, 30, 91-101, 168-184`.
- **Status:** Source behavior confirmed; production exposure is not verified.
- **Evidence:** The configuration has development defaults and applies strict checks conditionally when `APP_ENV` indicates production. The reviewed production example sets production mode, but the actual deployment environment was not available. No secret value is reproduced here.
- **Safe reproduction approach:** In an isolated configuration test, omit `APP_ENV` and external signing-secret configuration, then assert that startup refuses a production-like deployment rather than accepting development defaults. This audit did not run that test.
- **Potential impact:** If a production service runs without explicit production mode and a source-defined fallback, an attacker who knows that fallback could potentially forge accepted tokens. The deployment precondition is unknown.
- **Recommended remediation:** Require explicit production mode and an externally provisioned strong secret at startup; fail closed if either is missing or development defaults are active.
- **Automated regression test:** Configuration tests exist, but coverage of the omitted-`APP_ENV` deployment case was not established during this static review; tests were not run.
- **Confidence:** 8/10.

### GL-RATE-001 — Rate-limit identity trusts the raw forwarded-IP header

- **Severity:** MEDIUM (conditional)
- **Affected file/lines:** `backend/app/core/rate_limit.py:100-118`.
- **Status:** Raw-header behavior is confirmed; bypass depends on deployed proxy behavior.
- **Evidence:** The limiter uses the first `X-Forwarded-For` value as the client IP without an application-level trusted-proxy check. Limits are applied per process. Whether an ingress strips or overwrites caller-supplied values was not verified.
- **Safe reproduction approach:** In an isolated test client with a synthetic rate-limit bucket, send requests with different forwarded-IP values and observe whether they select different buckets. Verify the production ingress separately to ensure client-supplied values are normalized. No requests were made for this audit.
- **Potential impact:** If untrusted forwarded headers reach the application, a caller may evade per-IP rate limits, reducing protection against brute force or request floods.
- **Recommended remediation:** Derive client IP only from explicitly trusted proxies; configure the ingress to overwrite forwarded headers and test the end-to-end trust boundary.
- **Automated regression test:** No targeted trusted-proxy regression test was identified in the reviewed evidence; tests were not run.
- **Confidence:** 8/10.

### GL-MEDIA-001 — Uploaded media is served without authentication

- **Severity:** LOW (privacy impact depends on intended visibility and URL exposure)
- **Affected file/lines:** `backend/app/main.py:96-100`; storage URL behavior in `backend/app/services/storage_service.py:138-151,154-215`.
- **Status:** Public-serving behavior is confirmed; unintended disclosure is not established.
- **Evidence:** The application mounts `/uploads` without authentication, and storage returns local paths or public-style cloud URLs. This confirms that a person who has a URL can request the media without an application login; it does not establish how URLs are shared or the intended privacy policy.
- **Safe reproduction approach:** In an isolated test using a newly created synthetic upload under a temporary directory, request its URL without credentials and verify the configured access behavior. Do not use existing uploads.
- **Potential impact:** Sensitive report images may be disclosed if URLs are exposed or if private media was intended.
- **Recommended remediation:** Define and document media visibility. If media is private, use authenticated authorization or short-lived signed URLs and ensure storage ACLs match. Avoid changing access behavior without a reviewed migration/compatibility plan.
- **Automated regression test:** No focused media-authorization test was identified in the reviewed evidence; tests were not run.
- **Confidence:** 9/10.

### GL-EXIF-001 — Image metadata may retain GPS/location data

- **Severity:** MEDIUM (conditional on metadata being present and media being accessible)
- **Affected file/lines:** `backend/app/services/storage_service.py:113-129, 146-148`.
- **Status:** Original-byte storage is confirmed; exposure depends on metadata content and media visibility.
- **Evidence:** The service validates/decodes images but writes the original bytes instead of re-encoding them to remove metadata. The public media behavior is described in GL-MEDIA-001. This audit did not inspect any uploaded file.
- **Safe reproduction approach:** Use a synthetic image with test-only EXIF GPS metadata in a temporary upload directory; compare the stored output’s metadata in an isolated test. Do not use real or existing user images.
- **Potential impact:** GPS coordinates or other personal metadata embedded by a device may be retained and exposed with the image.
- **Recommended remediation:** Strip EXIF and other unnecessary metadata by re-encoding images before persistence, or explicitly document and consent to metadata retention; keep authorization consistent with the media privacy policy.
- **Automated regression test:** No focused metadata-stripping test was identified in the reviewed evidence; tests were not run.
- **Confidence:** 8/10.

### GL-STORAGE-001 — Failed report persistence may leave an orphan upload

- **Severity:** LOW
- **Affected file/lines:** `backend/app/services/report_service.py:46-61`.
- **Status:** Potential risk based on operation ordering; failure cleanup was not verified.
- **Evidence:** The report service stores the uploaded file before creating the report record. No cleanup path was identified in the reviewed service flow. The database and upload directory were not accessed.
- **Safe reproduction approach:** In an isolated test with an in-memory database and temporary upload directory, force the report insert to fail after a synthetic upload succeeds, then check whether the temporary file is removed. No such test was run.
- **Potential impact:** Repeated failed writes can leave unused files and consume storage.
- **Recommended remediation:** Add compensating cleanup on database failure or stage uploads until the database operation succeeds; make cleanup errors observable.
- **Automated regression test:** No failed-database-write cleanup test was identified in the reviewed evidence; tests were not run.
- **Confidence:** 7/10.

### GL-RACE-001 — Report claim and closure checks may race

- **Severity:** MEDIUM (potential workflow-integrity risk)
- **Affected file/lines:** `backend/app/services/report_service.py:150-185, 244-262`.
- **Status:** Potential; no concurrent exploit or database behavior was verified.
- **Evidence:** The report-claim and report-closure flows check current state and later write status/assignment without a reviewed conditional update or row lock in those paths. Database isolation/locking behavior was not tested. Pickup completion uses a transaction for its related updates (`backend/app/services/pickup_service.py:410-453`).
- **Safe reproduction approach:** In an isolated database test, synchronize two synthetic collector requests so they both reach the claim check before either writes; assert only one assignment succeeds. Similarly test concurrent closure and pickup creation. Do not run against the existing database.
- **Potential impact:** Concurrent operations could result in duplicate claims or inconsistent report/pickup state, depending on database isolation and constraints.
- **Recommended remediation:** Enforce state transitions atomically with conditional updates/row locks and database constraints as appropriate; verify behavior against the supported database engines before changing schema.
- **Automated regression test:** No focused concurrent-claim or closure-race test was identified in the reviewed evidence; tests were not run.
- **Confidence:** 7/10.

## Missing security features and unverified areas

- **Not implemented in reviewed auth routes:** Password recovery, refresh tokens, and server-side logout/token revocation were not found in `backend/app/api/v1/endpoints/auth.py:19-131`. Frontend logout clears its local token (`frontend/src/context/AuthContext.tsx:63-68`), which does not revoke a copied bearer token.
- **Not verified:** Actual production `APP_ENV`, secret injection, CORS origin list, TLS termination, security-header behavior, and reverse-proxy normalization.
- **Not verified:** Cloud-storage ACLs, deployment object visibility, message-participant response minimization, admin analytics/audit-log data exposure, and browser console logging across the complete application.
- **Not verified:** Database-specific locking/isolation, migration/schema compatibility, and transaction behavior. No migration or database operation was performed.
- **Not verified:** Current dependency advisories. Local manifests alone do not establish whether versions are vulnerable or outdated.
- **Review scope:** The review covered cited security-relevant source areas, not every unrelated repository file. No runtime tests were run.

## Safe remediation order

1. Require explicit production configuration and a provisioned signing secret; fail startup on development defaults in deployment (GL-CONFIG-001).
2. Implement token invalidation on password change and add server-side revocation semantics if logout/recovery requirements need them (GL-AUTH-001).
3. Establish and test the trusted-proxy boundary for rate limiting (GL-RATE-001).
4. Decide and document media visibility, then address authentication/signed URLs and metadata stripping where private content or GPS data is possible (GL-MEDIA-001, GL-EXIF-001).
5. Add compensating cleanup for failed report persistence (GL-STORAGE-001).
6. Make report assignment and closure transitions atomic, then test with concurrent synthetic requests (GL-RACE-001).
7. Run a dependency advisory scan and deployment configuration review as a separate approved task; neither was performed here.

## Recommended regression tests

| Finding/area | Recommended isolated test |
|---|---|
| GL-AUTH-001 | Password change invalidates a previously issued token; assert `/auth/me` rejects the old token. |
| GL-CONFIG-001 | Missing production mode/secret fails startup; valid production configuration succeeds without printing secret values. |
| GL-RATE-001 | Untrusted forwarded headers cannot select arbitrary limiter identities; trusted proxy behavior is explicit. |
| GL-MEDIA-001 | Access a synthetic private upload without credentials and assert the documented authorization behavior. |
| GL-EXIF-001 | Upload a synthetic image containing test GPS metadata and assert stored output has sensitive metadata removed. |
| GL-STORAGE-001 | Force a report database write failure after a temporary upload and assert cleanup or safe staging behavior. |
| GL-RACE-001 | Concurrent synthetic report claims and closure requests produce a single valid state transition. |
| PASS source areas | Keep citizen/collector/admin authorization, inactive-account rejection, object ownership, pagination bounds, and sanitized-error cases in the isolated backend regression suite. |

No tests were run as part of this audit. The test recommendations above are not claims of existing coverage.

## Safety and change record

- Application source code was not modified.
- No database was accessed or changed; `backend/greenloop.db` was not accessed.
- Existing uploads were not accessed or changed.
- No production credentials or real user data were used.
- No staging, commit, push, tag, release, or deployment operation was performed.
- This report is the only file created for this audit: `security-audit/phase-10-cross-module-security-api-audit.md`.
