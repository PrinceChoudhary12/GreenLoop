# GreenLoop V2.0 production readiness

**Production release remains blocked.** Phase 11C fixed the root build context and verified ARM64 candidate images. The Debian and PostgreSQL image findings, remaining application security work, Phase 12 migration approval and staging verification remain open.

## Phase 11F private report media

The application now exposes an authenticated report-scoped image route and removes unrestricted static upload serving. The response references the authorized endpoint. The owner, assigned or qualifying queue collector, and administrator may access the image under the current report rules. Protected media uses no-store headers. The browser obtains a short-lived object URL from an authenticated response and releases it when the component is replaced or unmounted.

JPEG, PNG and WebP uploads retain allowed signature, extension, byte and pixel bounds. The server applies EXIF orientation before re-encoding pixels and removes metadata. Local writes use new exclusive filenames with owner-only permissions. A failed pre-commit flush removes the new object. An uncertain commit keeps the private object for reconciliation instead of risking deletion of a committed attachment. No schema migration is needed.

Valid historical UUID-named local files are served through authorization and sanitized in memory. Arbitrary paths, linked files and provider URLs are rejected. New writes use the private local volume. The previous public-URL Cloudinary and Supabase upload paths were removed. Production must have durable private storage before launch. Supabase private buckets can support a backend-controlled authenticated read path after provider verification. [Supabase storage access model](https://supabase.com/docs/guides/storage/buckets/fundamentals)

Historical cloud migration requires separate approval. Inventory references on an approved copy, export from configured providers, normalize into private storage, verify file count, image availability and authorization, then switch references with a rollback manifest. Only after the cutover is verified, disable historical public access and invalidate provider caches under the approved plan. Existing objects and data were untouched.

Focused tests passed 23 cases. Combined QA passed 495 executions with zero failures/skips. The disposable PostgreSQL and Nginx smoke verified multipart upload, anonymous rejection, authorized image retrieval, application startup and clean shutdown. Hosted providers and historical media migration remain unverified.

## Phase 11G workflow transaction consistency

Report claim, assignment, status and pickup mutations serialize on the parent report row in PostgreSQL. SQLite uses a database writer lock for the same paths. The existing active-pickup unique index remains an independent invariant. Terminal reports reject reopening. A retry of the same current assignment returns the existing state, and conflicting assignments must go through the active pickup. Report status and pickup completion, activity and in-app notifications commit in the same transaction. The system still needs a separate product decision for idempotency keys on independent new report submissions.

The focused workflow suite passed 41 cases and combined QA recorded 499 passes with zero failures/skips in 105.03 seconds. On two disposable PostgreSQL 16.15 API instances, simultaneous claims produced one winner and one activity row. Duplicate pickups and closure-versus-pickup each admitted only one operation. Concurrent completion resolved the report and created one notification. Two frontend tests cover bearer retrieval, the unavailable state and release of the object URL. Existing data was outside the rehearsal.

## Phase 11E proxy identity and shared rate limits

Two disposable baseline assertions failed. A direct request selected its supplied forwarding value instead of the transport peer. Two independent limiter objects each accepted a request against what should have been one shared quota. The old process-local map lost its counters on restart and sized its state by the incoming identity strings. Nginx previously appended the caller's forwarded chain, and Uvicorn could also interpret proxy metadata.

### Trust policy

The application owns IP resolution and all supported Uvicorn entrypoints disable proxy-header rewriting. Direct mode is the default. Forwarded mode requires a validated comma-separated list of exact peer IPs or narrowly controlled CIDRs in `TRUSTED_PROXY_NETWORKS`. Wildcards, scoped addresses and conflicting mode settings fail validation. An untrusted transport peer cannot select its rate identity. For a trusted peer, the app walks ordered `X-Forwarded-For` values from the nearest hop to the first untrusted IP. It uses canonical IPv4 and IPv6 forms. Missing values, an invalid trusted suffix or an entirely trusted chain fall back to the transport peer. The application ignores other forwarding headers for rate identity.

| Topology | Expected boundary |
|---|---|
| Local Uvicorn or direct ingress | `PROXY_MODE=direct` with an empty trust list. Requests use the socket peer. |
| Compose | The reserved frontend address is the backend's only trusted proxy by default. Nginx replaces `X-Forwarded-For` with its observed peer. The backend has no published port. Set `GREENLOOP_NETWORK_SUBNET` and `GREENLOOP_FRONTEND_IP` together if the reserved network conflicts with an existing one. |
| Hosted API and SPA | Render's startup declares forwarded mode and requires explicitly configured provider peers. Vercel's static SPA is outside the API transport trust boundary unless a separately verified API proxy is introduced. Provider peer ranges, header ordering/sanitization, TLS redirect behavior, and any intermediary ahead of Nginx are **NOT VERIFIED**. Verify them in staging before setting the production allowlist. |

### Counter policy and migration

PostgreSQL is already a production dependency and provides the row-level atomic insert/update required across workers and instances. SQLite uses the same fixed-window policy locally. Redis would add a service, credentials and availability management. In-process counters remain unsuitable for shared quotas. [PostgreSQL 16 INSERT and ON CONFLICT](https://www.postgresql.org/docs/16/sql-insert.html)

- Each normalized IP gets a separate authentication bucket (default 30 per UTC minute) for login, citizen/collector registration, and password change. Other API traffic, including multipart report submission, shares that IP's general bucket (default 150). Health and static media remain outside these quotas. Account-based throttling was omitted to avoid an unauthenticated account-lockout mechanism. NAT clients share a bucket, so measure launch traffic against the configured defaults.
- The database clock defines the minute. A conditional upsert admits only requests below the limit and commits before dispatching the route. Rejected calls receive 429 and a `Retry-After` up to the minute boundary. A fixed window can admit consecutive bursts on either side of that boundary. Store errors terminate metered calls with a generic 503 and five-second retry guidance. Production rejects disabled limits. Use identical limits and trust configuration on every backend instance.
- The composite key stores one row per window, category and IP. Each charge prunes at most 32 rows older than the previous minute, using the window-leading primary key and PostgreSQL `SKIP LOCKED`. The current and previous windows may remain during traffic. Idle systems can retain physically expired rows until traffic resumes, and peak volume depends on active identity count. Monitor table size, connection-pool pressure and cleanup lag under staging load. Metered calls perform a database clock read, a conditional upsert and a bounded delete in one transaction.
- Alembic `c5924ef36ad1` appends the counter table after auth revision `b71d3c5f84e2`, preserving coordinate reconciliation and user data. Apply it to approved targets in Phase 12 before routing traffic to the new application. Downgrading the limiter revision discards transient counters and leaves account versions intact. Keep old workers off production ingress during rollout or rollback, and repeat the proxy and shared-quota smoke checks after any topology change.

### Phase 11E verification

Focused proxy, quota and settings checks passed 78 cases. Authentication and role regression checks passed 51. Five isolated SQLite migration tests passed. No existing database or volume participated.

Standalone QA passed 234 backend, 138 Vitest plus one Chromium, and 112 security cases. Combined QA recorded **488 passed, 0 failed, 0 skipped in 95.11 seconds**, with WARN status. This covers **373 distinct cases**, with 115 repeated backend executions from health, security and lifecycle. The five migration cases ran separately. Chromium used the authorized loopback setup and mocked API responses. TypeScript and Vite passed. The build retained one bundle warning, Oxlint reported 17 warnings and zero errors, and the existing Starlette deprecation categories remain.

On disposable PostgreSQL 16.15, upgrade, downgrade and re-upgrade preserved a seeded account's authentication version. A local smoke run placed Nginx and two backends with two workers each on a private Docker network. Across 24 concurrent requests split between the backends, exactly six reached the endpoint and 18 received 429. The direct and Nginx requests charged the same verified client quota even when presented with synthetic forwarded metadata. Restarting a backend kept the exhausted quota. The observed Retry-After was 57 seconds, and the next database minute accepted requests again. Registration, login, password change, JWT revocation and fresh login passed. Stopping the disposable PostgreSQL service produced the generic 503 response.

The 100 serial charge transactions measured 0.73 ms median and 0.88 ms p95 on local Linux ARM64 Docker. SQL tracing recorded one SELECT, one INSERT/upsert and one DELETE per charge, excluding transaction control and pool checks. The observed cleanup plan took an index scan on `rate_limit_counters_pkey`. The first request removed 32 of 96 expired rows and subsequent requests removed the rest. The concurrent smoke round took 79.7 ms including proxy checks. These measurements use a small local dataset and do not establish hosted capacity or latency under representative load.

The backend candidate used image ID `sha256:8c9e283d62b4370aebc26a109da43473861d6777a2ab6d9f1259387b98eb3be7` as `appuser`. Nginx used image ID `sha256:6447c6824470acef795061718fb0085d234eb930b198770a034a23b887030f2f` as `nginx`. Compose interpolation passed with synthetic settings. No public ports were published. Phase 11C base-image findings remain open for Phase 11H.

## Phase 11D session revocation

Before remediation, an isolated password-change regression observed HTTP 200 from the shared current-user endpoint when using the prior JWT after a successful password change. The endpoint validated the signature, expiry and active user, while the password write only replaced the bcrypt hash.

Each user now has a database-backed `auth_version` initialized to zero. JWTs retain subject, role, issuance and expiry claims and carry the version that corresponds to the verified password snapshot. The monotonic version distinguishes tokens issued in the same second and survives process restarts and traffic across instances. The shared current-user dependency rejects missing, malformed or mismatched versions with the existing 401 envelope. Roles and active status are still read from the database. The password update compares the verified version and active state in the same SQL write that replaces the hash and increments the version. A competing write receives a conflict or an unauthorized response, depending on whether authentication saw the committed change. Failed validation or transaction rollback preserves the prior credentials and tokens. A login overlapping a password change can return a token bound to the old snapshot, which fails the next protected request after the update commits.

Migration `b71d3c5f84e2` follows coordinate reconciliation `a827f4d0c119` and adds a non-null bigint with a server default of zero. Existing accounts retain their password hashes, roles, and relationships. Downgrade on supported PostgreSQL and modern SQLite removes only the column, including its version history. Coordinate tests target their original revision, while the full chain and the additional account/report migration test exercise the new head. No production or existing local database was opened.

### Rollout and rollback

- Apply the revision to an approved copy first in Phase 12. Back up production data and storage, validate schema and account preservation, then apply the migration in a controlled change window before serving the new code. Include the existing coordinate revision and its child in the release artifact.
- Drain every pre-11D API instance before restoring public traffic to the version-aware deployment. JWTs issued before 11D lack the required claim and receive 401, so users sign in again once. Legacy instances do not enforce this rule and must never share traffic with the new release.
- Keep version-aware code and the same or newer auth-version state for a normal rollback. A schema downgrade or database restore can reset version history. Keep protected traffic offline during those operations and rotate the signing key before resuming with a version-aware release. Validate that saved pre-rollback tokens are rejected. An older unversioned application cannot serve authenticated traffic under this release policy.
- The password-change screen clears the session that submitted the successfully completed change and the protected route redirects to sign-in. Other tabs sharing storage reconcile sign-out. Active tabs recheck on focus, and initialization rechecks saved sessions. A transient failure keeps the token, and a delayed response cannot overwrite a newer stored session. General API clients still handle their own errors. Server rejection applies immediately to subsequent protected requests, including on other devices that have yet to recheck.

### Phase 11D verification

- The original regression failed on the prior code with HTTP 200 where 401 was required. Focused authentication, JWT, password-change and role/security tests passed 95 cases on the updated code. The regression covers multiple old tokens, fresh login for all three roles, isolation between users, failed changes, malformed or missing claims, inactive accounts, rollback, and the overlap between login and credential updates.
- Four disposable SQLite migration tests passed, including fresh lifecycle and existing-account upgrade/downgrade/re-upgrade. Thirteen frontend auth/profile/registration tests passed, including password-change sign-out, cross-tab state, and transient network recovery.
- The hardened backend candidate `sha256:6a9f2d4e78f4eb612ed94f72aba65d034e496da659460278278087dc9cab60a8` ran as `appuser` on Linux ARM64. On disposable PostgreSQL 16.15, upgrade, downgrade, and re-upgrade preserved a seeded account and report. Two backend instances accepted exactly one simultaneous password change, rejected both old tokens, and kept the unrelated user's session valid. The old token stayed revoked and the new one remained valid after a backend restart. A separate rollback rehearsal stopped the APIs, downgraded/re-upgraded the schema, rotated the signing key, and confirmed that all saved tokens failed and fresh login worked. All services used an internal network and temporary data. The Phase 11C image vulnerability findings remain release blockers.
- Standalone QA passed 200 backend, 138 Vitest plus one Chromium, and 90 security cases. Combined QA recorded **432 passed, 0 failed, 0 skipped in 94.19 seconds** with WARN status. This represents **339 distinct cases**, with 93 backend executions repeated across health, security, and lifecycle modules. The four SQLite migration cases ran separately. Chromium used the authorized, isolated loopback setup with mocked APIs. TypeScript and the production build passed, with 17 existing lint warnings, one bundle-size warning, and existing Starlette deprecations.

## Phase 11C container verification

Both Compose services build from the repository root. The nested per-directory `.dockerignore` files do not apply to that context, and no `Dockerfile.dockerignore` override exists. The new root allowlist plus explicit COPY instructions restrict the builder to the required files. BuildKit's local export kept 218 byte-identical application inputs and excluded 30 synthetic canaries for real environment files, key and token paths, SQLite and sidecars, uploads/backups, caches, dependencies, QA output and Git metadata. Only bounded copies and synthetic canaries went to BuildKit. Compose interpolation passed with synthetic settings before building.

- The backend installs runtime dependencies into a separate stage, omits pytest and its plugin, and removes inherited packaging tools and ensurepip from the merged runtime filesystem. The entrypoint runs Alembic then execs Uvicorn. The application files remain root-owned and the non-root runtime user (UID 10001) can write to the separate uploads volume. The image healthcheck tests the health response body and fails when PostgreSQL is degraded. Host-managed deployment configuration is outside this Compose change.
- Nginx (UID 101) serves the compiled SPA on internal port 8080, with temporary files under `/tmp` and logs on standard output/error. Compose preserves its configured public port. The Node builder stage resolved Node 24.23.0 and npm 11.21.3, ran `npm ci`, TypeScript and Vite, and did not enter the Nginx runtime filesystem.
- The backend image resolved Python 3.11.18, FastAPI 0.165.2, Starlette 1.10.0, python-multipart 0.0.34, Pillow 13.0.0, PyJWT 2.15.1, Uvicorn 0.55.0, Alembic 1.20.1, psycopg 3.3.9 and psycopg2-binary 2.9.13. Verified Pillow native JPEG 6.2, zlib 1.3.1 and WebP 1.6.0. The Nginx runtime resolved 1.31.10. The disposable database image ran PostgreSQL 16.15. These are Linux ARM64 observations. The resolved Python versions differ from Phase 11B's local minimum-version environment.

| Candidate | Local image ID | Size before → after targeted OS fixes |
|---|---|---:|
| Backend | `sha256:72bcdfdffee14bdc7e4ea59f01ed337e66238132a186ff678ecd566cd6e3c086` | 86.74 → 91.68 MB |
| Frontend | `sha256:0bcb32f1979c1cd568c3dcdec2cbd0a748fed14114271cdf4c0053ead944684e` | 9.11 → 12.51 MB |
| Existing Compose PostgreSQL image reference, inspected for smoke | `sha256:cf78e76683b9ca8c5733cbbdce6c9262b45b6767934dd0a95e671f9a0fc20685` | 113.90 MB |

Size refers to Docker's reported image size. The before column measures the first safe-context build. No image was built from the old broad context. Resolved base reference digests were Python slim-trixie `sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34`, Node 24 Alpine `sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54`, and Nginx Alpine slim `sha256:c293b28729906d97fa5302fce3bd79bd27a3ea9a5d9604e21c6ff0ebf14549fc`. Release builds should record and rescan the resolved digests.

Inspecting 14 backend layers and 11 frontend layers plus both merged filesystems found the required sources/assets and no local env, DB, key, backup, upload, virtualenv, Git or QA canaries in app-owned image paths. Trivy's secret scanner returned zero detections on both candidate archives. The merged backend filesystem had no pytest or package installer, and the merged frontend had no Node modules. Debian's inherited layers still contain bytes for packages removed at a later layer.

### Container vulnerability scans

Trivy 0.77.0 scanned local image archives offline with its database updated 6 December 2026 at 13:05 UTC. Counts are package/advisory records, including the same advisory in multiple packages. No findings were suppressed.

| Image | Critical | High | Medium | Low | Unknown |
|---|---:|---:|---:|---:|---:|
| Backend, first safe-context build | 0 | 56 | 88 | 91 | 11 |
| Backend, patched Debian 13.8 | 0 | 47 | 64 | 72 | 11 |
| Frontend, first safe-context build | 0 | 7 | 5 | 6 | 0 |
| Frontend, patched Alpine 3.24.4 | 0 | 0 | 0 | 0 | 0 |
| PostgreSQL 16 Alpine 3.24.1 used in smoke | 1 | 70 | 59 | 28 | 1 |

- Backend applied the published Debian updates for OpenSSL and its libraries (3.5.10-1~deb13u1), zstd (1.5.7+dfsg-1+deb13u1), and passwd/login.defs (1:4.17.4-2+deb13u1), and removed pip, setuptools and wheel from the merged filesystem. The remaining findings are OS packages with no fixed version reported for this Debian image. High findings include util-linux and its split libraries, ncurses, SQLite, ACL, systemd/udev and perl-base. Trivy reported zero Python package findings on the application runtime graph. This result does not establish coverage of all native code bundled in wheels.
- Frontend applied BusyBox/ssl_client 1.37.0-r32, Alpine OpenSSL libraries 3.5.10-r0 and zlib 1.4-r0. Trivy reported zero findings on that exact runtime image.
- The upstream PostgreSQL image is a release blocker. The critical finding is CVE-2025-68121 in the Go 1.24.6 standard library embedded in `gosu`; the scanner lists 1.24.13 as the fixed release in that branch. It also identified fixes for BusyBox/ssl_client, OpenSSL, Kerberos, libuuid, libxml2/libxslt, musl, zlib and Go modules. Select or build a patched PostgreSQL 16 image and rescan it alongside a Phase 12 compatibility rehearsal before any production use. The existing PostgreSQL service declaration and volumes were left intact.

### Smoke and regression checks

Disposable containers ran on an internal Docker network without published ports. The database was fresh and tmpfs-backed, and uploads used a new named volume. The backend rejected missing production credentials, used its normal entrypoint to migrate the disposable database to `a827f4d0c119`, and reached healthy. Nginx served SPA deep links and static assets, proxied health and API calls, and served the synthetic report image. Citizen registration, JWT validation, multipart image upload, application-file permissions, and both runtime UIDs passed. Backend readiness failed after the disposable database stopped. Nginx and Uvicorn both exited cleanly with code 0. The temporary containers, volume and network were removed by their phase-specific identifiers. Existing databases and uploads were outside the test.

Standalone QA passed 188 backend, 136 Vitest plus one Chromium, and 78 security cases. Combined QA recorded **406 passed, 0 failed, 0 skipped** in **85.96 seconds**, across **325 distinct cases**. Chromium used the isolated loopback setup. TypeScript and the production build passed, with 17 lint warnings, one bundle warning (517.95 kB JS) and the existing Starlette deprecations. Local QA used the isolated Phase 11B dependency graph. The container smoke exercised the Docker-resolved graph. Neither run validates existing data migration, production ingress, cloud storage or hosted deployments.

## Phase 11B dependency register

The root QA npm lockfile reported 0 findings before and after. The frontend reported seven affected packages before (four high, three moderate), including two aggregate entries inherited from other packages. The exact candidate lockfile passed `npm ci` and reported zero findings. Python `pip-audit` reported 138 records on the old local Python 3.9 environment, including aliases for the same advisory. The per-advisory table merges aliases when they share a GHSA ID and includes one additional GitHub-reviewed multipart finding. The isolated Python 3.11.15 candidate passed the package consistency check and reported zero findings across 40 packages. These checks cover the resolved Node and Python graphs. Container digests, distro packages, native wheel components and hosted environments were not scanned.

| npm package | Before → tested | Scope and exposure | Compatibility and remediation |
|---|---|---|---|
| `react-router-dom` and `react-router` | 7.18.2 → 7.18.5 | Direct runtime wrapper and transitive runtime router. GreenLoop uses BrowserRouter and client routing. Framework/SSR-specific paths are not configured. Feature-specific exploitability was not demonstrated. | Same major, updated together. Auth, protected routes and browser smoke exercised. |
| `vite` | 8.2.2 → 8.2.4 | Direct dev/build. Vite runs locally and builds assets. Production Nginx serves the build, and Vite dev-server exposure depends on network binding and enabled features. | Same patch series, verified production build and dev-server smoke. |
| `vitest` and `@vitest/mocker` | 4.1.11 → 4.1.12 | Direct test runner and transitive test mocking. Test environment only in the inspected deployment design. | Updated the coordinated Vitest package group. |
| `source-map-js` | 1.2.1 → 1.2.2 | Transitive build/test tooling. No app import or production server use found. | Minimum patched lockfile resolution within existing parent ranges. |
| `undici` | 8.10.0 → 8.12.2 | Transitive jsdom test client. No direct dependency or app usage found. | Minimum patched lockfile resolution. Requires Node 22.19 or later. Tested on Node 24.19. The existing Node 20 builder warrants verification in Phase 11C. |

| Python package | Before → tested | Scope, application exposure and disposition |
|---|---|---|
| `fastapi` | 0.128.8 → 0.133.0 | Direct runtime. The prior FastAPI range excluded Starlette 1.x. The selected FastAPI floor was the earliest resolved with patched Starlette 1.3.1. |
| `starlette` | 0.49.3 → 1.3.1 | Transitive runtime, now with an explicit security floor. Requests, forms and static media use Starlette. Windows UNC handling and class-based endpoint dispatch were not shown in the inspected Linux deployment path. Major boundary required for the form and request fixes. |
| `python-multipart` | 0.0.20 → 0.0.31 | Direct runtime. The parser processes the report form, so multipart parsing issues apply to an actual app path. Other features such as custom upload destinations and the standalone parser helper were not shown in app code. Upload and validation regressions passed. |
| `Pillow` | 11.3.0 → 13.0.0 | Direct runtime. JPEG, PNG and WebP are decoded from report uploads. Plugin-specific risks need the affected parser or operation, and the app rejects unsupported file signatures before decoding. No per-advisory reachability test was run. The 13.0.0 floor is required for reviewed image advisories. |
| `PyJWT` | 2.13.0 → 2.15.0 | Direct runtime. The app uses a symmetric signing secret and a configured algorithm, without JWK fetch, detached JWS or shared decode options. JWT compatibility verified. The upstream changelog identifies 2.14.0 as the fix for the options mutation advisory even though one feed omits its fixed version. |
| `anyio` and `certifi` | 4.12.1 → 4.14.2 and 2026.7.22 → 2026.10.18 | Transitive runtime, now with explicit security floors. AnyIO is used by the ASGI stack and HTTPS clients can use both packages. The app can make outbound HTTPS storage requests. Advisory-specific certificate or worker-pool exposure was not demonstrated. |
| `python-dotenv` | 1.2.1 → 1.2.2 | Transitive runtime with an explicit security floor. Settings load dotenv, with no app use of the affected file-writing API found. |
| `pytest` and `pytest-asyncio` | 8.4.2 → 9.0.3 and 0.26.0 → 1.3.0 | Direct test dependencies installed by the current backend requirements file. Pytest's major bump clears its temp-path finding. The old asyncio plugin rejects pytest 9, so the plugin was updated for compatibility. |
| `pip` and `setuptools` | 26.0.1 / 58.0.4 → absent from the isolated app environment | Tooling findings in the preexisting Python 3.9 environment. The disposable application environment is installed via uv. The existing local virtualenv was preserved and still contains its old versions. Harden and scan the deployment installer separately. |

The Node lockfile also updates related packages required by the chosen resolutions. Vite, Vitest and routing stay on their existing major versions. Backend declarations retain minimum versions and compatibility bounds. The tested Python resolution was held to the specific versions shown and to the prior unaffected dependencies where compatible. No Python lockfile previously existed, so a release build still needs to record and scan its actual resolved graph.

The accompanying npm lock transitions are seven `@vitest/*` packages from 4.1.11 to 4.1.12 (including `@vitest/mocker`), `@jridgewell/sourcemap-codec` 1.5.5 → 1.6.0, `@types/estree` 1.0.9 → 1.0.11, `chai` 6.2.2 → 6.3.0, `set-cookie-parser` 2.7.2 → 2.7.3, and `tinyrainbow` 3.1.1 → 3.2.1. The root QA lockfile did not change. The multipart and Pillow updates were tested against the normal FastAPI upload paths. [Multipart advisory](https://github.com/advisories/GHSA-pp6c-gr5w-3c5g) · [Pillow advisory](https://github.com/advisories/GHSA-g4qv-2jxx-769h)

### Phase 11B verification

| Check | Verified result |
|---|---|
| Focused backend regression | 87 passed. Covers config/JWT, auth, collector registration, multipart submission, image validation and security controls. |
| Focused frontend regression | 9 passed across four files for app rendering, registration, auth context and report submission client integration. |
| Standalone `npm run qa:backend` | 188 passed in 44.06 s. |
| Standalone `npm run qa:frontend` | 136 Vitest and one Chromium smoke case passed in 18.68 s. TypeScript/build and lint exited successfully. |
| Standalone `npm run qa:security` | 78 passed in 31.57 s. |
| Combined `npm run qa:local` | **406 passed, 0 failed, 0 skipped** in 80.98 s. WARN, exit 0. |

Combined QA covered 325 distinct cases and 81 repeated backend executions. The focused, standalone and combined commands recorded 905 passing executions across those same 325 distinct cases. Chromium required loopback permission and used mocked API responses with the existing backend port blocked. Oxlint reported 17 warnings and zero errors, and Vite's main JS chunk remained above the threshold at 517.95 kB (138.09 kB gzip). Patched Starlette adds deprecation warnings for httpx-based TestClient and legacy HTTP 413/422 constant names. No application or test code was altered to suppress them. No live browser-to-API, PostgreSQL, migration, storage provider, image build or deployment test ran. Further dependency verification must cover the actual release artifacts and their base images.

<details>
<summary>Node advisory IDs, affected ranges and first patched versions</summary>

The package table above gives exposure, dependency scope and action for each group. The full frontend audit after updating reported zero findings.

| Package | Advisory | Severity | Affected range | First patch |
|---|---|---|---|---|
| `@vitest/mocker` | [GHSA-qxg6-89mg-rqv8](https://github.com/advisories/GHSA-qxg6-89mg-rqv8) | moderate | `>=2.1.0-beta.7 <4.1.12` | 4.1.12 |
| `@vitest/mocker` | [GHSA-xp26-3454-mjgp](https://github.com/advisories/GHSA-xp26-3454-mjgp) | moderate | `>=4.1.11 <4.1.12` | 4.1.12 |
| `react-router` | [GHSA-2rq8-3rm6-2w8f](https://github.com/advisories/GHSA-2rq8-3rm6-2w8f) | high | `>=7.0.0 <7.18.5` | 7.18.5 |
| `react-router` | [GHSA-qhgm-jj2j-75wj](https://github.com/advisories/GHSA-qhgm-jj2j-75wj) | high | `>=7.0.0 <7.18.5` | 7.18.5 |
| `react-router` | [GHSA-mjj8-rxh9-q8f5](https://github.com/advisories/GHSA-mjj8-rxh9-q8f5) | moderate | `>=7.11.0 <7.18.4` | 7.18.4 |
| `react-router` | [GHSA-7m2v-44vx-v55w](https://github.com/advisories/GHSA-7m2v-44vx-v55w) | moderate | `>=6.4.0 <7.18.3` | 7.18.3 |
| `react-router` | [GHSA-x8j4-g9rr-8j87](https://github.com/advisories/GHSA-x8j4-g9rr-8j87) | high | `>=6.0.0 <7.18.3` | 7.18.3 |
| `react-router` | [GHSA-8wpx-2pj4-ggvx](https://github.com/advisories/GHSA-8wpx-2pj4-ggvx) | moderate | `>=7.12.0 <7.18.3` | 7.18.3 |
| `source-map-js` | [GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) | high | `>=1.0.0 <1.2.2` | 1.2.2 |
| `undici` | [GHSA-3wwx-pv8p-q78v](https://github.com/advisories/GHSA-3wwx-pv8p-q78v) | moderate | `>=8.1.0 <8.10.2` | 8.10.2 |
| `undici` | [GHSA-pmjh-fq2x-6v4x](https://github.com/advisories/GHSA-pmjh-fq2x-6v4x) | moderate | `>=8.0.0 <8.10.2` | 8.10.2 |
| `undici` | [GHSA-r53p-7pc4-xj5r](https://github.com/advisories/GHSA-r53p-7pc4-xj5r) | low | `>=8.0.0 <8.10.2` | 8.10.2 |
| `undici` | [GHSA-rfgv-xxqx-mfg5](https://github.com/advisories/GHSA-rfgv-xxqx-mfg5) | high | `>=8.0.0 <8.10.2` | 8.10.2 |
| `undici` | [GHSA-3xpg-4rpp-hhhm](https://github.com/advisories/GHSA-3xpg-4rpp-hhhm) | moderate | `>=8.0.0 <8.10.2` | 8.10.2 |
| `undici` | [GHSA-2jfj-6hjv-fm6j](https://github.com/advisories/GHSA-2jfj-6hjv-fm6j) | moderate | `>=8.0.0 <8.10.2` | 8.10.2 |
| `undici` | [GHSA-2gqq-gqf2-x968](https://github.com/advisories/GHSA-2gqq-gqf2-x968) | low | `>=8.0.0 <8.10.2` | 8.10.2 |
| `undici` | [GHSA-w293-vg96-wgc3](https://github.com/advisories/GHSA-w293-vg96-wgc3) | high | `>=8.0.0 <8.10.2` | 8.10.2 |
| `undici` | [GHSA-8436-99hf-9mmv](https://github.com/advisories/GHSA-8436-99hf-9mmv) | low | `>=8.0.0 <8.10.2` | 8.10.2 |
| `undici` | [GHSA-vp8m-p9jh-q5pm](https://github.com/advisories/GHSA-vp8m-p9jh-q5pm) | high | `>=8.10.0 <8.10.2` | 8.10.2 |
| `undici` | [GHSA-rx4f-c7p8-82vq](https://github.com/advisories/GHSA-rx4f-c7p8-82vq) | moderate | `>=8.0.0 <8.10.2` | 8.10.2 |
| `undici` | [GHSA-4qv8-2p9j-2685](https://github.com/advisories/GHSA-4qv8-2p9j-2685) | moderate | `>=8.0.0 <8.12.2` | 8.12.2 |
| `undici` | [GHSA-f72v-6w45-q472](https://github.com/advisories/GHSA-f72v-6w45-q472) | moderate | `>=8.0.0 <8.12.2` | 8.12.2 |
| `undici` | [GHSA-xjj6-f33q-929c](https://github.com/advisories/GHSA-xjj6-f33q-929c) | high | `>=8.0.0 <8.12.2` | 8.12.2 |
| `undici` | [GHSA-4w7w-5xrc-9h26](https://github.com/advisories/GHSA-4w7w-5xrc-9h26) | high | `>=8.0.0 <8.12.2` | 8.12.2 |
| `undici` | [GHSA-2m5v-pch6-74hx](https://github.com/advisories/GHSA-2m5v-pch6-74hx) | high | `>=8.0.0 <8.12.2` | 8.12.2 |
| `undici` | [GHSA-qrxm-fqhp-jwvm](https://github.com/advisories/GHSA-qrxm-fqhp-jwvm) | high | `>=8.0.0 <8.12.2` | 8.12.2 |
| `undici` | [GHSA-9fm3-97px-rjf6](https://github.com/advisories/GHSA-9fm3-97px-rjf6) | moderate | `>=8.0.0 <8.12.2` | 8.12.2 |
| `undici` | [GHSA-55wc-3pg8-jfw6](https://github.com/advisories/GHSA-55wc-3pg8-jfw6) | moderate | `>=8.0.0 <8.12.2` | 8.12.2 |
| `vite` | [GHSA-698v-4r3x-3vcv](https://github.com/advisories/GHSA-698v-4r3x-3vcv) | moderate | `>=8.2.0 <=8.2.3` | 8.2.4 |
| `vite` | [GHSA-r825-w8mm-5pxw](https://github.com/advisories/GHSA-r825-w8mm-5pxw) | moderate | `>=8.2.0 <=8.2.3` | 8.2.4 |
| `vite` | [GHSA-587h-7wmj-h5pm](https://github.com/advisories/GHSA-587h-7wmj-h5pm) | high | `>=8.2.0 <=8.2.3` | 8.2.4 |
| `vite` | [GHSA-9jrq-w75r-8gcw](https://github.com/advisories/GHSA-9jrq-w75r-8gcw) | low | `>=8.2.0 <=8.2.3` | 8.2.4 |
| `vite` | [GHSA-rq7h-c2jc-7f22](https://github.com/advisories/GHSA-rq7h-c2jc-7f22) | moderate | `>=8.2.0 <=8.2.3` | 8.2.4 |
| `vite` | [GHSA-vfpm-58rq-9qcg](https://github.com/advisories/GHSA-vfpm-58rq-9qcg) | moderate | `>=8.2.0 <=8.2.3` | 8.2.4 |

</details>

<details>
<summary>Python advisory IDs, affected ranges and first patched versions</summary>

The package table above provides installed and tested versions, exposure and action. The candidate application environment reported zero findings. Where an advisory feed omitted a field, this register records that explicitly.

| Package | Advisory | Severity | Affected range | First patch |
|---|---|---|---|---|
| `anyio` | [GHSA-5p39-cfhj-2xmp](https://github.com/advisories/GHSA-5p39-cfhj-2xmp) | moderate | `< 4.14.2` | 4.14.2 |
| `anyio` | [GHSA-82r6-8w77-94w6](https://github.com/advisories/GHSA-82r6-8w77-94w6) | critical | `< 4.14.2` | 4.14.2 |
| `certifi` | [GHSA-6q48-6c7w-9gw2](https://github.com/advisories/GHSA-6q48-6c7w-9gw2) | critical | `>= 2019.03.09, < 2026.10.18` | 2026.10.18 |
| `pillow` | [GHSA-22hg-r758-rrw9](https://github.com/advisories/GHSA-22hg-r758-rrw9) | high | `>= 7.2.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-24rc-8hj2-v98c](https://github.com/advisories/GHSA-24rc-8hj2-v98c) | moderate | `>= 9.1.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-254f-3936-288h](https://github.com/advisories/GHSA-254f-3936-288h) | moderate | `>= 5.1.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-27h8-gf7j-v5hc](https://github.com/advisories/GHSA-27h8-gf7j-v5hc) | high | `< 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-332p-7hrc-92wf](https://github.com/advisories/GHSA-332p-7hrc-92wf) | critical | `>= 2.0.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-3j72-p6qg-6xp7](https://github.com/advisories/GHSA-3j72-p6qg-6xp7) | high | `< 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-4558-3h8r-v8xp](https://github.com/advisories/GHSA-4558-3h8r-v8xp) | moderate | `< 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-45hq-cxwh-f6vc](https://github.com/advisories/GHSA-45hq-cxwh-f6vc) | high | `< 12.3.0` | 12.3.0 |
| `pillow` | [GHSA-462x-pgg6-55fp](https://github.com/advisories/GHSA-462x-pgg6-55fp) | moderate | `>= 8.2.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-4rm8-3hmm-39fg](https://github.com/advisories/GHSA-4rm8-3hmm-39fg) | moderate | `< 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-4rr5-89j8-mwwm](https://github.com/advisories/GHSA-4rr5-89j8-mwwm) | moderate | `>= 11.3.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-4x4j-2g7c-83w6](https://github.com/advisories/GHSA-4x4j-2g7c-83w6) | moderate | `< 12.3.0` | 12.3.0 |
| `pillow` | [GHSA-58r4-6rv3-gfh8](https://github.com/advisories/GHSA-58r4-6rv3-gfh8) | high | `< 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-5x8w-8jj5-q52h](https://github.com/advisories/GHSA-5x8w-8jj5-q52h) | critical | `<= 12.3.0` | 13.0.0 |
| `pillow` | [GHSA-5x94-69rx-g8h2](https://github.com/advisories/GHSA-5x94-69rx-g8h2) | high | `< 12.3.0` | 12.3.0 |
| `pillow` | [GHSA-5xm2-6676-qcp9](https://github.com/advisories/GHSA-5xm2-6676-qcp9) | high | `>= 8.1.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-5xmw-vc9v-4wf2](https://github.com/advisories/GHSA-5xmw-vc9v-4wf2) | moderate | `>= 11.2.1, < 12.2.0` | 12.2.0 |
| `pillow` | [GHSA-62p4-gmf7-7g93](https://github.com/advisories/GHSA-62p4-gmf7-7g93) | high | `< 12.3.0` | 12.3.0 |
| `pillow` | [GHSA-654x-cwwv-5j9c](https://github.com/advisories/GHSA-654x-cwwv-5j9c) | moderate | `>= 11.2.1, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-65qm-jvmh-6pqg](https://github.com/advisories/GHSA-65qm-jvmh-6pqg) | high | `>= 9.2.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-6r8x-57c9-28j4](https://github.com/advisories/GHSA-6r8x-57c9-28j4) | high | `< 12.3.0` | 12.3.0 |
| `pillow` | [GHSA-74r2-7ff9-mjj2](https://github.com/advisories/GHSA-74r2-7ff9-mjj2) | moderate | `>= 5.4.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-78g4-xqwv-q3g8](https://github.com/advisories/GHSA-78g4-xqwv-q3g8) | high | `>= 11.1.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-7mwm-ghpf-9vrm](https://github.com/advisories/GHSA-7mwm-ghpf-9vrm) | high | `< 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-8g5g-8vmr-9782](https://github.com/advisories/GHSA-8g5g-8vmr-9782) | critical | `< 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-8v84-f9pq-wr9x](https://github.com/advisories/GHSA-8v84-f9pq-wr9x) | high | `< 12.3.0` | 12.3.0 |
| `pillow` | [GHSA-9hw9-ch79-4vh6](https://github.com/advisories/GHSA-9hw9-ch79-4vh6) | high | `< 12.3.0` | 12.3.0 |
| `pillow` | [GHSA-9v9v-9qvf-h2hj](https://github.com/advisories/GHSA-9v9v-9qvf-h2hj) | high | `< 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-c6hw-5grf-ff96](https://github.com/advisories/GHSA-c6hw-5grf-ff96) | high | `>= 8.1.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-cfh3-3jmp-rvhc](https://github.com/advisories/GHSA-cfh3-3jmp-rvhc) | high | `>= 10.3.0, < 12.1.1` | 12.1.1 |
| `pillow` | [GHSA-f2g6-542v-9j58](https://github.com/advisories/GHSA-f2g6-542v-9j58) | high | `>= 5.1.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-fc9g-5qg7-mf45](https://github.com/advisories/GHSA-fc9g-5qg7-mf45) | moderate | `>= 9.2.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-fj7v-r99m-22gq](https://github.com/advisories/GHSA-fj7v-r99m-22gq) | moderate | `>= 5.2.0, < 12.3.0` | 12.3.0 |
| `pillow` | [GHSA-g4qv-2jxx-769h](https://github.com/advisories/GHSA-g4qv-2jxx-769h) | high | `>= 11.0.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-g7cr-3p24-7wf7](https://github.com/advisories/GHSA-g7cr-3p24-7wf7) | high | `>= 9.4.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-g842-9rc4-69pw](https://github.com/advisories/GHSA-g842-9rc4-69pw) | high | `< 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-gg2r-wvfm-q9rx](https://github.com/advisories/GHSA-gg2r-wvfm-q9rx) | high | `>= 4.1.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-j4m9-6w36-pw47](https://github.com/advisories/GHSA-j4m9-6w36-pw47) | high | `>= 10.0.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-jg86-v3jv-hrpm](https://github.com/advisories/GHSA-jg86-v3jv-hrpm) | high | `>= 5.1.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-jjj6-mw9f-p565](https://github.com/advisories/GHSA-jjj6-mw9f-p565) | high | `>= 5.1.0, < 12.3.0` | 12.3.0 |
| `pillow` | [GHSA-mrfp-p49p-3hf2](https://github.com/advisories/GHSA-mrfp-p49p-3hf2) | high | `>= 5.1.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-p4wg-p73j-c528](https://github.com/advisories/GHSA-p4wg-p73j-c528) | high | `>= 5.1.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-p8hx-v2p6-rp84](https://github.com/advisories/GHSA-p8hx-v2p6-rp84) | moderate | `< 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-pchr-8j38-3x4p](https://github.com/advisories/GHSA-pchr-8j38-3x4p) | high | `< 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-phj9-mv4w-65pm](https://github.com/advisories/GHSA-phj9-mv4w-65pm) | high | `< 12.3.0` | 12.3.0 |
| `pillow` | [GHSA-pwv6-vv43-88gr](https://github.com/advisories/GHSA-pwv6-vv43-88gr) | high | `>= 10.3.0, < 12.2.0` | 12.2.0 |
| `pillow` | [GHSA-q45j-58j2-45rg](https://github.com/advisories/GHSA-q45j-58j2-45rg) | high | `>= 5.3.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-r73j-pqj5-w3x7](https://github.com/advisories/GHSA-r73j-pqj5-w3x7) | moderate | `>= 4.2.0, < 12.2.0` | 12.2.0 |
| `pillow` | [GHSA-v9pv-5gc8-w2m6](https://github.com/advisories/GHSA-v9pv-5gc8-w2m6) | critical | `>= 11.0.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-vjc4-5qp5-m44j](https://github.com/advisories/GHSA-vjc4-5qp5-m44j) | high | `>= 8.2.0, < 12.3.0` | 12.3.0 |
| `pillow` | [GHSA-vx6w-vv9f-6gvg](https://github.com/advisories/GHSA-vx6w-vv9f-6gvg) | moderate | `>= 2.3.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-w889-685w-c8fh](https://github.com/advisories/GHSA-w889-685w-c8fh) | critical | `>= 2.6.0, < 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-whj4-6x5x-4v2j](https://github.com/advisories/GHSA-whj4-6x5x-4v2j) | high | `>= 10.3.0, < 12.2.0` | 12.2.0 |
| `pillow` | [GHSA-wjx4-4jcj-g98j](https://github.com/advisories/GHSA-wjx4-4jcj-g98j) | moderate | `< 12.2.0` | 12.2.0 |
| `pillow` | [GHSA-wqgw-9xfh-qf2g](https://github.com/advisories/GHSA-wqgw-9xfh-qf2g) | moderate | `< 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-xcvg-w56q-r89m](https://github.com/advisories/GHSA-xcvg-w56q-r89m) | high | `< 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-xgh8-jp6q-p5x8](https://github.com/advisories/GHSA-xgh8-jp6q-p5x8) | moderate | `< 13.0.0` | 13.0.0 |
| `pillow` | [GHSA-xj96-63gp-2gmr](https://github.com/advisories/GHSA-xj96-63gp-2gmr) | high | `< 12.3.0` | 12.3.0 |
| `pillow` | [GHSA-xvh5-g6gv-559v](https://github.com/advisories/GHSA-xvh5-g6gv-559v) | high | `>= 5.4.0, < 13.0.0` | 13.0.0 |
| `pip` | [GHSA-58qw-9mgm-455v](https://github.com/advisories/GHSA-58qw-9mgm-455v) | moderate | `<= 26.0.1` | 26.1 |
| `pip` | [GHSA-jp4c-xjxw-mgf9](https://github.com/advisories/GHSA-jp4c-xjxw-mgf9) | moderate | `< 26.1` | 26.1 |
| `pip` | [GHSA-qwm4-qh6w-59xr](https://github.com/advisories/GHSA-qwm4-qh6w-59xr) | moderate | `< 26.2.0` | 26.2.0 |
| `pip` | [GHSA-wf93-45jw-7689](https://github.com/advisories/GHSA-wf93-45jw-7689) | moderate | `< 26.1.2` | 26.1.2 |
| `pyjwt` | [GHSA-2gx3-rcp4-g85q](https://github.com/advisories/GHSA-2gx3-rcp4-g85q) | moderate | `<= 2.13.0` | 2.14.0 |
| `pyjwt` | [GHSA-42vr-xj54-vc7v](https://github.com/advisories/GHSA-42vr-xj54-vc7v) | moderate | `>= 2.0.0a1, < 2.15.0` | 2.15.0 |
| `pyjwt` | [GHSA-8wjv-2p76-3863](https://github.com/advisories/GHSA-8wjv-2p76-3863) | moderate | `>= 2.13.0, < 2.14.0` | 2.14.0 |
| `pyjwt` | [GHSA-9j54-fg26-wv3r](https://github.com/advisories/GHSA-9j54-fg26-wv3r) | high | `>= 2.13.0, < 2.14.0` | 2.14.0 |
| `pyjwt` | [GHSA-9v7f-9g4p-ffgj](https://github.com/advisories/GHSA-9v7f-9g4p-ffgj) | high | `< 2.14.0` | 2.14.0 |
| `pyjwt` | [GHSA-ffc3-869f-jxw9](https://github.com/advisories/GHSA-ffc3-869f-jxw9) | critical | `< 2.14.0` | 2.14.0 |
| `pyjwt` | [GHSA-gvp8-978c-rx2q](https://github.com/advisories/GHSA-gvp8-978c-rx2q) | moderate | `>= 2.11.0, <= 2.13.0` | 2.14.0 (upstream changelog) |
| `pyjwt` | [GHSA-hxm8-2xgr-2p9m](https://github.com/advisories/GHSA-hxm8-2xgr-2p9m) | moderate | `< 2.14.0` | 2.14.0 |
| `pyjwt` | [GHSA-jwrc-g2q2-pq5p](https://github.com/advisories/GHSA-jwrc-g2q2-pq5p) | moderate | `<= 2.13.0` | 2.14.0 |
| `pyjwt` | [GHSA-p4g4-x82p-q773](https://github.com/advisories/GHSA-p4g4-x82p-q773) | high | `>= 2.4.0, < 2.14.0` | 2.14.0 |
| `pyjwt` | [GHSA-pxh4-856f-4h89](https://github.com/advisories/GHSA-pxh4-856f-4h89) | high | `<= 2.13.0` | 2.14.0 |
| `pyjwt` | [GHSA-r6x4-923q-g947](https://github.com/advisories/GHSA-r6x4-923q-g947) | high | `>= 2.13.0, < 2.14.0` | 2.14.0 |
| `pyjwt` | [GHSA-w2cx-738m-mc7w](https://github.com/advisories/GHSA-w2cx-738m-mc7w) | high | `>= 2.13.0, < 2.14.0` | 2.14.0 |
| `pyjwt` | [GHSA-w6j9-cwv2-h6wq](https://github.com/advisories/GHSA-w6j9-cwv2-h6wq) | moderate | `>= 2.9.0, < 2.14.0` | 2.14.0 |
| `pyjwt` | [GHSA-x33g-cr3x-6449](https://github.com/advisories/GHSA-x33g-cr3x-6449) | moderate | `>= 2.1.0, < 2.15.0` | 2.15.0 |
| `pytest` | [GHSA-6w46-j5rx-g56g](https://github.com/advisories/GHSA-6w46-j5rx-g56g) | moderate | `< 9.0.3` | 9.0.3 |
| `python-dotenv` | [GHSA-mf9w-mj56-hr94](https://github.com/advisories/GHSA-mf9w-mj56-hr94) | moderate | `< 1.2.2` | 1.2.2 |
| `python-multipart` | [GHSA-5rvq-cxj2-64vf](https://github.com/advisories/GHSA-5rvq-cxj2-64vf) | high | `< 0.0.30` | 0.0.30 |
| `python-multipart` | [GHSA-6jv3-5f52-599m](https://github.com/advisories/GHSA-6jv3-5f52-599m) | low | `< 0.0.30` | 0.0.30 |
| `python-multipart` | [GHSA-mj87-hwqh-73pj](https://github.com/advisories/GHSA-mj87-hwqh-73pj) | moderate | `< 0.0.26` | 0.0.26 |
| `python-multipart` | [GHSA-pp6c-gr5w-3c5g](https://github.com/advisories/GHSA-pp6c-gr5w-3c5g) | high | `< 0.0.27` | 0.0.27 |
| `python-multipart` | [GHSA-v9pg-7xvm-68hf](https://github.com/advisories/GHSA-v9pg-7xvm-68hf) | low | `< 0.0.31` | 0.0.31 |
| `python-multipart` | [GHSA-vffw-93wf-4j4q](https://github.com/advisories/GHSA-vffw-93wf-4j4q) | low | `< 0.0.30` | 0.0.30 |
| `python-multipart` | [GHSA-wp53-j4wj-2cfg](https://github.com/advisories/GHSA-wp53-j4wj-2cfg) | high | `< 0.0.22` | 0.0.22 |
| `setuptools` | [GHSA-5rjg-fvgr-3xxf](https://github.com/advisories/GHSA-5rjg-fvgr-3xxf) | high | `< 78.1.1` | 78.1.1 |
| `setuptools` | [GHSA-cx63-2mw6-8hw5](https://github.com/advisories/GHSA-cx63-2mw6-8hw5) | high | `< 70.0.0` | 70.0.0 |
| `setuptools` | [GHSA-h35f-9h28-mq5c](https://github.com/advisories/GHSA-h35f-9h28-mq5c) | moderate | `< 83.0.0` | 83.0.0 |
| `setuptools` | [GHSA-r9hx-vwmv-q579](https://github.com/advisories/GHSA-r9hx-vwmv-q579) | high | `< 65.5.1` | 65.5.1 |
| `setuptools` | [GHSA-xmj3-9gf7-h52w](https://github.com/advisories/GHSA-xmj3-9gf7-h52w) | low | `>= 38.2.2, < 84.1.0` | 84.1.0 |
| `starlette` | [GHSA-82w8-qh3p-5jfq](https://github.com/advisories/GHSA-82w8-qh3p-5jfq) | high | `>= 0.4.1, < 1.3.1` | 1.3.1 |
| `starlette` | [GHSA-86qp-5c8j-p5mr](https://github.com/advisories/GHSA-86qp-5c8j-p5mr) | moderate | `<= 1.0.0` | 1.0.1 |
| `starlette` | [GHSA-jp82-jpqv-5vv3](https://github.com/advisories/GHSA-jp82-jpqv-5vv3) | low | `< 1.3.0` | 1.3.0 |
| `starlette` | [GHSA-wqp7-x3pw-xc5r](https://github.com/advisories/GHSA-wqp7-x3pw-xc5r) | high | `< 1.1.0` | 1.1.0 |
| `starlette` | [GHSA-x746-7m8f-x49c](https://github.com/advisories/GHSA-x746-7m8f-x49c) | moderate | `< 1.1.0` | 1.1.0 |

</details>

## Phase 11A verification

The original validator looked for an underscore-separated placeholder marker. The existing regression reproduced acceptance of its hyphenated equivalent in an isolated settings run. The centralized policy now checks known placeholder variants, length, distinct-character count and malformed characters. It rejects invalid production settings during initialization, keeps ephemeral development and test fallback behavior, and removes raw settings input from validation diagnostics. Valid configured keys reach JWT signing and verification unchanged. The existing test remained intact, with six new cases for empty, whitespace-only, malformed and separator-variant input and structured error redaction. The JWT round-trip test now signs with production-mode settings and still verifies rejection under a different key.

| Check | Verified result |
|---|---|
| Original regression after the fix | 1 passed in 1.34 s. |
| Focused configuration and authentication | 59 passed in 6.14 s. |
| Standalone `npm run qa:backend` | 188 passed in 41.40 s. The runner flags the migration exclusion. |
| Standalone `npm run qa:security` | 78 passed in 28.51 s. The runner flags its existing production coverage limits. |
| Production app import | Missing key prevented app initialization. A generated key allowed import with synthetic configuration. No server or app lifespan ran. |
| Combined `npm run qa:local` | **406 passed, 0 failed, 0 skipped** in 85.28 s. Runner status WARN, exit 0. |

The combined run covered **325 distinct cases** (188 backend, 136 Vitest, one Chromium). The additional 81 executions repeated backend cases across health, security and the application lifecycle module. Including the focused checks and standalone QA runs, Phase 11A recorded 732 successful post-fix test executions across the same 325 cases. The pre-fix reproduction failed once and is separate from these totals.

The combined run used a temporary copy, synthetic settings, in-memory SQLite and temporary uploads. It required loopback permission for the mocked Chromium registration smoke. The existing backend port was blocked. TypeScript and Vite passed with the existing 517.00 kB bundle warning. Oxlint reported 17 warnings and zero errors. Migrations, PostgreSQL integration, live browser-to-API flows, proxy behavior, cloud storage and hosted deployment remain outside this verification.

## Discovery QA baseline (historical)

`npm run qa:local` invokes all five module entry points. The run completed in **85.82 s**, exiting 1. It used a temporary source copy, installed dependencies already on disk, synthetic settings, in-memory SQLite, temporary upload directories, disabled cloud credentials and a guard against Node connections to the existing backend port. The runner excludes both migration suites. The frontend smoke intercepts health and collector registration. Pytest used two separate in-memory engines for app startup and injected test sessions; the latter is shared across cases within a run.

| Command or check | Result | Wall time | Evidence |
|---|---|---:|---|
| `qa:health` | PASS | 1.46 s | 2 passed |
| `qa:backend` | FAIL | 41.10 s | 181 passed, 1 failed in `test_production_rejects_placeholder_secret_key`. The hyphenated placeholder case raised no Pydantic validation error. |
| `qa:frontend` Vitest | PASS | 5.80 s | 136 passed across 30 files |
| `qa:frontend` Oxlint | WARN | 1.42 s | 17 warnings, zero errors. Effect state updates and dependencies, plus Fast Refresh exports. |
| `qa:frontend` TypeScript + Vite | WARN | 3.70 s | Build and type check exited 0. Main JS 517.00 kB minified / 137.79 kB gzip, above the 500 kB warning threshold. |
| `qa:frontend` Playwright in combined run | BLOCKED | 0.66 s | Vite could not bind loopback under the default sandbox; zero browser cases executed. Runner classified the check FAIL. |
| Existing Playwright smoke, permitted retry | PASS | 1.65 s | 1 passed. Chromium verified collector registration confirmation and absence of a token against mocked API responses. |
| `qa:security` | PASS / module WARN | 28.30 s | 78 passed. Subset misses config and storage tests and does not establish proxy or media authorization coverage. |
| `qa:e2e` | PASS / module WARN | 2.95 s | 1 passed. FastAPI TestClient lifecycle with synthetic data. |
| Docker Compose config | PASS | — | Quiet interpolation/validation with synthetic inputs. No image build, container startup or database connection. |

- Combined run: **398 passed / 1 failed / 0 skipped** across 399 test executions. Including the successful browser retry: **399 passed / 1 failed / 0 skipped**, or 400 executions and **319 distinct cases**. The health (2), security (78) and backend lifecycle (1) cases repeat within the full backend suite. Tool/build/browser startup failures must be inspected separately from the runner's numeric test totals.
- Historical report [3 December 20:30 IST](../../qa/reports/local-qa-20261203T150048Z.md): 393 passed, zero failures/skips, WARN. Historical count represents 312 distinct cases inferred from the check groups. The fresh backend has seven additional cases (182 vs 175), and current frontend, security, health and lifecycle counts match. Historical records do not establish identical case contents. The earlier [20:24 report](../../qa/reports/local-qa-20261203T145403Z.md) recorded one Vitest failure.
- No line/branch coverage measurement, live browser-to-backend flow, mobile or assistive technology review, load test, deployment probes, PostgreSQL/migrations, or cloud media round trip. The legacy shell runner was inspected and excluded because it includes migration tests and can invoke npm package resolution. No tests were changed.

## Reassessment of Phase 10

| Finding | Current evidence and disposition |
|---|---|
| SEC-01 / JWT fallback | **Phase 11A code remediation verified.** Configured production mode rejects missing, weak, malformed and known placeholder keys. Compose defaults to production, and Render explicitly declares production. Actual deployment settings remain unverified. |
| SEC-02 / tokens after password change | **Implemented, gated on Phase 12 rollout.** Password changes atomically rotate the user version, and every protected request validates the signed version against the stored version. Legacy tokens require reauthentication. |
| SEC-03 / forwarded identity | **Remediated and verified locally.** Explicit peer trust, Nginx header replacement and shared PostgreSQL counters passed the disposable multi-instance check. Hosted ingress is NOT VERIFIED and the counter-table migration still requires Phase 12 rollout. |
| SEC-04 / EXIF/GPS | **Open with better validation.** `storage_service.py` checks size, signatures, extension, decode and pixel count, then saves the original bytes. Validate sanitized output and existing media policy before public access. |
| SEC-05 / report race | **Open in code.** `report_service.py` reads eligibility and writes later. Report close checks active pickups separately. The pickup uniqueness constraint does not enforce these cross-row and transition invariants. PostgreSQL contention is NOT VERIFIED. |
| SEC-06 / public media | **Open.** The app mounts local uploads as static files; Nginx proxies that mount and the cloud path returns provider media URLs. The configuration of any existing cloud bucket is NOT VERIFIED. Require report-scoped access and verify every serving path. |
| SEC-07 / orphan uploads | **Open.** Report creation saves media before committing the report, with no compensating deletion on persistence failure. Cloud failure can lead to silent disk fallback. Define cleanup, retries and object reconciliation. |

Additional checks for Phase 11 include password recovery, address verification, session rotation or revocation, privileged account protections, auth response consistency, least-privilege deployment settings and privacy controls for location, report images, leaderboard names and logs. Assess which account features are release requirements. Current guards include bcrypt byte-length validation, active-user RBAC, ownership checks, Pydantic bounds and sanitization, media type validation, and basic headers and rate limits. Browser token storage increases the impact of script execution in the origin.

## Discovery dependency and artifact checks (historical)

- Both npm lockfiles were queried against the npm advisory service without package changes. Root QA lockfile: 0 reported. Frontend lockfile: **7 reported, 4 high and 3 moderate**, covering `react-router`, `react-router-dom`, `vite`, `vitest`, `@vitest/mocker`, `source-map-js` and `undici`. These counts include development and transitive packages. Establish runtime reachability and fix or disposition each finding in the resolved release graph.
- The installed Python environment includes `python-multipart 0.0.20`, below the advisory's patched 0.0.27. Reports accept multipart inputs. This is a release blocker for the tested dependency set. [GitHub reviewed multipart advisory](https://github.com/advisories/GHSA-pp6c-gr5w-3c5g)
- Installed Pillow 11.3.0 falls in the advisory range for PNG EXIF parsing. Reachability through the current decode path is unverified. Check the allowlisted upload formats and any future metadata stripping against a patched release. The current requirement ceiling excludes the cited fixed 13.0.0. Full Python, native library, container and hosted dependency inventories were not scanned. [GitHub reviewed Pillow advisory](https://github.com/advisories/GHSA-g4qv-2jxx-769h)
- Static build-context inspection found unsafe packaging from this checkout. Root-context Docker builds can include actual backend env files, DBs, uploads and local dependencies. No image was built. Verify exclusion of every sensitive and generated artifact before producing releasable images.

## Deployment gates

| Confirmed blocker | Required acceptance evidence |
|---|---|
| Unclosed security findings and unverified deployment settings | Phase 11A guard regression passes. Close or disposition remaining high-risk findings, verify proxy and media policy, and verify production mode and host-provided runtime secrets in staging. |
| Affected dependency set and unsafe build context | Reproducible reviewed locks/resolution, advisory scans on release artifacts, no unresolved reachable High/Critical findings, clean artifact inventory, and CI on a clean checkout. |
| Unknown live schema and PostgreSQL migration behavior | Approved schema inventory on a protected copy, migration/restore rehearsal, model and revision parity, uniqueness/ownership validation and backup evidence. |
| Incomplete integration/release gates | Real isolated browser-to-API-to-PostgreSQL tests for role and lifecycle paths, negative cases, production-shaped media tests, CI with reproducible QA and no ignored runner dependency. |
| Unverified production environment | Approved staging and deployment target, HTTPS canonical domains and CORS, durable private media, monitorable readiness, logging, backup and rollback sign-off. |

Keep a single SPA and API service with PostgreSQL and durable private media. Select one primary deployment path in Phase 15. Validate HTTPS at the trusted ingress, alerts and redacted logs, retention and storage policy, and a release rollback that remains compatible with the current schema. Use representative datasets to set measurable latency/error budgets. Make launch-critical journeys keyboard-operable and check WCAG 2.2 AA criteria before sign-off. Optional improvements include a true basemap, richer support, real-time transport replacing polling, and measurement-driven chunk splitting or aggregate optimization.

## Release checkpoint, 7 December 2026

### Phase 11H container scans

Trivy 0.77.0 used the advisory DB updated 7 December at 07:04 UTC. All three exact tested Linux ARM64 images had zero detected vulnerabilities and secrets across all scanned severities. The Alpine backend replaces the Debian artifact with 47 high findings. The non-root PostgreSQL derivative replaces the stock candidate with the critical finding in gosu. Keep archive findings tied to the exact tested artifact and scan the target architecture before promotion.

| Image | Local image ID |
|---|---|
| Python 3.11 Alpine backend | `sha256:df85550070617792af6862551db14a78090dea96d9e53f092d3026aba078072e` |
| Nginx frontend | `sha256:6ba47123c921bec8e8e64a3f057f963e1884f12d0cab99d19e0b855b50dfd18c` |
| Non-root PostgreSQL 16 Alpine | `sha256:f5eca76cd2b55c2cc64889a0a718d0c086bd976c8c18009812752e2514b89bdd` |

### Phase 12 migrations and existing data

Production app startup checks that the database is at the single packaged Alembic head. It performs the check without creating tables. The Docker and Render startup commands separately execute Alembic before starting Uvicorn. In staging and production, run one migrator while writes are fenced before deploying other instances. Use `/ready` for database-dependent probes. The existing `/health` response remains useful for diagnostics and clients.

The isolated PostgreSQL 16.15 fixture upgraded from revision `d7209a984f11` through coordinate reconciliation, auth version and shared rate limiting. The legacy report's coordinates and pickup status survived, the account got auth version zero, and the rate-limit table existed. A fresh stack also migrated and became ready. The restore matched counts across six tables and the media archive's single private PNG decoded without EXIF.

After approval, identify the exact database, revision, database engine, media roots/provider buckets and a protected execution host. Capture a consistent encrypted backup and verify digests and readability. Restore to a separate restricted target with production access disabled. Inventory columns and constraints, row counts, auth defaults, dangling foreign keys, active pickup duplicates and legacy media references. Test the actual revision on the copy with Alembic, verify representative sign-in and authorized media, and measure upgrade and restore durations before estimating downtime. For a legacy cloud object, copy and sanitize it to private storage, validate ownership and access, then separately authorize source privacy and cache cutoff. Record unversioned or drifted schemas for explicit reconciliation. Never stamp a database to bypass a mismatch. Preserve the source and keep a pre-migration snapshot until the operator validates restoration. An original database cutover requires separate approval.

### Phases 13 and 14 local browser and performance

Combined QA passed 501 executions, with zero failures or skips. Six separate SQLite migration tests also passed. Two Chromium tests passed against the running Nginx, FastAPI and PostgreSQL stack. They covered citizen registration and report/photo submission in the browser, admin approval and collector pickup through the running API, cross-account and anonymous photo denial, resolved state and notification read state in the browser, separate admin and collector browser sign-ins, and mobile registration at 360 pixels using the keyboard. Staff dashboard and analytics routes now split on navigation. Initial minified JavaScript dropped from 518.97 to 439.02 kB, with 123.72 kB gzip. The Vite 500 kB chunk warning cleared. The loopback readiness p95 was 25.5 ms over 40 requests at concurrency four against a 500 ms smoke budget. These measurements cover a small synthetic installation. Representative database performance, screen-reader and contrast checks, full staff UI journeys, and 17 React lint warnings remain open. Starlette still warns about its test-client transport and legacy HTTP status names.

### Phases 15–18 hosting and release

Use one Docker VPS with a TLS reverse proxy and the same-origin Nginx web/API ingress, FastAPI workers, private PostgreSQL, and a durable private media volume. Bind the Compose frontend to loopback using `GREENLOOP_BIND_ADDRESS` when using a host TLS terminator. Expose only TLS and narrowly scoped operator access on the VPS. Keep database and backend ports private. Review real-client identity at each TLS/proxy hop before launch. The hosting topology must preserve the public client identity using explicitly trusted peers, or users may share one limiter identity. Configure synthetic staging independently so it cannot reach production data or volumes.

Hetzner CAX21 was listed at €10.49/month in Germany and Finland, excluding tax and IPv4. Backups, domain, separate staging and monitoring can add costs. Confirm region, estimate and backup retention with the owner before provisioning. Render's free web instances lack persistent disks and free PostgreSQL has a 30-day lifetime. A split paid Render and Vercel deployment remains an alternative at higher operational complexity. Vercel Hobby is limited to personal, non-commercial use. [Hetzner price schedule](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/) [Render free tier](https://render.com/docs/free) [Vercel Hobby](https://vercel.com/docs/plans/hobby)

The local GitHub Actions definition runs QA, disposable SQLite migrations, dependency audits, three builds, Trivy and the loopback release drill. Clean-checkout CI is pending authorized publication. Promote the same scanned digests through staging and production, record the source SHA and dependency resolution, and verify the final architecture. The Dockerfiles currently resolve moving base tags, OS repositories and Python ranges, so rebuilds at a later date can differ. Hosted staging, public TLS, production smoke and alert delivery are gates awaiting authorization.

### Phase 19 backup and rollback preparation

Before a deployment, fence writes at the application ingress and allow in-flight work to finish. Keep the app container running while the backup helper reads the private media directory. In the approved Compose project, run `scripts/backup.sh` with `BACKUP_DIR` pointed to restricted storage. It streams a custom-format PostgreSQL dump and media archive, verifies both are legible, writes SHA-256 checksums, and publishes the complete bundle within one filesystem. Encrypt it and transfer it off-host to an approved destination. Protect the encryption key separately. Confirm the backup cadence and recovery objectives with the operator.

For a restore, verify `shasum -a 256 -c SHA256SUMS`, restore the dump with `pg_restore --exit-on-error` into a new database and extract the media to a fresh private volume. Verify migration head, row and reference counts, file ownership and authorized delivery before switching traffic. Drain or fence writes before a cutover. Keep the old volume and prior scanned image digests until recovery is confirmed. If rolling back only images, verify schema and auth-version compatibility first. Use the approved recovery copy if rolling back data is required, and account for writes after the recovery point. Avoid automatic downgrades after live writes. The isolated dump and media restore passed. The backup helper was also exercised in a separate disposable Compose project, and both checksums, the extracted media bytes and a restored fixture row matched. Hosted probes, off-host retention, alert routing and rollback timings still require an approved drill.

## Final deployment execution checkpoint

### Local service and existing-data inventory

The isolated Compose project `greenloop-release-local-18780` uses dedicated PostgreSQL and uploads volumes. Its frontend is `http://127.0.0.1:18780/` and the API is `http://127.0.0.1:18781/`. API docs, health and readiness are available at `/docs`, `/health`, and `/ready` on the API origin. The synthetic account file and command wrapper reside in the Git-ignored `.greenloop-local/` directory.

Filesystem metadata confirmed `backend/greenloop.db`, `backend/uploads/`, root `uploads/`, and `backups/`. The legacy Docker database attaches `greenloop_postgres_data` at `/var/lib/postgresql/data` and its backend attaches `greenloop_uploads_data` at `/app/uploads`. The current local development environment points to `backend/greenloop.db` and `backend/uploads/`. The examples describe SQLite and Compose sources, and the files and mounts alone do not establish the authoritative data source. Existing dataset contents were untouched. The owner must designate the authoritative pair and independently authorize a protected copy. Use the Phase 12 procedure above. For live SQLite, use SQLite's consistent backup facility from a sanctioned context and validate the restored copy with `PRAGMA integrity_check` and `PRAGMA foreign_key_check`. Include WAL state through that backup process. On PostgreSQL use a custom-format dump and verify a restore into a separate new database. Compare source and restored row counts, primary keys, foreign keys, active pickup uniqueness, stored reference types and file counts before authorizing any cutover.

### Local workflow and load evidence

An additional isolated browser workflow verified citizen profile update and reload, message round-trip with a collector, rewards data, admin analytics and citizen policy denials. The latest full disposable release drill exercised three live browser tests, fresh and historical PostgreSQL migrations and database/media restore. A separate controlled test populated 250 synthetic citizens and 10,000 reports, then sent 180 authenticated requests at concurrency eight with zero failures. Local route p95 was 34.2 ms for report listing, 52.2 ms for rewards and 66.7 ms for analytics. The PostgreSQL report query used the user ID index. This fixture is a launch-scale sanity check and does not establish hosted capacity.

### Hosting and rollout plan

First choice for a synthetic student portfolio staging demo is an Oracle Always Free Ampere A1 Linux ARM64 VPS if home-region capacity and eligible resources are available. Oracle documents 2 OCPUs, 12 GB RAM, 200 GB of home-region block storage across eligible volumes and idle VM reclamation. Keep independently recoverable encrypted backups. Compute and eligible storage can cost zero, while a domain and off-host backup or monitoring can cost extra. Continuous availability requires agreement on the free tier's reclamation risk. If capacity or continuity is unsuitable, the documented Hetzner CAX21 EU price is €10.49 per month before tax, IPv4, backups and domain. Confirm availability and the full quote before provisioning. Render Free does not provide a persistent app disk and its PostgreSQL expires after 30 days. [OCI Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) [Hetzner pricing](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/) [Render Free](https://render.com/docs/free)

After staging approval, use a separate ARM64 host/project and staging hostname with synthetic data only. Copy the example environment into a protected host-local file, set `APP_ENV=production` to exercise the production configuration guards with synthetic staging data, a fresh `SECRET_KEY`, an isolated `POSTGRES_DB` and `POSTGRES_USER`, a random `POSTGRES_PASSWORD`, the corresponding internal `DATABASE_URL`, the exact HTTPS `BACKEND_CORS_ORIGINS`, and `GREENLOOP_BIND_ADDRESS=127.0.0.1` with an unused port. Keep `GREENLOOP_FRONTEND_IP` inside the deployment subnet. Provision a host TLS proxy with Let's Encrypt, redirect HTTP to HTTPS, and forward the canonical hostname and socket-derived client IP to loopback. On a Linux host, configure Nginx real-IP processing with `set_real_ip_from <verified exact proxy peer>`, `real_ip_header X-Forwarded-For` and `real_ip_recursive off` after measuring the real connection peer. The API trusts only the frontend container. Use two distinct staging ingress clients to verify independent shared rate limits, HTTPS and that spoofed forwarding headers are discarded. Confirm normal diagnostics and alert delivery for readiness, HTTP error rate, disk consumption, certificate expiry and backup age. Test image privacy and an off-host recovery while staging still serves fixtures. Promote unchanged, architecture-matched scanned image digests after hosted checks pass and production cutover is separately approved.

### Final local quality and release gates

After the responsive and accessibility fixes, axe 4.14.1 found zero selected WCAG A/AA violations on nine authenticated pages at 390 and 1280 pixels. The measured horizontal overflow cleared on citizen dashboard, notifications, collector workspace and admin dashboard. The browser also exercised keyboard registration. Manual screen-reader and other theme coverage remain open.

The source snapshot installed dependencies from scratch. Combined tests passed 501 executions with zero failures or skips, separately from six disposable SQLite migration tests and three live browser tests. TypeScript and production frontend builds passed. Lint reports 17 React warnings. Starlette still reports its test-client transport and legacy status-name deprecations. Root and frontend npm audits and the exact 35 installed Python distributions returned zero known vulnerabilities. Trivy reported zero vulnerabilities and zero secret findings for the tested Linux ARM64 backend, database and rebuilt frontend. The clean candidate source scan found zero secrets. GitHub Actions passed actionlint locally. The first run on the authorized repository SHA and promotion of immutable scanned images remain release gates. A disposable frontend rollback to the prior retained image passed. The earlier asset was served, API readiness and anonymous denial persisted, and the database retained its resolved fixture rows. A hosted rollback and timed recovery remain open. The current health payload reports application version `1.0.0`.

## OCI staging operator checklist

The recommended target is one Always Free Ampere A1 Linux ARM64 VM in the tenancy's home region. OCI documents 2 OCPUs, 12 GB of memory, 200 GB of combined eligible block storage and up to five volume backups. OCI lists the first 10 TB/month of internet egress as free. After the trial, Always Free Object Storage includes 20 GB and 50,000 API requests per month. Confirm the selected home-region shape, OS, volume, address, bucket and projected usage in the console before authorization to provision. Regional A1 capacity is visible there. Oracle can reclaim idle instances, so maintain a recovery copy outside the VM and avoid depending on continuous uptime for an idle portfolio demo. [OCI Free Tier](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier.htm) [Always Free quotas](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) [OCI networking pricing](https://www.oracle.com/cloud/networking/virtual-cloud-network/pricing/)

The account owner uses [Oracle Start for Free](https://www.oracle.com/cloud/free/), selects their country and verifies their email, chooses the eligible home region, and completes any requested phone and payment-card identity verification. Existing OCI users should use the existing tenancy. Oracle says identity verification can involve a temporary card authorization hold. Keep the account on Always Free and return with the region and console-confirmed A1 eligibility. Keep credentials and verification codes in the provider flow. [Oracle Free Tier FAQ](https://www.oracle.com/cloud/free/faq/)

If A1 capacity is unavailable, keep the verified local demo as the zero-cost fallback. Google Cloud has a free US-region x86 e2-micro, 30 GB eligible disk and 1 GB outbound transfer per month. It has much less memory and would require separate AMD64 image builds, load verification and an approved billing setup. It remains unqualified for this stack. Render Free fails the database and disk persistence requirements. [Google Cloud Free Program](https://docs.cloud.google.com/free/docs/free-cloud-features) [Render Free limitations](https://render.com/docs/free)

### After separate infrastructure and staging approval

1. Create an eligible ARM64 Ubuntu VM and persistent disk in the chosen OCI home region. Set OCI and host firewall rules to allow TCP 443 and TCP 80 for HTTPS issuance and redirect, and limit SSH to the operator's approved source. Publish no backend or PostgreSQL port. Configure an approved staging hostname and DNS records. Install Docker and Compose on the host. Run `uname -m` and require `aarch64`.
2. Copy the verified release source and obtain the promoted backend, frontend, and PostgreSQL images from the approved distribution method. Compare their full digests or their loaded image IDs and architecture against the release record. Configure `GREENLOOP_BACKEND_IMAGE`, `GREENLOOP_FRONTEND_IMAGE` and `GREENLOOP_POSTGRES_IMAGE` with the vetted references. Use registry digest references when pushing images is separately authorized. For offline transfer, verify the archive SHA-256 on both ends, load the archive and compare IDs under unique release tags. Assign the staging DB name and user, independent random secrets and the exact HTTPS origin in a mode-0600 `/etc/greenloop/staging.env`. Keep `APP_ENV=production` to exercise the production guards.
3. From the release directory, copy `deployment/oci/trusted-edge.conf.example` to `/etc/greenloop/trusted-edge.conf`, set `GREENLOOP_TRUSTED_EDGE_FILE` accordingly, and keep the documented nonmatching address until the actual exact Linux host proxy peer has been measured. Use the Caddyfile example with `GREENLOOP_HOSTNAME` set to the staging hostname and `GREENLOOP_LOOPBACK_PORT` set to the Compose `PORT`. Install and enable Caddy on the host with those variables in its service environment. Caddy terminates HTTPS and replaces forwarding headers at the public boundary. Confirm the peer from a legitimate ingress request and configure that exact peer in the mounted Nginx file, then validate client identity from two authorized staging sources.
4. Review the quiet configuration, then start the immutable images using the commands below. Compose starts a single backend migrator before API workers. Compare the reported migration head, status and persistent mount paths against the staging record.

```sh
docker compose -p greenloop-staging --env-file /etc/greenloop/staging.env \
  -f docker-compose.yml -f deployment/oci/compose.images.yml config --quiet
docker compose -p greenloop-staging --env-file /etc/greenloop/staging.env \
  -f docker-compose.yml -f deployment/oci/compose.images.yml up --no-build --pull never -d --wait
docker compose -p greenloop-staging --env-file /etc/greenloop/staging.env \
  -f docker-compose.yml -f deployment/oci/compose.images.yml ps
curl --fail --show-error "https://$GREENLOOP_HOSTNAME/ready"
```

5. From the release checkout, set `QA_STAGING_HOSTNAME`, `QA_STAGING_BASE_URL=https://<approved-staging-hostname>` and the synthetic `QA_STAGING_ADMIN_EMAIL` and `QA_STAGING_ADMIN_PASSWORD` in the operator environment. Run `npx playwright test --config qa/playwright.staging.config.ts` against the approved synthetic staging instance. Verify TLS, policy and photo access, database persistence, and client-specific shared quotas. Check that separate clients do not share a limiter identity and that an untrusted client cannot select its identity with supplied headers. Route readiness, errors, usage, expiry and backup age to the operator, then verify a test alert arrives. Never copy production data into this environment.
6. Fence writes during a consistent database and media backup. On the staging host use `COMPOSE_PROJECT_NAME=greenloop-staging COMPOSE_FILE=docker-compose.yml:deployment/oci/compose.images.yml COMPOSE_ENV_FILES=/etc/greenloop/staging.env BACKUP_DIR=/var/backups/greenloop-staging bash scripts/backup.sh` from the release directory and check `SHA256SUMS`. Encrypt the bundle before transfer, for example `tar -C "$BACKUP_BUNDLE" -cf - . | age -r "$BACKUP_RECIPIENT" -o "$BACKUP_BUNDLE.tar.age"`. Upload only ciphertext to an approved private off-host bucket or other destination. For OCI Object Storage, scope the host identity to the backup bucket and measure object count and bytes against the quota. Use a scheduled timer with alerting once the backup and upload commands pass staging. Store the decryption identity outside OCI host access. Rehearse automated recovery by decrypting and checking the fixture bundle on an isolated restore target, restoring the dump using `pg_restore --exit-on-error`, and validating counts, file ownership, authorized delivery and elapsed time. Switch traffic only after readiness and a human review of recovery results.
7. Test rollback by restoring the previously tested frontend and backend references in a separate environment first. Verify schema compatibility and reuse the existing staging data volumes for a compatible image rollback. For a data restore, use separate empty volumes and the tested backup bundle. Never perform automatic Alembic downgrades or overwrite the primary volumes.

### Production decision

For a portfolio demo with no historical-data requirement, use a new production database and private media volume after the owner explicitly confirms that scope. Seed only approved demo data. If existing records are required, request separate authority for identifying access scope, making a protected copy, rehearsing migration on the copy, changing historical media access and finally cutting over. Preserve the original sources in either case. Obtain separate public production approval after staging and the recovery drill pass.

### Manual assistive-technology verification

On macOS, enable VoiceOver with Command–F5, open the local loopback site, and test keyboard and rotor navigation through headings, landmarks and form controls. Confirm focus enters and returns from dialogs, errors and live messages are announced once, tables expose headers, and icon-only navigation announces its purpose. Repeat the authentication, report submission, photo disclosure, notifications and staff actions at 200% zoom. Record browser, OS, security role and observed result in this report. Automated axe checks do not establish screen-reader behavior.

## Publication checkpoint

The original 176-path manifest was verified byte-for-byte against the scanned index and published only to `codex/greenloop-v2-release`. GitHub Actions succeeded on `8c0360dfba9a7a0c4999b476fd4699fba27af2d7`. [Initial release CI](https://github.com/PrinceChoudhary12/GreenLoop/actions/runs/47873371985)

The follow-up changed Starlette status names to their supported forms and moved the HTTPX2 transport to test dependencies. Verified QA output contained no Starlette deprecation warnings. React lint warnings decreased from 17 to 13 by separating theme context from the provider and fixing the search dialog's lifecycle and keyboard callback. Remaining warnings are in data-fetching and state effects and need behavior-preserving refactors. Automated axe scans on four authenticated routes at 390 px across dark, forest, ocean, midnight, warm-earth and high-contrast themes reported no selected violations or horizontal overflow after contrast fixes. Human assistive-technology verification remains open.

The staging overlay and smoke configuration are prepared for separate approval. Availability, live ingress, hosted recovery and public production remain unverified. Existing historical data is only required if the portfolio owner elects to preserve it in the hosted application.
