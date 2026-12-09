import { db, type Report } from './db';

/**
 * Control de consecutivos por remesa de formularios físicos.
 *
 * Una remesa es un paquete de planillas físicas numeradas. La remesa inicial tiene 500 páginas;
 * las páginas 1–199 se utilizaron antes de la aplicación, de modo que la primera planilla digital
 * es A180112 = página 200 y la última es A180412 = página 500.
 *
 *   página = páginaInicial + (número − númeroInicial)
 *
 * La página es solo de control interno: nunca se imprime en PDF, Excel ni PNG.
 */
export type Remesa = {
  id: string;
  prefix: string;
  /** Consecutivo que corresponde a la página inicial. */
  startNumber: number;
  /** Primera página disponible para la aplicación. */
  startPage: number;
  /** Total de páginas recibidas en la remesa. */
  totalPages: number;
  registeredAt: number;
  note?: string;
  closedAt?: number;
};

export const INITIAL_REMESA: Remesa = {
  id: 'A180112',
  prefix: 'A',
  startNumber: 180112,
  startPage: 200,
  totalPages: 500,
  registeredAt: 0,
  note: 'Remesa inicial. Páginas 1 a 199 utilizadas antes de la aplicación.',
};

export const parseNumber = (n: string) => {
  const m = String(n || '').match(/^([A-Za-z]*)(\d+)$/);
  return m ? { prefix: m[1].toUpperCase(), seq: Number(m[2]) } : null;
};

/** Último consecutivo de la remesa (corresponde a la última página). */
export const remesaEnd = (r: Remesa) => r.startNumber + (r.totalPages - r.startPage);
/** Página física de un consecutivo dentro de la remesa, o null si no pertenece a ella. */
export const pageFor = (r: Remesa, seq: number) => (seq >= r.startNumber && seq <= remesaEnd(r) ? r.startPage + (seq - r.startNumber) : null);

export async function getRemesas(): Promise<Remesa[]> {
  const v = (await db.settings.get('remesas'))?.value;
  return Array.isArray(v) && v.length ? v : [INITIAL_REMESA];
}
export async function activeRemesa(): Promise<Remesa> {
  const all = await getRemesas();
  const id = (await db.settings.get('remesaActiva'))?.value;
  return all.find(r => r.id === id) || all[all.length - 1];
}
/** Remesa a la que pertenece un número (para mostrar la página de planillas ya guardadas). */
export function remesaOf(remesas: Remesa[], number: string) {
  const p = parseNumber(number);
  if (!p) return null;
  const r = remesas.find(x => x.prefix === p.prefix && pageFor(x, p.seq) !== null);
  return r ? { remesa: r, page: pageFor(r, p.seq)! } : null;
}

/** Mayor número utilizado (planillas existentes + eliminadas) para una serie. */
async function highestUsed(prefix: string) {
  let max = 0;
  const scan = (n: string) => {
    const p = parseNumber(n);
    if (p && p.prefix === prefix && p.seq > max) max = p.seq;
  };
  await db.reports.each(r => scan(r.number));
  await db.deleted.each(d => scan(d.number));
  return max;
}

export type NextInfo = {
  remesa: Remesa;
  /** Próximo número, o null si la remesa está agotada. */
  number: string | null;
  page: number | null;
  seq: number;
  exhausted: boolean;
  /** Último número utilizado dentro de la remesa activa. */
  lastUsed: { number: string; page: number } | null;
  /** Mayor número utilizado en la serie (dentro o fuera de la remesa). */
  highest: number;
  remaining: number;
  /** Porcentaje de páginas utilizadas de la remesa (incluye las anteriores a la aplicación). */
  usedPct: number;
};

/** Calcula el próximo consecutivo sin reservarlo. Nunca retrocede ni reutiliza. */
export async function nextInfo(): Promise<NextInfo> {
  const r = await activeRemesa();
  const last = (await db.settings.get('seriesPrefix'))?.value === r.prefix ? Number((await db.settings.get('last'))?.value || 0) : 0;
  const highest = Math.max(last, await highestUsed(r.prefix));
  const seq = Math.max(highest + 1, r.startNumber);
  const end = remesaEnd(r);
  const exhausted = seq > end;
  const lastSeq = Math.min(highest, end);
  const lastUsed = lastSeq >= r.startNumber ? { number: `${r.prefix}${lastSeq}`, page: pageFor(r, lastSeq)! } : null;
  const pagesUsed = lastUsed ? lastUsed.page : r.startPage - 1;
  return {
    remesa: r,
    number: exhausted ? null : `${r.prefix}${seq}`,
    page: exhausted ? null : pageFor(r, seq),
    seq,
    exhausted,
    lastUsed,
    highest,
    remaining: exhausted ? 0 : end - seq + 1,
    usedPct: Math.round((pagesUsed / r.totalPages) * 1000) / 10,
  };
}

export async function peekNext(): Promise<string> {
  return (await nextInfo()).number || '';
}

export const exhaustedMessage = (r: Remesa) =>
  `Remesa agotada: se utilizó ${r.prefix}${remesaEnd(r)} (página ${r.totalPages} de ${r.totalPages}). Registre una nueva remesa en Catálogos → Configuración antes de guardar.`;

/** Asignador de número. Por defecto es local; en modo central se sustituye por el servidor. */
export type Assigner = (report: Report) => Promise<{ number: string; page: number | null; remesaId: string | null }>;

let saving: Promise<unknown> = Promise.resolve();

/**
 * Guarda una planilla. Las nuevas reciben consecutivo y página dentro de una transacción.
 * Editar, exportar, imprimir o compartir nunca cambian el número ni la página. Las llamadas se
 * serializan para impedir dobles clics o guardados simultáneos.
 */
export function saveReport(report: Report, assign?: Assigner): Promise<Report> {
  const run = saving.then(async () => {
    const now = Date.now();
    if (report.id) {
      return db.transaction('rw', db.reports, async () => {
        const stored = await db.reports.get(report.id!);
        if (!stored) throw Error('La planilla ya no existe en este dispositivo.');
        if (stored.status === 'anulada') throw Error(`La planilla ${stored.number} está anulada y no puede modificarse.`);
        const updated: Report = { ...report, number: stored.number, page: stored.page, remesaId: stored.remesaId, status: stored.status || 'vigente', demo: stored.demo, createdAt: stored.createdAt, updatedAt: now };
        await db.reports.put(updated);
        return updated;
      });
    }
    // Asignación externa (servidor): primero se obtiene el número, luego se guarda localmente.
    if (assign) {
      const a = await assign(report);
      return db.transaction('rw', db.reports, db.settings, db.deleted, db.pending, async () => {
        const dup = await db.reports.where('number').equals(a.number).first();
        if (dup && report.uuid && dup.uuid === report.uuid) return dup; // reintento idempotente
        if (dup || (await db.deleted.get(a.number))) throw Error(`El número ${a.number} ya existe en este dispositivo. No se guardó para evitar un duplicado.`);
        const saved: Report = { ...report, number: a.number, page: a.page ?? undefined, remesaId: a.remesaId ?? undefined, status: 'vigente', demo: false, createdAt: now, updatedAt: now };
        delete saved.id;
        delete (saved as any).savedAt;
        delete (saved as any).lastError;
        const id = await db.reports.add(saved);
        if (report.uuid) await db.pending.delete(report.uuid);
        const p = parseNumber(a.number);
        if (p) {
          const last = Number((await db.settings.get('last'))?.value || 0);
          if (p.seq > last) await db.settings.put({ key: 'last', value: p.seq });
        }
        return { ...saved, id };
      });
    }
    return db.transaction('rw', db.reports, db.settings, db.deleted, async () => {
      // Nunca se recurre al asignador local en un dispositivo con numeración central.
      if ((await db.settings.get('numberingMode'))?.value === 'central') throw Error('Este dispositivo usa numeración central: el número lo asigna el servidor. No se asignó ningún número local.');
      const info = await nextInfo();
      if (info.exhausted || !info.number) throw Error(exhaustedMessage(info.remesa));
      let seq = info.seq;
      while ((await db.reports.where('number').equals(`${info.remesa.prefix}${seq}`).count()) || (await db.deleted.get(`${info.remesa.prefix}${seq}`))) seq++;
      const page = pageFor(info.remesa, seq);
      if (page === null) throw Error(exhaustedMessage(info.remesa));
      const saved: Report = { ...report, number: `${info.remesa.prefix}${seq}`, page, remesaId: info.remesa.id, status: 'vigente', demo: false, createdAt: now, updatedAt: now };
      delete saved.id;
      const id = await db.reports.add(saved);
      await db.settings.bulkPut([
        { key: 'last', value: seq },
        { key: 'seriesPrefix', value: info.remesa.prefix },
      ]);
      return { ...saved, id };
    });
  });
  saving = run.catch(() => undefined);
  return run;
}

/** Registra una nueva remesa y la deja activa. Conserva el historial y valida colisiones. */
export async function registerRemesa(input: { prefix: string; startNumber: number; startPage: number; totalPages: number; note?: string }) {
  const prefix = input.prefix.trim().toUpperCase();
  const { startNumber, startPage, totalPages } = input;
  if (!/^[A-Z]{1,3}$/.test(prefix)) throw Error('La serie debe tener de una a tres letras.');
  if (!Number.isInteger(totalPages) || totalPages < 1 || totalPages > 100000) throw Error('El total de páginas no es válido.');
  if (!Number.isInteger(startPage) || startPage < 1 || startPage > totalPages) throw Error(`La página inicial debe estar entre 1 y ${totalPages}.`);
  if (!Number.isInteger(startNumber) || startNumber < 1) throw Error('El consecutivo inicial no es válido.');
  return db.transaction('rw', db.reports, db.settings, db.deleted, async () => {
    const remesas = await getRemesas();
    const last = (await db.settings.get('seriesPrefix'))?.value === prefix ? Number((await db.settings.get('last'))?.value || 0) : 0;
    const used = Math.max(last, await highestUsed(prefix));
    if (startNumber <= used) throw Error(`La serie ${prefix} ya utilizó hasta ${prefix}${used}. El consecutivo inicial debe ser mayor.`);
    const r: Remesa = { id: `${prefix}${startNumber}`, prefix, startNumber, startPage, totalPages, registeredAt: Date.now(), note: input.note?.trim() || undefined };
    const end = remesaEnd(r);
    const clash = remesas.find(x => x.prefix === prefix && !(end < x.startNumber || startNumber > remesaEnd(x)));
    if (clash) throw Error(`El rango ${prefix}${startNumber}–${prefix}${end} se superpone con la remesa ${clash.id}.`);
    const activeId = (await db.settings.get('remesaActiva'))?.value;
    const next = remesas.map(x => (x.id === activeId || (!activeId && x === remesas[remesas.length - 1]) ? { ...x, closedAt: x.closedAt || Date.now() } : x)).concat(r);
    await db.settings.bulkPut([
      { key: 'remesas', value: next },
      { key: 'remesaActiva', value: r.id },
      { key: 'seriesPrefix', value: prefix },
    ]);
    return r;
  });
}

/** Une historiales de remesas (respaldo/restauración) sin perder ninguna. */
export function mergeRemesas(a: Remesa[] = [], b: Remesa[] = []) {
  const map = new Map<string, Remesa>();
  for (const r of [...a, ...b]) if (r && r.id && !map.has(r.id)) map.set(r.id, r);
  return [...map.values()].sort((x, y) => x.registeredAt - y.registeredAt);
}
