import type { SupabaseClient } from '@supabase/supabase-js';
import { useSyncExternalStore } from 'react';
import { db, getNumberingMode, shortCodeOf, type Report, type Worker } from './db';
import { mergeRemesas, parseNumber, saveReport, type Assigner, type Remesa } from './numbering';

/**
 * Catálogo central privado y numeración centralizada (Supabase).
 *
 * - Configuración pública por compilación: VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY
 *   (clave publicable; nunca una clave secreta ni service_role).
 * - Sesión con correo y contraseña; los datos solo se entregan a miembros autorizados (RLS).
 * - El catálogo se copia a IndexedDB: sin conexión la aplicación sigue usando la copia local.
 * - Con sesión de miembro, el servidor asigna los consecutivos de forma atómica. Sin conexión no se
 *   generan números provisionales: la planilla queda «pendiente de número».
 */

export type CloudRole = 'admin' | 'digitador';
export type CloudState = {
  configured: boolean;
  source?: 'build' | 'dispositivo';
  url?: string;
  status: 'off' | 'loading' | 'signed-out' | 'signed-in';
  email?: string;
  userId?: string;
  role?: CloudRole | null;
  syncing: boolean;
  lastSync?: number;
  lastError?: string;
  remoteWorkers?: number;
  conflicts?: number;
};

const CONFIG_KEY = 'casur.cloud.config.v1';
const AUTH_KEY = 'casur-planillas-auth';
export const PROJECT_URL_RE = /^https:\/\/[a-z0-9]{8,40}\.supabase\.co\/?$/;

/** Valida que la clave sea pública: publicable (sb_publishable_…) o la heredada anon. Rechaza claves secretas. */
export function checkPublicKey(key: string): string | null {
  const k = key.trim();
  if (/^sb_secret_/i.test(k)) return 'Esa es una clave SECRETA. Nunca debe usarse en la aplicación. Use la clave publicable (sb_publishable_…).';
  if (/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(k)) return null;
  const parts = k.split('.');
  if (parts.length === 3) {
    try {
      const claims = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (claims.role === 'anon') return null;
      if (claims.role === 'service_role') return 'Esa es la clave service_role (secreta). Nunca debe usarse en la aplicación.';
    } catch {}
  }
  return 'La clave no tiene el formato de una clave publicable de Supabase (sb_publishable_…).';
}

/**
 * Interruptor de compilación. La sincronización central está DESACTIVADA en la versión 0.3.0:
 * solo se habilita compilando con VITE_CENTRAL_ENABLED=1 (pruebas y fase posterior).
 */
export const CENTRAL_ENABLED = import.meta.env.VITE_CENTRAL_ENABLED === '1';

export function cloudConfig(): { url: string; key: string; source: 'build' | 'dispositivo' } | null {
  if (!CENTRAL_ENABLED) return null;
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  if (url && key && PROJECT_URL_RE.test(url) && !checkPublicKey(key)) return { url: url.replace(/\/$/, ''), key, source: 'build' };
  try {
    const c = JSON.parse(localStorage.getItem(CONFIG_KEY) || 'null');
    if (c && PROJECT_URL_RE.test(c.url) && !checkPublicKey(c.key)) return { url: c.url.replace(/\/$/, ''), key: c.key, source: 'dispositivo' };
  } catch {}
  return null;
}

/* ---------------- Estado observable ---------------- */
let state: CloudState = { configured: !!cloudConfig(), source: cloudConfig()?.source, url: cloudConfig()?.url, status: cloudConfig() ? 'loading' : 'off', syncing: false };
const listeners = new Set<() => void>();
function set(patch: Partial<CloudState>) {
  state = { ...state, ...patch };
  listeners.forEach(l => l());
}
export const getCloudState = () => state;
export function useCloud() {
  return useSyncExternalStore(
    cb => (listeners.add(cb), () => listeners.delete(cb)),
    () => state,
  );
}
/** El servidor asigna los números cuando hay sesión de un miembro autorizado. */
export const isCentral = () => state.status === 'signed-in' && !!state.role;

/* ---------------- Cliente ---------------- */
let client: Promise<SupabaseClient> | null = null;
async function sb() {
  const cfg = cloudConfig();
  if (!cfg) throw Error('El catálogo central no está configurado.');
  // Con el interruptor apagado, la biblioteca ni siquiera se incluye en la compilación.
  if (import.meta.env.VITE_CENTRAL_ENABLED !== '1') throw Error('Sincronización central desactivada en esta versión.');
  client ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: AUTH_KEY } }),
  );
  return client;
}

const friendly = (e: any): string => {
  const m = String(e?.message || e || '');
  if (/Invalid login credentials/i.test(m)) return 'Correo o contraseña incorrectos.';
  if (/Email not confirmed/i.test(m)) return 'La cuenta no está confirmada. Pida al administrador que la confirme.';
  if (/REMESA_AGOTADA/.test(m)) return `Remesa agotada (${m.replace(/^.*REMESA_AGOTADA:\s*/, '')}). El administrador debe registrar una nueva remesa.`;
  if (/SIN_REMESA_ACTIVA/.test(m)) return 'El servidor no tiene una remesa activa. El administrador debe registrarla.';
  if (/NO_AUTORIZADO|permission denied|row-level security/i.test(m)) return 'Su usuario no está autorizado para esta operación.';
  if (/Failed to fetch|NetworkError|network|fetch failed|Load failed/i.test(m)) return 'Sin conexión con el servidor.';
  return m || 'Error desconocido del servidor.';
};
/** La planilla no puede recibir número oficial ahora: se guarda como pendiente (nunca se numera localmente). */
export class OfflineError extends Error {}
/** Conflictos de conciliación sin resolver: bloquean nuevas asignaciones oficiales. */
export class ConflictError extends OfflineError {}
export type Conflict = { numero: string; motivo: string };
async function conflicts(): Promise<Conflict[]> {
  return ((await db.settings.get('cloudConflicts'))?.value as Conflict[]) || [];
}
const reconciledKey = () => `cloudReconciled:${cloudConfig()?.url}`;
/** El servidor puede asignar números solo tras conciliar este dispositivo sin conflictos. */
async function assignBlocker(): Promise<OfflineError | null> {
  const c = await conflicts();
  if (c.length) return new ConflictError(`Hay ${c.length} conflicto(s) de consecutivos pendientes de revisión administrativa (${c.slice(0, 3).map(x => x.numero).join(', ')}${c.length > 3 ? '…' : ''}). No se asignan números oficiales hasta resolverlos.`);
  if (!(await db.settings.get(reconciledKey()))?.value) return new OfflineError('Este dispositivo aún no completó su primera sincronización con el servidor.');
  return null;
}
const isNetwork = (e: any) => /Failed to fetch|NetworkError|network|fetch failed|Load failed|Sin conexión/i.test(String(e?.message || e));

/* ---------------- Sesión ---------------- */
let started = false;
export async function initCloud() {
  if (started || !cloudConfig()) return;
  started = true;
  // Instalación configurada para numeración central: desde ahora nunca se numera localmente.
  if ((await getNumberingMode()) !== 'central') await db.settings.put({ key: 'numberingMode', value: 'central' });
  try {
    const c = await sb();
    // Devolución síncrona (recomendación vigente de auth-js): el trabajo asíncrono se programa aparte.
    c.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session) set({ status: 'signed-out', email: undefined, userId: undefined, role: undefined });
      else {
        const changed = state.userId !== session.user.id;
        set({ status: 'signed-in', email: session.user.email, userId: session.user.id });
        if (changed) setTimeout(() => void syncAll(), 0);
      }
    });
    const { data } = await c.auth.getSession();
    if (!data.session) set({ status: 'signed-out' });
  } catch (e) {
    set({ status: 'signed-out', lastError: friendly(e) });
  }
  window.addEventListener('online', () => void syncAll());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && Date.now() - (state.lastSync || 0) > 5 * 60_000 && void syncAll());
}

export async function signIn(email: string, password: string) {
  const c = await sb();
  const { error } = await c.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw Error(friendly(error));
  await syncAll();
  if (!state.role) throw Error('La sesión se inició, pero este usuario no está autorizado. El administrador debe registrarlo como miembro.');
}

export async function signOut() {
  const c = await sb();
  await c.auth.signOut({ scope: 'local' });
  set({ status: 'signed-out', email: undefined, userId: undefined, role: undefined });
}

/** Configuración en el dispositivo (prueba piloto, antes de definir las variables de compilación). */
export function saveDeviceConfig(url: string, key: string) {
  const u = url.trim().replace(/\/$/, '');
  if (!PROJECT_URL_RE.test(u)) throw Error('La URL debe ser la del proyecto: https://<id>.supabase.co');
  const err = checkPublicKey(key);
  if (err) throw Error(err);
  localStorage.setItem(CONFIG_KEY, JSON.stringify({ url: u, key: key.trim() }));
  location.reload();
}
export function clearDeviceConfig() {
  localStorage.removeItem(CONFIG_KEY);
  location.reload();
}

/* ---------------- Sincronización ---------------- */
let running: Promise<void> | null = null;
export function syncAll(): Promise<void> {
  if (running) return running;
  running = (async () => {
    if (state.status !== 'signed-in' || !navigator.onLine) return;
    set({ syncing: true, lastError: undefined });
    try {
      const c = await sb();
      const { data: m, error: em } = await c.from('miembros').select('rol').eq('user_id', state.userId!).maybeSingle();
      if (em) throw em;
      set({ role: (m?.rol as CloudRole) ?? null });
      if (!m) return;
      await reconcileLocalNumbers(c);
      await flushQueue(c);
      await syncCatalog(c);
      await syncRemesas(c);
      await assignPending();
      set({ lastSync: Date.now() });
      await db.settings.put({ key: 'cloudLastSync', value: Date.now() });
    } catch (e) {
      set({ lastError: friendly(e) });
    } finally {
      set({ syncing: false });
    }
  })().finally(() => (running = null));
  return running;
}

type Row = { codigo: string; codigo_corto: string; nombre_completo: string; nombre_planilla: string; activo: boolean; version: number };

/** Envía cambios locales del catálogo (solo administradores) y descarga el catálogo central. */
async function syncCatalog(c: SupabaseClient) {
  if (state.role === 'admin') {
    const dirty = (await db.workers.toArray()).filter(w => w.cloudDirty);
    if (dirty.length) {
      const { error } = await c.from('trabajadores').upsert(
        dirty.map(w => ({ codigo: w.code, codigo_corto: '', nombre_completo: w.fullName, nombre_planilla: w.name, activo: w.active })),
        { onConflict: 'codigo' },
      );
      if (error) throw error;
      await db.workers.bulkPut(dirty.map(w => ({ ...w, cloudDirty: false })));
    }
  }
  const { data, error } = await c.from('trabajadores').select('codigo,codigo_corto,nombre_completo,nombre_planilla,activo,version').order('codigo');
  if (error) throw error;
  const res = await applyCloudCatalog(data as Row[]);
  set({ remoteWorkers: (data as Row[]).length });
  return res;
}

/** Copia el catálogo central a IndexedDB sin borrar nada: corrige por código, fusiona códigos cortos y desactiva ficticios. */
export async function applyCloudCatalog(rows: Row[]) {
  return db.transaction('rw', db.workers, db.settings, async () => {
    const all = await db.workers.toArray();
    let added = 0;
    let updated = 0;
    for (const r of rows) {
      const short = r.codigo_corto || shortCodeOf(r.codigo);
      for (const old of all.filter(w => w.code !== r.codigo && (w.shortCode === short || shortCodeOf(w.code) === short) && w.source !== 'user')) await db.workers.delete(old.code);
      const cur = all.find(w => w.code === r.codigo);
      if (cur?.cloudDirty) continue; // cambio local pendiente de enviar
      const next: Worker = { code: r.codigo, shortCode: short, fullName: r.nombre_completo, name: r.nombre_planilla, active: r.activo, source: 'institutional', updatedAt: Date.now(), cloudVersion: r.version };
      if (!cur) added++;
      else if (cur.name !== next.name || cur.fullName !== next.fullName || cur.active !== next.active || cur.source !== 'institutional') updated++;
      await db.workers.put(next);
    }
    if (rows.length) await db.workers.toCollection().modify(w => void (w.source === 'demo' && (w.active = false)));
    await db.settings.put({ key: 'cloudCatalog', value: { at: Date.now(), count: rows.length, added, updated } });
    return { added, updated, total: rows.length };
  });
}

type RemesaRow = { id: string; prefijo: string; numero_inicial: number; pagina_inicial: number; total_paginas: number; ultimo_numero: number | null; activa: boolean; nota: string | null; registrada: string; cerrada: string | null };
async function syncRemesas(c: SupabaseClient) {
  const { data, error } = await c.from('remesas').select('*').order('registrada');
  if (error) throw error;
  const rows = data as RemesaRow[];
  if (!rows.length) return;
  const server: Remesa[] = rows.map(r => ({ id: r.id, prefix: r.prefijo, startNumber: r.numero_inicial, startPage: r.pagina_inicial, totalPages: r.total_paginas, registeredAt: Date.parse(r.registrada) || 0, note: r.nota || undefined, closedAt: r.cerrada ? Date.parse(r.cerrada) : undefined }));
  const local = ((await db.settings.get('remesas'))?.value as Remesa[]) || [];
  // El servidor es la referencia para las remesas que conoce; las locales se conservan como historial.
  await db.settings.put({ key: 'remesas', value: mergeRemesas(server, local) });
  const active = rows.find(r => r.activa);
  if (active) {
    await db.settings.put({ key: 'remesaActiva', value: active.id });
    await db.settings.put({ key: 'seriesPrefix', value: active.prefijo });
    const last = Number((await db.settings.get('last'))?.value || 0);
    if (active.ultimo_numero && active.ultimo_numero > last) await db.settings.put({ key: 'last', value: active.ultimo_numero });
  }
}

/** UUID estable por dispositivo y número, para planillas antiguas sin uuid y eliminadas (reintentos idempotentes). */
async function stableUuid(number: string) {
  let dev = (await db.settings.get('deviceId'))?.value as string | undefined;
  if (!dev) await db.settings.put({ key: 'deviceId', value: (dev = crypto.randomUUID()) });
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${dev}|${number}`))).slice(0, 16);
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = [...h].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/**
 * Conciliación del dispositivo: registra en el servidor los números usados localmente.
 * Si hay conflictos se identifican y se guardan, NO se dan por resueltos, no se modifica ninguna
 * planilla y se bloquean nuevas asignaciones oficiales hasta la revisión administrativa.
 */
async function reconcileLocalNumbers(c: SupabaseClient) {
  if ((await db.settings.get(reconciledKey()))?.value) return;
  const items: { numero: string; planilla_uid: string; estado: string; dispositivo: string }[] = [];
  const dev = deviceLabel();
  for (const r of await db.reports.toArray()) if (parseNumber(r.number)) items.push({ numero: r.number, planilla_uid: r.uuid || (await stableUuid(r.number)), estado: r.status === 'anulada' ? 'anulado' : 'asignado', dispositivo: dev });
  for (const d of await db.deleted.toArray()) if (parseNumber(d.number)) items.push({ numero: d.number, planilla_uid: await stableUuid(d.number), estado: 'eliminado', dispositivo: dev });
  let found: Conflict[] = [];
  if (items.length) {
    const { data, error } = await c.rpc('registrar_consecutivos_locales', { p_items: items });
    if (error) throw error;
    await db.settings.put({ key: 'cloudReconcile', value: { at: Date.now(), ...(data as object) } });
    found = ((data as { conflictos?: Conflict[] })?.conflictos || []).filter(x => x?.numero);
  }
  if (found.length) {
    await db.settings.put({ key: 'cloudConflicts', value: found });
    set({ conflicts: found.length });
    return; // sin marca de conciliación: se reintenta en la próxima sincronización
  }
  await db.settings.delete('cloudConflicts');
  set({ conflicts: 0 });
  await db.settings.put({ key: reconciledKey(), value: Date.now() });
}

/** Revisión administrativa: vuelve a conciliar tras corregir el registro en el servidor. */
export async function retryReconcile() {
  await db.settings.delete(reconciledKey());
  await syncAll();
  return conflicts();
}

/** Cambios de estado (anular/eliminar) pendientes de enviar. */
export async function queueMark(number: string, estado: 'anulado' | 'eliminado') {
  if ((await getNumberingMode()) !== 'central') return;
  const q = ((await db.settings.get('cloudQueue'))?.value as { numero: string; estado: string }[]) || [];
  await db.settings.put({ key: 'cloudQueue', value: [...q, { numero: number, estado }] });
  void syncAll();
}
async function flushQueue(c: SupabaseClient) {
  const q = ((await db.settings.get('cloudQueue'))?.value as { numero: string; estado: string }[]) || [];
  const rest = [...q];
  while (rest.length) {
    const it = rest[0];
    const { error } = await c.rpc('marcar_consecutivo', { p_numero: it.numero, p_estado: it.estado });
    if (error) break;
    rest.shift();
  }
  await db.settings.put({ key: 'cloudQueue', value: rest });
}

/* ---------------- Numeración central ---------------- */
export function deviceLabel() {
  const ua = navigator.userAgent;
  const kind = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iOS' : /Windows/i.test(ua) ? 'Windows' : /Mac/i.test(ua) ? 'Mac' : 'Otro';
  return `${kind}${matchMedia('(max-width: 900px)').matches ? ' · teléfono' : ''}`;
}

/** Asignador central: el servidor entrega número y página. Reintentar con el mismo uuid devuelve el mismo número. */
export const cloudAssigner: Assigner = async (report: Report) => {
  if (!report.uuid) throw Error('La planilla no tiene identificador.');
  if (!isCentral()) throw new OfflineError('Sin sesión iniciada en el catálogo central.');
  if (!navigator.onLine) throw new OfflineError('Sin conexión con el servidor.');
  const blocked = await assignBlocker();
  if (blocked) throw blocked;
  const c = await sb();
  let res;
  try {
    res = await c.rpc('asignar_consecutivo', { p_planilla: report.uuid, p_dispositivo: deviceLabel() });
  } catch (e) {
    if (isNetwork(e)) throw new OfflineError('Sin conexión con el servidor.');
    throw e;
  }
  if (res.error) {
    if (isNetwork(res.error)) throw new OfflineError('Sin conexión con el servidor.');
    throw Error(friendly(res.error));
  }
  const row = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!row?.numero) throw Error('El servidor no devolvió un consecutivo.');
  return { number: row.numero, page: row.pagina ?? null, remesaId: row.remesa_id ?? null };
};

/** Registra una remesa nueva en el servidor (solo administradores). */
export async function registerRemoteRemesa(input: { prefix: string; startNumber: number; startPage: number; totalPages: number; note?: string }) {
  const c = await sb();
  const { error } = await c.rpc('registrar_remesa', { p_prefijo: input.prefix, p_numero_inicial: input.startNumber, p_pagina_inicial: input.startPage, p_total_paginas: input.totalPages, p_nota: input.note || null });
  if (error) throw Error(friendly(error).replace('NUMERO_YA_UTILIZADO: ', '').replace('RANGO_SUPERPUESTO', 'El rango se superpone con otra remesa.'));
  await syncAll();
}

/** Publica en el catálogo central los trabajadores activos de este dispositivo (solo administradores). */
export async function publishLocalCatalog() {
  if (state.role !== 'admin') throw Error('Solo un administrador puede publicar el catálogo.');
  const ws = (await db.workers.toArray()).filter(w => w.active && w.source !== 'demo' && /^\d+(-\d+)?$/.test(w.code));
  await db.workers.bulkPut(ws.map(w => ({ ...w, cloudDirty: true })));
  await syncAll();
  if (state.lastError) throw Error(state.lastError);
  return ws.length;
}

/** Asigna número oficial, en orden de guardado, a las planillas que quedaron pendientes sin conexión. */
export async function assignPending(): Promise<{ assigned: string[]; failed?: string }> {
  const assigned: string[] = [];
  if (!isCentral() || !navigator.onLine || (await assignBlocker())) return { assigned };
  const list = await db.pending.orderBy('savedAt').toArray();
  for (const p of list) {
    try {
      const { savedAt: _s, lastError: _e, ...rest } = p;
      const r = await saveReport({ ...rest, number: '' } as Report, cloudAssigner);
      assigned.push(r.number);
    } catch (e) {
      const msg = e instanceof OfflineError ? e.message : friendly(e);
      await db.pending.update(p.uuid, { lastError: msg });
      if (assigned.length) notifyAssigned(assigned);
      return { assigned, failed: msg };
    }
  }
  if (assigned.length) notifyAssigned(assigned);
  return { assigned };
}
const assignedListeners = new Set<(n: string[]) => void>();
export const onPendingAssigned = (fn: (n: string[]) => void) => (assignedListeners.add(fn), () => void assignedListeners.delete(fn));
const notifyAssigned = (n: string[]) => assignedListeners.forEach(f => f(n));
