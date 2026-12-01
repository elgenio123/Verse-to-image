#!/usr/bin/env bash
set -euo pipefail
skip_buildx=false
if [[ ${1:-} == --skip-buildx && $# -eq 1 ]]; then skip_buildx=true;
elif [[ $# -ne 0 ]]; then echo 'Usage: install-docker.sh [--skip-buildx]' >&2;exit 1;fi
work=
trap 'if [[ -n "$work" ]]; then rm -rf -- "$work"; fi' EXIT
download(){
 local label=$1 url=$2 target=$3
 printf '[Docker] Downloading %s...\n' "$label"
 if ! curl --fail --location --show-error --progress-bar --connect-timeout 15 --max-time 180 --retry 1 --retry-delay 2 --retry-max-time 180 --speed-limit 1024 --speed-time 30 "$url" -o "$target"; then
  printf '[Docker] %s download failed or timed out. Check outbound HTTPS access to GitHub release assets, then rerun deployment.\n' "$label" >&2
  return 1
 fi
}
prepare_download(){ if [[ -z "$work" ]]; then work=$(mktemp -d);fi; }
[[ $(uname -m) == x86_64 ]] || { echo 'This release targets x86_64 EC2 instances. Choose an x86_64 AMI.' >&2;exit 1; }
echo '[Docker] Checking Docker Engine...'
if ! command -v docker >/dev/null; then
 if command -v apt-get >/dev/null; then
  sudo -n apt-get update
  sudo -n apt-get install -y docker.io curl ca-certificates
 elif command -v dnf >/dev/null; then
  sudo -n dnf install -y docker
 elif command -v yum >/dev/null; then
  if command -v amazon-linux-extras >/dev/null; then sudo -n amazon-linux-extras install -y docker;else sudo -n yum install -y docker;fi
 else
  echo 'Supported EC2 images: Amazon Linux (dnf/yum) or Ubuntu. Install Docker Compose v2 manually on other systems.' >&2
  exit 1
 fi
fi
# Amazon Linux 2023 includes curl-minimal: use it instead of installing the
# conflicting full curl package. curl-minimal supports the HTTPS requests here.
if ! command -v curl >/dev/null; then
 if command -v dnf >/dev/null; then sudo -n dnf install -y curl-minimal ca-certificates;
 elif command -v yum >/dev/null; then sudo -n yum install -y curl ca-certificates;
 else sudo -n apt-get install -y curl ca-certificates;fi
fi
echo '[Docker] Starting Docker Engine...'
timeout 60s sudo -n systemctl enable --now docker
echo '[Docker] Checking Docker Compose...'
if ! timeout 20s sudo -n docker compose version >/dev/null 2>&1; then
 machine=$(uname -m)
 case "$machine" in x86_64|aarch64) ;; *) echo 'Unsupported architecture' >&2;exit 1;; esac
 compose_version=v2.39.4
 prepare_download
 download "Docker Compose $compose_version" "https://github.com/docker/compose/releases/download/$compose_version/docker-compose-linux-$machine" "$work/docker-compose-linux-$machine"
 download 'Docker Compose checksums' "https://github.com/docker/compose/releases/download/$compose_version/checksums.txt" "$work/checksums.txt"
 (cd "$work"; grep "docker-compose-linux-$machine$" checksums.txt | sha256sum -c -)
 sudo -n install -D -m 0755 "$work/docker-compose-linux-$machine" /usr/local/lib/docker/cli-plugins/docker-compose
fi
timeout 20s sudo -n docker compose version
if [[ "$skip_buildx" == true ]]; then
 echo '[Docker] Prebuilt mode: skipping Buildx installation.'
 exit 0
fi
echo '[Docker] Checking Docker Buildx (needed to build application images)...'
buildx_version=$(timeout 20s sudo -n docker buildx version 2>/dev/null || true)
buildx_supported=false
# Merely finding a plugin also accepts Amazon Linux's old 0.12.x builds.
# Keep a newer installation, but install our pinned version when it is older.
if [[ "$buildx_version" =~ (^|[[:space:]])v?([0-9]+)\.([0-9]+)\.([0-9]+) ]]; then
 major=${BASH_REMATCH[2]};minor=${BASH_REMATCH[3]};patch=${BASH_REMATCH[4]}
 if ((major>0 || minor>26 || (minor==26 && patch>=1))); then buildx_supported=true;fi
fi
if [[ "$buildx_supported" != true ]]; then
 printf '[Docker] Buildx %s; installing pinned v0.26.1.\n' "${buildx_version:-is missing or unresponsive}"
 prepare_download
 buildx_file="$work/docker-buildx"
 download 'Docker Buildx v0.26.1' 'https://github.com/docker/buildx/releases/download/v0.26.1/buildx-v0.26.1.linux-amd64' "$buildx_file"
 printf '9451034b6ca5354e8bf88a2002a413aedabf110fd0f12ebb0b2f2cc241be8e41  %s\n' "$buildx_file" | sha256sum -c -
 sudo -n install -D -m 0755 "$buildx_file" /usr/local/lib/docker/cli-plugins/docker-buildx
fi
buildx_version=$(timeout 20s sudo -n docker buildx version)
printf '%s\n' "$buildx_version"
if [[ ! "$buildx_version" =~ (^|[[:space:]])v?([0-9]+)\.([0-9]+)\.([0-9]+) ]] || ! ((BASH_REMATCH[2]>0 || BASH_REMATCH[3]>26 || (BASH_REMATCH[3]==26 && BASH_REMATCH[4]>=1))); then
 echo '[Docker] The selected Buildx is still too old. Check for an older plugin in the administrator Docker CLI plugin directory.' >&2
 exit 1
fi
echo '[Docker] Docker tooling is ready.'
