import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapters } from '../../../campaign/read.mjs';
import { Game, loadShifts } from '../state.ts';
import { K, frameOf, portLayers, regionTop, tagOutline } from './geometry.ts';
import type { Part, Plug, Scene } from './scene.ts';

// The edge a tag belongs to, in world coordinates, and which side of it the tag lies on.
function edge(scene: Scene, v: Part, q: Plug): { y: number; above: boolean } {
  if (v.shape !== 'zone' || q.outlet?.kind === 'out') return q.socket ? { y: v.y - frameOf(v), above: true } : { y: v.y + v.h + frameOf(v), above: false };
  if (q.socket?.kind === 'gap') return { y: v.y, above: true };
  if (q.socket?.kind === 'result') return { y: v.floor!.y + v.floor!.h, above: true };
  const port = q.outlet?.kind === 'port' ? q.outlet.port : '';
  const r = [...portLayers(scene.ctx, v.id)].find(([, ports]) => ports.some(o => o.outlet?.kind === 'port' && o.outlet.port === port))![0];
  return { y: v.y + regionTop(scene.ctx, v.id, r), above: false };
}

const width = (a: { x: number }, b: { x: number }) => b.x - a.x;
const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;

test('every port tag lies flush on its edge, inputs standing and outputs hanging, on every kind of part', () => {
  const game = new Game(loadShifts(readChapters()), null, 'main', 0).resume();
  const jobs = ['compose', 'machine_socket', 'add_assoc', 'map_map', 'forall_chain', 'de_morgan'];
  const seen = new Set<string>();
  game.outline.forEach((shift, c) => shift.levels.forEach((level, i) => {
    if (!jobs.includes(level.id)) return;
    game.open(c, i, true);
    game.load(game.shift.machine(i, { solution: true }));
    game.setRange({ lower: 0, upper: game.layers.max });
    const scene = game.scene;
    for (const v of scene.nodes) {
      const where = `${level.id}: ${v.kind} ${v.title}`;
      const tags = v.plugs.filter(q => q.pill);
      for (const q of v.plugs) {
        if (q.pill) continue;
        // A port without its own tag is the type compartment of another.
        assert.ok(tags.some(t => t.tag?.typed && q.at.x >= t.pill!.x && q.at.x <= t.pill!.x + K.TYPEBOX && q.at.y >= t.pill!.y && q.at.y <= t.pill!.y + t.pill!.h), `${where}: ${q.key} has no tag`);
      }
      for (const q of tags) {
        const pill = q.pill!, input = !!q.socket;
        const [tl, tr, br, bl] = tagOutline(pill, !!q.tag?.typed, input);
        const e = edge(scene, v, q);
        // The long side lies on the edge; the wire meets the free side.
        assert.ok(close(e.above ? pill.y + pill.h : pill.y, e.y), `${where}: ${q.key} is not flush on its edge`);
        assert.equal(e.above, input, `${where}: ${q.key} is on the wrong side of its edge`);
        const long = input ? width(bl, br) : width(tl, tr), short = input ? width(tl, tr) : width(bl, br);
        assert.ok(long > short && close(long - short, K.SLANT), `${where}: ${q.key} is upside down`);
        assert.ok(close(q.at.y, input ? pill.y : pill.y + pill.h), `${where}: ${q.key}'s wire does not meet its free side`);
        assert.equal(q.side, input ? 'top' : 'bottom', `${where}: ${q.key}'s wire does not run across its free side`);
        // A block's tags stay within its edge.
        if (v.shape !== 'zone' && input) assert.ok(pill.x >= v.x - 1e-6 && pill.x + pill.w <= v.x + v.w + 1e-6, `${where}: ${q.key} overhangs its block`);
        seen.add(v.kind);
        if (v.blueprint) seen.add(`blueprint ${v.shape}`);
      }
    }
  }));
  for (const kind of ['const', 'ctor', 'sort', 'arrow', 'build', 'self', 'match', 'arm', 'lambda', 'pi', 'machine', 'blueprint zone'])
    assert.ok(seen.has(kind), `no tags checked on a ${kind}`);
});
