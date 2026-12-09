/* Migración 0.2.0 → 0.3.0 en el mismo origen (misma IndexedDB), respaldo y restauración.
 * Uso: node tests/migracion-v030.cjs <dist-v0.2.0> <dist-actual> <archivo-enlace> [carpeta-salida]
 * Solo datos sintéticos. */
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const [OLD, NEW, LINKFILE, OUT = 'test-results'] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
const PORT = 4198, BASEP = '/Planillas_Digitales_Productores_CASUR/';
const URL0 = `http://localhost:${PORT}${BASEP}`;
const link = fs.readFileSync(LINKFILE, 'utf8').trim();
const HASH = link.slice(link.indexOf('#'));
const W = require('./catalogo.cjs')(LINKFILE).workers;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
function serve(dir) {
  return new Promise(r => {
    const s = http.createServer((q, res) => {
      res.setHeader('connection', 'close');
      res.setHeader('cache-control', 'no-store');
      const u = decodeURIComponent(q.url.split('?')[0]);
      if (!u.startsWith(BASEP)) return res.writeHead(404), res.end();
      let f = path.join(dir, u.slice(BASEP.length));
      if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dir, 'index.html');
      res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    });
    s.listen(PORT, () => r(s));
  });
}
const stop = s => new Promise(r => (s.close(r), s.closeAllConnections()));
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => (cond ? pass++ : fail++, console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`));
const dump = p =>
  p.evaluate(
    () =>
      new Promise((res, rej) => {
        const rq = indexedDB.open('casur-planillas-v1');
        rq.onerror = () => rej(rq.error);
        rq.onsuccess = () => {
          const d = rq.result, out = { version: d.version, stores: [...d.objectStoreNames] };
          const t = d.transaction(out.stores, 'readonly');
          let n = out.stores.length;
          for (const s of out.stores) {
            const g = t.objectStore(s).getAll();
            g.onsuccess = () => {
              out[s] = g.result;
              if (!--n) d.close(), res(out);
            };
          }
        };
      }),
  );
const setting = (d, k) => d.settings.find(x => x.key === k)?.value;
const line = (w, q) => ({ uid: Math.random().toString(36).slice(2), worker: { code: w.code, shortCode: w.short, name: w.name, fullName: w.full }, farm: '993', lot: '39', labor: 'ZGC', sap: '21018', activity: 'Limpieza conductores', unit: 'D-H', quantity: q });

/** Crea datos con la versión 0.2.0: catálogo por enlace, planillas vigente/anulada, eliminada y borrador. */
async function seedV020(p, numbers, last) {
  await p.goto(URL0 + HASH);
  await p.waitForSelector('.worker');
  await p.waitForTimeout(800);
  await p.evaluate(
    ([nums, last, lines]) =>
      new Promise((res, rej) => {
        const rq = indexedDB.open('casur-planillas-v1');
        rq.onsuccess = () => {
          const d = rq.result;
          const t = d.transaction(['reports', 'settings', 'deleted'], 'readwrite');
          const R = t.objectStore('reports');
          R.add({ number: nums[0], date: '2026-12-01', author: 'Carlos Tijerino', authorCode: '6137', lines, status: 'vigente', createdAt: 1, updatedAt: 1 });
          R.add({ number: nums[1], date: '2026-12-02', author: 'Carlos Tijerino', authorCode: '6137', lines: lines.slice(0, 1), status: 'anulada', voidReason: 'Prueba', createdAt: 2, updatedAt: 2 });
          t.objectStore('deleted').put({ number: nums[2], date: '2026-12-03', author: 'Carlos Tijerino', authorCode: '6137', lines: 1, deletedAt: 3 });
          t.objectStore('settings').put({ key: 'last', value: last });
          t.objectStore('settings').put({ key: 'draft', value: { draft: { number: '', date: '2026-12-04', author: 'Carlos Tijerino', authorCode: '6137', lines: lines.slice(0, 2) }, baseline: '' } });
          t.oncomplete = () => (d.close(), res());
          t.onerror = () => rej(t.error);
        };
      }),
    [numbers, last, [line(W[0], '1.20'), line(W[1], '2.00'), line(W[2], '0.50')]],
  );
  await p.goto('about:blank');
}

(async () => {
  const b = await chromium.launch();
  const ctxOpts = { serviceWorkers: 'block', locale: 'es-NI', timezoneId: 'America/Managua', viewport: { width: 1440, height: 900 }, acceptDownloads: true };
  const errors = [];

  /* ===== Escenario 1: historial por debajo de la remesa (A179950–A179952) ===== */
  let ctx = await b.newContext(ctxOpts);
  let p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  let s = await serve(OLD);
  await seedV020(p, ['A179950', 'A179951', 'A179952'], 179952);
  await p.goto(URL0);
  await p.waitForSelector('.worker');
  const before = await dump(p);
  ok('E1. Datos v0.2.0 creados (esquema v3)', before.version === 30 && before.reports.length === 2 && before.deleted.length === 1);
  await p.goto('about:blank');
  await stop(s);

  s = await serve(NEW);
  await p.goto(URL0); // sin enlace: el catálogo debe seguir disponible
  await p.waitForSelector('.worker');
  await p.waitForTimeout(1000);
  const after = await dump(p);
  ok('E1. Esquema v4 sin borrar la base (solo agrega «pending»)', after.version === 40 && after.stores.includes('pending') && before.stores.every(x => after.stores.includes(x)), `v${before.version / 10} → v${after.version / 10}`);
  ok('E1. Planillas conservadas idénticas (renglones, estado, fechas)', before.reports.every(r => JSON.stringify(after.reports.find(a => a.number === r.number)) === JSON.stringify(r)));
  ok('E1. Registro de eliminadas conservado', JSON.stringify(after.deleted) === JSON.stringify(before.deleted));
  ok('E1. Catálogo institucional disponible sin volver a importar', after.workers.filter(w => w.source === 'institutional' && w.active).length === 13 && (await p.locator('.worker').count()) === 13);
  ok('E1. Borrador en edición recuperado', (await p.locator('.sheet-table tbody tr').count()) === 2);
  ok('E1. Próximo consecutivo A180112 · página 200', (await p.locator('.doc-number').first().innerText()) === 'A180112' && /Página 200 de 500/.test(await p.locator('.hdr-page').first().innerText()));
  ok('E1. Sin páginas asignadas a planillas históricas', after.reports.every(r => r.page === undefined));
  // Configuración → panel de remesa
  await p.locator('nav[aria-label="Principal"] button', { hasText: 'Catálogos' }).click();
  await p.locator('nav[aria-label="Catálogos"] button', { hasText: 'Configuración' }).click();
  const txt = id => p.getByTestId(id).innerText();
  ok('E1. Panel: ningún número usado aún en la remesa (A179952 queda fuera) y próximo A180112 / página 200', (await txt('remesa-proximo')) === 'A180112' && /200 de 500/.test(await txt('remesa-proxima-pagina')), `${await txt('remesa-ultimo')} → ${await txt('remesa-proximo')}`);
  ok('E1. Restantes 301 · uso 39.8 %', (await txt('remesa-restantes')) === '301' && /39[.,]8/.test(await txt('remesa-uso')));
  await p.screenshot({ path: path.join(OUT, 'migracion-panel-remesa.png') });

  // Respaldo
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar respaldo' }).click()]);
  const bk = path.join(OUT, 'respaldo-sintetico.json');
  await dl.saveAs(bk);
  const backup = JSON.parse(fs.readFileSync(bk, 'utf8'));
  const bset = k => (backup.settings || []).find(x => x.key === k)?.value;
  ok('Respaldo incluye planillas, eliminadas y remesas', backup.reports?.length === 2 && backup.deleted?.length === 1 && (bset('remesas') || []).some(r => r.id === 'A180112'));
  ok('Respaldo no incluye el PIN', !JSON.stringify(backup).includes('pinHash'));
  await p.goto('about:blank');
  await ctx.close();

  /* ===== Restauración en un dispositivo nuevo (combinar) ===== */
  ctx = await b.newContext(ctxOpts);
  p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(URL0);
  await p.waitForSelector('.sheet-header');
  await p.locator('nav[aria-label="Principal"] button', { hasText: 'Catálogos' }).click();
  await p.locator('nav[aria-label="Catálogos"] button', { hasText: 'Configuración' }).click();
  await p.locator('input[type=file]').first().setInputFiles(bk);
  await p.getByRole('button', { name: /Combinar sin sobrescribir/ }).click();
  await p.waitForTimeout(1200);
  const restored = await dump(p);
  ok('Restauración: planillas y eliminadas recuperadas', restored.reports.length === 2 && restored.deleted.length === 1);
  ok('Restauración: 13 trabajadores institucionales', restored.workers.filter(w => w.source === 'institutional' && w.active).length === 13);
  ok('Restauración: remesa A180112 conservada y próximo A180112', (setting(restored, 'remesas') || []).some(r => r.id === 'A180112') && (await p.getByTestId('remesa-proximo').innerText()) === 'A180112');
  await ctx.close();

  /* ===== Escenario 2: historial ya dentro de la remesa (A180148–A180150) ===== */
  ctx = await b.newContext(ctxOpts);
  p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  await p.goto('about:blank');
  await stop(s);
  s = await serve(OLD);
  await seedV020(p, ['A180148', 'A180149', 'A180150'], 180150);
  await stop(s);
  s = await serve(NEW);
  await p.goto(URL0);
  await p.waitForSelector('.worker');
  ok('E2. Continúa desde el siguiente libre: A180151 · página 239 (nunca retrocede)', (await p.locator('.doc-number').first().innerText()) === 'A180151' && /Página 239 de 500/.test(await p.locator('.hdr-page').first().innerText()));
  await p.locator('nav[aria-label="Principal"] button', { hasText: /guardadas/i }).click();
  const rowTxt = await p.locator('tr', { hasText: 'A180148' }).first().innerText();
  ok('E2. Historial muestra la página derivada (236) sin modificar la planilla', /\b236\b/.test(rowTxt) && (await dump(p)).reports.every(r => r.page === undefined), rowTxt.replace(/\s+/g, ' '));
  // Guardar una nueva planilla con el borrador recuperado
  await p.locator('nav[aria-label="Principal"] button', { hasText: 'Nueva planilla' }).click();
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForSelector('.chip-ok:has-text("Guardada")');
  const saved = (await dump(p)).reports.find(r => r.number === 'A180151');
  ok('E2. Nueva planilla A180151 guarda página 239 y remesa A180112', saved?.page === 239 && saved?.remesaId === 'A180112');
  await b.close();
  await stop(s);
  ok('Sin errores de página', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(`\n${pass}/${pass + fail} pruebas de migración 0.2.0 → 0.3.0 superadas`);
  process.exit(fail ? 1 : 0);
})().catch(e => (console.error(e), process.exit(1)));
