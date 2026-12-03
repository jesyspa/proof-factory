import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter as load, readChapters } from '../../campaign/read.mjs';
import { samePort } from '../graph.ts';
import type { End, Outlet, Socket } from '../graph.ts';
import { MAX_DECK, portDeck } from './decks.ts';
import { gameProblems } from './problem-list.ts';
import { Game, loadShifts } from './state.ts';

for (const dir of ['', 'cub-fp-2026/']) test(`every ${dir || 'main '}reference solution solves, and each wire joins equal decks`, () => {
  const game = new Game(loadShifts(readChapters(dir)));
  for (const [c, shift] of game.shifts.entries()) for (let i = 0; i < shift.length; i++) {
    game.open(c, i, true);
    game.load(shift.machine(i, { solution: true }));
    assert.equal(game.solved, true, game.job.id);
    const { decks } = game.scene;
    for (const { from, to } of game.machine.wires)
      assert.equal(portDeck(decks, from.node, from.port), portDeck(decks, to.node, to.port), `${game.job.id} ${from.node} -> ${to.node}`);
  }
});

const naturals = loadShifts([load('naturals.json')]);
function open(job: string, storage: ConstructorParameters<typeof Game>[1] = null) {
  const game = new Game(naturals, storage);
  game.open(0, naturals[0].index.get(job)!, true);
  return game;
}
const out = (node: string): End<Outlet> => ({ node, port: { kind: 'out' } });
const into = (node: string, index: number): End<Socket> => ({ node, port: { kind: 'arg', index } });

test("congrArg's function is on deck 1, and raising a block makes its wires Problems", () => {
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  const game = open('succ_congr', store);
  const zone = game.machine.nodes[0].id;
  const succ = game.machine.nodes.find(n => n.kind === 'const' && n.name === 'Nat.succ' && !n.locked)!.id;
  assert.equal(game.presentation.decks[succ], 1, 'the job starts it on deck 1');
  game.place({ kind: 'const', name: 'congrArg' }, zone);
  const congr = game.machine.nodes.at(-1)!.id;
  game.place({ kind: 'const', name: 'Nat.succ' }, zone);
  const low = game.machine.nodes.at(-1)!.id;
  const fn = game.analysis.sockets.get(congr)!.map(s => s.socket).filter(s => s.kind === 'arg').find(s => s.index === 4)!;
  assert.equal(portDeck(game.scene.decks, congr, fn), 1);

  const before = game.machine;
  assert.equal(game.wire(out(low), { node: congr, port: fn }), "This wire's outlet is on deck 0, but its socket is on deck 1");
  assert.equal(game.machine, before, 'a refused wire leaves the board as it was');
  assert.equal(game.wire(out(succ), { node: congr, port: fn }), undefined);
  assert.deepEqual([game.presentation.decks[succ], game.presentation.decks[congr]], [1, 0], 'wiring moves nothing');

  assert.equal(game.shiftDeck(congr, -1), 'This block is on the floor');
  assert.equal(game.shiftDeck(congr, 1), undefined);
  const wire = game.machine.wires.find(w => w.to.node === congr && samePort(w.to.port, fn))!;
  const faults = gameProblems(game).entries.filter(e => e.kind === 'error' && e.target?.kind === 'wire' && e.target.wire === wire.id);
  assert.ok(faults.some(e => e.text === "This wire's outlet is on deck 1, but its socket is on deck 2"));
  const again = new Game(naturals, store);
  assert.equal(again.presentation.decks[congr], 1, 'a saved board keeps its decks');
  assert.ok(game.undo());
  assert.equal(game.presentation.decks[congr], 0);
  assert.ok(game.redo());
  assert.equal(game.presentation.decks[congr], 1);
  for (let k = 1; k < MAX_DECK; k++) assert.equal(game.shiftDeck(congr, 1), undefined);
  assert.equal(game.shiftDeck(congr, 1), `Deck ${MAX_DECK} is the highest`);
});

test('a mismatched wire keeps a machine that checks from being solved', () => {
  const game = open('succ_congr');
  game.load(game.shift.machine(game.i, { solution: true, locked: true }));
  assert.equal(game.solved, true);
  const succ = game.machine.nodes.find(n => n.kind === 'const' && n.name === 'Nat.succ' && !n.locked)!.id;
  assert.equal(game.shiftDeck(succ, 1), undefined);
  assert.equal(game.solved, false);
  assert.equal(gameProblems(game).status, 'decks');
});

test('a block placed for a socket feeds it from its deck, and docked blocks rise together', () => {
  const game = open('two');
  const zone = game.machine.nodes[0].id;
  game.place({ kind: 'const', name: 'Nat.succ' }, zone, undefined, { deck: 1 });
  const succ = game.machine.nodes.at(-1)!.id;
  game.place({ kind: 'const', name: 'Nat.zero' }, zone, undefined, { deck: 0, feeds: into(succ, 0) });
  const zero = game.machine.nodes.at(-1)!.id;
  const wire = game.machine.wires.find(w => w.from.node === zero)!;
  assert.deepEqual([wire.to, game.presentation.decks[zero]], [into(succ, 0), 1]);
  assert.equal(game.dock(wire.id), undefined);
  for (const id of [zero, succ]) {
    const before = game.presentation.decks[succ];
    assert.equal(game.shiftDeck(id, id === zero ? 1 : -1), undefined);
    assert.equal(game.presentation.decks[zero], game.presentation.decks[succ]);
    assert.notEqual(game.presentation.decks[succ], before);
    assert.equal(game.presentation.docks[wire.id], true);
  }
});
