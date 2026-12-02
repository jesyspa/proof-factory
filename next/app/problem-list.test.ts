import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter } from '../../campaign/read.mjs';
import { addWire, removeWire } from '../edit.ts';
import type { Machine, Socket } from '../graph.ts';
import { rootOf, samePort } from '../graph.ts';
import { portDeckKey } from './decks.ts';
import { gameProblems, problemList, STATUS_TEXT } from './problem-list.ts';
import { Game, loadShifts } from './state.ts';

function job(file: string, id: string) {
  const chapter = readChapter(file);
  const game = new Game(loadShifts([chapter]), null, 'test');
  game.open(0, chapter.levels.findIndex((l) => l.id === id), true);
  return game;
}
const texts = (game: Game) => gameProblems(game).entries.map((e) => e.text);
const solution = (game: Game) => game.shift.machine(game.i, { solution: true, locked: true });
const wireTo = (m: Machine, node: string, socket: Socket) => m.wires.find((w) => w.to.node === node && samePort(w.to.port, socket))!;

test('a starting board lists each socket to wire by block, deck and type', () => {
  const game = job('implication.json', 'modus_ponens');
  const list = gameProblems(game);
  assert.equal(list.status, 'unfinished');
  assert.equal(STATUS_TEXT[list.status], 'Machine unfinished');
  // The unwired function is the Build's own problem, not also a wait.
  assert.deepEqual(texts(game), [
    'The output (machine): wire result socket (`q`)',
    'Build (deck 0): wire function socket',
  ]);
  const build = game.machine.nodes.find((n) => n.kind === 'build')!;
  assert.deepEqual(list.entries[1].target, { kind: 'socket', node: build.id, socket: { kind: 'fn' }, deck: 0 });
});

test('the status line follows the machine to a solved job', () => {
  const game = job('implication.json', 'modus_ponens');
  game.load(solution(game));
  assert.equal(gameProblems(game).status, 'solved');
  assert.equal(STATUS_TEXT.solved, '✓ Level solved');
  assert.deepEqual(gameProblems(game).entries, []);
});

test('an unwired Match asks for its top socket', () => {
  const game = job('functors-monads.json', 'option_map');
  assert.equal(gameProblems(game).status, 'invalid', 'Match advice takes the place of the unfinished status');
  assert.deepEqual(texts(game).slice(1), [
    'Match (deck 0): wire top socket',
    "Wire a proof or value into the Match's top socket: its type decides the arms",
  ]);
});

test('a Match on a predicate explains why it has no arms', () => {
  const game = job('predicate.json', 'match_exists');
  const m = solution(game);
  const match = m.nodes.find((n) => n.kind === 'match')!;
  const root = rootOf(m)!;
  const wire = wireTo(m, match.id, { kind: 'scrutinee' });
  removeWire(m, wire.id);
  m.nodes = m.nodes.filter((n) => n.kind !== 'arm');
  m.wires = m.wires.filter((w) => m.nodes.some((n) => n.id === w.from.node) && m.nodes.some((n) => n.id === w.to.node));
  // The type socket of the input P, not a proof of anything.
  const p = root.ports.find((d) => d.name === 'P')!;
  assert.notEqual(typeof addWire(m, { node: root.id, port: { kind: 'port', port: p.id } }, { node: match.id, port: { kind: 'scrutinee' } }), 'string');
  game.load(m);
  const list = gameProblems(game);
  const error = list.entries.find((e) => e.text.startsWith('Match has no arms'));
  assert.equal(error?.text, 'Match has no arms: “α → Prop” is a function type, with no constructors to split on.');
  assert.equal(error?.target?.kind, 'wire');
});

test('a required wire names its type, and an input on a higher deck is offered', () => {
  const game = job('predicate.json', 'forall_em');
  assert.deepEqual(texts(game), [
    'The output (machine): wire result socket (`(∀ n, P n) ∨ ¬(∀ n, P n)`)',
    'Classical.em (deck 1): this job requires a wire to input 1 of type `Prop`',
  ]);

  // The output takes hp's type: hp is offered once it enters above the output.
  const deliver = job('implication.json', 'deliver');
  const { analysis, problems } = deliver.result.machines.at(-1)!;
  const root = rootOf(deliver.machine)!;
  const hp = root.ports.find((d) => d.name === 'hp')!;
  const input = {
    core: deliver.result.core, machine: deliver.machine, analysis, problems,
    decks: deliver.scene.decks, wireDecks: new Map(), solved: false, blueprintAllowed: false,
  };
  const [ground] = problemList(input).entries;
  assert.ok(ground.kind === 'gap' && ground.sources.length === 0);
  const decks = { ...deliver.scene.decks, port: new Map([[portDeckKey(root.id, { kind: 'port', port: hp.id }), 1]]) };
  const [raised] = problemList({ ...input, decks }).entries;
  assert.ok(raised.kind === 'gap');
  assert.deepEqual(raised.sources, [{ name: 'hp', outlet: { kind: 'port', port: hp.id }, deck: 1 }]);
});

test('an unwired λ value socket suggests the blueprint tool when the job allows it', () => {
  const game = job('implication.json', 'assume');
  const lambda = game.machine.nodes.find(n => n.kind === 'lambda' && !n.locked)!;
  assert.equal(game.blueprint(lambda.id), undefined);
  const gap = gameProblems(game).entries.find((e) => e.text.includes('value socket'));
  assert.ok(gap?.kind === 'gap' && gap.blueprint);
  const strict = job('implication.json', 'modus_ponens');
  assert.ok(gameProblems(strict).entries.every((e) => e.kind !== 'gap' || !e.blueprint));
});

test('only the first step of sockets is listed, and the rest are not errors', () => {
  const game = job('implication.json', 'flip');
  const m = solution(game);
  const root = rootOf(m)!;
  removeWire(m, wireTo(m, root.id, { kind: 'result' }).id);
  game.load(m);
  const list = gameProblems(game);
  assert.deepEqual(list.entries.filter((e) => e.kind === 'gap').map((e) => e.text), [
    'The output (machine): wire result socket (`(p → q → r) → q → p → r`)',
  ]);
  assert.ok(list.entries.every((e) => !/Cannot be inferred|Wire this input/.test(e.text)));
});

test('an unfinished recursive definition is not accused of not terminating', () => {
  const game = job('naturals.json', 'add');
  const m = solution(game);
  const root = rootOf(m)!;
  const self = m.nodes.find((n) => n.kind === 'self')!;
  const zero = m.nodes.find((n) => n.kind === 'arm' && n.ctor === 'Nat.zero')!;
  // The recursive call on n itself, not on the smaller k.
  const call = wireTo(m, self.id, { kind: 'arg', index: 1 });
  const n = root.ports.find((d) => d.name === 'n')!;
  call.from = { node: root.id, port: { kind: 'port', port: n.id } };
  const base = wireTo(m, zero.id, { kind: 'result' });
  const unfinished = structuredClone(m);
  removeWire(unfinished, base.id);
  game.load(unfinished);
  assert.equal(gameProblems(game).status, 'unfinished');
  assert.deepEqual(texts(game), ['The Nat.zero arm (deck 0): wire result socket (`Nat`)']);
  assert.deepEqual(game.lean(), { text: '-- Machine unfinished', ok: false }, 'recursive gaps do not produce a draft');

  game.load(m);
  const list = gameProblems(game);
  assert.equal(list.status, 'invalid');
  assert.equal(STATUS_TEXT.invalid, 'Machine does not check');
  assert.match(list.entries.map((e) => e.text).join('\n'), /Self needs a smaller constructor field/);
});
