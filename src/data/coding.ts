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

/** Cantidad al cambiar de unidad: se limpia si la UM cambió; se conserva si es la misma (o aún no había UM). */
const keepQty = (prevUnit: string, nextUnit: string, qty: string) => (prevUnit && prevUnit !== nextUnit ? '' : qty);

/** Descripción personalizada actual (distinta del nombre oficial del servicio actual), si la hay. */
const customOf = (services: Service[], c: Coding) => (c.activity.trim() && c.activity !== (officialName(services, c) ?? '') ? c.activity : undefined);

/** Selecciona una labor: actualiza labor, SAP, descripción y UM en UNA sola operación. */
export function applyLabor(services: Service[], c: Coding, labor: string): Coding {
  // Misma labor: sin cambios, salvo que el servicio actual no sea vigente (se vuelve a resolver).
  if (labor === c.labor && (!c.sap || findActiveService(services, c))) return c;
  const displaced = customOf(services, c) || c.displaced;
  if (!labor) return { labor: '', sap: '', unit: '', activity: '', quantity: keepQty(c.unit, '', c.quantity), displaced };
  const own = servicesOfLabor(services, labor);
  if (own.length === 1) {
    const s = own[0];
    return { labor, sap: s.sap, unit: s.unit, activity: s.name, quantity: keepQty(c.unit, s.unit, c.quantity), displaced };
  }
  return { labor, sap: '', unit: '', activity: '', quantity: keepQty(c.unit, '', c.quantity), displaced };
}

/** Selecciona un servicio (Labor + SAP + UM): completa labor, descripción oficial y UM. */
export function applyService(services: Service[], c: Coding, s: Service | undefined): Coding {
  const displaced = customOf(services, c) || c.displaced;
  if (!s) return { labor: c.labor, sap: '', unit: '', activity: '', quantity: keepQty(c.unit, '', c.quantity), displaced };
  if (serviceKey(s) === serviceKey(c)) return c; // mismo servicio: se conserva la descripción personalizada
  return { labor: s.labor, sap: s.sap, unit: s.unit, activity: s.name, quantity: keepQty(c.unit, s.unit, c.quantity), displaced };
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
