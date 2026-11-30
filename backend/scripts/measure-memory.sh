#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
samples=${1:-60}
[[ "$samples" =~ ^[0-9]+$ ]] || exit 1
echo 'UTC,container,memory,percent'
for ((i=0;i<samples;i++)); do
 timestamp=$(date -u +%FT%TZ)
 docker stats --no-stream --format "$timestamp,{{.Name}},{{.MemUsage}},{{.MemPerc}}" $(docker compose ps -q)
 sleep 2
done
