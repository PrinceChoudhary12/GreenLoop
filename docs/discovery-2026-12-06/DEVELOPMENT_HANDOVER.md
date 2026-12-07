# GreenLoop V2.0 development handover

## Starting point

- Workspace `~/Desktop/GreenLoop`, origin `PrinceChoudhary12/GreenLoop`, local `main` at `5710842` plus extensive tracked and untracked work. Treat the existing changes as user-owned. Read [Project state](PROJECT_STATE.md) before interpreting the older README.
- React/TypeScript/Vite SPA, Python FastAPI/SQLAlchemy 2 application, Alembic revisions, local SQLite and PostgreSQL production configuration. Use Node 24 and a fresh Python 3.11 environment with `backend/requirements.txt` for development. This requirements file includes `requirements-runtime.txt` and adds the test packages. The Docker backend installs only runtime requirements. The old local Python 3.9 virtual environment was preserved.
- Resume from the [master roadmap](MASTER_ROADMAP.md) and [production readiness report](PRODUCTION_READINESS.md). Phases 11F–11H completed locally. Existing-data approval and publishing approval are the immediate external gates. No hosted staging or public rollout has occurred.

## Commands and isolation

Run development services only after selecting disposable or explicitly approved settings. The API startup initializes tables and may touch the configured database. Start commands are for normal development after discovery restrictions are lifted.

| Purpose | Command from repository root or specified directory |
|---|---|
| Backend local startup | `cd backend && .venv/bin/python run.py` with verified isolated settings. Expected endpoint `http://127.0.0.1:8000`. |
| Frontend dev | `npm --prefix frontend run dev`. Configured port 5173. Use the matching API base or reviewed development proxy. |
| Safe isolated combined QA | `npm run qa:local`. Verify `qa/lib/runner.mjs` exists. Use a temporary source copy with working installed dependencies, no real env files, uploads or databases, and a free or isolated proxy target. |
| Isolated checks | `npm run qa:health`, `npm run qa:backend`, `npm run qa:frontend`, `npm run qa:security`, `npm run qa:e2e`. These are the commands invoked by the combined runner. |
| Frontend checks | `npm --prefix frontend test -- --run`, `npm --prefix frontend run lint`, `npm --prefix frontend run build`. Build includes `tsc -b` and Vite output. |
| Mocked Chromium smoke | `./node_modules/.bin/playwright test --config qa/playwright.config.ts` from the isolated root. Vite binds loopback port 4173 and requires execution permission in restricted environments. Check port 8000 isolation first. |
| API docs and probe | In a verified dev environment, inspect `/docs`, `/openapi.json`, `/health` and `/api/v1/health`. Keep status/body readiness distinction in mind. |

Run both Docker builds from the repository root. The service-local ignore files do not cover these contexts. Keep the root allowlist current when adding a build input, and review any Dockerfile-specific ignore file before introducing it. Validate Compose with a synthetic env file and quiet output. Inspect and scan exact release candidates after rebuilding with refreshed base images and OS packages. Use a fresh bridge, a loopback-only frontend, and disposable data for smoke tests. The tested Compose PostgreSQL image is the non-root Alpine derivative. Never point smoke resources at existing volumes.

An already-created backend database must have migration `b71d3c5f84e2` before running the version-aware app. The Docker and Render start commands apply Alembic before serving requests. Running Uvicorn directly does not migrate an existing schema. Use only disposable data unless Phase 12 approves the target. Deploy the version-aware app without mixed legacy instances, expect one-time sign-in, and preserve authentication-version data on rollback.

Phase 11F provides private local media through the authorized report image endpoint. Keep the uploads volume durable and private. Historical cloud URLs need an approved migration and access cutoff before production. The old cloud configuration does not enable new uploads to a provider.

The shared limiter requires `c5924ef36ad1` on existing schemas. Direct development uses `python run.py`, which disables Uvicorn proxy rewriting. Use `--no-proxy-headers` with any alternate Uvicorn invocation. Compose trusts only the configured Nginx address. Configure hosted `TRUSTED_PROXY_NETWORKS` after verifying the provider peer and header contract in staging. Keep that allowlist and both per-minute quota settings consistent across backends.

Bring existing dependencies into a safe working copy before executing tests. `qa/lib/runner.mjs` is eligible for staging under the updated allowlist. The combined runner continues to exclude migration tests. The CI workflow invokes them separately with disposable settings. Its pytest commands set an in-memory URL, temp uploads and synthetic environment. For a narrow config rerun, reuse that environment with `backend/.venv/bin/python -m pytest -q -p no:cacheprovider backend/tests/test_config.py`. Do not run bare backend pytest outside a vetted environment. Do not run `scripts/run_tests.sh` during discovery or before migration authorization because it includes migration tests. `scripts/setup_dev.sh` can install packages or create local settings and was not executed.

Production requires an explicit deployment-generated signing secret with at least 32 characters and 16 distinct characters, no whitespace or control characters, and no known placeholder patterns. Configure it via the existing `SECRET_KEY` environment contract. Accepted keys retain their original bytes. Using a different key invalidates tokens signed by the old key, so coordinate any deployed rotation with the release operator.

## Release checkpoint

- Use [the verification workflow](../../.github/workflows/verify.yml) for the three Docker build commands, then run `bash qa/run-release-smoke.sh`. It creates and cleans up its own synthetic PostgreSQL volume and loopback endpoint. Separate checks are required for the target architecture and hosted ingress.
- Current local image and runtime evidence, remaining browser/accessibility coverage, migration sequence and backup recovery are in [Production readiness](PRODUCTION_READINESS.md). Temporary execution evidence is reachable through `/tmp/greenloop-release.path` and `/tmp/greenloop-11g.path` for as long as those local files persist. Keep permanent records under the existing readiness document.
- No real credentials, data, provider changes, Git staging, commits, pushes or public listeners were needed for this checkpoint. The working tree includes prior user changes. Review and stage explicit paths only after approval.

## Engineering and release rules

1. Inspect the current diff and nearest implementation before modifying it. Keep existing APIs and functionality stable unless the phase explicitly changes a behavior.
2. Use a focused change and add or preserve regressions for meaningful behavior. Keep failing checks visible and never weaken assertions to reach a pass.
3. Follow existing boundaries. Use the same auth, business rules and media access policy across entry points. Document distinct transaction requirements before changing write flows.
4. Update documentation and real gate results during each phase. Show counts, distinct cases, exact failures and tested versions. Record unresolved issues with owners and target phases.
5. Preserve the index, working changes, actual environment files, databases, uploads and local backups. Keep credentials out of logs and artifacts. Phase 11B installation and audits ran in a disposable workspace. No live database access, migration, staging, commit, push or deploy occurred.
6. Get separate approval before existing-database inventory and reconciliation, destructive or costly actions, provisioning, and public changes. Work on protected disposable copies first. Do not build from this dirty root until effective context exclusions are in place.
7. Record the revision, health and launch smoke evidence before reporting public deployment. Preserve rollback, backup and operator responsibilities in the handover.

## Final release publication preparation

The exact proposed path manifest is `.greenloop-local/release-paths.nul`, a NUL-delimited local file. It includes existing user-authored source changes in the candidate. It excludes the unrelated untracked PDFs and JPEG, QA output, and local deployment state. Review the path list and complete change set before approval. The production candidate targets Linux ARM64. The workflow uses the matching GitHub-hosted runner and audits the exact distributions installed in the backend image.

After explicit Git approval and working-tree review, execute from the project root:

```sh
git diff --cached --quiet
git switch -c codex/greenloop-v2-release
git --literal-pathspecs add --pathspec-from-file=.greenloop-local/release-paths.nul --pathspec-file-nul
git diff --cached --check
git diff --cached --stat
git commit -m "Prepare GreenLoop V2 release candidate"
git push -u origin codex/greenloop-v2-release
```

Authorize staging and any costs independently. Require a successful workflow run on the actual SHA before selecting the ARM64 image digests for staging. Hosted environment configuration, ingress verification, monitoring, backup and rollback actions are recorded in [Production readiness](PRODUCTION_READINESS.md).
