import Dexie, { type Table } from 'dexie';

export type WorkerSource = 'institutional' | 'user' | 'demo';
export type Worker = {
  /** Código completo (clave). Ej.: 2-000123 */
  code: string;
  /** Código para planilla. Ej.: 2279 */
  shortCode: string;
  /** Nombre completo */
  fullName: string;
  /** Nombre corto para planilla */
  name: string;
  active: boolean;
  source: WorkerSource;
  updatedAt?: number;
  /** Cambio local pendiente de enviar al catálogo central (solo administradores). */
  cloudDirty?: boolean;
  cloudVersion?: number;
};
export type Responsible = { code: string; name: string; role?: string; active: boolean };
export type Farm = { code: string; name: string; lots: string[]; inactiveLots?: string[]; active?: boolean };
export type Service = { labor: string; laborName: string; sap: string; name: string; unit: string; active?: boolean };

export type LineWorker = { code: string; shortCode?: string; name: string; fullName?: string };
export type Line = {
  uid?: string;
  worker: LineWorker;
  farm: string;
  lot: string;
  labor: string;
  sap: string;
  activity: string;
  unit: string;
  quantity: string;
};
export type ReportStatus = 'vigente' | 'anulada';
export type Report = {
  id?: number;
  number: string;
  date: string;
  lines: Line[];
  author: string;
  authorCode: string;
  status?: ReportStatus;
  demo?: boolean;
  createdAt?: number;
  updatedAt?: number;
  voidedAt?: number;
  voidReason?: string;
  /** Página física de la remesa (control interno; nunca se imprime). Solo en planillas asignadas desde V0.3.0. */
  page?: number;
  remesaId?: string;
  /** Identificador estable de la planilla (idempotencia de la numeración central). */
  uuid?: string;
};
/** Planilla guardada sin conexión en modo central: aún no tiene número oficial. */
export type PendingReport = Omit<Report, 'number' | 'id'> & { uuid: string; number?: undefined; savedAt: number; lastError?: string };
export type DeletedReport = { number: string; date: string; author: string; authorCode: string; lines: number; deletedAt: number; page?: number; remesaId?: string };
export type Setting = { key: string; value: any };

class Database extends Dexie {
  workers!: Table<Worker, string>;
  responsibles!: Table<Responsible, string>;
  farms!: Table<Farm, string>;
  services!: Table<Service, [string, string, string]>;
  reports!: Table<Report, number>;
  deleted!: Table<DeletedReport, string>;
  settings!: Table<Setting, string>;
  pending!: Table<PendingReport, string>;
  constructor() {
    super('casur-planillas-v1');
    this.version(1).stores({ workers: '&code,name', farms: '&code', services: '&[labor+sap+unit],labor,sap', reports: '++id,&number,date', settings: '&key' });
    this.version(2).stores({ responsibles: '&code,name' });
    // V0.2.0: identificación completa de trabajadores, estado de planillas y registro de eliminaciones.
    this.version(3)
      .stores({ workers: '&code,shortCode,name', reports: '++id,&number,date,status', deleted: '&number' })
      .upgrade(async tx => {
        await tx.table('workers').toCollection().modify((w: any) => {
          const demo = /^DEMO/i.test(w.code) || / Ejemplo$/.test(w.name || '');
          w.shortCode = w.shortCode || shortCodeOf(w.code);
          w.fullName = w.fullName || w.name;
          w.source = w.source || (demo ? 'demo' : 'user');
          if (demo) w.active = false;
        });
        await tx.table('reports').toCollection().modify((r: any) => {
          r.status = r.status || 'vigente';
        });
      });
    // V0.3.0: planillas pendientes de número (modo central sin conexión). Solo agrega una tabla.
    this.version(4).stores({ pending: '&uuid,savedAt' });
  }
}
export const db = new Database();

/** Deriva el código para planilla: elimina el prefijo «2-» y los ceros iniciales. */
export function shortCodeOf(code: string): string {
  const c = String(code ?? '').trim();
  const m = c.match(/^\d+-0*(\d+)$/);
  if (m) return m[1];
  if (/^0+\d+$/.test(c)) return c.replace(/^0+/, '');
  return c;
}

export const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
export const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Managua', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const dateLabel = (d: string) => {
  if (!d) return '';
  const [y, m, day] = d.split('-');
  return `${day}-${MONTHS[Number(m) - 1]}-${y}`;
};
export const norm = (s: string) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export async function getSetting<T = any>(key: string, fallback?: T): Promise<T> {
  const s = await db.settings.get(key);
  return (s?.value ?? fallback) as T;
}
export const setSetting = (key: string, value: any) => db.settings.put({ key, value });

/** Clave de identidad de un servicio: Labor + Servicio SAP + UM. */
export const serviceKey = (s: { labor: string; sap: string; unit: string }) => `${s.labor}|${s.sap}|${s.unit}`;
export const lineWorkerCode = (l: Line) => l.worker.shortCode || shortCodeOf(l.worker.code);
export const reportFarms = (r: Report) => [...new Set(r.lines.map(l => l.farm))];
export const sameLine = (a: Line, b: Line) =>
  a.worker.code === b.worker.code &&
  a.farm === b.farm &&
  a.lot === b.lot &&
  a.labor === b.labor &&
  a.sap === b.sap &&
  a.unit === b.unit &&
  a.activity.trim() === b.activity.trim() &&
  Number(a.quantity) === Number(b.quantity);

/* ---------- Modo de numeración (explícito y persistente) ----------
 * 'local': el dispositivo asigna el consecutivo (versión actual).
 * 'central': el servidor asigna el consecutivo; el dispositivo NUNCA recurre al asignador local
 * (sin sesión, sin conexión o con conflictos, la planilla queda pendiente de número).
 * El paso de local a central es explícito y no se revierte automáticamente (ni por restauración). */
export type NumberingMode = 'local' | 'central';
export const getNumberingMode = async (): Promise<NumberingMode> => ((await db.settings.get('numberingMode'))?.value === 'central' ? 'central' : 'local');
export const stickyMode = (...m: unknown[]): NumberingMode => (m.includes('central') ? 'central' : 'local');

/** Ajustes propios del dispositivo: un respaldo no los sobrescribe ni una restauración los borra. */
const DEVICE_KEYS = new Set(['pinHash', 'draft', 'numberingMode', 'deviceId', 'cloudConflicts', 'cloudQueue', 'cloudReconcile', 'cloudLastSync', 'cloudCatalog', 'centralNumbering']);
export const isDeviceSetting = (k: string) => DEVICE_KEYS.has(k) || k.startsWith('cloudReconciled:');
