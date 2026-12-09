/* Prueba de migración desde la versión 0.1.0 a la versión actual (mismo origen).
 * Uso: node tests/migracion.cjs <dist-v0.1.0> <dist-actual> <archivo-enlace>
 * Levanta cada compilación en el mismo puerto (mismo origen, misma IndexedDB),
 * crea datos con la versión anterior y comprueba la actualización. */
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const [OLD, NEW, LINKFILE] = process.argv.slice(2);
const PORT = 4199, BASEP = '/Planillas_Digitales_Productores_CASUR/';
const URL0 = `http://localhost:${PORT}${BASEP}`;
const link = fs.readFileSync(LINKFILE, 'utf8').trim();
const HASH = link.slice(link.indexOf('#'));
const W = require('./catalogo.cjs')(LINKFILE).workers;
const A = W[5], B = W[0];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
function serve(dir) {
  return new Promise(r => {
    const s = http.createServer((q, res) => {
      res.setHeader('connection', 'close');
      res.setHeader('cache-control', 'no-store');
      let u = decodeURIComponent(q.url.split('?')[0]);
      if (!u.startsWith(BASEP)) { res.writeHead(404); return res.end(); }
      let f = path.join(dir, u.slice(BASEP.length));
      if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dir, 'index.html');
      res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    });
    s.listen(PORT, () => r(s));
  });
}
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); };
const dump = p => p.evaluate(() => new Promise((res, rej) => {
  const rq = indexedDB.open('casur-planillas-v1');
  rq.onerror = () => rej(rq.error);
  rq.onsuccess = () => {
    const d = rq.result, out = { version: d.version }, names = [...d.objectStoreNames];
    const t = d.transaction(names, 'readonly');
    let n = names.length;
    for (const s of names) { const g = t.objectStore(s).getAll(); g.onsuccess = () => { out[s] = g.result; if (!--n) { d.close(); res(out); } }; }
  };
}));

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ serviceWorkers: 'block', locale: 'es-NI', timezoneId: 'America/Managua', viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));

  // ---------- Versión 0.1.0 ----------
  let s = await serve(OLD);
  await p.goto(URL0);
  await p.waitForTimeout(3500);
  // Datos de trabajo creados con la versión anterior (escritura directa con su esquema).
  await p.evaluate(([A, B]) => new Promise((res, rej) => {
    const rq = indexedDB.open('casur-planillas-v1');
    rq.onsuccess = () => {
      const d = rq.result;
      const t = d.transaction(['workers', 'reports', 'settings', 'responsibles'], 'readwrite');
      const W = t.objectStore('workers');
      W.put({ code: A.short, name: A.name, active: true });          // duplicado por código corto
      W.put({ code: B.code, name: B.name + 'Z', active: true });     // nombre con error
      W.put({ code: '7777', name: 'TRABAJADOR AGREGADO POR USUARIO', active: true });
      const line = (code, name, q) => ({ worker: { code, name, active: true }, farm: '993', lot: '39', labor: 'ZGC', sap: '21018', activity: 'Limpieza conductores', unit: 'D-H', quantity: q });
      const R = t.objectStore('reports');
      R.add({ number: 'A179940', date: '2026-11-30', author: 'Carlos Tijerino', authorCode: '6737', lines: [line(A.short, A.name, '1.20'), line(B.code, B.name + 'Z', '1.00')] });
      R.add({ number: 'A179941', date: '2026-12-01', author: 'Carlos Tijerino', authorCode: '6737', lines: [line('7777', 'TRABAJADOR AGREGADO POR USUARIO', '2.50')] });
      t.objectStore('settings').put({ key: 'last', value: 179941 });
      t.objectStore('settings').put({ key: 'authorCode', value: '6737' });
      t.objectStore('responsibles').put({ code: '6737', name: 'Carlos Tijerino', active: true });
      t.oncomplete = () => { d.close(); res(); };
      t.onerror = () => rej(t.error);
    };
  }), [A, B]);
  const before = await dump(p);
  ok('Datos v0.1.0 creados (versión de esquema ' + before.version / 10 + ')', before.reports.length >= 2, `${before.reports.length} planillas, ${before.workers.length} trabajadores`);
  const demoBefore = before.workers.filter(w => w.code.startsWith('DEMO')).length;
  await p.goto('about:blank');
  await new Promise(r => { s.close(r); s.closeAllConnections(); });

  // ---------- Versión actual ----------
  s = await serve(NEW);
  await p.goto(URL0 + HASH);
  await p.waitForSelector('.worker');
  await p.waitForTimeout(1500);
  const after = await dump(p);
  const byNum = n => after.reports.find(r => r.number === n);
  ok('Esquema actualizado sin borrar la base', after.version > before.version, `v${before.version / 10} → v${after.version / 10}`);
  ok('Se conservan todas las planillas', before.reports.every(r => byNum(r.number)), `${after.reports.length}/${before.reports.length}`);
  ok('Planillas históricas sin cambios en renglones, fecha ni responsable', before.reports.every(r => {
    const a = byNum(r.number);
    return a && a.date === r.date && a.authorCode === r.authorCode && JSON.stringify(a.lines.map(l => [l.worker.code, l.worker.name, l.quantity, l.activity])) === JSON.stringify(r.lines.map(l => [l.worker.code, l.worker.name, l.quantity, l.activity]));
  }));
  const active = after.workers.filter(w => w.active);
  ok('13 trabajadores institucionales activos', after.workers.filter(w => w.source === 'institutional' && w.active).length === 13);
  ok('Trabajadores ficticios desactivados', after.workers.filter(w => w.code.startsWith('DEMO')).every(w => !w.active), `${demoBefore} ficticios`);
  ok('Sin duplicado código completo/corto', after.workers.filter(w => (w.shortCode || w.code) === A.short && w.active).length === 1);
  ok('Nombre corregido por código completo', after.workers.find(w => w.code === B.code)?.name === B.name);
  ok('Se conserva el trabajador agregado por el usuario', !!after.workers.find(w => w.code === '7777' && w.active));
  ok('Responsable 6737 eliminado', !after.responsibles.find(r => r.code === '6737'));
  ok('Responsable Carlos Tijerino 6137 presente', !!after.responsibles.find(r => r.code === '6137'));
  const resp = await p.locator('.hdr-resp input').inputValue();
  ok('Responsable seleccionado 6137', resp === 'Carlos Tijerino — 6137', resp);
  const nxt = await p.locator('.doc-number').first().innerText();
  ok('Siguiente consecutivo: A180112 (máximo usado A179941 < inicio de remesa)', nxt === 'A180112', nxt);
  ok('Próxima página 200 de 500', /Página 200 de 500/.test(await p.locator('.hdr-page').first().innerText()));
  ok('No se asignan páginas a planillas históricas fuera de la remesa', after.reports.every(r => r.page === undefined && r.remesaId === undefined));
  ok('Remesa inicial A180112 registrada', (after.settings.find(x => x.key === 'remesas')?.value || []).some(r => r.id === 'A180112' && r.startPage === 200 && r.totalPages === 500));
  ok('Catálogo: 51 haciendas', after.farms.length === 51, String(after.farms.length));
  ok('Catálogo: 29 servicios', after.services.length === 29, String(after.services.length));
  // Repetir la carga no debe duplicar nada (idempotencia)
  await p.goto(URL0 + HASH);
  await p.waitForSelector('.worker');
  await p.waitForTimeout(1200);
  const again = await dump(p);
  ok('Inicialización idempotente', again.workers.length === after.workers.length && again.reports.length === after.reports.length && again.responsibles.length === after.responsibles.length);
  await p.getByRole('button', { name: /Planillas guardadas/ }).click();
  await p.waitForTimeout(500);
  ok('Historial muestra planillas anteriores', (await p.locator('text=A179940').count()) > 0 && (await p.locator('text=A179941').count()) > 0);
  ok('Sin errores de página', errors.length === 0, errors.join(' | '));
  await b.close();
  await new Promise(r => { s.close(r); s.closeAllConnections(); });
  console.log(`\n${pass}/${pass + fail} pruebas de migración superadas`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
