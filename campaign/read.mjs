// @ts-check
// Reads and validates a campaign's files from disk, for Node scripts and tests.
// Paths are relative to `campaign/`. A campaign is named by its manifest file, or
// by the folder holding its `campaign.json`.
import { readFileSync } from 'node:fs';
import { parseChapter, parseManifest } from './schema.mjs';

/** @typedef {import('./schema.mjs').Chapter} Chapter */

/** @param {string} file @returns {unknown} */
const load = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));

/** @param {string} file @returns {Chapter} */
export const readChapter = (file) => parseChapter(load(file), file);

/** @param {string} campaign */
export const manifestFile = (campaign) => campaign.endsWith('.json') ? campaign : `${campaign}campaign.json`;

/** The folder a campaign's chapter paths are relative to. @param {string} campaign */
export const manifestFolder = (campaign) => campaign.endsWith('.json') ? '' : campaign;

export function readManifest(campaign = '') {
  const file = manifestFile(campaign);
  return parseManifest(load(file), file);
}

/** The chapters the campaign's manifest lists, in order. */
export function readChapters(campaign = '') {
  return readManifest(campaign).chapters.map((name) => readChapter(`${manifestFolder(campaign)}${name}`));
}
