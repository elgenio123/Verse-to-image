#!/usr/bin/env bash
set -euo pipefail
if [[ $# -lt 3 ]]; then
 echo 'Usage: backend/scripts/deploy.sh ELASTIC_IP SSH_KEY USER [--prebuilt] [--http]'
 exit 1
fi
server_ip=$1; ssh_key=$2; ssh_user=$3; shift 3
[[ "$server_ip" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ && "$ssh_user" =~ ^[a-z_][a-z0-9_-]*$ && -f "$ssh_key" ]] || { echo 'Provide an Elastic IPv4 address, SSH username, and existing private key path.' >&2; exit 1; }
IFS=. read -r -a octets <<< "$server_ip"
for octet in "${octets[@]}"; do
 [[ ${#octet} -eq 1 || ${octet:0:1} != 0 ]] && ((10#$octet <= 255)) || { echo 'Invalid Elastic IPv4 address.' >&2;exit 1; }
done
ssh_key=$(cd "$(dirname "$ssh_key")" && pwd)/$(basename "$ssh_key")
prebuilt=false;http_only=false
while [[ $# -gt 0 ]]; do
 case "$1" in
  --prebuilt) prebuilt=true;shift;;
  --http) http_only=true;shift;;
  *) echo "Unknown option: $1" >&2;exit 1;;
 esac
done
repo_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$repo_dir"
app_origin="https://$server_ip";[[ "$http_only" == false ]] || app_origin="http://$server_ip"
# Updating the Elastic IP or protocol must never replace deployment secrets.
node backend/scripts/configure.mjs --origin "$app_origin" --update-origin
if [[ "$prebuilt" == true ]]; then
 for setting in API_IMAGE WEB_IMAGE; do
  rg_pattern="^${setting}="
  grep -q "$rg_pattern" .env || { echo "Set $setting in .env to your published image before --prebuilt deployment." >&2;exit 1; }
 done
fi
archive=$(mktemp /tmp/daily-word-source.XXXXXX.tar.gz)
trap 'rm -f "$archive"' EXIT
key_excludes=()
if [[ "$ssh_key" == "$repo_dir/"* ]]; then key_excludes+=("--exclude=./${ssh_key#"$repo_dir/"}");fi
tar "${key_excludes[@]}" --exclude='./frontend/node_modules' --exclude='./backend/node_modules' --exclude='./frontend/dist' --exclude='./backend/build' --exclude='./.git' --exclude='./.aws' --exclude='./.codex' --exclude='./.agents' --exclude='./.env' --exclude='./.env.*.tmp' --exclude='./backups' --exclude='./test-results' --exclude='./backend/.runtime' -czf "$archive" .
ssh_opts=(-i "$ssh_key" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new)
destination="$ssh_user@$server_ip"
# Host-key changes fail. A new host's fingerprint is recorded on the first connection.
ssh "${ssh_opts[@]}" "$destination" 'mkdir -p ~/daily-word-upload && chmod 700 ~/daily-word-upload'
scp "${ssh_opts[@]}" "$archive" "$destination:daily-word-upload/source.tar.gz"
scp "${ssh_opts[@]}" .env "$destination:daily-word-upload/environment"
ssh "${ssh_opts[@]}" "$destination" bash -s -- "$prebuilt" "$server_ip" "$http_only" <<'REMOTE'
set -euo pipefail
mode=$1;public_ip=$2;http_only=$3
tar -xzf "$HOME/daily-word-upload/source.tar.gz" -C "$HOME/daily-word-upload"
bash "$HOME/daily-word-upload/backend/scripts/install-docker.sh"
sudo mkdir -p /opt/daily-word
sudo chown "$(id -u):$(id -g)" /opt/daily-word
tar -xzf "$HOME/daily-word-upload/source.tar.gz" -C /opt/daily-word
if [[ -f /opt/daily-word/.env ]]; then
 # Refuse accidental encryption-key replacement during subsequent deployments.
 current_key=$(sed -n 's/^APP_ENCRYPTION_KEY=//p' /opt/daily-word/.env)
 incoming_key=$(sed -n 's/^APP_ENCRYPTION_KEY=//p' "$HOME/daily-word-upload/environment")
 [[ "$current_key" == "$incoming_key" ]] || { echo 'Deployment refused: local and server encryption keys differ. Restore the existing .env before continuing.' >&2; exit 1; }
fi
install -m 600 "$HOME/daily-word-upload/environment" /opt/daily-word/.env
cd /opt/daily-word
if [[ "$mode" == true ]]; then
 sudo docker compose pull
 sudo docker compose up -d --no-build --wait --wait-timeout 300
else
 sudo docker compose up -d --build --wait --wait-timeout 600
fi
sudo docker compose ps
sudo docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}'
scheme=https;port=443;[[ "$http_only" == false ]] || { scheme=http;port=80; }
echo "Checking $scheme://$public_ip (certificate issuance may take a few minutes)..."
ready=false
for attempt in {1..30}; do
 # Connect to the local proxy, but validate TLS against the public Elastic IP.
 # This checks IP certificate selection behind EC2/Docker NAT without a DNS name.
 if curl --silent --fail --connect-timeout 5 --max-time 10 --connect-to "$public_ip:$port:127.0.0.1:$port" "$scheme://$public_ip/api/session" -o /dev/null; then ready=true;break;fi
 sleep 5
done
if [[ "$ready" != true ]]; then
 echo 'Containers started, but the public application certificate/response is not ready. Check inbound ports 80/443 and sudo docker compose logs proxy.' >&2
 exit 1
fi
rm -rf "$HOME/daily-word-upload"
echo "Application deployed to /opt/daily-word. Open $scheme://$public_ip."
REMOTE
