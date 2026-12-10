/* Pruebas funcionales en navegador (Chromium/Playwright).
 * Uso: node tests/e2e.cjs <url-base> <archivo-enlace-instancia> <carpeta-salida>
 * El enlace de instancia es privado (private/enlace-instancia.txt) y no se versiona. */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const BASE = process.argv[2] || 'http://localhost:4173/Planillas_Digitales_Productores_CASUR/';
const link = fs.readFileSync(process.argv[3] || 'private/enlace-instancia.txt', 'utf8').trim();
const OUT = process.argv[4] || 'test-results';
fs.mkdirSync(OUT, { recursive: true });
const HASH = link.slice(link.indexOf('#'));
const CAT = require('./catalogo.cjs')(process.argv[3] || 'private/enlace-instancia.txt');
const W = CAT.workers;
const LAST = W[W.length - 1];
const results = [];
const ok = (name, cond, extra = '') => {
  results.push({ name, pass: !!cond, extra });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
};

async function pick(p, label, text, optText) {
  const combo = p.locator('.combo', { has: p.locator('.field-label', { hasText: new RegExp(`^${label}$`) }) }).first();
  const input = combo.locator('input');
  await input.click();
  await input.fill(text);
  const opt = optText ? combo.locator('.combo-opt', { hasText: optText }).first() : combo.locator('.combo-opt').first();
  await opt.click();
}
async function options(p, label, text) {
  const combo = p.locator('.combo', { has: p.locator('.field-label', { hasText: new RegExp(`^${label}$`) }) }).first();
  const input = combo.locator('input');
  await input.click();
  await input.fill(text);
  const n = await combo.locator('.combo-opt').allInnerTexts();
  await input.press('Escape');
  await p.evaluate(() => document.activeElement && document.activeElement.blur());
  return n;
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => m.type() === 'error' && errors.push(m.text()));

  // 1-9 Inicialización
  await p.goto(BASE + HASH);
  await p.waitForSelector('.worker');
  ok('Fragmento #instancia retirado de la URL', !p.url().includes('instancia'));
  ok('2. 13 trabajadores disponibles', (await p.locator('.worker').count()) === 13);
  ok('3. Sin trabajadores ficticios', !(await p.locator('.worker', { hasText: 'Ejemplo' }).count()));
  const resp = await p.locator('.hdr-resp input').inputValue();
  ok('4-5. Responsable Carlos Tijerino 6137 seleccionado', resp === 'Carlos Tijerino — 6137', resp);
  const farm = await p.locator('.combo', { has: p.locator('.field-label', { hasText: /^Hacienda$/ }) }).locator('input').inputValue();
  ok('6. Pansaco predeterminada', farm === '993 — Pansaco', farm);
  ok('12. Consecutivo inicial A180112', (await p.locator('.doc-number').first().innerText()) === 'A180112');

  // 10. Buscador de trabajadores
  const search = p.locator('input[aria-label="Buscar trabajadores"]');
  const queries = [W[1].full.split(' ').slice(-2)[0], W[0].short, W[1].code, W[3].full.split(' ')[1], W[10].name.split(' ')[1], LAST.full.split(' ').pop()];
  for (const q of queries) {
    const n = CAT.count(q);
    await search.fill(q);
    const c = await p.locator('.worker').count();
    ok(`10. Búsqueda trabajador «${q.slice(0, 3)}…» (${n} esperado)`, c === n, `${c} resultados`);
  }
  await search.fill('');

  // 13. Variantes SAP/UM
  let o = await options(p, 'Servicio SAP', '17009');
  ok('13. SAP 17009 muestra variantes CQM y CQP', o.length === 2 && o.some(x => x.includes('CQM')) && o.some(x => x.includes('CQP')), o.join(' | ').replace(/\n/g, ' '));
  o = await options(p, 'Servicio SAP', '19074');
  ok('13. ALR 19074 muestra UM MJO y PAQ', o.length === 2 && o.some(x => x.includes('MJO')) && o.some(x => x.includes('PAQ')));
  await pick(p, 'Labor', 'MAN', 'MAN');
  o = await options(p, 'Servicio SAP', '');
  // V0.3.1: con labor elegida solo se listan SUS servicios (no se mezclan los de otras labores).
  ok('13. Labor MAN lista únicamente sus 3 servicios', o.length === 3 && ['12001', '12005', '12007'].every(c => o.some(x => x.includes(c))), `${o.length} opciones`);
  await pick(p, 'Labor', 'DEG', 'DEG');
  o = await options(p, 'Servicio SAP', '');
  ok('13. Labor DEG con 2 servicios', o.length === 2 && o.some(x => x.includes('21039')) && o.some(x => x.includes('21040')));
  // Buscar directamente por SAP en todos los servicios exige limpiar la labor (V0.3.1)
  await p.locator('.combo', { has: p.locator('.field-label', { hasText: /^Labor$/ }) }).first().locator('.combo-clear').click();
  await p.keyboard.press('Escape');

  // 12. Suertes por hacienda
  await pick(p, 'Suerte', '02A', '02A');
  await pick(p, 'Hacienda', 'aidosa', 'AIDOSA');
  const lotVal = await p.locator('.combo', { has: p.locator('.field-label', { hasText: /^Suerte$/ }) }).locator('input').inputValue();
  ok('12. Cambiar hacienda limpia suerte que no corresponde', lotVal === '', lotVal);
  o = await options(p, 'Suerte', '');
  ok('12. AIDOSA muestra 16 suertes', o.length === 16, `${o.length}`);
  await pick(p, 'Hacienda', '993', 'Pansaco');
  o = await options(p, 'Suerte', '');
  ok('12. Pansaco 49 suertes; activas primero, inactivas al final', o.length === 49 && o.slice(-7).every(x => x.includes('Inactiva')) && o[0].startsWith('01'), `${o.length}`);

  // 11, 14. Captura colectiva con descripción editada
  await pick(p, 'Suerte', '39', '39');
  await pick(p, 'Servicio SAP', '21018', '21018');
  const act = p.locator('input[placeholder="Ej.: Limpieza conductores"]');
  ok('14. Actividad autocompletada con nombre oficial', (await act.inputValue()) === 'Preparación riego gravedad');
  await act.fill('Limpieza conductores');
  await p.locator('input[aria-label="Cantidad"]').fill('1.2');
  await p.getByRole('button', { name: /Seleccionar todos/ }).click();
  ok('11. Seleccionar todos = 13', (await p.locator('.worker.on').count()) === 13);
  await p.getByRole('button', { name: /Deseleccionar todos/ }).click();
  ok('11. Deseleccionar todos = 0', (await p.locator('.worker.on').count()) === 0);
  await p.getByRole('button', { name: /Seleccionar todos/ }).click();
  await p.getByRole('button', { name: 'Agregar 13 registros' }).click();
  ok('11. Agregar colectivo: 13 renglones', (await p.locator('.sheet-table tbody tr').count()) === 13);
  const row1 = await p.locator('.sheet-table tbody tr').first().innerText();
  ok('14. Código labor/SAP no cambian al editar descripción', /ZGC/.test(row1) && /21018/.test(row1));
  ok('14. Descripción personalizada en renglón', (await p.locator('input[aria-label="Actividad 1"]').inputValue()) === 'Limpieza conductores');
  await p.screenshot({ path: path.join(OUT, 'escritorio-planilla-13.png') });

  // Individual: un trabajador, otra labor (varias labores el mismo día)
  await search.fill(LAST.code);
  await p.locator('.worker').first().click();
  await search.fill('');
  await pick(p, 'Suerte', '37', '37');
  await pick(p, 'Labor', 'GCO', 'GCO');
  await p.locator('input[aria-label="Cantidad"]').fill('2');
  await p.getByRole('button', { name: 'Agregar 1 registro' }).click();
  ok('8. Individual: trabajador con segunda labor (14 renglones)', (await p.locator('.sheet-table tbody tr').count()) === 14);

  // Advertencia de duplicado exacto (no bloquea)
  await search.fill(LAST.code);
  await p.locator('.worker').first().click();
  await search.fill('');
  await p.getByRole('button', { name: 'Agregar 1 registro' }).click();
  ok('8. Duplicado exacto se advierte sin bloquear', (await p.locator('.sheet-table tbody tr').count()) === 15 && (await p.locator('tr.dup').count()) === 1);

  // 15. Eliminación individual + deshacer
  await p.getByRole('button', { name: 'Eliminar renglón 15', exact: true }).click();
  ok('15. Eliminar renglón individual', (await p.locator('.sheet-table tbody tr').count()) === 14);
  await p.getByRole('button', { name: /Deshacer/ }).first().click();
  ok('9. Deshacer eliminación', (await p.locator('.sheet-table tbody tr').count()) === 15);
  await p.getByRole('button', { name: 'Eliminar renglón 15', exact: true }).click();

  // 17. Duplicar renglón
  await p.getByRole('button', { name: 'Duplicar renglón 2', exact: true }).click();
  const nameAt = async i => (await p.locator('.sheet-table tbody tr').nth(i).locator('.t-worker strong').innerText());
  ok('17. Duplicar renglón inserta copia debajo', (await p.locator('.sheet-table tbody tr').count()) === 15 && (await nameAt(2)) === (await nameAt(1)));
  const before0 = await nameAt(0), before1 = await nameAt(1);
  await p.getByRole('button', { name: 'Más acciones del renglón 1', exact: true }).click();
  await p.getByRole('menuitem', { name: 'Bajar' }).click();
  ok('9. Mover renglón hacia abajo', (await nameAt(0)) === before1 && (await nameAt(1)) === before0);
  await p.getByRole('button', { name: 'Más acciones del renglón 2', exact: true }).click();
  await p.getByRole('menuitem', { name: 'Subir' }).click();
  // 16. Eliminación colectiva
  await p.locator('input[aria-label="Seleccionar renglón 3"]').check();
  await p.locator('input[aria-label="Seleccionar renglón 4"]').check();
  await p.getByRole('button', { name: 'Eliminar (2)', exact: true }).click();
  const n16 = await p.locator('.sheet-table tbody tr').count();
  ok('16. Eliminación colectiva de 2 renglones y renumeración', n16 === 13 && (await p.locator('.sheet-table tbody tr').last().locator('.c-n').innerText()) === '13');
  await p.getByRole('button', { name: /Deshacer/ }).first().click();
  await p.getByRole('button', { name: 'Eliminar renglón 3', exact: true }).click(); // quitar el duplicado del renglón 2
  ok('Planilla final con 14 renglones (13 trabajadores)', (await p.locator('.sheet-table tbody tr').count()) === 14);

  // 23-24. Guardado con protección de doble clic
  const save = p.getByRole('button', { name: /^Guardar$/ });
  await Promise.all([save.click(), save.click({ force: true }).catch(() => {}), save.click({ force: true }).catch(() => {})]);
  await p.waitForSelector('.chip-ok:has-text("Guardada")');
  ok('12. Guardar asigna A180112', (await p.locator('.doc-number').first().innerText()) === 'A180112');
  ok('V3-1. A180112 corresponde a la página 200 de 500 (control interno)', /Página 200 de 500/.test(await p.locator('.hdr-page').first().innerText()));
  const count = await p.evaluate(async () => new Promise(r => { const q = indexedDB.open('casur-planillas-v1'); q.onsuccess = () => { const t = q.result.transaction('reports').objectStore('reports').count(); t.onsuccess = () => r(t.result); }; }));
  ok('12. Doble clic no crea planillas duplicadas', count === 1, `${count} planillas`);
  // Editar no cambia consecutivo
  await p.locator('input[aria-label="Cantidad 14"]').fill('1.8');
  await p.locator('input[aria-label="Actividad 14"]').fill('Canalero/Fiscal');
  await save.click();
  await p.waitForSelector('.chip-ok:has-text("Guardada")');
  ok('19. Editar y guardar conserva A180112', (await p.locator('.doc-number').first().innerText()) === 'A180112');

  // 26. PDF
  let [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: /Descargar PDF/ }).click()]);
  const pdfPath = path.join(OUT, 'Informe_A180112_ejemplo.pdf');
  await dl.saveAs(pdfPath);
  ok('26. PDF descargado', fs.statSync(pdfPath).size > 10000, dl.suggestedFilename());
  ok('Exportar no cambia el consecutivo', (await p.locator('.doc-number').first().innerText()) === 'A180112');
  // 27. Excel
  [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: /^Excel$/ }).click()]);
  const xlsPath = path.join(OUT, 'Informe_A180112_ejemplo.xlsx');
  await dl.saveAs(xlsPath);
  ok('27. Excel descargado', fs.statSync(xlsPath).size > 10000, dl.suggestedFilename());

  // 28. Vista previa
  await p.getByRole('button', { name: /Vista previa/ }).click();
  await p.waitForSelector('.viewer canvas');
  await p.waitForFunction(() => !document.querySelector('.paper-loading'));
  const cw = await p.locator('.viewer canvas').evaluate(c => c.width);
  ok('28. Vista previa integrada renderiza el PDF', cw > 500, `canvas ${cw}px`);
  await p.screenshot({ path: path.join(OUT, 'escritorio-vista-previa.png') });
  await p.getByRole('button', { name: 'Ampliar' }).click();
  await p.getByRole('button', { name: 'Ampliar' }).click();
  ok('28. Zoom ampliar', /\d+%/.test(await p.locator('.zoom-val').innerText()), await p.locator('.zoom-val').innerText());
  await p.getByRole('button', { name: 'Cerrar vista previa' }).click();

  // 29. Compartir (sin soporte de archivos en Chromium de escritorio: descarga directa)
  [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: /^Compartir$/ }).click()]);
  ok('29. Compartir sin Web Share de archivos → descarga directa', dl.suggestedFilename().endsWith('.pdf'));
  await p.waitForSelector('.toast:has-text("no permite compartir archivos")');
  ok('29. Mensaje no afirma un envío', true);

  // 18, 20-24. Historial: duplicar, anular, eliminar con PIN
  await p.getByRole('button', { name: /Planillas guardadas/ }).click();
  await p.waitForSelector('.data-table');
  await p.screenshot({ path: path.join(OUT, 'escritorio-historial.png') });
  await p.getByRole('button', { name: 'Acciones de A180112' }).click();
  await p.getByRole('menuitem', { name: 'Duplicar' }).click();
  ok('18. Duplicar planilla: 14 renglones sin número', (await p.locator('.sheet-table tbody tr').count()) === 14 && (await p.locator('.chip:has-text("Se asigna al guardar")').count()) === 1);
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForSelector('.chip-ok:has-text("Guardada")');
  ok('18. Duplicado recibe A180113', (await p.locator('.doc-number').first().innerText()) === 'A180113');
  ok('V3-2. A180113 corresponde a la página 201', /Página 201 de 500/.test(await p.locator('.hdr-page').first().innerText()));
  await p.getByRole('button', { name: /Planillas guardadas/ }).click();
  await p.getByRole('button', { name: 'Acciones de A180113' }).click();
  await p.getByRole('menuitem', { name: 'Anular' }).click();
  await p.locator('.modal input').fill('Prueba de anulación');
  await p.getByRole('button', { name: 'Anular planilla' }).click();
  await p.waitForSelector('tr.void');
  ok('20. Anulación conserva la planilla', (await p.locator('tr.void').count()) === 1);
  // Eliminar con PIN incorrecto
  await p.getByRole('button', { name: 'Acciones de A180113' }).click();
  await p.getByRole('menuitem', { name: 'Eliminar' }).click();
  await p.waitForSelector('.modal-danger');
  await p.screenshot({ path: path.join(OUT, 'escritorio-dialogo-eliminar.png') });
  await p.locator('.pin-input input').fill('1111');
  await p.getByRole('button', { name: 'Eliminar definitivamente' }).click();
  await p.waitForSelector('.err:has-text("PIN incorrecto")');
  ok('22. PIN incorrecto rechazado', (await p.locator('.data-table tbody tr').count()) === 2);
  await p.locator('.pin-input input').fill('2233');
  await p.getByRole('button', { name: 'Eliminar definitivamente' }).click();
  await p.waitForSelector('.modal-danger', { state: 'detached' });
  ok('21. Eliminación con PIN correcto', (await p.locator('.data-table tbody tr').count()) === 1);
  ok('11. Registro mínimo del consecutivo eliminado', (await p.locator('.deleted-toggle').innerText()).includes('(1)'));
  // 24. No reutilización
  await p.getByRole('button', { name: /Nueva planilla/ }).first().click();
  await p.waitForTimeout(300);
  ok('24. Siguiente consecutivo A180114 (no reutiliza A180113)', (await p.locator('.doc-number').first().innerText()) === 'A180114');
  ok('V3-5. Anulada (A180113) y eliminada conservan número y página: próxima página 202', /Página 202 de 500/.test(await p.locator('.hdr-page').first().innerText()));
  await p.getByRole('button', { name: /Planillas guardadas/ }).click();
  // Filtros
  await p.locator('input[aria-label="Buscar planillas"]').fill('180112');
  ok('10. Búsqueda en historial', (await p.locator('.data-table tbody tr').count()) === 1);
  await p.locator('input[aria-label="Buscar planillas"]').fill('');

  // 15. Catálogos
  await p.getByRole('button', { name: /Catálogos/ }).first().click();
  await p.waitForSelector('.cat-tabs');
  const tabText = await p.locator('.cat-tabs').innerText();
  ok('7. 51 haciendas', /Haciendas\s*51/.test(tabText));
  ok('8. 262 suertes', /Suertes\s*262/.test(tabText));
  ok('9. 29 servicios', /servicios\s*29/.test(tabText));
  await p.screenshot({ path: path.join(OUT, 'escritorio-catalogos.png') });
  await p.getByRole('button', { name: /Suertes/ }).click();
  ok('8. 213 activas / 49 inactivas', (await p.locator('.card-head p').innerText()).includes('213 activas · 49 inactivas'), await p.locator('.card-head p').innerText());
  await p.getByRole('button', { name: /Configuración/ }).click();
  await p.screenshot({ path: path.join(OUT, 'escritorio-configuracion.png'), fullPage: true });

  // 30. Offline
  await p.goto(BASE);
  await p.waitForSelector('.worker');
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.waitForTimeout(1500);
  await ctx.setOffline(true);
  await p.reload();
  await p.waitForSelector('.worker', { timeout: 15000 });
  ok('30. Abre sin conexión (service worker)', true);
  await p.getByRole('button', { name: /Planillas guardadas/ }).click();
  [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar PDF A180112' }).click()]);
  ok('30. PDF sin conexión', dl.suggestedFilename().endsWith('.pdf'));
  await p.getByRole('button', { name: 'Acciones de A180112' }).click();
  [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('menuitem', { name: 'Exportar Excel' }).click()]);
  ok('30. Excel sin conexión', dl.suggestedFilename().endsWith('.xlsx'));
  await p.getByRole('button', { name: 'Vista previa A180112' }).click();
  await p.waitForSelector('.viewer canvas');
  await p.waitForFunction(() => !document.querySelector('.paper-loading'), null, { timeout: 15000 });
  ok('30. Vista previa sin conexión', true);
  await ctx.setOffline(false);

  ok('Sin errores de consola (excepto avisos de red sin conexión)', errors.filter(e => !/INTERNET_DISCONNECTED/.test(e)).length === 0, errors.slice(0, 3).join(' | '));
  fs.writeFileSync(path.join(OUT, 'resultados-escritorio.json'), JSON.stringify(results, null, 1));
  console.log(`\n${results.filter(r => r.pass).length}/${results.length} pruebas superadas`);
  await b.close();
  process.exit(results.some(r => !r.pass) ? 1 : 0);
})().catch(async e => {
  console.error('ERROR', e);
  process.exit(1);
});
