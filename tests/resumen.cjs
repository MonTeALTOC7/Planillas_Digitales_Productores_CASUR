/* Resumen de CI: distingue suites APROBADAS, FALLIDAS y NO EJECUTADAS.
 *
 * Uso (en GitHub Actions): STEPS='${{ toJSON(steps) }}' node tests/resumen.cjs resultados/logs
 * Lee el resultado («outcome») de cada paso por su id y cuenta las líneas PASS/FAIL de su registro.
 * Una suite que no se ejecutó (paso omitido o inexistente) se informa como «No ejecutada», nunca como aprobada.
 * Escribe la tabla en $GITHUB_STEP_SUMMARY (si existe) y en la salida estándar; termina con error si alguna suite falló.
 */
const fs = require('fs');
const path = require('path');

const SUITES = [
  ['privacidad', 'Privacidad: sin datos personales ni secretos en la compilación'],
  ['sql', 'Base de datos: migración, RLS y concurrencia (PostgreSQL local)'],
  ['e2e', 'Regresión funcional (e2e)'],
  ['v030', 'V0.3.0: remesa, arrastre, cantidades, panel, PNG'],
  ['codificacion', 'V0.3.1: codificación Labor + SAP + UM (captura y editor)'],
  ['integridad', 'Integridad: respaldo, restauración, restablecer, concurrencia, modo de numeración'],
  ['central', 'Numeración central (código desactivado en producción; Supabase simulado)'],
  ['mig010', 'Migración 0.1.0 → actual'],
  ['mig020', 'Migración 0.2.0 → 0.3.0, respaldo y restauración'],
  ['capturas', 'Capturas de control visual (sintéticas)'],
];
const LOGS = process.argv[2] || 'resultados/logs';
let steps = {};
try {
  steps = JSON.parse(process.env.STEPS || '{}');
} catch {
  /* sin información de pasos: todo queda «No ejecutada» */
}
const ESTADO = { success: '✅ Aprobada', failure: '❌ Fallida', cancelled: '⚪ No ejecutada (cancelada)', skipped: '⚪ No ejecutada' };
const rows = SUITES.map(([id, label]) => {
  const outcome = steps[id]?.outcome || 'skipped';
  let pass = 0;
  let fail = 0;
  const log = path.join(LOGS, `${id}.log`);
  if (fs.existsSync(log)) {
    for (const line of fs.readFileSync(log, 'utf8').split('\n')) {
      if (/^\s*PASS\b/.test(line)) pass++;
      else if (/^\s*FAIL\b/.test(line)) fail++;
    }
  }
  // Un paso «exitoso» con verificaciones fallidas se informa como fallido (nunca se maquilla).
  const estado = outcome === 'success' && fail > 0 ? ESTADO.failure : ESTADO[outcome] || `⚪ ${outcome}`;
  const detalle = outcome === 'skipped' || outcome === 'cancelled' ? '—' : pass + fail ? `${pass} aprobadas · ${fail} fallidas` : 'sin conteo';
  return { label, estado, detalle };
});
const n = s => rows.filter(r => r.estado.startsWith(s)).length;
const md = [
  '## Resultado de las pruebas',
  '',
  `**${n('✅')} aprobadas · ${n('❌')} fallidas · ${n('⚪')} no ejecutadas** (de ${rows.length} suites)`,
  '',
  '| Suite | Estado | Verificaciones |',
  '|---|---|---|',
  ...rows.map(r => `| ${r.label} | ${r.estado} | ${r.detalle} |`),
  '',
].join('\n');
console.log(md);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
// Segunda barrera: si alguna suite falló (aunque su paso se haya reportado como exitoso), el trabajo falla.
process.exit(n('❌') ? 1 : 0);
