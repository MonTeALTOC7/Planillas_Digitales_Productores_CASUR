import { db, type Report } from './db';
import { queueMark } from './cloud';

/** Anular: la planilla se conserva, identificada como anulada. Su número no se libera. */
export async function voidReport(id: number, reason: string) {
  await db.reports.update(id, { status: 'anulada', voidedAt: Date.now(), voidReason: reason.trim() || undefined });
  const r = await db.reports.get(id);
  if (r) await queueMark(r.number, 'anulado');
}

/**
 * Eliminar: retira la planilla del historial operativo y conserva un registro mínimo
 * del consecutivo utilizado y la fecha de eliminación. El número nunca se reutiliza.
 */
export async function deleteReports(ids: number[]) {
  const removed = await db.transaction('rw', db.reports, db.deleted, async () => {
    const now = Date.now();
    const removed: Report[] = [];
    for (const id of ids) {
      const r = await db.reports.get(id);
      if (!r) continue;
      await db.deleted.put({ number: r.number, date: r.date, author: r.author, authorCode: r.authorCode, lines: r.lines.length, deletedAt: now, page: r.page, remesaId: r.remesaId });
      await db.reports.delete(id);
      removed.push(r);
    }
    return removed;
  });
  for (const r of removed) await queueMark(r.number, 'eliminado');
  return removed;
}
