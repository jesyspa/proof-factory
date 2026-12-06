import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapters } from '../../../campaign/read.mjs';
import { Game, loadShifts } from '../state.ts';
import { tagBox } from './geometry.ts';
import { COVERED, SHARDS, checkShard } from './tags.check.ts';

const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;

for (const job of Object.keys(SHARDS)) if (job !== 'map_map') test(`every port tag of ${job} has the job-port shape and lies flush on its edge`, () => checkShard(job));

test('the tag shards together cover every kind of part, side and shape', () => {
  const covered = new Set(Object.values(SHARDS).flat());
  for (const kind of COVERED) assert.ok(covered.has(kind), `no shard checks a ${kind}`);
});

test('captured Match-arm inputs go through the header, and type wires enter their box', () => {
  const chapter = readChapters().find(ch => ch.id === 'Inductive')!;
  const game = new Game(loadShifts([chapter]));
  const i = chapter.levels.findIndex(level => level.id === 'tree_map');
  game.open(0, i, true);
  game.load(game.shift.machine(i, { solution: true }));
  const scene = game.scene.full!;
  const match = scene.nodes.find(v => v.shape === 'match')!;
  const captured = scene.wires.filter(w => w.wire.from.node === scene.nodes[0].id && scene.byId.get(w.wire.to.node)?.kind === 'self');
  assert.equal(captured.length, 6);
  for (const w of captured) {
    assert.ok(w.path.some((p, i) => i > 0 && w.path[i - 1].y <= match.y && p.y > match.y && p.x > match.x && p.x < match.x + match.w), w.wire.id);
    if (w.info.carries !== 'type') continue;
    const self = scene.byId.get(w.wire.to.node)!;
    const inlet = self.plugs.find(q => q.socket && q.at === w.to)!;
    const box = tagBox(inlet.pill!, inlet.side, inlet.unit);
    assert.ok(close(w.to.x, box.x + box.w / 2) && close(w.to.y, box.y));
    assert.equal(w.path.at(-2)?.x, w.to.x);
  }
});
