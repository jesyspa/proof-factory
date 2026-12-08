import assert from 'node:assert/strict';
import test from 'node:test';
import { hole } from '../campaign/elaborate.mjs';
import { leanCore } from '../core/prelude.ts';
import { Type, app, constant, pi, variable } from '../core/terms.ts';
import type { Term } from '../core/terms.ts';
import { elaborateMachine } from './elaborate.ts';
import { endKey, portKey } from './graph.ts';
import type { Machine, Node, Socket } from './graph.ts';
import { importMachine } from './import.ts';
import { show } from '../core/show.ts';
import { campaignWorkspace, campaignWorkspaces } from './campaign.ts';
import { readChapter } from '../campaign/read.mjs';
import { elaborateWorkspace } from './workspace.ts';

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
  w.from = { node: root.id, port: { kind: 'port', port: root.ports[1].id } };
  m.wires = [...m.wires.filter((x) => x !== w), w];
  const e = elaborateMachine(core, m);
  assert.deepEqual(e.errors, [{ at: { kind: 'wire', wire: w.id }, message: 'This socket takes a, but the wire carries b' }]);
  assert.equal(e.definition, undefined);
  assert.ok(e.candidate);
});

test('a type an older wire fixed is not re-inferred from a newer one', () => {
  // Eq.refl b already makes b = b when its output is wired to prove a = a.
  const m = reflMachine();
  const refl = reflNode(m).id;
  const root = m.nodes.find((n) => n.kind === 'machine')!;
  if (root.kind !== 'machine') throw new Error('no machine');
  const input = wireInto(m, refl, { kind: 'arg', index: 1 });
  input.from = { node: root.id, port: { kind: 'port', port: root.ports[1].id } };
  const result = wireInto(m, root.id, { kind: 'result' });
  m.wires = [...m.wires.filter((x) => x !== result), result];
  const e = elaborateMachine(core, m);
  assert.deepEqual(e.errors, [{ at: { kind: 'wire', wire: result.id }, message: 'This socket takes a = a, but the wire carries b = b' }]);
  assert.equal(show(info(e, refl, { kind: 'arg', index: 0 }).filled!), 'Nat');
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

test('an unwired Match arm field has an outlet type', () => {
  const n = variable('n'), k = variable('k');
  const m = importMachine({ name: 'zero', docks: [{ v: n, name: 'n', type: nat }],
    resultType: nat, body: { tag: 'match', scrutinee: n, indices: [], motive: hole(), arms: [
      { ctor: 'Nat.zero', fields: [], body: constant('Nat.zero') },
      { ctor: 'Nat.succ', fields: [k], body: constant('Nat.zero') },
    ] } }, { arity });
  const arm = m.nodes.find((a) => a.kind === 'arm' && a.ctor === 'Nat.succ')!;
  assert.ok(arm.kind === 'arm');
  const outlet = { kind: 'port', port: arm.ports[0].id } as const;
  assert.ok(m.wires.every((w) => endKey(w.from) !== endKey({ node: arm.id, port: outlet })));
  const e = elaborateMachine(core, m);
  assert.deepEqual(e.errors, []);
  assert.deepEqual(e.outlets.get(arm.id)?.map((o) => [o.outlet, o.type]), [[outlet, nat]]);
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

// A campaign machine after edits, elaborated after the machines before it.
function campaignMachine(name: string, change: (m: Machine) => void) {
  // These are the classic campaign's, ahead of the main shifts that reuse their job names.
  const { workspace } = [...['data.json', 'naturals.json'].map((file) => campaignWorkspace(readChapter(file))), ...campaignWorkspaces()]
    .find(({ workspace }) => workspace.machines.some((m) => m.name === name))!;
  const i = workspace.machines.findIndex((m) => m.name === name);
  const machine = structuredClone(workspace.machines[i]);
  change(machine);
  const result = elaborateWorkspace({ ...workspace, machines: [...workspace.machines.slice(0, i), machine] });
  return { machine, ...result.machines.at(-1)! };
}
const rewire = (m: Machine, wire: string, from: { node: string; port: { kind: 'out' } }) => { m.wires.find((w) => w.id === wire)!.from = from; };

test('an arm sees a scrutinee that is a local variable replaced by its constructor term', () => {
  // swap_swap's arm proves swap β α (swap α β (Prod.mk a b)) = Prod.mk a b;
  // swap β α (swap α β x) from outside the arm fits there, as in Lean.
  const { verdict } = campaignMachine('swap_swap', (m) => rewire(m, 'w34', { node: 'n14', port: { kind: 'out' } }));
  assert.deepEqual(verdict.errors, []);
  assert.ok(verdict.definition);
});

test('a block the definition does not use takes the blame for a conflict with one it uses', () => {
  // single := Tree.leaf α, with the same Tree.leaf also wired into an unused
  // Tree.node that wants a Tree Type.
  const { analysis } = campaignMachine('single', (m) => {
    rewire(m, 'w16', { node: 'n11', port: { kind: 'out' } });
    rewire(m, 'w13', { node: 'n7', port: { kind: 'out' } });
    rewire(m, 'w15', { node: 'n11', port: { kind: 'out' } });
  });
  const unused = new Set(analysis.unused);
  assert.ok(analysis.errors.length);
  for (const { at } of analysis.errors) assert.ok(at.kind === 'wire' ? ['w13', 'w15', 'w12'].includes(at.wire) : at.kind !== 'machine' && unused.has(at.node), JSON.stringify(at));
});

test('Self wired as a parameter type is an error on the wire, not endless unfolding', () => {
  const { analysis } = campaignMachine('add_comm', (m) => {
    m.wires.push({ id: 'bad', from: { node: 'n36', port: { kind: 'out' } }, to: { node: 'n31', port: { kind: 'type', port: 'd30' } } });
  });
  assert.ok(analysis.errors.some((e) => e.at.kind === 'wire' && e.at.wire === 'bad'), JSON.stringify(analysis.errors));
});

test('labels write statements as the board does: ∀ for a Prop Π, no implicit arguments', () => {
  const m = reflMachine();
  const e = elaborateMachine(core, m);
  const n = variable('n');
  assert.equal(e.metas.show(pi(n, nat, eq(n, n))), '∀ n : Nat, n = n');
  const A = variable('A');
  assert.equal(e.metas.show(pi(A, Type, A)), '(A : Type) → A');
  assert.equal(e.metas.show(e.definition!.body), 'a ↦ b ↦ same a');
});

test('labels write an unknown type as ?, whatever it may depend on', () => {
  const e = elaborateMachine(core, reflMachine());
  const n = e.metas.local('n', nat);
  const unknown = e.metas.fresh([]);
  assert.equal(e.metas.show(app(unknown, n)), '?');
  assert.equal(e.metas.show(pi(n, nat, app(unknown, n))), 'Nat → ?');
});

test('a chain of blocks that doubles its value stops with an error before it grows large', () => {
  for (const [name, args, first] of [['And', [0, 1], { kind: 'sort', level: 0 }], ['And.intro', [2, 3], { kind: 'const', name: 'True.intro' }]] as const) {
    const nodes: Node[] = [{ kind: 'machine', id: 'm', ports: [] }, { ...first, id: 'a0', zone: 'm' }];
    const wires: Machine['wires'] = [];
    // Large enough that walking the last value would not finish.
    for (let i = 1; i <= 60; i++) {
      nodes.push({ kind: 'const', name, id: `a${i}`, zone: 'm' });
      for (const index of args) wires.push({ id: `w${i}-${index}`, from: { node: `a${i - 1}`, port: { kind: 'out' } }, to: { node: `a${i}`, port: { kind: 'arg', index } } });
    }
    const e = elaborateMachine(core, { name: 'doubling', nodes, wires });
    assert.ok(e.errors.some((x) => x.message === 'This value is too large'), name);
  }
});
