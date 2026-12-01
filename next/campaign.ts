// The campaign's chapters as workspaces of their reference solutions.
import { readFileSync } from 'node:fs';
import { elaborateChapter } from '../campaign/elaborate.mjs';
import { parseChapter, parseManifest } from './campaign-data.ts';
import type { Chapter } from './campaign-data.ts';
import { leanCore } from '../core/prelude.mjs';
import { importChapter } from './import.ts';
import type { Workspace } from './graph.ts';

const load = (file: string): unknown => JSON.parse(readFileSync(new URL(`../campaign/${file}`, import.meta.url), 'utf8'));
export const readChapter = (file: string) => parseChapter(load(file), file);
export function readChapters(dir = ''): Chapter[] {
  const file = `${dir}campaign.json`;
  return parseManifest(load(file), file).chapters.map((name) => readChapter(`${dir}${name}`));
}

export function campaignWorkspaces(): { chapter: Chapter; workspace: Workspace }[] {
  return readChapters().map((chapter) => {
    const core = leanCore();
    const terms = elaborateChapter(chapter, core);
    return { chapter, workspace: importChapter(chapter, core, terms) };
  });
}
