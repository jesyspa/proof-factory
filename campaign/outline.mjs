// @ts-check
// Writes each manifest's `outline` from its chapter files: the chapter ids and
// titles and the job ids, titles and stars, which the editors' menus show
// without loading the chapters. Run `node campaign/outline.mjs` after changing
// any of those; `campaign.test.mjs` checks the outlines are current.
import { readFileSync, writeFileSync } from 'node:fs';
import { readChapter } from './read.mjs';
import { outlineOf } from './schema.mjs';

export const manifests = ['', 'cub-fp-2026/'];

/** The manifest in `dir` with its outline rebuilt from its chapters. @param {string} dir */
export function outlined(dir) {
  const file = new URL(`${dir}campaign.json`, import.meta.url);
  const { outline: _old, ...manifest } = JSON.parse(readFileSync(file, 'utf8'));
  const chapters = /** @type {string[]} */ (manifest.chapters);
  return { file, manifest: { ...manifest, outline: chapters.map((name) => outlineOf(readChapter(`${dir}${name}`))) } };
}

// One line per job keeps the outline readable beside the chapter list.
/** @param {unknown} manifest */
export const format = (manifest) => `${JSON.stringify(manifest, null, 2)
  .replace(/\{\n\s+("id": "[^"\n]*"),\n\s+("title": "(?:[^"\\\n]|\\.)*")(?:,\n\s+("star": true))?\n\s+\}/g,
    (_, id, title, star) => `{ ${[id, title, star].filter(Boolean).join(', ')} }`)}\n`;

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const dir of manifests) {
    const { file, manifest } = outlined(dir);
    writeFileSync(file, format(manifest));
  }
}
