import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter as load, readChapters } from '../../campaign/read.mjs';
import { Shift } from '../level.ts';
import { fit, tierOf } from './camera.ts';
import { portDeckKey } from './decks.ts';
import { buildScene, G } from './layout.ts';
import { floorAt, zoneAt } from './interact/zones.ts';
import { socketTop } from './ports.ts';
import type { NodeView, Scene } from './layout.ts';
import { obstacles } from './routing.ts';
import { rise } from './project.ts';
import { Game } from './state.ts';
import { addBlock, addWire, syncArms } from '../edit.ts';
import { rootOf } from '../graph.ts';
import type { Machine } from '../graph.ts';

const chapters = (dir: string) => readChapters(dir).map((c) => new Shift(c));
const main = chapters('');
const shifts = [...main, ...chapters('cub-fp-2026/')];
const fixtures = new WeakMap<Shift, Map<number, { m: Machine; s: Scene }>>();
function board(shift: Shift, i: number, solution = true) {
  if (!fixtures.has(shift)) fixtures.set(shift, new Map());
  const cache = fixtures.get(shift)!;
  const key = 2 * i + Number(solution);
  const hit = cache.get(key);
  if (hit) return hit;
  const m = shift.machine(i, { solution });
  const r = shift.check(i, m);
  const { analysis, problems } = r.machines.at(-1)!;
  const value = { m, s: buildScene(m, analysis, r.core, problems) };
  cache.set(key, value);
  return value;
}

test('Job 9 lands the locked arrow and its outlet stub on the result-type terrace', () => {
  const shift = main[0];
  const { s } = board(shift, shift.index.get('identity')!, false);
  const root = s.nodes[0];
  const resultType = s.wires.find(w => w.wire.to.port.kind === 'resultType')!;
  const arrow = s.byId.get(resultType.wire.from.node)!;
  assert.equal(arrow.kind, 'arrow');
  assert.ok(arrow.locked);
  assert.equal(arrow.deck, 1);
  assert.equal(arrow.lift, 0);
  const terrace = root.terraces.find(t => t.deck === arrow.deck)!;
  assert.ok(arrow.x >= terrace.x && arrow.x + arrow.w <= terrace.x + terrace.w);
  assert.ok(arrow.y >= terrace.y && resultType.from.y + G.STUB <= terrace.y + terrace.h);
  assert.equal(floorAt(s, root.id, { x: arrow.x + arrow.w / 2, y: arrow.y + arrow.h / 2 }), arrow.deck);
  const [a, b] = resultType.path;
  assert.equal(b.x, a.x);
  assert.ok(b.y - a.y >= G.STUB);
});

test('the outside Build in Job 8 has a visible lane for each incoming pipe', () => {
  const game = new Game(main);
  game.open(0, main[0].index.get('ready_made_function')!);
  const outer = game.scene.nodes.find(n => n.node.kind === 'build' && n.node.zone === game.scene.nodes[0].id)!;
  const runs = game.scene.wires.filter(w => w.wire.to.node === outer.id).map(w =>
    w.path.slice(1).flatMap((b, i) => w.path[i].y === b.y ? [[w.path[i], b]] : []));
  assert.equal(runs.length, 2);
  for (const [a, b] of runs[0]) for (const [c, d] of runs[1]) {
    if (Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) - Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) > G.STUB) {
      assert.ok(Math.abs(a.y - c.y) >= 18, 'leave floor visible between the two pipes');
    }
  }
});

test('Job 9 keeps the actual result paths on the perimeter and out of the workshop bay', () => {
  const game = new Game(main);
  game.open(0, main[0].index.get('identity')!);
  const root = game.scene.nodes[0];
  const zone = game.scene.nodes.find(n => n.kind === 'lambda')!;
  const bay = zone.workBay!;
  const statement = () => game.scene.wires.find(w => w.wire.to.port.kind === 'resultType')!;
  const delivery = () => game.scene.wires.find(w => w.wire.to.node === root.id && w.wire.to.port.kind === 'result')!;
  const proof = () => game.scene.wires.find(w => w.wire.to.node === zone.id && w.wire.to.port.kind === 'result')!;
  const path = statement().path;
  const west = root.x + G.SW / 2;
  assert.deepEqual(path.slice(2, 4).map(p => p.x), [west, west]);
  assert.ok(path[3].y >= zone.y + zone.h + 18, 'the bottom run is beyond the enclosure');
  assert.equal(path[4].y, path[3].y);
  assert.equal(path[4].x, statement().to.x);
  assert.deepEqual(statement().to, root.right.find(r => r.key === 'resultType')!.mouth);
  assert.deepEqual(delivery().path, [zone.out!.fitting!.at, root.right.find(r => r.key === 'result')!.fitting!.at]);

  const from = { node: zone.id, port: zone.rows[0].outlet! };
  const to = { node: zone.id, port: { kind: 'result' } as const };
  const preview = game.previewResult(from, to);
  assert.equal(game.wire(from, to), undefined);
  assert.deepEqual(statement().path, path);
  assert.deepEqual(proof().path, preview);
  assert.equal(proof().carries, 'proof');
  assert.ok(proof().path[2].x < bay.x && proof().path[2].y < bay.y);
  assert.ok(proof().path[3].x < bay.x && proof().path[3].y > bay.y + bay.h);
});

test('Job 9 has two Build positions beside the statement bank without growing the blueprint', () => {
  const game = new Game(main);
  game.open(0, main[0].index.get('identity')!);
  const root = game.scene.nodes[0];
  const zone = game.scene.nodes.find(n => n.kind === 'lambda')!;
  assert.ok(root.w > root.h, 'both areas share one landscape room');
  assert.ok(root.terraces.every(t => t.x + t.w + G.GAPX < zone.x && zone.y < t.y + t.h + rise(t.down)));
  const y = zone.rows[0].valueFitting!.at.y + 2 * G.GAPY;
  // Fit two castings and their west-facing function plates inside the same shop.
  for (const x of [zone.x + 168, zone.x + 536]) {
    assert.equal(game.place({ kind: 'build' }, zone.id, { x, y }), undefined);
  }
  const settled = game.scene.byId.get(zone.id)!;
  assert.deepEqual([settled.x, settled.y, settled.w, settled.h], [zone.x, zone.y, zone.w, zone.h]);
  assert.deepEqual(game.scene.nodes[0].terraces, root.terraces);
  for (const build of game.scene.nodes.filter(n => n.kind === 'build')) {
    const inlet = build.rows.find(r => r.key === 'fn')!.fitting!;
    assert.ok(inlet.top.x >= zone.x + G.SW && build.x + build.w <= zone.x + zone.w - G.SW);
  }
});

test('unfinished lambda zones keep a clear bay even when their outlet and body result are wired', () => {
  const shift = main[0];
  for (const id of ['identity', 'ready_made_function']) {
    const i = shift.index.get(id)!;
    const { s } = board(shift, i, false);
    const zone = s.nodes.find(v => v.kind === 'lambda')!;
    assert.ok(s.wires.some(w => w.wire.from.node === zone.id && w.wire.from.port.kind === 'out'), id);
    if (id === 'ready_made_function') assert.ok(zone.right.find(r => r.key === 'result')?.wired);
    const b = zone.workBay!;
    assert.ok(b.w >= 220 && b.h >= 132, id);
    const result = zone.right.find(r => r.key === 'result')!;
    assert.ok(b.y + b.h + G.STUB <= result.fitting!.at.y, id);
    for (const x of [b.x, b.x + b.w]) for (const y of [b.y, b.y + b.h]) {
      assert.equal(zoneAt(s, x, y), zone.id, id);
      assert.equal(floorAt(s, zone.id, { x, y }), zone.deck, id);
    }
    for (const w of s.wires) for (let k = 1; k < w.path.length; k++) {
      const a = w.path[k - 1], p = w.path[k];
      assert.ok(Math.max(a.x, p.x) <= b.x || Math.min(a.x, p.x) >= b.x + b.w ||
        Math.max(a.y, p.y) <= b.y || Math.min(a.y, p.y) >= b.y + b.h, `${id} wire ${w.wire.id} crosses the bay`);
    }
    assert.ok(!board(shift, i).s.nodes.find(v => v.kind === 'lambda')?.workBay, `${id} reference has no reserved bay`);
  }
});

test('decks: congruence puts its inputs on levels 0, 1 and 2', () => {
  const shift = main.find((s) => s.chapter.levels.some((l) => l.id === 'congruence'))!;
  const i = shift.chapter.levels.findIndex((l) => l.id === 'congruence');
  const { s } = board(shift, i);
  const root = s.nodes[0].node;
  const levels = root.kind === 'machine' ? root.ports.map((p) => s.decks.port.get(portDeckKey(root.id, { kind: 'port', port: p.id })) ?? 0) : [];
  assert.deepEqual([...new Set(levels)].sort(), [0, 1, 2], levels.join());
  // The `Type` blocks that type α and β stand one deck higher still.
  assert.equal(s.decks.max, 3);
});

const every = function* (variants = [true]) {
  for (const shift of shifts) for (let i = 0; i < shift.length; i++) for (const solution of variants) {
    yield { ...board(shift, i, solution), shift, i, label: `${shift.chapter.id}/${shift.level(i).id} ${solution ? 'reference' : 'start'}` };
  }
};

test('every reference solution lays out inside its zones, without overlapping siblings on one deck', () => {
  for (const { s, shift, i, label } of every()) {
    for (const v of s.nodes) {
      assert.ok(Number.isFinite(v.x + v.y + v.w + v.h), label);
      const parent = v.node.kind === 'machine' ? undefined : s.byId.get(v.node.kind === 'arm' ? v.node.match : v.node.zone);
      if (parent) {
        assert.ok(v.x >= parent.x && v.y >= parent.y && v.x + v.w <= parent.x + parent.w && v.y + v.h <= parent.y + parent.h, `${label} ${v.id} inside ${parent.id}`);
      }
    }
    const sibs = new Map<string, typeof s.nodes>();
    for (const v of s.nodes) {
      const key = v.node.kind === 'machine' ? '' : v.node.kind === 'arm' ? v.node.match : v.node.zone;
      sibs.set(key, [...(sibs.get(key) ?? []), v]);
    }
    for (const group of sibs.values()) for (const a of group) for (const b of group) {
      if (a.id >= b.id || a.deck !== b.deck) continue;
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${label} ${a.id}/${b.id} overlap`);
    }
    assert.ok(s.wires.length > 0 || shift.level(i).solution.length < 4, label);
  }
});

test('a wiring cycle through an arm still lays every block out at finite places', () => {
  const shift = new Shift(load('naturals.json'));
  const i = shift.chapter.levels.findIndex((l) => l.id === 'double');
  const m = shift.machine(i);
  const root = rootOf(m)!;
  const [match] = addBlock(m, { kind: 'match' }, root.id);
  const [outside] = addBlock(m, { kind: 'const', name: 'Nat.succ' }, root.id);
  addWire(m, { node: root.id, port: { kind: 'port', port: root.ports[0].id } }, { node: match, port: { kind: 'scrutinee' } });
  syncArms(shift.core, m, shift.check(i, m).machines.at(-1)!.analysis);
  const arm = m.nodes.find((n) => n.kind === 'arm' && n.ctor === 'Nat.succ')!;
  assert.ok(arm.kind === 'arm');
  const [inside] = addBlock(m, { kind: 'const', name: 'Nat.succ' }, arm.id);
  addWire(m, { node: arm.id, port: { kind: 'port', port: arm.ports[0].id } }, { node: outside, port: { kind: 'arg', index: 0 } });
  addWire(m, { node: outside, port: { kind: 'out' } }, { node: inside, port: { kind: 'arg', index: 0 } });
  const r = shift.check(i, m).machines.at(-1)!;
  const scene = buildScene(m, r.analysis, shift.core, r.problems);
  for (const v of scene.nodes) assert.ok([v.x, v.y, v.w, v.h].every(Number.isFinite), `${v.id} ${v.kind}`);
});

const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
const parentOf = (s: Scene, v: NodeView) => (v.node.kind === 'machine' ? undefined : s.byId.get(v.node.kind === 'arm' ? v.node.match : v.node.zone));

test('flow runs top to bottom: sockets on the top edge, outlets at the bottom, Build and blueprint at the sides', () => {
  for (const { s, label } of every()) {
    for (const v of s.nodes) {
      const at = `${label} ${v.id} ${v.kind}`;
      if (!v.isZone) for (const r of v.rows) {
        if (v.kind === 'build' && r.key === 'fn') assert.ok(near(r.at.x, v.x) && r.enter === 'right', `${at} takes its function on the left`);
        else assert.ok(v.solids.some((q) => near(r.at.y, q.y) && r.at.x > q.x && r.at.x < q.x + q.w) && r.enter === 'down', `${at} ${r.key} on its part's top edge`);
      }
      if (v.kind === 'match') for (const r of v.rows) assert.ok(v.solids.some((q) => near(r.at.y, q.y) && r.at.x > q.x && r.at.x < q.x + q.w), `${at} ${r.key} on its tower's top edge`);
      if (v.out) {
        if (v.blueprint) assert.ok(near(v.out.at.x, v.x + v.w) && v.out.exit === 'right', `${at} blueprint outlet on the right`);
        else assert.ok(near(v.out.at.y, v.y + v.h) && v.out.exit === 'down', `${at} outlet at the bottom`);
      }
      if (v.isZone && v.kind !== 'match') {
        const result = v.right.find((r) => r.key === 'result')!;
        assert.ok(near(result.at.y, v.y + v.h - G.BW) && result.enter === 'down', `${at} result in the bottom wall`);
        const kids = s.nodes.filter((k) => parentOf(s, k) === v && k.deck === v.deck);
        for (const r of v.rows) {
          // An input enters through the top: above every deck-0 block of the zone, the value passing straight down.
          assert.ok(r.outAt && kids.every((k) => k.y > r.outAt!.y), `${at} ${r.key} enters above the floor`);
          if (r.socket?.kind === 'gap') assert.ok(near(r.at.y, v.y) && near(r.at.x, r.outAt!.x), `${at} ${r.key} gap in the top wall`);
          const type = v.right.find((t) => t.key === `type:${r.outlet?.kind === 'port' ? r.outlet.port : ''}`);
          if (type) assert.deepEqual(type.mouth, socketTop(r.valueFitting!), `${at} ${r.key} type enters the distinct left connection`);
        }
      }
    }
  }
});

test('deck-0 wires between blocks of one zone run downward', () => {
  for (const { s, label } of every()) for (const w of s.wires) {
    const a = s.byId.get(w.wire.from.node)!, b = s.byId.get(w.wire.to.node)!;
    if (a.isZone || b.isZone || a.deck || b.deck || parentOf(s, a) !== parentOf(s, b) || w.wire.from.port.kind !== 'out') continue;
    if (a.blueprint || w.wire.to.port.kind === 'fn') continue;
    assert.ok(a.y + a.h <= b.y, `${label} ${a.id} above ${b.id}`);
  }
});

test('a raised block over the lower floor has room for its legs', () => {
  let seen = 0;
  for (const { s, label } of every()) for (const v of s.nodes) {
    if (!v.lift) continue;
    seen++;
    const parent = parentOf(s, v)!;
    assert.ok(v.y + v.h + rise(v.lift) <= parent.y + parent.h - G.BW, `${label} ${v.id}: legs fit before bottom wall`);
  }
  assert.ok(seen > 0);
});

test('hall inputs are terraced: higher decks further top-left, deck n on the edge of terrace n+1', () => {
  let terraced = 0;
  for (const { s, label } of every()) for (const v of s.nodes) {
    if (!v.isZone || v.kind === 'match') continue;
    const ports = v.rows.filter((r) => r.outAt);
    for (const a of ports) for (const b of ports) {
      if (a.deck <= b.deck) continue;
      assert.ok(a.outAt!.y < b.outAt!.y && a.outAt!.x < b.outAt!.x, `${label} ${v.id}: ${a.key} (deck ${a.deck}) top-left of ${b.key} (deck ${b.deck})`);
    }
    for (const r of ports) {
      const above = v.terraces.find((t) => t.deck > r.deck && t.deck - t.down === r.deck);
      if (above) { terraced++; assert.ok(near(above.y + above.h + rise(above.down), r.outAt!.y) && r.outAt!.x <= above.x + above.w, `${label} ${v.id} ${r.key} at the foot of terrace ${above.deck}`); }
      else assert.ok(near(r.outAt!.y, v.wallFoot - rise(Math.max(0, ...v.terraces.map(t => t.deck - v.deck)))), `${label} ${v.id} ${r.key} at the top wall`);
    }
  }
  assert.ok(terraced > 0);
});

test('wires are orthogonal and never pass through a block on their deck', () => {
  const nodesOf = (m: Machine) => new Map(m.nodes.map((n) => [n.id, n]));
  for (const { s, m, label } of every()) {
    const nodes = nodesOf(m);
    for (const w of s.wires) {
      const at = `${label} wire ${w.wire.id} ${w.wire.from.node}->${w.wire.to.node}`;
      assert.deepEqual([w.path[0], w.path.at(-1)], [w.from, w.to], at);
      const blocks = obstacles(s, nodes, w).flatMap((v) => v.solids.map((q) => ({ ...q, id: v.id, kind: v.kind })));
      for (let i = 0; i + 1 < w.path.length; i++) {
        const p = w.path[i], q = w.path[i + 1];
        assert.ok(near(p.x, q.x) || near(p.y, q.y), `${at} segment ${i} is orthogonal`);
        const [x0, x1] = [Math.min(p.x, q.x), Math.max(p.x, q.x)], [y0, y1] = [Math.min(p.y, q.y), Math.max(p.y, q.y)];
        for (const v of blocks) {
          const through = x1 > v.x + 0.5 && x0 < v.x + v.w - 0.5 && y1 > v.y + 0.5 && y0 < v.y + v.h - 0.5;
          assert.ok(!through, `${at} segment ${i} passes through ${v.id} ${v.kind}`);
        }
      }
    }
  }
});

// Decks may stack, but the reference solutions have room to spare, so the
// layout keeps every block clear of blocks on other decks too, and every
// wire clear of every block but its own ends and their zones.
test('Fit shows every starting and reference hall closed, without overlaps or wires crossing blocks', () => {
  for (const { s, label } of every([false, true])) {
    // The board area at the desktop browser test size (1900 × 1600),
    // with the outer padding used by Fit.
    const camera = fit(s.w + 40, s.h + 40, 1310, 1514);
    assert.equal(tierOf(camera.scale), 'closed', `${label}: ${s.w} × ${s.h}`);
    const up = (v: NodeView) => { const out = new Set<string>(); for (let n = v.node; n.kind !== 'machine'; ) { const z = n.kind === 'arm' ? n.match : n.zone; out.add(z); n = s.byId.get(z)!.node; } return out; };
    const clear = (r: { x: number; y: number; w: number; h: number }, v: NodeView) => r.x + r.w <= v.x + 0.5 || v.x + v.w <= r.x + 0.5 || r.y + r.h <= v.y + 0.5 || v.y + v.h <= r.y + 0.5;
    for (const a of s.nodes) for (const b of s.nodes) {
      if (a.id < b.id && !up(a).has(b.id) && !up(b).has(a.id)) assert.ok(clear(a, b), `${label} ${a.id}/${b.id} overlap`);
    }
    for (const w of s.wires) {
      const ends = [w.wire.from.node, w.wire.to.node].map((id) => s.byId.get(id)!);
      const skip = new Set([...ends.map((v) => v.id), ...ends.flatMap((v) => [...up(v)])]);
      for (const v of s.nodes) {
        if (skip.has(v.id) || v.node.kind === 'machine') continue;
        for (let i = 0; i + 1 < w.path.length; i++) {
          const p = w.path[i], q = w.path[i + 1];
          const seg = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x), h: Math.abs(p.y - q.y) };
          assert.ok(clear(seg, v), `${label} wire ${w.wire.id} crosses ${v.id} ${v.kind}`);
        }
      }
    }
  }
});
