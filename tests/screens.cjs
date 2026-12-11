/* Capturas de control de calidad visual (escritorio 1440 px y teléfono 390 px).
 * Uso: node tests/screens.cjs <url-base> <archivo-enlace> <carpeta> */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const BASE = process.argv[2];
const link = fs.readFileSync(process.argv[3], 'utf8').trim();
const OUT = process.argv[4];
fs.mkdirSync(OUT, { recursive: true });
const HASH = link.slice(link.indexOf('#'));

const combo = (p, label) => p.locator('.combo', { has: p.locator('.field-label', { hasText: new RegExp(`^${label}$`) }) }).first();
async function pick(p, label, text, opt) {
  const c = combo(p, label);
  await c.locator('input').click();
  await c.locator('input').fill(text);
  await c.locator('.combo-opt', { hasText: opt || text }).first().click();
}
async function selectWorkers(p, names) {
  for (const n of names) {
    await p.locator('input[aria-label="Buscar trabajadores"]').fill(n);
    await p.locator('.worker').first().click();
  }
  await p.locator('input[aria-label="Buscar trabajadores"]').fill('');
}
async function addGroup(p, names, lot, sap, activity, qty, labor) {
  await selectWorkers(p, names);
  await pick(p, 'Suerte', lot);
  if (labor) await pick(p, 'Labor', labor);
  else await p.locator('.combo', { has: p.locator('.field-label', { hasText: /^Labor$/ }) }).first().locator('.combo-clear').click().catch(() => {}); // buscar por SAP en todos los servicios
  await p.keyboard.press('Escape');
  await pick(p, 'Servicio SAP', sap);
  await p.locator('input[placeholder="Ej.: Limpieza conductores"]').fill(activity);
  await p.locator('input[aria-label="Cantidad"]').fill(qty);
  await p.locator('.capture-foot button.primary').click();
  await p.waitForTimeout(150);
}
const W = require('./catalogo.cjs')(process.argv[3]).workers.map(w => w.code);
// Mismo orden de la planilla de ejemplo; los códigos provienen del catálogo privado.
const GROUP_A = [5, 0, 3, 2, 4, 10, 9, 8, 11, 1, 6].map(i => W[i]);
const LAST = W[12], ORLANDO = W[7];

(async () => {
  const b = await chromium.launch();
  // ---------- Escritorio ----------
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'es-NI', timezoneId: 'America/Managua' });
  const p = await ctx.newPage();
  await p.goto(BASE + HASH);
  await p.waitForSelector('.worker');
  await p.waitForTimeout(4500); // deja expirar el aviso inicial
  await p.screenshot({ path: path.join(OUT, 'escritorio-01-inicio.png') });
  await addGroup(p, GROUP_A, '39', '21018', 'Limpieza conductores', '1.20');
  await addGroup(p, [LAST], '39', '21018', 'Canalero/Fiscal', '1.80');
  await selectWorkers(p, [W[7], W[1], W[2]]);
  await pick(p, 'Suerte', '37');
  await pick(p, 'Labor', 'GCO');
  const sc = combo(p, 'Servicio SAP');
  await sc.locator('input').click();
  await sc.locator('input').fill('17009');
  await p.waitForTimeout(200);
  await p.screenshot({ path: path.join(OUT, 'escritorio-02-selector-sap-variantes.png') });
  await sc.locator('input').fill('');
  await sc.locator('.combo-opt', { hasText: '21076' }).first().click();
  await p.locator('input[placeholder="Ej.: Limpieza conductores"]').fill('Riego Gravedad');
  await p.locator('input[aria-label="Cantidad"]').fill('2');
  await p.waitForTimeout(4500);
  await p.screenshot({ path: path.join(OUT, 'escritorio-03-seleccion-multiple.png') });
  await p.locator('.worker.on').nth(1).click();
  await p.locator('.worker.on').nth(1).click();
  await p.locator('.capture-foot button.primary').click();
  await p.waitForTimeout(4500);
  await p.screenshot({ path: path.join(OUT, 'escritorio-04-planilla-13-trabajadores.png') });
  const su = combo(p, 'Suerte');
  await su.locator('input').click();
  await p.waitForTimeout(150);
  await su.locator('.combo-pop').evaluate(e => (e.scrollTop = e.scrollHeight));
  await p.screenshot({ path: path.join(OUT, 'escritorio-05-suertes-inactivas.png') });
  await p.keyboard.press('Escape');
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForSelector('.chip-ok:has-text("Guardada")');
  await p.getByRole('button', { name: 'Editar renglón 12', exact: true }).click();
  await p.waitForSelector('.modal');
  await p.screenshot({ path: path.join(OUT, 'escritorio-06-editar-renglon.png') });
  await p.keyboard.press('Escape');
  await p.getByRole('button', { name: /Vista previa/ }).click();
  await p.waitForFunction(() => document.querySelector('.viewer canvas') && !document.querySelector('.paper-loading'));
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(OUT, 'escritorio-07-vista-previa.png') });
  await p.getByRole('button', { name: 'Cerrar vista previa' }).click();
  // segunda planilla y una anulada para el historial
  await p.getByRole('button', { name: /^Nueva$/ }).click();
  await p.waitForTimeout(200);
  await addGroup(p, [W[4], W[0], W[2]], '02A', '16013', 'Zacateo - Control Manual Malezas', '0.75');
  await pick(p, 'Hacienda', '908', 'AIDOSA');
  await addGroup(p, [W[5], W[11]], '05A', '30017', 'Vigilancia', '1');
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForSelector('.chip-ok:has-text("Guardada")');
  await p.getByRole('button', { name: /Planillas guardadas/ }).click();
  await p.getByRole('button', { name: 'Acciones de A180113' }).click();
  await p.getByRole('menuitem', { name: 'Duplicar' }).click();
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForSelector('.chip-ok:has-text("Guardada")');
  await p.getByRole('button', { name: /Planillas guardadas/ }).click();
  await p.getByRole('button', { name: 'Acciones de A180114' }).click();
  await p.getByRole('menuitem', { name: 'Anular' }).click();
  await p.locator('.modal input').fill('Duplicada por error');
  await p.getByRole('button', { name: 'Anular planilla' }).click();
  await p.waitForTimeout(4500);
  await p.screenshot({ path: path.join(OUT, 'escritorio-08-historial.png') });
  await p.getByRole('button', { name: 'Acciones de A180112' }).click();
  await p.waitForTimeout(150);
  await p.screenshot({ path: path.join(OUT, 'escritorio-09-menu-contextual.png') });
  await p.keyboard.press('Escape');
  await p.mouse.click(10, 880);
  await p.getByRole('button', { name: 'Acciones de A180114' }).click();
  await p.getByRole('menuitem', { name: 'Eliminar' }).click();
  await p.locator('.pin-input input').fill('1234');
  await p.getByRole('button', { name: 'Eliminar definitivamente' }).click();
  await p.waitForSelector('.err');
  await p.screenshot({ path: path.join(OUT, 'escritorio-10-eliminar-pin-incorrecto.png') });
  await p.keyboard.press('Escape');
  await p.getByRole('button', { name: /Catálogos/ }).first().click();
  await p.waitForSelector('.cat-tabs');
  await p.screenshot({ path: path.join(OUT, 'escritorio-11-catalogo-trabajadores.png') });
  await p.getByRole('button', { name: /Labores y servicios/ }).click();
  await p.screenshot({ path: path.join(OUT, 'escritorio-12-catalogo-servicios.png') });
  await p.getByRole('button', { name: /^Suertes/ }).click();
  await p.screenshot({ path: path.join(OUT, 'escritorio-13-catalogo-suertes.png') });
  await p.getByRole('button', { name: /Configuración/ }).click();
  await p.screenshot({ path: path.join(OUT, 'escritorio-14-configuracion.png'), fullPage: true });

  // ---------- Teléfono ----------
  const m = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'es-NI', timezoneId: 'America/Managua' });
  const q = await m.newPage();
  await q.goto(BASE + HASH);
  await q.waitForSelector('.worker');
  await q.waitForTimeout(4500);
  await q.screenshot({ path: path.join(OUT, 'telefono-01-captura.png') });
  await selectWorkers(q, GROUP_A.slice(0, 5));
  await pick(q, 'Suerte', '39');
  await q.locator('input[placeholder="Ej.: Limpieza conductores"]').scrollIntoViewIfNeeded();
  await pick(q, 'Servicio SAP', '21018');
  await q.locator('input[placeholder="Ej.: Limpieza conductores"]').fill('Limpieza conductores');
  await q.locator('input[aria-label="Cantidad"]').fill('1.20');
  await q.waitForTimeout(300);
  await q.screenshot({ path: path.join(OUT, 'telefono-02-captura-campos.png') });
  await q.evaluate(() => window.scrollTo(0, 0));
  await q.screenshot({ path: path.join(OUT, 'telefono-03-seleccion.png') });
  await q.locator('.capture-foot button.primary').click();
  await selectWorkers(q, GROUP_A.slice(5).concat([LAST, ORLANDO]));
  await pick(q, 'Suerte', '40');
  await q.locator('.capture-foot button.primary').click();
  await q.waitForTimeout(300);
  const lab = combo(q, 'Labor');
  await lab.scrollIntoViewIfNeeded();
  await lab.locator('input').click();
  await q.waitForTimeout(200);
  await q.screenshot({ path: path.join(OUT, 'telefono-04-selector-labor.png') });
  await q.keyboard.press('Escape');
  await q.getByRole('tab', { name: /Planilla/ }).click();
  await q.waitForTimeout(4500);
  await q.evaluate(() => window.scrollTo(0, 0));
  await q.screenshot({ path: path.join(OUT, 'telefono-05-planilla.png') });
  await q.locator('.lc-main').nth(2).click();
  await q.waitForSelector('.modal');
  await q.waitForTimeout(250);
  await q.screenshot({ path: path.join(OUT, 'telefono-06-editar-renglon.png') });
  await q.keyboard.press('Escape');
  await q.locator('.mobile-actions button.primary').click();
  await q.waitForSelector('.chip-ok:has-text("Guardada")');
  await q.locator('.mobile-actions button', { hasText: 'Vista previa' }).click();
  await q.waitForFunction(() => document.querySelector('.viewer canvas') && !document.querySelector('.paper-loading'));
  await q.waitForTimeout(300);
  await q.screenshot({ path: path.join(OUT, 'telefono-07-vista-previa.png') });
  await q.getByRole('button', { name: 'Cerrar vista previa' }).click();
  await q.locator('.bottomnav button', { hasText: 'Guardadas' }).click();
  await q.waitForTimeout(4500);
  await q.screenshot({ path: path.join(OUT, 'telefono-08-historial.png') });
  await q.getByRole('button', { name: /Acciones de A/ }).first().click();
  await q.waitForTimeout(150);
  await q.screenshot({ path: path.join(OUT, 'telefono-09-menu.png') });
  await q.getByRole('menuitem', { name: 'Eliminar' }).click();
  await q.waitForTimeout(250);
  await q.screenshot({ path: path.join(OUT, 'telefono-10-eliminar.png') });
  await q.keyboard.press('Escape');
  await q.locator('.bottomnav button', { hasText: 'Catálogos' }).click();
  await q.waitForTimeout(200);
  await q.screenshot({ path: path.join(OUT, 'telefono-11-catalogos.png') });
  await b.close();
  console.log('ok');
})().catch(e => {
  console.error(e);
  process.exit(1);
});
