import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapters } from '../../../campaign/read.mjs';
import { Game, loadShifts } from '../state.ts';
import { K, frameOf, inside, portLayers, regionTop, tagBox, tagOutline, tagW } from './geometry.ts';
import type { TagSide } from './geometry.ts';
import { esc, renderScene } from './render.ts';
import type { Part, Plug, Scene } from './scene.ts';
import { PALETTES } from './theme.ts';

const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;

// The side a port's wire crosses, and the edge its tag lies on, in world
// coordinates: a horizontal edge's y or a vertical edge's x.
function placement(scene: Scene, v: Part, q: Plug): { side: TagSide; at: number } {
  const f = frameOf(v) * v.unit;
  if (q.socket?.kind === 'fn') return { side: 'left', at: v.x - f };
  if (q.outlet?.kind === 'out') return v.blueprint ? { side: 'right', at: v.x + v.w + f } : { side: 'bottom', at: v.y + v.h + f };
  if (v.shape !== 'zone' || q.socket?.kind === 'gap') return { side: 'top', at: v.y - f };
  if (q.socket?.kind === 'result') return { side: 'top', at: v.floor!.y + v.floor!.h };
  const port = q.outlet?.kind === 'port' ? q.outlet.port : '';
  const r = [...portLayers(scene.ctx, v.id)].find(([, ports]) => ports.some(o => o.outlet?.kind === 'port' && o.outlet.port === port))![0];
  return { side: 'bottom', at: v.y + regionTop(scene.ctx, v.id, r) * v.unit };
}

test('every port tag has the job-port shape and lies flush on its edge', () => {
  const game = new Game(loadShifts(readChapters()), null, 'main', 0).resume();
  const jobs = ['compose', 'machine_socket', 'add_assoc', 'map_map', 'forall_chain', 'de_morgan', 'match_and', 'pred_succ'];
  const seen = new Set<string>();
  game.outline.forEach((shift, c) => shift.levels.forEach((level, i) => {
    if (!jobs.includes(level.id)) return;
    game.open(c, i, true);
    if (level.id === 'map_map') checkCompactTags(game.scene);
    const machine = game.shift.machine(i, { solution: true });
    if (level.id === 'pred_succ') machine.nodes.push({ kind: 'const', id: 'succ-blueprint', zone: machine.nodes[0].id,
      name: 'Nat.succ', blueprint: { abstract: [{ socket: { kind: 'arg', index: 0 }, name: 'n' }] } });
    game.load(machine);
    game.setRange({ lower: 0, upper: game.layers.max });
    const scene = game.scene;
    for (const v of scene.nodes) {
      const where = `${level.id}: ${v.kind} ${v.title}`;
      const tags = v.plugs.filter(q => q.pill);
      for (const q of v.plugs) {
        if (q.pill) continue;
        // A port without its own tag is a type socket, in another tag's type box.
        assert.ok(tags.some(t => inside(tagBox(t.pill!, t.side, t.unit), q.at)), `${where}: ${q.key} has no tag`);
      }
      for (const q of tags) {
        const pill = q.pill!, { side, at } = placement(scene, v, q), u = q.unit ?? 1;
        assert.equal(q.side, side, `${where}: ${q.key} is on the wrong side`);
        // Flush on its edge, outside it for a block; the wire meets the free side.
        const flush = side === 'top' ? pill.y + pill.h : side === 'bottom' ? pill.y : side === 'left' ? pill.x + pill.w : pill.x;
        assert.ok(close(flush, at), `${where}: ${q.key} is not flush on its edge`);
        const free = side === 'top' ? close(q.at.y, pill.y) : side === 'bottom' ? close(q.at.y, pill.y + pill.h)
          : side === 'left' ? q.at.x < pill.x + K.SLANT * u : q.at.x > pill.x + pill.w - K.SLANT * u;
        assert.ok(free, `${where}: ${q.key}'s wire does not meet its free side`);
        // The type box at one end, the slant at the other: standing inputs
        // are long at the bottom, hanging outputs at the top.
        const box = tagBox(pill, side, u);
        assert.ok(box.w === K.TYPEBOX * u && box.h === pill.h && (close(box.x, pill.x) || close(box.x + box.w, pill.x + pill.w)), `${where}: ${q.key} has no type box`);
        if (side === 'left' || side === 'right') assert.ok(side === 'left' ? close(box.x + box.w, at) : close(box.x, at), `${where}: ${q.key}'s type box is not against its edge`);
        const [tl, tr, br, bl] = tagOutline(pill, side, u);
        const top = tr.x - tl.x, bottom = br.x - bl.x;
        assert.ok(close(Math.abs(top - bottom), K.SLANT * u), `${where}: ${q.key} has no slanted end`);
        assert.equal(bottom > top, side === 'top' || side === 'left', `${where}: ${q.key} is upside down`);
        if (side === 'left' || side === 'right') {
          assert.ok(close(q.at.x, side === 'left' ? (tl.x + bl.x) / 2 : (tr.x + br.x) / 2));
          assert.ok(close(q.at.y, pill.y + pill.h / 2));
        }
        if (v.shape !== 'zone' && side === 'top') assert.ok(pill.x >= v.x - 1e-6 && pill.x + pill.w <= v.x + v.w + 1e-6, `${where}: ${q.key} overhangs its block`);
        seen.add(v.kind);
        if (v.blueprint) seen.add(`blueprint ${v.shape}`);
        seen.add(v.blueprint ? `blueprint ${side}` : `${v.kind} ${side}`);
        if (q.outlet?.kind === 'out') assert.ok(!q.text?.includes('…'), `${where}: unknown output type`);
        if (q.socket?.kind === 'fn' && q.type && q.type !== '…') assert.equal(q.text, q.type, where);
        if (q.socket?.kind === 'result' && q.type) assert.equal(q.text, q.type, where);
        if (v.title === 'Nat.succ' && q.socket?.kind === 'arg') assert.equal(q.text, 'Nat', where);
        if (level.id === 'match_and' && q.outlet?.kind === 'out' && q.type === 'q ∧ p') assert.equal(q.text, '', where);
      }
    }
  }));
  for (const kind of ['const', 'ctor', 'sort', 'arrow', 'build', 'self', 'match', 'arm', 'lambda', 'pi', 'machine', 'blueprint zone', 'blueprint block', 'build left', 'blueprint right', 'pi bottom'])
    assert.ok(seen.has(kind), `no tags checked on a ${kind}`);
});

function checkCompactTags(scene: Scene) {
  const svg = renderScene(scene, 1, { P: PALETTES.dark, selected: null });
  const block = scene.nodes.find(v => v.layer === 0 && v.title === 'congrArg')!;
  const arm = scene.nodes.find(v => v.kind === 'arm' && v.title === 'cons')!;
  const root = scene.nodes[0];
  const markup = (v: Part, q: Plug) => svg.split(`data-${q.socket ? 'socket' : 'outlet'}="${esc(v.id)}|${q.key}"`)[1].split('</g>')[0];
  for (const [v, key, heads] of [[block, 'arg:5', /map β .*… = map α .*…/],
    [block, 'out', /g \(f k\).*… = g \(f k\).*…/], [arm, 'result', /map β .*… = map α .*…/]] as const) {
    const q = v.plugs.find(p => p.key === key)!;
    assert.ok(q.pill!.w < tagW(q.text!) * 0.6, `${v.title} ${key} still takes most of its original width`);
    const tag = markup(v, q);
    assert.ok(tag.match(/<title>(.*?)<\/title>/)?.[1].includes(esc(q.type!)), `${v.title} ${key} lost its full type`);
    assert.match(tag.match(/<text[^>]*>(.*?)<\/text>/)?.[1] ?? '', heads);
  }
  for (const [v, key] of [[block, 'arg:4'], [root, 'result']] as const) {
    const q = v.plugs.find(p => p.key === key)!;
    assert.ok(close(q.pill!.w / (q.unit ?? 1), tagW(q.text!)));
    assert.ok(markup(v, q).includes(`>${esc(q.text!)}</text>`));
  }
}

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
