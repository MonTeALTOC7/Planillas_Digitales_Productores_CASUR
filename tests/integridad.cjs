/* Integridad local (cierre técnico V0.3.0): respaldo, restauración, restablecimiento, modo de
 * numeración y guardados concurrentes. Solo datos sintéticos.
 * Uso: node tests/integridad.cjs <url-base> <archivo-enlace> <carpeta-salida> */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const BASE = process.argv[2] || 'http://localhost:4173/Planillas_Digitales_Productores_CASUR/';
const LINKFILE = process.argv[3] || 'tests/fixtures/sinteticos/enlace-instancia.txt';
const OUT = process.argv[4] || 'test-results';
fs.mkdirSync(OUT, { recursive: true });
const link = fs.readFileSync(LINKFILE, 'utf8').trim();
const HASH = link.slice(link.indexOf('#'));
const results = [];
const ok = (name, cond, extra = '') => (results.push({ name, pass: !!cond, extra }), console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`));

/** Ejecuta código sobre IndexedDB (todas las tablas) y devuelve lo que pase a done(). */
const idb = (p, fn) =>
  p.evaluate(
    fn =>
      new Promise((res, rej) => {
        const rq = indexedDB.open('casur-planillas-v1');
        rq.onsuccess = () => {
          const d = rq.result;
          const t = d.transaction([...d.objectStoreNames], 'readwrite');
          let out;
          t.oncomplete = () => (d.close(), res(out));
          t.onerror = () => rej(t.error);
          new Function('t', 'done', fn)(t, v => (out = v));
        };
      }),
    fn,
  );
const all = (p, store) => idb(p, `const g = t.objectStore('${store}').getAll(); g.onsuccess = () => done(g.result);`);
const setting = async (p, k) => (await all(p, 'settings')).find(s => s.key === k)?.value;
const line = (code, short, name, q) => ({ uid: 'u' + Math.random().toString(36).slice(2, 9), worker: { code, shortCode: short, name, fullName: name }, farm: '993', lot: '37', labor: 'GCO', sap: '21076', activity: 'Riego gravedad convencional', unit: 'HA', quantity: q });
const L1 = line('2-090101', '90101', 'ANA ALFA', '1.00');
const L2 = line('2-090102', '90102', 'BRUNO BETA', '2.00');
const PENDING = (uuid, date) => ({ uuid, date, author: 'Carlos Tijerino', authorCode: '6137', lines: [L1], savedAt: Date.now(), status: 'vigente' });

async function openApp(ctx) {
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(BASE + HASH);
  await p.waitForSelector('.worker');
  return p;
}
async function toSettings(p) {
  await p.locator('nav[aria-label="Principal"] button', { hasText: 'Catálogos' }).click();
  await p.locator('nav[aria-label="Catálogos"] button', { hasText: 'Configuración' }).click();
}
async function download(p) {
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar respaldo' }).click()]);
  const f = path.join(OUT, `respaldo-${Date.now()}.json`);
  await dl.saveAs(f);
  return f;
}
async function restore(p, file, mode) {
  await toSettings(p);
  await p.locator('input[type=file]').first().setInputFiles(file);
  if (mode === 'combinar') await p.getByRole('button', { name: /Combinar sin sobrescribir/ }).click();
  else {
    await p.getByRole('button', { name: /Reemplazar todo/ }).click();
    await p.locator('.pin-input input').last().fill('2233');
    await p.getByRole('button', { name: 'Reemplazar', exact: true }).click();
  }
  await p.waitForTimeout(1500);
}
async function setDraft(p) {
  await idb(p, `t.objectStore('settings').put({ key: 'draft', value: { draft: { number: '', date: '2026-12-09', uuid: 'aaaaaaaa-0000-4000-8000-000000000001', author: 'Carlos Tijerino', authorCode: '6137', lines: ${JSON.stringify([L1, L2])} }, baseline: '' } }); done(1);`);
  await p.reload();
  await p.waitForSelector('.sheet-table tbody tr');
}
const errors = [];

(async () => {
  const b = await chromium.launch();
  const opts = { viewport: { width: 1440, height: 900 }, acceptDownloads: true, serviceWorkers: 'block' };

  /* ---------- R1. Respaldo incluye planillas pendientes de número (con UUID) ---------- */
  let ctx = await b.newContext(opts);
  let p = await openApp(ctx);
  await idb(p, `t.objectStore('pending').put(${JSON.stringify(PENDING('bbbbbbbb-0000-4000-8000-000000000001', '2026-12-08'))}); done(1);`);
  await toSettings(p);
  const f1 = await download(p);
  const b1 = JSON.parse(fs.readFileSync(f1, 'utf8'));
  ok('R1. El respaldo incluye las planillas pendientes de número con su UUID', Array.isArray(b1.pending) && b1.pending.some(x => x.uuid === 'bbbbbbbb-0000-4000-8000-000000000001'));
  ok('R1. El respaldo incluye el modo de numeración y las remesas', !!(b1.settings || []).find(s => s.key === 'remesas') && (b1.settings || []).some(s => s.key === 'numberingMode'));
  await ctx.close();

  /* ---------- R2-R4. Reemplazo: borrador, pendientes, 13 trabajadores, modo de numeración ---------- */
  ctx = await b.newContext(opts);
  p = await openApp(ctx);
  await toSettings(p);
  const fEmpty = await download(p); // respaldo de un dispositivo «vacío»
  const bk = JSON.parse(fs.readFileSync(fEmpty, 'utf8'));
  bk.workers = bk.workers.filter(w => w.source !== 'institutional'); // respaldo antiguo, sin catálogo institucional
  bk.settings = bk.settings.filter(s => s.key !== 'numberingMode').concat({ key: 'numberingMode', value: 'local' });
  bk.pending = [PENDING('cccccccc-0000-4000-8000-000000000002', '2026-12-07')];
  const fOld = path.join(OUT, 'respaldo-antiguo.json');
  fs.writeFileSync(fOld, JSON.stringify(bk));
  await idb(p, `t.objectStore('pending').put(${JSON.stringify(PENDING('dddddddd-0000-4000-8000-000000000003', '2026-12-06'))}); t.objectStore('settings').put({ key: 'numberingMode', value: 'central' }); done(1);`);
  await setDraft(p);
  await restore(p, fOld, 'reemplazar');
  await p.reload();
  await p.waitForSelector('.sheet-header');
  ok('R2. Reemplazo: el borrador en edición se conserva (tras recargar)', (await p.locator('.sheet-table tbody tr').count()) === 2);
  const pend2 = (await all(p, 'pending')).map(x => x.uuid);
  ok('R2. Reemplazo: se conservan las pendientes del dispositivo y se agregan las del respaldo', pend2.includes('dddddddd-0000-4000-8000-000000000003') && pend2.includes('cccccccc-0000-4000-8000-000000000002'), pend2.join(','));
  ok('R3. Reemplazo con respaldo sin catálogo: los 13 trabajadores siguen disponibles', (await all(p, 'workers')).filter(w => w.source === 'institutional' && w.active).length === 13);
  ok('R4. Reemplazo no devuelve a numeración local un dispositivo en modo central', (await setting(p, 'numberingMode')) === 'central', String(await setting(p, 'numberingMode')));
  await ctx.close();

  /* ---------- R5. Combinar: pendientes por UUID, sin duplicar ni reintroducir ya numeradas ---------- */
  ctx = await b.newContext(opts);
  p = await openApp(ctx);
  const done = { number: 'A180112', page: 200, remesaId: 'A180112', uuid: 'eeeeeeee-0000-4000-8000-000000000004', date: '2026-12-05', author: 'Carlos Tijerino', authorCode: '6137', lines: [L1], status: 'vigente', createdAt: 1, updatedAt: 1 };
  await idb(p, `t.objectStore('reports').add(${JSON.stringify(done)}); t.objectStore('settings').put({ key: 'last', value: 180112 }); t.objectStore('pending').put(${JSON.stringify(PENDING('ffffffff-0000-4000-8000-000000000005', '2026-12-04'))}); done(1);`);
  const bm = JSON.parse(fs.readFileSync(fEmpty, 'utf8'));
  bm.pending = [PENDING('ffffffff-0000-4000-8000-000000000005', '2026-12-04'), PENDING('eeeeeeee-0000-4000-8000-000000000004', '2026-12-05'), PENDING('99999999-0000-4000-8000-000000000006', '2026-12-03')];
  const fM = path.join(OUT, 'respaldo-combinar.json');
  fs.writeFileSync(fM, JSON.stringify(bm));
  await restore(p, fM, 'combinar');
  const pend5 = (await all(p, 'pending')).map(x => x.uuid).sort();
  ok('R5. Combinar agrega pendientes nuevas por UUID, sin duplicar y sin reintroducir las ya numeradas', JSON.stringify(pend5) === JSON.stringify(['99999999-0000-4000-8000-000000000006', 'ffffffff-0000-4000-8000-000000000005']), pend5.join(','));
  await ctx.close();

  /* ---------- R6-R7. Restablecer: borrador, pendientes, trabajadores, consecutivo ---------- */
  ctx = await b.newContext(opts);
  p = await openApp(ctx);
  await idb(p, `t.objectStore('reports').add(${JSON.stringify({ ...done, uuid: undefined })}); t.objectStore('settings').put({ key: 'last', value: 180112 }); t.objectStore('pending').put(${JSON.stringify(PENDING('12121212-0000-4000-8000-000000000007', '2026-12-02'))}); done(1);`);
  await setDraft(p);
  await toSettings(p);
  await p.getByRole('button', { name: /Restablecer datos/ }).click();
  await p.locator('.pin-input input').last().fill('2233');
  await p.getByRole('button', { name: 'Restablecer', exact: true }).click();
  await p.waitForTimeout(1500);
  await p.reload();
  await p.waitForSelector('.sheet-header');
  ok('R6. Restablecer conserva el borrador en edición', (await p.locator('.sheet-table tbody tr').count()) === 2);
  ok('R6. Restablecer conserva las planillas pendientes de número', (await all(p, 'pending')).some(x => x.uuid === '12121212-0000-4000-8000-000000000007'));
  ok('R6. Restablecer conserva los 13 trabajadores institucionales', (await all(p, 'workers')).filter(w => w.source === 'institutional' && w.active).length === 13);
  ok('R7. Restablecer no reutiliza números: próximo A180113 · página 201', (await p.locator('.doc-number').first().innerText()) === 'A180113' && /Página 201/.test(await p.locator('.hdr-page').innerText()));
  await ctx.close();

  /* ---------- R8. Dos pestañas guardan al mismo tiempo ---------- */
  ctx = await b.newContext(opts);
  const t1 = await openApp(ctx);
  const t2 = await ctx.newPage();
  t2.on('pageerror', e => errors.push(e.message));
  await t2.goto(BASE);
  await t2.waitForSelector('.worker');
  for (const [pg, i] of [[t1, 0], [t2, 1]]) {
    const combo = l => pg.locator('.combo', { has: pg.locator('.field-label', { hasText: new RegExp(`^${l}$`) }) }).first();
    for (const [l, v] of [['Suerte', '37'], ['Labor', 'GCO']]) {
      await combo(l).locator('input').click();
      await combo(l).locator('input').fill(v);
      await combo(l).locator('.combo-opt', { hasText: v }).first().click();
    }
    await pg.locator('input[aria-label="Cantidad"]').fill('1');
    await pg.locator('.worker').nth(i).click();
    await pg.getByRole('button', { name: 'Agregar 1 registro' }).click();
  }
  await Promise.all([t1.getByRole('button', { name: /^Guardar$/ }).click(), t2.getByRole('button', { name: /^Guardar$/ }).click()]);
  await Promise.all([t1.waitForSelector('.chip-ok:has-text("Guardada")'), t2.waitForSelector('.chip-ok:has-text("Guardada")')]);
  const nums = [await t1.locator('.doc-number').first().innerText(), await t2.locator('.doc-number').first().innerText()].sort();
  const reps = await all(t1, 'reports');
  ok('R8. Dos pestañas simultáneas: números distintos y consecutivos (A180112, A180113)', JSON.stringify(nums) === '["A180112","A180113"]' && reps.length === 2, nums.join(','));
  ok('R8. Cada planilla con su página (200 y 201)', reps.map(r => r.page).sort().join(',') === '200,201');
  await ctx.close();

  /* ---------- R9. Sincronización central desactivada en esta versión ---------- */
  ctx = await b.newContext(opts);
  const supa = [];
  await ctx.route('https://*.supabase.co/**', r => (supa.push(r.request().url()), r.abort()));
  await ctx.addInitScript(() => localStorage.setItem('casur.cloud.config.v1', JSON.stringify({ url: 'https://pruebalocal01.supabase.co', key: 'sb_publishable_PruebaLocalSintetica_0001' })));
  p = await openApp(ctx);
  await toSettings(p);
  ok('R9. Con una configuración central guardada, esta versión no contacta Supabase', supa.length === 0, supa.length + ' solicitudes');
  ok('R9. Configuración indica explícitamente «Numeración local»', (await p.getByTestId('modo-numeracion').innerText().catch(() => '')).includes('local'));
  ok('R9. El catálogo central aparece desactivado (sin formulario de inicio de sesión)', (await p.getByTestId('catalogo-central').getByLabel('Contraseña').count()) === 0);
  await p.locator('nav[aria-label="Principal"] button', { hasText: 'Nueva planilla' }).click();
  ok('R9. El próximo consecutivo es local y visible (A180112)', (await p.locator('.doc-number').first().innerText()) === 'A180112');
  await ctx.close();

  /* ---------- R11. Modo central sin servidor disponible: nunca numera localmente ---------- */
  ctx = await b.newContext(opts);
  p = await openApp(ctx);
  await idb(p, `t.objectStore('settings').put({ key: 'numberingMode', value: 'central' }); done(1);`);
  await setDraft(p);
  ok('R11. Modo central: el encabezado no muestra un número local', (await p.locator('.doc-number').first().innerText()) === 'Por asignar');
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForSelector('.toast:has-text("SIN número oficial")');
  ok('R11. Modo central sin sesión/servidor: se guarda pendiente, sin número local', (await all(p, 'reports')).length === 0 && (await all(p, 'pending')).length === 1);
  await ctx.close();

  /* ---------- R10. Texto de la remesa física ---------- */
  ctx = await b.newContext(opts);
  p = await openApp(ctx);
  await toSettings(p);
  const card = await p.locator('.remesa-card').innerText();
  ok('R10. Configuración identifica la remesa física de 500 planillas entregada por Agrícola', /500 planillas/.test(card) && /Agrícola/.test(card));
  ok('R10. Disponibilidad inicial: 301 planillas (A180112–A180412)', /301/.test(await p.getByTestId('remesa-disponibilidad').innerText().catch(() => '')));
  await ctx.close();

  ok('Sin errores de página', errors.length === 0, errors.slice(0, 3).join(' | '));
  await b.close();
  fs.writeFileSync(path.join(OUT, 'resultados-integridad.json'), JSON.stringify(results, null, 1));
  const f = results.filter(r => !r.pass).length;
  console.log(`\n${results.length - f}/${results.length} pruebas de integridad superadas`);
  process.exit(f ? 1 : 0);
})().catch(e => (console.error('ERROR', e), process.exit(1)));
