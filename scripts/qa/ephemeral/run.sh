#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ]]; then
  [[ "${STUDIO_QA_ALLOW_LOCAL:-}" == 1 ]] || {
    echo 'Use a GitHub-hosted runner, or explicitly opt in on a disposable local Docker host.' >&2
    exit 2
  }
fi
for tool in docker node supabase; do
  command -v "$tool" >/dev/null || { echo "Required local QA tool missing: $tool" >&2; exit 2; }
done
[[ -S /var/run/docker.sock ]] || { echo 'No local Docker socket; remote Docker is not allowed.' >&2; exit 2; }

# Re-enter with no cloud credentials, CLI account, ambient PG variables or remote Docker context.
qa="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
if [[ "${1:-}" == --isolated ]]; then
  mode="${STUDIO_QA_MODE:-accounts}"
else
  mode="${1:-${STUDIO_QA_MODE:-accounts}}"
fi
case "$mode" in accounts|restore|retention|privacy-intake) ;; *) echo "Unknown disposable QA mode." >&2; exit 2 ;; esac
if [[ "${1:-}" != --isolated ]]; then
  work="$(mktemp -d /tmp/studio-qa.XXXXXXXX)"
  trap 'rm -rf -- "$work"' EXIT
  mkdir "$work/home"
  env -i PATH="$PATH" HOME="$work/home" LC_ALL=C CI=1 NO_COLOR=1 \
    XDG_CONFIG_HOME="$work/home/config" DOCKER_CONFIG="$work/home/docker" \
    DOCKER_HOST=unix:///var/run/docker.sock \
    STUDIO_QA_WORK="$work" STUDIO_QA_ALLOW_LOCAL=1 STUDIO_QA_MODE="$mode" \
    bash "$qa/run.sh" --isolated
  exit
fi

work="${STUDIO_QA_WORK:?Missing isolated work directory}"
[[ "$work" =~ ^/tmp/studio-qa\.[A-Za-z0-9]{8}$ && "$HOME" == "$work/home" && -d "$HOME" ]] || exit 2
[[ "${DOCKER_HOST:-}" == unix:///var/run/docker.sock && -z "${DOCKER_CONTEXT:-}" ]] || exit 2
[[ -z "${SUPABASE_ACCESS_TOKEN:-}${SUPABASE_URL:-}${SUPABASE_DB_PASSWORD:-}${SUPABASE_SERVICE_ROLE_KEY:-}" ]] || exit 2
root="$(cd "$qa/../../.." && pwd)"
cd "$work"
suffix="${work##*.}"
project="studio-qa-${suffix,,}"
container="supabase_db_$project"
if docker inspect "$container" >/dev/null 2>&1; then
  echo 'Refusing to reuse a database container.' >&2
  exit 2
fi

supabase init
if [[ ! -f supabase/config.toml ]]; then supabase config convert --to toml >/dev/null; fi
sed -i "s/^project_id = .*/project_id = \"$project\"/" supabase/config.toml
grep -Fxq "project_id = \"$project\"" supabase/config.toml
mkdir -p supabase/migrations supabase/functions
cp "$qa/bootstrap.sql" supabase/migrations/20261204033200_bootstrap_qa.sql
# Allowlist reviewed migrations; never copy the real-owner seed or ambient config.
for migration in \
  20261204033300_add_studio_multiuser_auth \
  20261204033400_secure_studio_account_tables \
  20261204033500_add_private_studio_support_center \
  20261204033600_add_per_user_connections \
  20261204033700_store_encrypted_private_room_key \
  20261217141500_native_handoffs; do
  cp "$root/supabase/migrations/$migration.sql" supabase/migrations/
done
cp -R "$root/supabase/functions/studio-sync-v2" supabase/functions/
# Disposable stack only; never copied to a linked project.
printf 'BLS_PRIVACY_EXPORT_ENABLED=1\n' > supabase/functions/.env
mkdir -p supabase/functions/_shared
cp "$root/supabase/functions/_shared/scene-layer-fields.mjs" supabase/functions/_shared/
cp "$root/supabase/functions/_shared/source-video-filters.mjs" supabase/functions/_shared/
cp "$root/supabase/functions/_shared/global-camera.mjs" supabase/functions/_shared/

# This local gateway delegates session validation to the real Studio Edge code.
# No hosted configuration or function deployment is created by this fixture.
printf '\n[functions.studio-sync-v2]\nverify_jwt = false\n' >> supabase/config.toml
if [[ "$mode" == privacy-intake ]]; then
  # Promotes the staged SQL ONLY into the newly-created local disposable stack.
  cp "$root/supabase/staged/privacy-intake.sql" supabase/migrations/20270102000000_privacy_intake_qa.sql
  cp "$root/supabase/staged/privacy-rights-manifest.sql" supabase/migrations/20270102000001_privacy_rights_qa.sql
  cp -R "$root/supabase/functions/studio-privacy-intake" supabase/functions/
  export STUDIO_PRIVACY_QA_KEY="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(48).toString("base64url"))')"
  printf 'BLS_PRIVACY_QUEUE_ENABLED=1\nBLS_PRIVACY_QUEUE_REDACTION_ENABLED=1\nBLS_PRIVACY_RIGHTS_ENABLED=1\nBLS_PRIVACY_QUEUE_KEY=%s\n' "$STUDIO_PRIVACY_QA_KEY" >> supabase/functions/.env
  printf '\n[functions.studio-privacy-intake]\nverify_jwt = false\n' >> supabase/config.toml
fi
cleanup() {
  local status="$?"
  trap - EXIT
  if ! supabase stop --no-backup > "$work/stop.log" 2>&1; then
    echo 'Ephemeral stack cleanup failed.' >&2
    if [[ "$status" == 0 ]]; then status=1; fi
  fi
  exit "$status"
}
trap cleanup EXIT
if ! supabase start > "$work/start.log" 2>&1; then
  echo 'Could not start the disposable Supabase stack.' >&2
  tail -n 25 "$work/start.log" | sed -E 's/(sb_(secret|publishable)_[A-Za-z0-9_-]+)/[local key hidden]/g;s/(eyJ[A-Za-z0-9._-]{20,})/[local token hidden]/g'
  exit 1
fi
docker exec -i "$container" psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 < "$qa/check.sql"
if [[ "$mode" == restore ]]; then
  node "$qa/restore.mjs" "$container"
elif [[ "$mode" == retention ]]; then
  node "$qa/session-retention.mjs" "$container"
elif [[ "$mode" == privacy-intake ]]; then
  node "$qa/privacy-intake.mjs" "$container"
  node "$qa/privacy-rights.mjs" "$container"
else
  node "$qa/accounts.mjs" "$container"
  echo "PASS: disposable schema, two account-bound scenes and connections, persistence, and session revocation."
fi
