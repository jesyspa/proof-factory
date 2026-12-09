import assert from 'node:assert/strict';
import test from 'node:test';
import { addWire } from '../edit.ts';
import { samePort } from '../graph.ts';
import type { End, Outlet, Socket } from '../graph.ts';
import { assignLayers, MAX_LAYER, portLayer, wireFault } from './layers.ts';
import { paletteItems } from './interact/palette.ts';
import { deferredGame, layered, shiftFixtures } from './game-fixture.ts';
import { gameProblems } from './problem-list.ts';
import type { Storage } from './state.ts';

test('wires in imported references connect equal layers, including type wires', () => {
  for (const [file, id] of [['naturals.json', 'add_assoc'], ['cub-fp-2026/wiring.json', 'chain']]) {
    const [shift] = shiftFixtures(file);
    const i = shift.index.get(id)!;
    const machine = shift.machine(i, { solution: true });
    const { analysis } = shift.check(i, machine).machines.at(-1)!;
    const layers = assignLayers(machine, analysis, {});
    assert.ok(machine.wires.length, id);
    for (const { from, to } of machine.wires)
      assert.equal(portLayer(layers, from.node, from.port), portLayer(layers, to.node, to.port), `${id} ${from.node} -> ${to.node}`);
  }
});

const naturals = shiftFixtures('naturals.json');
const fixture = deferredGame(naturals);
function open(job: string, storage: Storage | null = null) {
  const game = storage ? deferredGame(naturals, storage) : fixture;
  game.open(0, naturals[0].index.get(job)!, true);
  return game;
}
const out = (node: string): End<Outlet> => ({ node, port: { kind: 'out' } });
const into = (node: string, index: number): End<Socket> => ({ node, port: { kind: 'arg', index } });

test("congrArg's function is on layer 1, and raising a block makes its wires Problems", () => {
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  const game = open('succ_congr', store);
  const zone = game.machine.nodes[0].id;
  const succ = game.machine.nodes.find(n => n.kind === 'const' && n.name === 'Nat.succ' && !n.locked)!.id;
  assert.equal(game.presentation.layers[succ], 1, 'the job starts it on layer 1');
  game.place({ kind: 'const', name: 'congrArg' }, zone);
  const congr = game.machine.nodes.at(-1)!.id;
  game.place({ kind: 'const', name: 'Nat.succ' }, zone);
  const low = game.machine.nodes.at(-1)!.id;
  const fn = game.analysis.sockets.get(congr)!.map(s => s.socket).filter(s => s.kind === 'arg').find(s => s.index === 4)!;
  assert.equal(portLayer(game.layers, congr, fn), 1);

  const before = game.machine;
  assert.equal(game.wire(out(low), { node: congr, port: fn }), '= both sides’s input f needs ? → ? on layer 1. +1 gives Nat, on layer 0');
  assert.equal(game.machine, before, 'a refused wire leaves the board as it was');
  game.place({ kind: 'const', name: 'Nat' }, zone);
  const type = game.machine.nodes.at(-1)!.id;
  const typed = game.analysis.sockets.get(congr)!.map(s => s.socket).find(s => s.kind === 'arg' && s.index === 0)!;
  assert.equal(game.wire(out(type), { node: congr, port: typed }), undefined);
  assert.equal(game.presentation.layers[type], portLayer(game.layers, congr, typed), 'a first wire takes a loose block up to its socket');
  game.undo(); game.undo();
  assert.equal(game.wire(out(succ), { node: congr, port: fn }), undefined);
  assert.deepEqual([game.presentation.layers[succ], game.presentation.layers[congr]], [1, 0], 'wiring moves nothing');

  assert.equal(game.shiftLayer(congr, -1), 'This machine cannot go lower');
  assert.equal(game.shiftLayer(congr, 1), undefined);
  const wire = game.machine.wires.find(w => w.to.node === congr && samePort(w.to.port, fn))!;
  const faults = gameProblems(game).entries.filter(e => e.kind === 'error' && e.target?.kind === 'wire' && e.target.wire === wire.id);
  assert.ok(faults.some(e => e.text === "This wire's output is on layer 1, but its input is on layer 2"));
  const again = deferredGame(naturals, store).resume();
  assert.equal(again.presentation.layers[congr], 1, 'a saved board keeps its layers');
  assert.ok(game.undo());
  assert.equal(game.presentation.layers[congr], 0);
  assert.ok(game.redo());
  assert.equal(game.presentation.layers[congr], 1);
  for (let k = 1; k < MAX_LAYER; k++) assert.equal(game.shiftLayer(congr, 1), undefined);
  assert.equal(game.shiftLayer(congr, 1), `Layer ${MAX_LAYER} is the highest`);
});

test('a loop across dependent sockets is refused even when the layer cap makes it look flat', () => {
  const game = open('two');
  const zone = game.machine.nodes[0].id;
  for (const name of ['Nat', 'Eq', 'Nat.zero']) {
    assert.equal(game.place({ kind: 'const', name }, zone, undefined, { layer: MAX_LAYER }), undefined);
  }
  const [nat, eq, zero] = game.machine.nodes.slice(-3).map(n => n.id);
  assert.equal(game.wire(out(nat), into(eq, 0)), undefined);
  assert.equal(game.wire(out(zero), into(eq, 1)), undefined);
  assert.ok(game.undo());
  const before = game.machine;
  const trial = { ...before };
  const wire = addWire(trial, out(nat), into(eq, 1));
  assert.ok(typeof wire !== 'string', 'no value depends on itself');
  const { analysis } = game.shift.check(game.i, trial).machines.at(-1)!;
  assert.equal(wireFault(assignLayers(trial, analysis, game.presentation.layers), wire), undefined);
  assert.match(game.wire(wire.from, wire.to)!, /uphill loop/);
  game.applyHint({ kind: 'wire', from: wire.from, to: wire.to });
  assert.match(game.message, /uphill loop/);
  assert.equal(game.machine, before);
  assert.ok(game.redo(), 'none of the refused paths clears redo');
  assert.match(game.wire(wire.from, wire.to)!, /uphill loop/);
  assert.deepEqual(game.machine.wires.find(w => samePort(w.to.port, wire.to.port) && w.to.node === eq)?.from, out(zero));
});

test('an input can feed a higher and a lower socket, including a repairable type error', () => {
  const game = deferredGame(shiftFixtures('implication.json')).resume();
  const root = game.machine.nodes.find(n => n.kind === 'machine')!;
  const from = { node: root.id, port: { kind: 'port', port: root.ports[0].id } } as const;
  game.place({ kind: 'const', name: 'And' }, root.id, undefined, { layer: 1 });
  const high = into(game.machine.nodes.at(-1)!.id, 0);
  assert.equal(game.wire(from, high), undefined);
  game.place({ kind: 'const', name: 'And' }, root.id);
  const low = into(game.machine.nodes.at(-1)!.id, 0);
  assert.ok(portLayer(game.layers, from.node, from.port) > portLayer(game.layers, low.node, low.port));
  assert.equal(game.wire(from, low), undefined);
  assert.ok(!game.analysis.errors.some(e => e.at.kind === 'wire'));
  game.place({ kind: 'const', name: 'Nat.succ' }, root.id);
  const succ = game.machine.nodes.at(-1)!.id;
  assert.equal(game.wire(from, into(succ, 0)), undefined, 'the type error is left on the board');
  const wrong = game.machine.wires.at(-1)!;
  assert.ok(game.analysis.errors.some(e => e.at.kind === 'wire' && e.at.wire === wrong.id));
  assert.equal(game.remove({ kind: 'wire', id: wrong.id }), undefined);
});

test('a value wired into a type socket gives no new layer', () => {
  const game = deferredGame(layered(shiftFixtures('draft/shift4.json')));
  game.open(0, 7, true);
  const root = game.machine.nodes.find(n => n.kind === 'machine')!;
  const h = { node: root.id, port: { kind: 'port', port: root.ports.at(-1)!.id } } as const;
  game.place({ kind: 'const', name: 'Classical.em' }, root.id);
  const claim = into(game.machine.nodes.at(-1)!.id, 0);
  const before = portLayer(game.layers, h.node, h.port);
  assert.equal(game.wire(h, claim), undefined);
  assert.equal(portLayer(game.layers, h.node, h.port), before);
  assert.equal(game.analysis.errors.filter(e => e.at.kind === 'wire').length, 1);
});

test('a mismatched wire keeps a machine that checks from being solved', () => {
  const game = open('succ_congr');
  game.load(game.shift.machine(game.i, { solution: true, locked: true }));
  assert.equal(game.solved, true);
  const succ = game.machine.nodes.find(n => n.kind === 'const' && n.name === 'Nat.succ' && !n.locked)!.id;
  assert.equal(game.shiftLayer(succ, 1), undefined);
  assert.equal(game.solved, false);
  assert.equal(gameProblems(game).status, 'layers');
});

test('a block placed for a socket feeds it from its layer', () => {
  const game = open('two');
  const zone = game.machine.nodes[0].id;
  game.place({ kind: 'const', name: 'Nat.succ' }, zone, undefined, { layer: 1 });
  const succ = game.machine.nodes.at(-1)!.id;
  game.place({ kind: 'const', name: 'Nat.zero' }, zone, undefined, { layer: 0, feeds: into(succ, 0) });
  const zero = game.machine.nodes.at(-1)!.id;
  const wire = game.machine.wires.find(w => w.from.node === zero)!;
  assert.deepEqual([wire.to, game.presentation.layers[zero]], [into(succ, 0), 1]);
});

test('an input of unknown type raises no earlier input', () => {
  const [shift] = shiftFixtures('implication.json');
  const game = deferredGame([shift]);
  game.open(0, shift.index.get('assume')!, true);
  const lambda = game.machine.nodes.find(n => n.kind === 'lambda')!;
  assert.equal(game.addPort(lambda.id), undefined);
  const node = game.machine.nodes.find(n => n.id === lambda.id)!;
  assert.ok(node.kind === 'lambda');
  assert.deepEqual(node.ports.map(d => portLayer(game.layers, node.id, { kind: 'port', port: d.id })), [0, 0]);
});

test('a layer with nothing on it is neither offered nor drawn', () => {
  const [shift] = layered(shiftFixtures('implication.json'));
  const game = deferredGame([shift]);
  game.open(0, shift.index.get('first_delivery')!, true);
  const root = game.machine.nodes[0].id;
  // The statement's folded Prop literals stand on layer 2.
  assert.equal(game.layers.max, 1);
  const before = game.scene.full!.byId.get(root)!;
  assert.equal(game.place({ kind: 'arrow' }, root, undefined, { layer: 2 }), undefined);
  assert.equal(game.scene.full!.byId.get(root)!.islands.length, 1);
  assert.equal(game.remove({ kind: 'node', id: game.machine.nodes.at(-1)!.id }), undefined);
  const after = game.scene.full!.byId.get(root)!;
  assert.deepEqual([game.layers.max, after.islands.length, Math.round(after.floor!.y)], [1, 0, Math.round(before.floor!.y)]);
});

test('an input never reads as the name of a binding above it', () => {
  const [shift] = layered(shiftFixtures('implication.json'));
  const game = deferredGame([shift]);
  game.open(0, shift.index.get('first_delivery')!, true);
  const inputs = game.scene.full!.nodes[0].plugs.filter(q => q.outlet?.kind === 'port');
  assert.deepEqual(inputs.map(q => [q.layer, q.text]).toSorted(), [[0, 'p'], [1, 'p : Prop']]);
});

test('a shift without layers shows its floor alone', () => {
  const [shift] = shiftFixtures('propositional.json');
  assert.equal(shift.chapter.layers, false);
  const game = deferredGame([shift]);
  game.open(0, shift.index.get('both')!, true);
  const root = game.machine.nodes[0].id;
  assert.equal(game.place({ kind: 'const', name: 'And.intro' }, root), undefined);
  const block = game.machine.nodes.at(-1)!.id;
  const scene = game.scene.full!;
  assert.deepEqual(scene.byId.get(block)!.plugs.map(q => q.key), ['arg:2', 'arg:3', 'out']);
  assert.deepEqual(scene.nodes.filter(v => v.layer || v.banded || v.plugs.some(q => q.layer)), []);
  assert.deepEqual([game.layers.max, game.canShiftLayer(block), game.hasLayerWork], [0, false, false]);
});

test('an input above its block\'s layer stands right before the input it types', () => {
  const shifts = shiftFixtures('draft/shift4.json');
  const game = deferredGame(shifts);
  game.open(0, shifts[0].index.get('swap')!, true);
  const template = paletteItems(game).flatMap(s => s.items).find(i => i.key === 'const:Prod.mk')!.template!;
  assert.equal(game.place(template, game.machine.nodes[0].id), undefined);
  const pair = game.scene.full!.byId.get(game.machine.nodes.at(-1)!.id)!;
  const tags = pair.plugs.filter(q => q.side === 'top').toSorted((a, b) => a.pill!.x - b.pill!.x);
  assert.deepEqual(tags.map(q => q.layer - pair.layer), [1, 0, 1, 0]);
  for (const i of [0, 2]) assert.ok(tags[i + 1].pill!.x - (tags[i].pill!.x + tags[i].pill!.w) < 16);
});

test("the player's blocks on layer 1 stand between the statement and the floor", () => {
  const under = (shift: string, job: string, edit: (game: ReturnType<typeof deferredGame>, root: string) => string) => {
    const shifts = layered(shiftFixtures(shift));
    const game = deferredGame(shifts);
    game.open(0, shifts[0].index.get(job)!, true);
    const root = game.machine.nodes.find(n => n.kind === 'machine')!.id;
    const id = edit(game, root);
    const scene = game.scene.full!, mine = scene.byId.get(id)!;
    const said = game.machine.nodes.filter(n => 'zone' in n && n.zone === root && n.locked)
      .map(n => scene.byId.get(n.id)!).filter(v => v.layer === 1);
    assert.equal(mine.layer, 1);
    assert.ok(said.length && said.every(v => v.y + v.h < mine.y), `${job}: below the statement`);
    assert.ok(mine.y + mine.h < scene.nodes[0].y + game.presentation.floors[root].y, `${job}: above the floor`);
  };
  // A block the job starts with.
  under('draft/shift6.json', 'succ_congr', game => game.machine.nodes.find(n => n.kind === 'const' && n.name === 'Nat.succ' && !n.locked)!.id);
  // One that a wire takes up from the floor.
  under('draft/shift5.json', 'some_number', (game, root) => {
    const items = () => paletteItems(game).flatMap(s => s.items);
    assert.equal(game.place(items().find(i => i.key === 'const:Exists.intro')!.template!, root), undefined);
    const example = game.machine.nodes.at(-1)!.id;
    assert.equal(game.place({ kind: 'const', name: '0' }, root), undefined);
    const zero = game.machine.nodes.at(-1)!.id;
    assert.equal(game.wire({ node: zero, port: { kind: 'out' } }, into(example, 2)), undefined);
    return zero;
  });
});

test('a wire that needs its source lifted says why when the lift is refused', () => {
  const game = open('succ_congr');
  const zone = game.machine.nodes[0].id;
  game.place({ kind: 'const', name: 'congrArg' }, zone);
  const congr = game.machine.nodes.at(-1)!.id;
  const fn = game.analysis.sockets.get(congr)!.map(s => s.socket).find(s => s.kind === 'arg' && s.index === 4)!;
  assert.equal(game.place({ kind: 'lambda' } as never, zone), undefined);
  const lambda = game.machine.nodes.at(-1)!.id;
  assert.equal(game.place({ kind: 'const', name: 'Nat' }, lambda, undefined, { layer: MAX_LAYER }), undefined);
  const before = game.machine;
  const refusal = game.wire(out(lambda), { node: congr, port: fn });
  assert.match(refusal!, /cannot be lifted to layer 1.*layer 3 is the highest/);
  assert.equal(game.machine, before, 'the wire is not made');
});
