#!/usr/bin/env bash
# Crea una base vacía, aplica el entorno mínimo de Supabase, la migración y las pruebas.
# Usa las variables estándar de libpq: PGHOST, PGPORT, PGUSER (y PGPASSWORD si aplica).
set -euo pipefail
cd "$(dirname "$0")/../.."
export PGDATABASE=planillas_prueba
psql -d postgres -qAt -v ON_ERROR_STOP=1 -c "drop database if exists $PGDATABASE" -c "create database $PGDATABASE" 2>/dev/null >/dev/null
psql -q -v ON_ERROR_STOP=1 -f tests/sql/00_supabase_shim.sql
psql -q -v ON_ERROR_STOP=1 -f supabase/migrations/20261209000000_planillas_v030.sql
echo "PASS  Migración aplicada sobre base vacía"
psql -q -v ON_ERROR_STOP=1 -f tests/sql/10_seguridad.sql 2>&1 | sed -n 's/.*NOTICE:  //p; /ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
tests/sql/20_concurrencia.sh 80
