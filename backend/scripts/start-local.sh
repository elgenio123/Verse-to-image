#!/usr/bin/env bash
set -euo pipefail
local_port=${LOCAL_HTTP_PORT:-8080}
build_option=--build
while [[ $# -gt 0 ]]; do
 case "$1" in
  --port) local_port=${2:?Missing port};shift 2;;
  --no-build) build_option=--no-build;shift;;
  *) echo 'Usage: bash backend/scripts/start-local.sh [--port 8080] [--no-build]' >&2;exit 1;;
 esac
done
[[ "$local_port" =~ ^[1-9][0-9]{0,4}$ ]] && ((local_port<=65535)) || { echo 'Choose a port from 1 to 65535.' >&2;exit 1; }
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
export LOCAL_HTTP_PORT="$local_port"
node backend/scripts/configure.mjs --local --port "$local_port"
# The file selection and local port are saved for subsequent Compose commands.
# EC2 addresses, encryption keys, password hashes and volumes are preserved.
docker compose -f compose.yaml -f compose.local.yaml up -d "$build_option" --wait --wait-timeout 240
printf '\nApplication: http://localhost:%s\nn8n editor: http://localhost:5678\n' "$local_port"
