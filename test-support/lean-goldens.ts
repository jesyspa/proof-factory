// One complete, independently checkable program per chapter. The path follows
// the chapter file rather than its position in the campaign.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { manifests } from '../campaign/outline.mjs';
import { readChapter, readManifest } from '../campaign/read.mjs';
import { leanAccepts } from '../core/run-lean.ts';
import { campaignWorkspace } from '../editor/campaign.ts';
import { elaborateWorkspace } from '../editor/workspace.ts';

export const goldenDir = join(import.meta.dirname, 'lean');
export const goldens = manifests.flatMap(folder => readManifest(folder).chapters.map(file => {
  const chapter = folder + file;
  return { chapter, name: chapter.replace(/\.json$/, '.lean') };
}));

export function chapterProgram(chapter: string) {
  const { workspace } = campaignWorkspace(readChapter(chapter));
  const result = elaborateWorkspace(workspace);
  for (const { analysis, verdict } of result.machines) {
    assert.deepEqual(verdict.errors, [], `${chapter}/${analysis.name}`);
    assert.ok(verdict.definition && verdict.lean, `${chapter}/${analysis.name}: missing export`);
  }
  return result.lean;
}

if (import.meta.main) {
  const [command, ...paths] = process.argv.slice(2);
  if (command === '--update' && !paths.length) {
    for (const { chapter, name } of goldens) {
      const path = join(goldenDir, name), program = chapterProgram(chapter);
      if (existsSync(path) && readFileSync(path, 'utf8') === program) continue;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, program);
      console.log(relative(process.cwd(), path));
    }
  } else if (command === '--check-lean' && paths.length) {
    for (const path of paths) {
      const entry = goldens.find(({ name }) => join(goldenDir, name) === resolve(path));
      assert.ok(entry, `Not a campaign golden: ${path}`);
      console.log(`Checking ${path}`);
      const program = readFileSync(path, 'utf8');
      assert.equal(chapterProgram(entry.chapter), program, `Stale golden: ${path}`);
      leanAccepts(program, { warnings: true });
    }
  } else {
    console.error('Usage: node test-support/lean-goldens.ts --update | --check-lean <golden.lean> ...');
    process.exitCode = 2;
  }
}
