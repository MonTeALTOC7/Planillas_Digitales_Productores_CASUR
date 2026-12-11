/* Pruebas V0.3.1: integridad de Labor + Servicio SAP + Actividad + UM (captura inicial y editor individual).
 * Solo trabajadores sintéticos. Uso: node tests/codificacion.cjs <url-base> <archivo-enlace> <carpeta-salida> */
const { chromium, devices } = require('playwright');
const { execFileSync } = require('child_process');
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
const sleep = ms => new Promise(r => setTimeout(r, ms));

const combo = (p, scope, label) => p.locator(`${scope} .combo`, { has: p.locator('.field-label', { hasText: new RegExp(`^${label}$`) }) }).first();
// Con el selector abierto, el valor mostrado pasa al «placeholder»; se lee de donde corresponda.
const val = async (p, scope, label) => {
  const c = combo(p, scope, label);
  const i = c.locator('input');
  return (await c.evaluate(e => e.classList.contains('open'))) ? (await i.getAttribute('placeholder')) || '' : i.inputValue();
};
async function choose(p, scope, label, text, optText) {
  const c = combo(p, scope, label);
  await c.locator('input').click();
  await c.locator('input').fill(text);
  await c.locator('.combo-opt', { hasText: optText || text }).first().click();
}
/** Textos de las opciones visibles de un selector (sin escribir nada). */
async function options(p, scope, label, q) {
  const c = combo(p, scope, label);
  await c.locator('input').click();
  if (q) await c.locator('input').fill(q);
  const t = await c.locator('.combo-opt').allInnerTexts();
  await p.keyboard.press('Escape');
  await c.locator('input').blur();
  return t.map(x => x.replace(/\s+/g, ' ').trim());
}
const CAP = '.capture';
const MODAL = '.modal';
const qty = (p, scope) => p.locator(`${scope} input[aria-label="${scope === CAP ? 'Cantidad' : 'Cantidad del renglón'}"]`);
const act = (p, scope) => p.locator(`${scope} .field`, { has: p.locator('label, .field-label', { hasText: /^Nombre de la actividad$/ }) }).locator('input').first();
const chip = (p, scope) => p.locator(`${scope} .unit, ${scope} .field-label:has-text("Cantidad ·")`).first();

const idb = (p, store, fn) =>
  p.evaluate(
    ([store, fn]) =>
      new Promise(res => {
        const rq = indexedDB.open('casur-planillas-v1');
        rq.onsuccess = () => {
          const d = rq.result;
          const t = d.transaction([store], 'readwrite');
          const done = v => ((t.oncomplete = () => (d.close(), res(v))), undefined);
          new Function('t', 'done', fn)(t.objectStore(store), done);
        };
      }),
    [store, fn],
  );
const reports = p => idb(p, 'reports', `const g = t.getAll(); g.onsuccess = () => done(g.result);`);
async function open(b, vp = { width: 1440, height: 900 }, extra = {}) {
  const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1, acceptDownloads: true, ...extra });
  const p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', e => p.errors.push(e.message));
  await p.goto(BASE + HASH);
  await p.waitForSelector('.worker');
  return { ctx, p };
}
async function setBase(p, n = 2) {
  await choose(p, CAP, 'Suerte', '37');
  for (let i = 0; i < n; i++) await p.locator('.worker').nth(i).click();
}
const add = (p, n) => p.getByRole('button', { name: new RegExp(`^Agregar ${n} registros?$`) }).click();
const editRow = async (p, i) => {
  await p.getByRole('button', { name: `Editar renglón ${i + 1}` }).click();
  await p.waitForSelector(MODAL);
};
const rowsText = p => p.locator('.sheet-table tbody tr').allInnerTexts();

(async () => {
  const b = await chromium.launch();

  /* ---------- Captura inicial ---------- */
  let { ctx, p } = await open(b);
  await choose(p, CAP, 'Labor', 'GCO');
  ok('1. GCO completa 21076 + Riego gravedad convencional + HA', (await val(p, CAP, 'Servicio SAP')).startsWith('21076') && (await act(p, CAP).inputValue()) === 'Riego gravedad convencional' && /HA/.test(await p.locator(`${CAP} .unit`).innerText()));
  await p.screenshot({ path: path.join(OUT, 'despues-captura-gco.png') });

  await choose(p, CAP, 'Labor', 'CMN');
  ok('1b. CMN → 16013 · Zacateo - Control Manual Malezas · HA', (await val(p, CAP, 'Servicio SAP')).startsWith('16013') && /Zacateo/.test(await act(p, CAP).inputValue()));
  await choose(p, CAP, 'Labor', 'ZGC');
  ok('1c. ZGC → 21018 · Preparación riego gravedad · D-H', (await val(p, CAP, 'Servicio SAP')).startsWith('21018') && /D-H/.test(await p.locator(`${CAP} .unit`).innerText()));
  await choose(p, CAP, 'Labor', 'CMN');
  await choose(p, CAP, 'Labor', 'GCO');
  ok('2. Cambiar CMN → GCO elimina toda referencia a 16013 y Zacateo (captura)', !(await val(p, CAP, 'Servicio SAP')).includes('16013') && !/Zacateo/.test(await act(p, CAP).inputValue()) && (await val(p, CAP, 'Servicio SAP')).startsWith('21076'));

  await choose(p, CAP, 'Labor', 'MAN');
  const man = await options(p, CAP, 'Servicio SAP');
  ok('3. MAN muestra únicamente sus tres servicios (12001 D-H, 12005 QQ, 12007 HA)', man.length === 3 && man.some(t => /12001/.test(t) && /D-H/.test(t)) && man.some(t => /12005/.test(t) && /QQ/.test(t)) && man.some(t => /12007/.test(t) && /HA/.test(t)), man.join(' | '));
  ok('6. Labor con varios servicios: limpia SAP, descripción y UM anteriores', (await val(p, CAP, 'Servicio SAP')) === '' && (await act(p, CAP).inputValue()) === '' && /UM/.test(await p.locator(`${CAP} .unit`).innerText()));
  await p.screenshot({ path: path.join(OUT, 'despues-captura-man.png') });
  await combo(p, CAP, 'Servicio SAP').locator('input').click();
  await p.screenshot({ path: path.join(OUT, 'despues-captura-man-abierto.png') });
  await p.keyboard.press('Escape');
  await p.locator('body').click({ position: { x: 5, y: 5 } });

  await choose(p, CAP, 'Labor', 'ALR');
  const alr = await options(p, CAP, 'Servicio SAP');
  ok('4. ALR diferencia 19074 MJO y 19074 PAQ', alr.length === 2 && alr.some(t => /MJO/.test(t)) && alr.some(t => /PAQ/.test(t)), alr.join(' | '));
  ok('4b. ALR no selecciona arbitrariamente la primera coincidencia', (await val(p, CAP, 'Servicio SAP')) === '');
  await p.screenshot({ path: path.join(OUT, 'despues-captura-alr.png') });

  // Búsqueda directa por SAP sin labor
  await combo(p, CAP, 'Labor').locator('.combo-clear').click();
  const s17 = await options(p, CAP, 'Servicio SAP', '17009');
  ok('5. Buscar SAP 17009 sin labor diferencia CQM y CQP (con UM)', s17.length === 2 && s17.some(t => /CQM/.test(t)) && s17.some(t => /CQP/.test(t)) && s17.every(t => /D-H/.test(t)), s17.join(' | '));
  const c17 = combo(p, CAP, 'Servicio SAP');
  await c17.locator('input').click();
  await c17.locator('input').fill('17009');
  await c17.locator('.combo-opt', { hasText: 'CQP' }).first().click();
  ok('5b. Elegir CQP·17009 completa labor CQP, descripción y UM', (await val(p, CAP, 'Labor')).startsWith('CQP') && /Mezclero/.test(await act(p, CAP).inputValue()) && /D-H/.test(await p.locator(`${CAP} .unit`).innerText()), (await val(p, CAP, 'Labor')) + ' / ' + (await act(p, CAP).inputValue()) + ' / ' + (await p.locator(`${CAP} .unit`).innerText()));
  // Con labor: limitar + opción explícita para limpiar labor
  const wlab = await options(p, CAP, 'Servicio SAP');
  ok('5c. Con labor seleccionada solo se listan sus servicios (CQP: 2, sin servicios de otras labores)', wlab.length === 2 && wlab.every(t => !/12001|19074|32019/.test(t)), wlab.join(' | '));
  await combo(p, CAP, 'Servicio SAP').locator('input').click();
  ok('5d. Hay opción explícita «Limpiar labor y buscar en todos los servicios»', (await p.locator(`${CAP} .combo-footer button`).count()) === 1);
  await p.locator(`${CAP} .combo-footer button`).click();
  ok('5e. Tras limpiar la labor se consultan todos los servicios', (await val(p, CAP, 'Labor')) === '');
  await p.keyboard.press('Escape');
  // La «×» del selector debe limpiar también cuando la labor elegida está al final de la lista (antes se perdía el clic)
  await choose(p, CAP, 'Labor', 'ZGC');
  await combo(p, CAP, 'Labor').locator('.combo-clear').click();
  await p.keyboard.press('Escape');
  ok('5f. La × de Labor limpia aunque la labor esté al final de la lista (ZGC)', (await combo(p, CAP, 'Labor').locator('input').inputValue()) === '' && (await val(p, CAP, 'Servicio SAP')) === '');
  await ctx.close();

  /* ---------- Unidades y cantidades (captura) ---------- */
  ({ ctx, p } = await open(b));
  await choose(p, CAP, 'Labor', 'GCO'); // HA
  await qty(p, CAP).fill('0.60');
  await choose(p, CAP, 'Labor', 'ZGC'); // D-H
  ok('7. Cambiar de UM (HA → D-H) limpia la cantidad', (await qty(p, CAP).inputValue()) === '');
  ok('7b. Al cambiar de UM se enfoca la cantidad', await p.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Cantidad', null, { timeout: 2000 }).then(() => true, () => false));
  await choose(p, CAP, 'Labor', 'MAN');
  await choose(p, CAP, 'Servicio SAP', '12007'); // HA
  await qty(p, CAP).fill('1.25');
  await choose(p, CAP, 'Servicio SAP', '12001'); // D-H
  ok('7c. Cambiar de servicio con UM distinta (HA → D-H) limpia la cantidad', (await qty(p, CAP).inputValue()) === '');
  await choose(p, CAP, 'Servicio SAP', '12007'); // HA
  await qty(p, CAP).fill('0.60');
  await choose(p, CAP, 'Labor', 'CMN'); // HA, servicio único
  ok('8. Cambiar de servicio con la misma UM (HA) conserva la cantidad', (await qty(p, CAP).inputValue()) === '0.60');
  await qty(p, CAP).focus();
  ok('8b. La cantidad conservada se selecciona completa al enfocar', await p.evaluate(() => { const i = document.activeElement; return i.selectionStart === 0 && i.selectionEnd === i.value.length; }));

  // Descripción
  await choose(p, CAP, 'Labor', 'ZGC');
  await act(p, CAP).fill('Limpieza conductores');
  ok('9. Personalizar la descripción no cambia labor, SAP ni UM', (await val(p, CAP, 'Labor')).startsWith('ZGC') && (await val(p, CAP, 'Servicio SAP')).startsWith('21018') && /D-H/.test(await p.locator(`${CAP} .unit`).innerText()));
  ok('9b. Se ofrece «Restaurar nombre oficial»', (await p.locator(`${CAP} .custom-hint button`, { hasText: 'Restaurar nombre oficial' }).count()) === 1);
  await p.locator(`${CAP} .custom-hint button`, { hasText: 'Restaurar nombre oficial' }).click();
  ok('9c. Restaurar nombre oficial recupera «Preparación riego gravedad»', (await act(p, CAP).inputValue()) === 'Preparación riego gravedad');
  await act(p, CAP).fill('Canalero/Fiscal');
  await choose(p, CAP, 'Labor', 'GCO');
  ok('10. Cambiar de servicio sustituye la descripción por el nombre oficial del nuevo servicio', (await act(p, CAP).inputValue()) === 'Riego gravedad convencional');
  ok('10b. La descripción desplazada puede recuperarse', (await p.locator(`${CAP} .custom-hint button`, { hasText: /Recuperar/ }).count()) === 1);
  await p.locator(`${CAP} .custom-hint button`, { hasText: /Recuperar/ }).click();
  ok('10c. Recuperar devuelve «Canalero/Fiscal» sin tocar la codificación', (await act(p, CAP).inputValue()) === 'Canalero/Fiscal' && (await val(p, CAP, 'Servicio SAP')).startsWith('21076'));
  await ctx.close();

  /* ---------- Editor individual: misma lógica ---------- */
  ({ ctx, p } = await open(b));
  await setBase(p, 3);
  await choose(p, CAP, 'Labor', 'CMN');
  await qty(p, CAP).fill('0.60');
  await add(p, 3);
  const before = await reports(p);
  await editRow(p, 0);
  await p.screenshot({ path: path.join(OUT, 'despues-editor-cmn.png') });
  ok('12. El editor muestra CMN · 16013 · Zacateo · HA · 0.60 (caso real)', (await val(p, MODAL, 'Labor')).startsWith('CMN') && (await val(p, MODAL, 'Servicio SAP')).startsWith('16013') && (await act(p, MODAL).inputValue()).startsWith('Zacateo') && (await qty(p, MODAL).inputValue()) === '0.60');
  await choose(p, MODAL, 'Labor', 'GCO');
  ok('12b. Editor: CMN → GCO completa 21076, Riego gravedad convencional y HA; elimina 16013', (await val(p, MODAL, 'Servicio SAP')).startsWith('21076') && (await act(p, MODAL).inputValue()) === 'Riego gravedad convencional' && !(await p.locator(MODAL).innerText()).includes('16013') && (await qty(p, MODAL).inputValue()) === '0.60');
  await p.screenshot({ path: path.join(OUT, 'despues-editor-gco.png') });
  await choose(p, MODAL, 'Labor', 'MAN');
  const manM = await options(p, MODAL, 'Servicio SAP');
  ok('12c. Editor: MAN muestra solo sus 3 servicios, limpia servicio y descripción y conserva la cantidad temporalmente (UM pendiente)', manM.length === 3 && (await val(p, MODAL, 'Servicio SAP')) === '' && (await act(p, MODAL).inputValue()) === '' && (await qty(p, MODAL).inputValue()) === '0.60', manM.join(' | '));
  await combo(p, MODAL, 'Servicio SAP').locator('input').click();
  await p.screenshot({ path: path.join(OUT, 'despues-editor-man-abierto.png') });
  const popBox = await p.locator(`${MODAL} .combo-pop`).boundingBox();
  const modalBox = await p.locator('.modal').first().boundingBox();
  ok('12d. El desplegable SAP del modal cabe en pantalla y no desplaza el modal', popBox && popBox.y + popBox.height <= 900 && popBox.height <= 300 && modalBox.y >= 0, JSON.stringify(popBox));
  await p.locator(`${MODAL} .combo-opt`, { hasText: '12005' }).click(); // QQ
  ok('12e. Editor: servicio con UM distinta (HA → QQ) limpia la cantidad y enfoca el campo', (await qty(p, MODAL).inputValue()) === '' && (await p.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Cantidad del renglón', null, { timeout: 2000 }).then(() => true, () => false)));
  await qty(p, MODAL).fill('3');
  await choose(p, MODAL, 'Servicio SAP', '12007');
  await qty(p, MODAL).fill('0.75');
  await choose(p, MODAL, 'Labor', 'CMN');
  ok('12f. Editor: misma UM (HA → HA) conserva la cantidad', (await qty(p, MODAL).inputValue()) === '0.75');
  await act(p, MODAL).fill('Control manual lote 2');
  ok('12g. Editor: editar la descripción no cambia labor, SAP ni UM', (await val(p, MODAL, 'Servicio SAP')).startsWith('16013') && (await val(p, MODAL, 'Labor')).startsWith('CMN'));
  await choose(p, MODAL, 'Labor', 'ZGC');
  ok('12h. Editor: cambiar de servicio restablece la descripción oficial', (await act(p, MODAL).inputValue()) === 'Preparación riego gravedad');
  await p.getByRole('button', { name: 'Cancelar' }).click();
  const afterCancel = await reports(p);
  const rows = await rowsText(p);
  ok('13. Cancelar el modal deja intacto el renglón original', rows[0].includes('16013') || rows[0].includes('CMN') || rows[0].includes('Zacateo'), rows[0].replace(/\s+/g, ' '));
  ok('13b. Nada se guardó al cancelar', JSON.stringify(before) === JSON.stringify(afterCancel));

  // Aplicar cambio válido: solo cambia ese renglón
  await editRow(p, 0);
  await choose(p, MODAL, 'Labor', 'GCO');
  await p.getByRole('button', { name: 'Aplicar' }).click();
  await p.waitForSelector(MODAL, { state: 'detached' });
  const rr = await rowsText(p);
  ok('14. Editar un renglón no cambia a los demás trabajadores', /GCO/.test(rr[0]) && /21076/.test(rr[0]) && rr.slice(1).every(t => /CMN/.test(t) && /16013/.test(t) && !/21076/.test(t)), rr.map(t => t.replace(/\s+/g, ' ').slice(0, 80)).join(' || '));

  // 12. Captura y editor equivalentes: misma secuencia → mismo resultado (ZGC/MAN/ALR)
  const seq = async (scope, setup) => {
    await setup();
    const out = [];
    for (const lab of ['GCO', 'ZGC', 'MAN', 'ALR']) {
      await choose(p, scope, 'Labor', lab);
      out.push([lab, await val(p, scope, 'Servicio SAP'), await act(p, scope).inputValue()].join('|'));
    }
    return out.join(' ; ');
  };
  const capSeq = await seq(CAP, async () => { await choose(p, CAP, 'Labor', 'CMN'); });
  await editRow(p, 1);
  const edSeq = await seq(MODAL, async () => { await choose(p, MODAL, 'Labor', 'CMN'); });
  ok('12i. La captura inicial y el editor se comportan igual (mismas secuencias de labores)', capSeq === edSeq, `${capSeq} | ${edSeq}`);
  await p.getByRole('button', { name: 'Cancelar' }).click();
  await ctx.close();

  /* ---------- Bloqueo, histórico, inactivos, preferencias antiguas ---------- */
  ({ ctx, p } = await open(b));
  await setBase(p, 2);
  await choose(p, CAP, 'Labor', 'GCO');
  await qty(p, CAP).fill('1');
  await add(p, 2);
  // Línea con combinación inexistente: inyectada en el borrador (simula datos corruptos / importados)
  await p.evaluate(() => localStorage.removeItem('casur.capture.v2'));
  await p.waitForTimeout(900); // el borrador se persiste con un breve retraso
  const draft = await idb(p, 'settings', `const g = t.get('draft'); g.onsuccess = () => done(g.result);`);
  ok('11-pre. Borrador con 2 renglones GCO', draft?.value?.draft?.lines?.length === 2);
  draft.value.draft.lines[0].sap = '99999'; // GCO + 99999 + HA no existe
  await idb(p, 'settings', `t.put(${JSON.stringify(draft)}); done(1);`);
  await p.reload();
  await p.waitForSelector('.worker');
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForSelector('.toast:has-text("no existe en el catálogo")', { timeout: 5000 }).catch(() => {});
  ok('11. Se bloquea guardar una combinación Labor + SAP + UM inexistente', (await reports(p)).length === 0 && (await p.locator('.toast', { hasText: /no existe en el catálogo/ }).count()) >= 1);
  // Editor: una combinación inexistente que NO se modificó se conserva en el modal, pero el guardado sigue bloqueado
  await editRow(p, 0);
  await p.getByRole('button', { name: 'Aplicar' }).click();
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForTimeout(500);
  ok('11b. Aplicar sin tocar la codificación no la «corrige» en silencio y Guardar sigue bloqueado', (await reports(p)).length === 0 && (await p.locator('.toast', { hasText: /no existe en el catálogo/ }).count()) >= 1);
  await editRow(p, 0);
  await choose(p, MODAL, 'Labor', 'GCO');
  await p.getByRole('button', { name: 'Aplicar' }).click();
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForSelector('.chip-ok:has-text("Guardada")');
  ok('11c. Al elegir un servicio vigente (GCO 21076 HA) la planilla se guarda', (await reports(p)).length === 1);
  await ctx.close();

  // Históricos: servicio inactivo/inexistente en planilla guardada
  ({ ctx, p } = await open(b));
  const mk = (n, sap, unit, labor = 'GCO', activity = 'Descripción histórica') => ({ number: n, date: '2026-12-01', author: 'Carlos Tijerino', authorCode: '6137', status: 'vigente', createdAt: 1, updatedAt: 1, lines: [{ uid: 'h' + n, worker: { code: '2-090101', shortCode: '90101', name: 'ANA ALFA', fullName: 'ANA ALFA' }, farm: '993', lot: '37', labor, sap, unit, activity, quantity: '1.00' }] });
  await idb(p, 'reports', `t.add(${JSON.stringify(mk('A179990', '88888', 'HA'))}); done(1);`); // servicio inexistente
  await idb(p, 'reports', `t.add(${JSON.stringify(mk('A179991', '12007', 'HA', 'MAN', 'Fertilización histórica'))}); done(1);`); // se inactivará
  await idb(p, 'services', `const g = t.get(['MAN','12007','HA']); g.onsuccess = () => { t.put({ ...g.result, active: false }); done(1); };`);
  const histBefore = JSON.stringify((await reports(p)).map(({ id, ...r }) => r));
  await p.reload();
  await p.waitForSelector('.worker');
  ok('15. Servicio inactivo (MAN 12007) no aparece para nuevas capturas', !(await (async () => { await choose(p, CAP, 'Labor', 'MAN'); return (await options(p, CAP, 'Servicio SAP')).some(t => /12007/.test(t)); })()));
  const mv = await options(p, CAP, 'Servicio SAP');
  ok('15b. MAN queda con 2 servicios activos', mv.length === 2, mv.join(' | '));
  await p.getByRole('button', { name: /Planillas guardadas/ }).click();
  await p.getByRole('button', { name: 'Acciones de A179991' }).click();
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('menuitem', { name: 'Exportar Excel' }).click()]);
  ok('17. Planilla histórica (servicio inactivo) se exporta sin modificaciones', dl.suggestedFilename().endsWith('.xlsx'));
  const [dl2] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar PDF A179990' }).click()]);
  ok('17b. Planilla histórica (servicio inexistente) se exporta a PDF', dl2.suggestedFilename().endsWith('.pdf'));
  ok('17c. Los registros históricos permanecen intactos', JSON.stringify((await reports(p)).map(({ id, ...r }) => r)) === histBefore);
  // Editar un histórico: cantidad sí (codificación sin cambios), codificación nueva exige vigente
  await p.getByRole('button', { name: 'Acciones de A179991' }).click();
  await p.getByRole('menuitem', { name: 'Editar' }).click().catch(() => {});
  await p.waitForSelector('.sheet-table tbody tr');
  await editRow(p, 0);
  ok('17d. El editor identifica la codificación como histórica', (await p.locator(`${MODAL} .hist-note`).count()) === 1);
  await qty(p, MODAL).fill('2');
  await p.getByRole('button', { name: 'Aplicar' }).click();
  ok('17e. Se puede corregir la cantidad de un histórico sin cambiar su codificación', (await p.locator(MODAL).count()) === 0);
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForSelector('.toast');
  const stored = (await reports(p)).find(r => r.number === 'A179991');
  ok('17f. Guardar conserva el histórico (MAN 12007 HA) tal cual, con la cantidad corregida', stored.lines[0].sap === '12007' && stored.lines[0].labor === 'MAN' && stored.lines[0].quantity === '2.00', JSON.stringify(stored.lines[0]));
  await editRow(p, 0);
  await choose(p, MODAL, 'Labor', 'ZGC');
  await p.getByRole('button', { name: 'Aplicar' }).click(); // la UM cambió (HA → D-H): la cantidad quedó vacía y se exige una nueva
  ok('17g0. Cambiar la UM de un histórico exige digitar una nueva cantidad', (await p.locator(MODAL).count()) === 1);
  await qty(p, MODAL).fill('1');
  await p.getByRole('button', { name: 'Aplicar' }).click();
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForTimeout(600);
  ok('17g. Al modificar la codificación se exige un servicio vigente (ZGC 21018 sí es válido)', (await reports(p)).find(r => r.number === 'A179991').lines[0].sap === '21018');
  await ctx.close();

  /* ---------- V0.3.1 (revisión): cantidad pendiente de UM y excepción histórica por renglón ---------- */
  ({ ctx, p } = await open(b));
  await choose(p, CAP, 'Labor', 'GCO'); // HA
  await qty(p, CAP).fill('0.60');
  await choose(p, CAP, 'Labor', 'MAN'); // varios servicios: UM pendiente
  ok('21. Labor con varios servicios: la cantidad se conserva temporalmente hasta elegir servicio', (await qty(p, CAP).inputValue()) === '0.60' && (await val(p, CAP, 'Servicio SAP')) === '');
  await choose(p, CAP, 'Servicio SAP', '12007'); // HA = UM anterior
  ok('21b. UM definitiva coincide (HA): se conserva la cantidad', (await qty(p, CAP).inputValue()) === '0.60');
  await choose(p, CAP, 'Labor', 'GCO');
  await choose(p, CAP, 'Labor', 'MAN');
  await choose(p, CAP, 'Servicio SAP', '12005'); // QQ ≠ HA
  ok('21c. UM definitiva distinta (QQ): se limpia la cantidad y se enfoca el campo', (await qty(p, CAP).inputValue()) === '' && (await p.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Cantidad', null, { timeout: 2000 }).then(() => true, () => false)));
  await choose(p, CAP, 'Labor', 'GCO');
  await qty(p, CAP).fill('0.60');
  await choose(p, CAP, 'Labor', 'MAN');
  await choose(p, CAP, 'Labor', 'ALR'); // otra labor con varios servicios: la UM original (HA) sigue siendo la referencia
  await choose(p, CAP, 'Servicio SAP', '19074', 'MJO');
  ok('21d. Pasar por varias labores pendientes no reutiliza una cantidad de otra UM (HA → MJO)', (await qty(p, CAP).inputValue()) === '');
  await choose(p, CAP, 'Labor', 'GCO');
  await qty(p, CAP).fill('0.60');
  await choose(p, CAP, 'Labor', 'MAN');
  await qty(p, CAP).fill('3');
  await choose(p, CAP, 'Servicio SAP', '12005');
  ok('21e. Una cantidad digitada mientras la UM está pendiente se conserva al elegir el servicio', (await qty(p, CAP).inputValue()) === '3');
  await ctx.close();

  // Editor individual: mismo comportamiento
  ({ ctx, p } = await open(b));
  await setBase(p, 1);
  await choose(p, CAP, 'Labor', 'GCO');
  await qty(p, CAP).fill('0.60');
  await add(p, 1);
  await editRow(p, 0);
  await choose(p, MODAL, 'Labor', 'MAN');
  ok('22. Editor: labor con varios servicios conserva temporalmente la cantidad', (await qty(p, MODAL).inputValue()) === '0.60');
  await choose(p, MODAL, 'Servicio SAP', '12007');
  ok('22b. Editor: UM definitiva igual (HA) conserva la cantidad', (await qty(p, MODAL).inputValue()) === '0.60');
  await choose(p, MODAL, 'Labor', 'GCO');
  await choose(p, MODAL, 'Labor', 'MAN');
  await choose(p, MODAL, 'Servicio SAP', '12005');
  ok('22c. Editor: UM definitiva distinta (QQ) limpia la cantidad', (await qty(p, MODAL).inputValue()) === '');
  await p.getByRole('button', { name: 'Cancelar' }).click();
  await ctx.close();

  // Excepción histórica: por renglón original (UID + Labor|SAP|UM)
  for (const [num, uid, tag] of [['A179981', 'hist-uid-1', 'con UID'], ['A179982', undefined, 'sin UID (registro antiguo)']]) {
    ({ ctx, p } = await open(b));
    const rec = { number: num, date: '2026-12-01', author: 'Carlos Tijerino', authorCode: '6137', status: 'vigente', createdAt: 1, updatedAt: 1, lines: [{ ...(uid ? { uid } : {}), worker: { code: '2-090101', shortCode: '90101', name: 'ANA ALFA', fullName: 'ANA ALFA' }, farm: '993', lot: '37', labor: 'MAN', sap: '12007', unit: 'HA', activity: 'Histórica', quantity: '1.00' }] };
    await idb(p, 'reports', `t.add(${JSON.stringify(rec)}); done(1);`);
    await idb(p, 'services', `const g = t.get(['MAN','12007','HA']); g.onsuccess = () => { t.put({ ...g.result, active: false }); done(1); };`);
    await p.reload();
    await p.waitForSelector('.worker');
    await p.getByRole('button', { name: /Planillas guardadas/ }).click();
    await p.getByRole('button', { name: `Acciones de ${num}` }).click();
    await p.getByRole('menuitem', { name: 'Editar' }).click();
    await p.waitForSelector('.sheet-table tbody tr');
    await editRow(p, 0);
    await qty(p, MODAL).fill('2');
    await p.getByRole('button', { name: 'Aplicar' }).click();
    await p.getByRole('button', { name: /^Guardar$/ }).click();
    await p.waitForTimeout(700);
    const st1 = (await reports(p)).find(r => r.number === num);
    ok(`23. ${tag}: el renglón histórico original se conserva (MAN 12007 HA) al guardar`, st1.lines.length === 1 && st1.lines[0].sap === '12007' && st1.lines[0].quantity === '2.00');
    await editRow(p, 0);
    await p.getByRole('button', { name: 'Duplicar', exact: true }).click();
    await p.waitForSelector(MODAL, { state: 'detached' });
    ok(`23b. ${tag}: duplicar el histórico crea un segundo renglón en el borrador`, (await p.locator('.sheet-table tbody tr').count()) === 2);
    await p.getByRole('button', { name: /^Guardar$/ }).click();
    await p.waitForSelector('.toast:has-text("inactivo")', { timeout: 5000 }).catch(() => {});
    const st2 = (await reports(p)).find(r => r.number === num);
    ok(`23c. ${tag}: el duplicado NO se guarda (servicio inactivo); la planilla sigue con 1 renglón`, st2.lines.length === 1 && (await p.locator('.toast', { hasText: /Renglón 2: el servicio MAN · 12007 · HA está inactivo/ }).count()) >= 1);
    await ctx.close();
  }

  // 16. Preferencias antiguas
  ({ ctx, p } = await open(b));
  await p.evaluate(() => localStorage.setItem('casur.capture.v2', JSON.stringify({ farm: '993', lot: '37', labor: 'GCO', service: 'CMN|16013|HA', activity: 'Zacateo - Control Manual Malezas', quantity: '0.60' })));
  await p.reload();
  await p.waitForSelector('.worker');
  const l16 = await val(p, CAP, 'Labor'), s16 = await val(p, CAP, 'Servicio SAP');
  ok('16. Restaurar preferencias antiguas (labor GCO + servicio CMN) no deja una combinación incompatible', (l16.startsWith('CMN') && s16.startsWith('16013')) || (l16.startsWith('GCO') && !s16.startsWith('16013')), `${l16} | ${s16}`);
  await p.evaluate(() => localStorage.setItem('casur.capture.v2', JSON.stringify({ farm: '993', lot: '37', labor: 'ZZZ', service: 'ZZZ|1|HA', activity: 'x', quantity: '5' })));
  await p.reload();
  await p.waitForSelector('.worker');
  ok('16b. Preferencia con servicio inexistente: se limpian labor, servicio, descripción y cantidad', (await val(p, CAP, 'Labor')) === '' && (await val(p, CAP, 'Servicio SAP')) === '' && (await act(p, CAP).inputValue()) === '');
  await ctx.close();

  /* ---------- Salidas: PDF / Excel / PNG con la codificación correcta ---------- */
  ({ ctx, p } = await open(b));
  await setBase(p, 1);
  await choose(p, CAP, 'Labor', 'ZGC');
  await qty(p, CAP).fill('1.50');
  await act(p, CAP).fill('Canalero/Fiscal');
  await add(p, 1);
  await p.locator('.worker').nth(1).click();
  await choose(p, CAP, 'Labor', 'MAN');
  await choose(p, CAP, 'Servicio SAP', '12005');
  await qty(p, CAP).fill('4');
  await add(p, 1);
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForSelector('.chip-ok:has-text("Guardada")');
  const num = (await p.locator('.doc-number').first().innerText()).trim();
  const [pdfD] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: /Descargar PDF/ }).first().click()]);
  const pdf = path.join(OUT, 'codificacion.pdf');
  await pdfD.saveAs(pdf);
  const txt = execFileSync('pdftotext', ['-layout', pdf, '-'], { encoding: 'utf8' });
  ok('18. PDF: ZGC 21018 «Canalero/Fiscal» 1.50 y MAN 12005 «Carga o descarga fertilizante» 4.00', /Canalero\/Fiscal/.test(txt) && /21018/.test(txt) && /Carga o descarga fertilizante/.test(txt) && /12005/.test(txt) && /1\.50/.test(txt) && /4\.00/.test(txt));
  const [pngD] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'PNG' }).first().click()]);
  const png = path.join(OUT, 'codificacion.png');
  await pngD.saveAs(png);
  const buf = fs.readFileSync(png);
  ok('18b. PNG 2640×2040 generado del mismo PDF', buf.readUInt32BE(16) === 2640 && buf.readUInt32BE(20) === 2040);
  const [xD] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Excel' }).first().click()]);
  const xls = path.join(OUT, 'codificacion.xlsx');
  await xD.saveAs(xls);
  const xml = execFileSync('unzip', ['-p', xls, 'xl/sharedStrings.xml'], { encoding: 'utf8' }) + execFileSync('unzip', ['-p', xls, 'xl/worksheets/sheet1.xml'], { encoding: 'utf8' });
  ok('18c. Excel: codificación y descripciones correctas', /Canalero\/Fiscal/.test(xml) && /21018/.test(xml) && /12005/.test(xml) && /Carga o descarga fertilizante/.test(xml));
  const saved = (await reports(p)).find(r => r.number === num);
  ok('18d. Registro guardado: Labor + SAP + UM coherentes', saved.lines[0].labor === 'ZGC' && saved.lines[0].unit === 'D-H' && saved.lines[1].labor === 'MAN' && saved.lines[1].unit === 'QQ');
  await ctx.close();

  /* ---------- Teléfono ---------- */
  const ph = devices['Pixel 7'];
  ({ ctx, p } = await open(b, undefined, { ...ph, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 }));
  await choose(p, CAP, 'Labor', 'GCO');
  ok('19. Teléfono: GCO completa 21076 + HA', (await val(p, CAP, 'Servicio SAP')).startsWith('21076'));
  await choose(p, CAP, 'Labor', 'MAN');
  await combo(p, CAP, 'Servicio SAP').locator('input').click();
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(OUT, 'despues-telefono-man.png') });
  const opts = p.locator(`${CAP} .combo-opt`);
  const hs = await opts.evaluateAll(els => els.map(e => e.getBoundingClientRect().height));
  ok('19b. Teléfono: opciones táctiles ≥ 40 px y compactas (≤ 3 líneas)', hs.length === 3 && hs.every(h => h >= 40 && h <= 96), hs.join(','));
  const overflowX = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  ok('19c. Teléfono: sin desplazamiento horizontal', !overflowX);
  await p.keyboard.press('Escape');
  ok('Sin errores de página (teléfono)', p.errors.length === 0, p.errors.slice(0, 2).join(' | '));
  await ctx.close();

  /* ---------- Sin conexión ---------- */
  ({ ctx, p } = await open(b, undefined, { serviceWorkers: 'allow' }));
  await p.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 30000 }).catch(() => p.reload());
  await p.reload();
  await p.waitForSelector('.worker');
  await ctx.setOffline(true);
  await p.reload();
  await p.waitForSelector('.worker', { timeout: 20000 });
  await choose(p, CAP, 'Labor', 'ALR');
  const offAlr = await options(p, CAP, 'Servicio SAP');
  ok('20. Sin conexión: selectores dependientes funcionan (ALR → MJO/PAQ)', offAlr.length === 2);
  await choose(p, CAP, 'Labor', 'GCO');
  ok('20b. Sin conexión: GCO completa 21076', (await val(p, CAP, 'Servicio SAP')).startsWith('21076'));
  await ctx.setOffline(false);
  await ctx.close();

  /* ---------- Integridad del catálogo ---------- */
  const svc = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/data/servicios.json'), 'utf8'));
  const keys = svc.map(s => `${s.labor}|${s.sap}|${s.unit}`);
  ok('Catálogo: 29 servicios íntegros con identidad Labor + SAP + UM única', svc.length === 29 && new Set(keys).size === 29);

  await b.close();
  fs.writeFileSync(path.join(OUT, 'resultados-codificacion.json'), JSON.stringify(results, null, 1));
  const f = results.filter(r => !r.pass).length;
  console.log(`\n${results.length - f}/${results.length} pruebas de codificación superadas`);
  process.exit(f ? 1 : 0);
})().catch(e => (console.error('ERROR', e), process.exit(1)));
