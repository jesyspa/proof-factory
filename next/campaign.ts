// The campaign's chapters as workspaces of their reference solutions.
import { readFileSync } from 'node:fs';
import { elaborateChapter } from '../campaign/elaborate.mjs';
import type { Chapter } from '../campaign/elaborate.mjs';
import { leanCore } from '../core/prelude.mjs';
import { importChapter } from './import.ts';
import type { Workspace } from './graph.ts';

const load = (file: string) => JSON.parse(readFileSync(new URL(`../campaign/${file}`, import.meta.url), 'utf8'));

export function campaignWorkspaces(): { chapter: Chapter; workspace: Workspace }[] {
  return (load('campaign.json').chapters as string[]).map((file) => {
    const chapter: Chapter = load(file);
    const core = leanCore();
    const terms = elaborateChapter(chapter, core);
    return { chapter, workspace: importChapter(chapter, core, terms) };
  });
}
