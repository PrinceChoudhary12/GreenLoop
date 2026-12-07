#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
q=$(mktemp -d "${TMPDIR:-/tmp}/greenloop-smoke.XXXXXXXX")
run_id="greenloop-smoke-$(basename "$q" | cut -d. -f2 | tr '[:upper:]' '[:lower:]')"
d() { docker "$@"; }
net=""
volume=""
resources=()
cleanup() {
    for (( i=${#resources[@]}-1; i>=0; i-- )); do d rm -f "${resources[$i]}" >/dev/null || true; done
    if [[ -n "$volume" ]]; then d volume rm "$volume" >/dev/null || true; fi
    if [[ -n "$net" ]]; then d network rm "$net" >/dev/null || true; fi
    rm -rf "$q"
}
trap cleanup EXIT
umask 077
subnet="10.253.246.0/24"
edge_ip="10.253.246.250"
net=$(d network create --subnet "$subnet" "$run_id-net")
volume=$(d volume create "$run_id-data")
db=$(d run -d --name "$run_id-db" --network "$net" --network-alias db --mount "source=$volume,target=/var/lib/postgresql/data" \
    -e POSTGRES_DB=qa_isolated -e POSTGRES_USER=qa_isolated -e POSTGRES_PASSWORD=synthetic-release-db "greenloop-postgres:verify")
resources+=("$db")
for i in {1..35}; do
    if d exec "$db" pg_isready -h 127.0.0.1 -U qa_isolated -d qa_isolated >/dev/null 2>&1; then break; fi
    sleep 1
done
d exec "$db" pg_isready -h 127.0.0.1 -U qa_isolated -d qa_isolated >/dev/null
test "$(d exec "$db" id -u)" != 0
cat > "$q/release-smoke.env" <<'ENV'
APP_ENV=production
DEBUG=False
DATABASE_URL=postgresql+psycopg2://qa_isolated:synthetic-release-db@db:5432/qa_isolated
BACKEND_CORS_ORIGINS=["https://qa.invalid"]
PROXY_MODE=forwarded
RATE_LIMIT_AUTH_PER_MINUTE=150
RATE_LIMIT_API_PER_MINUTE=500
WEB_CONCURRENCY=2
ENV
printf 'SECRET_KEY=%s\nTRUSTED_PROXY_NETWORKS=%s\n' "$(python3 -c 'import secrets; print(secrets.token_urlsafe(48))')" "$edge_ip" >> "$q/release-smoke.env"
api=$(d run -d --name "$run_id-api" --network "$net" --network-alias backend --env-file "$q/release-smoke.env" "greenloop-backend:verify")
resources+=("$api")
for i in {1..40}; do
    if d exec "$api" python -m backend.scripts.check_health >/dev/null 2>&1; then break; fi
    sleep 1
done
d exec "$api" python -m backend.scripts.check_health
export QA_LIVE_ADMIN_EMAIL=disposable-admin@example.test
export QA_LIVE_ADMIN_PASSWORD=FixtureAdminTokenOnly456!
d exec -e QA_LIVE_ADMIN_EMAIL -e QA_LIVE_ADMIN_PASSWORD "$api" python -c '
import os
from backend.app.core.security import get_password_hash
from backend.app.db.session import SessionLocal
from backend.app.models.enums import UserRole
from backend.app.models.user import User
with SessionLocal.begin() as db:
 db.add(User(name="Synthetic Operator", email=os.environ["QA_LIVE_ADMIN_EMAIL"],
             password_hash=get_password_hash(os.environ["QA_LIVE_ADMIN_PASSWORD"]), role=UserRole.ADMIN))
'
web=$(d run -d --name "$run_id-web" --network "$net" --ip "$edge_ip" -p 127.0.0.1::8080 "greenloop-frontend:verify")
resources+=("$web")
socket=$(d port "$web" 8080/tcp)
test "${socket%:*}" = 127.0.0.1
export QA_LIVE_BASE_URL="http://$socket"
for i in {1..20}; do
    if curl --fail --silent "$QA_LIVE_BASE_URL/ready" >/dev/null; then break; fi
    sleep 1
done
curl --fail --silent "$QA_LIVE_BASE_URL/ready" >/dev/null
python3 - <<'PYTHON'
import concurrent.futures
import math
import os
import time
from urllib.request import urlopen

def readiness_sample(_):
    started = time.monotonic()
    with urlopen(os.environ["QA_LIVE_BASE_URL"] + "/ready", timeout=2) as response:
        if response.status != 200:
            raise RuntimeError(f"Readiness returned {response.status}")
        response.read()
    return (time.monotonic() - started) * 1000

with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
    samples = sorted(executor.map(readiness_sample, range(40)))
p95 = samples[math.ceil(len(samples) * 0.95) - 1]
print(f"Loopback readiness p95 {p95:.1f} ms across 40 requests, concurrency 4")
if p95 > 500:
    raise SystemExit("Loopback readiness exceeded the 500 ms smoke budget")
PYTHON
npm run qa:e2e:live
d exec "$db" pg_dump -U qa_isolated -d qa_isolated -Fc > "$q/disposable-restore.dump"
d exec "$db" createdb -U qa_isolated qa_restored
d exec -i "$db" pg_restore --exit-on-error -U qa_isolated -d qa_restored < "$q/disposable-restore.dump"
for table in users waste_reports pickups activity_logs notifications alembic_version; do
    source_count=$(d exec "$db" psql -U qa_isolated -d qa_isolated -Atc "SELECT count(*) FROM $table")
    restored_count=$(d exec "$db" psql -U qa_isolated -d qa_restored -Atc "SELECT count(*) FROM $table")
    test "$source_count" = "$restored_count"
    printf 'Restored and verified %s row count %s\n' "$table" "$restored_count"
done

d exec "$api" tar -czf - -C /app/uploads . > "$q/uploads.tar.gz"
d run --rm --network none -i --entrypoint /bin/sh greenloop-backend:verify -ec '
    restored=$(mktemp -d)
    tar -xzf - -C "$restored"
    test "$(find "$restored" -type f | wc -l)" -eq 1
    photo=$(find "$restored" -type f)
    python -c "
from PIL import Image
import sys
with Image.open(sys.argv[1]) as image:
    assert image.format == \"PNG\"
    assert not image.getexif()
    image.load()
" "$photo"
' < "$q/uploads.tar.gz"
echo "Restored and decoded the private report image"

d exec "$db" createdb -U qa_isolated qa_legacy
legacy_url=postgresql+psycopg2://qa_isolated:synthetic-release-db@db:5432/qa_legacy
d exec -e DATABASE_URL="$legacy_url" "$api" python -m alembic -c /app/backend/alembic.ini upgrade d7209a984f11
d exec -i "$db" psql -U qa_isolated -d qa_legacy -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO users (id, name, email, password_hash, role, is_active)
VALUES (1, 'Synthetic Legacy Citizen', 'legacy@example.test', 'fixture-hash', 'CITIZEN', true);
INSERT INTO waste_reports (id, user_id, category, description, location, latitude, longitude, status, priority)
VALUES (1, 1, 'PLASTIC', 'Synthetic legacy report', 'Fixture', 20.5, 72.25, 'SUBMITTED', 'LOW');
INSERT INTO pickups (id, report_id, user_id, status) VALUES (1, 1, 1, 'REQUESTED');
SQL
d exec -e DATABASE_URL="$legacy_url" "$api" python -m backend.scripts.run_migrations
legacy_state=$(d exec "$db" psql -U qa_isolated -d qa_legacy -Atc "
    SELECT u.auth_version, r.latitude, r.longitude, p.status
    FROM pickups p JOIN waste_reports r ON r.id=p.report_id JOIN users u ON u.id=r.user_id
    WHERE p.user_id=u.id AND u.email='legacy@example.test'")
test "$legacy_state" = '0|20.5|72.25|REQUESTED'
test "$(d exec "$db" psql -U qa_isolated -d qa_legacy -Atc "SELECT to_regclass('rate_limit_counters')")" = rate_limit_counters
echo "Upgraded a populated historical schema and verified account, report and pickup preservation"
