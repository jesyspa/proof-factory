import assert from 'node:assert/strict';
import test from 'node:test';
import { hole } from '../campaign/elaborate.mjs';
import { leanCore } from '../core/prelude.mjs';
import { app, constant, variable } from '../core/terms.mjs';
import type { Term } from '../core/terms.mjs';
import { elaborateMachine } from './elaborate.ts';
import { endKey, portKey } from './graph.ts';
import type { Machine, Node, Socket } from './graph.ts';
import { importMachine } from './import.ts';
import { show } from './show.ts';

const core = leanCore();
const arity = (name: string) => {
  let n = 0;
  for (let t: Term = core.declaration(name).type; t.tag === 'pi'; t = t.body) n++;
  return n;
};
const nat = constant('Nat');
const eq = (a: Term, b: Term) => app(constant('Eq'), hole(), a, b);

// (a b : Nat) : a = a := Eq.refl a, with Eq.refl's type left to inference.
function reflMachine(): Machine {
  const a = variable('a'), b = variable('b');
  return importMachine({ name: 'refl', docks: [{ v: a, name: 'a', type: nat }, { v: b, name: 'b', type: nat }],
    resultType: eq(a, a), body: app(constant('Eq.refl'), hole(), a) }, { arity });
}
const find = (m: Machine, test: (n: Node) => boolean) => m.nodes.find(test)!;
const reflNode = (m: Machine) => find(m, (n) => n.kind === 'const' && n.name === 'Eq.refl');
const wireInto = (m: Machine, node: string, socket: Socket) => m.wires.find((w) => endKey(w.to) === endKey({ node, port: socket }))!;
const info = (e: ReturnType<typeof elaborateMachine>, node: string, socket: Socket) =>
  e.sockets.get(node)!.find((s) => portKey(s.socket) === portKey(socket))!;

test('fills unwired inferable inputs and keeps wired values', () => {
  const m = reflMachine();
  const e = elaborateMachine(core, m);
  assert.deepEqual(e.errors, []);
  const refl = reflNode(m).id;
  assert.equal(show(info(e, refl, { kind: 'arg', index: 0 }).filled!), 'Nat');
  assert.equal(info(e, refl, { kind: 'arg', index: 1 }).filled, undefined);
  assert.equal(show(info(e, refl, { kind: 'arg', index: 1 }).expected!), 'Nat');
  assert.ok(e.definition);
});

test('a wire into an inferable input that disagrees is the error, on that wire', () => {
  const m = reflMachine();
  const refl = reflNode(m).id;
  const w = wireInto(m, refl, { kind: 'arg', index: 1 });
  const root = m.nodes.find((n) => n.kind === 'machine')!;
  if (root.kind !== 'machine') throw new Error('no machine');
  w.from = { node: root.id, port: { kind: 'dock', dock: root.docks[1].id } };
  const e = elaborateMachine(core, m);
  assert.deepEqual(e.errors, [{ at: { kind: 'wire', wire: w.id }, message: 'Inferred a, but the wire carries b' }]);
  assert.equal(e.definition, undefined);
  assert.ok(e.candidate);
});

test('an unwired result is missing', () => {
  const m = reflMachine();
  const root = m.nodes.find((n) => n.kind === 'machine')!;
  m.wires = m.wires.filter((w) => !(w.to.node === root.id && w.to.port.kind === 'result'));
  const e = elaborateMachine(core, m);
  assert.deepEqual(e.errors.map((x) => x.at), [{ kind: 'socket', node: root.id, socket: { kind: 'result' } }]);
});

test('mentions: Eq.refl’s value and result types mention its type input', () => {
  const m = reflMachine();
  const e = elaborateMachine(core, m);
  const refl = reflNode(m).id;
  const of = (port: string) => e.mentions.find((x) => x.node === refl && portKey(x.port) === port)?.on.map(portKey);
  assert.deepEqual(of('arg:1'), ['arg:0']);
  assert.deepEqual(of('out'), ['arg:0', 'arg:1']);
});

test('a Match on a value that is not of an inductive type blames the scrutinee wire', () => {
  // (f : Nat → Nat) : Nat := match f with … has no arms to choose.
  const f = variable('f');
  const m = importMachine({ name: 'bad', docks: [{ v: f, name: 'f', type: { tag: 'pi', v: variable('unused'), domain: nat, body: nat } }],
    resultType: nat, body: { tag: 'match', scrutinee: f, indices: [], motive: hole(), arms: [] } }, { arity });
  const match = find(m, (n) => n.kind === 'match').id;
  const w = wireInto(m, match, { kind: 'scrutinee' });
  const e = elaborateMachine(core, m);
  assert.deepEqual(e.errors.map((x) => x.at), [{ kind: 'wire', wire: w.id }]);
});
