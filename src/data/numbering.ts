import { db, type Report } from './db';

/** Informe histórico inicial. El primer consecutivo nuevo será A179938 o el siguiente libre. */
export const BASE_SERIES = 'A';
export const BASE_LAST = 179937;

export const parseNumber = (n: string) => {
  const m = String(n || '').match(/^([A-Za-z]*)(\d+)$/);
  return m ? { prefix: m[1].toUpperCase(), seq: Number(m[2]) } : null;
};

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

export async function currentSeries() {
  return String((await db.settings.get('seriesPrefix'))?.value || BASE_SERIES);
}

/** Siguiente consecutivo: mayor entre el contador persistente y el mayor número asignado, más uno. */
export async function peekNext(): Promise<string> {
  const prefix = await currentSeries();
  const last = Number((await db.settings.get('last'))?.value || 0);
  const base = prefix === BASE_SERIES ? BASE_LAST : 0;
  return `${prefix}${Math.max(last, base, await highestUsed(prefix)) + 1}`;
}

let saving: Promise<unknown> = Promise.resolve();

/**
 * Guarda una planilla. Las nuevas reciben consecutivo dentro de una transacción.
 * Editar, exportar, imprimir o compartir nunca cambian el número. Las llamadas se serializan
 * para impedir dobles clics o guardados simultáneos.
 */
export function saveReport(report: Report): Promise<Report> {
  const run = saving.then(() =>
    db.transaction('rw', db.reports, db.settings, db.deleted, async () => {
      const now = Date.now();
      if (report.id) {
        const stored = await db.reports.get(report.id);
        if (!stored) throw Error('La planilla ya no existe en este dispositivo.');
        if (stored.status === 'anulada') throw Error(`La planilla ${stored.number} está anulada y no puede modificarse.`);
        const updated: Report = { ...report, number: stored.number, status: stored.status || 'vigente', demo: stored.demo, createdAt: stored.createdAt, updatedAt: now };
        await db.reports.put(updated);
        return updated;
      }
      const prefix = await currentSeries();
      const last = Number((await db.settings.get('last'))?.value || 0);
      const base = prefix === BASE_SERIES ? BASE_LAST : 0;
      let n = Math.max(last, base, await highestUsed(prefix)) + 1;
      while ((await db.reports.where('number').equals(`${prefix}${n}`).count()) || (await db.deleted.get(`${prefix}${n}`))) n++;
      const saved: Report = { ...report, number: `${prefix}${n}`, status: 'vigente', demo: false, createdAt: now, updatedAt: now };
      delete saved.id;
      const id = await db.reports.add(saved);
      await db.settings.put({ key: 'last', value: n });
      return { ...saved, id };
    }),
  );
  saving = run.catch(() => undefined);
  return run;
}

/** Cambia la serie o el próximo número verificando que no existan colisiones. */
export async function configureSeries(prefix: string, nextNumber: number) {
  prefix = prefix.trim().toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(prefix)) throw Error('La serie debe tener de una a tres letras.');
  if (!Number.isInteger(nextNumber) || nextNumber < 1) throw Error('El número inicial no es válido.');
  return db.transaction('rw', db.reports, db.settings, db.deleted, async () => {
    const used = await highestUsed(prefix);
    if (nextNumber <= used) throw Error(`La serie ${prefix} ya utilizó hasta ${prefix}${used}. El número debe ser mayor.`);
    if (prefix === BASE_SERIES && nextNumber <= BASE_LAST) throw Error(`El número debe ser mayor que ${BASE_SERIES}${BASE_LAST}.`);
    await db.settings.put({ key: 'seriesPrefix', value: prefix });
    await db.settings.put({ key: 'last', value: nextNumber - 1 });
  });
}
