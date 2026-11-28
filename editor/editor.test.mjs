import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { analyzeWorkspace } from './analyze.mjs';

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
  for (const label of ['add 0 n = n', 'add 0 (Nat.succ k) = Nat.succ k', 'add 0 k = k', 'Nat → Nat', 'Nat → Sort']) {
    assert.ok(labels.includes(label), label);
  }
});

test('an unwired earlier input shows as a hole in later socket labels', () => {
  const ws = example();
  const floor = ws.floors[1];
  const congr = floor.nodes.find((n) => n.name === 'congrArg');
  floor.wires = floor.wires.filter((w) => !(w.to.node === congr.id && w.to.port === 'arg:2'));
  const sockets = analyzeWorkspace(ws).floors[1].sockets[congr.id];
  assert.equal(sockets['arg:2'].missing, true);
  assert.equal(sockets['arg:5'].label, '? = k');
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
