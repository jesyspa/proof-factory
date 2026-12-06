// The campaign's chapters as workspaces of their reference solutions.
import { elaborateChapter } from '../campaign/elaborate.mjs';
import { readChapters } from '../campaign/read.mjs';
import type { Chapter } from '../campaign/schema.mjs';
import { leanCore } from '../core/prelude.ts';
import { importChapter } from './import.ts';
import type { Workspace } from './graph.ts';

export function campaignWorkspace(chapter: Chapter): { chapter: Chapter; workspace: Workspace } {
  const core = leanCore();
  const terms = elaborateChapter(chapter, core);
  return { chapter, workspace: importChapter(chapter, core, terms) };
}

export function campaignWorkspaces() {
  return readChapters().map(campaignWorkspace);
}
