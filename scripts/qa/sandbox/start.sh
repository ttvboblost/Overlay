#!/usr/bin/env bash
set -euo pipefail
# Never run against a linked project or reuse a database directory.
root="$PWD"
qa="$root/scripts/qa/sandbox"
work=$(mktemp -d)
cd "$work"
unset SUPABASE_ACCESS_TOKEN SUPABASE_DB_PASSWORD SUPABASE_PROJECT_ID SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY
supabase init
if [ ! -f supabase/config.toml ]; then supabase config convert --to toml >/dev/null; fi
sed -i 's/^project_id = .*/project_id = "studio-sandbox"/' supabase/config.toml
mkdir -p supabase/migrations supabase/functions
cp "$qa/bootstrap.sql" supabase/migrations/20261204033200_empty_rooms.sql
for prefix in 20261204033300 20261204033400 20261204033500 20261204033600 20261204033700 20261217141500; do
 cp "$root/supabase/migrations/${prefix}_"*.sql supabase/migrations/
done
for fn in studio-sync-staging studio-native-handoff; do
 cp -r "$root/supabase/functions/$fn" supabase/functions/
 printf '\n[functions.%s]\nverify_jwt = false\n' "$fn" >>supabase/config.toml
done
trap 'rm -f temp-key.der; supabase stop --no-backup >/dev/null 2>&1 || true' EXIT
node "$qa/keys.mjs"
supabase start >/dev/null
docker ps --format "{{.Names}}" | grep "^supabase_"
docker exec -i supabase_db_studio-sandbox psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$qa/check.sql"
echo 'Empty isolated database, schema, access grants, buckets and RLS checked'
node "$qa/edge.mjs"
