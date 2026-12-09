import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter as load } from '../../campaign/read.mjs';
import { addPort, addWire } from '../edit.ts';
import type { Wire } from '../graph.ts';
import { deferredGame, layered, shiftFixtures } from './game-fixture.ts';
import { leanNoteHTML, selectionLean } from './lean-panel.ts';
import { gameProblems } from './problem-list.ts';
import { Game, loadShifts } from './state.ts';

const implication = shiftFixtures('implication.json');
const naturals = shiftFixtures('naturals.json', 'predicate.json');
const plain = deferredGame([...implication, ...naturals]);

test('a starting bind zone takes the family the job works on', () => {
  const chapter = load('functors-monads.json');
  const i = chapter.levels.findIndex((l) => l.id === 'all_pairs');
  delete chapter.levels[i].start;
  chapter.levels[i].startingBlocks = [{ kind: 'bind', x: 230, y: 145 }];
  const game = deferredGame(loadShifts([chapter]));
  game.open(0, i, true);
  const zones = game.machine.nodes.filter((n) => n.kind === 'const' && !n.locked);
  assert.deepEqual(zones.map((n) => n.kind === 'const' && n.name), ['list_bind']);
});

test('the first blueprints start capped and retain their authored wiring on restart', () => {
  const game = plain;
  for (const id of ['identity', 'keep']) {
    game.open(0, implication[0].index.get(id)!, true);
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

test('an opening routes in slices to the final paths, which a restart shows at once', () => {
  const shifts = implication;
  const paths = (game: Game) => (game.scene.full ?? game.scene).wires.map(w => w.path);
  const open = (id: string) => {
    const game = new Game(shifts, null, 'test', 0);
    game.open(0, game.outline[0].levels.findIndex(j => j.id === id));
    return game;
  };
  for (const id of ['modus_ponens', 'machine_socket']) {
    const game = open(id);
    assert.equal(game.routesPending, true);
    assert.deepEqual(paths(game), []);
    game.refineRoutes();
    const initial = paths(game);
    const { from, to, path } = game.scene.wires.find(w => w.wire.to.port.kind === 'result')!;
    const fn = game.scene.wires.find(w => w.wire.to.port.kind === 'fn')!;
    const root = game.scene.nodes[0];
    const argument = root.plugs.find(q => q.layer === 0 && q.outlet && q.at.x !== fn.from.x)!;
    assert.ok(fn.from.x < argument.at.x, 'function input stands left of the argument');
    assert.ok(fn.from.x < fn.to.x, 'the function wire approaches from the left');
    assert.deepEqual(fn.path, [fn.from, { x: fn.from.x, y: fn.to.y }, fn.to], 'the function wire turns once');
    assert.ok(Math.abs(from.y - root.floor!.y - root.floor!.h / 2) < 70, 'Build stands between the rails');
    assert.equal(from.x, to.x, id);
    assert.deepEqual(path, [from, to], id);
    assert.equal(game.routesPending, false);
    const again = open(id);
    again.refineRoutes();
    assert.deepEqual(paths(again), initial);
    game.restart();
    assert.equal(game.routesPending, false);
    assert.deepEqual(paths(game), initial);
    assert.equal(game.refineRoutes(), false);
  }
});

test('an inlet aligns with its rail on a fresh board if the shift fits', () => {
  const game = new Game(naturals);
  game.open(0, naturals[0].index.get('mul')!);
  const root = game.machine.nodes.find(n => n.kind === 'machine')!;
  assert.equal(game.place({ kind: 'const', name: 'Nat.succ' }, root.id, { x: 300, y: 240 }), undefined);
  const id = game.machine.nodes.at(-1)!.id;
  const placed = { ...game.presentation.boxes[id] };
  assert.equal(game.wire({ node: root.id, port: { kind: 'port', port: root.ports[0].id } },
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
  const game = new Game(implication);
  game.open(0, implication[0].index.get('identity')!);
  const zone = game.machine.nodes.find(n => n.kind === 'lambda')!;
  const port = zone.ports[0].id;
  const from = { node: zone.id, port: { kind: 'port', port } } as const;
  const to = { node: zone.id, port: { kind: 'gap', port } } as const;
  const wire: Wire = { id: 'stale', from, to };
  assert.match(game.wire(from, to) ?? '', /belongs to the function/);
  assert.match(game.edit(m => { m.wires.push(wire); }) ?? '', /belongs to the function/);
  assert.equal(game.history.canUndo, false);
  const malformed = structuredClone(game.machine);
  malformed.wires.push(wire);
  game.load(malformed);
  assert.ok(game.problems.some(e => e.at.kind === 'wire' && e.at.wire === wire.id && /belongs to the function/.test(e.message)));
  assert.equal(game.scene.wires.some(w => w.wire.id === wire.id), false);
  game.restart();
  assert.equal(game.wire(from, { node: zone.id, port: { kind: 'result' } }), undefined);
  assert.equal(game.solved, true);
});

test('an unwired blueprint with inputs on two layers has two distinct rails', () => {
  const game = deferredGame(layered(implication));
  game.open(0, implication[0].index.get('assume')!);
  assert.equal(game.place({ kind: 'lambda', blueprint: true }, game.scene.nodes[0].id), undefined);
  const zone = game.machine.nodes.find(n => n.kind === 'lambda')!;
  assert.equal(game.addPort(zone.id), undefined);
  assert.equal(game.place({ kind: 'arrow' }, zone.id, undefined, { layer: 1 }), undefined);
  const arrow = game.machine.nodes.at(-1)!.id;
  const first = game.machine.nodes.find(n => n.id === zone.id) as Extract<typeof zone, { kind: 'lambda' }>;
  assert.equal(game.wire({ node: zone.id, port: { kind: 'port', port: first.ports[0].id } }, { node: arrow, port: { kind: 'domain' } }), undefined);
  const part = game.scene.full!.byId.get(zone.id)!;
  const inputs = part.plugs.filter(q => q.outlet?.kind === 'port').sort((a, b) => a.layer - b.layer);
  assert.equal(inputs.length, 2);
  assert.ok(inputs[0].layer < inputs[1].layer);
  assert.equal(inputs[0].pill!.y, part.floor!.y);
  assert.ok(inputs[1].at.y < inputs[0].pill!.y);
});

test('the Lean panel renders the note of the open job', () => {
  const game = deferredGame(implication);
  game.open(0, implication[0].index.get('modus_ponens')!, true);
  assert.match(leanNoteHTML(game), /^<p>Logic books call this step modus ponens.*<code/);
  game.open(0, 0, true);
  assert.equal(leanNoteHTML(game), '');
});

test('selected blocks show their Lean declarations or the function they apply', () => {
  const shifts = naturals;
  const game = deferredGame(shifts).resume();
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
  const game = plain;
  game.open(0, implication[0].index.get('chain')!, true);
  const machine = game.shift.machine(game.i, { solution: true });
  const root = machine.nodes.find(n => n.kind === 'machine')!;
  const out = machine.wires.find(w => w.to.node === root.id && w.to.port.kind === 'result')!;
  const buildInput = machine.wires.find(w => w.to.port.kind === 'arg')!;
  machine.wires = machine.wires.filter(w => w !== buildInput);
  machine.wires.push({ ...out, id: 'duplicate1' }, { ...out, id: 'duplicate2' });
  game.load(machine);
  assert.equal(game.result.machines.at(-1)!.problems.filter(e => e.message === 'Input already wired').length, 2);
  assert.deepEqual(game.lean(), { text: '-- This machine has errors:\n-- Input already wired', ok: false });
  assert.equal(game.solved, false);
});

test('a λ zone takes another input, and the statement does not', () => {
  const game = plain;
  game.open(0, implication[0].index.get('assume')!, true);
  const lam = game.machine.nodes.find((n) => n.kind === 'lambda')!;
  assert.equal(game.addPort(lam.id), undefined);
  assert.equal((game.machine.nodes.find((n) => n.id === lam.id) as { ports: unknown[] }).ports.length, 2);
  assert.equal(typeof addPort(structuredClone(game.machine), game.machine.nodes.find((n) => n.kind === 'machine')!.id), 'string');
});

test('a blueprinted λ zone with a fixed type refuses an input that would break it', () => {
  const game = plain;
  game.open(0, implication[0].index.get('assume')!, true);
  const lam = game.machine.nodes.find((n) => n.kind === 'lambda')!;
  const root = game.machine.nodes.find((n) => n.kind === 'machine')!;
  assert.equal(game.wire({ node: lam.id, port: { kind: 'out' } }, { node: root.id, port: { kind: 'result' } }), undefined);
  // p → q → p has room for a second input, but not a third.
  assert.equal(game.addPort(lam.id), undefined);
  const refused = game.addPortRefusal(lam.id);
  assert.equal(refused, 'This zone’s type is fixed as p → q → p: another input would not fit');
  assert.equal(game.addPort(lam.id), refused);
});

function memory() {
  const data = new Map<string, string>();
  return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
}

test('a refused batch that would solve the job records neither a win nor a save', () => {
  const store = memory();
  const game = deferredGame(naturals, store).resume();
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
  })!, /needs Nat on layer 0\. 0 is on layer 1; lower it first/);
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
  const game = deferredGame(loadShifts([a, b]), store).resume();
  const board = game.shift.machine(0, { solution: true });
  game.load(board);
  game.save();
  game.open(0, 1);
  const root = game.machine.nodes[0];
  assert.equal(game.edit((_, p) => { p.boxes[root.id].w += 150; }), undefined);
  const width = game.presentation.boxes[root.id].w;

  const reordered = [b, { ...a, levels: [...a.levels].reverse() }];
  const resumed = deferredGame(loadShifts(reordered), store).resume();
  assert.deepEqual([resumed.c, resumed.i, resumed.job.id], [1, 0, 'deliver']);
  assert.equal(resumed.presentation.boxes[root.id].w, width);
  assert.equal(resumed.isSolved(1, 1), true);
  assert.equal(resumed.isSolved(0, 0), false);
  resumed.open(0, 0);
  assert.equal(resumed.solved, false, 'a topic cannot load the board of a same-ID job in another topic');
  resumed.open(1, 1);
  assert.equal(resumed.solved, true);
  resumed.restart();
  assert.equal(deferredGame(loadShifts([a, b]), store).resume().solved, false);
  assert.equal(resumed.isSolved(1, 1), true, 'restart resets the board, not the win');

  const other = deferredGame(loadShifts([a, b]), store, 'other').resume();
  assert.equal(other.isSolved(0, 0), false);
  assert.equal(other.solved, false);
});

test('an edit moves nothing already placed, and Arrange lays the board out afresh', () => {
  const shifts = loadShifts(firstJobs());
  const store = memory(), game = deferredGame(shifts, store).resume();
  const root = game.machine.nodes[0].id;
  game.resize(root, { w: game.scene.byId.get(root)!.w + 300, h: game.scene.byId.get(root)!.h + 300 });
  const before = structuredClone(game.presentation.boxes);
  game.place({ kind: 'const', name: 'Or.inl' }, root);
  const placed = game.machine.nodes.at(-1)!.id;
  for (const [id, box] of Object.entries(before)) assert.deepEqual(game.presentation.boxes[id], box, id);
  assert.ok(game.presentation.boxes[placed]);
  assert.deepEqual(deferredGame(shifts, store).resume().presentation, game.presentation);
  const graph = structuredClone(game.machine);
  game.arrange();
  assert.ok(game.presentation.boxes[root].w < before[root].w);
  assert.deepEqual(game.machine, graph);
  assert.ok(game.undo());
  assert.equal(game.presentation.boxes[root].w, before[root].w);
});

test('a terrace grip grows its zone without relocating either terrace block', () => {
  const shifts = naturals;
  const store = memory(), game = deferredGame(shifts, store).resume();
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
  assert.deepEqual(deferredGame(shifts, store).resume().presentation, after);
});

test('resizing from the left and top keeps the far corner and the contents where they stand', () => {
  const game = plain;
  game.open(1, naturals[0].index.get('double')!, true);
  const root = game.scene.nodes[0].id;
  const match = game.scene.nodes.find(n => n.kind === 'match')!.id;
  const arm = game.scene.nodes.find(n => n.holder === match)!.id;
  assert.equal(game.place({ kind: 'const', name: 'Nat.zero' }, arm), undefined);
  const block = game.machine.nodes.at(-1)!.id;
  const at = (id: string) => { const v = game.scene.byId.get(id)!; return { x: v.x, y: v.y, r: v.x + v.w, b: v.y + v.h }; };
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);
  const sides = { left: true, top: true };
  // Spare room added on these walls can be taken back, and no more than there is.
  const size = () => { const v = game.scene.byId.get(root)!; return { w: v.w, h: v.h }; };
  const start = size(), corner = at(block);
  game.resize(root, { w: start.w + 90, h: start.h + 90 }, sides);
  game.resize(root, { w: 1, h: 1 }, sides);
  near(at(block).x, corner.x); near(at(block).y, corner.y);
  assert.ok(size().w <= start.w && size().h <= start.h && size().w > 1);
  for (const [id, by] of [[root, 90], [match, 60], [block, 400], [match, -30], [root, -20]] as const) {
    const before = at(id), held = at(block), v = game.scene.byId.get(id)!;
    game.resize(id, { w: v.w + by, h: v.h + by }, sides);
    near(at(id).r, before.r); near(at(id).b, before.b);
    if (id === root) { near(at(block).x, held.x); near(at(block).y, held.y); }
    for (const part of [block, match]) {
      const inner = at(part), outer = at(game.scene.byId.get(part)!.holder!);
      assert.ok(inner.x >= outer.x - 1e-6 && inner.y >= outer.y - 1e-6, 'the holder grows with it');
    }
  }
});

test('a Match grows about its top middle for new arms, or waits small while a neighbour is in the way', () => {
  const game = plain;
  game.open(1, naturals[0].index.get('double')!, true);
  const root = game.scene.nodes[0].id;
  const source = game.machine.wires.find(w => w.to.port.kind === 'scrutinee')!;
  const matched = () => game.scene.byId.get(source.to.node)!;
  const arms = () => game.scene.nodes.filter(v => v.holder === source.to.node);
  assert.equal(game.remove({ kind: 'node', id: source.to.node }), undefined);
  const floor = game.scene.byId.get(root)!.floor!;
  const add = (t: Parameters<Game['place']>[0], x: number) => {
    assert.equal(game.place(t, root, { x: floor.x + x, y: floor.y + 120 }), undefined);
    return game.machine.nodes.at(-1)!.id;
  };
  const wire = () => assert.equal(game.wire(source.from, { node: source.to.node, port: { kind: 'scrutinee' } }), undefined);
  source.to.node = add({ kind: 'match' }, 250);
  const small = matched();
  wire();
  assert.ok(matched().w > small.w && !matched().cramped && arms().length === 2);
  assert.ok(Math.abs(matched().x + matched().w / 2 - small.x - small.w / 2) < 1e-6);

  assert.ok(game.undo());
  const neighbor = add({ kind: 'const', name: 'Nat.zero' }, 250 + small.w + 30);
  wire();
  assert.deepEqual([matched().cramped, matched().w, matched().x, arms().length], [true, small.w, small.x, 0]);
  // Any drag of a wall opens it, and so does clearing the way.
  game.resize(source.to.node, { w: small.w + 1, h: small.h });
  assert.ok(!matched().cramped && arms().length === 2);
  assert.ok(game.undo());
  assert.equal(game.remove({ kind: 'node', id: neighbor }), undefined);
  assert.ok(!matched().cramped && arms().length === 2);
});

test('a Match divider changes only its two columns and keeps their contents in place locally', () => {
  const game = plain;
  game.open(1, naturals[0].index.get('double')!, true);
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
  const game = plain;
  game.open(1, 0, true);
  const root = game.scene.nodes[0];
  const zero = { kind: 'const', name: 'Nat.zero' } as const;
  assert.equal(game.place(zero, root.id, undefined, { layer: 1 }), undefined);
  const existing = game.machine.nodes.at(-1)!.id;
  const floor = root.floor!;
  assert.equal(game.place(zero, root.id, { x: floor.x + 180, y: floor.y + 25 }), undefined);
  const moving = game.machine.nodes.at(-1)!.id;
  assert.equal(game.shiftLayer(moving, 1), undefined);
  const a = game.presentation.boxes[existing], b = game.presentation.boxes[moving];
  assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x, 'the raised block must clear its neighbor');
});

test('a hand-placed Build of a zone with nothing inside still takes the types its wires give', () => {
  const game = deferredGame(naturals);
  game.open(0, naturals[0].index.get('add')!, true);
  const root = () => game.machine.nodes.find(n => n.kind === 'machine')!;
  game.place({ kind: 'lambda', blueprint: true }, root().id);
  game.place({ kind: 'build' }, root().id);
  const zone = game.machine.nodes.find(n => n.kind === 'lambda')!;
  const build = game.machine.nodes.find(n => n.kind === 'build')!;
  game.wire({ node: zone.id, port: { kind: 'out' } }, { node: build.id, port: { kind: 'fn' } });
  game.wire({ node: root().id, port: { kind: 'port', port: root().ports[0].id } }, { node: build.id, port: { kind: 'arg', index: 0 } });
  game.wire({ node: build.id, port: { kind: 'out' } }, { node: root().id, port: { kind: 'result' } });
  const types = game.scene.nodes.find(n => n.id === zone.id)!.plugs.map(p => p.type).filter(Boolean);
  assert.deepEqual(types, ['Nat', 'Nat', 'Nat → Nat']);
});

test('a Match that cannot grow names what is in the way and asks nothing of its arms', () => {
  const game = deferredGame(shiftFixtures('propositional.json'));
  game.open(0, game.outline[0].levels.findIndex(l => l.id === 'or_swap'), true);
  const root = () => game.machine.nodes.find(n => n.kind === 'machine')!;
  const first = game.machine.nodes.find(n => n.kind === 'match')!;
  game.place({ kind: 'match' }, root().id);
  const match = game.machine.nodes.find(n => n.kind === 'match' && n.id !== first.id)!;
  game.wire({ node: root().id, port: { kind: 'port', port: root().ports.at(-1)!.id } }, { node: match.id, port: { kind: 'scrutinee' } });
  const shown = game.scene.byId.get(match.id)!;
  assert.deepEqual([shown.cramped, shown.blockers], [true, [first.id]]);
  const texts = gameProblems(game).entries.map(e => e.text);
  assert.ok(texts.includes('Match is too small to show its cases'), texts.join('; '));
  assert.ok(!texts.some(t => /case$/.test(t)), texts.join('; '));
});

test('inputs of one type open in the order the statement gives them', () => {
  const game = new Game(naturals);
  game.open(0, naturals[0].index.get('mul')!);
  const root = game.scene.nodes[0];
  const names = root.plugs.filter(q => q.outlet?.kind === 'port').sort((a, b) => a.at.x - b.at.x).map(q => q.label);
  assert.deepEqual(names, ['m', 'n']);
});
