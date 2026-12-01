// Strips the types from the TypeScript the app imports, starting at main.ts,
// into next/app/dist/, where the page loads it. Run from anywhere:
//   node next/app/build.mjs
// Imports of `core/` and `campaign/` stay pointed at the repository's own
// files, so the repository root is the web root.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const nextDir = resolve(here, '..');
const dist = resolve(here, 'dist');
const IMPORT = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"]+)\2/g;

const out = (file) => resolve(dist, relative(nextDir, file)).replace(/\.ts$/, '.js');
const seen = new Set();

function build(file) {
  if (seen.has(file)) return;
  seen.add(file);
  const source = stripTypeScriptTypes(readFileSync(file, 'utf8'), { mode: 'strip' });
  const target = out(file);
  const code = source.replace(IMPORT, (whole, lead, quote, spec) => {
    if (!spec.startsWith('.')) return whole;
    const resolved = resolve(dirname(file), spec);
    let to = resolved;
    if (resolved.endsWith('.ts') && resolved.startsWith(nextDir + sep)) {
      build(resolved);
      to = out(resolved);
    }
    let rel = relative(dirname(target), to).split(sep).join('/');
    if (!rel.startsWith('.')) rel = `./${rel}`;
    return `${lead}${quote}${rel}${quote}`;
  });
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, code);
}

rmSync(dist, { recursive: true, force: true });
build(resolve(here, 'main.ts'));
console.log(`built ${seen.size} files into ${relative(process.cwd(), dist) || dist}`);
