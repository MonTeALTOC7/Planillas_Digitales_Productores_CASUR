/* Prueba 16: ningún dato personal ni secreto en los archivos públicos.
 * Revisa los archivos versionados (git ls-files) y la compilación publicada (dist/).
 * Uso: node tests/privacidad.cjs [dist] [private/trabajadores.json]
 * - Si existe el catálogo privado (solo en el equipo del responsable), busca cada nombre y apellido real.
 * - En CI no existe: se verifica la ausencia de secretos, de archivos privados y de los marcadores conocidos. */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const DIST = path.resolve(process.argv[2] || path.join(ROOT, 'dist'));
const PRIV = path.resolve(process.argv[3] || path.join(ROOT, 'private/trabajadores.json'));
let pass = 0, fail = 0;
const ok = (n, c, e = '') => (c ? pass++ : fail++, console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${e ? ' — ' + e : ''}`));

const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
const walk = d => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : []);
const files = [...tracked.map(f => path.join(ROOT, f)), ...walk(DIST)].filter(f => fs.existsSync(f) && !/\.(png|jpe?g|ico|woff2?|ttf)$/i.test(f));
const read = f => fs.readFileSync(f, 'utf8');
const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

ok('Ningún archivo de private/ está versionado', !tracked.some(f => f.startsWith('private/')));
ok('Ningún enlace de instancia real está versionado', !tracked.some(f => /enlace-instancia\.txt$/.test(f)));
ok('Compilación revisada', fs.existsSync(path.join(DIST, 'index.html')), DIST);

const secret = /sb_secret_[A-Za-z0-9_-]{8,}|service_role["']?\s*[:=]\s*["']ey|eyJhbGciOi[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]*cm9sZSI6InNlcnZpY2Vfcm9sZS/;
const withSecret = files.filter(f => secret.test(read(f)));
ok('Sin claves secretas ni service_role en repositorio ni compilación', !withSecret.length, withSecret.map(f => path.relative(ROOT, f)).join(', '));

const distTxt = walk(DIST).filter(f => /\.(js|html|json|webmanifest|css)$/.test(f)).map(read).join('\n');
ok('La compilación no incluye un enlace de instancia (#instancia=…)', !/#instancia=[A-Za-z0-9_-]{20,}/.test(distTxt));
ok('La compilación no incluye los trabajadores sintéticos de las pruebas', !/2-0901\d\d/.test(distTxt));

if (fs.existsSync(PRIV)) {
  const src = JSON.parse(read(PRIV));
  const words = new Set();
  const full = [];
  for (const [code, fullName, name] of src.workers) {
    full.push(norm(fullName), norm(name));
    for (const w of norm(`${fullName} ${name}`).split(/\s+/)) if (w.length >= 5) words.add(w);
  }
  // Pares consecutivos de palabras de cada nombre real (p. ej. nombre + apellido).
  const pairs = new Set();
  for (const n of full) {
    const ws = n.split(/\s+/).filter(w => !['DE', 'DEL', 'LA', 'LOS'].includes(w));
    for (let i = 0; i + 1 < ws.length; i++) pairs.add(`${ws[i]} ${ws[i + 1]}`);
  }
  // Palabras frecuentes que también son términos de la aplicación o catálogos públicos: solo se exige el nombre completo.
  const hits = [];
  for (const f of files) {
    const t = norm(read(f));
    for (const n of full) if (n.length >= 8 && t.includes(n)) hits.push(`${path.relative(ROOT, f)}: nombre completo`);
    for (const g of pairs) if (new RegExp(`\\b${g}\\b`).test(t)) hits.push(`${path.relative(ROOT, f)}: par de nombres`);
  }
  ok(`Ningún nombre real (${src.workers.length} trabajadores) en repositorio ni compilación`, !hits.length, hits.slice(0, 5).join('; '));
  const codes = src.workers.map(w => w[0]);
  const codeHits = files.filter(f => codes.some(c => read(f).includes(`'${c}'`) || read(f).includes(`"${c}"`)));
  ok('Ningún código real de trabajador en repositorio ni compilación', !codeHits.length, codeHits.map(f => path.relative(ROOT, f)).join(', '));
} else console.log('INFO  Catálogo privado no disponible (CI): se omite la búsqueda de nombres reales.');

console.log(`\n${pass}/${pass + fail} pruebas de privacidad superadas`);
process.exit(fail ? 1 : 0);
