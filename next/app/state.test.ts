import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter as load } from '../../campaign/read.mjs';
import { addPort, addWire } from '../edit.ts';
import type { Wire } from '../graph.ts';
import { nextJobHint } from '../job-hint.ts';
import type { Rect } from './board.ts';
import { elaborateWorkspace } from '../workspace.ts';
import { selectionLean } from './lean-panel.ts';
import { Game, loadShifts } from './state.ts';

test('a starting bind zone takes the family the job works on', () => {
  const chapter = load('functors-monads.json');
  const i = chapter.levels.findIndex((l) => l.id === 'all_pairs');
  delete chapter.levels[i].start;
  chapter.levels[i].startingBlocks = [{ kind: 'bind', x: 230, y: 145 }];
  const game = new Game(loadShifts([chapter]), null, 'test', 0).resume();
  game.open(0, i, true);
  const zones = game.machine.nodes.filter((n) => n.kind === 'const' && !n.locked);
  assert.deepEqual(zones.map((n) => n.kind === 'const' && n.name), ['list_bind']);
});

test('the first blueprints start capped and retain their authored wiring on restart', () => {
  const game = new Game(loadShifts([load('implication.json')])).resume();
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

test('opening and restarting a job show the final routes even with no edit routing budget', () => {
  const shifts = loadShifts([load('implication.json')]);
  const paths = (game: Game) => (game.scene.full ?? game.scene).wires.map(w => w.path);
  const open = (id: string) => {
    const game = new Game(shifts, null, 'test', 0);
    game.open(0, game.outline[0].levels.findIndex(j => j.id === id));
    return game;
  };
  for (const id of ['modus_ponens', 'machine_socket']) {
    const game = open(id);
    const initial = paths(game);
    const { from, to, path } = game.scene.wires.find(w => w.wire.to.port.kind === 'result')!;
    assert.equal(from.x, to.x, id);
    assert.deepEqual(path, [from, to], id);
    assert.equal(game.routesPending, false);
    assert.deepEqual(paths(open(id)), initial);
    game.restart();
    assert.equal(game.routesPending, false);
    assert.deepEqual(paths(game), initial);
    assert.equal(game.refineRoutes(), false);
  }
});

test('an inlet aligns with its rail on a fresh board if the shift fits', () => {
  const game = new Game(loadShifts([load('naturals.json')])).resume();
  game.open(0, game.shift.index.get('mul')!);
  const root = game.machine.nodes.find(n => n.kind === 'machine')!;
  assert.equal(game.place({ kind: 'const', name: 'Nat.succ' }, root.id, { x: 300, y: 240 }), undefined);
  const id = game.machine.nodes.at(-1)!.id;
  const placed = { ...game.presentation.boxes[id] };
  assert.equal(game.wire({ node: root.id, port: { kind: 'port', port: root.ports[1].id } },
    { node: id, port: { kind: 'arg', index: 0 } }), undefined);
  const input = () => game.scene.wires.find(w => w.wire.to.node === id)!;
  assert.deepEqual(game.presentation.boxes[id], placed, 'wiring never snaps a player placement into line');
  assert.notEqual(input().from.x, input().to.x);

  const blocked = structuredClone(game.machine);
  game.load(blocked);
  const match = game.scene.nodes.find(n => n.kind === 'match')!;
  assert.ok(match.x + match.w < game.scene.byId.get(id)!.x, 'keep the row in order');
  assert.notEqual(input().from.x, input().to.x);

  game.load({ ...blocked, nodes: blocked.nodes.filter(n => n.id !== match.id) });
  const { from, to, path } = input();
  assert.equal(from.x, to.x);
  assert.deepEqual(path, [from, to]);
});

test('a λ binder is a source, never a value socket, even for an imported wire', () => {
  const game = new Game(loadShifts([load('implication.json')])).resume();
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

test('selected blocks show their Lean declarations or the function they apply', () => {
  const shifts = loadShifts([load('naturals.json'), load('predicate.json')]);
  const game = new Game(shifts, null, 'main', 0).resume();
  const succ = game.machine.nodes.find(n => n.kind === 'const' && n.name === 'Nat.succ')!;
  assert.match(selectionLean(game, succ.id)!, /^Nat\.succ \(n : Nat\) : Nat$/);

  game.open(0, game.shift.index.get('plusTwo_two')!, true);
  const earlier = game.machine.nodes.find(n => n.kind === 'const' && n.name.endsWith('plusTwo'))!;
  const definition = selectionLean(game, earlier.id)!;
  assert.match(definition, /^def plusTwo \(n : Nat\) : Nat :=/);
  assert.match(definition, /Nat\.succ \(Nat\.succ n\)/);

  game.open(1, shifts[1].index.get('forall_chain')!, true);
  game.load(game.shift.machine(game.i, { solution: true }));
  const signatures = game.machine.nodes.filter(n => n.kind === 'build').map(n => selectionLean(game, n.id));
  assert.ok(signatures.some(text => text && /^hpq : ∀ .*P x → Q x$/.test(text)));
  assert.ok(signatures.some(text => text && /^hqr : ∀ .*Q x → R x$/.test(text)));
});

test('Lean lists distinct faults once without printing gap diagnostics', () => {
  const game = new Game(loadShifts([load('implication.json')])).resume();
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
  const game = new Game(loadShifts([chapter]), null, 'test').resume();
  game.open(0, chapter.levels.findIndex((l) => l.id === 'assume'), true);
  const lam = game.machine.nodes.find((n) => n.kind === 'lambda')!;
  assert.equal(game.addPort(lam.id), undefined);
  assert.equal((game.machine.nodes.find((n) => n.id === lam.id) as { ports: unknown[] }).ports.length, 2);
  assert.equal(typeof addPort(structuredClone(game.machine), game.machine.nodes.find((n) => n.kind === 'machine')!.id), 'string');
});

function memory() {
  const data = new Map<string, string>();
  return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
}

test('a refused batch that would solve the job records neither a win nor a save', () => {
  const store = memory();
  const game = new Game(loadShifts([load('naturals.json')]), store).resume();
  const machine = game.shift.machine(game.i, { solution: true });
  const delivery = machine.wires.find(w => w.to.port.kind === 'result')!;
  machine.wires = machine.wires.filter(w => w !== delivery);
  game.load(machine);
  const zone = game.machine.nodes[0].id;
  game.place({ kind: 'const', name: 'Nat.zero' }, zone, undefined, { layer: 1 });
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
  })!, /outlet is on layer 1, but its socket is on layer 0/);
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
  const game = new Game(loadShifts([a, b]), store).resume();
  const board = game.shift.machine(0, { solution: true });
  game.load(board);
  game.save();
  game.open(0, 1);
  const root = game.machine.nodes[0];
  assert.equal(game.edit((_, p) => { p.boxes[root.id].w += 150; }), undefined);
  const width = game.presentation.boxes[root.id].w;

  const reordered = [b, { ...a, levels: [...a.levels].reverse() }];
  const resumed = new Game(loadShifts(reordered), store).resume();
  assert.deepEqual([resumed.c, resumed.i, resumed.job.id], [1, 0, 'deliver']);
  assert.equal(resumed.presentation.boxes[root.id].w, width);
  assert.equal(resumed.isSolved(1, 1), true);
  assert.equal(resumed.isSolved(0, 0), false);
  resumed.open(0, 0);
  assert.equal(resumed.solved, false, 'a topic cannot load the board of a same-ID job in another topic');
  resumed.open(1, 1);
  assert.equal(resumed.solved, true);
  resumed.restart();
  assert.equal(new Game(loadShifts([a, b]), store).resume().solved, false);
  assert.equal(resumed.isSolved(1, 1), true, 'restart resets the board, not the win');

  const other = new Game(loadShifts([a, b]), store, 'other').resume();
  assert.equal(other.isSolved(0, 0), false);
  assert.equal(other.solved, false);
});

test('an edit moves nothing already placed, and Arrange lays the board out afresh', () => {
  const shifts = loadShifts(firstJobs());
  const store = memory(), game = new Game(shifts, store).resume();
  const root = game.machine.nodes[0].id;
  game.resize(root, { w: game.scene.byId.get(root)!.w + 300, h: game.scene.byId.get(root)!.h + 300 });
  const before = structuredClone(game.presentation.boxes);
  game.place({ kind: 'const', name: 'Or.inl' }, root);
  const placed = game.machine.nodes.at(-1)!.id;
  for (const [id, box] of Object.entries(before)) assert.deepEqual(game.presentation.boxes[id], box, id);
  assert.ok(game.presentation.boxes[placed]);
  assert.deepEqual(new Game(shifts, store).resume().presentation, game.presentation);
  const graph = structuredClone(game.machine);
  game.arrange();
  assert.ok(game.presentation.boxes[root].w < before[root].w);
  assert.deepEqual(game.machine, graph);
  assert.ok(game.undo());
  assert.equal(game.presentation.boxes[root].w, before[root].w);
});

test('a terrace grip grows its zone without relocating either terrace block', () => {
  const shifts = loadShifts([load('naturals.json')]);
  const store = memory(), game = new Game(shifts, store).resume();
  const root = game.scene.nodes[0];
  const zero = { kind: 'const', name: 'Nat.zero' } as const;
  const place = (x: number, layer: number) => {
    assert.equal(game.place(zero, root.id, { x, y: 0 }, { layer }), undefined);
    return game.machine.nodes.at(-1)!.id;
  };
  const resized = place(80, 1), neighbor = place(300, 1), onFloor = place(200, 0);
  const { boxes, floors } = game.presentation;
  const before = boxes[resized];
  // Its new centre crosses the old floor edge, but the terrace grows around it.
  const h = before.h + 300;
  game.resize(resized, { w: before.w, h });
  const after = game.presentation;
  assert.deepEqual(after.boxes[resized], { ...before, h });
  assert.deepEqual(after.boxes[neighbor], boxes[neighbor]);
  const floorShift = after.floors[root.id].y - floors[root.id].y;
  assert.ok(floorShift > 0);
  assert.deepEqual(after.boxes[onFloor], { ...boxes[onFloor], y: boxes[onFloor].y + floorShift });
  assert.ok(game.undo());
  assert.deepEqual(game.presentation.boxes, boxes);
  assert.ok(game.redo());
  assert.deepEqual(game.presentation, after);
  assert.deepEqual(new Game(shifts, store).resume().presentation, after);
});

test('a Match divider changes only its two columns and keeps their contents in place locally', () => {
  const game = new Game(loadShifts([load('naturals.json')])).resume();
  game.open(0, game.shift.index.get('double')!);
  const match = game.scene.nodes.find(n => n.kind === 'match')!;
  game.resize(match.id, { w: match.w + 200, h: match.h });
  const [left, right] = game.scene.nodes.filter(n => n.holder === match.id);
  for (const zone of [left, right]) assert.equal(game.place({ kind: 'const', name: 'Nat.zero' }, zone.id), undefined);
  const before = game.presentation.boxes;
  game.resizeDivider(left.id, 12);
  assert.deepEqual(game.presentation.boxes, {
    ...before,
    [left.id]: { ...before[left.id], w: before[left.id].w + 12 },
    [right.id]: { ...before[right.id], x: before[right.id].x + 12, w: before[right.id].w - 12 },
  });
});

test('raising a block finds room beside the blocks already on that layer', () => {
  const game = new Game(loadShifts([load('naturals.json')])).resume();
  const root = game.scene.nodes[0];
  const zero = { kind: 'const', name: 'Nat.zero' } as const;
  assert.equal(game.place(zero, root.id, undefined, { layer: 1 }), undefined);
  const existing = game.machine.nodes.at(-1)!.id;
  const floor = root.floor!;
  assert.equal(game.place(zero, root.id, { x: floor.x + 180, y: floor.y + 25 }), undefined);
  const moving = game.machine.nodes.at(-1)!.id;
  assert.equal(game.shiftLayer(moving, 1), undefined);
  const a = game.presentation.boxes[existing], b = game.presentation.boxes[moving];
  assert.ok(a.x + a.w <= b.x, 'the raised block must clear its neighbor');
});

test('a returning player is known from saved progress alone, before the manifest loads', () => {
  const store = memory();
  const unloaded = { get outline(): never { throw new Error('manifest not loaded'); }, shift: () => undefined };
  assert.equal(new Game(unloaded, store).returning, false);
  new Game(loadShifts(firstJobs()), store).open(0, 1);
  assert.equal(new Game(unloaded, store).returning, true);
  assert.equal(new Game(unloaded, store, 'other').returning, false);
});

test('positional saves migrate by the frozen order, including boards not yet opened', () => {
  const [a, b] = firstJobs();
  const store = memory();
  const [shift] = loadShifts([a]);
  const board = shift.machine(1, { solution: true });
  const first = shift.machine(0, { solution: true });
  const old = 'proving-with-pipes-next:main:';
  const v2 = 'proving-with-pipes-next:v2:["main"]:';
  store.setItem(`${old}progress`, JSON.stringify({ current: [0, 1], solved: { '0:0': true, '0:2': true, '1:0': 'true', '99:0': true } }));
  store.setItem(`${old}m:0:1`, JSON.stringify(board));
  store.setItem(`${old}m:0:0`, JSON.stringify(first));

  const reordered = loadShifts([b, { ...a, levels: [...a.levels].reverse() }]);
  const resumed = new Game(reordered, store);
  assert.equal(store.getItem(`${v2}m:["Implication","first_delivery"]`), JSON.stringify(first), 'unopened boards move at startup');
  assert.deepEqual([...store.data.keys()].filter(k => k.startsWith(old)), [], 'the positional keys are gone');
  resumed.resume();
  assert.deepEqual([resumed.c, resumed.i, resumed.job.id, resumed.solved], [1, 0, 'deliver', true]);
  assert.equal(resumed.isSolved(1, 1), true);
  assert.equal(resumed.isSolved(0, 0), false);
  resumed.open(1, 1);
  assert.equal(resumed.solved, true);
  const migrated = new Game(reordered, store).resume();
  assert.deepEqual([migrated.job.id, migrated.solved, migrated.isSolved(1, 0)], ['first_delivery', true, true]);
  migrated.open(1, 0);
  assert.equal(migrated.solved, true);
});

function full() {
  const store = memory();
  let room = true;
  return Object.assign(store, {
    fill() { room = false; },
    setItem: (key: string, value: string) => {
      if (!room) throw new DOMException('quota', 'QuotaExceededError');
      store.data.set(key, value);
    },
  });
}

test('a failed save warns once and keeps the positional records it could not copy', () => {
  const [a] = firstJobs();
  const shifts = loadShifts([a]);
  const store = full();
  const old = 'proving-with-pipes-next:main:';
  const first = shifts[0].machine(0, { solution: true });
  store.data.set(`${old}progress`, JSON.stringify({ current: [0, 0], solved: { '0:0': true } }));
  store.data.set(`${old}m:0:0`, JSON.stringify(first));
  store.fill();
  let warned = 0;
  const game = new Game(shifts, store);
  game.onSaveFailed(() => warned++);
  assert.equal(warned, 1, 'a failure at startup still warns');
  assert.ok(store.data.has(`${old}progress`) && store.data.has(`${old}m:0:0`));
  game.resume();
  assert.deepEqual([game.job.id, game.solved], ['first_delivery', true], 'the old records still load');
  game.open(0, 1);
  assert.equal(warned, 1);

  const fresh = full();
  fresh.fill();
  let later = 0;
  const g = new Game(shifts, fresh);
  g.onSaveFailed(() => later++);
  assert.equal(later, 0);
  g.resume();
  g.open(0, 1);
  assert.equal(later, 1);
  assert.equal(new Game(shifts, null).resume().job.id, 'first_delivery', 'no storage is not a failure');
});

test('keys no version reads are deleted at startup; the old editor\'s stay', () => {
  const store = memory();
  const kept = ['proving-with-pipes-next:scheme', 'proving-with-pipes-next-privacy-notice-v3', 'proving-with-pipes-campaign', 'proving-with-pipes-workspace', 'proving-with-pipes-theme'];
  for (const k of [...kept, 'proving-with-pipes-next:deck-mode', 'proving-with-pipes-next-privacy-notice-v1', 'proving-with-pipes-next-privacy-notice-v2']) store.setItem(k, '"x"');
  store.setItem('proving-with-pipes-next:main:progress', '{}');
  store.setItem('proving-with-pipes-next:v2:["main"]:progress', '{"solved":[]}');
  new Game(loadShifts(firstJobs()), store);
  assert.deepEqual([...store.data.keys()].sort(), [...kept, 'proving-with-pipes-next:v2:["main"]:progress'].sort());
});

test('the old editor\'s solved jobs count as solved on first load, on fresh boards', () => {
  const shifts = loadShifts(firstJobs());
  const store = memory();
  store.setItem('proving-with-pipes-workspace', '{"floors":[]}');
  store.setItem('proving-with-pipes-campaign', JSON.stringify({ solved: { 'Implication/deliver': true, 'Implication/keep': 'yes', bad: true }, floors: {} }));
  const game = new Game(shifts, store).resume();
  const [c, i] = [0, shifts[0].index.get('deliver')!];
  assert.equal(game.isSolved(c, i), true);
  assert.equal(game.isSolved(0, shifts[0].index.get('keep') ?? 0), false);
  game.open(c, i);
  assert.equal(game.solved, false, 'the board starts fresh');
  // Once the new editor has saved progress, the old record no longer applies.
  store.setItem('proving-with-pipes-campaign', JSON.stringify({ solved: { 'Implication/first_delivery': true } }));
  const again = new Game(shifts, store).resume();
  assert.equal(again.isSolved(c, i), true);
  assert.equal(again.isSolved(0, 0), false);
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
  const game = new Game(shifts, store, 'cub-fp-2026').resume();
  assert.deepEqual([game.job.id, game.solved, game.isSolved(0, 1)], ['deliver', true, true]);

  store.setItem(`${v2}progress`, '{"current":');
  store.setItem(boardKey('build'), JSON.stringify(first));
  store.setItem(boardKey('chain'), JSON.stringify({ name: 'chain', nodes: [{ kind: 'machine', id: 'n1' }], wires: [] }));
  const reopened = new Game(shifts, store, 'cub-fp-2026').resume();
  assert.equal(reopened.solved, true, 'a migrated board survives truncated progress');
  reopened.open(0, 1);
  assert.deepEqual([reopened.machine.name, reopened.solved], ['build', false]);
  reopened.open(0, 2);
  assert.deepEqual([reopened.machine.name, reopened.solved], ['chain', false]);
  assert.equal(store.getItem(boardKey('build')), JSON.stringify(first), 'opening a fallback leaves the unreadable save untouched');
});

test('boards saved by the earlier board keep their machine and layers and are arranged afresh', () => {
  const shifts = loadShifts([load('naturals.json')]);
  const game = new Game(shifts).resume();
  const zone = game.machine.nodes[0].id;
  game.place({ kind: 'const', name: 'Nat.zero' }, zone);
  const source = game.machine.nodes.at(-1)!.id;
  game.place({ kind: 'const', name: 'Nat.succ' }, zone);
  const sink = game.machine.nodes.at(-1)!.id;
  assert.equal(game.wire({ node: source, port: { kind: 'out' } }, { node: sink, port: { kind: 'arg', index: 0 } }), undefined);
  const joint = game.machine.wires.at(-1)!;
  const flat = { ...game.machine, pins: { [source]: { x: 10, y: 20 } },
    wires: game.machine.wires.map(w => w === joint ? { ...w, docked: true } : w) };
  const v2 = 'proving-with-pipes-next:v2:["main"]:m:["Naturals","two"]';
  const anchored = { machine: game.machine, presentation: { anchors: {}, sizes: {}, pins: {}, docks: { [joint.id]: true }, decks: game.presentation.layers }, layoutVersion: 1 };
  for (const [key, saved] of [['proving-with-pipes-next:main:m:3:0', flat], [v2, flat], [v2, anchored]] as const) {
    const store = memory();
    store.setItem(key, JSON.stringify(saved));
    const resumed = new Game(shifts, store).resume();
    assert.deepEqual(resumed.machine, game.machine);
    assert.ok(resumed.presentation.boxes[source] && resumed.presentation.boxes[sink]);
    assert.deepEqual(Object.keys(resumed.presentation).sort(), ['boxes', 'floors', 'islands', 'layers', 'moved']);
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
    const game = new Game(shifts, store).resume();
    game.open(0, i);
    assert.deepEqual(game.machine, unwired, 'the board loads without a noInfer field');
    assert.equal(game.solved, false, 'the witness still needs a wire');
  }
  const game = new Game(shifts).resume();
  game.open(0, i);
  game.load(machine);
  assert.equal(game.solved, true);
});

test('statement blocks cannot be moved or resized', () => {
  const game = new Game(loadShifts([load('naturals.json')])).resume();
  game.open(0, game.shift.index.get('pred_succ')!, true);
  game.setRange({ lower: 0, upper: 3 });
  const root = game.machine.nodes[0].id;
  const fixed = game.scene.nodes.find(n => n.locked && n.holder === root && n.layer > 0);
  assert.ok(fixed, 'the job shows a statement block above the floor');
  assert.equal(game.canMove(fixed.id), false);
  assert.equal(game.canResize(fixed.id), false);
  assert.equal(game.canResize(root), true, 'the board itself still resizes');
  const before = structuredClone(game.presentation);
  const box = game.scene.byId.get(fixed.id)!;
  assert.equal(game.drop(fixed.id, root, { x: box.x + 40, y: box.y + 40 }, 0), 'The statement is fixed');
  game.resize(fixed.id, { w: box.w + 100, h: box.h + 100 });
  assert.deepEqual(game.presentation, before);

  game.place({ kind: 'const', name: 'Or.inl' }, root);
  const free = game.machine.nodes.at(-1)!.id;
  assert.equal(game.canMove(free), true);
  const at = game.scene.byId.get(free)!;
  assert.equal(game.drop(free, root, { x: at.x + 40, y: at.y }, 0), undefined);
});

test('a rewire is not judged against the expectations of the wire it replaces', () => {
  const game = new Game(loadShifts([load('propositional.json')])).resume();
  const i = game.shift.index.get('both')!;
  game.open(0, i, true);
  const solution = game.shift.machine(i, { solution: true });
  game.load(solution);
  const root = game.machine.nodes.find(n => n.kind === 'machine')!;
  const intro = game.machine.nodes.find(n => n.kind === 'const' && n.name === 'And.intro')!;
  const hq = { node: root.id, port: { kind: 'port', port: root.ports.find(p => p.name === 'hq')!.id } } as const;
  const left = { node: intro.id, port: { kind: 'arg', index: 2 } } as const;
  // The wired left socket expects p, partly through its own wire from hp.
  assert.ok(game.machine.wires.some(w => w.to.node === intro.id && w.to.port.kind === 'arg' && w.to.port.index === 2));
  assert.equal(game.wireFits(hq, left), true);
  assert.equal(game.wire(hq, left), undefined);
  // An open socket is still judged by its type: the statement asks for a proof of p.
  game.load({ ...solution, wires: solution.wires.filter(w => !(w.to.node === intro.id && w.to.port.kind === 'arg' && w.to.port.index === 2)) });
  assert.equal(game.wireFits(hq, left), false);
});

const rect = ({ x, y, w, h }: Rect): Rect => ({ x, y, w, h });
const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function treeMap() {
  const game = new Game(loadShifts([load('inductive.json')])).resume();
  game.open(0, game.shift.index.get('tree_map')!, true);
  return game;
}

test('placing and dropping on an occupied Match arm show the real landing without growing the Match', () => {
  const game = treeMap();
  const parts = () => game.scene.full!.byId;
  const self = game.scene.nodes.find(n => n.kind === 'self')!;
  const goal = () => game.scene.nodes[0].plugs.find(q => q.key === 'result')!.at;
  const before = structuredClone(game.presentation.boxes), goalBefore = { ...goal() };
  const at = { x: self.x + 10, y: self.y + 10 };
  const template = { kind: 'const', name: 'Tree.leaf' } as const;
  const options = { layer: self.layer, centred: true };
  const landing = game.landing(template, self.holder!, at, options)!;
  assert.notEqual(landing.w, 100);
  assert.equal(game.place(template, self.holder!, at, options), undefined);
  const id = game.machine.nodes.at(-1)!.id;
  const block = parts().get(id)!;
  assert.deepEqual(rect(block), landing);
  assert.ok(!overlaps(block, self));
  assert.ok(Math.hypot(block.x + block.w / 2 - at.x, block.y + block.h / 2 - at.y) < 130);

  const corner = { x: self.x + 90, y: self.y + 2 };
  const drop = game.dropSpot(id, self.holder!, corner, 0)!;
  assert.notDeepEqual(drop, landing);
  assert.equal(game.drop(id, self.holder!, corner, 0), undefined);
  assert.deepEqual(rect(parts().get(id)!), drop);
  for (const [other, box] of Object.entries(before)) {
    const after = game.presentation.boxes[other];
    for (const axis of ['x', 'y', 'w', 'h'] as const) {
      assert.ok(Math.abs(after[axis] - box[axis]) < 1e-9, `${other}.${axis}: ${box[axis]} → ${after[axis]}`);
    }
    if (parts().get(other)!.holder === self.holder) assert.ok(!overlaps(drop, parts().get(other)!));
  }
  assert.deepEqual(goal(), goalBefore);
});

test('a hinted producer goes above its consumer even when the row must widen', () => {
  const game = treeMap();
  const ref = game.shift.machine(game.i, { solution: true, locked: true });
  const step = nextJobHint(game.machine, ref, game.analysis, { starter: game.start(), zones: game.shift.zones[game.i] });
  assert.ok(step.kind === 'block' && step.feeds);
  const before = game.scene.full!.byId.get(step.feeds.node)!;
  const id = game.applyHint(step)!;
  const after = game.scene.full!.byId;
  assert.deepEqual(rect(after.get(before.id)!), rect(before));
  const producer = after.get(id)!;
  assert.ok(producer.y + producer.h < before.y);
});

test('applying a function previews the Build with the inferred inputs', () => {
  const game = new Game(loadShifts([load('implication.json')])).resume();
  game.open(0, game.shift.index.get('modus_ponens')!, true);
  const root = game.scene.nodes[0];
  const from = root.plugs.find(q => q.outlet && game.canApplyFunction({ node: root.id, port: q.outlet }))!;
  const outlet = { node: root.id, port: from.outlet! };
  const at = { x: root.floor!.x + root.floor!.w / 2, y: root.floor!.y + root.floor!.h / 2 };
  const ghost = game.landing({ kind: 'build-from', from: outlet }, root.id, at, { layer: 0 });
  const id = game.applyFunction(outlet, root.id, at, 0)!;
  const block = game.scene.full!.byId.get(id)!;
  assert.ok(block.plugs.some(q => q.socket?.kind === 'arg'));
  assert.deepEqual(rect(block), ghost);
});
