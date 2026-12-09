#!/usr/bin/env bash
# Asignaciones simultáneas desde N sesiones: los números deben ser únicos y consecutivos.
# Uso: tests/sql/20_concurrencia.sh [N]  (variables libpq: PGHOST, PGPORT, PGUSER, PGDATABASE)
set -euo pipefail
N=${1:-60}
psql -qAt -v ON_ERROR_STOP=1 -c "update public.remesas set activa = false; insert into public.remesas (id, prefijo, numero_inicial, pagina_inicial, total_paginas, activa) values ('Z500000','Z',500000,1,1000,true);" >/dev/null
for i in $(seq 1 "$N"); do
  psql -qAt -v ON_ERROR_STOP=1 -c "set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d'; select numero from public.asignar_consecutivo(gen_random_uuid(), 'carga-$i');" > /dev/null &
done
wait
read -r total distintos minimo maximo < <(psql -qAt -F ' ' -c "select count(*), count(distinct numero), min(valor), max(valor) from public.consecutivos where prefijo = 'Z'")
echo "asignados=$total distintos=$distintos rango=$minimo..$maximo"
if [ "$total" = "$N" ] && [ "$distintos" = "$N" ] && [ "$minimo" = 500000 ] && [ "$maximo" = $((500000 + N - 1)) ]; then
  echo "PASS  $N asignaciones simultáneas: únicas, consecutivas y sin huecos"
else
  echo "FALLO: numeración concurrente incorrecta"; exit 1
fi
