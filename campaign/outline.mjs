// @ts-check
// Writes each manifest's `outline` from its chapter files: the chapter ids and
// titles, the job ids, titles and stars, and the scene ids, anchors and
// titles, which the editors' menus show
// without loading the chapters. Run `node campaign/outline.mjs` after changing
// any of those; the tests check the outlines are current.
import { readFileSync, writeFileSync } from 'node:fs';
import { outlineOf, parseChapter } from './schema.mjs';

export const manifests = ['', 'cub-fp-2026/'];

/** The manifest in `dir` with its outline rebuilt from its chapters. @param {string} dir @param {string | URL} base */
export function outlined(dir, base = import.meta.url) {
  const file = new URL(`${dir}campaign.json`, base);
  const { outline: _old, ...manifest } = JSON.parse(readFileSync(file, 'utf8'));
  const chapters = /** @type {string[]} */ (manifest.chapters);
  return { file, manifest: { ...manifest, outline: chapters.map((name) => outlineOf(parseChapter(JSON.parse(readFileSync(new URL(`${dir}${name}`, base), 'utf8')), `${dir}${name}`))) } };
}

// One line per job and scene keeps the outline readable beside the chapter list.
/** @param {unknown} manifest */
export const format = (manifest) => `${JSON.stringify(manifest, null, 2)
  .replace(/\{\n\s+("id": "[^"\n]*"),\n\s+((?:"before": "[^"\n]*"(?:,\n\s+)?)?)((?:"title": "(?:[^"\\\n]|\\.)*")?)(?:,\n\s+("star": true))?(?:,\n\s+("formerIds": \[[^\]]*\]))?\n\s+\}/g,
    (_, id, before, title, star, former) => `{ ${[id, before.replace(/,\n\s+$/, ''), title, star, former?.replace(/\[\s+/, '[').replace(/\s+\]/, ']').replace(/,\s+/g, ', ')].filter(Boolean).join(', ')} }`)}\n`;

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const dir of manifests) {
    const { file, manifest } = outlined(dir);
    writeFileSync(file, format(manifest));
  }
}
