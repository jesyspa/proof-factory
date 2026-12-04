import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter as load } from '../../campaign/read.mjs';
import { addPort, addWire } from '../edit.ts';
import type { Wire } from '../graph.ts';
import { elaborateWorkspace } from '../workspace.ts';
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

test('a λ binder is a source, never a value socket, even for an imported wire', () => {
  const game = new Game(loadShifts([load('implication.json')]));
  game.open(0, game.shift.index.get('identity')!);
  const zone = game.machine.nodes.find(n => n.kind === 'lambda')!;
  const port = zone.ports[0].id;
  const from = { node: zone.id, port: { kind: 'port', port } } as const;
  const to = { node: zone.id, port: { kind: 'gap', port } } as const;
  const wire: Wire = { id: 'stale', from, to };
  assert.match(game.wire(from, to) ?? '', /blueprint caps/);
  assert.match(game.edit(m => { m.wires.push(wire); }) ?? '', /blueprint caps/);
  assert.equal(game.history.canUndo, false);
  const malformed = structuredClone(game.machine);
  malformed.wires.push(wire);
  game.load(malformed);
  assert.ok(game.problems.some(e => e.at.kind === 'wire' && e.at.wire === wire.id && /blueprint caps/.test(e.message)));
  assert.equal(game.scene.wires.some(w => w.wire.id === wire.id), false);
  game.restart();
  assert.equal(game.wire(from, { node: zone.id, port: { kind: 'result' } }), undefined);
  assert.equal(game.solved, true);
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

test('a refused batch that would solve the job records neither a win nor a save', () => {
  const store = memory();
  const game = new Game(loadShifts([load('naturals.json')]), store);
  const machine = game.shift.machine(game.i, { solution: true });
  const delivery = machine.wires.find(w => w.to.port.kind === 'result')!;
  machine.wires = machine.wires.filter(w => w !== delivery);
  game.load(machine);
  const zone = game.machine.nodes[0].id;
  game.place({ kind: 'const', name: 'Nat.zero' }, zone, undefined, { deck: 1 });
  const zero = game.machine.nodes.at(-1)!.id;
  game.place({ kind: 'const', name: 'Nat.succ' }, zone);
  const succ = game.machine.nodes.at(-1)!.id;
  const saved = new Map(store.data);
  const board = game.machine;
  const scene = game.scene;
  assert.equal(game.solved, false);
  assert.match(game.edit(m => {
    assert.equal(typeof addWire(m, delivery.from, delivery.to), 'object');
    assert.equal(typeof addWire(m, { node: zero, port: { kind: 'out' } }, { node: succ, port: { kind: 'arg', index: 0 } }), 'object');
  })!, /outlet is on deck 1, but its socket is on deck 0/);
  assert.equal(game.machine, board);
  assert.equal(game.scene, scene);
  assert.equal(game.solved, false);
  assert.equal(game.isSolved(0, game.i), false);
  assert.deepEqual(store.data, saved);
});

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

test('reflow updates old automatic placement but preserves a hand-arranged room until requested', () => {
  const shifts = loadShifts(firstJobs());
  const store = memory(), game = new Game(shifts, store);
  game.save();
  const key = 'proving-with-pipes-next:v2:["main"]:m:["Implication","first_delivery"]';
  const old = JSON.parse(store.getItem(key)!);
  delete old.layoutVersion;
  const root = game.scene.nodes[0];
  old.presentation.anchors[root.id].minW = root.w + 400;
  store.setItem(key, JSON.stringify(old));
  assert.equal(new Game(shifts, store).scene.nodes[0].w, root.w);

  old.presentation.sizes[root.id] = { w: root.w + 50, h: root.h };
  store.setItem(key, JSON.stringify(old));
  const manual = new Game(shifts, store);
  assert.equal(manual.scene.nodes[0].w, root.w + 400);
  const graph = structuredClone(manual.machine);
  manual.arrange();
  assert.equal(manual.scene.nodes[0].w, root.w + 50);
  assert.deepEqual(manual.machine, graph);
  assert.ok(manual.undo());
  assert.equal(manual.scene.nodes[0].w, root.w + 400);
  assert.deepEqual(new Game(shifts, store).presentation, manual.presentation);
});

test('positional saves migrate by the frozen order, including boards not yet opened', () => {
  const [a, b] = firstJobs();
  const store = memory();
  const [shift] = loadShifts([a]);
  const board = shift.machine(1, { solution: true });
  const first = shift.machine(0, { solution: true });
  const old = 'proving-with-pipes-next:main:';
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
  const old = 'proving-with-pipes-next:cub-fp-2026:';
  const v2 = 'proving-with-pipes-next:v2:["cub-fp-2026"]:';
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
  game.place({ kind: 'const', name: 'Nat.zero' }, zone, { x: 180, y: 200 });
  const source = game.machine.nodes.at(-1)!.id;
  game.place({ kind: 'const', name: 'Nat.succ' }, zone, { x: 180, y: 370 });
  const sink = game.machine.nodes.at(-1)!.id;
  assert.equal(game.wire({ node: source, port: { kind: 'out' } }, { node: sink, port: { kind: 'arg', index: 0 } }), undefined);
  const joint = game.machine.wires.at(-1)!;
  const flat = { ...game.machine, pins: game.presentation.pins,
    wires: game.machine.wires.map(w => w === joint ? { ...w, docked: true } : w) };
  const v2 = 'proving-with-pipes-next:v2:["main"]:m:["Naturals","two"]';

  for (const key of ['proving-with-pipes-next:main:m:3:0', v2]) {
    const store = memory();
    store.setItem(key, JSON.stringify(flat));
    const resumed = new Game(shifts, store);
    assert.deepEqual(resumed.machine, game.machine);
    assert.deepEqual(resumed.presentation.pins, flat.pins);
    assert.ok(resumed.scene.wires.some(w => w.wire.id === joint.id && w.docked));
    if (key !== v2) store.data.delete(key);
    const reopened = new Game(shifts, store);
    assert.equal(reopened.presentation.docks[joint.id], true);
    assert.deepEqual(reopened.presentation.anchors, resumed.presentation.anchors);
    assert.deepEqual(reopened.scene, resumed.scene);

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
  const key = 'proving-with-pipes-next:v2:["main"]:m:["Predicate","witness"]';
  for (const stored of [unwired, { ...unwired, noInfer: [] }, { ...unwired, noInfer: 'stale' }]) {
    const store = memory();
    store.setItem(key, JSON.stringify(stored));
    const game = new Game(shifts, store);
    game.open(0, i);
    assert.deepEqual(game.machine, unwired, 'the board loads without a noInfer field');
    assert.equal(game.solved, false, 'the witness still needs a wire');
  }
  const game = new Game(shifts);
  game.open(0, i);
  game.load(machine);
  assert.equal(game.solved, true);
});
