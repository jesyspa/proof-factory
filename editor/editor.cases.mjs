import { floorConstant } from '../core/notation.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { leanAccepts } from '../core/lean-batch.ts';
import { runLean } from '../core/run-lean.ts';
import { Prop, Type, app, arm as matchArm, constant, lam, match, pi, variable } from '../core/terms.ts';
import { nightlyTest } from '../test-support/nightly.ts';
import { analyzeWorkspace, wirePreview } from './analyze.mjs';
import { importFloor } from './import.mjs';
import { checkLean, fuzz } from './fuzz.mjs';
import * as model from './model.mjs';
import { parentZone, syncArms, upgrade } from './model.mjs';
import { buildScene } from './scene.mjs';
import { themes } from './themes/index.mjs';
import { drawScene } from './themes/svg.mjs';

const example = () => JSON.parse(readFileSync(new URL('examples/induction.json', import.meta.url), 'utf8'));
const named = (floor, name) => floor.nodes.find((n) => n.name === name && !n.blueprint);
const arm = (floor, ctor) => floor.nodes.find((n) => n.ctor === ctor);
const kind = (floor, k) => floor.nodes.find((n) => n.kind === k);

test('saved add and addZero floors convert, check, print, and pass Lean 4.33', () => {
  const result = analyzeWorkspace(example());
  for (const floor of result.floors) {
    assert.deepEqual([floor.errors, floor.nodeErrors, floor.wireErrors], [[], {}, {}], floor.name);
    assert.equal(floor.status, 'complete', floor.name);
    assert.ok(floor.lean, floor.name);
  }
  assert.equal(result.lean, `namespace Floors

def add (m : Nat) (n : Nat) : Nat :=
  match n with
  | Nat.zero => m
  | Nat.succ k => Nat.succ (add m k)

theorem addZero (n : Nat) : add Nat.zero n = n :=
  match n with
  | Nat.zero => Eq.refl Nat.zero
  | Nat.succ k => congrArg (fun (x : Nat) => Nat.succ x) (addZero k)

end Floors
`);
  leanAccepts(result.lean);
  assert.ok(result.leanTactic.includes(result.floors[0].lean));
  assert.match(result.leanTactic, /induction n with\n  \| zero =>\n    rfl\n  \| succ k ih =>\n    exact congrArg .* ih\n/);
  leanAccepts(result.leanTactic);
});

test('floors named like Lean library constants export Lean that Lean accepts', () => {
  const ws = example();
  model.renameFloor(ws, 0, 'id');
  model.renameFloor(ws, 1, 'rfl');
  const result = analyzeWorkspace(ws);
  assert.deepEqual(result.floors.map((f) => f.errors), [[], []]);
  assert.match(result.lean, /^def id /m);
  leanAccepts(result.lean);
});

test('labels sockets with expected types after substituting wired inputs', () => {
  const floor = analyzeWorkspace(example()).floors[1];
  const labels = Object.values(floor.sockets).flatMap((s) => Object.values(s).map((r) => r.label));
  for (const label of ['add 0 n = n', 'add 0 (Nat.succ k) = Nat.succ k', 'add 0 k = k', 'Nat → Nat', 'Nat → Prop']) {
    assert.ok(labels.includes(label), label);
  }
});

test('Problems starts with ordinary wiring and defers inferable inputs', () => {
  const ws = example();
  const floor = ws.floors[1];
  const congr = named(floor, 'congrArg');
  const proof = floor.wires.find((w) => w.to.node === congr.id && w.to.port === 'arg:5');
  floor.wires = floor.wires.filter((w) => w !== proof);
  floor.nodes.push({ id: 'lone', kind: 'const', name: 'Eq.refl', zone: 'f1', level: 0, x: 0, y: 0 });
  const analysis = analyzeWorkspace(ws);
  const result = analysis.floors[1];
  const h = result.sockets[congr.id]['arg:5'];
  assert.equal(h.missing, true);
  // a₁ and a₂ still follow from where congrArg's output goes.
  assert.equal(h.label, 'add 0 k = k');
  assert.equal(result.sockets[congr.id]['arg:2'].label, 'add 0 k');
  assert.deepEqual(['arg:0', 'arg:1'].map((p) => [result.sockets.lone[p].label, result.sockets.lone[p].missing]),
    [['Type', true], ['?', true]]);
  assert.deepEqual(result.errors, ['congrArg (ground floor): wire input 2 (`add 0 k = k`)']);
  assert.deepEqual(result.missing.map((m) => [m.node, m.port, m.level]), [[congr.id, 'arg:5', 0]]);
  assert.equal(result.status, 'unfinished');
  assert.equal(result.definition, undefined);
  assert.ok(!analysis.core.names().includes(floorConstant(result.name)));
  assert.match(result.lean, /congrArg .* \(sorry : add Nat\.zero k = k\)/);
  assert.equal(analysis.rejectedLean, undefined);
  const run = runLean(analysis.lean);
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match((run.stdout + run.stderr).trim(), /^<stdin>:\d+:\d+: warning: declaration uses `sorry`$/);

  floor.wires.push(proof);
  const next = analyzeWorkspace(ws).floors[1];
  assert.deepEqual(next.missing, [{ node: 'lone', port: 'arg:1', level: 1, text: 'Eq.refl (floor 1): wire input 1' }]);
  assert.equal(next.status, 'unfinished');
  assert.equal(next.definition, undefined);
});

test('a missing statement is not replaced by a guessed declaration', () => {
  const ws = example();
  const floor = ws.floors[0];
  const root = kind(floor, 'floor');
  floor.wires = floor.wires.filter((w) => w.to.node !== root.id || w.to.port !== 'resultType');
  const { status, lean, missing } = analyzeWorkspace(ws).floors[0];
  assert.equal(status, 'unfinished');
  assert.ok(missing.some((m) => m.node === root.id && m.port === 'resultType' && m.text.endsWith('wire result type socket')));
  assert.equal(lean, undefined);
});

test('add checks all Self calls only after the Match and both calls are wired', () => {
  const ws = example();
  const [floor] = ws.floors;
  ws.floors = [floor];
  const root = kind(floor, 'floor');
  const recursive = kind(floor, 'self');
  const step = arm(floor, 'Nat.succ');
  const wireTo = (node, port) => floor.wires.find((w) => w.to.node === node.id && w.to.port === port);
  const smaller = wireTo(recursive, 'arg:1').from;
  const m = wireTo(recursive, 'arg:0').from;
  const base = wireTo(arm(floor, 'Nat.zero'), 'result');
  const inner = model.placePaletteNode(floor, { kind: 'self' }, recursive.x, recursive.y + 140, 0, step.id);
  model.addWire(floor, m, { node: inner.id, port: 'arg:0' });
  model.addWire(floor, { node: inner.id, port: 'out' }, { node: recursive.id, port: 'arg:0' });

  function unfinished(node, port) {
    const analysis = analyzeWorkspace(ws);
    const [result] = analysis.floors;
    assert.equal(result.status, 'unfinished');
    assert.deepEqual(result.missing.map((gap) => [gap.node, gap.port]), [[node.id, port]]);
    assert.deepEqual(result.errors, result.missing.map((gap) => gap.text));
    assert.deepEqual(result.nodeErrors, {});
    assert.deepEqual(result.wireErrors, {});
    assert.equal(result.definition, undefined);
    assert.equal(result.lean, undefined);
    assert.equal(analysis.rejectedLean, undefined);
    assert.ok(!analysis.core.names().includes(floorConstant('add')));
  }
  unfinished(inner, 'arg:1');

  // Even a fully wired call on the original n doesn't get a verdict early.
  const decreasingInput = wireTo(recursive, 'arg:1');
  decreasingInput.from = { node: root.id, port: `dock:${root.docks[1].id}` };
  unfinished(inner, 'arg:1');
  model.addWire(floor, smaller, { node: inner.id, port: 'arg:1' });
  floor.wires = floor.wires.filter((w) => w !== base);
  unfinished(arm(floor, 'Nat.zero'), 'result');

  floor.wires.push(base);
  const rejected = analyzeWorkspace(ws);
  const [result] = rejected.floors;
  assert.equal(result.status, 'error');
  assert.match(result.nodeErrors[recursive.id], /Self needs a smaller constructor field/);
  assert.equal(result.lean, undefined);
  assert.match(rejected.rejectedLean, /def add/);
  assert.equal(runLean(rejected.rejectedLean).status, 1);

  decreasingInput.from = smaller;
  const complete = analyzeWorkspace(ws);
  assert.equal(complete.floors[0].status, 'complete');
  assert.equal(complete.core.declaration(floorConstant('add')).decreasing, 1);
  leanAccepts(complete.lean);
});

test('a mismatched proof is reported on the wire at fault', () => {
  const ws = example();
  const floor = ws.floors[1];
  const zeroArm = arm(floor, 'Nat.zero');
  const refl = named(floor, 'Eq.refl');
  floor.nodes.push({ id: 'extra', kind: 'const', name: 'Nat.succ', zone: zeroArm.id, level: 0, x: 0, y: 0 });
  const zero = floor.wires.find((w) => w.to.node === refl.id && w.to.port === 'arg:1');
  floor.wires.push({ id: 'wz', from: zero.from, to: { node: 'extra', port: 'arg:0' } });
  zero.from = { node: 'extra', port: 'out' };
  // Eq.refl's a follows from where its proof goes, so the wire into a is at fault.
  const analysis = analyzeWorkspace(ws);
  const result = analysis.floors[1];
  assert.deepEqual(result.wireErrors, { [zero.id]: 'Inferred add 0 0, but the wire carries Nat.succ 0' });
  assert.equal(result.status, 'error');
  assert.equal(result.lean, undefined);
  assert.ok(!analysis.core.names().includes(floorConstant(result.name)));
  assert.match(analysis.rejectedLean, /def add /);
  assert.match(analysis.rejectedLean, /Eq\.refl Nat \(Nat\.succ Nat\.zero\)/);
  const run = runLean(analysis.rejectedLean);
  assert.ifError(run.error);
  assert.equal(run.status, 1);
  assert.match(run.stdout, /type mismatch/i);
});

test('a wire leaving its zone is rejected', () => {
  const ws = example();
  const floor = ws.floors[0];
  const succArm = arm(floor, 'Nat.succ');
  const root = kind(floor, 'floor');
  const result = floor.wires.find((w) => w.to.node === root.id && w.to.port === 'result');
  result.from = { node: succArm.id, port: `dock:${succArm.docks[0].id}` };
  assert.equal(analyzeWorkspace(ws).floors[0].wireErrors[result.id],
    `${succArm.docks[0].name} in the Nat.succ arm is not visible in the machine.`);
});

test('a blueprinted block abstracts its capped inputs, and a wire into a cap is a fault', () => {
  const ws = example();
  const floor = ws.floors[1];
  const lifted = floor.nodes.find((n) => n.name === 'Nat.succ' && n.blueprint);
  assert.deepEqual(lifted.blueprint.abstract, { 'arg:0': 'x' });
  const result = analyzeWorkspace(ws).floors[1];
  assert.equal(result.outlets[lifted.id].out.label, 'Nat → Nat');
  assert.equal(result.outlets[lifted.id].out.kind, 'belt');
  assert.equal(result.sockets[lifted.id]['arg:0'].capped, true);
  const k = arm(floor, 'Nat.succ');
  floor.wires.push({ id: 'wx', from: { node: k.id, port: `dock:${k.docks[0].id}` }, to: { node: lifted.id, port: 'arg:0' } });
  assert.equal(analyzeWorkspace(ws).floors[1].wireErrors.wx, 'The blueprint caps this input');
  delete lifted.blueprint;
  assert.match(analyzeWorkspace(ws).floors[1].wireErrors[floor.wires.find((w) => w.from.node === lifted.id).id], /^Expected Nat → .*, got Nat$/);
});

test('a blueprinted zone applies the inputs it does not abstract', () => {
  const ws = example();
  const floor = ws.floors[1];
  const root = kind(floor, 'floor');
  const nat = named(floor, 'Nat');
  floor.nodes.push({ id: 'z', kind: 'lambda', zone: root.id, level: 1, x: 0, y: 0, w: 100, h: 100, resultX: 50,
    docks: [{ id: 'j', name: 'j', x: 50 }], blueprint: { abstract: { 'gap:j': 'j' } } });
  floor.wires.push({ id: 'wt', from: { node: nat.id, port: 'out' }, to: { node: 'z', port: 'type:j' } },
    { id: 'wr', from: { node: 'z', port: 'dock:j' }, to: { node: 'z', port: 'result' } });
  assert.equal(analyzeWorkspace(ws).floors[1].outlets.z.out.label, 'Nat → Nat');
  // Reopen j's gap and feed it n: the zone now outputs n itself.
  floor.nodes.at(-1).blueprint.abstract = {};
  floor.wires.push({ id: 'wg', from: { node: root.id, port: `dock:${root.docks[0].id}` }, to: { node: 'z', port: 'gap:j' } });
  assert.equal(analyzeWorkspace(ws).floors[1].outlets.z.out.label, 'Nat');
});

test('a blueprinted lambda infers its dock from a result type that unfolds to a function', () => {
  const p = variable('p'), hp = variable('hp'), hnp = variable('hnp');
  const not = (t) => app(constant('Not'), t);
  const floor = importFloor({
    name: 'doubleNegation', docks: [{ v: p, name: 'p', type: Prop }, { v: hp, name: 'hp', type: p }],
    resultType: not(not(p)), body: lam(hnp, { tag: 'hole' }, app(hnp, hp)),
  }, { arity: () => 1 });
  const zone = kind(floor, 'lambda');
  const result = analyzeWorkspace({ floors: [floor] }).floors[0];
  assert.deepEqual(result.errors, []);
  assert.equal(result.status, 'complete');
  assert.equal(result.outlets[zone.id][`dock:${zone.docks[0].id}`].label, '¬p');
});

test('Match can read a lambda dock whose expected type has inferred arguments', () => {
  const A = variable('A'), P = variable('P'), h = variable('h'), he = variable('he');
  const x = variable('x'), y = variable('y'), w = variable('w'), hw = variable('hw');
  const not = (t) => app(constant('Not'), t);
  const hole = { tag: 'hole' };
  const floor = importFloor({
    name: 'notExists', docks: [
      { v: A, name: 'A', type: Type }, { v: P, name: 'P', type: pi(variable(), A, Prop) },
      { v: h, name: 'h', type: pi(x, A, not(app(P, x))) },
    ],
    resultType: not(app(constant('Exists'), hole, lam(y, hole, app(P, y)))),
    body: lam(he, hole, match(he, [], hole, [matchArm('Exists.intro', [w, hw], app(h, w, hw))])),
  }, { arity: (name) => ({ Not: 1, Exists: 2 })[name] });
  const result = analyzeWorkspace({ floors: [floor] }).floors[0];
  assert.deepEqual([result.errors, result.nodeErrors, result.wireErrors], [[], {}, {}]);
  assert.equal(result.status, 'complete');
  assert.equal(result.matches[kind(floor, 'match').id].family, 'Exists');
});

test('the dependencies of socket types are read off the signature', () => {
  const ws = example();
  const floor = ws.floors[1];
  const congr = named(floor, 'congrArg');
  assert.deepEqual(analyzeWorkspace(ws).floors[1].deps[congr.id], {
    'arg:2': ['arg:0'], 'arg:3': ['arg:0'], 'arg:4': ['arg:0', 'arg:1'], 'arg:5': ['arg:0', 'arg:2', 'arg:3'],
    out: ['arg:1', 'arg:2', 'arg:3', 'arg:4'],
  });
});

test('version 1 blueprint zones upgrade to blueprinted blocks and zones', () => {
  const ws = example();
  const { lean } = analyzeWorkspace(ws);
  // Rebuild the version 1 form: a zone around the lifted block whose dock caps its socket.
  const floor = ws.floors[1];
  const lifted = floor.nodes.find((n) => n.name === 'Nat.succ' && n.blueprint);
  const zone = { id: 'old', kind: 'blueprint', zone: lifted.zone, level: 0, x: 0, y: 0, w: 100, h: 100, resultX: 50,
    docks: [{ id: 'dold', name: 'x', x: 50, cap: { node: lifted.id, port: 'arg:0' } }] };
  delete lifted.blueprint;
  lifted.zone = 'old';
  for (const w of floor.wires) if (w.from.node === lifted.id) w.from = { node: 'old', port: 'out' };
  floor.wires.push({ id: 'w1', from: { node: 'old', port: 'dock:dold' }, to: { node: lifted.id, port: 'arg:0' } },
    { id: 'w2', from: { node: lifted.id, port: 'out' }, to: { node: 'old', port: 'result' } });
  floor.nodes.push(zone);
  for (const f of ws.floors) {
    for (const n of f.nodes) if (n.kind === 'lambda' && n.blueprint) { n.kind = 'blueprint'; delete n.blueprint; }
  }
  ws.version = 1;
  const upgraded = upgrade(ws);
  assert.equal(upgraded.version, 3);
  assert.ok(!upgraded.floors.some((f) => f.nodes.some((n) => n.kind === 'blueprint')));
  assert.equal(analyzeWorkspace(upgraded).lean, lean);
});

test('levels follow dependency: whatever determines a type sits a level above it', () => {
  const ws = example();
  const [add, addZero] = analyzeWorkspace(ws).floors;
  const floor = ws.floors[1];
  const id = (name) => named(floor, name).id;
  const congr = addZero.sockets[id('congrArg')];
  // congrArg spreads over three levels: h, then f, a₁ and a₂, then α and β.
  assert.deepEqual(['arg:0', 'arg:1', 'arg:2', 'arg:3', 'arg:4', 'arg:5'].map((p) => congr[p].level), [2, 2, 1, 1, 1, 0]);
  // In a proof, the data the statement talks about moves off the floor.
  const root = kind(floor, 'floor');
  const succ = arm(floor, 'Nat.succ');
  assert.equal(addZero.outlets[root.id][`dock:${root.docks[0].id}`].level, 1);
  assert.equal(addZero.outlets[succ.id][`dock:${succ.docks[0].id}`].level, 1);
  assert.equal(addZero.levels[id('Nat')], 2);
  assert.equal(addZero.sockets[kind(floor, 'match').id].scrutinee.level, 1);
  const onFloor = floor.wires.filter((w) => addZero.wireLevels[w.id] === 0);
  assert.ok(onFloor.length);
  assert.deepEqual(new Set(onFloor.map((w) => addZero.wireKinds[w.id])), new Set(['pipe']));
  // add computes data, so its Match takes the scrutinee on the floor.
  assert.equal(add.sockets[kind(ws.floors[0], 'match').id].scrutinee.level, 0);
  assert.equal(add.levels[named(ws.floors[0], 'Nat').id], 1);
});

test('the example builds the statement family once and uses it through Build', () => {
  const ws = example();
  const floor = ws.floors[1];
  const result = analyzeWorkspace(ws).floors[1];
  const family = floor.nodes.find((n) => n.kind === 'lambda' && n.blueprint);
  const build = kind(floor, 'built');
  assert.equal(result.outlets[family.id].out.label, 'Nat → Prop');
  assert.deepEqual(floor.wires.filter((w) => w.from.node === family.id && w.from.port === 'out').map((w) => w.to.port).sort(), ['fn', 'motive']);
  // Build takes its type from the function wired into it.
  assert.equal(result.sockets[build.id].fn.label, 'Nat → Prop');
  assert.equal(result.sockets[build.id]['arg:0'].label, 'Nat');
  assert.equal(result.sockets[kind(floor, 'match').id].motive.label, 'Nat → Prop');
  assert.equal(result.sockets[kind(floor, 'floor').id].resultType.label, 'Prop');
});

test('automation fills in what the wired inputs determine', () => {
  const ws = example();
  const [add, addZero] = analyzeWorkspace(ws).floors;
  const id = (name) => named(ws.floors[1], name).id;
  assert.deepEqual(add.automation, { [kind(ws.floors[0], 'match').id]: 1 });
  assert.equal(add.sockets[kind(ws.floors[0], 'match').id].motive.label, 'fun n => Nat');
  assert.deepEqual(addZero.automation, { [id('Eq')]: 1, [id('Eq.refl')]: 1, [id('congrArg')]: 4 });
  const forced = (node, port) => [addZero.sockets[node][port].forced, addZero.sockets[node][port].label];
  assert.deepEqual(forced(id('Eq'), 'arg:0'), [true, 'Nat']);
  assert.deepEqual(forced(id('Eq.refl'), 'arg:0'), [true, 'Nat']);
  assert.deepEqual(['arg:0', 'arg:1', 'arg:2', 'arg:3'].map((p) => forced(id('congrArg'), p)),
    [[true, 'Nat'], [true, 'Nat'], [true, 'add 0 k'], [true, 'k']]);
});

test('a wire into a forced input must agree with the inferred value', () => {
  const ws = example();
  const floor = ws.floors[1];
  const succ = arm(floor, 'Nat.succ');
  const congr = named(floor, 'congrArg').id;
  const k = { node: succ.id, port: `dock:${succ.docks[0].id}` };
  const fits = wirePreview(ws, 1);
  const saved = structuredClone(floor);
  assert.ok(fits(k, { node: congr, port: 'arg:3' }));
  // Both sockets expect Nat, but only one agrees with the inferred term.
  assert.ok(!fits(k, { node: congr, port: 'arg:2' }));
  assert.deepEqual(floor, saved);
  floor.wires.push({ id: 'agree', from: k, to: { node: congr, port: 'arg:3' } });
  let result = analyzeWorkspace(ws);
  assert.deepEqual([result.floors[1].wireErrors, result.floors[1].automation[congr]], [{}, 3]);
  assert.equal(result.lean, analyzeWorkspace(example()).lean);
  floor.wires.push({ id: 'clash', from: k, to: { node: congr, port: 'arg:2' } });
  result = analyzeWorkspace(ws).floors[1];
  assert.deepEqual(result.wireErrors, { clash: 'Inferred add 0 k, but the wire carries k' });
  assert.equal(result.lean, undefined);
});

test('a Match takes its family and arms from its scrutinee\'s type', () => {
  const ws = example();
  const floor = ws.floors[0];
  const m = kind(floor, 'match');
  floor.nodes = floor.nodes.filter((n) => n.kind !== 'arm');
  floor.wires = floor.wires.filter((w) => floor.nodes.some((n) => n.id === w.to.node) && floor.nodes.some((n) => n.id === w.from.node));
  let result = analyzeWorkspace(ws).floors[0];
  assert.deepEqual(result.matches[m.id], { family: 'Nat', ctors: [{ name: 'Nat.zero', fields: [] }, { name: 'Nat.succ', fields: ['n'] }] });
  assert.equal(result.nodeErrors[m.id], 'Missing arm for Nat.zero');
  assert.ok(syncArms(floor, result.matches));
  assert.deepEqual(floor.nodes.filter((n) => n.kind === 'arm').map((a) => [a.ctor, a.docks.map((d) => d.name)]),
    [['Nat.zero', []], ['Nat.succ', ['k']]]);
  assert.ok(!syncArms(floor, analyzeWorkspace(ws).floors[0].matches));
  floor.wires = floor.wires.filter((w) => w.to.port !== 'scrutinee');
  result = analyzeWorkspace(ws).floors[0];
  const message = "Wire a proof or value into the Match's top socket: its type decides the arms";
  assert.deepEqual(result.nodeErrors, { [m.id]: message });
  const output = floor.wires.find((w) => w.from.node === m.id && w.from.port === 'out');
  assert.equal(result.wireErrors[output.id], `Source has an error: ${message}`);
  assert.deepEqual(result.scrutineeErrorWires, new Set([output.id]));
  assert.equal(result.matches[m.id], undefined);
});

test('a Π zone builds a statement from its docks and result', () => {
  const ws = example();
  const floor = ws.floors[1];
  const root = kind(floor, 'floor');
  const nat = named(floor, 'Nat');
  floor.nodes.push({ id: 'p', kind: 'pi', zone: root.id, level: 1, x: 0, y: 0, w: 200, h: 200, resultX: 100, docks: [{ id: 'x', name: 'x', x: 50 }] },
    { id: 'e', kind: 'const', name: 'Eq', zone: 'p', level: 1, x: 0, y: 0 });
  floor.wires.push({ id: 'pt', from: { node: nat.id, port: 'out' }, to: { node: 'p', port: 'type:x' } },
    { id: 'p1', from: { node: 'p', port: 'dock:x' }, to: { node: 'e', port: 'arg:1' } },
    { id: 'p2', from: { node: 'p', port: 'dock:x' }, to: { node: 'e', port: 'arg:2' } },
    { id: 'pr', from: { node: 'e', port: 'out' }, to: { node: 'p', port: 'result' } });
  const result = analyzeWorkspace(ws).floors[1];
  assert.deepEqual([result.nodeErrors, result.wireErrors], [{}, {}]);
  assert.equal(result.outlets.p.out.label, 'Prop');
  assert.equal(result.outlets.p.out.kind, 'type');
});

// symm (a b : Nat) (h : a = b) : b = a, by a Match on h with nothing on the
// scaffolding level but the statement.
function symm() {
  const at = { x: 0, y: 0 };
  const wire = (id, from, port, to, toPort) => ({ id, from: { node: from, port }, to: { node: to, port: toPort } });
  return {
    version: 2,
    floors: [{
      name: 'symm', nextId: 100,
      nodes: [
        { id: 'f', kind: 'floor', ...at, w: 600, h: 600, resultX: 300, docks: ['a', 'b', 'h'].map((d) => ({ id: d, name: d, x: 0 })) },
        { id: 'nat', kind: 'const', name: 'Nat', zone: 'f', level: 1, ...at },
        { id: 'hyp', kind: 'const', name: 'Eq', zone: 'f', level: 1, ...at },
        { id: 'goal', kind: 'const', name: 'Eq', zone: 'f', level: 1, ...at },
        { id: 'm', kind: 'match', family: 'Eq', zone: 'f', level: 0, ...at, w: 300, h: 300 },
        { id: 'arm', kind: 'arm', match: 'm', ctor: 'Eq.refl', ...at, w: 200, h: 200, resultX: 100, docks: [] },
        { id: 'refl', kind: 'const', name: 'Eq.refl', zone: 'arm', level: 0, ...at },
      ],
      wires: [
        wire('w1', 'nat', 'out', 'f', 'type:a'), wire('w2', 'nat', 'out', 'f', 'type:b'),
        wire('w3', 'f', 'dock:a', 'hyp', 'arg:1'), wire('w4', 'f', 'dock:b', 'hyp', 'arg:2'),
        wire('w5', 'hyp', 'out', 'f', 'type:h'),
        wire('w6', 'f', 'dock:b', 'goal', 'arg:1'), wire('w7', 'f', 'dock:a', 'goal', 'arg:2'),
        wire('w8', 'goal', 'out', 'f', 'resultType'),
        wire('w9', 'f', 'dock:h', 'm', 'scrutinee'), wire('w10', 'refl', 'out', 'arm', 'result'),
        wire('w11', 'm', 'out', 'f', 'result'),
      ],
    }],
  };
}

test('an Eq match infers its index and motive, and Eq.refl infers both its inputs', () => {
  const result = analyzeWorkspace(symm());
  const floor = result.floors[0];
  assert.deepEqual([floor.errors, floor.nodeErrors, floor.wireErrors], [[], {}, {}]);
  assert.deepEqual(floor.automation, { hyp: 1, goal: 1, m: 2, refl: 2 });
  assert.equal(floor.sockets.m['index:0'].label, 'b');
  assert.equal(floor.sockets.m.motive.label, 'fun b => fun h => b = a');
  assert.equal(floor.sockets.refl['arg:1'].label, 'a');
  assert.equal(result.lean, `namespace Floors

theorem symm (a : Nat) (b : Nat) (h : a = b) : b = a :=
  match h with
  | Eq.refl _ => Eq.refl a

end Floors
`);
  leanAccepts(result.lean);
});

test('a wired index that disagrees with the scrutinee type is reported on its wire', () => {
  const ws = symm();
  ws.floors[0].wires.push({ id: 'idx', from: { node: 'f', port: 'dock:a' }, to: { node: 'm', port: 'index:0' } });
  assert.deepEqual(analyzeWorkspace(ws).floors[0].wireErrors, { idx: 'Inferred b, but the wire carries a' });
});

test('equal-type inputs remain distinguishable on the floor and inside a Match arm', () => {
  const ws = example();
  const floor = ws.floors[0];
  const analysis = analyzeWorkspace(ws).floors[0];
  const scene = buildScene(floor, analysis, { focus: 0, open: new Set() }, null, themes[0].metrics);
  const names = (node) => scene.items.filter((it) => it.type === 'dock' && it.key.startsWith(`${node.id}|`) && it.typeLabel === 'Nat').map((it) => it.name);
  assert.deepEqual(names(kind(floor, 'floor')), ['m', 'n']);
  assert.deepEqual(names(arm(floor, 'Nat.succ')), ['k']);
});

test('every theme draws the example at each zoom and level view, keeping the interactive attributes', () => {
  const ws = upgrade(example());
  const a = analyzeWorkspace(ws);
  const counts = new Map();
  for (const theme of themes) {
    for (const [f, floor] of ws.floors.entries()) {
      for (const view of [{ scale: 1 }, { scale: 1.5 }, { scale: 1, expanded: true, focus: 1 }]) {
        const scene = buildScene(floor, a.floors[f], { focus: 0, expanded: false, open: new Set(), ...view }, null, theme.metrics);
        const svg = drawScene(scene, theme);
        const key = `${f} ${JSON.stringify(view)}`;
        const found = ['data-in', 'data-out', 'data-dock', 'data-select', 'data-wire', 'data-resize'].map((d) => svg.split(`${d}=`).length - 1).join();
        assert.equal(found, counts.get(key) ?? found, `${theme.id} draws different interactive parts for ${key}`);
        counts.set(key, found);
      }
    }
  }
});

test('zoom does not change block or zone geometry, including opened blocks', () => {
  const ws = upgrade(example());
  const a = analyzeWorkspace(ws);
  for (const theme of themes) for (const [i, floor] of ws.floors.entries()) {
    for (const open of [new Set(), new Set(floor.nodes.map((n) => n.id))]) {
      const scene = (scale) => buildScene(floor, a.floors[i], { focus: 0, expanded: false, scale, open }, null, theme.metrics);
      const low = scene(0.8), high = scene(1.5);
      assert.deepEqual(low.sizes, high.sizes);
      assert.deepEqual(low.boxes, high.boxes);
    }
  }
});

test('zones and Matches grow to hold opened blocks in every theme', () => {
  const ws = upgrade(example());
  const a = analyzeWorkspace(ws);
  const floor = ws.floors[1];
  const byId = new Map(floor.nodes.map((n) => [n.id, n]));
  for (const theme of themes) {
    const M = theme.metrics;
    const scene = buildScene(floor, a.floors[1], { focus: 0, expanded: false, scale: 1, open: new Set(byId.keys()) }, null, M);
    const rect = (n) => ({ x: n.x, y: n.y, ...(scene.sizes.get(n.id) ?? { w: n.w, h: n.h }) });
    for (const n of floor.nodes) {
      const host = byId.get(n.kind === 'arm' ? n.match : n.zone);
      if (!host) continue;
      const box = scene.boxes.get(n.id) ?? rect(n);
      // Where the host is drawn: a Match's arms hang just below its band.
      const r = scene.boxes.get(host.id) ?? rect(host);
      const bottom = host.kind === 'match' ? M.match.band : M.zone.bottom;
      assert.ok(r.y + r.h - bottom >= box.y + box.h, `${theme.id}: ${n.id} ends above the bottom wall of ${host.id}`);
      assert.ok(r.x + r.w >= box.x + box.w, `${theme.id}: ${n.id} stays inside ${host.id}`);
      assert.ok(r.h >= host.h && r.w >= host.w, `${theme.id}: ${host.id} is not drawn smaller than the player made it`);
    }
  }
});

test('loading a damaged workspace repairs zone cycles, lost zones and dangling wires', () => {
  const ws = example();
  const floor = ws.floors[1];
  const lambda = kind(floor, 'lambda');
  const inner = floor.nodes.find((n) => n.zone === lambda.id);
  const match = kind(floor, 'match');
  inner.zone = inner.id;
  match.zone = arm(floor, 'Nat.succ').id;
  floor.nodes.find((n) => n.kind === 'const').zone = 'gone';
  floor.wires.push({ id: 'dangling', from: { node: 'gone', port: 'out' }, to: { node: match.id, port: 'motive' } });
  delete lambda.docks;
  const upgraded = upgrade(ws);
  const f = upgraded.floors[1];
  const nodes = new Map(f.nodes.map((n) => [n.id, n]));
  for (const n of f.nodes) {
    const seen = new Set();
    for (let z = parentZone(nodes, n); z != null; z = parentZone(nodes, nodes.get(z))) {
      assert.ok(!seen.has(z) && nodes.has(z), n.id);
      seen.add(z);
    }
  }
  assert.ok(!f.wires.some((w) => w.id === 'dangling'));
  // The layout terminates on the repaired floor.
  const analysis = analyzeWorkspace(upgraded).floors[1];
  for (const theme of themes) drawScene(buildScene(f, analysis, { focus: 0, expanded: true, scale: 1, open: new Set() }, null, theme.metrics), theme);
  // A sound floor is left as it was.
  assert.deepEqual(upgrade(example()), example());
});

nightlyTest('random edit sequences keep the model consistent', () => {
  const problems = fuzz({ runs: 1, steps: 15, seed: 11, lean: false });
  assert.deepEqual(problems.map((p) => `${p.where}: ${p.message}`), []);
});

test('the fuzzer’s Lean check sees errors that Lean 4.33 tags with a code', () => {
  // `error(lean.unknownIdentifier): Unknown identifier ...`
  const problems = checkLean([['def x : Nat := foo', { where: 'unknown', drafts: [] }], ['def y : Nat := 0', { where: 'fine', drafts: [] }]]);
  assert.deepEqual(problems.map((p) => p.where), ['unknown']);
  assert.match(problems[0].message, /Unknown identifier/);
});

test('a block placed where a zone is drawn larger than stored lands in it', () => {
  const floor = model.addFloor(model.emptyWorkspace(), 'f');
  const root = model.rootOf(floor);
  const zone = model.placeNode(floor, { kind: 'lambda' }, root.x + 100, root.y + 100);
  const [x, y] = [zone.x + zone.w + 20, zone.y + zone.h + 20];
  assert.equal(model.zoneAt(floor, x, y), root.id);
  const sizes = new Map([[zone.id, { w: zone.w + 40, h: zone.h + 40 }]]);
  assert.equal(model.zoneAt(floor, x, y, undefined, sizes), zone.id);
  const b = model.build(floor, root.id, 'out', x, y, 0, zone.id);
  assert.equal(b.zone, zone.id);
});

test('an arrow block wired from two types gives their function type, printed as an arrow', () => {
  const ws = model.emptyWorkspace();
  const floor = model.addFloor(ws, 'arrowDemo');
  const root = model.rootOf(floor);
  const p = model.addDock(floor, root.id, 'p', 100);
  const q = model.addDock(floor, root.id, 'q', 230);
  const h = model.addDock(floor, root.id, 'h', 360);
  const prop = model.placeNode(floor, { kind: 'sort', sort: 0 }, 100, 150, 1);
  const arrow = model.placeNode(floor, { kind: 'arrow' }, 300, 150, 1);
  const dock = (d) => ({ node: root.id, port: `dock:${d.id}` });
  for (const d of [p, q]) model.addWire(floor, { node: prop.id, port: 'out' }, { node: root.id, port: `type:${d.id}` });
  model.addWire(floor, dock(p), { node: arrow.id, port: 'arg:0' });
  model.addWire(floor, dock(q), { node: arrow.id, port: 'arg:1' });
  model.addWire(floor, { node: arrow.id, port: 'out' }, { node: root.id, port: `type:${h.id}` });
  model.addWire(floor, { node: arrow.id, port: 'out' }, { node: root.id, port: 'resultType' });
  model.addWire(floor, dock(h), { node: root.id, port: 'result' });
  const result = analyzeWorkspace(ws);
  assert.deepEqual(result.floors[0].errors, []);
  assert.equal(result.floors[0].roles[arrow.id], 'type');
  assert.match(result.lean, /\(h : p → q\) : p → q :=/);
  leanAccepts(result.lean);
});

test('an arrow with an unwired side still counts as a type, and its sort is inferred from where it goes', () => {
  const ws = model.emptyWorkspace();
  const floor = model.addFloor(ws, 'arrowGap');
  const root = model.rootOf(floor);
  const p = model.addDock(floor, root.id, 'p', 100);
  const prop = model.placeNode(floor, { kind: 'sort', sort: 0 }, 100, 150, 1);
  const arrow = model.placeNode(floor, { kind: 'arrow' }, 300, 150, 1);
  model.addWire(floor, { node: prop.id, port: 'out' }, { node: root.id, port: `type:${p.id}` });
  model.addWire(floor, { node: root.id, port: `dock:${p.id}` }, { node: arrow.id, port: 'arg:0' });
  let f = analyzeWorkspace(ws).floors[0];
  assert.equal(f.sockets[arrow.id]['arg:1'].label, 'type');
  assert.equal(f.outlets[arrow.id].out.kind, 'type');
  // The statement's type takes a type: the arrow is one, though its sort is open.
  model.addWire(floor, { node: arrow.id, port: 'out' }, { node: root.id, port: 'resultType' });
  f = analyzeWorkspace(ws).floors[0];
  assert.equal(f.sockets[root.id].resultType.error, undefined);
  assert.ok(!Object.values(f.wireErrors).some((e) => /got type/.test(e)), Object.values(f.wireErrors).join('; '));
  // A proof of the statement is not a type: the arrow's sort hole cannot be `p → ?`.
  model.addWire(floor, { node: arrow.id, port: 'out' }, { node: root.id, port: 'result' });
  f = analyzeWorkspace(ws).floors[0];
  assert.match(f.sockets[root.id].result.error ?? '', /got type/);
});

test('a Number block steps its numeral and keeps its wires, but not below zero or when locked', () => {
  const ws = { version: 3, floors: [] };
  const floor = model.addFloor(ws, 'three');
  const root = model.rootOf(floor);
  const num = model.placeNode(floor, { kind: 'const', name: '0' }, 60, 200);
  const type = model.placeNode(floor, { kind: 'const', name: 'Nat' }, 60, 100);
  model.addWire(floor, { node: num.id, port: 'out' }, { node: root.id, port: 'result' });
  model.addWire(floor, { node: type.id, port: 'out' }, { node: root.id, port: 'resultType' });
  assert.equal(model.stepNumber(num, -1), false);
  for (let i = 0; i < 3; i++) assert.ok(model.stepNumber(num, 1));
  assert.equal(num.name, '3');
  const a = analyzeWorkspace(ws).floors[0];
  assert.deepEqual(a.errors, []);
  assert.match(a.lean, /def three : Nat :=\n {2}3/);
  num.locked = true;
  assert.equal(model.stepNumber(num, 1), false);
});
