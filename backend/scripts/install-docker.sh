#!/usr/bin/env bash
set -euo pipefail
[[ $(uname -m) == x86_64 ]] || { echo 'This release targets x86_64 EC2 instances. Choose an x86_64 AMI.' >&2;exit 1; }
if ! command -v docker >/dev/null; then
 if command -v apt-get >/dev/null; then
  sudo apt-get update
  sudo apt-get install -y docker.io curl ca-certificates
 elif command -v dnf >/dev/null; then
  sudo dnf install -y docker
 elif command -v yum >/dev/null; then
  if command -v amazon-linux-extras >/dev/null; then sudo amazon-linux-extras install -y docker;else sudo yum install -y docker;fi
 else
  echo 'Supported EC2 images: Amazon Linux (dnf/yum) or Ubuntu. Install Docker Compose v2 manually on other systems.' >&2
  exit 1
 fi
fi
# Amazon Linux 2023 includes curl-minimal: use it instead of installing the
# conflicting full curl package. curl-minimal supports the HTTPS requests here.
if ! command -v curl >/dev/null; then
 if command -v dnf >/dev/null; then sudo dnf install -y curl-minimal ca-certificates;
 elif command -v yum >/dev/null; then sudo yum install -y curl ca-certificates;
 else sudo apt-get install -y curl ca-certificates;fi
fi
sudo systemctl enable --now docker
if ! sudo docker compose version >/dev/null 2>&1; then
 machine=$(uname -m)
 case "$machine" in x86_64|aarch64) ;; *) echo 'Unsupported architecture' >&2;exit 1;; esac
 compose_version=v2.39.4
 work=$(mktemp -d)
 trap 'rm -rf "$work"' EXIT
 curl -fsSL "https://github.com/docker/compose/releases/download/$compose_version/docker-compose-linux-$machine" -o "$work/docker-compose-linux-$machine"
 curl -fsSL "https://github.com/docker/compose/releases/download/$compose_version/checksums.txt" -o "$work/checksums.txt"
 (cd "$work"; grep "docker-compose-linux-$machine$" checksums.txt | sha256sum -c -)
 sudo install -D -m 0755 "$work/docker-compose-linux-$machine" /usr/local/lib/docker/cli-plugins/docker-compose
fi
sudo docker compose version
if ! sudo docker buildx version >/dev/null 2>&1; then
 buildx_file=$(mktemp)
 trap 'rm -f "$buildx_file"; if [[ -n "${work:-}" ]]; then rm -rf "$work"; fi' EXIT
 curl -fsSL 'https://github.com/docker/buildx/releases/download/v0.26.1/buildx-v0.26.1.linux-amd64' -o "$buildx_file"
 printf '9451034b6ca5354e8bf88a2002a413aedabf110fd0f12ebb0b2f2cc241be8e41  %s\n' "$buildx_file" | sha256sum -c -
 sudo install -D -m 0755 "$buildx_file" /usr/local/lib/docker/cli-plugins/docker-buildx
fi
sudo docker buildx version
