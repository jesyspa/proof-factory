import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { inferable, parseNoInfer } from '../campaign/no-infer.mjs';
import { readChapter as load, readChapters } from '../campaign/read.mjs';
import { printInductive } from '../core/lean.ts';
import { leanAccepts } from '../core/run-lean.ts';
import { spine } from '../core/terms.ts';
import { Shift } from '../next/level.ts';
import { analyzeWorkspace } from './analyze.mjs';
import { importFloor } from './import.mjs';
import { applyJobHint, nextJobHint } from './job-hint.mjs';
import { Chapter } from './level.mjs';
import * as model from './model.mjs';
import { buildScene } from './scene.mjs';
import { themes } from './themes/index.mjs';

const chapters = readChapters().map((c) => new Chapter(c));
const { Implication: implication, Propositional: propositional, Predicate: predicate, Naturals: naturals, Lists: lists, Data: data } =
  Object.fromEntries(chapters.map((c) => [c.chapter.id, c]));

const containerZones = new Chapter(load('fixtures/zones.json'));
// An alternate proof that shares one polymorphic swap function between both directions.
const sharedSwap = new Chapter({ id: 'SharedSwap', levels: [{
  id: 'shared_swap', kind: 'theorem', statement: '(p q : Prop) : p ∧ q ↔ q ∧ p',
  allows: { constants: ['And.intro', 'And.left', 'And.right', 'Iff.intro'], build: true, lambda: true, blueprint: true },
  solution: '(fun (swap : ∀ (a b : Prop), a ∧ b → b ∧ a) => Iff.intro (fun h => swap p q h) (fun h => swap q p h)) (fun (a b : Prop) (h : a ∧ b) => And.intro (And.right h) (And.left h))',
}] });

test('both editors refuse a starting block naming a later job', () => {
  const data = load('implication.json');
  const level = data.levels[0];
  level.startingBlocks = [{ kind: 'const', name: data.levels[1].id, x: 0, y: 0 }];
  const unavailable = new RegExp(`Implication/${level.id}.*startingBlocks\\[0\\].*unavailable constant ${data.levels[1].id}`);
  assert.throws(() => new Chapter(data), unavailable);
  assert.throws(() => new Shift(data).validate(), unavailable);
});

test('both editors reject a malformed or already solved start', () => {
  const data = load('implication.json');
  const level = data.levels[0];
  for (const [start, error] of [
    [{ detached: 'not_an_input' }, /Implication\/first_delivery: start\.detached: Unknown name/],
    ['hp', /Implication\/first_delivery: start already solves the job/],
  ]) {
    level.start = start;
    assert.throws(() => new Chapter(data), error);
    assert.throws(() => new Shift(data).validate(), error);
  }
});

test('partial Match imports its arms and resumes Hint at the open result and Self socket', () => {
  const data = load('naturals.json');
  const i = data.levels.findIndex(({ id }) => id === 'add');
  data.levels[i].start = 'match n with | Nat.zero => _ | Nat.succ k => Nat.succ (add _ k)';
  const chapter = new Chapter(data), shift = new Shift(data);
  const workspace = chapter.workspace(i);
  const floor = workspace.floors.at(-1), machine = shift.machine(i);
  for (const board of [floor, machine]) {
    assert.deepEqual(board.nodes.filter(({ kind }) => kind === 'arm').map(({ ctor }) => ctor), ['Nat.zero', 'Nat.succ']);
    const self = board.nodes.find(({ kind }) => kind === 'self');
    assert.equal(board.wires.filter(({ to }) => to.node === self.id).length, 1);
  }
  assert.ok(!shift.solved(i, shift.check(i, machine)));
  const ref = chapter.hintFloor(i);
  for (let j = 0; j < 2; j++) {
    const step = nextJobHint(floor, ref, analyzeWorkspace(workspace).floors.at(-1));
    assert.equal(step.kind, 'wire');
    applyJobHint(floor, step);
  }
  assert.ok(chapter.solved(i, analyzeWorkspace(workspace)));
});

test("both editors refuse a noInfer entry that names no block input", () => {
  const data = load('implication.json');
  const level = data.levels[0];
  const docks = new Chapter(load('implication.json')).defs[0].docks.length;
  for (const [entry, error] of [
    ['Nat.nope 0', 'Nat.nope 0" names an unknown constant'],
    ['Nat.succ 1', 'past the block\'s 1 inputs'],
    [`Self ${docks}`, `past the block's ${docks} inputs`],
    ['Classical.em', 'is not "<block> <input index>"'],
    ['Build -1', 'is not "<block> <input index>"'],
  ]) {
    level.noInfer = [entry];
    const refused = new RegExp(`${error.replace(/[()<>"]/g, '.')}`);
    assert.throws(() => new Chapter(data), refused, entry);
    assert.throws(() => new Shift(data).validate(), refused, entry);
  }
  level.noInfer = ['Build 3', 'Self 0', 'congrArg 4'];
  assert.deepEqual(new Chapter(data).noInferRules[0], [
    { block: 'build', index: 3 }, { block: 'self', index: 0 }, { block: { const: 'congrArg' }, index: 4 }]);
});

test('noInfer rules leave only the listed input of the listed block uninferable', () => {
  const rules = parseNoInfer(['congrArg 4', 'Self 1', 'Build 0']);
  assert.deepEqual([
    inferable(rules, 'const', 'congrArg', 4), inferable(rules, 'const', 'congrArg', 3), inferable(rules, 'const', 'Eq.refl', 4),
    inferable(rules, 'self', undefined, 1), inferable(rules, 'self', undefined, 0),
    inferable(rules, 'build', undefined, 0), inferable(rules, 'match', undefined, 0),
  ], [false, true, true, false, true, false, true]);
});

test('container discovery preserves argument order and requires four explicit inputs', () => {
  const data = load('fixtures/zones.json');
  const i = data.levels.findIndex(({ id }) => id === 'map_crate');
  assert.deepEqual(new Chapter(data).zones[i].map, [
    { family: 'Crate', name: 'crate_map', first: false },
    { family: 'Option', name: 'option_map', first: true },
    { family: 'List', name: 'list_map', first: false },
  ]);
  const crateMap = data.levels.find(({ id }) => id === 'crate_map');
  crateMap.statement = '(α β : Type) (f : α → β) : Crate α → Crate β';
  crateMap.solution = 'fun box => Crate.mk (f (Crate.item box))';
  assert.throws(() => new Chapter(data), /ContainerZones\/map_crate.*crate_map must have four explicit inputs/);
});

test('a permitted container implementation brings its own reference dependencies', () => {
  const data = load('functors-monads.json');
  const chapter = new Chapter(data);
  const i = chapter.index.get('all_pairs');
  // The job uses List bind, not append; append is used by list_bind. Option
  // bind is permitted by the palette even though the reference does not use it.
  const expected = ['option_bind', 'append', 'list_bind'];
  assert.deepEqual(chapter.dependencies(i).map((j) => data.levels[j].id), expected);
  assert.deepEqual(new Shift(data).dependencies(i).map((j) => data.levels[j].id), expected);
});

test('Hints can finish the campaign floors from their starting layouts', () => {
  const workshop = readChapters('cub-fp-2026/').map((c) => new Chapter(c));
  for (const chapter of [...chapters, ...workshop, containerZones, sharedSwap]) for (const [i, job] of chapter.chapter.levels.entries()) {
    const workspace = chapter.workspace(i);
    const floor = workspace.floors.at(-1);
    const ref = chapter.hintFloor(i);
    if (!job.allows.lambda && !job.start) assert.ok(ref.nodes.every((n) => n.locked || n.kind !== 'lambda'), job.id);
    const starter = model.nodeMap(chapter.floor(i));
    // The shared swap uses a λ zone in place. Start with the palette's
    // blueprint and exercise Hint's switch rather than importing a plain zone.
    const root = model.rootOf(floor);
    const placed = chapter === sharedSwap
      ? model.placePaletteNode(floor, { kind: 'lambda', blueprint: true }, 160, 200, 0, root.id) : null;
    const label = `${chapter.chapter.id}/${job.id}`;
    for (let remaining = ref.nextId; ; remaining--) {
      let analysis = analyzeWorkspace(workspace);
      if (model.syncArms(floor, analysis.floors.at(-1).matches)) analysis = analyzeWorkspace(workspace);
      if (chapter.solved(i, analysis)) break;
      assert.ok(remaining > 0, label);
      const step = nextJobHint(floor, ref, analysis.floors.at(-1), starter);
      assert.ok(step.kind !== 'output' && step.kind !== 'socket', label);
      if (step.kind === 'blueprint' && step.ref.kind === 'const') {
        const toggle = structuredClone(floor);
        assert.ok(model.toggleBlueprint(toggle, step.node, analysis.floors.at(-1).sockets[step.node]), label);
        assert.deepEqual(Object.keys(model.nodeMap(toggle).get(step.node).blueprint.abstract), Object.keys(step.ref.blueprint.abstract), label);
      }
      applyJobHint(floor, step);
    }
    if (placed) assert.equal(placed.blueprint, undefined, 'Hint switches the placed zone to in-place use');
  }
});

test('Container zones unlock strictly after their implementation jobs', () => {
  const data = load('functors-monads.json');
  data.levels.find(({ id }) => id === 'option_bind').allows.bind = true;
  data.levels.find(({ id }) => id === 'state_bind').allows.bind = true;
  const chapter = new Chapter(data);
  for (const [id, expected] of [
    ['option_bind', []],
    ['chain_option', ['option_bind']],
    ['all_pairs', ['option_bind', 'list_bind']],
    ['state_bind', ['option_bind', 'list_bind']],
    ['count_twice', ['option_bind', 'list_bind', 'state_bind']],
  ]) {
    const workspace = chapter.workspace(chapter.index.get(id));
    const implementations = workspace.floors.at(-1).zones?.bind;
    assert.deepEqual(implementations?.map(({ name }) => name), expected.length ? expected : undefined, id);
    for (const name of expected) assert.ok(workspace.floors.some((floor) => floor.hidden && floor.name === name), id);
  }
});

test('Container zones select the implementation, transform types, and export to Lean', () => {
  const chapter = containerZones;
  for (const [id, signatures] of [
    ['map_crate', { map: ['Crate Nat', 'Nat', 'Option Nat', 'Crate (Option Nat)'] }],
    ['map_into_bind', { map: ['Option Nat', 'Nat', 'Nat', 'Option Nat'], bind: ['Option Nat', 'Nat', 'Option Nat', 'Option Nat'] }],
    ['map_list', { map: ['List Nat', 'Nat', 'Nat', 'List Nat'] }],
  ]) {
    const i = chapter.index.get(id);
    const workspace = chapter.workspace(i, { solution: true, locked: true });
    const floor = workspace.floors.at(-1);
    const analysis = analyzeWorkspace(workspace);
    assert.ok(chapter.solved(i, analysis), analysis.floors.at(-1).errors.join('\n'));
    const a = analysis.floors.at(-1);
    const scene = buildScene(floor, a, { focus: 0, expanded: false, open: new Set() }, null, themes[0].metrics);
    for (const [kind, labels] of Object.entries(signatures)) {
      const zone = floor.nodes.find((n) => n.kind === kind);
      assert.ok(zone, `${id}: missing ${kind} zone`);
      const [{ id: dock }] = zone.docks;
      assert.deepEqual([a.sockets[zone.id][`gap:${dock}`].label, a.outlets[zone.id][`dock:${dock}`].label,
        a.sockets[zone.id].result.label, a.outlets[zone.id].out.label], labels);
      assert.equal(scene.items.find((item) => item.type === 'zone' && item.id === zone.id && !item.echo).title,
        kind === 'map' ? 'Map zone' : 'Bind zone');
    }
    leanAccepts(analysis.lean);
  }
});

test('A bind result cannot deliver a bare item, and its dock cannot escape', () => {
  const chapter = containerZones;
  const workspace = chapter.workspace(chapter.index.get('map_into_bind'), { solution: true });
  const floor = workspace.floors.at(-1);
  const bind = floor.nodes.find((n) => n.kind === 'bind');
  const item = { node: bind.id, port: `dock:${bind.docks[0].id}` };
  const bare = model.addWire(floor, item, { node: bind.id, port: 'result' });
  assert.match(analyzeWorkspace(workspace).floors.at(-1).wireErrors[bare.id], /Expected Option Nat, got Nat/);
  const outside = model.addWire(floor, item, { node: model.rootOf(floor).id, port: 'result' });
  assert.match(analyzeWorkspace(workspace).floors.at(-1).wireErrors[outside.id], /not visible/);
});

test('An ordinary implementation call remains ordinary without allows.map', () => {
  const chapter = structuredClone(containerZones.chapter);
  const level = chapter.levels.find((l) => l.id === 'map_crate');
  level.allows = { constants: ['crate_map', 'Option.some'], lambda: true, blueprint: true };
  const legacy = new Chapter(chapter);
  const floor = legacy.floor(legacy.index.get(level.id), { solution: true });
  assert.ok(floor.nodes.some((n) => n.kind === 'const' && n.name === 'crate_map'));
  assert.ok(floor.nodes.some((n) => n.kind === 'lambda'));
  assert.ok(!floor.nodes.some((n) => n.kind === 'map'));
});

test('A different wire into an occupied result gives only output guidance', () => {
  const chapter = new Chapter(load('cub-fp-2026/wiring.json'));
  const workspace = chapter.workspace(0);
  const floor = workspace.floors.at(-1);
  const root = model.rootOf(floor);
  const to = { node: root.id, port: 'result' };
  model.addWire(floor, { node: root.id, port: `dock:${root.docks[0].id}` }, to);
  const before = structuredClone(floor);
  const step = nextJobHint(floor, chapter.floor(0, { solution: true, locked: true }), analyzeWorkspace(workspace).floors.at(-1));
  assert.deepEqual(step, { kind: 'output', to });
  applyJobHint(floor, step);
  assert.deepEqual(floor, before);
});

// Start from the reference's blocks and proof wires (implicit inputs in the
// source are already unwired). Apply wired functions using the same Build
// operation as the editor, including λ zones the importer applies in place.
function rebuildWithBuilds(chapter, i, split) {
  const floor = importFloor(chapter.defs[i], { arity: chapter.arity, locked: true });
  const workspace = chapter.workspace(i, { saved: floor });
  const reference = analyzeWorkspace(workspace).floors.at(-1);
  function wire(from, to) {
    const w = model.addWire(floor, from, to);
    assert.equal(typeof w, 'object', String(w));
  }
  for (const n of [...floor.nodes].reverse()) {
    if (n.locked || !['built', 'lambda', 'const', 'self'].includes(n.kind)) continue;
    const into = new Map(floor.wires.filter((w) => w.to.node === n.id).map((w) => [w.to.port, w]));
    const from = n.kind === 'built' ? into.get('fn').from : { node: n.id, port: 'out' };
    let args;
    if (n.kind === 'lambda') {
      args = n.docks.map((d) => into.get(`gap:${d.id}`)).filter(Boolean);
    } else if (n.kind === 'built') {
      args = Array.from({ length: reference.applications[n.id].count }, (_, j) => into.get(`arg:${j}`));
    } else {
      const { allows } = chapter.chapter.levels[i];
      if (!split || !allows.blueprint || !allows.build || n.blueprint) continue;
      const ports = Object.entries(reference.sockets[n.id] ?? {}).filter(([p, rec]) => p.startsWith('arg:') && !rec.implicit);
      const last = ports.at(-1)?.[0];
      if (!into.has(last) || !inferable(chapter.noInferRules[i], n.kind, n.name, Number(last.slice(4)))) continue;
      args = [into.get(last)];
    }
    if (!args.length) continue;
    const consumers = floor.wires.filter((w) => w.from.node === n.id && w.from.port === 'out');
    if (n.kind === 'built') {
      assert.equal(model.deleteNode(floor, n.id), undefined);
    } else {
      for (const w of args) assert.equal(model.deleteWire(floor, w.id), undefined);
      for (const w of consumers) assert.equal(model.deleteWire(floor, w.id), undefined);
      if (n.blueprint) model.toggleBlueprint(floor, n.id);
      const capped = n.kind === 'lambda' ? undefined : { [args[0].to.port]: {} };
      assert.ok(model.toggleBlueprint(floor, n.id, capped));
    }
    let fn = from;
    for (let j = 0; j < args.length;) {
      const b = model.build(floor, fn.node, fn.port, n.x, n.y, n.level, n.zone);
      assert.equal(typeof b, 'object', String(b));
      const count = split ? 1 : args.length;
      // The reference needs exactly this many applications, even if its
      // result is itself a function.
      b.applyCount = count;
      for (let k = 0; k < count; k++) {
        if (args[j + k]) wire(args[j + k].from, { node: b.id, port: `arg:${k}` });
      }
      j += count;
      fn = { node: b.id, port: 'out' };
    }
    for (const w of consumers) wire(fn, w.to);
  }
  return workspace;
}

for (const chapter of chapters) {
  const { id, levels } = chapter.chapter;

  test(`${id}: every reference solution, imported as a floor, solves its level`, () => {
    levels.forEach((level, i) => {
      const analysis = analyzeWorkspace(chapter.workspace(i, { solution: true }));
      for (const f of analysis.floors) {
        assert.deepEqual([...f.errors, ...Object.values(f.nodeErrors), ...Object.values(f.wireErrors)], [], `${level.id}: floor ${f.name}`);
      }
      assert.ok(chapter.solved(i, analysis), level.id);
    });
  });

  test(`${id}: every solution solves when rebuilt with wired Builds`, () => {
    for (const split of [false, true]) {
      const types = (chapter.chapter.types ?? []).map(({ name }) => printInductive(chapter.core, name));
      const programs = levels.map((level, i) => {
        const analysis = analyzeWorkspace(rebuildWithBuilds(chapter, i, split));
        const a = analysis.floors.at(-1);
        const label = `${level.id}${split ? ' (split Builds and trailing caps)' : ''}`;
        assert.deepEqual([a.errors, a.nodeErrors, a.wireErrors], [[], {}, {}], label);
        assert.ok(chapter.solved(i, analysis), label);
        return a.lean;
      });
      leanAccepts(`set_option linter.unusedVariables false\nnamespace ${id}\n${[...types, ...programs].join('\n')}\nend ${id}\n`, { warnings: true });
    }
  });

  test(`${id}: a level starts with its statement fixed and unsolved`, () => {
    levels.forEach((level, i) => {
      const workspace = chapter.workspace(i);
      const floor = workspace.floors.at(-1);
      assert.ok(workspace.floors.slice(0, -1).every((f) => f.hidden), level.id);
      assert.equal(floor.name, level.id);
      const statement = importFloor({ ...chapter.defs[i], body: undefined }, { arity: chapter.arity, locked: true });
      // A partial term can enlarge the floor and move locked blocks, but
      // it must not change any of the locked statement's parts or wiring.
      const withoutLayout = ({ x, y, w, h, resultX, ...node }) => node;
      assert.deepEqual(floor.nodes.filter((n) => n.locked).map(withoutLayout), statement.nodes.map(withoutLayout), level.id);
      assert.deepEqual(floor.wires.filter((w) => w.locked), statement.wires, level.id);
      if (!level.start) assert.deepEqual(floor.nodes.filter((n) => !n.locked).map((n) => n.kind),
        (level.startingBlocks ?? []).map((b) => b.kind), level.id);
      const analysis = analyzeWorkspace(workspace);
      assert.equal(analysis.floors.at(-1).definition, undefined, level.id);
      assert.ok(!chapter.solved(i, analysis), level.id);
      // An unwired starter Match has no scrutinee type yet. Check that the
      // statement itself exports as an unfinished draft without starters.
      const draft = analyzeWorkspace(chapter.workspace(i, { saved: statement })).floors.at(-1);
      assert.equal(draft.status, 'unfinished', level.id);
      assert.ok(draft.lean?.includes('(sorry :'), level.id);
    });
  });

  test(`${id}: Lean 4.33 accepts the editor's output for the imported solutions`, () => {
    const types = (chapter.chapter.types ?? []).map(({ name }) => printInductive(chapter.core, name));
    const lean = [...types, ...levels.map((level, i) => analyzeWorkspace(chapter.workspace(i, { solution: true })).floors.at(-1).lean)];
    const source = `set_option linter.unusedVariables false\n\nnamespace ${id}\n\n${lean.join('\n')}\nend ${id}\n`;
    leanAccepts(source, { warnings: true });
  });
}

test('campaign floor labels and Lean solutions use the notation from the level text', () => {
  function analyze(chapter, id, solution = false) {
    const workspace = chapter.workspace(chapter.index.get(id), { solution });
    return [analyzeWorkspace(workspace).floors.at(-1), model.rootOf(workspace.floors.at(-1)).id];
  }
  const [specialize, specRoot] = analyze(predicate, 'specialize');
  assert.ok(Object.values(specialize.outlets[specRoot]).some(({ label }) => label === '∀ x, P x'));
  const [notExists, notRoot] = analyze(predicate, 'not_exists', true);
  assert.ok(Object.values(notExists.outlets[notRoot]).some(({ label }) => label === '∀ x, ¬P x'));
  assert.match(notExists.lean, /: ¬∃ x, P x :=/);
  const [witness, witRoot] = analyze(predicate, 'witness_both');
  assert.equal(witness.sockets[witRoot].result.label, '∃ x, P x ∧ Q x');
  assert.match(analyze(implication, 'deliver', true)[0].lean, /\(hq : q\)/);
  assert.match(analyze(propositional, 'cases', true)[0].lean, /: r :=[\s\S]*Or\.inr j => hqr j/);
  assert.match(analyze(propositional, 'not_not_elim', true)[0].lean, /match Classical\.em p with\n  \| Or\.inl hp => hp\n  \| Or\.inr hnp => nomatch h hnp/);
  const deMorgan = propositional.workspace(propositional.index.get('de_morgan'), { solution: true });
  const right = deMorgan.floors.at(-1).nodes.find((n) => n.name === 'Or.inr');
  const a = analyzeWorkspace(deMorgan).floors.at(-1);
  assert.equal(a.sockets[right.id]['arg:1'].label, '¬q');
  assert.equal(a.outlets[right.id].out.label, '¬p ∨ ¬q');
  // Only the statement's explicit binders are inputs: ¬ and ∀ in the output stay as written.
  const [negation, negRoot] = analyze(propositional, 'double_negation', true);
  assert.deepEqual(model.rootOf(propositional.workspace(propositional.index.get('double_negation')).floors.at(-1)).docks.map((d) => d.name), ['p', 'hp']);
  assert.equal(negation.sockets[negRoot].result.label, '¬¬p');
  assert.match(negation.lean, /\(hp : p\) : ¬¬p :=\s*fun/);
  const [general, genRoot] = analyze(predicate, 'generalize', true);
  assert.equal(general.sockets[genRoot].result.label, '∀ x, Q x');
  assert.match(general.lean, /: ∀ x, Q x :=\s*fun/);
  const [{ lean }] = analyze(predicate, 'match_exists', true);
  assert.match(lean, /match h with\n  \| Exists\.intro w k => Exists\.intro w \(And\.left k\)/);
  const [option, optionRoot] = analyze(data, 'safe_pred_three');
  const { result, resultType } = option.sockets[optionRoot];
  assert.equal(result.label, 'safe_pred 3 = Option.some 2');
  assert.equal(resultType.valueLabel, result.label);
  // The term keeps the implicit argument that the label hides.
  assert.deepEqual(spine(spine(result.typeTerm)[1][2])[1].map((t) => t.name), ['Nat', '2']);
});

test("the shared swap input fits inside its λ zone", () => {
  const workspace = sharedSwap.workspace(0, { solution: true });
  const floor = workspace.floors.at(-1);
  const analysis = analyzeWorkspace(workspace).floors.at(-1);
  const wrapper = floor.nodes.find((n) => n.kind === 'lambda' && n.docks.some((d) => d.name === 'swap'));
  const key = `${wrapper.id}|${wrapper.docks.find((d) => d.name === 'swap').id}`;
  for (const theme of themes) {
    const scene = buildScene(floor, analysis, { open: new Set(), scale: 1, focus: 0 }, null, theme.metrics);
    const dock = scene.items.find((it) => it.type === 'dock' && it.key === key);
    const zone = scene.items.find((it) => it.type === 'zone' && it.id === wrapper.id);
    assert.ok(dock.rect.x + dock.rect.w <= zone.rect.x + zone.rect.w, theme.id);
  }
});

test('Matches reserve space for their actual arms', () => {
  for (const [chapter, id, family] of [[propositional, 'not_not_elim', 'False'], [data, 'swap', 'Prod']]) {
    const workspace = chapter.workspace(chapter.index.get(id), { solution: true });
    const floor = workspace.floors.at(-1);
    const analysis = analyzeWorkspace(workspace).floors.at(-1);
    const match = floor.nodes.find((n) => analysis.matches[n.id]?.family === family);
    for (const { metrics } of themes) {
      const scene = buildScene(floor, analysis, { open: new Set(), scale: 1, focus: 0 }, null, metrics);
      const r = scene.boxes.get(match.id);
      if (family === 'False') {
        assert.equal(r.h, metrics.match.top);
        assert.ok(scene.ports.has(`${match.id}|scrutinee`) && scene.ports.has(`${match.id}|out`));
      } else {
        const arm = scene.boxes.get(floor.nodes.find((n) => n.match === match.id).id);
        assert.ok(r.x + r.w >= arm.x + arm.w);
        assert.ok(r.x + r.w - arm.x - arm.w < model.SIZES.arm.w / 2);
      }
    }
  }
});

test('the floor has the same unwalled outline on every level in every theme', () => {
  const example = model.upgrade(JSON.parse(readFileSync(new URL('examples/induction.json', import.meta.url), 'utf8')));
  for (const workspace of [example, propositional.workspace(propositional.index.get('cases')), predicate.workspace(predicate.index.get('forall_chain'))]) {
    const floor = workspace.floors.at(-1);
    const analysis = analyzeWorkspace(workspace).floors.at(-1);
    const root = model.rootOf(floor);
    for (const theme of themes) {
      const view = { open: new Set(), scale: 1, focus: 2, expanded: true };
      const scene = buildScene(floor, analysis, view, null, theme.metrics);
      const frames = scene.items.filter((it) => it.type === 'zone' && it.id === root.id);
      const outline = scene.boxes.get(root.id);
      assert.equal(frames.length, scene.maxLevel + 1);
      for (const frame of frames) {
        const label = `${floor.name}/${theme.id}/level ${frame.level}`;
        const { x, y } = scene.offset(frame.level);
        assert.deepEqual(frame.rect, { ...outline, x: outline.x + x, y: outline.y + y }, label);
        assert.equal(frame.role, 'floor', label);
        assert.ok(!frame.outer && !frame.echo, label);
        assert.doesNotMatch(theme.drawers.zone(frame), /\b(?:shadow|casing|outerwall)\b/, label);
      }
    }
  }
});

test('the statement of a level cannot be edited', () => {
  const chapter = propositional;
  const i = chapter.index.get('both');
  const floor = chapter.workspace(i).floors.at(-1);
  const root = model.rootOf(floor);
  const typed = floor.wires[0];
  assert.equal(model.deleteNode(floor, floor.nodes.find((n) => n.kind === 'const').id), 'The statement is fixed');
  assert.equal(model.deleteWire(floor, typed.id), 'This wire is part of the statement');
  assert.equal(model.deleteDock(floor, root.id, root.docks[0].id), 'The statement is fixed');
  assert.equal(model.addDock(floor, root.id, 'x', 10), undefined);
  assert.equal(typeof model.addWire(floor, typed.from, typed.to), 'string');
  // The supplied constructor is editable even though the statement is locked.
  const and = floor.nodes.find((n) => !n.locked && n.name === 'And.intro');
  const dock = (name) => ({ node: root.id, port: `dock:${root.docks.find((d) => d.name === name).id}` });
  assert.equal(typeof model.addWire(floor, dock('hq'), { node: and.id, port: 'arg:3' }), 'object');
  const workspace = { version: model.VERSION, floors: [floor] };
  assert.ok(chapter.solved(i, analyzeWorkspace(workspace)));
  // Swapping the inputs proves q ∧ p, not the statement.
  model.addWire(floor, dock('hq'), { node: and.id, port: 'arg:2' });
  model.addWire(floor, dock('hp'), { node: and.id, port: 'arg:3' });
  assert.ok(!chapter.solved(i, analyzeWorkspace(workspace)));
});

test('a block placed under a statement zone lands on the floor', () => {
  const chapter = predicate;
  const floor = chapter.workspace(chapter.index.get('generalize')).floors.at(-1);
  const pi = floor.nodes.find((n) => n.kind === 'pi');
  const zone = model.placeNode(floor, { kind: 'lambda' }, pi.x + pi.w / 2, pi.y + pi.h / 2);
  assert.equal(zone.zone, model.rootOf(floor).id);
});

test('a second dock on a narrow λ zone widens it instead of covering the first', () => {
  const chapter = implication;
  const floor = chapter.workspace(chapter.index.get('identity')).floors.at(-1);
  const root = model.rootOf(floor);
  const zone = model.placeNode(floor, { kind: 'lambda', blueprint: true }, root.x + 100, root.y + 300);
  const first = model.addDock(floor, zone.id, '', 160);
  const second = model.addDock(floor, zone.id, '', first.x + 130);
  assert.equal(second.x - first.x, 130);
  assert.ok(zone.w >= second.x + 40);
});

test('a def level needs the reference function, not just any term of its type', () => {
  const wrong = (chapter, id, dock) => {
    const i = chapter.index.get(id);
    const workspace = chapter.workspace(i);
    const floor = workspace.floors.at(-1);
    const root = model.rootOf(floor);
    model.addWire(floor, { node: root.id, port: `dock:${root.docks.find((d) => d.name === dock).id}` }, { node: root.id, port: 'result' });
    const analysis = analyzeWorkspace(workspace);
    assert.ok(analysis.floors.at(-1).lean, id);
    return chapter.solved(i, analysis);
  };
  assert.equal(wrong(naturals, 'plusTwo', 'n'), false);
  assert.equal(wrong(naturals, 'add', 'm'), false);
  assert.equal(wrong(lists, 'append', 'ys'), false);
  assert.equal(wrong(lists, 'reverse', 'xs'), false);
});

test('wiring a Match scrutinee before its output keeps the docks on their level', () => {
  const chapter = propositional;
  const i = chapter.index.get('cases');
  const workspace = chapter.workspace(i);
  const floor = workspace.floors.at(-1);
  const root = model.rootOf(floor);
  const h = root.docks.find((d) => d.name === 'h');
  const m = model.placeNode(floor, { kind: 'match' }, root.x + 100, root.y + 200);
  model.addWire(floor, { node: root.id, port: `dock:${h.id}` }, { node: m.id, port: 'scrutinee' });
  let a = analyzeWorkspace(workspace).floors.at(-1);
  model.syncArms(floor, a.matches);
  a = analyzeWorkspace(workspace).floors.at(-1);
  assert.equal(a.outlets[root.id][`dock:${h.id}`].level, 0);
  assert.equal(a.levels[m.id], 0);
  for (const arm of floor.nodes.filter((n) => n.kind === 'arm')) {
    for (const d of arm.docks) assert.equal(a.outlets[arm.id][`dock:${d.id}`].level, 0, `${arm.ctor} ${d.name}`);
  }
});

test('two capped Builds can reuse one swap blueprint', () => {
  const workspace = sharedSwap.workspace(0, { solution: true });
  const floor = workspace.floors.at(-1);
  const root = model.rootOf(floor);
  const wrapper = floor.nodes.find((n) => n.kind === 'lambda' && n.docks[0].name === 'swap');
  const swap = floor.nodes.find((n) => n.id === floor.wires.find((w) => w.to.node === wrapper.id && w.to.port.startsWith('gap:')).from.node);
  assert.equal(model.deleteNode(floor, wrapper.id), undefined);
  const intro = model.placeNode(floor, { kind: 'const', name: 'Iff.intro' }, root.x + 200, root.y + 400);
  const wire = (from, port, to, input) => assert.equal(typeof model.addWire(floor, { node: from.id, port }, { node: to.id, port: input }), 'object');
  for (const [j, first, second] of [[2, 'p', 'q'], [3, 'q', 'p']]) {
    const build = model.build(floor, swap.id, 'out', root.x + j * 140, root.y + 240, 0);
    for (const [k, name] of [first, second].entries()) {
      const dock = root.docks.find((d) => d.name === name);
      wire(root, `dock:${dock.id}`, build, `arg:${k}`);
    }
    const { sockets } = analyzeWorkspace(workspace).floors.at(-1);
    assert.ok(model.toggleBlueprint(floor, build.id, sockets[build.id]));
    assert.deepEqual(Object.keys(build.blueprint.abstract), ['arg:2']);
    wire(build, 'out', intro, `arg:${j}`);
  }
  wire(intro, 'out', root, 'result');
  assert.ok(sharedSwap.solved(0, analyzeWorkspace(workspace)));
});

test('Build can apply the function chosen by a Match', () => {
  const chapter = new Chapter({ id: 'MatchFunction', levels: [{
    id: 'match_function', kind: 'theorem', allows: { constants: [], match: true, build: true },
    statement: '(p q r : Prop) (h : p ∨ q) (f g : p → r) (hp : p) : r',
    solution: '(match h with\n | Or.inl _ => f\n | Or.inr _ => g) hp',
  }] });
  const workspace = chapter.workspace(0, { solution: true });
  const analysis = analyzeWorkspace(workspace);
  const { sockets, applications } = analysis.floors.at(-1);
  const build = workspace.floors[0].nodes.find((n) => n.kind === 'built');
  assert.deepEqual(applications[build.id], { count: 1, total: 1 });
  assert.equal(sockets[build.id]['arg:0'].label, 'p');
  assert.ok(chapter.solved(0, analysis));
});

test('a reference application may leave a function at the Build outlet', () => {
  const chapter = new Chapter({ id: 'Partial', levels: [{
    id: 'partial', kind: 'theorem', allows: { constants: [], build: true },
    statement: '(α : Type) (P Q : α → Prop) (h : ∀ x, P x → Q x) (a : α) : P a → Q a',
    solution: 'h a',
  }] });
  const workspace = chapter.workspace(0, { solution: true });
  const analysis = analyzeWorkspace(workspace);
  const floor = workspace.floors.at(-1);
  const { from } = floor.wires.find((w) => w.to.node === model.rootOf(floor).id && w.to.port === 'result');
  const build = floor.nodes.find((n) => n.id === from.node);
  assert.equal(analysis.floors.at(-1).outlets[build.id].out.label, 'P a → Q a');
  assert.ok(chapter.solved(0, analysis));
});

test('a pair of dependent Builds can read their shared value from the proof wires', () => {
  const i = predicate.index.get('forall_chain');
  const workspace = rebuildWithBuilds(predicate, i, false);
  const floor = workspace.floors.at(-1);
  const builds = floor.nodes.filter((n) => n.kind === 'built' && !n.locked);
  assert.equal(builds.length, 2);
  for (const n of builds) {
    const wire = floor.wires.find((w) => w.to.node === n.id && w.to.port === 'arg:0');
    assert.equal(model.deleteWire(floor, wire.id), undefined);
  }
  const analysis = analyzeWorkspace(workspace);
  for (const n of builds) assert.equal(analysis.floors.at(-1).sockets[n.id]['arg:0'].label, 'a');
  assert.ok(predicate.solved(i, analysis));
});

test('a saved partial Build can feed its residual function into another Build', () => {
  const i = predicate.index.get('specialize_imp');
  const workspace = predicate.workspace(i);
  const floor = workspace.floors.at(-1);
  const root = model.rootOf(floor);
  const dock = (name) => `dock:${root.docks.find((d) => d.name === name).id}`;
  const first = floor.nodes.find((n) => n.kind === 'built' && !n.locked);
  const delivery = floor.wires.find((w) => w.from.node === first.id && w.to.node === root.id && w.to.port === 'result');
  assert.equal(model.deleteWire(floor, delivery.id), undefined);
  assert.ok(model.setBuildArity(floor, first, 1, 2));
  const second = model.build(floor, first.id, 'out', root.x + 100, root.y + 350, 0);
  model.addWire(floor, { node: root.id, port: dock('hp') }, { node: second.id, port: 'arg:0' });
  model.addWire(floor, { node: second.id, port: 'out' }, { node: root.id, port: 'result' });
  const analysis = analyzeWorkspace(model.upgrade(JSON.parse(JSON.stringify(workspace))));
  assert.equal(analysis.floors.at(-1).outlets[first.id].out.label, 'P a → Q a');
  assert.ok(predicate.solved(i, analysis));
});

test("Build reads the type of a function whose implicit inputs come from the statement, as And.left h's does", () => {
  const solution = 'fun hpq => match hpq with\n  | Or.inl hp => And.left h hp\n  | Or.inr hq => And.right h hq';
  const levels = propositional.chapter.levels.map((l) => (l.id === 'and_not_to_not_or' ? { ...l, solution } : l));
  const chapter = new Chapter({ ...propositional.chapter, levels });
  const i = chapter.index.get('and_not_to_not_or');
  const workspace = chapter.workspace(i, { solution: true });
  assert.equal(workspace.floors.at(-1).nodes.filter((n) => n.kind === 'built').length, 2);
  const analysis = analyzeWorkspace(workspace);
  const floor = analysis.floors.at(-1);
  assert.deepEqual([floor.errors, floor.nodeErrors, floor.wireErrors], [[], {}, {}]);
  assert.ok(chapter.solved(i, analysis));
});

test('Blueprint on a block abstracts only the inputs the player supplies', () => {
  const chapter = predicate;
  const workspace = chapter.workspace(chapter.index.get('match_exists'));
  const floor = workspace.floors.at(-1);
  const root = model.rootOf(floor);
  const intro = model.placeNode(floor, { kind: 'const', name: 'Exists.intro' }, root.x + 100, root.y + 200);
  const sockets = analyzeWorkspace(workspace).floors.at(-1).sockets[intro.id];
  model.toggleBlueprint(floor, intro.id, sockets);
  assert.deepEqual(Object.keys(intro.blueprint.abstract), ['arg:2', 'arg:3']);
});

test('zoomed out, unwired sockets show their expected types', async () => {
  const { buildScene } = await import('./scene.mjs');
  const { themes } = await import('./themes/index.mjs');
  const chapter = propositional;
  const workspace = chapter.workspace(chapter.index.get('both'));
  const floor = workspace.floors.at(-1);
  const root = model.rootOf(floor);
  const and = model.placeNode(floor, { kind: 'const', name: 'And.intro' }, root.x + 300, root.y + 300);
  model.addWire(floor, { node: and.id, port: 'out' }, { node: root.id, port: 'result' });
  const a = analyzeWorkspace(workspace).floors.at(-1);
  const M = themes[0].metrics;
  const scene = buildScene(floor, a, { focus: 0, expanded: false, scale: 1, open: new Set() }, null, M);
  const labels = scene.items.filter((i) => i.type === 'socket' && i.key.startsWith(`${and.id}|`)).map((i) => i.label);
  assert.deepEqual(labels, ['p', 'q']);
});

test("a detailed Match on an equation shows no input for the index it reads off the scrutinee's type", () => {
  const workspace = predicate.workspace(predicate.index.get('transitive'));
  const floor = workspace.floors.at(-1);
  const root = model.rootOf(floor);
  const m = model.placeNode(floor, { kind: 'match' }, root.x + 300, root.y + 300);
  model.addWire(floor, { node: root.id, port: `dock:${root.docks.find((d) => d.name === 'hab').id}` }, { node: m.id, port: 'scrutinee' });
  const a = analyzeWorkspace(workspace).floors.at(-1);
  assert.ok(a.sockets[m.id]['index:0']);
  const scene = buildScene(floor, a, { focus: 0, expanded: false, scale: 2, open: new Set([m.id]) }, null, themes[0].metrics);
  const ports = scene.items.filter((i) => i.type === 'socket' && i.key.startsWith(`${m.id}|`)).map((i) => i.key.split('|')[1]);
  assert.deepEqual(ports, ['scrutinee']);
});

test("a level's noInfer inputs need a wire, which the checker would otherwise fill in", () => {
  const unwire = (chapter, id, block, port) => {
    const i = chapter.index.get(id);
    const workspace = chapter.workspace(i, { solution: true });
    const floor = workspace.floors.at(-1);
    const n = floor.nodes.findLast((x) => (x.name ?? x.kind) === block && floor.wires.some((w) => w.to.node === x.id && w.to.port === port));
    floor.wires = floor.wires.filter((w) => !(w.to.node === n.id && w.to.port === port));
    const solved = (ws) => chapter.solved(i, analyzeWorkspace(ws));
    const loose = structuredClone(workspace);
    delete loose.floors.at(-1).noInfer;
    return [solved(workspace), solved(loose), analyzeWorkspace(workspace).floors.at(-1).errors];
  };
  assert.deepEqual(unwire(naturals, 'succ_congr', 'congrArg', 'arg:4'), [false, true, ['congrArg (floor 1): this job requires a wire to input 1 of type `Nat → Nat`']]);
  assert.deepEqual(unwire(predicate, 'specialize', 'built', 'arg:0').slice(0, 2), [false, true]);
  assert.deepEqual(unwire(predicate, 'generalize', 'built', 'arg:0').slice(0, 2), [false, true]);
  assert.deepEqual(unwire(predicate, 'witness', 'Exists.intro', 'arg:2').slice(0, 2), [false, true]);
});

test('Build adds no block inside a statement zone', () => {
  const cases = chapters.flatMap((chapter) => chapter.chapter.levels.map((_, i) => chapter.workspace(i).floors.at(-1)))
    .flatMap((floor) => floor.nodes.filter((n) => n.locked && n.kind === 'pi').map((zone) => [floor, zone]));
  assert.ok(cases.length);
  for (const [floor, zone] of cases) {
    const inner = floor.nodes.find((n) => n.zone === zone.id);
    for (const [node, port] of [[zone.id, `dock:${zone.docks[0].id}`], ...inner ? [[inner.id, 'out']] : []]) {
      const count = floor.nodes.length;
      assert.equal(model.build(floor, node, port, 0, 0, 1), 'The statement is fixed');
      assert.equal(floor.nodes.length, count);
    }
  }
});

test("an arm's result label stays inside the arm, in every theme", async () => {
  const { buildScene } = await import('./scene.mjs');
  const { themes } = await import('./themes/index.mjs');
  let checked = 0;
  for (const theme of themes) {
    const M = theme.metrics;
    for (const chapter of chapters) {
      chapter.chapter.levels.forEach((level, i) => {
        const workspace = chapter.workspace(i, { solution: true });
        const floor = workspace.floors.at(-1);
        const a = analyzeWorkspace(workspace).floors.at(-1);
        for (let focus = 0; focus <= a.maxLevel; focus++) {
          const scene = buildScene(floor, a, { focus, expanded: false, scale: 1, open: new Set() }, null, M);
          for (const arm of floor.nodes.filter((n) => n.kind === 'arm')) {
            const it = scene.items.find((x) => x.type === 'socket' && x.key === `${arm.id}|result` && x.vis === 'vivid');
            if (!it?.label) continue;
            const r = scene.boxes.get(arm.id);
            const w = M.textW(it.label);
            const [left, right] = M.port.beside ? [it.x, it.x + 7 + w] : [it.x - w / 2, it.x + w / 2];
            assert.ok(left >= r.x && right <= r.x + r.w, `${theme.id} ${level.id} ${arm.ctor}: "${it.label}" spans ${left}–${right}, arm ${r.x}–${r.x + r.w}`);
            checked++;
          }
        }
      });
    }
  }
  assert.ok(checked > 10, `only ${checked} arm labels checked`);
});

test('a statement shows an implication as a locked arrow block, not a Π zone', () => {
  const chapter = implication;
  const floor = chapter.workspace(chapter.index.get('modus_ponens')).floors.at(-1);
  const arrows = floor.nodes.filter((n) => n.kind === 'arrow');
  assert.equal(arrows.length, 1);
  assert.ok(arrows[0].locked);
  assert.ok(!floor.nodes.some((n) => n.kind === 'pi'));
});

test("a Match whose output is wired points to the scrutinee's missing inputs, not to its output", () => {
  const data = load('propositional.json');
  const i = data.levels.findIndex(({ id }) => id === 'by_contrapositive');
  delete data.levels[i].start;
  const workspace = new Chapter(data).workspace(i);
  const floor = workspace.floors.at(-1);
  const root = model.rootOf(floor);
  const em = model.placeNode(floor, { kind: 'const', name: 'Classical.em' }, root.x + 100, root.y + 150);
  const m = model.placeNode(floor, { kind: 'match' }, root.x + 300, root.y + 250);
  model.addWire(floor, { node: em.id, port: 'out' }, { node: m.id, port: 'scrutinee' });
  model.syncArms(floor, analyzeWorkspace(workspace).floors.at(-1).matches);
  model.addWire(floor, { node: m.id, port: 'out' }, { node: root.id, port: 'result' });
  const { errors, sockets } = analyzeWorkspace(workspace).floors.at(-1);
  assert.match(errors[0], /^Classical\.em .*: this job requires a wire to input 1 of type `Prop`$/);
  assert.ok(!errors.some((e) => e.includes('output first')), errors.join('; '));
  // `q` cannot mention `Classical.em ?p`, whatever ?p is, so each arm already knows it delivers `q`.
  const arms = floor.nodes.filter((n) => n.kind === 'arm');
  assert.equal(arms.length, 2);
  for (const arm of arms) assert.deepEqual([sockets[arm.id].result.label, sockets[arm.id].result.kind], ['q', 'pipe'], arm.ctor);
});

test('Match explains why opaque proofs and functions cannot split', () => {
  const workspace = propositional.workspace(propositional.index.get('contradiction'));
  const floor = workspace.floors.at(-1);
  const root = model.rootOf(floor);
  for (const [name, reason] of [
    ['hp', /“p” is not a known inductive type/],
    ['hnp', /“¬p” is a function type/],
  ]) {
    const dock = root.docks.find((d) => d.name === name);
    const m = model.placeNode(floor, { kind: 'match' }, root.x + 300, root.y + 250);
    model.addWire(floor, { node: root.id, port: `dock:${dock.id}` }, { node: m.id, port: 'scrutinee' });
    const { matches, nodeErrors } = analyzeWorkspace(workspace).floors.at(-1);
    assert.equal(matches[m.id], undefined);
    assert.match(nodeErrors[m.id], reason);
  }
});

test("a Match's arms take the type its output is wired to, through constructors and λ zones", () => {
  // Each partial solution leaves the arms unwired; every arm must show the type in the comment.
  const cases = [
    ['excluded_middle', 'hp (match Classical.em p with | Or.inl h => _ | Or.inr h => _)', 'p'],
    ['de_morgan', 'Or.inl (match Classical.em p with | Or.inl hp => _ | Or.inr hnp => _)', '¬p'],
    ['de_morgan', 'match Classical.em p with | Or.inl hp => (match Classical.em q with | Or.inl hq => _ | Or.inr hnq => _) | Or.inr hnp => _', '¬p ∨ ¬q'],
    ['de_morgan', 'match Classical.em p with | Or.inl hp => Or.inr (fun hq => match Classical.em q with | Or.inl a => _ | Or.inr b => _) | Or.inr hnp => Or.inl hnp', 'False'],
    // A λ zone used in place substitutes its input out of its result's type.
    ['excluded_middle', '(fun z => match Classical.em p with | Or.inl h => _ | Or.inr h => _) hp', 'q'],
  ];
  for (const [id, solution, want] of cases) {
    const json = structuredClone(propositional.chapter);
    json.levels.find((l) => l.id === id).solution = solution;
    const workspace = new Chapter(json).workspace(propositional.index.get(id), { solution: true });
    const floor = workspace.floors.at(-1);
    const a = analyzeWorkspace(workspace).floors.at(-1);
    const unwired = floor.nodes.filter((n) => n.kind === 'arm' && !floor.wires.some((w) => w.to.node === n.id && w.to.port === 'result'));
    assert.ok(unwired.length >= 2, solution);
    for (const arm of unwired) assert.equal(a.sockets[arm.id].result.label, want, `${solution}: ${arm.ctor}`);
    assert.deepEqual([Object.values(a.nodeErrors), Object.values(a.wireErrors)], [[], []], solution);
  }
});

test("a level can require Classical.em's proposition and wire it from the raised stage", () => {
  const workspace = propositional.workspace(propositional.index.get('excluded_middle'));
  const floor = workspace.floors.at(-1);
  floor.noInfer = parseNoInfer(['Classical.em 0']);
  const root = model.rootOf(floor);
  const em = model.placeNode(floor, { kind: 'const', name: 'Classical.em' }, root.x + 160, root.y + 170);
  const p = `dock:${root.docks.find((d) => d.name === 'p').id}`;
  const analyze = () => analyzeWorkspace(workspace).floors.at(-1);
  const scene = (a) => buildScene(floor, a, { focus: 0, expanded: false, scale: 1, open: new Set() }, null, themes[0].metrics);
  const before = analyze();
  assert.equal(before.sockets[em.id]['arg:0'].level, 1);
  const socket = scene(before).items.find((item) => item.type === 'socket' && item.key === `${em.id}|arg:0`);
  assert.equal(socket?.vis, 'vivid');
  assert.equal(socket?.label, 'Prop');
  assert.ok(socket?.flags.missing && socket.slot);

  model.addWire(floor, { node: root.id, port: p }, { node: em.id, port: 'arg:0' });
  const after = analyze();
  assert.deepEqual(after.wireErrors, {});
  assert.equal(after.outlets[em.id].out.label, 'p ∨ ¬p');
  const wired = scene(after);
  assert.equal(wired.ports.get(`${em.id}|arg:0`)?.level, 0);
  const filled = wired.items.find((item) => item.type === 'socket' && item.key === `${em.id}|arg:0`);
  assert.ok(filled?.slot && !filled.flags.missing);
  assert.equal(filled.label, 'p');
  assert.equal(wired.items.find((item) => item.type === 'outlet' && item.key === `${em.id}|out`)?.label, 'p ∨ ¬p');
});

test('Problems distinguishes unresolved Prod.mk inputs even without a resolved type', () => {
  const workspace = data.workspace(data.index.get('swap'));
  const floor = workspace.floors.at(-1);
  const pair = model.placeNode(floor, { kind: 'const', name: 'Prod.mk' }, 200, 300);
  const { missing } = analyzeWorkspace(workspace).floors.at(-1);
  assert.deepEqual(missing.filter((m) => m.node === pair.id).map(({ port, text }) => [port, text]), [
    ['arg:2', 'Prod.mk (ground floor): wire input 1'],
    ['arg:3', 'Prod.mk (ground floor): wire input 2'],
  ]);
});

test('a constructor placed inside a λ can move out to the destination arm', () => {
  const i = propositional.index.get('de_morgan');
  const workspace = propositional.workspace(i, { solution: true });
  const floor = workspace.floors.at(-1);
  const lambda = floor.nodes.find((n) => n.kind === 'lambda');
  const constructor = floor.nodes.find((n) => n.name === 'Or.inr');
  const arm = floor.nodes.find((n) => n.id === constructor.zone);
  const wire = floor.wires.find((w) => w.from.node === constructor.id && w.to.node === arm.id);
  constructor.zone = lambda.id;
  const { missing, wireErrors } = analyzeWorkspace(workspace).floors.at(-1);
  assert.equal(wireErrors[wire.id], 'Move Or.inr from the λ zone (hq) to the Or.inl arm.');
  assert.ok(!missing.some((m) => m.node === arm.id && m.port === 'result'));
  constructor.zone = arm.id;
  assert.ok(propositional.solved(i, analyzeWorkspace(workspace)));
});

test('To Lean prints inferred literal sums as numerals without changing wired arithmetic', () => {
  const inductive = chapters.find((c) => c.chapter.id === 'Inductive');
  const i = inductive.index.get('even_four');
  const solved = (chapter, index) => analyzeWorkspace(chapter.workspace(index, { solution: true })).lean;
  const inferred = solved(inductive, i);
  assert.match(inferred, /Even\.step 2 \(Even\.step 0 Even\.zero\)/);
  assert.match(inferred, /: Even \(n \+ 2\)/);

  const level = { ...inductive.chapter.levels[i], solution: 'Even.step (0 + 2) (Even.step _ Even.zero)' };
  const wired = new Chapter({ ...inductive.chapter, levels: [level] });
  assert.match(solved(wired, 0), /Even\.step \(0 \+ 2\) \(Even\.step 0 Even\.zero\)/);
});

test('To Lean declares only the chapter types a level uses', () => {
  const inductive = chapters.find((c) => c.chapter.id === 'Inductive');
  const lean = (id) => analyzeWorkspace(inductive.workspace(inductive.index.get(id), { solution: true })).lean;
  const declared = (id) => [...lean(id).matchAll(/^inductive (\w+)/gm)].map((m) => m[1]);
  assert.deepEqual(declared('next'), ['Light']);
  assert.deepEqual(declared('mirror_mirror'), ['Tree']);
  assert.deepEqual(declared('even_half'), ['Even']);
});

test('values entering a Match arm are seen through its refinement, as Lean generalizes them', () => {
  // Turn around with the floor's b wired into the arm: there it is a.
  const json = load('predicate.json');
  const symmetric = json.levels.find((l) => l.id === 'symmetric');
  symmetric.solution = 'match h with\n  | Eq.refl _ => Eq.refl b';
  const turned = new Chapter(json);
  const i = json.levels.indexOf(symmetric);
  const analysis = analyzeWorkspace(turned.workspace(i, { solution: true }));
  const floor = analysis.floors.at(-1);
  assert.deepEqual([...floor.errors, ...Object.values(floor.nodeErrors), ...Object.values(floor.wireErrors)], []);
  assert.ok(turned.solved(i, analysis));
  assert.match(floor.lean, /Eq\.refl _ => Eq\.refl a/);
  leanAccepts(floor.lean, { warnings: true });
  // The hypothesis hb : P b enters the arm as P a.
  const back = predicate.chapter.levels.findIndex((l) => l.id === 'substitute_back');
  const workspace = predicate.workspace(back, { solution: true });
  const refined = analyzeWorkspace(workspace).floors.at(-1).refinedTypes;
  assert.deepEqual(Object.values(refined).flatMap((r) => Object.values(r)), ['P a']);
});

test('correct alternatives to a reference win, and opposite-argument recursion does not', () => {
  const wins = (file, id, solution, edit) => {
    const original = new Chapter(load(file));
    const json = load(file);
    const level = json.levels.find((l) => l.id === id);
    level.solution = solution;
    edit?.(level);
    const i = original.index.get(id);
    const analysis = analyzeWorkspace(new Chapter(json).workspace(i, { solution: true }));
    return original.solved(i, analysis);
  };
  assert.ok(wins('inductive.json', 'double', 'n + n'));
  assert.ok(wins('functors-monads.json', 'map_then_bind', 'option_bind _ _ box (fun x => step (change x))'));
  assert.ok(wins('naturals.json', 'zero_add', 'match n with\n  | Nat.zero => Eq.refl _\n  | Nat.succ k => congrArg (fun x => Nat.succ x) (zero_add k)'));
  assert.ok(!wins('naturals.json', 'add', 'match m with\n  | Nat.zero => n\n  | Nat.succ k => Nat.succ (add k n)'));
  assert.ok(!wins('lists.json', 'plus', 'match n with\n  | Nat.zero => m\n  | Nat.succ k => Nat.succ (plus m k)'));
});
