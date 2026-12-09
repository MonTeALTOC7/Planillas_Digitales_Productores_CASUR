import { db, type Farm, type Service } from './db';
import { INITIAL_REMESA } from './numbering';
import producers from './productores.json';
import services from './servicios.json';

export const SEED_VERSION = '0.3.0';
export const PRODUCER_CATALOG = {
  version: '2026.11.22-aforo.1102',
  aforo: '12-Oct-2026',
  consolidation: '22-Nov-2026',
  zone: '5-Productores',
  source: 'Negocios_de_Cana_CASUR_APP@21a90045 · modules/produccion/data/cronologico.json',
};
export const DEFAULT_RESPONSIBLE = { code: '6137', name: 'Carlos Tijerino', role: 'Responsable de Finca / Fiscal', active: true };
export const WRONG_RESPONSIBLE_CODE = '6737';
export const DEFAULT_FARM = '993';

/**
 * Inicialización versionada e idempotente. Se ejecuta en cada arranque y nunca borra planillas,
 * consecutivos ni registros agregados por el usuario.
 */
export async function initialize() {
  return db.transaction('rw', [db.workers, db.responsibles, db.farms, db.services, db.reports, db.settings, db.deleted], async () => {
    const report: string[] = [];
    // 1. Servicios SAP: identidad Labor + SAP + UM. Solo se agregan los que faltan.
    for (const s of services as Service[]) {
      if (!(await db.services.get([s.labor, s.sap, s.unit]))) {
        await db.services.add({ ...s, active: true });
        report.push(`servicio ${s.labor}/${s.sap}/${s.unit}`);
      }
    }
    // 2. Haciendas y suertes del catálogo de productores (fusión sin reducir).
    const catalogVersion = (await db.settings.get('producerCatalogVersion'))?.value;
    for (const f of producers as Farm[]) {
      const old = await db.farms.get(f.code);
      if (!old) {
        await db.farms.add({ ...f, active: true });
        continue;
      }
      if (catalogVersion === PRODUCER_CATALOG.version && old.lots.length) continue;
      const lots = [...new Set([...old.lots, ...f.lots])];
      await db.farms.put({
        ...old,
        name: !old.name || old.name === '(nombre pendiente)' ? f.name : old.name,
        lots,
        inactiveLots: catalogVersion === PRODUCER_CATALOG.version ? old.inactiveLots : [...new Set([...(f.inactiveLots || []), ...(old.inactiveLots || []).filter(l => !f.lots.includes(l))])],
        active: old.active ?? true,
      });
    }
    await db.settings.put({ key: 'producerCatalogVersion', value: PRODUCER_CATALOG.version });

    // 3. Responsable predeterminado: Carlos Tijerino 6137. Se elimina la configuración errónea 6737.
    const wrong = await db.responsibles.get(WRONG_RESPONSIBLE_CODE);
    if (wrong && /tijerino/i.test(wrong.name)) await db.responsibles.delete(WRONG_RESPONSIBLE_CODE);
    if (!(await db.responsibles.get(DEFAULT_RESPONSIBLE.code))) await db.responsibles.add({ ...DEFAULT_RESPONSIBLE });
    for (const key of ['defaultResponsible', 'lastResponsible']) {
      const v = (await db.settings.get(key))?.value;
      if (!v || v === WRONG_RESPONSIBLE_CODE || !(await db.responsibles.get(v))) await db.settings.put({ key, value: DEFAULT_RESPONSIBLE.code });
    }
    // Ajustes heredados de V0.1.0
    const author = await db.settings.get('authorCode');
    if (author?.value === WRONG_RESPONSIBLE_CODE) {
      await db.settings.put({ key: 'authorCode', value: DEFAULT_RESPONSIBLE.code });
      await db.settings.put({ key: 'author', value: DEFAULT_RESPONSIBLE.name });
    }

    // 4. Hacienda predeterminada
    const defFarm = (await db.settings.get('defaultFarm'))?.value;
    if (!defFarm || !(await db.farms.get(defFarm))) await db.settings.put({ key: 'defaultFarm', value: DEFAULT_FARM });

    // 5. Consecutivo por remesa (V0.3.0). La remesa inicial A180112 = página 200 de 500.
    //    El próximo número se calcula como el mayor entre la remesa y todo lo utilizado
    //    (planillas y eliminadas): nunca retrocede ni reutiliza. Las planillas históricas no se tocan.
    // Modo de numeración explícito (local por omisión; se respeta el modo central ya adoptado).
    if (!(await db.settings.get('numberingMode'))) await db.settings.put({ key: 'numberingMode', value: (await db.settings.get('centralNumbering'))?.value ? 'central' : 'local' });
    if (!(await db.settings.get('remesas'))) await db.settings.put({ key: 'remesas', value: [INITIAL_REMESA] });
    if (!(await db.settings.get('remesaActiva'))) await db.settings.put({ key: 'remesaActiva', value: INITIAL_REMESA.id });
    if (!(await db.settings.get('seriesPrefix'))) await db.settings.put({ key: 'seriesPrefix', value: INITIAL_REMESA.prefix });

    // 6. Trabajadores ficticios heredados: se desactivan del catálogo operativo (no se borran).
    await db.workers.toCollection().modify(w => {
      if (w.source === 'demo' && w.active) w.active = false;
    });

    // 7. Planillas: solo se completa el estado; nunca se modifican sus renglones.
    await db.reports.toCollection().modify(r => {
      if (!r.status) r.status = 'vigente';
    });

    const prev = (await db.settings.get('seedVersion'))?.value;
    if (prev !== SEED_VERSION) await db.settings.put({ key: 'seedVersion', value: SEED_VERSION });
    if (!(await db.settings.get('installedAt'))) await db.settings.put({ key: 'installedAt', value: Date.now() });
    return { previous: prev as string | undefined, added: report };
  });
}
