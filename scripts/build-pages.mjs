// Construye en una carpeta nueva. Nunca modifica la copia de trabajo de web/.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const output = process.argv[2];
if (!output) throw new Error('Indica una carpeta de salida nueva.');
mkdirSync(output);
cpSync('web', output, { recursive: true });

const files = readdirSync(output, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => relative(output, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
  .sort();
const hash = createHash('sha256');
const versions = new Map();
for (const file of files) {
  const digest = createHash('sha256').update(readFileSync(join(output, file))).digest('hex');
  hash.update(file).update(digest);
  versions.set(file, digest.slice(0, 16));
}
const release = hash.digest('hex').slice(0, 16);

// Todos los módulos propios comparten versión para invalidar también imports indirectos.
// Fuentes, fotos y bibliotecas grandes conservan su caché si no han cambiado.
for (const file of files.filter(name => /^[^/]+\.(html|js|css)$/.test(name))) {
  const target = join(output, file);
  const source = readFileSync(target, 'utf8');
  const compiled = source.replace(
    /(["'])(\.\/|\/reservas\/)?([\w./-]+\.(?:m?js|css|woff2|webp|png|jpg|svg|ico))(?:\?v=[\w-]+)?\1/g,
    (match, quote, prefix, name) => {
      if (!versions.has(name)) throw new Error(file + ': recurso ausente ' + name);
      const version = /\.(js|css)$/.test(name) ? release : versions.get(name);
      return quote + (prefix || '') + name + '?v=' + version + quote;
    }
  );
  writeFileSync(target, compiled);
}
writeFileSync(join(output, 'version.json'), JSON.stringify({ release }) + '\n');
console.log('Versión publicada en el paquete:', release);
