import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { analyzeWorkspace, upgrade } from './analyze.mjs';

const example = () => JSON.parse(readFileSync(new URL('examples/induction.json', import.meta.url), 'utf8'));

export function leanAccepts(source) {
  const lean = spawnSync('lean', ['+leanprover/lean4:v4.33.0', '--stdin'], { input: source, encoding: 'utf8' });
  assert.ifError(lean.error);
  assert.equal(lean.status, 0, `${lean.stdout}${lean.stderr}\n${source}`);
  assert.equal(lean.stdout + lean.stderr, '');
}

test('saved add and addZero floors convert, check, print, and pass Lean 4.33', () => {
  const result = analyzeWorkspace(example());
  for (const floor of result.floors) {
    assert.deepEqual([floor.errors, floor.nodeErrors, floor.wireErrors], [[], {}, {}], floor.name);
    assert.ok(floor.lean, floor.name);
  }
  assert.equal(result.lean, `def add (m : Nat) (n : Nat) : Nat :=
  match n with
  | Nat.zero => m
  | Nat.succ k => Nat.succ (add m k)

theorem addZero (n : Nat) : add Nat.zero n = n :=
  match n with
  | Nat.zero => Eq.refl Nat.zero
  | Nat.succ k => congrArg (fun (x : Nat) => Nat.succ x) (addZero k)
`);
  leanAccepts(result.lean);
});

test('labels sockets with expected types after substituting wired inputs', () => {
  const floor = analyzeWorkspace(example()).floors[1];
  const labels = Object.values(floor.sockets).flatMap((s) => Object.values(s).map((r) => r.label));
  for (const label of ['add 0 n = n', 'add 0 (Nat.succ k) = Nat.succ k', 'add 0 k = k', 'Nat → Nat']) {
    assert.ok(labels.includes(label), label);
  }
});

test('an input nothing determines shows as a hole, with an error', () => {
  const ws = example();
  const floor = ws.floors[1];
  const congr = floor.nodes.find((n) => n.name === 'congrArg');
  floor.wires = floor.wires.filter((w) => !(w.to.node === congr.id && w.to.port === 'arg:5'));
  floor.nodes.push({ id: 'lone', kind: 'const', name: 'Eq.refl', zone: 'f1', level: 0, x: 0, y: 0 });
  const result = analyzeWorkspace(ws).floors[1];
  const h = result.sockets[congr.id]['arg:5'];
  assert.equal(h.missing, true);
  assert.match(h.error, /^Cannot be inferred/);
  // a₁ and a₂ still follow from where congrArg's output goes.
  assert.equal(h.label, 'add 0 k = k');
  assert.equal(result.sockets[congr.id]['arg:2'].label, 'add 0 k');
  assert.deepEqual(['arg:0', 'arg:1'].map((p) => [result.sockets.lone[p].label, result.sockets.lone[p].missing]),
    [['Type', true], ['?', true]]);
  assert.deepEqual(result.errors, ['3 inputs could not be inferred']);
  assert.equal(result.lean, undefined);
});

test('a mismatched proof is reported on the wire at fault', () => {
  const ws = example();
  const floor = ws.floors[1];
  const zeroArm = floor.nodes.find((n) => n.ctor === 'Nat.zero');
  const refl = floor.nodes.find((n) => n.name === 'Eq.refl');
  floor.nodes.push({ id: 'extra', kind: 'const', name: 'Nat.succ', zone: zeroArm.id, level: 0, x: 0, y: 0 });
  const zero = floor.wires.find((w) => w.to.node === refl.id && w.to.port === 'arg:1');
  floor.wires.push({ id: 'wz', from: zero.from, to: { node: 'extra', port: 'arg:0' } });
  zero.from = { node: 'extra', port: 'out' };
  const result = analyzeWorkspace(ws).floors[1];
  const fault = floor.wires.find((w) => w.to.node === zeroArm.id && w.to.port === 'result');
  assert.deepEqual(Object.keys(result.wireErrors), [fault.id]);
  assert.match(result.wireErrors[fault.id], /^Expected add 0 0 = 0, got Nat.succ 0 = Nat.succ 0$/);
  assert.equal(result.lean, undefined);
});

test('a wire leaving its zone is rejected', () => {
  const ws = example();
  const floor = ws.floors[0];
  const succArm = floor.nodes.find((n) => n.ctor === 'Nat.succ');
  const root = floor.nodes.find((n) => n.kind === 'floor');
  const result = floor.wires.find((w) => w.to.node === root.id && w.to.port === 'result');
  result.from = { node: succArm.id, port: `dock:${succArm.docks[0].id}` };
  assert.match(analyzeWorkspace(ws).floors[0].wireErrors[result.id], /stay in its zone/);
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
  const k = floor.nodes.find((n) => n.ctor === 'Nat.succ');
  floor.wires.push({ id: 'wx', from: { node: k.id, port: `dock:${k.docks[0].id}` }, to: { node: lifted.id, port: 'arg:0' } });
  assert.equal(analyzeWorkspace(ws).floors[1].wireErrors.wx, 'The blueprint caps this input');
  delete lifted.blueprint;
  assert.match(analyzeWorkspace(ws).floors[1].wireErrors[floor.wires.find((w) => w.from.node === lifted.id).id], /^Expected Nat → .*, got Nat$/);
});

test('a blueprinted zone applies the inputs it does not abstract', () => {
  const ws = example();
  const floor = ws.floors[1];
  const root = floor.nodes.find((n) => n.kind === 'floor');
  const nat = floor.nodes.find((n) => n.name === 'Nat');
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

test('the dependencies of socket types are read off the signature', () => {
  const ws = example();
  const floor = ws.floors[1];
  const congr = floor.nodes.find((n) => n.name === 'congrArg');
  assert.deepEqual(analyzeWorkspace(ws).floors[1].deps[congr.id],
    { 'arg:2': ['arg:0'], 'arg:3': ['arg:0'], 'arg:4': ['arg:0', 'arg:1'], 'arg:5': ['arg:0', 'arg:2', 'arg:3'] });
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
  assert.equal(upgraded.version, 2);
  assert.ok(!upgraded.floors.some((f) => f.nodes.some((n) => n.kind === 'blueprint')));
  assert.equal(analyzeWorkspace(upgraded).lean, lean);
});

test('the scaffolding level holds only the statement; automation fills in the rest', () => {
  const ws = example();
  const result = analyzeWorkspace(ws);
  for (const [i, floor] of ws.floors.entries()) {
    const nodes = new Map(floor.nodes.map((n) => [n.id, n]));
    const root = floor.nodes.find((n) => n.kind === 'floor');
    // Every scaffolding wire ends in a dock type, the result type, or a block feeding them.
    const statement = new Set([root.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const w of floor.wires) {
        if (statement.has(w.to.node) && nodes.get(w.from.node).level === 1 && !statement.has(w.from.node)) {
          statement.add(w.from.node);
          grew = true;
        }
      }
    }
    for (const w of floor.wires) {
      if (result.floors[i].wireLevels[w.id] >= 1) {
        assert.ok(statement.has(w.to.node) && (w.to.node !== root.id || /^(type:|resultType)/.test(w.to.port)), `${floor.name} ${w.id}`);
      }
    }
  }
  const [add, addZero] = result.floors;
  assert.deepEqual(add.automation, { m12: 1 });
  assert.equal(add.sockets.m12.motive.label, 'fun n => Nat');
  assert.deepEqual(addZero.automation, { c7: 1, m26: 1, c33: 1, c44: 4 });
  const forced = (id, port) => [addZero.sockets[id][port].forced, addZero.sockets[id][port].label];
  assert.deepEqual(forced('c7', 'arg:0'), [true, 'Nat']);
  assert.deepEqual(forced('c33', 'arg:0'), [true, 'Nat']);
  assert.deepEqual(forced('m26', 'motive'), [true, 'fun n => add 0 n = n']);
  assert.deepEqual(['arg:0', 'arg:1', 'arg:2', 'arg:3'].map((p) => forced('c44', p)),
    [[true, 'Nat'], [true, 'Nat'], [true, 'add 0 k'], [true, 'k']]);
});

test('a wire into a forced input must agree with the inferred value', () => {
  const ws = example();
  const floor = ws.floors[1];
  const k = { node: 'a29', port: 'dock:d28' };
  floor.wires.push({ id: 'agree', from: k, to: { node: 'c44', port: 'arg:3' } });
  let result = analyzeWorkspace(ws);
  assert.deepEqual([result.floors[1].wireErrors, result.floors[1].automation.c44], [{}, 3]);
  assert.equal(result.lean, analyzeWorkspace(example()).lean);
  floor.wires.push({ id: 'clash', from: k, to: { node: 'c44', port: 'arg:2' } });
  result = analyzeWorkspace(ws).floors[1];
  assert.deepEqual(result.wireErrors, { clash: 'Inferred add 0 k, but the wire carries k' });
  assert.equal(result.lean, undefined);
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
  assert.equal(result.lean, `theorem symm (a : Nat) (b : Nat) (h : a = b) : b = a :=
  match b, h with
  | _, Eq.refl _ => Eq.refl a
`);
  leanAccepts(result.lean);
});

test('a wired index that disagrees with the scrutinee type is reported on its wire', () => {
  const ws = symm();
  ws.floors[0].wires.push({ id: 'idx', from: { node: 'f', port: 'dock:a' }, to: { node: 'm', port: 'index:0' } });
  assert.deepEqual(analyzeWorkspace(ws).floors[0].wireErrors, { idx: 'Inferred b, but the wire carries a' });
});
