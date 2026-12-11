import { db } from './db';

/**
 * PIN administrativo local: protección contra eliminaciones accidentales, no un sistema de seguridad.
 * Solo se almacena una huella SHA-256; el PIN inicial no aparece en texto claro en los recursos públicos.
 */
const SALT = 'casur-planillas-pin:';
const DEFAULT_HASH = 'ea67e8dd1c5c3d73e10a9c6fa33233e6b8ebd438e519bb2bd1f48a3899c1ff22';

async function hash(pin: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(SALT + pin.trim()));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyPin(pin: string) {
  if (!/^\d{4,8}$/.test(pin.trim())) return false;
  const stored = (await db.settings.get('pinHash'))?.value || DEFAULT_HASH;
  return (await hash(pin)) === stored;
}

export async function changePin(current: string, next: string) {
  if (!(await verifyPin(current))) throw Error('El PIN actual es incorrecto.');
  if (!/^\d{4,8}$/.test(next.trim())) throw Error('El nuevo PIN debe tener de 4 a 8 dígitos.');
  await db.settings.put({ key: 'pinHash', value: await hash(next) });
}
