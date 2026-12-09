import { db, shortCodeOf, type Farm, type Responsible, type Service, type Worker } from './db';
import type { Data } from './store';

export type CatalogKind = 'workers' | 'responsibles' | 'farms' | 'lots' | 'services';
export const CSV_COLUMNS: Record<CatalogKind, string[]> = {
  workers: ['codigo_completo', 'nombre_completo', 'nombre_planilla', 'activo'],
  responsibles: ['codigo', 'nombre', 'activo'],
  farms: ['codigo', 'nombre', 'activa'],
  lots: ['hacienda', 'suerte', 'estado'],
  services: ['labor', 'descripcion_labor', 'servicio_sap', 'nombre_servicio', 'um', 'activo'],
};

const esc = (v: unknown) => {
  const s = String(v ?? '');
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const yes = (b: boolean | undefined) => (b === false ? 'no' : 'si');

export function toCSV(kind: CatalogKind, d: Data) {
  let rows: unknown[][] = [];
  if (kind === 'workers') rows = d.workers.filter(w => w.source !== 'demo').map(w => [w.code, w.fullName, w.name, yes(w.active)]);
  if (kind === 'responsibles') rows = d.responsibles.map(r => [r.code, r.name, yes(r.active)]);
  if (kind === 'farms') rows = d.farms.map(f => [f.code, f.name, yes(f.active)]);
  if (kind === 'lots') rows = d.farms.flatMap(f => f.lots.map(l => [f.code, l, f.inactiveLots?.includes(l) ? 'inactiva' : 'activa']));
  if (kind === 'services') rows = d.services.map(s => [s.labor, s.laborName, s.sap, s.name, s.unit, yes(s.active)]);
  return '﻿' + [CSV_COLUMNS[kind], ...rows].map(r => r.map(esc).join(';')).join('\r\n');
}

export function parseCSV(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const sep = (src.split(/\r?\n/)[0].match(/;/g)?.length || 0) >= (src.split(/\r?\n/)[0].match(/,/g)?.length || 0) ? ';' : src.includes('\t') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) row.push(cell.trim()), (cell = '');
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some(x => x)) rows.push(row);
      (row = []), (cell = '');
    } else cell += c;
  }
  row.push(cell.trim());
  if (row.some(x => x)) rows.push(row);
  return rows;
}

const truthy = (v: string | undefined) => !v || !/^(no|n|0|false|inactiv[oa])$/i.test(v.trim());

export type ImportPlan = { kind: CatalogKind; rows: string[][]; added: number; updated: number; unchanged: number; warnings: string[] };

export async function planImport(kind: CatalogKind, text: string): Promise<ImportPlan> {
  let rows = parseCSV(text);
  if (rows[0] && rows[0].some(c => /codigo|nombre|labor|hacienda|suerte/i.test(c))) rows = rows.slice(1);
  const need = { workers: 3, responsibles: 2, farms: 2, lots: 2, services: 5 }[kind];
  const plan: ImportPlan = { kind, rows: [], added: 0, updated: 0, unchanged: 0, warnings: [] };
  const seen = new Set<string>();
  for (const [i, r] of rows.entries()) {
    if (r.length < need || r.slice(0, need).some(x => !x)) {
      plan.warnings.push(`Fila ${i + 2}: faltan datos obligatorios; se omitirá.`);
      continue;
    }
    const key = kind === 'services' ? `${r[0]}|${r[2]}|${r[4]}` : kind === 'lots' ? `${r[0]}|${r[1]}` : r[0];
    if (seen.has(key)) {
      plan.warnings.push(`Fila ${i + 2}: clave repetida ${key}; se omitirá.`);
      continue;
    }
    seen.add(key);
    let old: unknown;
    if (kind === 'workers') {
      old = await db.workers.get(r[0]);
      const sc = shortCodeOf(r[0]);
      const clash = (await db.workers.where('shortCode').equals(sc).toArray()).find(w => w.code !== r[0]);
      if (clash) plan.warnings.push(`Fila ${i + 2}: el código de planilla ${sc} ya pertenece a ${clash.name} (${clash.code}).`);
    } else if (kind === 'responsibles') old = await db.responsibles.get(r[0]);
    else if (kind === 'farms') old = await db.farms.get(r[0]);
    else if (kind === 'lots') {
      const f = await db.farms.get(r[0]);
      if (!f) {
        plan.warnings.push(`Fila ${i + 2}: la hacienda ${r[0]} no existe; agréguela primero.`);
        continue;
      }
      old = f.lots.includes(r[1]) ? f : undefined;
    } else old = await db.services.get([r[0], r[2], r[4]]);
    old ? plan.updated++ : plan.added++;
    plan.rows.push(r);
  }
  return plan;
}

/** Importa sin borrar: agrega nuevos y actualiza existentes. */
export async function applyImport(plan: ImportPlan) {
  const { kind, rows } = plan;
  await db.transaction('rw', db.workers, db.responsibles, db.farms, db.services, async () => {
    for (const r of rows) {
      if (kind === 'workers') {
        const old = await db.workers.get(r[0]);
        const w: Worker = { code: r[0], shortCode: shortCodeOf(r[0]), fullName: r[1], name: r[2], active: truthy(r[3]), source: old?.source === 'institutional' ? 'institutional' : 'user', updatedAt: Date.now() };
        await db.workers.put(w);
      } else if (kind === 'responsibles') await db.responsibles.put({ code: r[0], name: r[1], active: truthy(r[2]) } as Responsible);
      else if (kind === 'farms') {
        const old = await db.farms.get(r[0]);
        await db.farms.put({ ...(old || { lots: [], inactiveLots: [] }), code: r[0], name: r[1], active: truthy(r[2]) } as Farm);
      } else if (kind === 'lots') {
        const f = (await db.farms.get(r[0]))!;
        const inactive = /inactiv/i.test(r[2] || '');
        const lots = f.lots.includes(r[1]) ? f.lots : [...f.lots, r[1]];
        const set = new Set(f.inactiveLots || []);
        inactive ? set.add(r[1]) : set.delete(r[1]);
        await db.farms.put({ ...f, lots, inactiveLots: [...set] });
      } else await db.services.put({ labor: r[0], laborName: r[1], sap: r[2], name: r[3], unit: r[4], active: truthy(r[5]) } as Service);
    }
  });
}
