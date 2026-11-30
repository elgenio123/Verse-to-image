#!/usr/bin/env bash
set -euo pipefail
if [[ $# -ne 2 || $2 != --replace-data ]]; then echo 'Usage: backend/scripts/restore.sh BACKUP_DIRECTORY --replace-data';exit 1;fi
backup_dir=$(cd "$1" && pwd)
cd "$(dirname "$0")/../.."
[[ -f "$backup_dir/complete" ]] || { echo 'Backup is incomplete.' >&2;exit 1; }
(cd "$backup_dir"; sha256sum -c SHA256SUMS)
# This command deliberately replaces app/n8n databases and image/state files.
docker compose stop api n8n proxy
install -m 600 "$backup_dir/environment" .env
cp "$backup_dir/compose.yaml" compose.yaml
tar -xzf "$backup_dir/workflows.tar.gz"
docker compose up -d postgres --wait
docker compose exec -T postgres psql -U postgres -d postgres -v ON_ERROR_STOP=1 <<'SQL'
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('verse_cards','n8n') AND pid<>pg_backend_pid();
DROP DATABASE IF EXISTS verse_cards;
DROP DATABASE IF EXISTS n8n;
CREATE DATABASE verse_cards OWNER app;
CREATE DATABASE n8n OWNER n8n;
SQL
# Restore role passwords from the backed-up .env, never echo them or pass in argv.
docker compose exec -T postgres sh -c 'psql -U postgres -d postgres -v ON_ERROR_STOP=1 -v app_password="$APP_DB_PASSWORD" -v n8n_password="$N8N_DB_PASSWORD" -v admin_password="$POSTGRES_PASSWORD"' <<'SQL'
ALTER ROLE app PASSWORD :'app_password';
ALTER ROLE n8n PASSWORD :'n8n_password';
ALTER ROLE postgres PASSWORD :'admin_password';
SQL
docker compose exec -T postgres pg_restore -U postgres -d verse_cards --exit-on-error < "$backup_dir/app.dump"
docker compose exec -T postgres pg_restore -U postgres -d n8n --exit-on-error < "$backup_dir/n8n.dump"
docker compose run --rm --no-deps -T --entrypoint sh api -c 'find /images -mindepth 1 -maxdepth 1 -exec rm -rf {} +; tar -xzf - -C /images' < "$backup_dir/images.tar.gz"
docker compose run --rm --no-deps -T --entrypoint sh n8n -c 'find /home/node/.n8n -mindepth 1 -maxdepth 1 -exec rm -rf {} +; tar -xzf - -C /home/node/.n8n' < "$backup_dir/n8n-state.tar.gz"
docker compose run --rm --no-deps -T --entrypoint sh proxy -c 'find /data -mindepth 1 -maxdepth 1 -exec rm -rf {} +; tar -xzf - -C /data' < "$backup_dir/tls.tar.gz"
docker compose up -d --no-build --wait --wait-timeout 300
echo 'Restore complete. Verify sign-in, a private image, schedule, and Telegram delivery before reopening access.'
