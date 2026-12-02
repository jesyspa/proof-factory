import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter as load, readChapters } from '../../campaign/read.mjs';
import { Shift } from '../level.ts';
import { Game } from './state.ts';
import { portDeckKey } from './decks.ts';
import type { DeckMode } from './decks.ts';
import { buildScene, G, physicalPorts } from './layout.ts';
import { PORT } from './ports.ts';
import { blankPresentation } from './board.ts';
import { floorsAbove } from './floors.ts';
import type { NodeView, Scene } from './layout.ts';
import { obstacles } from './routing.ts';
import { addBlock, addPort, addWire, syncArms, toggleBlueprint } from '../edit.ts';
import { rootOf } from '../graph.ts';
import type { Machine } from '../graph.ts';

const chapters = (dir: string) => readChapters(dir).map((c) => new Shift(c));
const main = chapters('');
const campaigns = [...main, ...chapters('cub-fp-2026/')];

// The campaign assertions inspect the same immutable route fixtures.
const fixtures = new WeakMap<Shift, Map<string, Scene>>();
const scene = (shift: Shift, i: number, solution = true, mode: DeckMode = 'terraces') => {
  const cache = fixtures.get(shift) ?? new Map<string, Scene>();
  fixtures.set(shift, cache);
  const key = `${i}|${solution}|${mode}`;
  const known = cache.get(key);
  if (known) return known;
  const m = shift.machine(i, { solution });
  const r = shift.check(i, m);
  const { analysis, problems } = r.machines.at(-1)!;
  const s = buildScene(m, analysis, r.core, problems, undefined, mode);
  cache.set(key, s);
  return s;
};

test('a lambda result plate shows the wired type even without an expected type', () => {
  const shift = main.find((s) => s.chapter.levels.some((l) => l.id === 'compose'))!;
  const i = shift.chapter.levels.findIndex((l) => l.id === 'compose');
  const m = shift.machine(i, { solution: true });
  const z = m.nodes.find((n) => n.kind === 'lambda')!;
  // Leave the λ outlet unwired so the machine's result cannot supply its type.
  m.wires = m.wires.filter((w) => w.from.node !== z.id || w.from.port.kind !== 'out');
  const result = () => {
    const r = shift.check(i, m);
    const { analysis, problems } = r.machines.at(-1)!;
    return buildScene(m, analysis, r.core, problems, undefined, 'side').byId.get(z.id)!
      .right.find((r) => r.key === 'result')!.port!.text;
  };
  assert.equal(result(), 'r');
  m.wires = m.wires.filter((w) => w.to.node !== z.id || w.to.port.kind !== 'result');
  assert.equal(result(), '?');
});

test('a Build wire carrying a dependent proof uses a pipe, not a belt', () => {
  const shift = new Shift(load('predicate.json'));
  const i = shift.chapter.levels.findIndex((l) => l.id === 'match_exists_build');
  const s = scene(shift, i, true, 'side');
  const h = s.wires.find((w) => w.wire.to.port.kind === 'fn' && w.deck === 0)!;
  assert.equal(h.type, '∀ x, P x → Q');
  assert.equal(h.carries, 'proof');
  assert.equal(s.wires.find((w) => w.wire.to.node === h.wire.to.node && w.type === 'α')?.carries, 'data');
});

test('Build accepts a function from the north under its left hood; a blueprint drops from its right mouth', () => {
  const shift = new Shift(load('implication.json'));
  for (const [job, socket] of [['chain', 'fn'], ['identity', 'result']]) {
    const s = scene(shift, shift.index.get(job)!, true, 'side');
    const routes = s.wires.filter(w => !w.docked && !w.link && w.wire.to.port.kind === socket &&
      (socket === 'fn' || w.wire.from.port.kind === 'out' && s.byId.get(w.wire.from.node)?.blueprint));
    assert.ok(routes.length, job);
    for (const w of routes) {
      if (socket === 'fn') {
        const build = s.byId.get(w.wire.to.node)!;
        const g = build.rows.find(r => r.key === 'fn')!.port!;
        assert.equal(g.kind, 'back');
        assert.ok(g.top.x + g.top.w <= build.x + 0.01);
        assert.deepEqual(w.to, { x: g.x, y: g.top.y });
        const last = w.path.at(-2)!;
        assert.ok(last.x === w.to.x && last.y < w.to.y, 'the wire enters under the hood from the north');
      } else {
        const blueprint = s.byId.get(w.wire.from.node)!;
        const g = blueprint.out!.port!;
        assert.equal(g.kind, 'front');
        assert.ok(g.top.x >= blueprint.x + blueprint.w);
        assert.deepEqual(w.from, { x: g.x, y: g.face!.y + g.face!.h });
        assert.ok(w.path[1].x === w.from.x && w.path[1].y > w.from.y, 'the wire drops without an elbow');
      }
    }
  }
});

test('decks: congruence puts its inputs on levels 0, 1 and 2', () => {
  const shift = main.find((s) => s.chapter.levels.some((l) => l.id === 'congruence'))!;
  const i = shift.chapter.levels.findIndex((l) => l.id === 'congruence');
  const s = scene(shift, i);
  const root = s.nodes[0].node;
  const levels = root.kind === 'machine' ? root.ports.map((p) => s.decks.port.get(portDeckKey(root.id, { kind: 'port', port: p.id })) ?? 0) : [];
  assert.deepEqual([...new Set(levels)].sort(), [0, 1, 2], levels.join());
  // The `Type` blocks that type α and β stand one deck higher still.
  assert.equal(s.decks.max, 3);
});

for (const [job, arity, staleStep, supportedSteps] of [
  ['assume', 4, true, 0], ['assume', 2, false, 0], ['build_inside', 1, false, 1],
] as const) test(`an unwired ${arity}-input blueprint in ${job} has no phantom decks`, () => {
  const shift = new Shift(load('implication.json'));
  const i = shift.chapter.levels.findIndex((l) => l.id === job);
  const m = shift.machine(i), root = rootOf(m)!;
  const [id] = addBlock(m, { kind: 'lambda' }, root.id);
  for (let j = 1; j < arity; j++) addPort(m, id);
  toggleBlueprint(m, id, shift.check(i, m).machines.at(-1)!.analysis);
  const { analysis, problems } = shift.check(i, m).machines.at(-1)!;
  const saved = blankPresentation();
  buildScene(m, analysis, shift.core, problems, saved);
  if (staleStep) {
    // A saved layout can still carry steps assigned to the unknown types.
    Object.values(saved.slots[id].ports).forEach((slot, j) => { slot.y += j * G.STEP; });
    saved.boxes[id].h += arity * G.STEP;
  }
  const before = structuredClone(saved.boxes);
  const s = buildScene(m, analysis, shift.core, problems, saved);
  const lambda = s.byId.get(id)!;
  assert.ok(lambda.rows.every((r) => r.deck === 0 && r.outAt?.y === lambda.y + G.HH + PORT.REACH));
  assert.deepEqual(lambda.terraces, []);
  for (const [part, box] of Object.entries(before)) if (part !== root.id) {
    assert.deepEqual(saved.boxes[part], box, `${part} stays where it was saved`);
  }
  assert.ok(saved.boxes[root.id].w >= before[root.id].w && saved.boxes[root.id].h >= before[root.id].h);
  const hall = s.byId.get(root.id)!;
  const b = lambda.placement!, room = hall.interior!;
  assert.ok(b.x >= room.x && b.y >= room.y && b.x + b.w <= room.x + room.w && b.y + b.h <= room.y + room.h,
    'the outer room fits the saved blueprint and its outlet');
  const kids = s.nodes.filter((v) => 'zone' in v.node && v.node.zone === root.id);
  const lower = floorsAbove(hall, kids, 0);
  const all = floorsAbove(hall, kids);
  assert.deepEqual(lower.map((f) => f.deck), supportedSteps ? [1] : []);
  assert.ok(all.length > lower.length, 'real type machinery still has floors on its own decks');
  const outlet = lambda.out!.port!;
  const mouth = { ...outlet.top, h: outlet.top.h + outlet.face!.h };
  assert.ok(all.every(f => mouth.x + mouth.w <= f.x || f.x + f.w <= mouth.x || mouth.y + mouth.h <= f.y || f.y + f.h <= mouth.y), 'no raised floor covers the blueprint outlet');
  assert.ok(hall.rows.some((r) => r.label === 'p' && r.deck === 1), 'p still determines a known type one deck below');
});

test('Hall raises only the required upper input and routes its value on the Hall floor', () => {
  const shift = main.find(s => s.index.has('congruence'))!;
  const game = new Game([shift]);
  game.open(0, shift.index.get('congruence')!);
  const hall = () => game.scene.byId.get(rootOf(game.machine)!.id)!;
  const raised = () => hall().rows.filter(r => r.hallRaised);
  assert.deepEqual(raised().map(r => r.label), ['f']);
  assert.equal(raised()[0].deck, 1);
  assert.ok(raised()[0].nameBoard!.badge > 0);
  const [step] = hall().terraces;
  assert.equal(hall().terraces.length, 1);
  assert.ok(step.x < hall().x + G.PORT_GAP && step.w < hall().w / 2);
  assert.ok(hall().rows.filter(r => !r.hallRaised && r.deck > 0).every(r => r.outAt!.x > hall().x + hall().w));
  game.load(shift.machine(game.i, { solution: true }));
  const runs = game.scene.wires.filter(w => w.lift);
  assert.ok(runs.length > 0);
  assert.ok(runs.every(w => w.deck === 0 && w.lift === 1 && w.path.length >= 2 && !w.link && w.carries === 'data'));
  game.setDeckMode('terraces');
  assert.deepEqual(raised(), []);
});

test('raising a Hall input does not turn a type cable into a belt', () => {
  const game = new Game(main);
  for (const id of ['keep', 'congruence', 'specialize']) {
    const c = main.findIndex(s => s.index.has(id));
    const shift = main[c];
    game.open(c, shift.index.get(id)!, true);
    game.load(shift.machine(game.i, { solution: true }));
    const types = game.scene.wires.filter(w => /^(Prop|Type(?: \d+)?)$/.test(w.type ?? ''));
    assert.ok(types.length > 0);
    assert.ok(types.every(w => w.carries === 'type'), `${id}: sorts travel by cable`);
    if (id === 'keep') assert.ok(types.some(w => w.type === 'Prop' && w.lift));
    if (id === 'congruence') assert.ok(game.scene.wires.some(w => w.carries === 'data' && w.lift));
  }
});

test('a Hall type import enters a lambda below its header in fresh and reference layouts', () => {
  const shift = main.find(s => s.index.has('keep'))!;
  const game = new Game([shift]);
  game.open(0, shift.index.get('keep')!, true);
  for (const reference of [false, true]) {
    if (reference) game.load(shift.machine(game.i, { solution: true, locked: true }));
    const w = game.scene.wires.find(w => w.deck === 0 && w.wire.to.port.kind === 'type' &&
      game.scene.byId.get(w.wire.to.node)?.kind === 'lambda')!;
    assert.ok(w.path.length > 2 && !w.blocked);
    const room = game.scene.byId.get(w.wire.to.node)!;
    assert.ok(w.path.at(-2)!.y > room.interior!.y, 'final turn must clear the room header');
  }
});

const every = function* (variants = [true], mode: DeckMode = 'terraces') {
  for (const shift of campaigns) for (let i = 0; i < shift.length; i++) for (const solution of variants) {
    const m = shift.machine(i, { solution });
    yield { s: scene(shift, i, solution, mode), m, label: `${shift.chapter.id}/${shift.level(i).id} ${solution ? 'reference' : 'start'}` };
  }
};

test('every reference solution lays out inside its zones, without overlapping siblings on one deck', () => {
  for (const shift of campaigns) for (let i = 0; i < shift.length; i++) {
    const s = scene(shift, i);
    const label = `${shift.chapter.id}/${shift.level(i).id}`;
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

test('campaign ports stay clear and Hall fallbacks stay within budget', () => {
  const failures = new Map<string, string[]>();
  const missing: string[] = [];
  const hallFallbacks: { chapter: string; label: string; wire: string }[] = [];
  const checkPorts = (s: Scene, label: string) => {
    const ports = s.nodes.flatMap(v => physicalPorts(v).map(g => ({ v, g })));
    for (const v of s.nodes) {
      if (v.out?.exit === 'right' && !v.out.port) missing.push(`${label} ${v.id} outlet`);
      if (v.rows.some(r => r.enter === 'right' && !r.port)) missing.push(`${label} ${v.id} intake`);
    }
    for (const [i, { v, g }] of ports.entries()) for (const { v: other, g: p } of ports.slice(i + 1)) {
      const hits = (a: typeof g, b: typeof p) => a.top.x < b.plate.x + b.plate.w && b.plate.x < a.top.x + a.top.w &&
        a.top.y < b.plate.y + b.plate.h && b.plate.y < a.top.y + a.top.h + (a.face?.h ?? 0);
      if (!hits(g, p) && !hits(p, g)) continue;
      if (!failures.has(label)) failures.set(label, []);
      failures.get(label)!.push(`${v.kind}:${v.id} ${g.text} / ${other.kind}:${other.id} ${p.text}`);
    }
  };
  for (const { s, label } of every()) checkPorts(s, `terraces ${label}`);
  for (const shifts of [main, chapters('cub-fp-2026/')]) {
    const game = new Game(shifts);
    for (const [c, shift] of shifts.entries()) for (let i = 0; i < shift.length; i++) {
      game.open(c, i, true, false);
      for (const variant of ['fresh', 'reference']) {
        if (variant === 'reference') game.loadReference();
        const chapter = shift.chapter.id, label = `${chapter}/${shift.level(i).id} ${variant}`;
        if (variant === 'reference') checkPorts(game.scene, `Hall ${label}`);
        // Count a fallback wire once if either of its couplings draws in Hall.
        for (const w of game.scene.wires) if (w.blocked?.ends.some(end => end.deck === 0)) {
          hallFallbacks.push({ chapter, label, wire: w.wire.id });
        }
      }
    }
  }
  const priority = hallFallbacks.filter(f => ['Implication', 'Propositional', 'Predicate'].includes(f.chapter)).length;
  const starterFallbacks = hallFallbacks.filter(f => f.label.endsWith(' fresh'));
  // Staged starts have separate routing from their reference solutions.
  const staged = new Set(['Lists/append fresh', 'Lists/map_map fresh', 'Lists/reverse_append fresh',
    'Lists/reverse_append_singleton fresh', 'Inductive/mirror_mirror fresh', 'Inductive/even_cases fresh']);
  assert.equal(new Set(starterFallbacks.map(f => f.label)).size, starterFallbacks.length, 'at most one fallback per starter');
  assert.ok(starterFallbacks.every(f => staged.has(f.label)), `unexpected starter fallbacks: ${starterFallbacks.map(f => f.label).join(', ')}`);
  assert.ok(priority === 0 && hallFallbacks.length - starterFallbacks.length <= 10,
    `${priority} Hall fallback wires in logic chapters\n${hallFallbacks.map(f => `${f.label}: ${f.wire}`).join('\n')}`);
  assert.deepEqual([...failures], [], `${failures.size} levels have overlapping plates`);
  assert.deepEqual(missing, [], 'reference side ports must not be hidden just to avoid overlap');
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
        else assert.ok(near(r.at.y, v.y) && r.at.x > v.x && r.at.x < v.x + v.w && r.enter === 'down', `${at} ${r.key} on the top edge`);
      }
      if (v.kind === 'match') for (const r of v.rows) assert.ok(near(r.at.y, v.y), `${at} ${r.key} on the top edge`);
      if (v.out) {
        if (v.blueprint) assert.ok(near(v.out.at.x, v.x + v.w) && v.out.exit === 'right', `${at} blueprint outlet on the right`);
        else if (v.kind === 'match') assert.ok(near(v.out.at.y, v.y + v.h) && v.out.exit === 'down', `${at} outlet at the bottom`);
        else assert.ok(v.out.at.y > v.y + v.h && v.out.at.y <= v.y + v.h + 24 && v.out.exit === 'down', `${at} outlet past the south face`);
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
          if (type) assert.ok(type.at.y < r.outAt!.y && type.at.x < r.outAt!.x && type.enter === 'down', `${at} ${r.key} type socket at the left end of the plate, entered from above`);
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

test('decks stack: a higher-deck block stands over the block it feeds', () => {
  let seen = 0;
  for (const { s, label } of every()) for (const w of s.wires) {
    const a = s.byId.get(w.wire.from.node)!, b = s.byId.get(w.wire.to.node)!;
    if (a.isZone || b.isZone || w.wire.from.port.kind !== 'out' || parentOf(s, a) !== parentOf(s, b) || a.deck <= b.deck) continue;
    if (w.wire.to.port.kind === 'fn') continue;
    seen++;
    assert.ok(a.x < b.x + b.w && b.x < a.x + a.w, `${label} ${a.id} (deck ${a.deck}) over ${b.id} (deck ${b.deck})`);
  }
  assert.ok(seen > 0);
});

test('append routes the Hall import and the arm outlet together', () => {
  const shift = main.find(s => s.chapter.id === 'Lists')!;
  const game = new Game([shift]);
  game.open(0, shift.index.get('append')!, true);
  for (const reference of [false, true]) {
    if (reference) game.loadReference();
    const arm = game.scene.nodes.find(v => v.kind === 'arm' && v.title === 'cons')!;
    const targets = new Set(game.scene.nodes.filter(v => v.x >= arm.interior!.x && v.x + v.w <= arm.interior!.x + arm.interior!.w &&
      v.y >= arm.interior!.y && v.y + v.h <= arm.interior!.y + arm.interior!.h).map(v => v.id));
    const imported = game.scene.wires.find(w => w.wire.from.node === rootOf(game.machine)!.id && targets.has(w.wire.to.node) && w.deck === 0)!;
    assert.ok(imported.path.length > 2 && !imported.blocked);
    assert.ok(game.scene.wires.filter(w => w.deck === 0 && w.wire.from.node === arm.id).every(w => !w.blocked));
  }
});

test('a Hall import into a Match has one clear gutter past its dispatch wall', () => {
  const shift = main.find(s => s.chapter.id === 'Propositional')!;
  const i = shift.chapter.levels.findIndex(l => l.id === 'de_morgan');
  const s = scene(shift, i, true, 'side');
  const root = s.nodes[0], match = s.nodes.find(v => v.kind === 'match')!;
  const w = s.wires.find(w => w.wire.from.node === root.id && w.wire.to.port.kind === 'fn')!;
  assert.ok(w.path.slice(1).some((q, i) => {
    const p = w.path[i];
    return p.x === q.x && p.x >= root.interior!.x + 8 && p.x <= match.x - 26 &&
      p.y < match.y && q.y > match.interior!.y;
  }), JSON.stringify(w.path));
});

test('a terraced input nameboard leaves a clear launch for its type producer', () => {
  const shift = main.find(s => s.chapter.id === 'Implication')!;
  const i = shift.chapter.levels.findIndex(l => l.id === 'first_delivery');
  const s = scene(shift, i);
  const route = s.wires.find(w => w.wire.to.port.kind === 'type')!;
  assert.ok(route.path.length > 2 && !route.blocked);
  const socket = route.wire.to.port;
  assert.equal(socket.kind, 'type');
  const board = s.byId.get(route.wire.to.node)!.rows.find(r => r.outlet?.kind === 'port' && r.outlet.port === socket.port)!.nameBoard!;
  assert.ok(route.from.y + 17 <= board.y, 'the producer leaves enough room to turn before the nameboard');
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
      const above = v.terraces.find((t) => t.deck === r.deck + 1);
      if (above) { terraced++; assert.ok(near(above.y + above.h + PORT.REACH, r.outAt!.y) && r.outAt!.x <= above.x + above.w, `${label} ${v.id} ${r.key} on the edge of terrace ${r.deck + 1}`); }
      else assert.ok(near(r.outAt!.y, v.y + G.HH + PORT.REACH), `${label} ${v.id} ${r.key} at the top wall`);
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
      if (w.blocked) { assert.deepEqual(w.path, [], at); continue; }
      assert.deepEqual([w.path[0], w.path.at(-1)], [w.from, w.to], at);
      const blocks = obstacles(s, nodes, w);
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
test('starting and reference halls have no overlaps or wires crossing blocks', () => {
  for (const { s, label } of every([false, true])) {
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
