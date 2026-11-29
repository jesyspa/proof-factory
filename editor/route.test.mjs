import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { analyzeWorkspace } from './analyze.mjs';
import { Chapter } from './level.mjs';
import { buildScene } from './scene.mjs';
import workshop from './themes/workshop.mjs';

const load = (file) => JSON.parse(readFileSync(new URL(`../campaign/${file}`, import.meta.url), 'utf8'));

test('every wire of every campaign solution gets a right-angled route that keeps off blocks, at focus levels 0 to 2', () => {
  for (const file of load('campaign.json').chapters) {
    const chapter = new Chapter(load(file));
    chapter.chapter.levels.forEach((level, i) => {
      const workspace = chapter.workspace(i, { solution: true });
      const floor = workspace.floors.at(-1);
      const analysis = analyzeWorkspace(workspace).floors.at(-1);
      for (let focus = 0; focus <= Math.min(analysis.maxLevel, 2); focus++) {
        const view = { focus, expanded: false, scale: 1, open: new Set() };
        const scene = buildScene(floor, analysis, view, null, workshop.metrics);
        const where = `${level.id} at level ${focus}`;
        assert.equal([...scene.routes.values()].reduce((n, r) => n + r.failed.length, 0), 0, where);
        for (const it of scene.items.filter((x) => x.type === 'wire')) {
          // Wires on the faint level may pass under blocks of the focused one.
          const blocks = scene.items.filter((b) => b.type === 'block' && (it.vis === 'vivid' || b.level === it.level)).map((b) => b.bp?.box ?? b.rect);
          const chain = it.points;
          for (let k = 1; k < chain.length; k++) {
            const a = chain[k - 1], b = chain[k];
            assert.ok(a.x === b.x || a.y === b.y, `${where}: a diagonal segment`);
            const steps = Math.ceil((Math.abs(b.x - a.x) + Math.abs(b.y - a.y)) / 4);
            for (let s = 0; s <= steps; s++) {
              const m = { x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps };
              assert.ok(!blocks.some((r) => m.x > r.x && m.x < r.x + r.w && m.y > r.y && m.y < r.y + r.h), `${where}: wire ${it.id ?? '(shared)'} over a block at ${JSON.stringify(m)}`);
            }
          }
        }
      }
    });
  }
});
