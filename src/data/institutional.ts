import { db, shortCodeOf, type Worker } from './db';

/**
 * Catálogo institucional de trabajadores.
 *
 * Los nombres reales no forman parte del código ni del build públicos. Se entregan mediante un
 * «enlace de instancia» privado: el catálogo viaja comprimido en el fragmento (#) de la URL, que el
 * navegador nunca envía al servidor. Al abrirlo una vez en un dispositivo, el catálogo queda
 * guardado en IndexedDB de forma permanente y el fragmento se retira de la barra de direcciones.
 */
export type InstancePayload = { t: 'casur-instancia'; v: 1; ver: string; w: [string, string, string][] };
export const HASH_KEY = 'instancia';

const b64url = {
  enc: (bytes: Uint8Array) => {
    let s = '';
    bytes.forEach(b => (s += String.fromCharCode(b)));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec: (text: string) => {
    const s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4));
    return Uint8Array.from(s, c => c.charCodeAt(0));
  },
};

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export async function encodeInstance(workers: Pick<Worker, 'code' | 'fullName' | 'name'>[], ver: string) {
  const payload: InstancePayload = { t: 'casur-instancia', v: 1, ver, w: workers.map(w => [w.code, w.fullName, w.name]) };
  return b64url.enc(await pipe(new TextEncoder().encode(JSON.stringify(payload)), new CompressionStream('deflate-raw')));
}

export async function decodeInstance(code: string): Promise<InstancePayload> {
  const clean = code.trim().replace(/^.*#?instancia=/, '').replace(/[^A-Za-z0-9_-]/g, '');
  let data: any;
  try {
    data = JSON.parse(new TextDecoder().decode(await pipe(b64url.dec(clean), new DecompressionStream('deflate-raw'))));
  } catch {
    throw Error('El enlace o código de instancia no es válido o está incompleto.');
  }
  if (data?.t !== 'casur-instancia' || data.v !== 1 || !Array.isArray(data.w) || !data.w.length) throw Error('El código no corresponde a un catálogo de trabajadores CASUR.');
  for (const row of data.w)
    if (!Array.isArray(row) || row.length < 3 || row.some((x: unknown) => typeof x !== 'string' || !x.trim())) throw Error('El catálogo contiene trabajadores incompletos.');
  return data;
}

export type ApplyResult = { version: string; total: number; added: number; corrected: string[]; merged: number; demoDisabled: number; unchanged: boolean };

/**
 * Aplica el catálogo de forma idempotente:
 * - corrige nombres según el código,
 * - fusiona registros que usaban el código corto (evita duplicados),
 * - desactiva trabajadores ficticios,
 * - conserva trabajadores agregados por el usuario y todas las planillas.
 */
export async function applyInstance(p: InstancePayload): Promise<ApplyResult> {
  return db.transaction('rw', db.workers, db.settings, async () => {
    const current = (await db.settings.get('institutionalVersion'))?.value;
    const res: ApplyResult = { version: p.ver, total: p.w.length, added: 0, corrected: [], merged: 0, demoDisabled: 0, unchanged: false };
    const all = await db.workers.toArray();
    const present = p.w.every(([code]) => all.some(w => w.code === code && w.source === 'institutional'));
    if (current === p.ver && present) {
      res.unchanged = true;
      return res;
    }
    const now = Date.now();
    for (const [code, fullName, name] of p.w) {
      const short = shortCodeOf(code);
      // Registros previos con el mismo código corto o completo (p. ej., importaciones de V0.1.0).
      const same = all.filter(w => w.code === code || shortCodeOf(w.code) === short || w.shortCode === short);
      for (const old of same) {
        if (old.code !== code) {
          await db.workers.delete(old.code);
          res.merged++;
        }
        if (old.name !== name) res.corrected.push(`${short}: ${old.name} → ${name}`);
      }
      const existing = same.find(w => w.code === code);
      if (!existing && !same.length) res.added++;
      await db.workers.put({ code, shortCode: short, fullName, name, active: true, source: 'institutional', updatedAt: now });
    }
    await db.workers.toCollection().modify(w => {
      if (w.source === 'demo' && w.active) {
        w.active = false;
        res.demoDisabled++;
      }
    });
    await db.settings.put({ key: 'institutionalVersion', value: p.ver });
    await db.settings.put({ key: 'institutionalAppliedAt', value: now });
    return res;
  });
}

/** Lee y retira el enlace de instancia de la barra de direcciones. */
export function takeInstanceFromLocation(): string | null {
  const hash = location.hash.replace(/^#/, '');
  const params = new URLSearchParams(hash);
  const code = params.get(HASH_KEY);
  if (code) history.replaceState(null, '', location.pathname + location.search);
  return code;
}

export async function buildInstanceLink(workers: Worker[], ver: string) {
  const code = await encodeInstance(workers, ver);
  return `${location.origin}${import.meta.env.BASE_URL}#${HASH_KEY}=${code}`;
}
