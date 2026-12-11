// Genera el SQL para cargar UNA VEZ el catálogo institucional en Supabase (editor SQL del proyecto).
// El resultado contiene datos personales: se escribe en private/ (no versionado) y no se publica.
// Uso: node scripts/catalogo-sql.mjs [private/trabajadores.json] > private/catalogo-supabase.sql
import { readFileSync } from 'node:fs';

const src = JSON.parse(readFileSync(process.argv[2] || 'private/trabajadores.json', 'utf8'));
const q = s => `'${String(s).trim().replace(/'/g, "''")}'`;
const rows = src.workers.map(([code, full, name]) => {
  if (!/^\d+(-\d+)?$/.test(code) || !full?.trim() || !name?.trim()) throw Error(`Trabajador incompleto: ${code}`);
  return `  (${q(code)}, '', ${q(full)}, ${q(name)}, true)`;
});
console.log(`-- Catálogo institucional (${src.version}) · ${rows.length} trabajadores. NO PUBLICAR.
-- Ejecutar en Supabase → SQL Editor. Es idempotente: actualiza nombres por código y no borra.
insert into public.trabajadores (codigo, codigo_corto, nombre_completo, nombre_planilla, activo) values
${rows.join(',\n')}
on conflict (codigo) do update
  set nombre_completo = excluded.nombre_completo, nombre_planilla = excluded.nombre_planilla, activo = true;
select count(*) as trabajadores_activos from public.trabajadores where activo;`);
