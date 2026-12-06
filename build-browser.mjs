// Build both editors for static hosting. Follow the module graph through JS
// as well as TS so campaign and editor imports also resolve to stripped core.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, relative, resolve, sep } from 'node:path';

const root = import.meta.dirname;
const IMPORT = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.[^'"]+)\2/g;
const ASSET = /(\bnew URL\(\s*)(['"])(\.[^'"]+)\2(?=\s*,\s*import\.meta\.url)/g;

function relativeURL(from, to) {
  const path = relative(dirname(from), to).split(sep).join('/');
  return path.startsWith('.') ? path : `./${path}`;
}

function build(distPath, entries, base = root) {
  const dist = resolve(root, distPath);
  const seen = new Set();
  function emit(file) {
    const path = relative(base, file);
    const target = resolve(dist, path.startsWith(`..${sep}`) ? relative(root, file) : path)
      .replace(/\.(mjs|ts)$/, '.js');
    if (seen.has(file)) return target;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    const source = file.endsWith('.ts') ? stripTypeScriptTypes(text, { mode: 'strip' }) : text;
    const code = source.replace(IMPORT, (_whole, lead, quote, spec) => {
      const dep = emit(resolve(dirname(file), spec));
      return `${lead}${quote}${relativeURL(target, dep)}${quote}`;
    }).replace(ASSET, (_whole, lead, quote, spec) => {
      const asset = resolve(dirname(file), spec);
      return `${lead}${quote}${relativeURL(target, asset)}${quote}`;
    });
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, code);
    return target;
  }
  rmSync(dist, { recursive: true, force: true });
  for (const entry of entries) emit(resolve(root, entry));
  console.log(`built ${seen.size} files into ${distPath}`);
}

build('editor/dist', ['editor/app.mjs', 'editor/specimen.mjs']);
build('next/app/dist', ['next/app/main.ts', 'next/app/scheme.ts'], resolve(root, 'next'));
