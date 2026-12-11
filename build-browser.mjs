// Emit the browser module graph and assets addressed relative to its modules.
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, relative, resolve, sep } from 'node:path';

const root = import.meta.dirname;
const IMPORT = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.[^'"]+)\2/g;
const ASSET = /(\bnew URL\(\s*)(['"])(\.[^'"]+)\2(?=\s*,\s*import\.meta\.url)/g;
const sources = new Map();
function moduleSource(file) {
  if (!sources.has(file)) {
    const text = readFileSync(file, 'utf8');
    sources.set(file, file.endsWith('.ts') ? stripTypeScriptTypes(text, { mode: 'strip' }) : text);
  }
  return sources.get(file);
}

function relativeURL(from, to) {
  const path = relative(dirname(from), to).split(sep).join('/');
  return path.startsWith('.') ? path : `./${path}`;
}

function build(distPath, entries, base = root) {
  const dist = resolve(root, distPath);
  const seen = new Set();
  function output(file) {
    const path = relative(base, file);
    return resolve(dist, path.startsWith(`..${sep}`) ? relative(root, file) : path);
  }
  function emit(file) {
    const target = output(file).replace(/\.(mjs|ts)$/, '.js');
    if (seen.has(file)) return target;
    seen.add(file);
    const code = moduleSource(file).replace(IMPORT, (_whole, lead, quote, spec) => {
      const dep = emit(resolve(dirname(file), spec));
      return `${lead}${quote}${relativeURL(target, dep)}${quote}`;
    }).replace(ASSET, (_whole, lead, quote, spec) => {
      const asset = resolve(dirname(file), spec);
      const copy = output(asset);
      mkdirSync(dirname(copy), { recursive: true });
      copyFileSync(asset, copy);
      return `${lead}${quote}${relativeURL(target, copy)}${quote}`;
    });
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, code);
    return target;
  }
  rmSync(dist, { recursive: true, force: true });
  for (const entry of entries) emit(resolve(root, entry));
  console.log(`built ${seen.size} files into ${distPath}`);
}

build('editor/app/dist', ['editor/app/main.ts', 'editor/app/scheme.ts'], resolve(root, 'editor'));
// The campaign editor is built apart from the game, which never serves it.
build('editor/app/author/dist', ['editor/app/author/main.ts', 'editor/app/author/play.ts', 'editor/app/author/board.ts'], resolve(root, 'editor'));
