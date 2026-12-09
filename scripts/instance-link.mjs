// Genera el «enlace de instancia» privado a partir de private/trabajadores.json (no versionado).
// Uso: node scripts/instance-link.mjs [archivo] [url-base]
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';

const file = process.argv[2] || 'private/trabajadores.json';
const base = process.argv[3] || 'https://montealtoc7.github.io/Planillas_Digitales_Productores_CASUR/';
const src = JSON.parse(readFileSync(file, 'utf8'));
const payload = { t: 'casur-instancia', v: 1, ver: src.version, w: src.workers };
for (const w of payload.w) if (!Array.isArray(w) || w.length !== 3 || w.some(x => !String(x).trim())) throw Error(`Trabajador incompleto: ${JSON.stringify(w)}`);
const code = deflateRawSync(Buffer.from(JSON.stringify(payload), 'utf8'), { level: 9 }).toString('base64url');
console.log(`${base}#instancia=${code}`);
