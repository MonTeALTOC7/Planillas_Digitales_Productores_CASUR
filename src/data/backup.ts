import { db, isDeviceSetting, stickyMode, type Worker, type Responsible, type Farm, type Service, type Report, type DeletedReport, type PendingReport, type Setting } from './db';
import { mergeRemesas, parseNumber } from './numbering';

export const APP_VERSION = __APP_VERSION__;
/** Nunca viajan en el respaldo: el PIN y el borrador en edición (son del dispositivo). */
const EXCLUDED_SETTINGS = new Set(['pinHash', 'draft']);
const ALL = () => [db.workers, db.responsibles, db.farms, db.services, db.reports, db.deleted, db.settings, db.pending];

export type Backup = {
  app: 'planillas-casur';
  /** 3: incluye planillas pendientes de número (V0.3.0). */
  format: 2 | 3;
  version: string;
  exportedAt: string;
  workers: Worker[];
  responsibles: Responsible[];
  farms: Farm[];
  services: Service[];
  reports: Report[];
  deleted: DeletedReport[];
  settings: Setting[];
  pending: PendingReport[];
};

export async function createBackup(): Promise<Backup> {
  const [workers, responsibles, farms, services, reports, deleted, settings, pending] = await Promise.all([
    db.workers.toArray(),
    db.responsibles.toArray(),
    db.farms.toArray(),
    db.services.toArray(),
    db.reports.toArray(),
    db.deleted.toArray(),
    db.settings.toArray(),
    db.pending.toArray(),
  ]);
  return { app: 'planillas-casur', format: 3, version: APP_VERSION, exportedAt: new Date().toISOString(), workers, responsibles, farms, services, reports, deleted, settings: settings.filter(s => !EXCLUDED_SETTINGS.has(s.key)), pending };
}

export function parseBackup(text: string): Backup {
  let d: any;
  try {
    d = JSON.parse(text);
  } catch {
    throw Error('El archivo no es un JSON válido.');
  }
  // Respaldo de V0.1.0 (sin encabezado)
  if (!d.app && Array.isArray(d.workers) && Array.isArray(d.reports)) d = { app: 'planillas-casur', format: 1, version: '0.1.0', exportedAt: '', deleted: [], ...d };
  if (d.app !== 'planillas-casur') throw Error('El archivo no es un respaldo de Planillas Digitales CASUR.');
  for (const k of ['workers', 'responsibles', 'farms', 'services', 'reports', 'deleted', 'settings', 'pending']) if (!Array.isArray(d[k])) d[k] = [];
  d.pending = d.pending.filter((p: any) => p && typeof p.uuid === 'string' && Array.isArray(p.lines));
  d.workers = d.workers.map((w: any) => ({ shortCode: w.code, fullName: w.name, source: 'user', active: true, ...w }));
  return d as Backup;
}

export type Review = {
  counts: Record<string, { incoming: number; new: number; existing: number; conflicts: number }>;
  reportConflicts: string[];
  deletedCollisions: string[];
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export async function reviewBackup(b: Backup): Promise<Review> {
  const counts: Review['counts'] = {};
  const tally = async <T,>(name: string, rows: T[], get: (r: T) => Promise<unknown>) => {
    const c = { incoming: rows.length, new: 0, existing: 0, conflicts: 0 };
    for (const r of rows) {
      const old = await get(r);
      if (!old) c.new++;
      else if (same(old, r)) c.existing++;
      else c.conflicts++;
    }
    counts[name] = c;
  };
  await tally('Trabajadores', b.workers, r => db.workers.get(r.code));
  await tally('Responsables', b.responsibles, r => db.responsibles.get(r.code));
  await tally('Haciendas', b.farms, r => db.farms.get(r.code));
  await tally('Servicios', b.services, r => db.services.get([r.labor, r.sap, r.unit]));
  const reportConflicts: string[] = [];
  const deletedCollisions: string[] = [];
  const rc = { incoming: b.reports.length, new: 0, existing: 0, conflicts: 0 };
  for (const r of b.reports) {
    const old = await db.reports.where('number').equals(r.number).first();
    if (await db.deleted.get(r.number)) {
      deletedCollisions.push(r.number);
      rc.conflicts++;
    } else if (!old) rc.new++;
    else if (same({ ...old, id: undefined }, { ...r, id: undefined })) rc.existing++;
    else {
      rc.conflicts++;
      reportConflicts.push(r.number);
    }
  }
  counts['Planillas'] = rc;
  const pc = { incoming: b.pending.length, new: 0, existing: 0, conflicts: 0 };
  for (const p of b.pending) (await db.pending.get(p.uuid)) || (await reportByUuid(p.uuid)) ? pc.existing++ : pc.new++;
  if (b.pending.length) counts['Pendientes de número'] = pc;
  return { counts, reportConflicts, deletedCollisions };
}

/** Combina sin sobrescribir: solo agrega lo que no existe. Nunca reduce el consecutivo. */
export async function mergeBackup(b: Backup) {
  return db.transaction('rw', ALL(), async () => {
    let added = 0;
    for (const w of b.workers) if (!(await db.workers.get(w.code))) (await db.workers.add(w), added++);
    for (const r of b.responsibles) if (!(await db.responsibles.get(r.code))) (await db.responsibles.add(r), added++);
    for (const f of b.farms) {
      const old = await db.farms.get(f.code);
      if (!old) (await db.farms.add(f), added++);
      else await db.farms.put({ ...old, lots: [...new Set([...old.lots, ...f.lots])] });
    }
    for (const s of b.services) if (!(await db.services.get([s.labor, s.sap, s.unit]))) (await db.services.add(s), added++);
    for (const d of b.deleted) if (!(await db.deleted.get(d.number))) await db.deleted.add(d);
    for (const r of b.reports) {
      if ((await db.reports.where('number').equals(r.number).count()) || (await db.deleted.get(r.number))) continue;
      const { id, ...copy } = r;
      await db.reports.add({ status: 'vigente', ...copy });
      added++;
    }
    added += await addPending(b.pending);
    await syncCounter(b.settings);
    await keepMode(b.settings);
    return added;
  });
}

/** Reemplaza todo (operación destructiva protegida con PIN en la interfaz). */
export async function replaceWithBackup(b: Backup) {
  return db.transaction('rw', ALL(), async () => {
    // Del dispositivo se conservan: PIN, borrador, modo de numeración y controles centrales,
    // el catálogo institucional y las planillas pendientes de número.
    const device = (await db.settings.toArray()).filter(s => isDeviceSetting(s.key));
    const institutional = (await db.workers.toArray()).filter(w => w.source === 'institutional');
    const instSettings = (await db.settings.bulkGet(['institutionalVersion', 'institutionalAppliedAt'])).filter(Boolean) as Setting[];
    const keepLast = Number((await db.settings.get('last'))?.value || 0);
    const keepRemesas = (await db.settings.get('remesas'))?.value;
    const keepActive = await db.settings.get('remesaActiva');
    await Promise.all([db.workers.clear(), db.responsibles.clear(), db.farms.clear(), db.services.clear(), db.reports.clear(), db.deleted.clear(), db.settings.clear()]);
    await db.workers.bulkPut(b.workers);
    await db.responsibles.bulkPut(b.responsibles);
    await db.farms.bulkPut(b.farms);
    await db.services.bulkPut(b.services);
    await db.reports.bulkAdd(b.reports.map(({ id, ...r }) => ({ status: 'vigente' as const, ...r })));
    await db.deleted.bulkPut(b.deleted);
    await db.settings.bulkPut(b.settings.filter(s => !EXCLUDED_SETTINGS.has(s.key) && !isDeviceSetting(s.key)));
    await db.settings.bulkPut(device);
    // El catálogo institucional del dispositivo sigue disponible si el respaldo no lo incluye.
    const incoming = new Set(b.workers.map(w => w.code));
    const missing = institutional.filter(w => !incoming.has(w.code));
    if (missing.length) {
      await db.workers.bulkPut(missing);
      if (!b.settings.some(s => s.key === 'institutionalVersion')) await db.settings.bulkPut(instSettings);
    }
    await addPending(b.pending);
    await keepMode(b.settings, device.find(s => s.key === 'numberingMode')?.value);
    // El historial de remesas nunca se pierde: se une con el del respaldo.
    await db.settings.put({ key: 'remesas', value: mergeRemesas(keepRemesas, b.settings.find(s => s.key === 'remesas')?.value) });
    if (keepActive) await db.settings.put(keepActive);
    // El consecutivo de este dispositivo nunca retrocede, aun después de restaurar.
    await db.settings.put({ key: 'last', value: Math.max(keepLast, Number(b.settings.find(s => s.key === 'last')?.value || 0)) });
  });
}

const reportByUuid = (uuid: string) => db.reports.filter(r => r.uuid === uuid).first();

/** Agrega pendientes por UUID: sin duplicar y sin reintroducir las que ya recibieron número. */
async function addPending(list: PendingReport[] = []) {
  let n = 0;
  for (const p of list) {
    if ((await db.pending.get(p.uuid)) || (await reportByUuid(p.uuid))) continue;
    await db.pending.add(p);
    n++;
  }
  return n;
}

/** El modo central nunca se revierte a local por una restauración. */
async function keepMode(settings: Setting[], before?: unknown) {
  const cur = before ?? (await db.settings.get('numberingMode'))?.value;
  await db.settings.put({ key: 'numberingMode', value: stickyMode(cur, settings.find(s => s.key === 'numberingMode')?.value) });
}

async function syncCounter(settings: Setting[]) {
  const localRemesas = (await db.settings.get('remesas'))?.value;
  await db.settings.put({ key: 'remesas', value: mergeRemesas(localRemesas, settings.find(s => s.key === 'remesas')?.value) });
  const incoming = Number(settings.find(s => s.key === 'last')?.value || 0);
  const current = Number((await db.settings.get('last'))?.value || 0);
  let max = Math.max(incoming, current);
  await db.reports.each(r => {
    const p = parseNumber(r.number);
    if (p && p.prefix === 'A') max = Math.max(max, p.seq);
  });
  await db.settings.put({ key: 'last', value: max });
}

/**
 * Restablece datos (PIN). Conserva el registro de consecutivos utilizados para no reutilizarlos,
 * el catálogo institucional de trabajadores, el borrador en edición, las planillas pendientes de
 * número, el modo de numeración y las remesas.
 */
export async function resetAll() {
  return db.transaction('rw', ALL(), async () => {
    const reports = await db.reports.toArray();
    const now = Date.now();
    for (const r of reports) if (!(await db.deleted.get(r.number))) await db.deleted.add({ number: r.number, date: r.date, author: r.author, authorCode: r.authorCode, lines: r.lines.length, deletedAt: now, page: r.page, remesaId: r.remesaId });
    const keep = (await db.settings.toArray()).filter(s => isDeviceSetting(s.key) || ['last', 'seriesPrefix', 'remesas', 'remesaActiva', 'institutionalVersion', 'institutionalAppliedAt'].includes(s.key));
    const institutional = (await db.workers.toArray()).filter(w => w.source === 'institutional');
    await Promise.all([db.workers.clear(), db.responsibles.clear(), db.farms.clear(), db.services.clear(), db.reports.clear(), db.settings.clear()]);
    await db.settings.bulkPut(keep);
    await db.workers.bulkPut(institutional);
  });
}
