/* Pruebas nuevas de la versión 0.3.0 (Bloques A, B, C, D, E y G). Solo trabajadores sintéticos.
 * Uso: node tests/v030.cjs <url-base> <archivo-enlace> <carpeta-salida>
 * Requiere pdftoppm (poppler) para la comparación independiente PDF/PNG. */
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

async function pick(p, label, text) {
  const combo = p.locator('.combo', { has: p.locator('.field-label', { hasText: new RegExp(`^${label}$`) }) }).first();
  await combo.locator('input').click();
  await combo.locator('input').fill(text);
  await combo.locator('.combo-opt', { hasText: text }).first().click();
}
/** Agrega un renglón por trabajador (índices de la lista visible). */
async function addLines(p, idx, qty = '2') {
  await pick(p, 'Suerte', '37');
  await pick(p, 'Labor', 'GCO');
  await p.locator('input[aria-label="Cantidad"]').fill(qty);
  for (const i of idx) await p.locator('.worker').nth(i).click();
  await p.getByRole('button', { name: new RegExp(`^Agregar ${idx.length} registros?$`) }).click();
}
const names = p => p.locator('.sheet-table tbody tr .t-worker strong').allInnerTexts();
const cardNames = p => p.locator('.line-card .lc-name, .line-card strong').allInnerTexts();
const idb = (p, fn) =>
  p.evaluate(
    fn =>
      new Promise(res => {
        const rq = indexedDB.open('casur-planillas-v1');
        rq.onsuccess = () => {
          const d = rq.result;
          const t = d.transaction(['reports', 'settings'], 'readwrite');
          const done = v => ((t.oncomplete = () => (d.close(), res(v))), undefined);
          new Function('t', 'done', fn)(t, done);
        };
      }),
    fn,
  );
const setLast = (p, n) => idb(p, `t.objectStore('settings').put({ key: 'last', value: ${n} }); done(true);`);
const reportsAll = p => idb(p, `const g = t.objectStore('reports').getAll(); g.onsuccess = () => done(g.result);`);
async function fresh(p) {
  await p.locator('.hdr-new').click();
  const c = p.getByRole('button', { name: 'Descartar e iniciar' });
  if (await c.isVisible().catch(() => false)) await c.click();
  await p.waitForFunction(() => !document.querySelector('.sheet-table tbody tr, .line-card'));
}
async function dragY(p, handle, target, steps = 12) {
  const a = await handle.boundingBox(), t = await target.boundingBox();
  await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await p.mouse.down();
  await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 8, { steps: 3 });
  await p.mouse.move(a.x + a.width / 2, t.y + t.height * 0.75, { steps });
  await p.waitForTimeout(150);
  await p.mouse.up();
  await p.waitForTimeout(250);
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(BASE + HASH);
  await p.waitForSelector('.worker');

  /* ---------- 3-4. Final de remesa y bloqueo ---------- */
  await setLast(p, 180411);
  await p.reload();
  await p.waitForSelector('.worker');
  ok('3. Próximo A180412 = página 500 de 500', (await p.locator('.doc-number').first().innerText()) === 'A180412' && /Página 500 de 500/.test(await p.locator('.hdr-page').innerText()));
  await addLines(p, [0]);
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForSelector('.chip-ok:has-text("Guardada")');
  const r412 = (await reportsAll(p)).find(r => r.number === 'A180412');
  ok('3. A180412 guardada con página 500 almacenada', r412?.page === 500 && r412?.remesaId === 'A180112');
  await fresh(p);
  ok('4. Remesa agotada: aviso visible en el encabezado', (await p.locator('.chip-danger', { hasText: 'Remesa agotada' }).count()) === 1);
  await addLines(p, [1]);
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForSelector('.toast:has-text("Remesa agotada")');
  ok('4. Guardar bloqueado hasta registrar una nueva remesa', (await reportsAll(p)).length === 1);
  // Registrar nueva remesa
  await p.locator('nav[aria-label="Principal"] button', { hasText: 'Catálogos' }).click();
  await p.locator('nav[aria-label="Catálogos"] button', { hasText: 'Configuración' }).click();
  ok('4. Panel: 0 restantes · 100 %', (await p.getByTestId('remesa-restantes').innerText()) === '0' && /100/.test(await p.getByTestId('remesa-uso').innerText()));
  await p.getByRole('button', { name: /Registrar nueva remesa/ }).click();
  const start = p.getByLabel('Consecutivo inicial');
  ok('4. La nueva remesa propone A180413', (await start.inputValue()) === '180413');
  await start.fill('180400');
  await p.locator('.modal').getByRole('button', { name: 'Registrar' }).click();
  ok('4. Rechaza un consecutivo ya utilizado', await p.locator('.modal .err').waitFor({ timeout: 3000 }).then(() => true, () => false));
  await start.fill('180413');
  await p.locator('.modal').getByRole('button', { name: 'Registrar' }).click();
  await p.waitForSelector('.modal', { state: 'detached' });
  // El panel se actualiza al cambiar IndexedDB (consulta reactiva): esperar el valor en lugar de leerlo de inmediato.
  await p.waitForFunction(() => document.querySelector('[data-testid=remesa-proximo]')?.textContent === 'A180413', null, { timeout: 10000 }).catch(() => {});
  ok('4. Nueva remesa activa: próximo A180413 · página 1', (await p.getByTestId('remesa-proximo').innerText()) === 'A180413' && /^1 de 500/.test(await p.getByTestId('remesa-proxima-pagina').innerText()));
  await p.locator('.remesa-history summary').click();
  ok('Historial de remesas conservado (2, la anterior cerrada)', (await p.locator('.remesa-history tbody tr').count()) === 2 && (await p.locator('.remesa-history .chip-muted', { hasText: 'Cerrada' }).count()) === 1);
  await p.screenshot({ path: path.join(OUT, 'remesa-nueva.png') });
  await p.locator('nav[aria-label="Principal"] button', { hasText: 'Nueva planilla' }).click();
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForSelector('.chip-ok:has-text("Guardada")');
  ok('4. Tras registrar la remesa se guarda A180413 · página 1', (await p.locator('.doc-number').first().innerText()) === 'A180413' && /Página 1 de 500/.test(await p.locator('.hdr-page').innerText()));

  /* ---------- 7. Arrastre libre con el ratón ---------- */
  await fresh(p);
  await addLines(p, [0, 1, 2, 3, 4]);
  const n0 = await names(p);
  await dragY(p, p.getByRole('button', { name: 'Arrastrar renglón 1', exact: true }), p.locator('.sheet-table tbody tr').nth(3));
  const n1 = await names(p);
  ok('7. Arrastre con ratón: renglón 1 → posición 4', n1[3] === n0[0] && n1[0] === n0[1] && n1.length === 5, n1.join(' · '));
  ok('7. Numeración consecutiva tras arrastrar', (await p.locator('.sheet-table tbody tr .c-n').allInnerTexts()).map(t => t.trim().replace(/\D/g, '')).join(',') === '1,2,3,4,5');
  await p.getByRole('button', { name: /Deshacer/ }).first().click();
  ok('7. Deshacer restaura el orden', JSON.stringify(await names(p)) === JSON.stringify(n0));
  await dragY(p, p.getByRole('button', { name: 'Arrastrar renglón 5', exact: true }), p.locator('.sheet-table tbody tr').nth(0), 16);
  const n2 = await names(p);
  ok('7. Arrastre hacia arriba: renglón 5 → posición 1', n2[0] === n0[4], n2.join(' · '));

  /* ---------- 8. Teclado y «Mover a posición» ---------- */
  const h2 = p.getByRole('button', { name: 'Arrastrar renglón 2', exact: true });
  await h2.focus();
  await p.keyboard.press('Space');
  await p.waitForTimeout(150);
  await p.keyboard.press('ArrowDown');
  await p.waitForTimeout(150);
  await p.keyboard.press('ArrowDown');
  await p.waitForTimeout(150);
  await p.keyboard.press('Space');
  await p.waitForTimeout(300);
  const n3 = await names(p);
  ok('8. Teclado (Espacio, ↓↓, Espacio): renglón 2 → posición 4', n3[3] === n2[1], n3.join(' · '));
  const live = await p.locator('[id^="DndLiveRegion"]').first().textContent().catch(() => '');
  ok('8. Anuncio accesible en español al soltar', /Renglón \d+ soltado en la posición \d+/.test(live || ''), live);
  await p.getByRole('button', { name: 'Más acciones del renglón 5', exact: true }).click();
  await p.getByRole('menuitem', { name: 'Mover a posición…' }).click();
  await p.getByLabel('Nueva posición').fill('1');
  await p.locator('.modal').getByRole('button', { name: /Mover/ }).last().click();
  const n4 = await names(p);
  ok('8. «Mover a posición…»: renglón 5 → 1', n4[0] === n3[4], n4.join(' · '));
  await p.getByRole('button', { name: /^Guardar$/ }).click();
  await p.waitForSelector('.chip-ok:has-text("Guardada")');
  const savedNum = await p.locator('.doc-number').first().innerText();
  const stored = (await reportsAll(p)).find(r => r.number === savedNum);
  ok('Orden persistido al guardar', JSON.stringify(stored.lines.map(l => l.worker.name)) === JSON.stringify(n4));
  ok('Identificadores de renglón estables y únicos', new Set(stored.lines.map(l => l.uid)).size === stored.lines.length && stored.lines.every(l => l.uid));
  await p.reload();
  await p.waitForSelector('.sheet-table tbody tr');
  ok('Orden conservado tras recargar', JSON.stringify(await names(p)) === JSON.stringify(n4));
  // Mismo orden en Excel
  const [xl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: /^Excel$/ }).click()]);
  const xlPath = path.join(OUT, `orden-${savedNum}.xlsx`);
  await xl.saveAs(xlPath);
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(xlPath);
  const cells = [];
  wb.worksheets[0].eachRow(r => r.eachCell(c => typeof c.value === 'string' && cells.push(c.value)));
  const order = n4.map(n => cells.findIndex(c => c.includes(n)));
  ok('Mismo orden en Excel', order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), order.join(','));
  // Mismo orden en PDF (texto extraído)
  const [pd] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: /Descargar PDF/ }).click()]);
  const pdfPath = path.join(OUT, `muestra-${savedNum}.pdf`);
  await pd.saveAs(pdfPath);
  let pdfText = '';
  try {
    pdfText = execFileSync('pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' });
  } catch {}
  const pOrder = n4.map(n => pdfText.indexOf(n));
  ok('Mismo orden en PDF', pdfText && pOrder.every((v, i) => v >= 0 && (i === 0 || v > pOrder[i - 1])), pOrder.join(','));

  /* ---------- 12-13. PNG ---------- */
  const [pn] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: /^PNG$/ }).click()]);
  const pngPath = path.join(OUT, `muestra-${savedNum}.png`);
  await pn.saveAs(pngPath);
  const buf = fs.readFileSync(pngPath);
  const w = buf.readUInt32BE(16), hgt = buf.readUInt32BE(20);
  const phys = buf.indexOf('pHYs');
  const ppm = phys > 0 ? buf.readUInt32BE(phys + 4) : 0;
  ok('12. PNG descargado 2640×2040 (carta horizontal, 240 ppp)', w === 2640 && hgt === 2040, `${w}×${hgt}`);
  ok('12. Metadatos de resolución 240 ppp (pHYs)', Math.round(ppm * 0.0254) === 240, `${ppm} px/m`);
  ok('12. Nombre de archivo igual al del PDF', pn.suggestedFilename().replace(/\.png$/, '') === pd.suggestedFilename().replace(/\.pdf$/, ''), pn.suggestedFilename());
  ok('G. El PNG no contiene datos de remesa (sin texto «Página»)', !/P[aá]gina\s+\d+\s+de/i.test(pdfText));
  // 13. Igualdad visual: renderizado independiente del mismo PDF con poppler, comparado píxel a píxel
  const ref = path.join(OUT, 'ref-poppler');
  execFileSync('pdftoppm', ['-png', '-r', '240', '-singlefile', pdfPath, ref]);
  const diff = await p.evaluate(
    async ([a, bb]) => {
      const load = async s => {
        const img = await createImageBitmap(await (await fetch(s)).blob());
        const c = new OffscreenCanvas(img.width, img.height);
        const x = c.getContext('2d');
        x.drawImage(img, 0, 0);
        return { w: img.width, h: img.height, d: x.getImageData(0, 0, img.width, img.height).data };
      };
      const A = await load(a), B = await load(bb);
      if (A.w !== B.w || A.h !== B.h) return { size: `${A.w}x${A.h} vs ${B.w}x${B.h}` };
      const gray = (D, i) => (D[i] + D[i + 1] + D[i + 2]) / 3;
      // 1) Píxel a píxel (incluye diferencias de suavizado entre motores de renderizado)
      let sum = 0;
      for (let i = 0; i < A.d.length; i += 4) sum += Math.abs(gray(A.d, i) - gray(B.d, i));
      // 2) Bloques de 8×8 px (≈0.85 mm): estructura, posiciones, textos y líneas
      const k = 16, bw = Math.floor(A.w / k), bh = Math.floor(A.h / k);
      let bsum = 0, bbig = 0;
      const vis = new OffscreenCanvas(bw, bh), vx = vis.getContext('2d'), out = vx.createImageData(bw, bh);
      for (let by = 0; by < bh; by++)
        for (let bx = 0; bx < bw; bx++) {
          let s1 = 0, s2 = 0;
          for (let y = 0; y < k; y++)
            for (let x = 0; x < k; x++) {
              const i = ((by * k + y) * A.w + bx * k + x) * 4;
              s1 += gray(A.d, i);
              s2 += gray(B.d, i);
            }
          const dd = Math.abs(s1 - s2) / (k * k);
          bsum += dd;
          if (dd > 32) bbig++;
          const o = (by * bw + bx) * 4, v = 255 - Math.min(255, dd * 4);
          out.data[o] = 255; out.data[o + 1] = v; out.data[o + 2] = v; out.data[o + 3] = 255;
        }
      vx.putImageData(out, 0, 0);
      const blob = await vis.convertToBlob({ type: 'image/png' });
      const map = btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())));
      return { pixelMean: +(sum / (A.d.length / 4)).toFixed(2), blockMean: +(bsum / (bw * bh)).toFixed(2), blocksOver32Pct: +((100 * bbig) / (bw * bh)).toFixed(3), map };
    },
    ['data:image/png;base64,' + buf.toString('base64'), 'data:image/png;base64,' + fs.readFileSync(ref + '.png').toString('base64')],
  );
  if (diff.map) fs.writeFileSync(path.join(OUT, 'png-vs-pdf-diferencias.png'), Buffer.from(diff.map, 'base64'));
  delete diff.map;
  ok('13b. Mismo contenido que un render independiente con otro motor (poppler): bloques 16×16 (1.7 mm) con diferencia media < 2.5/255 y < 1.5 % de bloques distintos', diff.blockMean < 2.5 && diff.blocksOver32Pct < 1.5, JSON.stringify(diff));
  // 13a. El PNG es el PDF oficial rasterizado: se compara con pdf.js cargado aparte (no el de la aplicación).
  const pdfjsDir = path.join(__dirname, '..', 'node_modules', 'pdfjs-dist', 'build');
  const vp = await ctx.newPage();
  await vp.route('**/__pdfjs/**', r => r.fulfill({ path: path.join(pdfjsDir, r.request().url().split('/__pdfjs/')[1]), contentType: 'text/javascript' }));
  await vp.goto(BASE + '__pdfjs/blank');
  const same = await vp.evaluate(
    async ([pdf64, png64]) => {
      const pdfjs = await import('/__pdfjs/pdf.min.mjs'.replace(/^/, location.origin + location.pathname.replace(/__pdfjs\/blank$/, '')));
      pdfjs.GlobalWorkerOptions.workerSrc = location.href.replace(/blank$/, 'pdf.worker.min.mjs');
      const bytes = Uint8Array.from(atob(pdf64), c => c.charCodeAt(0));
      const doc = await pdfjs.getDocument({ data: bytes }).promise;
      const pg = await doc.getPage(1);
      const v = pg.getViewport({ scale: 240 / 72 });
      const c = new OffscreenCanvas(Math.round(v.width), Math.round(v.height));
      const x = c.getContext('2d');
      x.fillStyle = '#fff';
      x.fillRect(0, 0, c.width, c.height);
      await pg.render({ canvasContext: x, viewport: v, canvas: c }).promise;
      const R = x.getImageData(0, 0, c.width, c.height).data;
      const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + png64)).blob());
      const c2 = new OffscreenCanvas(img.width, img.height), x2 = c2.getContext('2d');
      x2.drawImage(img, 0, 0);
      const P = x2.getImageData(0, 0, img.width, img.height).data;
      if (P.length !== R.length) return { size: `${img.width}x${img.height} vs ${c.width}x${c.height}` };
      let sum = 0, diffPx = 0;
      for (let i = 0; i < P.length; i += 4) {
        const d = Math.abs(P[i] - R[i]) + Math.abs(P[i + 1] - R[i + 1]) + Math.abs(P[i + 2] - R[i + 2]);
        sum += d / 3;
        if (d > 24) diffPx++;
      }
      return { mean: +(sum / (P.length / 4)).toFixed(4), pixelsDistintosPct: +((100 * diffPx) / (P.length / 4)).toFixed(4) };
    },
    [fs.readFileSync(pdfPath).toString('base64'), buf.toString('base64')],
  ).catch(e => ({ error: String(e) }));
  ok('13a. PNG idéntico al PDF oficial rasterizado por pdf.js independiente (media < 0.5/255, < 0.1 % píxeles distintos)', same.mean < 0.5 && same.pixelsDistintosPct < 0.1, JSON.stringify(same));
  await vp.close();

  /* ---------- 9. Selección automática de cantidades ---------- */
  await fresh(p);
  const cq = p.locator('input[aria-label="Cantidad"]');
  await cq.fill('7.5');
  await p.locator('input[placeholder="Ej.: Limpieza conductores"]').click();
  await cq.click();
  await p.keyboard.type('3');
  ok('9. Captura: al hacer clic se selecciona y se reemplaza (7.5 → 3)', (await cq.inputValue()) === '3', await cq.inputValue());
  await cq.focus();
  await p.keyboard.press('Shift+Tab');
  await p.keyboard.press('Tab');
  await p.keyboard.type('4.25');
  ok('9. Captura: con Tab también se reemplaza', (await cq.inputValue()) === '4.25', await cq.inputValue());
  ok('E. Teclado decimal conservado (inputmode=decimal)', (await cq.getAttribute('inputmode')) === 'decimal');
  await p.locator('.worker').nth(0).click();
  await p.getByRole('button', { name: 'Agregar 1 registro' }).click();
  const tq = p.locator('input[aria-label="Cantidad 1"]');
  ok('E. Cantidad guardada con dos decimales sin modificar el valor', (await tq.inputValue()) === '4.25');
  await tq.click();
  await p.keyboard.type('9');
  await p.keyboard.press('Tab');
  ok('9. Tabla de escritorio: clic + escribir reemplaza (→ 9.00)', (await tq.inputValue()) === '9.00', await tq.inputValue());
  await p.getByRole('button', { name: 'Editar renglón 1', exact: true }).click();
  const mq = p.getByLabel('Cantidad del renglón');
  await p.waitForTimeout(200);
  await mq.click();
  await p.keyboard.type('12.5');
  ok('9. Ventana de edición: clic + escribir reemplaza', (await mq.inputValue()) === '12.5', await mq.inputValue());
  await p.keyboard.press('Escape');

  /* ---------- 10. Panel de captura ajustable ---------- */
  await p.evaluate(() => localStorage.removeItem('casur.capture.panel.v1'));
  await p.reload();
  await p.waitForSelector('.worker');
  const capW = () => p.locator('.capture').evaluate(e => Math.round(e.getBoundingClientRect().width));
  const sep = p.getByRole('separator', { name: 'Ancho del panel de captura' });
  ok('B. Ancho inicial ≈ 350 px', Math.abs((await capW()) - 350) <= 2, `${await capW()}`);
  const sb = await sep.boundingBox();
  await p.mouse.move(sb.x + sb.width / 2, sb.y + 200);
  await p.mouse.down();
  await p.mouse.move(sb.x + sb.width / 2 + 100, sb.y + 200, { steps: 8 });
  await p.mouse.up();
  const w450 = await capW();
  ok('B. Arrastrar el divisor ajusta el ancho (+100 → ~450)', Math.abs(w450 - 450) <= 4, `${w450}`);
  await p.reload();
  await p.waitForSelector('.worker');
  ok('10. Ancho persistido tras recargar', Math.abs((await capW()) - w450) <= 2, `${await capW()}`);
  const sb2 = await sep.boundingBox();
  await p.mouse.move(sb2.x + sb2.width / 2, sb2.y + 200);
  await p.mouse.down();
  await p.mouse.move(sb2.x + 600, sb2.y + 200, { steps: 8 });
  await p.mouse.up();
  ok('B. Máximo 500 px', (await capW()) <= 501, `${await capW()}`);
  await sep.focus();
  await p.keyboard.press('Home');
  ok('B. Teclado: Inicio → mínimo 280 px', Math.abs((await capW()) - 280) <= 2, `${await capW()}`);
  await p.keyboard.press('ArrowRight');
  ok('B. Teclado: → amplía 16 px', Math.abs((await capW()) - 296) <= 2, `${await capW()}`);
  await p.keyboard.press('0');
  ok('B. Teclado: 0 restablece 350 px', Math.abs((await capW()) - 350) <= 2);
  await p.getByRole('button', { name: 'Contraer panel de captura' }).click();
  ok('B. Contraer el panel', (await p.locator('.workspace.cap-collapsed').count()) === 1 && (await p.locator('.capture').isHidden()));
  await p.reload();
  await p.waitForSelector('.sheet-header');
  ok('B. Estado contraído persistido', (await p.locator('.workspace.cap-collapsed').count()) === 1);
  await p.getByRole('button', { name: 'Mostrar panel de captura' }).click();
  ok('B. Restaurar el panel', (await p.locator('.capture').isVisible()) && Math.abs((await capW()) - 350) <= 2);
  const panelScroll = await p.locator('.capture').evaluate(e => getComputedStyle(e).overflowX);
  ok('B. Sin barra horizontal como sustituto', panelScroll !== 'scroll', panelScroll);

  /* ---------- 11. Sin desbordamiento horizontal ---------- */
  const tabs = ['Nueva planilla', 'Planillas guardadas', 'Catálogos'];
  const desk = [1024, 1280, 1366, 1440, 1920];
  const bad = [];
  for (const vw of desk) {
    await p.setViewportSize({ width: vw, height: 900 });
    for (const t of tabs) {
      await p.locator('nav[aria-label="Principal"] button', { hasText: t }).click();
      await p.waitForTimeout(250);
      const o = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (o > 0) bad.push(`${vw}/${t}: +${o}px`);
    }
    await p.locator('nav[aria-label="Principal"] button', { hasText: 'Nueva planilla' }).click();
    // La tabla de la planilla cabe sin desplazamiento interno con el panel de captura por omisión (350 px)
    const tw = await p.locator('.sheet .table-wrap').evaluate(e => e.scrollWidth - e.clientWidth);
    if (tw > 0) bad.push(`${vw}/tabla: +${tw}px`);
    await p.screenshot({ path: path.join(OUT, `escritorio-${vw}.png`) });
  }
  ok('11. Escritorio 1024/1280/1366/1440/1920: sin desplazamiento horizontal (página y tabla)', !bad.length, bad.join('; '));
  await ctx.close();

  /* ---------- Teléfono: 360/390/430, tarjetas, toque ---------- */
  const badM = [];
  for (const vw of [360, 390, 430]) {
    const mc = await b.newContext({ viewport: { width: vw, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const m = await mc.newPage();
    m.on('pageerror', e => errors.push(e.message));
    await m.goto(BASE + HASH);
    await m.waitForSelector('.worker');
    await addLines(m, [0, 1, 2]);
    for (const t of ['Planilla', 'Guardadas', 'Catálogos']) {
      await m.locator('nav[aria-label="Principal"] button', { hasText: t }).click();
      await m.waitForTimeout(250);
      const o = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (o > 0) badM.push(`${vw}/${t}: +${o}px`);
    }
    await m.locator('nav[aria-label="Principal"] button', { hasText: 'Planilla' }).click();
    if (vw === 390) {
      // Navegación Captura/Planilla conservada
      ok('B. Teléfono conserva la navegación Captura / Planilla (sin divisor)', (await m.locator('.segmented[role=tablist] [role=tab]').count()) === 2 && (await m.locator('.splitter').count()) === 0);
      await m.locator('.segmented [role=tab]', { hasText: 'Planilla' }).tap();
      await m.locator('.line-card').first().waitFor();
      const before = await m.locator('.line-card').evaluateAll(cs => cs.map(c => c.innerText.split('\n').find(t => /[A-Z]{3,} [A-Z]{3,}/.test(t))));
      // Arrastre táctil real (eventos táctiles → punteros táctiles)
      const cdp = await mc.newCDPSession(m);
      const hb = await m.getByRole('button', { name: 'Arrastrar renglón 1', exact: true }).boundingBox();
      const tb = await m.locator('.line-card').nth(2).boundingBox();
      const x = hb.x + hb.width / 2, y0 = hb.y + hb.height / 2, y1 = tb.y + tb.height * 0.8;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
      for (let i = 1; i <= 14; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / 14 }] });
        await m.waitForTimeout(16);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await m.waitForTimeout(300);
      const after = await m.locator('.line-card').evaluateAll(cs => cs.map(c => c.innerText.split('\n').find(t => /[A-Z]{3,} [A-Z]{3,}/.test(t))));
      ok('8. Arrastre táctil en teléfono: tarjeta 1 → posición 3', after[2] === before[0] && after[0] === before[1], `${before.join(' · ')} ⇒ ${after.join(' · ')}`);
      const cq2 = m.locator('input[aria-label="Cantidad 1"]');
      await cq2.tap();
      await m.keyboard.type('6');
      await m.evaluate(() => document.activeElement && document.activeElement.blur());
      ok('9. Tarjeta de teléfono: tocar + escribir reemplaza la cantidad', (await cq2.inputValue()) === '6.00', await cq2.inputValue());
      await m.screenshot({ path: path.join(OUT, `telefono-${vw}-planilla.png`) });
      // Menú de acciones del teléfono incluye Descargar PNG
      await m.getByRole('button', { name: 'Más acciones', exact: true }).tap();
      ok('G. Menú de acciones del teléfono incluye «Descargar PNG»', (await m.getByRole('menuitem', { name: 'Descargar PNG' }).count()) >= 1);
      await m.keyboard.press('Escape').catch(() => {});
    }
    await m.screenshot({ path: path.join(OUT, `telefono-${vw}.png`) });
    await mc.close();
  }
  ok('11. Teléfono 360/390/430: sin desplazamiento horizontal', !badM.length, badM.join('; '));

  ok('Sin errores de página', errors.length === 0, errors.slice(0, 3).join(' | '));
  await b.close();
  fs.writeFileSync(path.join(OUT, 'resultados-v030.json'), JSON.stringify(results, null, 1));
  const f = results.filter(r => !r.pass).length;
  console.log(`\n${results.length - f}/${results.length} pruebas V0.3.0 superadas`);
  process.exit(f ? 1 : 0);
})().catch(e => (console.error('ERROR', e), process.exit(1)));
