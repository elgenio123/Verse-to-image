#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
backup_dir=${1:-"backups/$(date -u +%Y%m%dT%H%M%SZ)"}
mkdir -p "$backup_dir"
backup_dir=$(cd "$backup_dir" && pwd)
[[ ! -e "$backup_dir/complete" ]] || { echo 'Choose a new backup directory.' >&2;exit 1; }
docker compose stop api n8n proxy
trap 'docker compose up -d --no-build api n8n proxy >/dev/null' EXIT
docker compose exec -T postgres pg_dump -U postgres -d verse_cards -Fc > "$backup_dir/app.dump"
docker compose exec -T postgres pg_dump -U postgres -d n8n -Fc > "$backup_dir/n8n.dump"
docker compose exec -T postgres pg_dumpall -U postgres --globals-only > "$backup_dir/roles.sql"
docker compose run --rm --no-deps -T --entrypoint tar api -C /images -czf - . > "$backup_dir/images.tar.gz"
docker compose run --rm --no-deps -T --entrypoint tar n8n -C /home/node/.n8n -czf - . > "$backup_dir/n8n-state.tar.gz"
docker compose run --rm --no-deps -T --entrypoint tar proxy -C /data -czf - . > "$backup_dir/tls.tar.gz"
cp .env "$backup_dir/environment"
cp compose.yaml "$backup_dir/compose.yaml"
tar -czf "$backup_dir/workflows.tar.gz" backend/workflows backend/ops
(cd "$backup_dir"; sha256sum app.dump n8n.dump roles.sql images.tar.gz n8n-state.tar.gz tls.tar.gz environment compose.yaml workflows.tar.gz > SHA256SUMS)
touch "$backup_dir/complete"
echo "Backup complete: $backup_dir. It contains encryption keys and passwords. Encrypt it and copy it off this instance."
