import { useLiveQuery } from 'dexie-react-hooks';
import { db, serviceKey, type Farm, type Service, type Worker, type Responsible, type Report, type DeletedReport, type PendingReport } from './db';
import type { ComboOption } from '../components/Combo';

export type Data = {
  ready: boolean;
  workers: Worker[];
  responsibles: Responsible[];
  farms: Farm[];
  services: Service[];
  reports: Report[];
  deleted: DeletedReport[];
  pending: PendingReport[];
  settings: Record<string, any>;
};

const EMPTY: Data = { ready: false, workers: [], responsibles: [], farms: [], services: [], reports: [], deleted: [], pending: [], settings: {} };

export function useData(): Data {
  return (
    useLiveQuery(async () => {
      const [workers, responsibles, farms, services, reports, deleted, pending, settings] = await Promise.all([
        db.workers.toArray(),
        db.responsibles.toArray(),
        db.farms.toArray(),
        db.services.toArray(),
        db.reports.toArray(),
        db.deleted.toArray(),
        db.pending.orderBy('savedAt').toArray(),
        db.settings.toArray(),
      ]);
      workers.sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'es'));
      farms.sort((a, b) => (a.code === '993' ? -1 : b.code === '993' ? 1 : a.code.localeCompare(b.code, undefined, { numeric: true })));
      return { ready: true, workers, responsibles, farms, services, reports, deleted, pending, settings: Object.fromEntries(settings.filter(s => s.key !== 'draft').map(s => [s.key, s.value])) };
    }, []) || EMPTY
  );
}

export const isLotInactive = (f: Farm | undefined, lot: string) => !!f?.inactiveLots?.includes(lot);

/** Suertes: activas primero, luego inactivas; orden natural conservando ceros y alfanuméricos. */
export function sortedLots(f: Farm | undefined) {
  if (!f) return [];
  return [...f.lots].sort((a, b) => Number(isLotInactive(f, a)) - Number(isLotInactive(f, b)) || a.localeCompare(b, undefined, { numeric: true }));
}

export const farmOptions = (farms: Farm[], includeInactive = false): ComboOption[] =>
  farms
    .filter(f => includeInactive || f.active !== false)
    .map(f => ({ value: f.code, label: f.code, detail: f.name, badges: f.active === false ? [{ text: 'Inactiva', tone: 'warn' as const }] : undefined }));

export const lotOptions = (f: Farm | undefined): ComboOption[] =>
  sortedLots(f).map(l => {
    const inactive = isLotInactive(f, l);
    return { value: l, label: l, detail: inactive ? undefined : 'Activa', group: inactive ? 'Inactivas · seleccionables si necesita reportarlas' : 'Activas', muted: inactive, badges: inactive ? [{ text: 'Inactiva', tone: 'warn' as const }] : undefined };
  });

export const laborOptions = (services: Service[]): ComboOption[] => {
  const map = new Map<string, ComboOption>();
  for (const s of services.filter(x => x.active !== false)) {
    const o = map.get(s.labor) || { value: s.labor, label: s.labor, detail: s.laborName, search: '', badges: [] as ComboOption['badges'] };
    o.search += ` ${s.sap} ${s.name}`;
    map.set(s.labor, o);
  }
  for (const o of map.values()) {
    const n = services.filter(s => s.labor === o.value && s.active !== false).length;
    o.badges = n > 1 ? [{ text: `${n} servicios`, tone: 'info' }] : undefined;
  }
  return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
};

/** Servicios SAP: si hay labor seleccionada, primero los de esa labor y luego coincidencias de otras. */
export const serviceOptions = (services: Service[], labor: string): ComboOption[] => {
  const act = services.filter(x => x.active !== false);
  const mk = (s: Service, group?: string): ComboOption => ({
    value: serviceKey(s),
    label: s.sap,
    detail: s.name,
    search: `${s.labor} ${s.laborName} ${s.unit}`,
    group,
    badges: [
      { text: s.labor, tone: 'info' },
      { text: s.unit, tone: 'muted' },
    ],
  });
  if (!labor) return act.map(s => mk(s)).sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value));
  return [...act.filter(s => s.labor === labor).map(s => mk(s, `Servicios de ${labor}`)), ...act.filter(s => s.labor !== labor).map(s => mk(s, 'Otras labores'))];
};

export const workerOptions = (workers: Worker[], current?: { code: string; name: string }): ComboOption[] => {
  const opts: ComboOption[] = workers
    .filter(w => w.active)
    .map(w => ({ value: w.code, label: w.name, detail: w.shortCode, search: `${w.code} ${w.fullName}` }));
  if (current && !opts.some(o => o.value === current.code)) opts.unshift({ value: current.code, label: current.name, detail: 'Histórico', muted: true });
  return opts;
};

export const responsibleOptions = (rs: Responsible[], includeCode?: string): ComboOption[] =>
  rs
    .filter(r => r.active || r.code === includeCode)
    .map(r => ({ value: r.code, label: r.name, detail: r.code, badges: r.active ? undefined : [{ text: 'Inactivo', tone: 'warn' as const }] }));
