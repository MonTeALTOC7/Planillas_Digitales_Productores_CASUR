import { serviceKey, type Line, type Service } from './db';

/**
 * Lógica ÚNICA de codificación Labor + SAP + UM (V0.3.1).
 * La usan la captura inicial, la asignación colectiva y el editor individual, para que
 * nunca puedan comportarse de forma distinta. La identidad de un servicio es Labor + SAP + UM
 * (nunca el código SAP solo). No hay conversión automática de cantidades entre unidades.
 */
export type Coding = {
  labor: string;
  sap: string;
  unit: string;
  activity: string;
  quantity: string;
  /** Descripción personalizada desplazada por un cambio de servicio (para poder recuperarla). */
  displaced?: string;
  /** UM a la que pertenece la cantidad mientras no haya servicio elegido (labor con varios servicios). */
  qtyUnit?: string;
};

export const isActive = (s: Service) => s.active !== false;
export const activeServices = (services: Service[]) => services.filter(isActive);
export const servicesOfLabor = (services: Service[], labor: string) => activeServices(services).filter(s => s.labor === labor);
export const findService = (services: Service[], c: { labor: string; sap: string; unit: string }) => services.find(s => serviceKey(s) === serviceKey(c));
export const findActiveService = (services: Service[], c: { labor: string; sap: string; unit: string }) => {
  const s = findService(services, c);
  return s && isActive(s) ? s : undefined;
};
export const officialName = (services: Service[], c: { labor: string; sap: string; unit: string }) => findService(services, c)?.name;

/**
 * Cantidad al cambiar de servicio/labor. La cantidad pertenece a una UM: si la UM definitiva cambia se limpia;
 * si coincide se conserva. Mientras no haya servicio (labor con varios), la cantidad y su UM anterior se conservan
 * temporalmente (qtyUnit) hasta elegir el servicio; nunca se reutiliza una cantidad de otra UM.
 */
const qtyRule = (c: Coding, nextUnit: string): { quantity: string; qtyUnit?: string } => {
  const basis = c.unit || c.qtyUnit || '';
  if (!c.quantity) return { quantity: c.quantity };
  if (!nextUnit) return { quantity: c.quantity, qtyUnit: basis || undefined };
  return { quantity: basis && basis !== nextUnit ? '' : c.quantity };
};

/** Descripción personalizada actual (distinta del nombre oficial del servicio actual), si la hay. */
const customOf = (services: Service[], c: Coding) => (c.activity.trim() && c.activity !== (officialName(services, c) ?? '') ? c.activity : undefined);

/** Selecciona una labor: actualiza labor, SAP, descripción y UM en UNA sola operación. */
export function applyLabor(services: Service[], c: Coding, labor: string): Coding {
  // Misma labor: sin cambios, salvo que el servicio actual no sea vigente (se vuelve a resolver).
  if (labor === c.labor && (!c.sap || findActiveService(services, c))) return c;
  const displaced = customOf(services, c) || c.displaced;
  if (!labor) return { labor: '', sap: '', unit: '', activity: '', ...qtyRule(c, ''), displaced };
  const own = servicesOfLabor(services, labor);
  if (own.length === 1) {
    const s = own[0];
    return { labor, sap: s.sap, unit: s.unit, activity: s.name, ...qtyRule(c, s.unit), displaced };
  }
  return { labor, sap: '', unit: '', activity: '', ...qtyRule(c, ''), displaced };
}

/** Selecciona un servicio (Labor + SAP + UM): completa labor, descripción oficial y UM. */
export function applyService(services: Service[], c: Coding, s: Service | undefined): Coding {
  const displaced = customOf(services, c) || c.displaced;
  if (!s) return { labor: c.labor, sap: '', unit: '', activity: '', ...qtyRule(c, ''), displaced };
  if (serviceKey(s) === serviceKey(c)) return c; // mismo servicio: se conserva la descripción personalizada
  return { labor: s.labor, sap: s.sap, unit: s.unit, activity: s.name, ...qtyRule(c, s.unit), displaced };
}

/** «Restaurar nombre oficial»: no modifica labor, SAP ni UM. */
export const restoreOfficial = (services: Service[], c: Coding): Coding => {
  const off = officialName(services, c);
  return off === undefined || off === c.activity ? c : { ...c, activity: off, displaced: c.activity.trim() ? c.activity : c.displaced };
};
/** Recupera la descripción personalizada desplazada por un cambio de servicio. */
export const recoverDisplaced = (c: Coding): Coding => (c.displaced ? { ...c, activity: c.displaced, displaced: undefined } : c);

/** Opciones de servicio: con labor, SOLO sus servicios; sin labor, todos los activos. */
export const servicesFor = (services: Service[], labor: string) => (labor ? servicesOfLabor(services, labor) : activeServices(services));

/**
 * Normaliza una captura restaurada de preferencias antiguas: nunca deja combinaciones incompatibles
 * ni servicios inactivos.
 */
export function normalizeCapture(services: Service[], labor: string, key: string): { labor: string; service: string; cleared: boolean } {
  const s = services.find(x => serviceKey(x) === key);
  if (s && isActive(s)) return { labor: s.labor, service: key, cleared: false };
  const laborOk = labor && servicesOfLabor(services, labor).length > 0 ? labor : '';
  return { labor: laborOk, service: '', cleared: !!key };
}

/**
 * Valida la codificación completa de un renglón contra el catálogo.
 * `allowHistoric`: claves (Labor|SAP|UM) que ya existían en el registro original y pueden conservarse sin
 * modificar aunque el servicio ya no exista o esté inactivo. Todo lo demás exige una combinación vigente.
 */
export function validateLineCoding(services: Service[], l: Line, allowHistoric?: Set<string>): string | null {
  if (!l.labor) return 'falta la labor';
  if (!l.sap) return 'falta el servicio SAP';
  if (!l.unit) return 'falta la unidad de medida';
  const key = serviceKey(l);
  const s = findService(services, l);
  if (!s) return allowHistoric?.has(key) ? null : `la combinación ${l.labor} · ${l.sap} · ${l.unit} no existe en el catálogo`;
  if (!isActive(s) && !allowHistoric?.has(key)) return `el servicio ${l.labor} · ${l.sap} · ${l.unit} está inactivo`;
  return null;
}

export const isHistoric = (services: Service[], l: { labor: string; sap: string; unit: string }) => !findActiveService(services, l);

/**
 * Excepción para servicios históricos, asociada a CADA renglón original (UID + Labor|SAP|UM), no a la planilla.
 * Un renglón nuevo o duplicado (UID distinto) nunca hereda la excepción. Los registros antiguos sin UID se
 * emparejan por trabajador + combinación, una sola vez por renglón original (un duplicado idéntico no cabe).
 * Devuelve, por cada renglón del borrador, las combinaciones históricas que puede conservar.
 */
export function historicAllowances(stored: Line[], draft: Line[]): Set<string>[] {
  const byUid = new Map<string, string>();
  const pool = new Map<string, number>();
  for (const l of stored) {
    if (l.uid) byUid.set(l.uid, serviceKey(l));
    else {
      const sig = `${l.worker?.code}|${serviceKey(l)}`;
      pool.set(sig, (pool.get(sig) || 0) + 1);
    }
  }
  return draft.map(l => {
    const key = serviceKey(l);
    if (l.uid && byUid.get(l.uid) === key) return new Set([key]);
    if (!l.uid || !byUid.has(l.uid)) {
      const sig = `${l.worker?.code}|${key}`;
      if ((pool.get(sig) || 0) > 0) {
        pool.set(sig, pool.get(sig)! - 1);
        return new Set([key]);
      }
    }
    return new Set<string>();
  });
}
