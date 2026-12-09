import assert from 'node:assert/strict';
import fastTest from 'node:test';
import { parseNoInfer } from '../campaign/no-infer.mjs';
import type { DeclaredType, Level } from '../campaign/schema.mjs';
import { leanAccepts } from '../core/lean-batch.ts';
import { runLean } from '../core/run-lean.ts';
import { app, constant, lam, variable } from '../core/terms.ts';
import { nightlyTest as test } from '../test-support/nightly.ts';
import { addBlock, addWire, fresh, removeNode, removeWire, syncArms } from './edit.ts';
import { rootOf } from './graph.ts';
import type { ConstNode, End, Machine, Outlet, Socket, Workspace } from './graph.ts';
import { Shift } from './level.ts';
import { elaborateWorkspace } from './workspace.ts';
import type { WorkspaceResult } from './workspace.ts';

const level = (id: string, statement: string, solution: string): Level =>
  ({ id, title: id, kind: 'def', statement, solution, allows: { constants: [] } });

function machines(levels: Level[], { types, edit, prepare }: {
  types?: DeclaredType[];
  edit?: (workspace: Workspace) => void;
  prepare?: (shift: Shift) => void;
} = {}) {
  const shift = new Shift({ id: 'agreement', title: 'Agreement', intro: '', levels, types });
  prepare?.(shift);
  const ws = { types, machines: levels.map((_, i) => shift.machine(i, { solution: true })) };
  edit?.(ws);
  return elaborateWorkspace(ws);
}

function exportsToLean(a: WorkspaceResult) {
  for (const { analysis, verdict } of a.machines) {
    assert.deepEqual(verdict.errors, [], analysis.name);
    assert.ok(verdict.definition && verdict.lean, analysis.name);
  }
  leanAccepts(a.lean, { warnings: true });
}

function wire(m: Machine, from: End<Outlet>, node: string, port: Socket) {
  const result = addWire(m, from, { node, port });
  assert.ok(typeof result !== 'string', String(result));
}

const out = (node: string): End<Outlet> => ({ node, port: { kind: 'out' } });
const arg = (index: number): Socket => ({ kind: 'arg', index });
const named = (m: Machine, name: string) =>
  m.nodes.find((n): n is ConstNode => n.kind === 'const' && n.name === name)!;
function rejected(a: WorkspaceResult, message: RegExp) {
  const { verdict } = a.machines.at(-1)!;
  assert.equal(verdict.definition, undefined);
  assert.equal(verdict.lean, undefined);
  assert.match(verdict.errors.filter(e => !e.gap).map(e => e.message).join('\n'), message);
}

const underTrue = (t: string) => `And.left (And.intro True.intro (Eq.refl (${t})))`;

test('export preserves a constructor parameter erased from its field type', () => {
  const types = [{ name: 'Tag', signature: '(n : Nat) : Type',
    constructors: { mk: '(x : (fun (_ : Nat) => Nat) n) : Tag n' } }];
  exportsToLean(machines([level('phantom', ': True', underTrue('Tag.mk (n := Nat.zero) Nat.zero'))], { types }));
});

test('export quotes keyword constructor arguments', () => {
  const types = [{ name: 'Tag', signature: '(theorem : Type) : Type', constructors: { mk: ': Tag theorem' } }];
  exportsToLean(machines([level('kw', ': True', underTrue('Tag.mk (theorem := Nat)'))], { types }));
});

test('export preserves a List.nil carrier learned outside the exported expression', () => {
  exportsToLean(machines([level('lostCarrier', '(h : List Nat) : True', underTrue('List.nil'))], {
    edit({ machines: [m] }) {
      const root = rootOf(m)!;
      const [eq] = addBlock(m, { kind: 'const', name: 'Eq' }, root.id);
      wire(m, { node: root.id, port: { kind: 'port', port: root.ports[0].id } }, eq, arg(1));
      wire(m, out(named(m, 'List.nil').id), eq, arg(2));
    },
  }));
});

test('a partly ambiguous product can be used as an equality operand', () => {
  const pair = 'Prod.mk List.nil 0';
  exportsToLean(machines([level('pairEq', `: ${pair} = ${pair}`, `Eq.refl (${pair})`)], {
    edit({ machines: [m] }) {
      const [nat] = addBlock(m, { kind: 'const', name: 'Nat' }, rootOf(m)!.id);
      for (const n of m.nodes.filter(n => n.kind === 'const' && n.name === 'List.nil')) wire(m, out(nat), n.id, arg(0));
    },
  }));
});

test('the reserved root qualifier is not a declaration name', () => {
  const a = machines([level('machine', ': Nat', '0')], { edit: ({ machines: [m] }) => { m.name = '_root_'; } });
  rejected(a, /not a valid name/);
  assert.equal(a.rejectedLean, undefined);
});

test('an earlier machine cannot shadow the generated match helper', () => {
  const a = machines([level('id', ': Nat', '0'), level('capture', '(w : Nat) (m : Nat) : m = m', `match m with
    | Nat.zero => Eq.refl m
    | Nat.succ k => match w with
      | Nat.zero => Eq.refl m
      | Nat.succ y => capture y m`)], {
    prepare(shift) {
      const d = shift.defs[1], m = d.docks[1].v, nat = constant('Nat');
      assert.equal(d.body.tag, 'match');
      Object.assign(d.body, { motive: lam(variable('i'), nat, app(constant('Eq'), nat, m, m)) });
    },
  });
  exportsToLean(a);
  assert.match(a.lean, /_root_\.id m/);
});

const leDocks = '(n : Nat) (m : Nat) (h : n ≤ m)';
const leMatch = (z: string, s: string) => `match h with | Nat.le.refl => ${z} | Nat.le.step k h2 => ${s}`;

test('Nat.le Match prints its implicit predecessor field as a pattern', () => {
  exportsToLean(machines([level('leProp', `${leDocks} : True`, leMatch('True.intro', 'True.intro'))]));
});

function rejectLeData(zero: string) {
  const a = machines([level('leData', `${leDocks} : Nat`, leMatch(zero, '1'))]);
  assert.equal(a.draftLean, undefined);
  rejected(a, /eliminate into Prop/);
}

test('Nat.le Match cannot eliminate into data', () => rejectLeData('0'));
test('an incomplete Nat.le Match cannot eliminate into data', () => rejectLeData('_'));

test('a declared constructor cannot take the generated recursor name', () => {
  const types = [{ name: 'R', signature: ': Type', constructors: { rec: ': R' } }];
  assert.throws(() => machines([level('makeR', ': R', 'R.rec')], { types }), /generated recursor/);
});

const alias = level('Alias', ': Type', 'Nat');
test('fixed Nat addition elaborates with an alias operand, even in a draft', () => {
  const levels = [alias, level('plusAlias', '(x : Alias) (y : Nat) : Nat', 'x + y')];
  exportsToLean(machines(levels));
  const draft = machines(levels, { edit({ machines: [, m] }) {
    const n = named(m, 'Nat.add');
    const w = m.wires.find(w => w.to.node === n.id && w.to.port.kind === 'arg' && w.to.port.index === 1)!;
    assert.equal(removeWire(m, w.id), undefined);
  } });
  const { verdict } = draft.machines[1];
  assert.equal(verdict.definition, undefined);
  assert.ok(verdict.errors.length && verdict.errors.every(e => e.gap));
  assert.equal(draft.rejectedLean, undefined);
  assert.ok(draft.draftLean);
  assert.match(draft.draftLean, /sorry/);
  leanAccepts(draft.draftLean, { warnings: true });
});

test('a numeral retains its Nat type when returned at an alias type', () => {
  exportsToLean(machines([alias, level('oneAlias', ': Alias', '1')]));
});

for (const [id, solution] of [['arrowSort', 'Type → Nat'], ['piSort', '∀ (A : Type), A']]) {
  test(`${id} includes the domain universe`, () => {
    exportsToLean(machines([level(id, ': Type', solution)], { edit({ machines: [m] }) {
      const w = m.wires.find(w => w.to.node === rootOf(m)!.id && w.to.port.kind === 'resultType')!;
      const sort = m.nodes.find(n => n.id === w.from.node);
      assert.equal(sort?.kind, 'sort');
      sort.level = 2;
    } }));
  });
}

test('import preserves the binder annotation of an applied lambda', () => {
  rejected(machines([level('bad', ': Nat', '(fun (b : Bool) => 0) Nat.zero')]), /Bool/);
});

test('an imported applied lambda uses its annotation to infer List.nil', () => {
  exportsToLean(machines([level('nilArg', ': Nat', '(fun (xs : List Nat) => 0) List.nil')]));
});

test('Build applies a lambda with wired binder annotations', () => {
  const applyLambda = (fn: string, ...args: string[]) => machines([level('applyLambda', ': Nat', fn)], {
    edit({ machines: [m] }) {
      const root = rootOf(m)!;
      const fn = m.nodes.find(n => n.kind === 'lambda')!;
      const [build] = addBlock(m, { kind: 'build' }, root.id);
      wire(m, out(fn.id), build, { kind: 'fn' });
      args.forEach((name, i) => wire(m, out(addBlock(m, { kind: 'const', name }, root.id)[0]), build, arg(i)));
      wire(m, out(build), root.id, { kind: 'result' });
    },
  });
  rejected(applyLambda('fun (b : Bool) => 0', 'Nat.zero'), /Bool/);
  exportsToLean(applyLambda('fun (xs : List Nat) => 0', 'List.nil'));
  exportsToLean(applyLambda('fun (A : Type) (x : A) => 0', 'Nat', 'Nat.zero'));
});

test('dependent pattern inference renames the synthesized binder domains', () => {
  exportsToLean(machines([
    level('use', '(F : ∀ (A : Type), A → Type) (A : Type) (a : A) (x : F A a) : Nat', '0'),
    level('patternDep', '(G : ∀ (A : Type), A → Type) (A : Type) (a : A) (x : G A a) : Nat', 'use _ A a x'),
  ]));
});

for (const [id, arg] of [['natBeta', '((fun (x : Nat) => x) k)'], ['natAddZero', '(Nat.add k 0)']]) {
  test(`structural recursion recognizes ${arg} as the smaller field`, () => {
    exportsToLean(machines([level(id, '(n : Nat) : Nat', `match n with
      | Nat.zero => 0 | Nat.succ k => ${id} ${arg}`)]));
  });
}

const stepIx = { name: 'StepIx', signature: ': Nat → Type', constructors: {
  stop: '(k : Nat) : StepIx k', bump: '(k : Nat) (child : StepIx (Nat.succ k)) : StepIx k',
} };
const oneIx = { name: 'OneIx', signature: ': Nat → Type', constructors: {
  stop: ': OneIx 0', bump: '(child : OneIx 0) : OneIx 0',
} };

test('Self cannot decrease an argument whose declared index is computed or fixed', () => {
  const computed = machines([level('indexNonVarRec', '(n : Nat) (v : StepIx (Nat.succ n)) : Nat',
    'match v with | StepIx.stop _ => 0 | StepIx.bump k child => indexNonVarRec k child')], { types: [stepIx] });
  const fixed = machines([level('indexFixedRec', '(v : OneIx 0) : Nat',
    'match v with | OneIx.stop => 0 | OneIx.bump child => indexFixedRec child')], { types: [oneIx], edit({ machines: [m] }) {
    const match = m.nodes.find(n => n.kind === 'match')!;
    const [zero] = addBlock(m, { kind: 'const', name: '0' }, rootOf(m)!.id);
    wire(m, out(zero), match.id, { kind: 'index', index: 0 });
  } });
  for (const a of [computed, fixed]) rejected(a, /distinct variable indices/);
});

test('Self can decrease a variable-index argument, or another argument instead', () => {
  exportsToLean(machines([level('varRec', '(n : Nat) (v : StepIx n) : Nat',
    'match v with | StepIx.stop _ => 0 | StepIx.bump k child => varRec (Nat.succ k) child')], { types: [stepIx] }));
  exportsToLean(machines([level('otherRec', '(v : OneIx 0) (n : Nat) : Nat', `match v with
    | OneIx.stop => 0 | OneIx.bump child => match n with
      | Nat.zero => 0 | Nat.succ k => otherRec child k`)], { types: [oneIx] }));
});

test('a neutral proof of True computes like True.intro in a match', () => {
  exportsToLean(machines([
    level('proofMatch', '(h : True) : Nat', 'match h with | True.intro => 0'),
    level('proofMatchZero', '(h : True) : proofMatch h = 0', 'Eq.refl 0'),
  ]));
});

test('prelude structures have definitional eta', () => {
  exportsToLean(machines([
    level('etaUnit', '(u : Unit) : Unit.unit = u', 'Eq.refl u'),
    level('etaProd', '(p : Nat × Nat) : Prod.mk (Prod.fst p) (Prod.snd p) = p', 'Eq.refl p'),
  ]));
});

test('a saturated recursive function field gives a structurally smaller value', () => {
  const types = [{ name: 'Bough', signature: ': Type', constructors: { endp: ': Bough', fork: '(f : Nat → Bough) : Bough' } }];
  exportsToLean(machines([level('descend', '(b : Bough) : Nat',
    'match b with | Bough.endp => 0 | Bough.fork f => descend (f 0)')], { types }));
});

test('eta conversion can infer an argument in the expanded side', () => {
  exportsToLean(machines([level('etaHole', '(F : Nat → Nat → Nat) : F Nat.zero = F Nat.zero',
    'Eq.refl (fun (n : Nat) => F _ n)')]));
});

test('a predicate metavariable can take the rigid head at a shared witness', () => {
  exportsToLean(machines([level('existsHO', '(P : Nat → Prop) (h : P Nat.zero) : True',
    'And.left (And.intro True.intro (Exists.intro Nat.zero h))')]));
});

test('motive inference abstracts discriminants inside a nested match', () => {
  exportsToLean(machines([level('nestedMotive',
    '(P : Nat → Type) (b : Bool) (x : P 0) (y : P 1) : P (match b with | Bool.false => 0 | Bool.true => 1)',
    'match b with | Bool.false => x | Bool.true => y')]));
});

const flag = { name: 'Flag', signature: ': Nat → Type', constructors: { low: ': Flag Nat.zero', high: ': Flag (Nat.succ Nat.zero)' } };

for (const [id, statement, solution, types] of [
  ['impossibleEq', '(h : 0 = 1) : Nat', 'nomatch h'],
  ['impossibleSucc', '(n : Nat) (h : Nat.succ n = 0) : Nat', 'nomatch h'],
  ['impossibleCycle', '(n : Nat) (h : Nat.succ n = n) : Nat', 'nomatch h'],
  ['flagOnly', '(v : Flag 0) : Nat', 'match v with | Flag.low => 0', [flag]],
  ['flagHigh', '(v : Flag 1) : Nat', 'match v with | Flag.high => 1', [flag]],
] satisfies [string, string, string, DeclaredType[]?][]) {
  test(`${id}: a constructor whose indices cannot match needs no arm`, () => {
    exportsToLean(machines([level(id, statement, solution)], { types }));
  });
}

test('editing a Match neither requires impossible arms nor discards their work', () => {
  const a = machines([level('fixedFlag', '(v : Flag 0) : Nat', 'match v with | Flag.low => 0')], {
    types: [flag],
    edit(ws) {
      const [m] = ws.machines;
      const sync = () => {
        const result = elaborateWorkspace(ws);
        return syncArms(result.core, m, result.machines[0].analysis);
      };
      assert.equal(sync(), false, 'do not create Flag.high');
      const low = m.nodes.find((n) => n.kind === 'arm')!;
      assert.equal(low.kind, 'arm');
      const high = { ...low, id: fresh(m, 'n'), ctor: 'Flag.high' };
      m.nodes.push(high);
      assert.equal(sync(), true, 'remove an empty impossible arm');
      assert.ok(!m.nodes.includes(high));
      m.nodes.push(high);
      const [one] = addBlock(m, { kind: 'const', name: '1' }, high.id);
      wire(m, out(one), high.id, { kind: 'result' });
      assert.equal(sync(), false, 'keep work in an impossible arm');
    },
  });
  exportsToLean(a);
  assert.doesNotMatch(a.lean, /\| Flag\.high/);
});

test('a constructor that can match its indices still needs an arm', () => {
  const examples: [string, string, DeclaredType[]?][] = [
    ['(a b : Nat) (h : a = b) : Nat', 'nomatch h'],
    ['(n : Nat) (v : Flag n) : Nat', 'match v with | Flag.low => 0', [flag]],
    ['(n : Nat) (h : Nat.succ n = Nat.succ 0) : Nat', 'nomatch h'],
  ];
  for (const [statement, solution, types] of examples) rejected(machines([level('open', statement, solution)], { types }), /Missing arm/);
});

test('a machine may be renamed to a prelude constant', () => {
  const a = machines([level('machine', ': Nat', '0')], { edit: ({ machines: [m] }) => { m.name = 'Bool'; } });
  exportsToLean(a);
  assert.match(a.lean, /def Bool : Nat/);
});

test('a prelude constructor stays reachable beside a machine named like its family', () => {
  const a = machines([
    level('Bool', ': Nat', '0'),
    level('pick', ': Nat', 'match Bool.true with | Bool.false => Bool | Bool.true => 1'),
  ]);
  exportsToLean(a);
  assert.match(a.lean, /_root_\.Bool\.true/);
  assert.match(a.lean, /_root_\.Bool\.false => Bool/);
});

const eqArm = 'match h with\n| Eq.refl _ => ';
for (const row of [
  level('computedEq', '(a b : Nat) (h : Nat.succ a = Nat.succ b) : a = b', `${eqArm}Eq.refl a`),
  level('computedDeep', '(P : Nat → Type) (a b : Nat) (h : Nat.succ (Nat.succ a) = Nat.succ (Nat.succ b)) (x : P b) : P a', `${eqArm}x`),
]) {
  test(`${row.id}: Match refines equations between constructor applications`, () => {
    exportsToLean(machines([row]));
  });
}

test('nested matches on equations carry their refinements through, whatever the wire order', () => {
  const solution = `${eqArm}\n  (match h2 with\n  | Eq.refl _ => x)`;
  const statement = '(P : Nat → Type) (a b c : Nat) (h : a = b) (h2 : b = c) (x : P c) : P a';
  exportsToLean(machines([level('nestedEq', statement, solution)]));
  exportsToLean(machines([level('nestedEqShuffled', statement, solution)], {
    edit({ machines: [m] }) { m.wires.reverse(); m.nodes.reverse(); },
  }));
});

test('a Match index wired to a term that only reduces to the written one is the discriminant', () => {
  exportsToLean(machines([level('eqWired', '(P : Nat → Type) (a b : Nat) (h : a = Nat.add b 0) (x : P b) : P a', `${eqArm}x`)], {
    edit({ machines: [m] }) {
      const root = rootOf(m)!;
      const match = m.nodes.find(n => n.kind === 'match')!;
      const dock = root.ports.find(d => d.name === 'b')!;
      wire(m, { node: root.id, port: { kind: 'port', port: dock.id } }, match.id, { kind: 'index', index: 0 });
    },
  }));
});

// The index is known before the wire is checked in the second row, so the
// wired `b` does not become the discriminant.
fastTest('Match on `a = t`, t not a variable, exports `a` as a discriminant', () => {
  const inner = machines([level('eqField', '(P : Nat → Type) (a b : Nat) (w : a = Nat.add b 0 ∧ True) (x : P b) : P a',
    'match w with\n| And.intro h _ =>\n  (match h with\n  | Eq.refl _ => x)')], {
    edit({ machines: [m] }) {
      const root = rootOf(m)!;
      const match = m.nodes.find(n => n.kind === 'match' && n.zone !== root.id)!;
      const dock = root.ports.find(d => d.name === 'b')!;
      wire(m, { node: root.id, port: { kind: 'port', port: dock.id } }, match.id, { kind: 'index', index: 0 });
    },
  });
  exportsToLean(inner);
  for (const [id, statement] of [
    ['eqComputed', '(P : Nat → Type) (a b : Nat) (h : a = Nat.add b 0) (x : P b) : P a'],
    ['eqInGoal', '(Q : Nat → Nat → Type) (a b : Nat) (h : a = Nat.add b 0) (x : Q a a) : Q a (Nat.add b 0)'],
  ]) exportsToLean(machines([level(id, statement, `${eqArm}x`)]));
});

const natHyp = 'match n with\n| Nat.zero => x\n| Nat.succ _ => x';
for (const row of [
  level('natHyp', '(P : Nat → Type) (n : Nat) (x : P n) : P n', natHyp),
  level('natHypNested', '(P : Nat → Type) (n : Nat) (x : P n) (b : Bool) : P n',
    `match b with\n| Bool.false => x\n| Bool.true =>\n  (${natHyp.replaceAll('\n', '\n  ')})`),
]) {
  test(`${row.id}: Match generalizes dependent hypotheses`, () => {
    exportsToLean(machines([row]));
  });
}

const lateCount = [
  level('later', '(A : Type) (B : Type) (x : A → B) : A → B', 'x'),
  level('lateCount', '(f : Nat → Nat → Nat) : Nat', 'later _ _ f 1 2'),
];

test('import sends the result type’s arguments to Build', () => {
  exportsToLean(machines(lateCount));
});

test('a Build counts every Π of a machine’s result type once its inputs are wired', () => {
  exportsToLean(machines(lateCount, { edit({ machines: [, m] }) {
    const later = named(m, 'later');
    // Legacy calls inferred the socket count from the entire signature.
    delete later.applyCount;
    later.blueprint = { abstract: [{ socket: arg(3), name: 'a' }] };
  } }));
});

test('a λ inside a call learns its binder type from a later input and rebuilds its Build', () => {
  exportsToLean(machines([
    level('apply', '(A : Type) (f : A → Nat) (a : A) : Nat', 'f a'),
    level('delayedLambda', '(a : Nat → Nat) : Nat', 'apply _ (fun f => f Nat.zero) a'),
  ]));
});

test('a capped arrow input takes a binder of an inferred sort', () => {
  exportsToLean(machines([level('arrowCap', ': Prop → Prop', 'False → True')], {
    edit({ machines: [m] }) {
      const root = rootOf(m)!;
      const arrow = m.nodes.find(n => n.kind === 'arrow' && m.wires.some(w => w.from.node === n.id && w.to.node === root.id && w.to.port.kind === 'result'))!;
      assert.equal(arrow.kind, 'arrow');
      assert.equal(removeNode(m, named(m, 'False').id), undefined);
      arrow.blueprint = { abstract: [{ socket: { kind: 'domain' }, name: 'p' }] };
    },
  }));
});

test('a partly applied blueprint reduces across a hole made outside it', () => {
  exportsToLean(machines([
    level('family', '(A : Type) (n : Nat) : Type', 'A'),
    level('use', '(F : Nat → Type) (x : F 0) : Nat', '0'),
    level('blueprintBeta', '(x : Nat) : Nat', 'use (family _) x'),
  ]));
});

const erasedIndex = [
  level('erase', '(n : Nat) : Type', 'Nat'),
  level('pick', '(n : Nat) (x : erase n) : Nat', 'n'),
  level('erasedIndex', '(x : erase 0) : Nat', 'pick 1 x'),
];

test('a wired input beats inference through a family that erases its argument', () => {
  exportsToLean(machines(erasedIndex));
});

test('noInfer preserves the wire through a family that erases its argument', () => {
  exportsToLean(machines(erasedIndex, { edit: ws => { ws.noInfer = { erasedIndex: parseNoInfer(['pick 0']) }; } }));
});

test('a wired value of the wrong List type is not accepted', () => {
  rejected(machines([level('pick', '(n : Nat) (x : List Nat) : Nat', 'n'), level('b', '(x : List Bool) : Nat', 'pick 1 x')]), /Nat.*Bool/);
});

test('a value from outside a Match arm is printed with the arm’s refinement', () => {
  const a = machines([level('symm', '(a b : Nat) (h : a = b) : b = a', `${eqArm}Eq.refl b`)]);
  exportsToLean(a);
  assert.match(a.lean, /Eq\.refl _ => Eq\.refl a/);
});

test('Lean rejects the mismatched proof in the exported candidate', () => {
  const a = machines([
    level('add', '(m n : Nat) : Nat', 'match n with | Nat.zero => m | Nat.succ k => Nat.succ (add m k)'),
    level('addZero', '(n : Nat) : add 0 n = n', `match n with
      | Nat.zero => Eq.refl (Nat.succ Nat.zero)
      | Nat.succ k => congrArg (fun (x : Nat) => Nat.succ x) (addZero k)`),
  ]);
  rejected(a, /wire carries \+1 0/);
  assert.ok(a.rejectedLean);
  assert.match(a.rejectedLean, /def add /);
  const run = runLean(a.rejectedLean);
  assert.ifError(run.error);
  assert.equal(run.status, 1);
  assert.match(run.stdout, /type mismatch/i);
});

test('export blanks a field that a second indexed argument already fixes', () => {
  const types = [{ name: 'Vec', signature: '(α : Type) : Nat → Type', constructors: {
    nil: ': Vec α 0', cons: '(n : Nat) (x : α) (xs : Vec α n) : Vec α (n + 1)' } }];
  const zip = level('zip', '(α β : Type) (n : Nat) (xs : Vec α n) (ys : Vec β n) : Vec (α × β) n',
    'match xs with\n  | Vec.nil => Vec.nil\n  | Vec.cons k x t =>\n    match ys with\n    | Vec.cons j y u => Vec.cons k (Prod.mk x y) (zip α β k t u)');
  const a = machines([zip], { types });
  exportsToLean(a);
  assert.match(a.lean, /Vec\.cons _ y u/);
});
