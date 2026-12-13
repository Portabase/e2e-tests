#!/bin/sh
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE portabase_backup WITH LOGIN REPLICATION PASSWORD 'backup';
CREATE TABLE pitr_marker (id serial PRIMARY KEY, label text NOT NULL);
SQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<'SQL'
GRANT EXECUTE ON FUNCTION pg_switch_wal() TO portabase_backup;
SQL

echo "host replication portabase_backup all scram-sha-256" >> "$PGDATA/pg_hba.conf"
