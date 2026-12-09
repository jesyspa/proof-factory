import assert from 'node:assert/strict';
import test from 'node:test';
import { addBlock, addWire, removeWire } from '../edit.ts';
import { readChapter } from '../../campaign/read.mjs';
import { Shift } from '../level.ts';
import { assignLayers } from './layers.ts';
import type { Machine, Socket } from '../graph.ts';
import { rootOf, samePort } from '../graph.ts';
import { portLayerKey } from './layers.ts';
import { gameProblems, problemList, STATUS_TEXT } from './problem-list.ts';
import { deferredGame, shiftFixtures } from './game-fixture.ts';
import type { Game } from './state.ts';

const files = ['implication.json', 'functors-monads.json', 'predicate.json', 'naturals.json'];
const shifts = shiftFixtures(...files);
const fixture = deferredGame(shifts);
function job(file: string, id: string) {
  const c = files.indexOf(file);
  fixture.open(c, shifts[c].index.get(id)!, true);
  return fixture;
}
const texts = (game: Game) => gameProblems(game).entries.map((e) => e.text);
const solution = (game: Game) => game.shift.machine(game.i, { solution: true, locked: true });
const wireTo = (m: Machine, node: string, socket: Socket) => m.wires.find((w) => w.to.node === node && samePort(w.to.port, socket))!;

test('a starting board lists each socket to wire by block, layer and type', () => {
  const game = job('implication.json', 'modus_ponens');
  const list = gameProblems(game);
  assert.equal(list.status, 'unfinished');
  assert.equal(STATUS_TEXT[list.status], 'Still to wire');
  assert.deepEqual(texts(game), ['Build needs `p`']);
  const build = game.machine.nodes.find((n) => n.kind === 'build')!;
  assert.deepEqual(list.entries[0].target, { kind: 'socket', node: build.id, socket: { kind: 'arg', index: 0 }, layer: 0 });
});

test('the status line follows the machine to a solved job', () => {
  const game = job('implication.json', 'modus_ponens');
  game.load(solution(game));
  assert.equal(gameProblems(game).status, 'solved');
  assert.equal(STATUS_TEXT.solved, '✓ Level solved');
  assert.deepEqual(gameProblems(game).entries, []);
});

test('an unwired Match is one unfinished socket', () => {
  const game = job('functors-monads.json', 'option_map');
  assert.equal(gameProblems(game).status, 'unfinished');
  assert.deepEqual(texts(game).slice(1), ['Match needs a value to split']);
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
  const error = list.entries.find((e) => e.text.startsWith('Match has no cases'));
  assert.equal(error?.text, 'Match has no cases: “α → Prop” is a function’s type, with no constructors to split on.');
  assert.equal(error?.target?.kind, 'wire');
});

test('a required wire names its type, and an input on a higher layer is offered', () => {
  const game = job('predicate.json', 'forall_em');
  assert.deepEqual(texts(game), [
    '∨ holds or not needs a proposition',
  ]);

  // The output takes hp's type: hp is offered once it enters above the output.
  const deliver = job('implication.json', 'deliver');
  const { analysis, problems } = deliver.result.machines.at(-1)!;
  const root = rootOf(deliver.machine)!;
  const hp = root.ports.find((d) => d.name === 'hp')!;
  const input = {
    core: deliver.result.core, machine: deliver.machine, analysis, problems,
    layers: deliver.layers, wireLayers: new Map(), solved: false, blueprintAllowed: false,
  };
  const [ground] = problemList(input).entries;
  assert.ok(ground.kind === 'gap' && ground.sources.length === 0);
  const layers = { ...deliver.layers, port: new Map([[portLayerKey(root.id, { kind: 'port', port: hp.id }), 1]]) };
  const [raised] = problemList({ ...input, layers }).entries;
  assert.ok(raised.kind === 'gap');
  assert.deepEqual(raised.sources, [{ name: 'hp', outlet: { kind: 'port', port: hp.id }, layer: 1 }]);
});

test('an unwired λ value socket suggests the blueprint function when the job allows it', () => {
  const game = job('implication.json', 'assume');
  const lambda = game.machine.nodes.find(n => n.kind === 'lambda' && !n.locked)!;
  assert.equal(game.blueprint(lambda.id), undefined);
  const gap = gameProblems(game).entries.find((e) => e.kind === 'gap' && e.target.kind === 'socket' && e.target.socket.kind === 'gap');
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
    'The output needs `(p → q → r) → q → p → r`',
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
  assert.deepEqual(texts(game), ['The 0 case needs `Nat`']);
  assert.deepEqual(game.lean(), { text: '-- Machine unfinished', ok: false }, 'recursive gaps do not produce a draft');

  const open = structuredClone(m);
  removeWire(open, call.id);
  game.load(open);
  const [gap] = gameProblems(game).entries;
  assert.deepEqual(gap.kind === 'gap' && gap.sources, [], 'what Self counts down is the player’s to pick');

  game.load(m);
  const list = gameProblems(game);
  assert.equal(list.status, 'invalid');
  assert.equal(STATUS_TEXT.invalid, 'Check the wiring');
  assert.match(list.entries.map((e) => e.text).join('\n'), /Self would run forever/);
});

test('a Match whose output is not wired yet is no error', () => {
  const [shift] = shiftFixtures('propositional.json');
  const game = deferredGame([shift]);
  game.open(0, shift.index.get('or_swap')!, true);
  const root = rootOf(game.machine)!;
  const match = game.machine.nodes.find((n) => n.kind === 'match')!;
  const h = root.ports.find((d) => d.name === 'h')!;
  assert.equal(game.wire({ node: root.id, port: { kind: 'port', port: h.id } }, { node: match.id, port: { kind: 'scrutinee' } }), undefined);
  const list = gameProblems(game);
  assert.equal(list.status, 'unfinished');
  assert.deepEqual(list.entries.filter((e) => e.kind === 'error'), []);
});

test('a wire out of a zone says that only the zone’s result leaves it', () => {
  fixture.open(0, 0, true);
  const root = rootOf(fixture.machine)!;
  assert.equal(fixture.place({ kind: 'lambda' }, root.id), undefined);
  const zone = fixture.machine.nodes.find(n => n.kind === 'lambda')!;
  fixture.wire({ node: zone.id, port: { kind: 'port', port: zone.ports[0].id } }, { node: root.id, port: { kind: 'result' } });
  assert.ok(gameProblems(fixture).entries.some(e => /A wire from inside a zone cannot feed the output: .*Only the zone’s own result leaves it/.test(e.text)));
});

test('problems call blocks and terms what the palette calls them', () => {
  const [lists] = shiftFixtures('lists.json');
  const game = deferredGame([lists]);
  game.open(0, lists.index.get('reverse_append')!, true);
  const said = texts(game).join('\n');
  assert.match(said, /= flip needs `join /);
  assert.match(said, /\(h :: t\)/);
  assert.doesNotMatch(said, /append/);
});

test('a wrong wire’s error names its socket and stands beside it', () => {
  const [shift] = shiftFixtures('propositional.json');
  const game = deferredGame([shift]);
  game.open(0, shift.index.get('both')!, true);
  const m = solution(game);
  const both = m.nodes.find((n) => n.kind === 'const' && n.name === 'And.intro')!;
  const socket = { kind: 'arg', index: 3 } as const;
  // The newest wire takes the blame, so the wrong one goes last.
  const wrong = wireTo(m, both.id, socket);
  m.wires = [...m.wires.filter((w) => w !== wrong), { ...wrong, from: wireTo(m, both.id, { kind: 'arg', index: 2 }).from }];
  game.load(m);
  const [error] = gameProblems(game).entries.flatMap((e) => e.kind === 'error' ? [e] : []);
  assert.equal(error.text, '∧ both’s second input takes q, but the wire carries p');
  assert.deepEqual(error.beside, { node: both.id, socket });
});

test('the board marks orange only the empty sockets Problems asks for', () => {
  const [shift] = shiftFixtures('propositional.json');
  const game = deferredGame([shift]);
  for (const id of ['or_swap', 'de_morgan']) {
    game.open(0, shift.index.get(id)!, true);
    const marked = game.scene.nodes.flatMap((v) => v.plugs.filter((q) => q.missing && q.wireable && !q.later)).length;
    const list = gameProblems(game);
    assert.equal(marked, list.entries.filter((e) => e.kind === 'gap').length + list.unlisted, id);
  }
});

test('two sockets of one type on a block are told apart', () => {
  const game = job('naturals.json', 'add');
  const m = solution(game);
  const call = m.nodes.find((n) => n.kind === 'self')!;
  m.wires = m.wires.filter((w) => w.to.node !== call.id);
  game.load(m);
  assert.deepEqual(texts(game), ['Self’s input `m` needs `Nat`', 'Self’s input `n` needs `Nat`']);
});

test('a proof wired where a claim is wanted fills nothing', () => {
  const game = job('implication.json', 'modus_ponens');
  const root = rootOf(game.machine)!;
  game.place({ kind: 'const', name: 'Or.inl' }, root.id);
  const left = game.machine.nodes.find((n) => n.kind === 'const' && n.name === 'Or.inl')!;
  const hp = root.ports.find((d) => d.name === 'hp')!;
  const m = structuredClone(game.machine);
  assert.notEqual(typeof addWire(m, { node: root.id, port: { kind: 'port', port: hp.id } }, { node: left.id, port: { kind: 'arg', index: 0 } }), 'string');
  game.load(m);
  assert.deepEqual(texts(game).filter((t) => t.includes('proposition')), ['∨ left’s first type input takes a proposition, but the wire carries something of type p']);
  const { analysis } = game.result.machines.at(-1)!;
  assert.doesNotMatch(analysis.metas.show(analysis.metas.instantiate(analysis.outlets.get(left.id)![0].value!)), /hp/);
});

test('an input whose type a neighbor’s wire will tell waits for it', () => {
  const [shift] = shiftFixtures('propositional.json');
  const game = deferredGame([shift]);
  game.open(0, shift.index.get('iff_use')!, true);
  const m = solution(game);
  const back = m.nodes.find((n) => n.kind === 'const' && n.name === 'Iff.mpr')!;
  m.wires = m.wires.filter((w) => w.to.node !== back.id);
  game.load(m);
  assert.deepEqual(texts(game), ['↔ backwards needs `p ↔ ?`, where you choose the `?`']);
});

test('an input with no known type goes by its name or block, and a hidden one by name', () => {
  const predicate = new Shift(readChapter('draft/shift5.json')), equality = new Shift(readChapter('draft/equality.json'));
  const listed = (id: string, change: (machine: Machine) => void, solution = false) => {
    const shift = predicate.index.has(id) ? predicate : equality;
    const i = shift.index.get(id)!, machine = shift.machine(i, { solution });
    change(machine);
    const result = shift.check(i, machine), { analysis } = result.machines.at(-1)!;
    return problemList({ core: result.core, machine, analysis, problems: analysis.errors, layers: assignLayers(machine, analysis),
      wireLayers: new Map(), solved: false, blueprintAllowed: false }).entries.map((e) => e.text);
  };
  const loose = listed('witness', (m) => { addBlock(m, { kind: 'const', name: 'Exists.intro' }, rootOf(m)!.id); });
  assert.deepEqual(loose.slice(1), ['∃ example’s input `w` needs a wire', '∃ example needs a wire']);
  const swapped = listed('chain_two', (m) => {
    const chain = m.nodes.find((n) => n.kind === 'const' && n.name === 'Eq.trans')!;
    const [a, b] = m.wires.filter((w) => w.to.node === chain.id && w.to.port.kind === 'arg');
    [a.to, b.to] = [b.to, a.to];
  }, true);
  assert.equal(swapped[0], '= chain’s input `a` needs a value of type `α`');
});

test('a block on a function socket is the only mistake reported, and an input a Match split is not offered', () => {
  const shift = new Shift(readChapter('draft/shift9.json'));
  const i = shift.index.get('append_nil')!, machine = shift.machine(i);
  const both = machine.nodes.find((n) => n.kind === 'const' && n.name === 'congrArg')!;
  assert.ok(both.kind === 'const');
  const [front] = addBlock(machine, { kind: 'const', name: 'List.cons' }, both.zone);
  addWire(machine, { node: front, port: { kind: 'out' } }, { node: both.id, port: { kind: 'arg', index: 4 } });
  const result = shift.check(i, machine), { analysis } = result.machines.at(-1)!;
  const { entries } = problemList({ core: result.core, machine, analysis, problems: analysis.errors,
    layers: assignLayers(machine, analysis), wireLayers: new Map(), solved: false, blueprintAllowed: true });
  assert.deepEqual(entries.flatMap((e) => e.kind === 'error' ? [e.text.replaceAll(' ', ' ')] : []),
    ['= both sides’s input `f` takes List α → List α, but the wire carries List ?']);
  assert.ok(entries.every((e) => e.kind !== 'gap' || !e.sources.length));
});
