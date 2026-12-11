// @ts-check
// Writes each manifest's `outline` from its chapter files: the chapter ids and
// titles, the job ids, titles and stars, and the scene ids, anchors and
// titles for the menus, and the feature milestones for Help. Run
// `node campaign/outline.mjs` after changing them.
import { readFileSync, writeFileSync } from 'node:fs';
import { manifestFile, manifestFolder } from './read.mjs';
import { outlineOf, parseChapter } from './schema.mjs';

export const manifests = ['', 'sandbox/'];

/** A manifest with its outline rebuilt from its chapters. @param {string} campaign @param {string | URL} base */
export function outlined(campaign, base = import.meta.url) {
  const file = new URL(manifestFile(campaign), base);
  const dir = manifestFolder(campaign);
  const { outline: _old, ...manifest } = JSON.parse(readFileSync(file, 'utf8'));
  const chapters = /** @type {string[]} */ (manifest.chapters);
  return { file, manifest: { ...manifest, outline: chapters.map((name) => outlineOf(parseChapter(JSON.parse(readFileSync(new URL(`${dir}${name}`, base), 'utf8')), `${dir}${name}`))) } };
}

// One line per job and scene keeps the outline readable beside the chapter list.
/** @param {unknown} manifest */
export const format = (manifest) => `${JSON.stringify(manifest, null, 2)
  .replace(/("controls": \{)\n((?:\s+"[\w-]+": \d+,?\n)+)\s+\}/g,
    (_, start, entries) => `${start} ${entries.trim().replace(/\n\s+/g, ' ')} }`)
  .replace(/\{\n\s+("id": "[^"\n]*"),\n\s+((?:"before": "[^"\n]*"(?:,\n\s+)?)?)((?:"title": "(?:[^"\\\n]|\\.)*")?)(?:,\n\s+("star": true))?\n\s+\}/g,
    (_, id, before, title, star) => `{ ${[id, before.replace(/,\n\s+$/, ''), title, star].filter(Boolean).join(', ')} }`)}\n`;

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const dir of manifests) {
    const { file, manifest } = outlined(dir);
    writeFileSync(file, format(manifest));
  }
}
