/* Prueba de extremo a extremo del catálogo central y la numeración atómica (Bloque F).
 *
 * La aplicación real (compilada) habla con «Supabase» en https://pruebalocal01.supabase.co. Playwright
 * intercepta esas solicitudes y las ejecuta en PostgreSQL local SOBRE LA MIGRACIÓN REAL, con el rol
 * `authenticated` (o `anon`) y los «claims» del JWT, de modo que RLS, permisos y funciones se prueban
 * de verdad. Solo se usan usuarios y trabajadores SINTÉTICOS.
 *
 * Uso: node tests/central.cjs <url-base> <carpeta-salida>
 * Requiere psql y las variables de libpq (PGHOST, PGPORT, PGUSER). Crea la base planillas_central.
 */
const { chromium } = require('playwright');
const { execFileSync, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://localhost:4173/Planillas_Digitales_Productores_CASUR/';
const OUT = process.argv[3] || 'test-results';
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.join(__dirname, '..');
const PROJECT = 'https://pruebalocal01.supabase.co';
const KEY = 'sb_publishable_PruebaLocalSintetica_0001';
const DB = 'planillas_central';
const USERS = {
  'admin@prueba.test': { id: '00000000-0000-4000-8000-00000000000a', pass: 'clave-admin', rol: 'admin' },
  'digitador@prueba.test': { id: '00000000-0000-4000-8000-00000000000d', pass: 'clave-digitador', rol: 'digitador' },
  'intruso@prueba.test': { id: '00000000-0000-4000-8000-0000000000ff', pass: 'clave-intruso', rol: null },
};
const SYNTH = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sinteticos/trabajadores.json'), 'utf8'));

const results = [];
const ok = (name, cond, extra = '') => {
  results.push({ name, pass: !!cond, extra });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
};

/* ---------------- Base de datos ---------------- */
const psql = (args, input) => execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', ...args], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
function setupDb() {
  psql(['-d', 'postgres', '-c', `drop database if exists ${DB}`, '-c', `create database ${DB}`]);
  psql(['-d', DB, '-f', path.join(ROOT, 'tests/sql/00_supabase_shim.sql')]);
  psql(['-d', DB, '-f', path.join(ROOT, 'supabase/migrations/20261209000000_planillas_v030.sql')]);
  const users = Object.entries(USERS)
    .map(([email, u]) => `insert into auth.users (id, email) values ('${u.id}', '${email}');` + (u.rol ? `insert into public.miembros (user_id, rol, nombre) values ('${u.id}', '${u.rol}', 'Usuario de prueba');` : ''))
    .join('\n');
  psql(['-d', DB], users);
  const catalog = execFileSync('node', [path.join(ROOT, 'scripts/catalogo-sql.mjs'), path.join(__dirname, 'fixtures/sinteticos/trabajadores.json')], { encoding: 'utf8' });
  psql(['-d', DB], catalog);
}
const q1 = sql => psql(['-d', DB, '-At', '-c', sql]).trim();

/** Ejecuta una consulta como el rol del cliente (anon/authenticated) con los claims del JWT. */
function asRole(claims, sql, params = {}) {
  return new Promise(resolve => {
    const role = claims ? 'authenticated' : 'anon';
    const vars = Object.entries({ claims: JSON.stringify(claims || {}), ...params }).flatMap(([k, v]) => ['-v', `${k}=${v}`]);
    const script = `\\o /dev/null\nbegin;\nset local role ${role};\nselect set_config('request.jwt.claims', :'claims', true);\n\\o\n${sql};\n\\o /dev/null\ncommit;\n`;
    const child = execFile('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB, ...vars], { encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) {
        const m = /ERROR:\s+(.*)/.exec(stderr || '') || [];
        const msg = m[1] || String(err.message);
        resolve({ error: { code: /permission denied|row-level security/.test(msg) ? '42501' : 'P0001', message: msg, details: null, hint: null } });
      } else resolve({ data: stdout.trim() });
    });
    child.stdin.end(script);
  });
}

/* ---------------- «Supabase» interceptado ---------------- */
const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwtFor = (email, u) => `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({ sub: u.id, email, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.firma-de-prueba`;
const claimsOf = req => {
  const h = req.headers()['authorization'] || '';
  const tok = h.replace(/^Bearer\s+/i, '');
  if (!tok || tok === KEY) return null;
  try {
    return JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString());
  } catch {
    return null;
  }
};
const FN_ARGS = {
  asignar_consecutivo: { p_planilla: 'uuid', p_dispositivo: 'text' },
  registrar_consecutivos_locales: { p_items: 'jsonb' },
  marcar_consecutivo: { p_numero: 'text', p_estado: 'text' },
  registrar_remesa: { p_prefijo: 'text', p_numero_inicial: 'integer', p_pagina_inicial: 'integer', p_total_paginas: 'integer', p_nota: 'text' },
};
const SETOF = new Set(['asignar_consecutivo']);
const log = { requests: [], keys: new Set(), secretSeen: false };

async function handle(route) {
  const req = route.request();
  const url = new URL(req.url());
  const auth = req.headers()['apikey'] || '';
  log.keys.add(auth);
  if (/sb_secret_|service_role/.test(auth + (req.headers()['authorization'] || ''))) log.secretSeen = true;
  const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  log.requests.push(`${req.method()} ${url.pathname}`);

  if (url.pathname === '/auth/v1/token') {
    const b = JSON.parse(req.postData() || '{}');
    const u = USERS[b.email];
    if (!u || u.pass !== b.password) return json(400, { code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    const now = Math.floor(Date.now() / 1000);
    return json(200, { access_token: jwtFor(b.email, u), token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: 'r-' + u.id, user: { id: u.id, aud: 'authenticated', role: 'authenticated', email: b.email, app_metadata: { provider: 'email' }, user_metadata: {}, created_at: new Date().toISOString() } });
  }
  if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, body: '' });
  if (url.pathname === '/auth/v1/user') {
    const c = claimsOf(req);
    return c ? json(200, { id: c.sub, email: c.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} }) : json(401, { msg: 'no session' });
  }

  const claims = claimsOf(req);
  const rest = url.pathname.replace(/^\/rest\/v1\//, '');
  if (rest.startsWith('rpc/')) {
    const fn = rest.slice(4);
    const types = FN_ARGS[fn];
    if (!types) return json(404, { code: 'PGRST202', message: 'function not found' });
    const body = JSON.parse(req.postData() || '{}');
    const params = {};
    const args = Object.keys(body).map((k, i) => {
      params[`a${i}`] = typeof body[k] === 'object' && body[k] !== null ? JSON.stringify(body[k]) : body[k] === null ? '' : String(body[k]);
      return body[k] === null ? `${k} => null` : `${k} => (:'a${i}')::${types[k]}`;
    });
    const call = `public.${fn}(${args.join(', ')})`;
    const sql = SETOF.has(fn) ? `select coalesce(jsonb_agg(t), '[]'::jsonb) from ${call} t` : `select coalesce(to_jsonb(${call}), 'null'::jsonb)`;
    const r = await asRole(claims, sql, params);
    return r.error ? json(r.error.code === '42501' ? 403 : 400, r.error) : json(200, JSON.parse(r.data || 'null'));
  }
  const table = rest.split('?')[0];
  if (!['miembros', 'trabajadores', 'remesas', 'consecutivos'].includes(table)) return json(404, { message: 'not found' });
  if (req.method() === 'GET') {
    const cols = (url.searchParams.get('select') || '*').split(',').map(c => (c === '*' ? '*' : `"${c.replace(/"/g, '')}"`)).join(', ');
    const where = [];
    const params = {};
    let i = 0;
    for (const [k, v] of url.searchParams) {
      if (['select', 'order', 'limit'].includes(k)) continue;
      const m = /^eq\.(.*)$/.exec(v);
      if (m) where.push(`"${k}"::text = :'f${i}'`), (params[`f${i++}`] = m[1]);
    }
    const order = url.searchParams.get('order');
    const ord = order ? ` order by ${order.split(',').map(o => `"${o.split('.')[0]}" ${o.includes('.desc') ? 'desc' : 'asc'}`).join(', ')}` : '';
    const sql = `select coalesce(jsonb_agg(t), '[]'::jsonb) from (select ${cols} from public.${table}${where.length ? ' where ' + where.join(' and ') : ''}${ord}) t`;
    const r = await asRole(claims, sql, params);
    if (r.error) return json(r.error.code === '42501' ? 401 : 400, r.error);
    const rows = JSON.parse(r.data || '[]');
    if (/vnd\.pgrst\.object/.test(req.headers()['accept'] || '')) return rows.length === 1 ? json(200, rows[0]) : json(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' });
    return json(200, rows);
  }
  if (req.method() === 'POST' && table === 'trabajadores') {
    const rows = JSON.parse(req.postData() || '[]');
    const list = Array.isArray(rows) ? rows : [rows];
    const cols = Object.keys(list[0] || {});
    const sql = `insert into public.trabajadores (${cols.join(', ')}) select ${cols.join(', ')} from jsonb_populate_recordset(null::public.trabajadores, (:'body')::jsonb) on conflict (codigo) do update set ${cols.filter(c => c !== 'codigo' && c !== 'codigo_corto').map(c => `${c} = excluded.${c}`).join(', ')}`;
    const r = await asRole(claims, sql, { body: JSON.stringify(list) });
    return r.error ? json(r.error.code === '42501' ? 403 : 400, r.error) : route.fulfill({ status: 201, body: '' });
  }
  return json(405, { message: 'método no soportado en la prueba' });
}

/* ---------------- Utilidades de la interfaz ---------------- */
async function pick(p, label, text, optText) {
  const combo = p.locator('.combo', { has: p.locator('.field-label', { hasText: new RegExp(`^${label}$`) }) }).first();
  const input = combo.locator('input');
  await input.click();
  await input.fill(text);
  await combo.locator('.combo-opt', { hasText: optText || text }).first().click();
}
async function addLine(p, i = 0) {
  await p.locator('.worker').nth(i).click();
  await pick(p, 'Suerte', '37');
  await pick(p, 'Labor', 'GCO');
  await p.locator('input[aria-label="Cantidad"]').fill('2');
  await p.getByRole('button', { name: 'Agregar 1 registro' }).click();
}
const idb = (p, store, op = 'count') =>
  p.evaluate(
    ([s, o]) =>
      new Promise(r => {
        const q = indexedDB.open('casur-planillas-v1');
        q.onsuccess = () => {
          const t = q.result.transaction(s).objectStore(s)[o === 'count' ? 'count' : 'getAll']();
          t.onsuccess = () => r(t.result);
        };
      }),
    [store, op],
  );
async function device(b, label) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, serviceWorkers: 'allow' });
  await ctx.route(`${PROJECT}/**`, handle);
  await ctx.addInitScript(([u, k]) => localStorage.setItem('casur.cloud.config.v1', JSON.stringify({ url: u, key: k })), [PROJECT, KEY]);
  const p = await ctx.newPage();
  p.on('pageerror', e => console.log(`[${label}] pageerror`, e.message));
  return { ctx, p };
}
async function login(p, email) {
  await p.getByRole('button', { name: 'Catálogos' }).first().click();
  await p.locator('nav[aria-label="Catálogos"] button', { hasText: 'Configuración' }).click();
  const card = p.getByTestId('catalogo-central');
  await card.getByLabel('Correo').fill(email);
  await card.getByLabel('Contraseña').fill(USERS[email].pass);
  await card.getByRole('button', { name: 'Iniciar sesión' }).click();
}
const toNueva = p => p.locator('nav[aria-label="Principal"] button', { hasText: /Nueva planilla|^Planilla$/ }).first().click();
async function fresh(p) {
  await toNueva(p);
  await p.locator('.hdr-new').click();
  const c = p.getByRole('button', { name: 'Descartar e iniciar' });
  if (await c.isVisible().catch(() => false)) await c.click();
  await p.waitForFunction(() => !document.querySelector('.sheet-table tbody tr'));
}

(async () => {
  setupDb();
  ok('F0. Base sintética: migración real + 13 trabajadores + 3 usuarios', q1('select count(*) from public.trabajadores') === '13');
  const b = await chromium.launch();

  // ---- Dispositivo A (PC) ----
  const A = await device(b, 'A');
  await A.p.goto(BASE);
  await A.p.waitForSelector('.sheet-header');
  ok('F1. Sin sesión: aviso para iniciar sesión, sin trabajadores', (await A.p.locator('.banner', { hasText: 'Inicie sesión' }).count()) === 1 && (await A.p.locator('.worker').count()) === 0);

  // Intruso: autenticado pero no miembro → no recibe datos
  await login(A.p, 'intruso@prueba.test');
  await A.p.waitForSelector('.toast', { hasText: /no está autorizado/ });
  ok('14. Usuario autenticado NO miembro: sin acceso al catálogo (RLS)', (await idb(A.p, 'workers', 'all')).filter(w => w.source === 'institutional').length === 0);
  await A.p.getByTestId('catalogo-central').getByRole('button', { name: 'Cerrar sesión' }).click();

  // Contraseña incorrecta
  await A.p.getByTestId('catalogo-central').getByLabel('Correo').fill('digitador@prueba.test');
  await A.p.getByTestId('catalogo-central').getByLabel('Contraseña').fill('equivocada');
  await A.p.getByTestId('catalogo-central').getByRole('button', { name: 'Iniciar sesión' }).click();
  ok('14. Contraseña incorrecta rechazada', await A.p.locator('.toast', { hasText: 'Correo o contraseña incorrectos' }).waitFor({ timeout: 5000 }).then(() => true, () => false));

  await login(A.p, 'digitador@prueba.test');
  await A.p.getByTestId('central-count').waitFor();
  await A.p.waitForFunction(() => document.querySelector('[data-testid=central-count]')?.textContent === '13');
  const wA = (await idb(A.p, 'workers', 'all')).filter(w => w.source === 'institutional' && w.active);
  ok('14. Digitador autenticado: 13 trabajadores descargados del catálogo central', wA.length === 13, `${wA.length}`);
  ok('14. Nombres coinciden con el catálogo sintético', SYNTH.workers.every(([c, , n]) => wA.some(w => w.code === c && w.name === n)));
  await A.p.screenshot({ path: path.join(OUT, 'central-configuracion.png') });

  await toNueva(A.p);
  await A.p.waitForSelector('.worker');
  ok('F2. Modo central: el número lo asigna el servidor', (await A.p.locator('.doc-number').first().innerText()) === 'Por asignar');
  await addLine(A.p, 0);
  await A.p.getByRole('button', { name: /^Guardar$/ }).click();
  await A.p.waitForSelector('.chip-ok:has-text("Guardada")');
  const nA = await A.p.locator('.doc-number').first().innerText();
  const pgA = await A.p.locator('.hdr-page').first().innerText();
  ok('1. Servidor asigna A180112 · página 200', nA === 'A180112' && /Página 200 de 500/.test(pgA), `${nA} ${pgA}`);
  ok('F3. Registro en servidor (consecutivos)', q1("select numero || '/' || pagina || '/' || estado from public.consecutivos order by numero") === 'A180112/200/asignado');

  // ---- Dispositivo B (teléfono) ----
  const B = await device(b, 'B');
  await B.p.setViewportSize({ width: 390, height: 844 });
  await B.p.goto(BASE);
  await B.p.waitForSelector('.banner');
  await login(B.p, 'digitador@prueba.test');
  await B.p.waitForFunction(() => document.querySelector('[data-testid=central-count]')?.textContent === '13');
  ok('F4. Segundo dispositivo (teléfono): mismo catálogo sin importación manual', (await idb(B.p, 'workers', 'all')).filter(w => w.source === 'institutional' && w.active).length === 13);
  await B.p.setViewportSize({ width: 1440, height: 900 });
  await toNueva(B.p);
  await B.p.waitForSelector('.worker');
  await addLine(B.p, 1);
  await B.p.getByRole('button', { name: /^Guardar$/ }).click();
  await B.p.waitForSelector('.chip-ok:has-text("Guardada")');
  const nB = await B.p.locator('.doc-number').first().innerText();
  ok('2. Otro dispositivo recibe A180113 · página 201 (sin duplicar)', nB === 'A180113' && /Página 201/.test(await B.p.locator('.hdr-page').first().innerText()), nB);

  // ---- A sin conexión ----
  await A.ctx.setOffline(true);
  await A.p.reload();
  await A.p.waitForSelector('.worker');
  ok('15. Sin conexión: la aplicación abre y conserva los 13 trabajadores', (await A.p.locator('.worker').count()) === 13);
  await fresh(A.p);
  await addLine(A.p, 2);
  await A.p.getByRole('button', { name: /^Guardar$/ }).click();
  await A.p.waitForSelector('.toast:has-text("SIN número oficial")');
  ok('F5. Sin conexión: se guarda SIN número provisional (pendiente)', (await idb(A.p, 'pending')) === 1 && (await A.p.locator('.doc-number').first().innerText()) === 'Pendiente');
  ok('F5. No se generó ningún número local', (await idb(A.p, 'reports')) === 1);
  await A.p.screenshot({ path: path.join(OUT, 'central-pendiente.png') });

  // Mientras tanto B guarda otra
  await fresh(B.p);
  await addLine(B.p, 3);
  await B.p.getByRole('button', { name: /^Guardar$/ }).click();
  await B.p.waitForSelector('.chip-ok:has-text("Guardada")');
  ok('F6. B guarda A180114 mientras A está sin conexión', (await B.p.locator('.doc-number').first().innerText()) === 'A180114');

  // A recupera la conexión
  await A.ctx.setOffline(false);
  await A.p.evaluate(() => window.dispatchEvent(new Event('online')));
  await A.p.waitForSelector('.toast:has-text("Conexión recuperada")', { timeout: 15000 });
  await A.p.waitForFunction(() => document.querySelector('.doc-number')?.textContent === 'A180115', null, { timeout: 10000 }).catch(() => {});
  ok('F7. Al reconectar, la pendiente recibe A180115 (siguiente libre, sin duplicar)', (await A.p.locator('.doc-number').first().innerText()) === 'A180115' && (await idb(A.p, 'pending')) === 0);
  ok('F7. Página 203 guardada en la planilla', (await idb(A.p, 'reports', 'all')).some(r => r.number === 'A180115' && r.page === 203));

  // Anular en A → servidor anulado
  await A.p.locator('nav[aria-label="Principal"] button', { hasText: /guardadas/i }).first().click();
  const row = A.p.locator('tr', { hasText: 'A180112' }).first();
  await row.getByRole('button', { name: 'Acciones de A180112' }).click();
  await A.p.getByRole('menuitem', { name: /Anular/ }).click();
  await A.p.getByLabel('Motivo (opcional)').fill('Prueba de anulación');
  await A.p.getByRole('button', { name: 'Anular planilla' }).click();
  await A.p.waitForTimeout(1500);
  ok('5. Anulada en el dispositivo → servidor la marca anulada y no se reutiliza', q1("select estado from public.consecutivos where numero='A180112'") === 'anulado');

  // Nuevo guardado tras anular → no reutiliza
  await fresh(A.p);
  await addLine(A.p, 4);
  await A.p.getByRole('button', { name: /^Guardar$/ }).click();
  await A.p.waitForSelector('.chip-ok:has-text("Guardada")');
  ok('5. Tras anular, el siguiente es A180116 (no reutiliza)', (await A.p.locator('.doc-number').first().innerText()) === 'A180116');

  /* ---- Hallazgos del cierre técnico: primera sincronización y conflictos ---- */
  const put = (p, fn) => p.evaluate(fn => new Promise(res => { const q = indexedDB.open('casur-planillas-v1'); q.onsuccess = () => { const d = q.result; const t = d.transaction([...d.objectStoreNames], 'readwrite'); new Function('t', fn)(t); t.oncomplete = () => (d.close(), res()); }; }), fn);
  const setting = async (p, k) => (await idb(p, 'settings', 'all')).find(x => x.key === k)?.value;
  const L = { uid: 'x1', worker: { code: '2-090101', shortCode: '90101', name: 'ANA ALFA', fullName: 'ANA ALFA' }, farm: '993', lot: '37', labor: 'GCO', sap: '21076', activity: 'Riego', unit: 'HA', quantity: '1.00' };
  const rep = (n, uuid) => ({ number: n, ...(uuid ? { uuid } : {}), date: '2026-12-01', author: 'Carlos Tijerino', authorCode: '6137', lines: [L], status: 'vigente', createdAt: 1, updatedAt: 1 });

  // C: dispositivo configurado que AÚN NO completó la primera sincronización.
  const C = await device(b, 'C');
  await C.p.goto(BASE);
  await C.p.waitForSelector('.sheet-header');
  await put(C.p, `t.objectStore('reports').add(${JSON.stringify(rep('A180200'))}); t.objectStore('deleted').put({ number: 'A180201', date: '2026-12-01', author: 'Carlos Tijerino', authorCode: '6137', lines: 1, deletedAt: 1 }); t.objectStore('workers').put({ code: '2-090101', shortCode: '90101', fullName: 'ANA ALFA', name: 'ANA ALFA', active: true, source: 'user' });`);
  await C.p.reload();
  await C.p.waitForSelector('.worker');
  ok('C1. Configurado y sin sincronizar: modo central explícito, sin número local en el encabezado', (await setting(C.p, 'numberingMode')) === 'central' && (await C.p.locator('.doc-number').first().innerText()) === 'Por asignar');
  await addLine(C.p, 0);
  await C.p.getByRole('button', { name: /^Guardar$/ }).click();
  await C.p.waitForSelector('.toast:has-text("SIN número oficial")');
  ok('C1. Antes de la primera sincronización se guarda PENDIENTE (nunca asignador local)', (await idb(C.p, 'pending')) === 1 && (await idb(C.p, 'reports')) === 1);
  await login(C.p, 'digitador@prueba.test');
  await C.p.waitForFunction(() => document.querySelector('[data-testid=central-count]')?.textContent === '13');
  await C.p.waitForTimeout(1500);
  ok('C2. Conciliación registra A180200 (sin uuid) y A180201 (eliminada) en el servidor', q1("select string_agg(numero || ':' || estado, ',' order by numero) from public.consecutivos where numero in ('A180200','A180201')") === 'A180200:asignado,A180201:eliminado');
  const cRep = (await idb(C.p, 'reports', 'all')).find(r => r.number !== 'A180200');
  ok('C2. La pendiente recibe el siguiente libre tras lo conciliado (A180202), sin retroceder', cRep?.number === 'A180202' && (await idb(C.p, 'pending')) === 0, cRep?.number);
  ok('C2. La planilla histórica A180200 no se modificó (sin uuid ni página agregados)', (await idb(C.p, 'reports', 'all')).some(r => r.number === 'A180200' && r.uuid === undefined && r.page === undefined));
  // Reintento de conciliación: identificadores estables, sin conflictos falsos
  await put(C.p, `const s = t.objectStore('settings'); const g = s.getAll(); g.onsuccess = () => g.result.filter(x => x.key.startsWith('cloudReconciled:')).forEach(x => s.delete(x.key));`);
  await C.p.getByTestId('catalogo-central').getByRole('button', { name: /Sincronizar ahora/ }).click();
  await C.p.waitForTimeout(2000);
  ok('C3. Reintentar la conciliación no genera conflictos falsos (UUID estable por número)', !(await setting(C.p, 'cloudConflicts')) && (await idb(C.p, 'settings', 'all')).some(x => x.key.startsWith('cloudReconciled:')));

  // D: dispositivo con un número local que en el servidor pertenece a otra planilla.
  const D = await device(b, 'D');
  await D.p.goto(BASE);
  await D.p.waitForSelector('.sheet-header');
  await put(D.p, `t.objectStore('reports').add(${JSON.stringify(rep('A180113', '00000000-0000-4000-8000-0000000000dd'))}); t.objectStore('workers').put({ code: '2-090101', shortCode: '90101', fullName: 'ANA ALFA', name: 'ANA ALFA', active: true, source: 'user' });`);
  await D.p.reload();
  await D.p.waitForSelector('.sheet-header');
  await login(D.p, 'digitador@prueba.test');
  await D.p.getByTestId('conflictos').waitFor({ timeout: 10000 }).catch(() => {});
  const conf = await setting(D.p, 'cloudConflicts');
  ok('C4. Conflicto identificado (A180113) y visible para revisión', Array.isArray(conf) && conf.some(c => c.numero === 'A180113') && (await D.p.getByTestId('conflictos').count()) === 1);
  ok('C4. El conflicto NO se da por resuelto (sin marca de conciliación)', !(await idb(D.p, 'settings', 'all')).some(x => x.key.startsWith('cloudReconciled:')));
  ok('C4. Ningún número histórico se modificó', (await idb(D.p, 'reports', 'all')).map(r => r.number).join(',') === 'A180113');
  const before = q1('select count(*) from public.consecutivos');
  await fresh(D.p);
  await addLine(D.p, 0);
  await D.p.getByRole('button', { name: /^Guardar$/ }).click();
  await D.p.waitForSelector('.toast:has-text("conflicto")');
  ok('C5. Con conflictos se bloquean nuevas asignaciones oficiales: queda pendiente', (await idb(D.p, 'pending')) === 1 && q1('select count(*) from public.consecutivos') === before);
  await D.p.screenshot({ path: path.join(OUT, 'central-conflicto.png') });

  // Seguridad del cliente
  ok('Seguridad: el cliente solo envió la clave publicable', [...log.keys].every(k => k === KEY) && !log.secretSeen, [...log.keys].join(','));
  ok('Seguridad: unicidad en servidor', q1('select count(*) = count(distinct numero) and count(distinct planilla_uid) = count(*) from public.consecutivos') === 't');
  ok('Seguridad: anon no lee trabajadores', (await asRole(null, 'select count(*) from public.trabajadores')).error?.code === '42501');

  await b.close();
  fs.writeFileSync(path.join(OUT, 'central-resultados.json'), JSON.stringify(results, null, 2));
  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} PASS`);
  process.exit(failed.length ? 1 : 0);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
