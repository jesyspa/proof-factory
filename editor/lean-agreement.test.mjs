import assert from 'node:assert/strict';
import test from 'node:test';
import { parseNoInfer } from '../campaign/no-infer.mjs';
import { leanAccepts } from '../core/run-lean.mjs';
import { app, constant, lam, variable } from '../core/terms.mjs';
import { analyzeWorkspace } from './analyze.mjs';
import { Chapter } from './level.mjs';
import { addWire, emptyWorkspace, placeNode, renameFloor, rootOf, toggleAbstract, toggleBlueprint } from './model.mjs';

const level = (id, statement, solution) => ({ id, statement, solution, allows: { constants: [] } });
function machines(levels, { types, edit, prepare } = {}) {
  const chapter = new Chapter({ levels, types });
  prepare?.(chapter);
  const ws = { ...emptyWorkspace(), types, floors: levels.map((_, i) => chapter.floor(i, { solution: true })) };
  edit?.(ws);
  return analyzeWorkspace(ws);
}
function exportsToLean(a) {
  for (const f of a.floors) assert.equal(f.status, 'complete', JSON.stringify([f.errors, f.wireErrors, f.nodeErrors]));
  leanAccepts(a.lean, { warnings: true });
}

const underTrue = (t) => `And.left (And.intro True.intro (Eq.refl (${t})))`;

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
    edit(ws) {
      const f = ws.floors[0], root = rootOf(f);
      const eq = placeNode(f, { kind: 'const', name: 'Eq' }, 0, 0, 0, root.id);
      const nil = f.nodes.find(n => n.name === 'List.nil');
      addWire(f, { node: root.id, port: `dock:${root.docks[0].id}` }, { node: eq.id, port: 'arg:1' });
      addWire(f, { node: nil.id, port: 'out' }, { node: eq.id, port: 'arg:2' });
    },
  }));
});

test('a partly ambiguous product can be used as an equality operand', () => {
  const pair = 'Prod.mk List.nil 0';
  exportsToLean(machines([level('pairEq', `: ${pair} = ${pair}`, `Eq.refl (${pair})`)], {
    edit(ws) {
      const f = ws.floors[0], root = rootOf(f);
      const nat = placeNode(f, { kind: 'const', name: 'Nat' }, 0, 0, 0, root.id);
      for (const n of f.nodes.filter(n => n.name === 'List.nil')) {
        addWire(f, { node: nat.id, port: 'out' }, { node: n.id, port: 'arg:0' });
      }
    },
  }));
});

test('the reserved root qualifier is not a declaration name', () => {
  const a = machines([level('machine', ': Nat', '0')], { edit: (ws) => renameFloor(ws, 0, '_root_') });
  assert.equal(a.floors[0].status, 'error');
  assert.match(a.floors[0].errors.join('\n'), /not a valid name/);
  assert.equal(a.rejectedLean, undefined);
});

test('an earlier floor cannot shadow the generated match helper', () => {
  exportsToLean(machines([level('id', ': Nat', '0'), level('capture', '(w : Nat) (m : Nat) : m = m', `match m with
    | Nat.zero => Eq.refl m
    | Nat.succ k => match w with
      | Nat.zero => Eq.refl m
      | Nat.succ y => capture y m`)], {
    prepare(chapter) {
      const d = chapter.defs[1], m = d.docks[1].v, nat = constant('Nat');
      d.body.motive = lam(variable('i'), nat, app(constant('Eq'), nat, m, m));
    },
  }));
});

const leDocks = '(n : Nat) (m : Nat) (h : n ≤ m)';
const leMatch = (z, s) => `match h with | Nat.le.refl => ${z} | Nat.le.step k h2 => ${s}`;

test('Nat.le Match prints its implicit predecessor field as a pattern', () => {
  exportsToLean(machines([level('leProp', `${leDocks} : True`, leMatch('True.intro', 'True.intro'))]));
});

test('Nat.le Match cannot eliminate into data, even in a draft', () => {
  for (const zero of ['0', '_']) {
    const a = machines([level('leData', `${leDocks} : Nat`, leMatch(zero, '1'))]);
    const f = a.floors[0];
    assert.equal(f.status, 'error');
    assert.match([...f.errors, ...Object.values(f.nodeErrors), ...Object.values(f.wireErrors)].join('\n'), /only eliminate into Prop/);
    assert.equal(f.lean, undefined);
  }
});

test('a declared constructor cannot take the generated recursor name', () => {
  const types = [{ name: 'R', signature: ': Type', constructors: { rec: ': R' } }];
  assert.throws(() => machines([level('makeR', ': R', 'R.rec')], { types }), /generated recursor/);
});

const alias = level('Alias', ': Type', 'Nat');
test('fixed Nat addition elaborates with an alias operand, even in a draft', () => {
  const levels = [alias, level('plusAlias', '(x : Alias) (y : Nat) : Nat', 'x + y')];
  exportsToLean(machines(levels));
  const draft = machines(levels, { edit(ws) {
    const f = ws.floors[1], n = f.nodes.find(n => n.name === 'Nat.add');
    f.wires = f.wires.filter(w => w.to.node !== n.id || w.to.port !== 'arg:1');
  } });
  assert.equal(draft.floors[1].status, 'unfinished');
  assert.match(draft.lean, /sorry/);
  leanAccepts(draft.lean, { warnings: true });
});

test('a numeral retains its Nat type when returned at an alias type', () => {
  exportsToLean(machines([alias, level('oneAlias', ': Alias', '1')]));
});

for (const [id, solution] of [['arrowSort', 'Type → Nat'], ['piSort', '∀ (A : Type), A']]) {
  test(`${id} includes the domain universe`, () => {
    exportsToLean(machines([level(id, ': Type', solution)], { edit(ws) {
      const f = ws.floors[0], root = rootOf(f);
      const w = f.wires.find(w => w.to.node === root.id && w.to.port === 'resultType');
      f.nodes.find(n => n.id === w.from.node).sort = 2;
    } }));
  });
}

test('an applied lambda uses its wired binder annotation', () => {
  const bad = machines([level('bad', ': Nat', '(fun (b : Bool) => 0) Nat.zero')]);
  assert.equal(bad.floors[0].status, 'error');
  exportsToLean(machines([level('nilArg', ': Nat', '(fun (xs : List Nat) => 0) List.nil')]));
  exportsToLean(machines([level('depArg', ': Nat', '(fun (A : Type) (x : A) => 0) Nat Nat.zero')]));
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
    'match v with | OneIx.stop => 0 | OneIx.bump child => indexFixedRec child')], { types: [oneIx], edit(ws) {
    const f = ws.floors[0], m = f.nodes.find(n => n.kind === 'match');
    const zero = placeNode(f, { kind: 'const', name: '0' }, 0, 0, 0, rootOf(f).id);
    addWire(f, { node: zero.id, port: 'out' }, { node: m.id, port: 'index:0' });
  } });
  for (const a of [computed, fixed]) {
    const f = a.floors[0];
    assert.equal(f.status, 'error');
    assert.match([...f.errors, ...Object.values(f.nodeErrors)].join('\n'), /distinct variable indices/);
  }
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

test('a constructor whose indices cannot match is left out, as in Lean, including every arm', () => {
  exportsToLean(machines([level('impossibleEq', '(h : 0 = 1) : Nat', 'nomatch h')]));
  exportsToLean(machines([level('impossibleSucc', '(n : Nat) (h : Nat.succ n = 0) : Nat', 'nomatch h')]));
  exportsToLean(machines([level('impossibleCycle', '(n : Nat) (h : Nat.succ n = n) : Nat', 'nomatch h')]));
  exportsToLean(machines([level('flagOnly', '(v : Flag 0) : Nat', 'match v with | Flag.low => 0')], { types: [flag] }));
  exportsToLean(machines([level('flagHigh', '(v : Flag 1) : Nat', 'match v with | Flag.high => 1')], { types: [flag] }));
});

test('a constructor that can match its indices still needs an arm', () => {
  for (const [statement, solution, types] of [
    ['(a b : Nat) (h : a = b) : Nat', 'nomatch h'],
    ['(n : Nat) (v : Flag n) : Nat', 'match v with | Flag.low => 0', [flag]],
    ['(n : Nat) (h : Nat.succ n = Nat.succ 0) : Nat', 'nomatch h'],
  ]) {
    const f = machines([level('open', statement, solution)], { types }).floors[0];
    assert.equal(f.status, 'error');
    assert.match([...f.errors, ...Object.values(f.nodeErrors)].join('\n'), /Missing arm/);
  }
});

test('a machine may be renamed to a prelude constant', () => {
  const a = machines([level('machine', ': Nat', '0')], { edit: (ws) => renameFloor(ws, 0, 'Bool') });
  exportsToLean(a);
  assert.match(a.lean, /def Bool : Nat/);
});

test('a prelude constructor stays reachable beside a machine named like its family', () => {
  const a = machines([level('Bool', ': Nat', '0'), level('pick', ': Nat', 'match Bool.true with | Bool.false => 0 | Bool.true => 1')]);
  exportsToLean(a);
  assert.match(a.lean, /_root_\.Bool\.true/);
});

const eqArm = 'match h with\n| Eq.refl _ => ';
test('a match on an equation between constructor applications solves them, as in Lean', () => {
  exportsToLean(machines([level('computedEq', '(a b : Nat) (h : Nat.succ a = Nat.succ b) : a = b', `${eqArm}Eq.refl a`)]));
  exportsToLean(machines([level('computedDeep', '(P : Nat → Type) (a b : Nat) (h : Nat.succ (Nat.succ a) = Nat.succ (Nat.succ b)) (x : P b) : P a',
    `${eqArm}x`)]));
});

test('nested matches on equations carry their refinements through, whatever the wire order', () => {
  const solution = `${eqArm}\n  (match h2 with\n  | Eq.refl _ => x)`;
  const statement = '(P : Nat → Type) (a b c : Nat) (h : a = b) (h2 : b = c) (x : P c) : P a';
  exportsToLean(machines([level('nestedEq', statement, solution)]));
  exportsToLean(machines([level('nestedEqShuffled', statement, solution)], {
    edit(ws) { ws.floors[0].wires.reverse(); ws.floors[0].nodes.reverse(); },
  }));
});

test('a Match index wired to a term that only reduces to the written one is the discriminant', () => {
  exportsToLean(machines([level('eqWired', '(P : Nat → Type) (a b : Nat) (h : a = Nat.add b 0) (x : P b) : P a', `${eqArm}x`)], {
    edit(ws) {
      const f = ws.floors[0], root = rootOf(f);
      const match = f.nodes.find((n) => n.kind === 'match');
      const dock = root.docks.find((d) => d.name === 'b');
      addWire(f, { node: root.id, port: `dock:${dock.id}` }, { node: match.id, port: 'index:0' });
    },
  }));
});

test('a match on a variable generalizes the hypotheses that depend on it, as in Lean', () => {
  const statement = '(P : Nat → Type) (n : Nat) (x : P n) : P n';
  const solution = 'match n with\n| Nat.zero => x\n| Nat.succ _ => x';
  exportsToLean(machines([level('natHyp', statement, solution)]));
  exportsToLean(machines([level('natHypNested', '(P : Nat → Type) (n : Nat) (x : P n) (b : Bool) : P n',
    `match b with\n| Bool.false => x\n| Bool.true =>\n  (${solution.replaceAll('\n', '\n  ')})`)]));
});

test('a Build counts every Π of a machine\'s result type once its inputs are wired', () => {
  exportsToLean(machines([
    level('later', '(A : Type) (B : Type) (x : A → B) : A → B', 'x'),
    level('lateCount', '(f : Nat → Nat → Nat) : Nat', 'later _ _ f 1 2'),
  ]));
});

test('a λ inside a call learns its binder type from a later input and rebuilds its Build', () => {
  exportsToLean(machines([
    level('apply', '(A : Type) (f : A → Nat) (a : A) : Nat', 'f a'),
    level('delayedLambda', '(a : Nat → Nat) : Nat', 'apply _ (fun f => f Nat.zero) a'),
  ]));
});

test('a capped arrow input takes a binder of an inferred sort', () => {
  exportsToLean(machines([level('arrowCap', ': Prop → Prop', 'False → True')], {
    edit(ws) {
      const f = ws.floors[0], root = rootOf(f);
      const arrow = f.nodes.find(n => n.kind === 'arrow' && f.wires.some(w => w.from.node === n.id && w.to.node === root.id && w.to.port === 'result'));
      const displaced = f.wires.find(w => w.to.node === arrow.id && w.to.port === 'arg:0');
      f.nodes = f.nodes.filter(x => x.id !== displaced.from.node);
      f.wires = f.wires.filter(w => w !== displaced);
      toggleBlueprint(f, arrow.id);
      toggleAbstract(f, arrow.id, 'arg:0');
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

test('a wired input beats inference through a family that erases its argument', () => {
  const rows = [
    level('erase', '(n : Nat) : Type', 'Nat'),
    level('pick', '(n : Nat) (x : erase n) : Nat', 'n'),
    level('erasedIndex', '(x : erase 0) : Nat', 'pick 1 x'),
  ];
  exportsToLean(machines(rows));
  exportsToLean(machines(rows, { edit: (ws) => { ws.floors[2].noInfer = parseNoInfer(['pick 0']); } }));
  const bad = machines([level('pick', '(n : Nat) (x : List Nat) : Nat', 'n'), level('b', '(x : List Bool) : Nat', 'pick 1 x')]);
  assert.equal(bad.floors[1].status, 'error');
});
