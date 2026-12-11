#!/usr/bin/env bash
# Usage: supabase/tests/run.sh   (needs a local Postgres on PGHOST/PGPORT; see docs/RUNBOOK.md)
set -euo pipefail
cd "$(dirname "$0")/.."
export PGHOST="${PGHOST:-/tmp/pgtest}" PGPORT="${PGPORT:-5544}" PGUSER="${PGUSER:-postgres}"
DB=shuda_test
psql -qd postgres -c "drop database if exists $DB" -c "create database $DB"
P="psql -q -v ON_ERROR_STOP=1 -d $DB"
$P -f tests/00_supabase_stub.sql
for f in migrations/*.sql; do
  echo "== $f"
  sed -e 's/^create extension if not exists pg_cron;//' -e 's/^create extension if not exists pg_net;//' $f | $P -f -
done
for f in tests/[1-9]*.sql; do echo "== TEST $f"; $P -f "$f"; done
echo "ALL OK"
