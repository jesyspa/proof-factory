import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { analyzeWorkspace } from './analyze.mjs';
import { importFloor } from './import.mjs';
import { Chapter } from './level.mjs';
import * as model from './model.mjs';
import { wireClearance } from './clearance.mjs';
import { routeNets } from './route.mjs';
import { buildScene } from './scene.mjs';
import { tidyLayout } from './tidy.mjs';
import workshop from './themes/workshop.mjs';

const load = (file) => JSON.parse(readFileSync(new URL(`../campaign/${file}`, import.meta.url), 'utf8'));

for (const delta of [0, 8, -8]) test(`campaign wires keep off blocks at focus levels 0 to 2 (size offset ${delta})`, () => {
  const base = workshop.metrics;
  const metrics = delta === 0 ? base : {
    ...base,
    textW: (s, size) => Math.max(0, base.textW(s, size) + (size === base.block.labelSize ? delta : 0)),
    block: { ...base.block, minW: base.block.minW + delta, h: base.block.h + delta, openH: base.block.openH + delta },
  };
  for (const file of load('campaign.json').chapters) {
    const chapter = new Chapter(load(file));
    chapter.chapter.levels.forEach((level, i) => {
      const workspace = chapter.workspace(i, { solution: true });
      const floor = workspace.floors.at(-1);
      const analysis = analyzeWorkspace(workspace).floors.at(-1);
      for (let focus = 0; focus <= Math.min(analysis.maxLevel, 2); focus++) {
        const view = { focus, expanded: false, scale: 1, open: new Set() };
        const scene = buildScene(floor, analysis, view, null, metrics);
        const where = `${level.id} at level ${focus}`;
        assert.equal([...scene.routes.values()].reduce((n, r) => n + r.failed.length, 0), 0, where);
        for (const it of scene.items.filter((x) => x.type === 'wire')) {
          // Wires on the faint level may pass under blocks of the focused one.
          const blocks = scene.items.filter((b) => b.type === 'block' && (it.vis === 'vivid' || b.level === it.level)).map((b) => b.bp?.box ?? b.rect);
          assertClear(it.points, blocks, `${where}: wire ${it.id ?? '(shared)'}`);
        }
      }
    });
  }
});

// Reference layouts where a block sits too close under a zone's inputs for
// every wire to keep its gap; the router then gives up the gap there.
const cramped = new Set(['match_nested', 'de_morgan', 'append', 'mirror']);

test('campaign wires leave ports straight and keep clear of other ports and wires', () => {
  const metrics = workshop.metrics;
  let parallel = 0, short = 0;
  for (const file of load('campaign.json').chapters) {
    const chapter = new Chapter(load(file));
    chapter.chapter.levels.forEach((level, i) => {
      const workspace = chapter.workspace(i, { solution: true });
      const floor = workspace.floors.at(-1);
      const analysis = analyzeWorkspace(workspace).floors.at(-1);
      const scene = buildScene(floor, analysis, { focus: 0, expanded: false, scale: 1, open: new Set() }, null, metrics);
      const v = wireClearance(scene, floor);
      assert.deepEqual(v.zigzag, [], level.id);
      if (!cramped.has(level.id)) assert.deepEqual(v.port, [], level.id);
      // Only ports packed closer than two leads turn sooner.
      for (const l of v.lead) assert.ok(l.len >= 10 || level.id === 'match_nested', `${level.id}: ${JSON.stringify(l)}`);
      parallel += v.parallel.length;
      short += v.lead.length;
    });
  }
  // Where ports or zones leave no room the router lets these slip; there
  // were over a hundred close parallel runs and four hundred short leads
  // before wires kept clear.
  assert.ok(parallel <= 20, `${parallel} close parallel runs`);
  assert.ok(short <= 200, `${short} short leads`);
});

test('Tidy shrinks campaign solutions without moving the statement or breaking layout and wires', () => {
  const metrics = workshop.metrics;
  const view = { focus: 0, expanded: false, scale: 1, open: new Set() };
  const failures = [];
  for (const file of load('campaign.json').chapters) {
    const chapter = new Chapter(load(file));
    chapter.chapter.levels.forEach(({ id, allows }, i) => {
      for (const locked of ['de_morgan', 'match_nested', 'even_half'].includes(id) ? [false, true] : [false]) {
        const work = chapter.workspace(i, { solution: true });
        if (locked) Object.assign(work.floors.at(-1), importFloor(chapter.defs[i], { arity: chapter.arity, locked }));
        const floor = work.floors.at(-1);
        const before = analyzeWorkspace(work);
        const A = before.floors.at(-1);
        const fixed = structuredClone(floor.nodes.filter((n) => n.locked));
        const options = { lambdaControls: { input: allows.lambda, blueprint: allows.blueprint } };
        const label = locked ? `${id} (locked statement)` : id;
        const measure = () => buildScene(floor, A, view, null, metrics, { ...options, measure: true });
        const old = measure();
        const layout = tidyLayout(floor, A, view, metrics, options);
        assert.ok(layout && model.applyLayout(floor, layout), `${label}: did not tidy`);
        const tidy = measure();
        assert.deepEqual(floor.nodes.filter((n) => n.locked), fixed, label);
        for (const n of fixed) if (n.kind !== 'floor') assert.deepEqual(tidy.geometry.get(n.id), old.geometry.get(n.id), label);
        const after = analyzeWorkspace(work);
        assert.equal(after.lean, before.lean, label);
        assert.ok(chapter.solved(i, after), label);
        for (const [node, { size }] of tidy.zones) {
          const prev = old.zones.get(node).size;
          assert.ok(size.w <= prev.w && size.h <= prev.h, `${label}: ${node} grew`);
        }
        const arm = (ctor) => floor.nodes.find((n) => n.kind === 'arm' && n.ctor === ctor);
        const body = (n) => floor.nodes.filter((c) => c.zone === n.id);
        if (id === 'even_half' || id === 'de_morgan') {
          const short = arm(id === 'even_half' ? 'Even.zero' : 'Or.inr');
          const r = tidy.geometry.get(short.id);
          const last = Math.max(...body(short).map((n) => {
            const b = tidy.clearance.get(n.id);
            return b.y + b.h;
          }));
          assert.ok(r.y + r.h - last <= metrics.zone.bottom + metrics.port.h + 24, `${label}: short arm stretched`);
        }
        if (id === 'even_half') {
          const exists = arm('Exists.intro');
          const rect = (name) => tidy.clearance.get(body(exists).find((n) => n.name === name).id);
          const congr = rect('congrArg'), intro = rect('Exists.intro');
          const gap = intro.y - congr.y - congr.h;
          assert.ok(gap >= 18 && gap <= 24, `${label}: uneven proof chain gap ${gap}`);
          assert.ok(congr.y - tidy.geometry.get(exists.id).y < 160, `${label}: type frame pushed the proof chain down`);
        }
        const parent = (n) => n.kind === 'arm' ? n.match : n.zone;
        for (const [j, a] of floor.nodes.entries()) for (const b of floor.nodes.slice(j + 1)) {
          if (parent(a) !== parent(b) || Math.abs((A.levels[a.id] ?? 0) - (A.levels[b.id] ?? 0)) > 1) continue;
          const r = tidy.geometry.get(a.id), s = tidy.geometry.get(b.id);
          if (r.x < s.x + s.w && s.x < r.x + r.w && r.y < s.y + s.h && s.y < r.y + r.h) {
            failures.push(`${label}: ${a.id} and ${b.id} overlap`);
          }
        }
        for (let focus = 0; focus <= A.maxLevel; focus++) {
          const scene = buildScene(floor, A, { ...view, focus }, null, metrics, options);
          const failed = [...scene.routes.values()].flatMap((route) => route.failed);
          if (failed.length) failures.push(`${label} level ${focus}: ${failed.join(', ')} unrouted`);
          for (const wire of scene.items.filter((item) => item.type === 'wire')) {
            const blocks = scene.items.filter((b) => b.type === 'block' && (wire.vis === 'vivid' || b.level === wire.level));
            assertClear(wire.points, blocks.map((b) => b.bp?.box ?? b.rect), `${label} level ${focus}: ${wire.id ?? '(shared)'}`);
          }
        }
      }
    });
  }
  assert.deepEqual(failures, []);
});

function assertClear(points, blocks, where) {
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1], b = points[k];
    assert.ok(a.x === b.x || a.y === b.y, `${where}: a diagonal segment`);
    const overlap = (u, v, lo, hi) => Math.max(u, v) > lo && Math.min(u, v) < hi;
    assert.ok(!blocks.some((r) => overlap(a.x, b.x, r.x, r.x + r.w) && overlap(a.y, b.y, r.y, r.y + r.h)),
      `${where}: segment ${JSON.stringify([a, b])} crosses a block`);
  }
}

test('imported type builders feed side sockets from the left without widening the play floor', () => {
  const cases = [
    ['propositional.json', 'cases', 1, false, 3],
    ['naturals.json', 'zero_add', 2, true, 1],
    ['lists.json', 'map_append', 1, false, 1],
  ];
  for (const [file, id, focus, solution, count] of cases) {
    const chapter = new Chapter(load(file));
    const workspace = chapter.workspace(chapter.index.get(id), { solution });
    const floor = workspace.floors.at(-1), root = model.rootOf(floor);
    const analysis = analyzeWorkspace(workspace).floors.at(-1);
    const view = { focus, expanded: false, scale: 1, open: new Set() };
    const scene = buildScene(floor, analysis, view, null, workshop.metrics);
    const types = floor.wires.filter(({ from, to }) => from.port === 'out' && to.node === root.id
      && (to.port.startsWith('type:') || to.port === 'resultType'));
    const shown = types.map(({ from, to }) => [scene.ports.get(`${from.node}|out`), scene.ports.get(`${to.node}|${to.port}`)])
      .filter(([src, dst]) => src.level === focus && dst.level === focus);
    assert.equal(shown.length, count, id);
    for (const [src, dst] of shown) assert.ok(dst.x - src.x >= workshop.metrics.lane, id);
    if (!solution) {
      const play = buildScene(floor, analysis, { ...view, focus: 0 }, null, workshop.metrics);
      assert.equal(play.boxes.get(root.id).w, model.SIZES.floor.w, id);
    }
  }
});

// A floor `f (n : Nat) : Nat` with blocks placed by setup(place, wire, root, dock).
function small(setup) {
  const ws = model.emptyWorkspace();
  const fl = model.addFloor(ws, 'f');
  const root = fl.nodes[0];
  model.addDock(fl, root.id, 'n', 200);
  const place = (name, x, y, level = 0) => model.placeNode(fl, { kind: 'const', name }, x, y, level);
  const wire = (a, ap, b, bp) => model.addWire(fl, { node: a.id, port: ap }, { node: b.id, port: bp });
  wire(place('Nat', 40, -120, 1), 'out', root, `type:${root.docks[0].id}`);
  wire(place('Nat', 140, -120, 1), 'out', root, 'resultType');
  const before = fl.nodes.length;
  setup(place, wire, root, `dock:${root.docks[0].id}`);
  const mine = new Set(fl.nodes.slice(before).map((n) => n.id));
  const scene = buildScene(fl, analyzeWorkspace(ws).floors[0], { focus: 0, expanded: false, scale: 1, open: new Set() }, null, workshop.metrics);
  return { fl, scene, shifted: [...scene.shifts.keys()].filter((id) => mine.has(id)) };
}

test('a block stays where it is placed unless it overlaps a neighbour or its zone header', () => {
  const free = small((place) => {
    place('Nat.succ', 100, 160);
    place('Nat.succ', 100, 160 + workshop.metrics.block.h + 30);
    place('Nat.succ', 240, 160);
  });
  assert.deepEqual(free.shifted, []);
  const overlapping = small((place) => {
    place('Nat.succ', 100, 160);
    place('Nat.succ', 110, 170);
  });
  assert.equal(overlapping.shifted.length, 1);
});

test('wires keep a lane clear of a block they pass where there is room', () => {
  let obstacle;
  const { fl, scene } = small((place, wire, root, dock) => {
    const s = place('Nat.succ', 600, 500);
    obstacle = place('Nat.succ', 160, 300);
    wire(root, dock, s, 'arg:0');
    wire(s, 'out', root, 'result');
  });
  const box = scene.boxes.get(obstacle.id);
  const { pitch, blockPad } = { pitch: workshop.metrics.lane, blockPad: { x: 7, top: 13 } };
  for (const it of scene.items.filter((x) => x.type === 'wire' && x.vis === 'vivid')) {
    for (let k = 1; k < it.points.length; k++) {
      const a = it.points[k - 1], b = it.points[k];
      const gapX = Math.max(box.x - Math.max(a.x, b.x), Math.min(a.x, b.x) - box.x - box.w);
      const gapY = Math.max(box.y - Math.max(a.y, b.y), Math.min(a.y, b.y) - box.y - box.h);
      assert.ok(Math.max(gapX, gapY) >= blockPad.x + pitch, `wire ${it.id} runs ${Math.max(gapX, gapY)} from the block`);
    }
  }
  assert.ok(fl.nodes.length);
});

test('wires entering side sockets do not run parallel on nearly touching rows', () => {
  const nets = [200, 208].map((y, i) => ({
    key: `net${i}`, level: 0, src: { x: 48 + 12 * i, y: 60 }, from: { node: `src${i}`, port: 'out' },
    targets: [{ wire: `wire${i}`, b: { x: 400 + 48 * i, y, edge: 'left' }, to: { node: `dst${i}`, port: 'fn' } }],
  }));
  const nodes = new Map(nets.flatMap((n) => [[n.from.node, { kind: 'const' }], [n.targets[0].to.node, { kind: 'built' }]]));
  const routed = [...routeNets(nets, { items: [] }, nodes).values()];
  for (const net of routed) assert.deepEqual(net.failed, []);
  const rows = (net) => net.chains.flatMap(({ points }) => points.slice(1).flatMap((b, i) => {
    const a = points[i];
    return a.y === b.y ? [{ y: a.y, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x) }] : [];
  }));
  for (const a of rows(routed[0])) for (const b of rows(routed[1])) {
    if (Math.max(a.lo, b.lo) < Math.min(a.hi, b.hi)) assert.ok(Math.abs(a.y - b.y) >= 11, `${a.y} and ${b.y} crowd each other`);
  }
});

test('a block on another level does not push a block placed under it', () => {
  const { shifted } = small((place) => {
    place('Nat.succ', 100, 200, 1);
    place('Nat.succ', 100, 200, 0);
  });
  assert.deepEqual(shifted, []);
});
