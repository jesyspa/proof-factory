import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter as load } from '../../campaign/read.mjs';
import { addBlock, addPort } from '../edit.ts';
import type { Wire } from '../graph.ts';
import { elaborateWorkspace } from '../workspace.ts';
import { GRID } from './board.ts';
import { G } from './layout.ts';
import { plateWidth } from './ports.ts';
import { renderScene } from './render/tiers.ts';
import { PALETTES } from './render/theme.ts';
import { Game, loadShifts } from './state.ts';

test('a starting bind zone takes the family the job works on', () => {
  const chapter = load('functors-monads.json');
  const i = chapter.levels.findIndex((l) => l.id === 'all_pairs');
  delete chapter.levels[i].start;
  chapter.levels[i].startingBlocks = [{ kind: 'bind', x: 230, y: 145 }];
  const game = new Game(loadShifts([chapter]), null, 'test');
  game.open(0, i, true);
  const zones = game.machine.nodes.filter((n) => n.kind === 'const' && !n.locked);
  assert.deepEqual(zones.map((n) => n.kind === 'const' && n.name), ['list_bind']);
});

test('the first blueprints start capped and retain their authored wiring on restart', () => {
  const game = new Game(loadShifts([load('implication.json')]));
  for (const id of ['identity', 'keep']) {
    game.open(0, game.shift.index.get(id)!);
    game.restart();
    const zone = game.machine.nodes.find(n => n.kind === 'lambda')!;
    assert.deepEqual(zone.blueprint?.abstract.map(a => a.socket), [{ kind: 'gap', port: zone.ports[0].id }]);
    const root = game.machine.nodes.find(n => n.kind === 'machine')!;
    const wire = game.machine.wires.find(w => !w.locked)!;
    assert.deepEqual([wire.from, wire.to], id === 'identity'
      ? [{ node: zone.id, port: { kind: 'out' } }, { node: root.id, port: { kind: 'result' } }]
      : [{ node: root.id, port: { kind: 'port', port: root.ports.find(p => p.name === 'q')!.id } },
        { node: zone.id, port: { kind: 'type', port: zone.ports[0].id } }]);
    assert.equal(game.solved, false);
  }
});

test('Lean lists distinct faults once without printing gap diagnostics', () => {
  const game = new Game(loadShifts([load('implication.json')]));
  game.open(0, game.shift.index.get('chain')!, true);
  const machine = game.shift.machine(game.i, { solution: true });
  const root = machine.nodes.find(n => n.kind === 'machine')!;
  const out = machine.wires.find(w => w.to.node === root.id && w.to.port.kind === 'result')!;
  const buildInput = machine.wires.find(w => w.to.port.kind === 'arg')!;
  machine.wires = machine.wires.filter(w => w !== buildInput);
  machine.wires.push({ ...out, id: 'duplicate1' }, { ...out, id: 'duplicate2' });
  game.load(machine);
  assert.equal(game.result.machines.at(-1)!.problems.filter(e => e.message === 'Socket already wired').length, 2);
  assert.deepEqual(game.lean(), { text: '-- This machine has errors:\n-- Socket already wired', ok: false });
  assert.equal(game.solved, false);
});

test('a stored one-character Build plate grows to show the partially applied function', () => {
  const game = new Game(loadShifts([load('implication.json')]));
  game.open(0, game.shift.index.get('two_sockets')!, true);
  const root = game.machine.nodes.find(n => n.kind === 'machine')!;
  game.resize(root.id, 1300, 1000);
  const hall = game.scene.byId.get(root.id)!;
  assert.equal(game.place({ kind: 'build' }, root.id, { x: hall.x + 820, y: hall.y + 560 }), undefined);
  const build = game.machine.nodes.findLast(n => n.kind === 'build')!;
  const from = (name: string) => ({ node: root.id, port: { kind: 'port' as const, port: root.ports.find(p => p.name === name)!.id } });
  const box = game.presentation.boxes[build.id];
  assert.equal(game.scene.byId.get(build.id)!.out!.port!.text, '?');
  box.plateChars = { ...box.plateChars, out: 1 };
  const before = [box.x, box.y, box.w, box.h];
  assert.equal(game.wire(from('h'), { node: build.id, port: { kind: 'fn' } }), undefined);
  assert.equal(game.wire(from('hp'), { node: build.id, port: { kind: 'arg', index: 0 } }), undefined);
  assert.equal(game.stepBuild(build.id, -1), undefined);
  const out = game.scene.byId.get(build.id)!.out!.port!;
  assert.equal(out.text, 'q → r');
  assert.equal(out.plate.w, plateWidth(out.text));
  const { x, y, w, h } = game.presentation.boxes[build.id];
  assert.deepEqual([x, y, w, h], before);
});

test('connecting a blueprint to the goal widens its result plate without moving its walls', () => {
  const game = new Game(loadShifts([load('implication.json')]));
  game.open(0, game.shift.index.get('assume')!, true);
  const root = game.machine.nodes.find(n => n.kind === 'machine')!;
  assert.equal(game.place({ kind: 'lambda' }, root.id), undefined);
  const zone = game.machine.nodes.findLast(n => n.kind === 'lambda')!;
  assert.equal(game.blueprint(zone.id), undefined);
  const box = { ...game.presentation.boxes[zone.id] };
  assert.equal(game.presentation.slots[zone.id].result!.chars, 1);
  assert.equal(game.wire({ node: zone.id, port: { kind: 'out' } }, { node: root.id, port: { kind: 'result' } }), undefined);
  const view = game.scene.byId.get(zone.id)!, result = view.right.find(r => r.key === 'result')!.port!;
  assert.equal(result.text, 'q → p');
  assert.equal(result.plate.w, plateWidth(result.text));
  assert.equal(view.out!.port!.text, 'p → q → p');
  assert.equal(view.out!.port!.plate.w, plateWidth(view.out!.port!.text));
  assert.deepEqual(game.presentation.boxes[zone.id], box);
});

test('a λ zone takes another input, and the statement does not', () => {
  const chapter = load('implication.json');
  const game = new Game(loadShifts([chapter]), null, 'test');
  game.open(0, chapter.levels.findIndex((l) => l.id === 'assume'), true);
  const lam = game.machine.nodes.find((n) => n.kind === 'lambda')!;
  assert.equal(game.addPort(lam.id), undefined);
  assert.equal((game.machine.nodes.find((n) => n.id === lam.id) as { ports: unknown[] }).ports.length, 2);
  assert.equal(typeof addPort(structuredClone(game.machine), game.machine.nodes.find((n) => n.kind === 'machine')!.id), 'string');
});

function memory() {
  const data = new Map<string, string>();
  return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
}

const firstJobs = () => ['implication.json', 'propositional.json'].map(f => {
  const chapter = load(f);
  return { ...chapter, levels: chapter.levels.slice(0, 2) };
});

test('resume, wins and boards follow authored IDs across reordered topics and jobs', () => {
  const [a, otherTopic] = firstJobs();
  const b = { ...otherTopic, levels: [a.levels[0]] }; // Level IDs are only unique within a topic.
  const store = memory();
  const game = new Game(loadShifts([a, b]), store);
  const board = game.shift.machine(0, { solution: true });
  game.load(board);
  game.save();
  game.open(0, 1);
  const root = game.machine.nodes[0];
  assert.equal(game.edit((_, p) => { p.pins[root.id] = { x: 150, y: 200 }; }), undefined);

  const reordered = [b, { ...a, levels: [...a.levels].reverse() }];
  const resumed = new Game(loadShifts(reordered), store);
  assert.deepEqual([resumed.c, resumed.i, resumed.job.id], [1, 0, 'deliver']);
  assert.deepEqual(resumed.presentation.pins, { [root.id]: { x: 150, y: 200 } });
  assert.equal(resumed.isSolved(1, 1), true);
  assert.equal(resumed.isSolved(0, 0), false);
  resumed.open(0, 0);
  assert.equal(resumed.solved, false, 'a topic cannot load the board of a same-ID job in another topic');
  resumed.open(1, 1);
  assert.equal(resumed.solved, true);
  resumed.restart();
  assert.equal(new Game(loadShifts([a, b]), store).solved, false);
  assert.equal(resumed.isSolved(1, 1), true, 'restart resets the board, not the win');

  const other = new Game(loadShifts([a, b]), store, 'other');
  assert.equal(other.isSolved(0, 0), false);
  assert.equal(other.solved, false);
});

test('positional saves migrate by the frozen order, including boards not yet opened', () => {
  const [a, b] = firstJobs();
  const store = memory();
  const [shift] = loadShifts([a]);
  const board = shift.machine(1, { solution: true });
  const first = shift.machine(0, { solution: true });
  const old = 'proof-factory-next:main:';
  store.setItem(`${old}progress`, JSON.stringify({ current: [0, 1], solved: { '0:0': true, '0:2': true, '1:0': 'true', '99:0': true } }));
  store.setItem(`${old}m:0:1`, JSON.stringify(board));
  store.setItem(`${old}m:0:0`, JSON.stringify(first));

  const reordered = loadShifts([b, { ...a, levels: [...a.levels].reverse() }]);
  const resumed = new Game(reordered, store);
  assert.deepEqual([resumed.c, resumed.i, resumed.job.id, resumed.solved], [1, 0, 'deliver', true]);
  assert.equal(resumed.isSolved(1, 1), true);
  assert.equal(resumed.isSolved(0, 0), false);
  resumed.open(1, 1);
  assert.equal(resumed.solved, true);
  assert.equal(store.getItem(`${old}m:0:0`), JSON.stringify(first));
  store.data.delete(`${old}progress`);
  store.data.delete(`${old}m:0:0`);
  store.data.delete(`${old}m:0:1`);
  const migrated = new Game(reordered, store);
  assert.deepEqual([migrated.job.id, migrated.solved, migrated.isSolved(1, 0)], ['first_delivery', true, true]);
  migrated.open(1, 0);
  assert.equal(migrated.solved, true);
});

test('broken progress and wrong or incomplete boards do not block opening jobs', () => {
  const wiring = load('cub-fp-2026/wiring.json');
  const shifts = loadShifts([wiring]);
  const store = memory();
  const old = 'proof-factory-next:cub-fp-2026:';
  const v2 = 'proof-factory-next:v2:["cub-fp-2026"]:';
  const boardKey = (level: string) => `${v2}m:["workshop_wiring","${level}"]`;
  const first = shifts[0].machine(0, { solution: true });
  store.setItem(`${old}progress`, JSON.stringify({ solved: { '0:1': true }, current: [0] }));
  store.setItem(`${old}m:0:0`, JSON.stringify(first));
  const game = new Game(shifts, store, 'cub-fp-2026');
  assert.deepEqual([game.job.id, game.solved, game.isSolved(0, 1)], ['deliver', true, true]);

  store.setItem(`${v2}progress`, '{"current":');
  store.setItem(boardKey('build'), JSON.stringify(first));
  store.setItem(boardKey('chain'), JSON.stringify({ name: 'chain', nodes: [{ kind: 'machine', id: 'n1' }], wires: [] }));
  const reopened = new Game(shifts, store, 'cub-fp-2026');
  assert.equal(reopened.solved, true, 'a migrated board survives truncated progress');
  reopened.open(0, 1);
  assert.deepEqual([reopened.machine.name, reopened.solved], ['build', false]);
  reopened.open(0, 2);
  assert.deepEqual([reopened.machine.name, reopened.solved], ['chain', false]);
  assert.equal(store.getItem(boardKey('build')), JSON.stringify(first), 'opening a fallback leaves the unreadable save untouched');
});

test('flat boards restore pins and seams without leaving either on the proof graph', () => {
  const shifts = loadShifts([load('naturals.json')]);
  const game = new Game(shifts);
  const zone = game.machine.nodes[0].id;
  game.resize(zone, 1000, 1000);
  assert.equal(game.place({ kind: 'const', name: 'Nat.zero' }, zone, { x: 620, y: 200 }), undefined);
  const source = game.machine.nodes.at(-1)!.id;
  assert.equal(game.place({ kind: 'const', name: 'Nat.succ' }, zone, { x: 620, y: 370 }), undefined);
  const sink = game.machine.nodes.at(-1)!.id;
  assert.equal(game.wire({ node: source, port: { kind: 'out' } }, { node: sink, port: { kind: 'arg', index: 0 } }), undefined);
  const joint = game.machine.wires.at(-1)!;
  const flat = { ...game.machine, pins: game.presentation.pins,
    wires: game.machine.wires.map(w => w === joint ? { ...w, docked: true } : w) };
  const v2 = 'proof-factory-next:v2:["main"]:m:["Naturals","two"]';

  for (const key of ['proof-factory-next:main:m:3:0', v2]) {
    const store = memory();
    store.setItem(key, JSON.stringify(flat));
    const resumed = new Game(shifts, store);
    assert.deepEqual(resumed.machine, game.machine);
    assert.deepEqual(resumed.presentation.pins, flat.pins);
    assert.ok(resumed.scene.wires.some(w => w.wire.id === joint.id && w.docked));
    if (key !== v2) store.data.delete(key);
    assert.equal(new Game(shifts, store).presentation.docks[joint.id], true);

    assert.equal(resumed.wire(joint.from, joint.to), undefined);
    assert.equal(resumed.machine.wires.at(-1)!.id, joint.id, 'the replacement reused the wire ID');
    assert.equal(resumed.presentation.docks[joint.id], undefined);
    assert.ok(resumed.undo());
    assert.equal(resumed.presentation.docks[joint.id], true);
  }
});

test("a saved board takes its job's noInfer from the job, not from the board", () => {
  const shifts = loadShifts([load('predicate.json')]);
  const shift = shifts[0];
  const i = shift.index.get('witness')!;
  const machine = shift.machine(i, { solution: true });
  const intro = machine.nodes.find(n => n.kind === 'const' && n.name === 'Exists.intro')!;
  const toWitness = (w: Wire) => w.to.node === intro.id && w.to.port.kind === 'arg' && w.to.port.index === 2;
  assert.ok(machine.wires.some(toWitness));
  const unwired = { ...machine, wires: machine.wires.filter(w => !toWitness(w)) };
  const loose = elaborateWorkspace({ ...shift.workspace(i, unwired), noInfer: {} }, { resultOnly: true });
  assert.equal(shift.solved(i, loose), true, 'without the rule the checker fills the input in');
  const key = 'proof-factory-next:v2:["main"]:m:["Predicate","witness"]';
  for (const stored of [unwired, { ...unwired, noInfer: [] }, { ...unwired, noInfer: 'stale' }]) {
    const store = memory();
    store.setItem(key, JSON.stringify(stored));
    const game = new Game(shifts, store);
    game.open(0, i);
    assert.deepEqual(game.machine, unwired, 'the board loads without a noInfer field');
    assert.equal(game.solved, false, 'the witness still needs a wire');
  }
  const store = memory();
  const game = new Game(shifts, store);
  game.open(0, i);
  game.load(unwired);
  game.setDeckMode('terraces');
  game.resize(intro.id, 500, 300);
  const terraces = structuredClone(game.presentation);
  game.setDeckMode('side');
  game.resize(intro.id, 600, 350);
  const hall = structuredClone(game.presentation);
  const split = JSON.parse(store.getItem(key)!);
  split.machine.noInfer = [];
  store.setItem(key, JSON.stringify(split));
  const restored = new Game(shifts, store);
  assert.deepEqual(restored.machine, unwired);
  assert.equal(restored.solved, false);
  assert.deepEqual(restored.presentation, hall);
  restored.setDeckMode('terraces');
  assert.deepEqual(restored.presentation, terraces);

  game.load(machine);
  assert.equal(game.solved, true);
});

const boxesOf = (game: Game) => structuredClone(game.presentation.boxes);

test('a board without geometry is laid out once and frozen, and edits move nothing', () => {
  const chapter = load('implication.json');
  const store = memory();
  const game = new Game(loadShifts([chapter]), store, 'rigid');
  game.open(0, chapter.levels.findIndex((l) => l.id === 'assume'), true);
  const ids = game.machine.nodes.map(n => n.id);
  assert.deepEqual(Object.keys(game.presentation.boxes).sort(), [...ids].sort());
  assert.ok(Object.values(game.presentation.boxes).every(b => b.w > 0 && b.h > 0));
  const before = boxesOf(game);
  const at = (id: string) => { const v = game.scene.byId.get(id)!; return [v.x, v.y, v.w, v.h]; };
  const zone = game.machine.nodes.find(n => n.kind === 'machine')!.id;
  const placed = ids.map(at);

  // A drop lands on the grid where it was dropped.
  const root = game.scene.byId.get(zone)!;
  assert.equal(game.place({ kind: 'const', name: 'Nat.zero' }, zone, { x: root.x + 203, y: root.y + root.h - 177 }), undefined);
  const dropped = game.machine.nodes.at(-1)!.id;
  assert.deepEqual([game.presentation.boxes[dropped].x, game.presentation.boxes[dropped].y], [208, Math.round((root.h - 177) / GRID) * GRID]);
  assert.ok(game.presentation.boxes[dropped].w > 0);
  assert.deepEqual(ids.map(at), placed, 'nothing else moved');
  for (const id of ids) assert.deepEqual(game.presentation.boxes[id], before[id]);

  // Wiring and a new input change elaboration, not geometry.
  const lam = game.machine.nodes.find(n => n.kind === 'lambda')!;
  {
    const slots = structuredClone(game.presentation.slots[lam.id]);
    assert.equal(game.addPort(lam.id), undefined);
    const now = game.presentation.slots[lam.id];
    for (const [id, s] of Object.entries(slots.ports)) assert.deepEqual(now.ports[id], s, 'an input keeps its place');
    const fresh = Object.keys(now.ports).filter(id => !slots.ports[id]);
    assert.equal(fresh.length, 1);
    const [a] = fresh.map(id => now.ports[id]);
    for (const s of Object.values(slots.ports)) assert.ok(a.y !== s.y || Math.abs(a.x - s.x) >= 36, 'the new input takes a free slot');
    // The zone widens only when the new input finds no free slot on its wall.
    assert.deepEqual(ids.map(at).map((r, i) => (ids[i] === lam.id ? r.slice(0, 2) : r)), placed.map((r, i) => (ids[i] === lam.id ? r.slice(0, 2) : r)));
  }

  // Size and undo.
  assert.equal(game.resize(dropped, 1000, 1000), undefined);
  assert.deepEqual([game.presentation.boxes[dropped].w, game.presentation.boxes[dropped].h], [1000, 1000]);
  assert.equal(game.resize(dropped, 1, 1), undefined);
  const view = game.scene.byId.get(dropped)!;
  assert.deepEqual([game.presentation.boxes[dropped].w, game.presentation.boxes[dropped].h], [view.min.w, view.min.h], 'not smaller than its sockets');
  assert.ok(game.undo());
  assert.equal(game.presentation.boxes[dropped].w, 1000);

  // Persistence.
  const resumed = new Game(loadShifts([chapter]), store, 'rigid');
  assert.equal(resumed.job.id, 'assume');
  assert.deepEqual(resumed.presentation.boxes, game.presentation.boxes);
  assert.deepEqual(resumed.presentation.slots, game.presentation.slots);
});

test('a new lambda has room for a Build hood and its approach before resizing', () => {
  const game = new Game(loadShifts([load('implication.json')]));
  game.open(0, game.shift.index.get('build_inside')!, true);
  const root = game.scene.nodes[0];
  game.place({ kind: 'lambda' }, root.id, { x: root.x + 410, y: root.y + 430 });
  const room = game.scene.byId.get(game.machine.nodes.at(-1)!.id)!;
  game.place({ kind: 'build' }, room.id, { x: room.x + 128, y: room.y + 130 });
  const build = game.scene.byId.get(game.machine.nodes.at(-1)!.id)!;
  assert.equal(game.wire({ node: root.id, port: root.rows.find(r => r.label === 'h')!.outlet! },
    { node: build.id, port: { kind: 'fn' } }), undefined);
  assert.deepEqual(game.scene.byId.get(room.id)!.interior, room.interior, 'no resize on placement or wiring');
  const fn = game.scene.byId.get(build.id)!.rows.find(r => r.key === 'fn')!;
  assert.ok(fn.port && fn.port.top.x >= room.interior!.x && fn.port.top.y - 28 >= room.interior!.y);
  const path = game.scene.wires.at(-1)!.path;
  assert.equal(path.at(-2)!.x, path.at(-1)!.x, 'the wire enters the hood from the north');
  assert.ok(path.at(-2)!.y < path.at(-1)!.y);
});

test('loading a tight room expands around saved side ports without moving its parts', () => {
  const shifts = loadShifts([load('implication.json')]);
  const store = memory();
  const game = new Game(shifts, store);
  game.open(0, game.shift.index.get('build_inside')!, true);
  const root = game.scene.nodes[0];
  game.place({ kind: 'lambda' }, root.id, { x: root.x + 410, y: root.y + 430 });
  const lambda = game.machine.nodes.at(-1)!.id;
  game.blueprint(lambda);
  const room = game.scene.byId.get(lambda)!;
  game.place({ kind: 'build' }, room.id, { x: room.x + 128, y: room.y + 130 });
  const build = game.machine.nodes.at(-1)!.id;
  const key = 'proof-factory-next:v2:["main"]:m:["Implication","build_inside"]';
  const saved = JSON.parse(store.getItem(key)!);
  const { boxes } = saved.side;
  Object.assign(boxes[lambda], { w: 260, h: 220 });
  Object.assign(boxes[build], { x: 48, y: 54 });
  boxes[root.id].w = boxes[lambda].x + boxes[lambda].w;
  store.setItem(key, JSON.stringify(saved));
  const restored = new Game(shifts, store);
  const part = restored.scene.byId.get(build)!;
  const expanded = restored.scene.byId.get(lambda)!;
  const hall = restored.scene.byId.get(root.id)!;
  assert.deepEqual([part.x, part.y], [room.x + 48, room.y + 54]);
  assert.ok(expanded.x < room.x && expanded.y < room.y, 'the room grew north and west');
  for (const [v, parent] of [[part, expanded], [expanded, hall]]) {
    const b = v.placement!, r = parent.interior!;
    assert.ok(b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h);
  }
  assert.ok(expanded.out?.port && part.rows.find(r => r.key === 'fn')?.port, 'both physical ports remain exposed');
  const restoredAgain = new Game(shifts, store);
  assert.deepEqual(restoredAgain.presentation.boxes, restored.presentation.boxes, 'growth is stable on the next load');
});

test('a saved obstruction keeps its placement and its Hall wire falls back to two couplings', () => {
  const shifts = loadShifts([load('naturals.json')]);
  const store = memory();
  const game = new Game(shifts, store);
  game.open(0, game.shift.index.get('two')!, true);
  const machine = game.shift.machine(game.i, { solution: true, locked: true });
  const root = game.scene.nodes[0].id;
  const [divider] = addBlock(machine, { kind: 'const', name: 'Nat.zero' }, root);
  game.load(machine);
  const result = game.scene.wires.find(w => w.wire.to.node === root && w.wire.to.port.kind === 'result')!;
  assert.ok(result.path.length > 1);
  const boxes = game.presentation.boxes, source = boxes[result.wire.from.node], hall = boxes[root];
  const y = source.y + source.h + 55;
  hall.h = Math.max(hall.h, y + 200);
  Object.assign(boxes[divider], { x: G.SW, y, w: hall.w - 2 * G.SW, h: 60 });
  const before = structuredClone(boxes);
  game.save();

  const restored = new Game(shifts, store);
  const blocked = restored.scene.wires.find(w => w.wire.id === result.wire.id)!;
  assert.ok(restored.solved, 'routing never changes the proof');
  assert.deepEqual(restored.presentation.boxes, before);
  assert.deepEqual(blocked.path, []);
  const svg = renderScene(restored.scene, { x: 0, y: 0, scale: 1 }, { P: PALETTES.light, focus: 0, selected: null, wiring: null });
  for (const end of ['outlet', 'socket']) assert.ok(svg.includes(`data-wire-coupling="${end}" data-wire="${blocked.wire.id}"`));
  assert.doesNotMatch(svg, new RegExp(`<path[^>]+data-wire="${blocked.wire.id}"`));
});

test('a drag cannot put a sibling in the side port footprint', () => {
  const game = new Game(loadShifts([load('implication.json')]));
  game.open(0, game.shift.index.get('build_inside')!, true);
  const root = game.scene.nodes[0];
  game.resize(root.id, 1200, 1100);
  assert.equal(game.place({ kind: 'build' }, root.id, { x: root.x + 780, y: root.y + 590 }), undefined);
  const build = game.scene.byId.get(game.machine.nodes.at(-1)!.id)!;
  assert.equal(game.place({ kind: 'const', name: 'Nat.zero' }, root.id,
    { x: root.x + 780, y: root.y + 590 }), undefined);
  const other = game.scene.byId.get(game.machine.nodes.at(-1)!.id)!;
  const hood = build.rows.find(r => r.key === 'fn')!.port!;
  const target = { x: hood.top.x - other.w + 8, y: hood.top.y - other.h - 1 };
  const delta = { x: target.x - other.x, y: target.y - other.y };
  assert.ok(game.drop(other.id, root.id, delta), 'refuse a drop on the clear approach, even above the plate');
  assert.deepEqual(game.presentation.boxes[other.id].x, other.x - root.x, 'the block stays put');
  assert.equal(game.drop(other.id, root.id, { x: root.x + 520 - other.x, y: root.y + 840 - other.y }), undefined, 'clear of the footprint');
});

test('a saved board without geometry gets it from the automatic layout once', () => {
  const shifts = loadShifts([load('naturals.json')]);
  const game = new Game(shifts, null, 'plain');
  const zone = game.machine.nodes[0].id;
  game.place({ kind: 'const', name: 'Nat.zero' }, zone, { x: 180, y: 200 });
  const store = memory();
  const old = { ...game.machine, pins: { [game.machine.nodes.at(-1)!.id]: { x: 100, y: 300 } } };
  store.setItem('proof-factory-next:v2:["main"]:m:["Naturals","two"]', JSON.stringify(old));
  const resumed = new Game(shifts, store);
  const pinned = resumed.presentation.boxes[game.machine.nodes.at(-1)!.id];
  assert.deepEqual([pinned.x, pinned.y], [100, 300]);
  assert.ok(pinned.w > 0 && Object.keys(resumed.presentation.boxes).length === game.machine.nodes.length);
  assert.deepEqual(resumed.presentation.pins, {});
});
