/* Lee el catálogo institucional privado (no versionado) para que las pruebas
 * no contengan datos personales. Se ubica junto al archivo del enlace de instancia. */
const fs = require('fs');
const path = require('path');
const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
module.exports = linkFile => {
  const raw = JSON.parse(fs.readFileSync(path.join(path.dirname(linkFile), 'trabajadores.json'), 'utf8'));
  const workers = raw.workers.map(([code, full, name]) => ({ code, full, name, short: code.replace(/^2-0*/, '') }));
  const count = q => workers.filter(w => [w.code, w.short, w.full, w.name].some(v => norm(v).includes(norm(q)))).length;
  return { workers, count };
};
