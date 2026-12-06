// @ts-check
// Reads and validates a campaign's files from disk, for Node scripts and tests.
// Paths are relative to `campaign/`; `dir` names a link-only campaign's folder.
import { readFileSync } from 'node:fs';
import { parseChapter, parseManifest } from './schema.mjs';

/** @typedef {import('./schema.mjs').Chapter} Chapter */

/** @param {string} file @returns {unknown} */
const load = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));

/** @param {string} file @returns {Chapter} */
export const readChapter = (file) => parseChapter(load(file), file);

export function readManifest(dir = '') {
  const file = `${dir}campaign.json`;
  return parseManifest(load(file), file);
}

/** The chapters `${dir}campaign.json` lists, in order. */
export function readChapters(dir = '') {
  return readManifest(dir).chapters.map((name) => readChapter(`${dir}${name}`));
}
