#!/bin/sh
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres -v app_password="$APP_DB_PASSWORD" -v n8n_password="$N8N_DB_PASSWORD" <<'SQL'
CREATE ROLE app LOGIN PASSWORD :'app_password';
CREATE ROLE n8n LOGIN PASSWORD :'n8n_password';
CREATE DATABASE verse_cards OWNER app;
CREATE DATABASE n8n OWNER n8n;
REVOKE ALL ON DATABASE verse_cards FROM PUBLIC;
REVOKE ALL ON DATABASE n8n FROM PUBLIC;
SQL
