#!/usr/bin/env bash
set -euo pipefail
if [[ $# -lt 3 ]]; then
 echo 'Usage: backend/scripts/deploy.sh ELASTIC_IP SSH_KEY USER [--local-build | --prebuilt] [--http]'
 exit 1
fi
server_ip=$1; ssh_key=$2; ssh_user=$3; shift 3
[[ "$server_ip" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ && "$ssh_user" =~ ^[a-z_][a-z0-9_-]*$ && -f "$ssh_key" ]] || { echo 'Provide an Elastic IPv4 address, SSH username, and existing private key path.' >&2; exit 1; }
IFS=. read -r -a octets <<< "$server_ip"
for octet in "${octets[@]}"; do
 [[ ${#octet} -eq 1 || ${octet:0:1} != 0 ]] && ((10#$octet <= 255)) || { echo 'Invalid Elastic IPv4 address.' >&2;exit 1; }
done
ssh_key=$(cd "$(dirname "$ssh_key")" && pwd)/$(basename "$ssh_key")
prebuilt=false;local_build=false;http_only=false
while [[ $# -gt 0 ]]; do
 case "$1" in
  --prebuilt) prebuilt=true;shift;;
  --local-build) local_build=true;shift;;
  --http) http_only=true;shift;;
  *) echo "Unknown option: $1" >&2;exit 1;;
 esac
done
[[ "$prebuilt" != true || "$local_build" != true ]] || { echo 'Choose --local-build or --prebuilt.' >&2;exit 1; }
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
image_archive=
trap 'rm -f "$archive"; if [[ -n "$image_archive" ]]; then rm -f "$image_archive"; fi' EXIT
if [[ "$local_build" == true ]]; then
 echo 'Checking local Docker and resolving application image names...'
 docker info --format 'Docker Engine {{.ServerVersion}}'
 # Only image names leave this pipe. Resolved configuration includes secrets.
 image_names=$(docker compose config --format json | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{const p=JSON.parse(s);const names=[p.services.api.image,p.services.proxy.image];if(names.some(n=>typeof n!=="string"||/\s/.test(n)||!n))throw Error();console.log(names.join(" "));}catch{console.error("Could not resolve application image names.");process.exitCode=1;}});')
 read -r api_image web_image <<< "$image_names"
 echo 'Building backend on this computer for linux/amd64...'
 docker buildx build --platform linux/amd64 --progress plain --load --provenance=false --tag "$api_image" backend </dev/null
 echo 'Building frontend on this computer for linux/amd64...'
 docker buildx build --platform linux/amd64 --progress plain --load --provenance=false --tag "$web_image" frontend </dev/null
 image_archive=$(mktemp /tmp/daily-word-images.XXXXXX.tar.gz)
 echo 'Packaging finished application images for upload...'
 docker image save "$api_image" "$web_image" | gzip -1 > "$image_archive"
fi
echo 'Preparing deployment archive...'
key_excludes=()
if [[ "$ssh_key" == "$repo_dir/"* ]]; then key_excludes+=("--exclude=./${ssh_key#"$repo_dir/"}");fi
tar "${key_excludes[@]}" --exclude='./frontend/node_modules' --exclude='./backend/node_modules' --exclude='./frontend/dist' --exclude='./backend/build' --exclude='./.git' --exclude='./.aws' --exclude='./.codex' --exclude='./.agents' --exclude='./.env' --exclude='./.env.*.tmp' --exclude='./backups' --exclude='./test-results' --exclude='./backend/.runtime' -czf "$archive" .
ssh_opts=(-i "$ssh_key" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=3)
destination="$ssh_user@$server_ip"
# Host-key changes fail. A new host's fingerprint is recorded on the first connection.
echo "Uploading project to $destination..."
ssh "${ssh_opts[@]}" "$destination" 'mkdir -p ~/daily-word-upload && chmod 700 ~/daily-word-upload'
scp "${ssh_opts[@]}" "$archive" "$destination:daily-word-upload/source.tar.gz"
scp "${ssh_opts[@]}" .env "$destination:daily-word-upload/environment"
if [[ "$local_build" == true ]]; then
 echo 'Uploading finished images (EC2 will not compile the application)...'
 scp "${ssh_opts[@]}" "$image_archive" "$destination:daily-word-upload/images.tar.gz"
fi
echo 'Starting remote deployment...'
ssh "${ssh_opts[@]}" "$destination" bash -s -- "$prebuilt" "$server_ip" "$http_only" "$local_build" <<'REMOTE'
set -euo pipefail
mode=$1;public_ip=$2;http_only=$3;local_images=${4:-false}
stage='extracting the uploaded source'
trap 'status=$?; printf "Deployment failed while %s (exit %s).\n" "$stage" "$status" >&2; exit "$status"' ERR
echo '[1/5] Extracting uploaded source...'
tar -xzf "$HOME/daily-word-upload/source.tar.gz" -C "$HOME/daily-word-upload"
stage='installing Docker tooling'
echo '[2/5] Preparing Docker tooling...'
if [[ "$mode" == true || "$local_images" == true ]]; then
 bash "$HOME/daily-word-upload/backend/scripts/install-docker.sh" --skip-buildx
else
 bash "$HOME/daily-word-upload/backend/scripts/install-docker.sh"
fi
stage='installing the project files'
echo '[3/5] Installing project in /opt/daily-word...'
sudo -n mkdir -p /opt/daily-word
sudo -n chown "$(id -u):$(id -g)" /opt/daily-word
tar -xzf "$HOME/daily-word-upload/source.tar.gz" -C /opt/daily-word
if [[ -f /opt/daily-word/.env ]]; then
 # Refuse accidental encryption-key replacement during subsequent deployments.
 current_key=$(sed -n 's/^APP_ENCRYPTION_KEY=//p' /opt/daily-word/.env)
 incoming_key=$(sed -n 's/^APP_ENCRYPTION_KEY=//p' "$HOME/daily-word-upload/environment")
 [[ "$current_key" == "$incoming_key" ]] || { echo 'Deployment refused: local and server encryption keys differ. Restore the existing .env before continuing.' >&2; exit 1; }
fi
install -m 600 "$HOME/daily-word-upload/environment" /opt/daily-word/.env
cd /opt/daily-word
# sudo normally strips exported variables, so pass these explicitly.
compose(){ sudo -n env COMPOSE_PARALLEL_LIMIT=1 BUILDKIT_PROGRESS=plain docker compose --progress plain "$@"; }
stage='checking the Docker daemon and server resources'
echo 'Checking Docker daemon, memory, and disk space...'
timeout 20s sudo -n docker info --format 'Docker Engine {{.ServerVersion}}'
free -m
df -h /opt/daily-word
if [[ "$local_images" == true ]]; then
 stage='loading the uploaded application images'
 echo '[4/5] Loading application images built on your computer...'
 timeout --kill-after=30s 20m sudo -n docker image load --input "$HOME/daily-word-upload/images.tar.gz" </dev/null
 stage='pulling PostgreSQL and n8n images'
 compose pull postgres n8n </dev/null
elif [[ "$mode" == true ]]; then
 stage='pulling prebuilt container images'
 echo '[4/5] Pulling prebuilt images...'
 compose pull
else
 stage='checking the default Docker builder'
 echo 'Checking the default Docker builder (45-second limit)...'
 timeout --kill-after=5s 45s sudo -n docker buildx inspect default --bootstrap </dev/null
 stage='building the backend image'
 echo '[4/5] Building backend image (20-minute limit)...'
 timeout --kill-after=30s 20m sudo -n env COMPOSE_PARALLEL_LIMIT=1 BUILDKIT_PROGRESS=plain docker compose --progress plain build --builder default api </dev/null
 stage='building the frontend image'
 echo '[4/5] Building frontend image (20-minute limit)...'
 timeout --kill-after=30s 20m sudo -n env COMPOSE_PARALLEL_LIMIT=1 BUILDKIT_PROGRESS=plain docker compose --progress plain build --builder default proxy </dev/null
fi
stage='starting containers and waiting for health checks'
echo '[5/5] Starting containers and waiting for health checks...'
compose up -d --no-build --wait --wait-timeout 600
compose ps
sudo -n docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}'
scheme=https;port=443;[[ "$http_only" == false ]] || { scheme=http;port=80; }
stage='checking the public application response'
echo "Checking $scheme://$public_ip (certificate issuance may take a few minutes)..."
ready=false
for attempt in {1..30}; do
 # Connect to the local proxy, but validate TLS against the public Elastic IP.
 # This checks IP certificate selection behind EC2/Docker NAT without a DNS name.
 if curl --silent --fail --connect-timeout 5 --max-time 10 --connect-to "$public_ip:$port:127.0.0.1:$port" "$scheme://$public_ip/api/session" -o /dev/null; then ready=true;break;fi
 printf 'Application not ready yet (attempt %s/30); retrying...\n' "$attempt"
 sleep 5
done
if [[ "$ready" != true ]]; then
 echo 'Containers started, but the public application certificate/response is not ready. Check inbound ports 80/443 and sudo docker compose logs proxy.' >&2
 exit 1
fi
rm -rf "$HOME/daily-word-upload"
echo "Application deployed to /opt/daily-word. Open $scheme://$public_ip."
REMOTE
