#!/usr/bin/env bash
set -euo pipefail
if [[ $# -ne 2 ]]; then echo 'Usage: backend/scripts/build-images.sh REGISTRY_NAMESPACE VERSION';exit 1;fi
namespace=$1;version=$2
[[ "$namespace" =~ ^[a-zA-Z0-9./:_-]+$ && "$version" =~ ^[a-zA-Z0-9._-]+$ ]] || exit 1
cd "$(dirname "$0")/../.."
# Run on your workstation/CI. Docker registry login must already be configured.
docker buildx build --platform linux/amd64 --push -t "$namespace/daily-word-api:$version" backend
docker buildx build --platform linux/amd64 --push -t "$namespace/daily-word-web:$version" frontend
printf 'Add to .env:\nAPI_IMAGE=%s/daily-word-api:%s\nWEB_IMAGE=%s/daily-word-web:%s\n' "$namespace" "$version" "$namespace" "$version"
