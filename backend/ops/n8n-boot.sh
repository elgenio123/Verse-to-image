#!/bin/sh
set -eu
# Import each file once per content hash. Do not overwrite administrator edits on restart.
for file in /opt/workflows/*.json; do
 hash=$(sha256sum "$file" | cut -d ' ' -f1)
 marker="/home/node/.n8n/imported-$hash"
 if [ ! -f "$marker" ]; then
  n8n import:workflow --input="$file"
  id=$(node -e 'process.stdout.write(require(process.argv[1]).id)' "$file")
  n8n publish:workflow --id="$id"
  touch "$marker"
 fi
done
exec n8n start
