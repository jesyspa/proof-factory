import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { implicitInfo, printInductive } from '../core/lean.ts';
import { printTacticDefinition } from '../core/lean-tactics.ts';
import { leanCore } from '../core/prelude.ts';
import { leanAccepts } from '../core/lean-batch.ts';
import { nightlyTest } from '../test-support/nightly.ts';
import { assignLayers, layerOf } from '../editor/app/layers.ts';
import { Shift } from '../editor/level.ts';
import { declareTypes } from './elaborate.mjs';
import { inferable, parseNoInfer } from './no-infer.mjs';
import { format, manifests, outlined } from './outline.mjs';
import { readChapter as load, readChapters } from './read.mjs';
import { parseChapter } from './schema.mjs';
import { floorOf, parseSolution, requirements } from './solution.mjs';

const chapters = readChapters();
const workshopChapters = readChapters('cub-fp-2026/');
const allChapters = [...chapters, ...workshopChapters];
test('each manifest outlines its chapters; run node campaign/outline.mjs to update', () => {
  for (const dir of manifests) {
    const { file, manifest } = outlined(dir);
    assert.equal(readFileSync(file, 'utf8'), format(manifest), `${dir}campaign.json`);
  }
});

const features = ['match', 'self', 'blueprint', 'build', 'lambda'];
const optional = ['numerals', 'map', 'bind', 'pi'];

// A constant's explicit arguments are its Π binders minus the ones Lean
// makes implicit. Each chapter's core has the chapter's own types.
function arityIn(core) {
  return (name) => {
    let type;
    try { type = core.declaration(name).type; } catch { return undefined; }
    let count = 0;
    for (; type.tag === 'pi'; type = type.body) count++;
    return count - (implicitInfo(core, name)?.skip ?? 0);
  };
}
const preludeArity = arityIn(leanCore());
function chapterArity(chapter) {
  const core = leanCore();
  declareTypes(core, chapter.types);
  return arityIn(core);
}

function leanSource(chapter) {
  const levels = chapter.levels.map(({ kind, id, statement, solution }) =>
    `${kind} ${id} ${statement} :=\n${solution.split('\n').map((line) => `  ${line}`).join('\n')}\n`);
  const types = (chapter.types ?? []).map(({ name, signature, constructors, fields }) => fields
    ? `structure ${name} ${signature} where\n${Object.entries(fields).map(([field, type]) => `  ${field} : ${type}\n`).join('')}`
    : `inductive ${name} ${signature} where\n${Object.entries(constructors).map(([ctor, text]) => `  | ${ctor} ${text}\n`).join('')}`);
  // A level may offer docks the solution does not need.
  return `set_option linter.unusedVariables false\n\nnamespace ${chapter.id}\n\n${[...types, ...levels].join('\n')}\nend ${chapter.id}\n`;
}

test('main campaign has nine chapters of 8–26 levels', () => {
  assert.equal(chapters.length, 9);
  for (const chapter of chapters) {
    assert.ok(chapter.levels.length >= 8 && chapter.levels.length <= 26, `${chapter.id}: ${chapter.levels.length} levels`);
  }
});

test('the cub-fp-2026 campaign lists its shifts in order', () => {
  assert.deepEqual(workshopChapters.map(({ id }) => id), ['workshop_wiring', 'workshop_numbers', 'workshop_lists']);
});

test('shifts and jobs have unique ids and valid job metadata', () => {
  assert.equal(new Set(allChapters.map(({ id }) => id)).size, allChapters.length);
  for (const chapter of allChapters) {
    assert.ok(chapter.levels.length > 0, `${chapter.id} has no jobs`);
    const ids = chapter.levels.map((l) => l.id);
    assert.equal(new Set(ids).size, ids.length, `${chapter.id} repeats an id`);
    for (const level of chapter.levels) {
      assert.ok(level.title, `${level.id} has no title`);
      assert.ok(level.star === undefined || typeof level.star === 'boolean', `${level.id}: star must be a boolean`);
      const sentences = (text) => text.match(/[.!?](\s|$)/g)?.length ?? 0;
      if (level.intro !== undefined) assert.ok(sentences(level.intro) >= 1 && sentences(level.intro) <= 3, `${level.id}: intro has ${sentences(level.intro)} sentences`);
      if (level.outro !== undefined) assert.ok(sentences(level.outro) >= 1 && sentences(level.outro) <= 4, `${level.id}: outro has ${sentences(level.outro)} sentences`);
      assert.ok(['theorem', 'def'].includes(level.kind), `${level.id}: kind ${level.kind}`);
      assert.deepEqual(Object.keys(level.allows).filter((k) => !optional.includes(k)).sort(), ['constants', ...features].sort(), `${level.id}: allows`);
      for (const k of optional) assert.ok(level.allows[k] === undefined || typeof level.allows[k] === 'boolean', `${level.id}: allows.${k}`);
    }
  }
});

test('each campaign opens with a scene or a first-job intro, which the welcome dialog shows', () => {
  for (const [shift] of [chapters, workshopChapters]) {
    const [first] = shift.levels;
    assert.ok(first.intro || shift.scenes?.some(({ before }) => before === first.id), `${shift.id}: nothing introduces the first job`);
  }
});

const shifts = new WeakMap();
function shiftFor(data) {
  if (!shifts.has(data)) shifts.set(data, new Shift(data));
  return shifts.get(data);
}

nightlyTest('starting blocks start on the floor the reference solution uses them on', () => {
  for (const chapter of allChapters) {
    const shift = shiftFor(chapter);
    chapter.levels.forEach((level, i) => {
      if (!level.startingBlocks) return;
      const machine = shift.machine(i, { solution: true, locked: true });
      const { analysis } = shift.check(i, machine).machines.at(-1);
      const layers = assignLayers(machine, analysis);
      for (const block of level.startingBlocks) {
        const kind = block.kind === 'built' ? 'build' : block.kind;
        const used = machine.nodes.filter((n) => !n.locked && n.kind === kind && (block.name === undefined || n.name === block.name))
          .map((n) => layerOf(layers, n.id));
        if (used.length) assert.ok(used.includes(block.level ?? 0), `${level.id}: ${block.name ?? block.kind} starts on floor ${block.level ?? 0}, the solution uses it on ${[...new Set(used)]}`);
      }
    });
  }
});

test('the main campaign highlights newly introduced controls that the job makes available', () => {
  const tools = { built: 'build', lambda: 'lambda', input: 'lambda', blueprint: 'blueprint', match: 'match', self: 'self', pi: 'pi', map: 'map', bind: 'bind', number: 'numerals' };
  const seen = new Set();
  for (const chapter of chapters) {
    for (const level of chapter.levels) {
      for (const control of level.highlights ?? []) {
        const tool = tools[control];
        assert.ok(tool ? level.allows[tool] : level.allows.constants.includes(control), `${level.id}: ${control} is unavailable`);
        const key = tool ? control : 'a named block';
        assert.ok(!seen.has(key), `${level.id}: ${control} was already introduced`);
        seen.add(key);
      }
    }
  }
});

test('logical connective palettes include all and only the relevant proof machines', () => {
  for (const { levels } of allChapters) {
    for (const { id, statement, solution, allows } of levels) {
      const proof = `${statement}\n${solution}`;
      const expected = [
        ...(/∧|\bAnd\b/.test(proof) ? ['And.intro', 'And.left', 'And.right'] : []),
        ...(/∨|\bOr\b|\bClassical\.em\b/.test(proof) ? ['Or.inl', 'Or.inr'] : []),
      ];
      assert.deepEqual(allows.constants.filter((name) => /^(And|Or)\./.test(name)).sort(), expected, id);
    }
  }
});

for (const chapter of [...allChapters, load('fixtures/zones.json')]) {
  nightlyTest(`${chapter.id}: solutions use only what their level allows`, () => {
    const zones = chapter.zones && shiftFor(chapter).zones;
    const docks = new Map();
    const constantArity = chapterArity(chapter);
    for (const [i, level] of chapter.levels.entries()) {
      const floor = floorOf(level.statement, level.solution);
      const arity = (name) => docks.get(name) ?? constantArity(name);
      for (const name of level.allows.constants) {
        assert.ok(arity(name) !== undefined, `${level.id}: palette constant ${name} is neither in the prelude nor an earlier level`);
      }
      const { needs, errors } = requirements(floor.body, floor.docks,
        { arity, self: { name: level.id, arity: floor.docks.length }, zones: zones?.[i],
          supplied: level.start?.detached && parseSolution(level.start.detached) });
      assert.deepEqual(errors, [], level.id);
      for (const name of needs.constants) {
        assert.ok(level.allows.constants.includes(name), `${level.id} uses ${name}, which its palette lacks`);
      }
      for (const feature of [...features, ...optional]) {
        assert.ok(!needs[feature] || level.allows[feature], `${level.id} needs ${feature}`);
      }
      docks.set(level.id, floor.docks.length);
    }
  });

  nightlyTest(`${chapter.id}: Lean 4.33 accepts every reference solution`, () => {
    const source = leanSource(chapter);
    leanAccepts(source);
  });
}

// Plain proofs, recursive proofs printed with induction, and ordinary definitions.
for (const chapter of chapters.filter(({ id }) => id === 'Implication' || id === 'Naturals')) {
  nightlyTest(`${chapter.id}: Lean 4.33 accepts the tactic exports of the reference solutions`, () => {
    const shift = shiftFor(chapter);
    const source = (chapter.types ?? []).map(({ name }) => printInductive(shift.core, name));
    for (const [i, level] of chapter.levels.entries()) {
      const { core, machines } = shift.check(i, shift.machine(i, { solution: true }));
      const { definition, lean } = machines.at(-1).verdict;
      assert.ok(definition, level.id);
      const text = printTacticDefinition(core, definition.name, { arity: shift.defs[i].docks.length, keepParameterNames: true });
      if (level.kind === 'def') assert.equal(text, lean, level.id);
      else {
        assert.match(text, / := by\n/, level.id);
        if (definition.decreasing !== undefined) assert.match(text, /\binduction /, level.id);
        assert.doesNotMatch(text, /\bsorry\b/, level.id);
      }
      source.push(text);
    }
    leanAccepts(`set_option linter.unusedVariables false\nnamespace ${chapter.id}\n${source.join('\n')}\nend ${chapter.id}\n`);
  });
}

test('a starting block cannot name a later job', () => {
  const data = load('implication.json');
  const level = data.levels[0];
  const later = data.levels[1].id;
  level.startingBlocks = [{ kind: 'const', name: later, x: 0, y: 0 }];
  assert.throws(() => new Shift(data).validate(), new RegExp(`Implication/${level.id}.*startingBlocks\\[0\\].*unavailable constant ${later}`));
});

test('a start must be well formed and not already solve the job', () => {
  const data = load('implication.json');
  for (const [start, error] of [
    [{ detached: 'not_an_input' }, /Implication\/first_delivery: start\.detached: Unknown name/],
    ['hp', /Implication\/first_delivery: start already solves the job/],
  ]) {
    data.levels[0].start = start;
    assert.throws(() => new Shift(data).validate(), error);
  }
});

test('scene boards elaborate, in every shift and the scene fixture', () => {
  for (const chapter of [...allChapters, load('fixtures/scenes.json')]) {
    if (chapter.scenes) shiftFor(chapter).validate();
  }
});

test('a broken scene fails at the field that broke it', () => {
  const read = () => JSON.parse(readFileSync(new URL('fixtures/scenes.json', import.meta.url), 'utf8'));
  const fails = (change, error) => {
    const data = read();
    change(data.scenes);
    assert.throws(() => new Shift(parseChapter(data, 'fixture')).validate(), error);
  };
  fails((s) => { s[1].before = 'nowhere'; }, /scenes\[1\] \(workshop\)\.before: expected a job of this shift or end, got nowhere/);
  fails((s) => { s[1].before = 'first_delivery'; }, /scenes\[1\] \(workshop\)\.before: a second scene before first_delivery/);
  fails((s) => { delete s[1].title; }, /scenes\[1\] \(workshop\)\.title/);
  fails((s) => { s[0].beats[2].board.term = 'p'; }, /scenes\[0\] \(opening\)\.beats\[2\]\.board\.term: This socket takes/);
  fails((s) => { s[0].beats[1].board.term = { detached: 'nope' }; }, /beats\[1\]\.board: Unknown name nope/);
  fails((s) => { s[1].beats[2].board.term = 'h (fun x => hqr (hpq x))'; delete s[1].beats[2].board.play; },
    /scenes\[1\] \(workshop\)\.beats\[2\]\.board\.term: shows the solution of ready_made_function/);
  fails((s) => { s[1].beats[0].board.focus = ['h', 'hz']; }, /beats\[0\]\.board\.focus\[1\]: the board has no hz/);
  fails((s) => { s[2].beats[0].board.open = ['hq']; }, /scenes\[2\] \(closing\)\.beats\[0\]\.board\.open\[0\]/);
});

// Names from Lean and logic books belong in a job's leanNote.
const leanVocabulary = new RegExp(String.raw`=>|\b(?:Lean|fun|logic|mathematicians|modus (?:ponens|tollens)|De Morgan|excluded middle|contrapositive|proof by cases|case analysis|induction|inductive|axiom|definitionally|dependent pattern|structural recursion|recursion|recursive|transitive|associativity|identity (?:function|law)|currying|functors?|monads?|predicates?|propositions?|witness)\b`, 'i');

test('intros, outros and captions leave Lean vocabulary to the Lean note', () => {
  const found = [];
  for (const chapter of [...chapters, load('fixtures/scenes.json')]) {
    const texts = [
      ['intro', chapter.intro],
      ...chapter.levels.flatMap((job) => [[`${job.id}.intro`, job.intro], [`${job.id}.outro`, job.outro]]),
      ...(chapter.scenes ?? []).flatMap((scene) => scene.beats.map((beat, i) => [`${scene.id}.beats[${i}].text`, beat.text])),
    ];
    for (const [at, text] of texts) {
      const word = text?.match(leanVocabulary);
      if (word) found.push(`${chapter.id} ${at}: ${word[0]}`);
    }
  }
  assert.deepEqual(found, []);
});

// The note is readable before the job is solved.
test('no Lean note contains its job\'s solution', () => {
  const squash = (text) => text.replace(/\s+/g, ' ').trim();
  // Whole names only, so that the solution `h` is not found inside “the”.
  const contains = (text, term) => squash(text).split(squash(term)).some((before, i, parts) =>
    i > 0 && !/[\w']$/.test(parts[i - 1]) && !/^[\w']/.test(before));
  const found = allChapters.flatMap((chapter) => chapter.levels
    .filter((job) => job.leanNote && contains(job.leanNote, job.solution))
    .map((job) => `${chapter.id} ${job.id}`));
  assert.deepEqual(found, []);
});

test('a noInfer rule must name an existing block input', () => {
  const data = load('implication.json');
  const docks = new Shift(data).defs[0].docks.length;
  for (const [entry, error] of [
    ['Nat.nope 0', /names an unknown constant/],
    ['Nat.succ 1', /past the block's 1 inputs/],
    [`Self ${docks}`, new RegExp(`past the block's ${docks} inputs`)],
    ['Classical.em', /is not "<block> <input index>"/],
    ['Build -1', /is not "<block> <input index>"/],
  ]) {
    data.levels[0].noInfer = [entry];
    assert.throws(() => new Shift(data).validate(), error, entry);
  }
  data.levels[0].noInfer = ['Build 3', 'Self 0', 'congrArg 4'];
  assert.deepEqual(new Shift(data).noInferRules[0], [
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
  assert.deepEqual(new Shift(data).zones[i].map, [
    { family: 'Crate', name: 'crate_map', first: false },
    { family: 'Option', name: 'option_map', first: true },
    { family: 'List', name: 'list_map', first: false },
  ]);
  const crateMap = data.levels.find(({ id }) => id === 'crate_map');
  crateMap.statement = '(α β : Type) (f : α → β) : Crate α → Crate β';
  crateMap.solution = 'fun box => Crate.mk (f (Crate.item box))';
  assert.throws(() => new Shift(data).validate(), /ContainerZones\/map_crate.*crate_map must have four explicit inputs/);
});

test('a permitted container implementation brings its own reference dependencies', () => {
  const shift = shiftFor(chapters.find(({ id }) => id === 'FunctorsAndMonads'));
  const i = shift.index.get('all_pairs');
  assert.deepEqual(shift.dependencies(i).map(j => shift.level(j).id), ['option_bind', 'append', 'list_bind']);
});

test('container zones unlock only after their implementation jobs', () => {
  const data = load('functors-monads.json');
  data.levels.find(({ id }) => id === 'option_bind').allows.bind = true;
  data.levels.find(({ id }) => id === 'state_bind').allows.bind = true;
  const shift = new Shift(data);
  for (const [id, expected] of [
    ['option_bind', []],
    ['chain_option', ['option_bind']],
    ['all_pairs', ['option_bind', 'list_bind']],
    ['state_bind', ['option_bind', 'list_bind']],
    ['count_twice', ['option_bind', 'list_bind', 'state_bind']],
  ]) {
    const i = shift.index.get(id);
    assert.deepEqual((shift.zones[i].bind ?? []).map(({ name }) => name), expected, id);
    const available = shift.workspace(i, shift.machine(i)).machines.slice(0, -1).map(({ name }) => name);
    for (const name of expected) assert.ok(available.includes(name), id);
  }
});

test('the solution check rejects what a floor cannot express', () => {
  const check = (statement, solution) => {
    const floor = floorOf(statement, solution);
    return requirements(floor.body, floor.docks, { arity: preludeArity, self: { name: 'self', arity: 1 } });
  };
  assert.deepEqual(check('(p q : Prop) (h : p ∨ q) : q ∨ p', 'Or.elim h Or.inr Or.inl').errors,
    ['Or.inr needs 1 arguments, got 0', 'Or.inl needs 1 arguments, got 0']);
  assert.deepEqual(check('(p : Prop) : p = p', 'rfl').errors, ['Unknown name rfl']);
  const { needs } = check('(p q : Prop) (hp : p) (h : p → q) : q ∧ (q → q)', 'And.intro (h hp) (fun x => x)');
  assert.deepEqual([needs.build, needs.lambda, needs.match, [...needs.constants]], [true, true, false, ['And.intro']]);
  const sums = check('(n : Nat) : n + 2 * n ≤ 3 * n', 'Nat.le.refl').needs;
  assert.deepEqual([sums.numerals, [...sums.constants]], [false, ['Nat.le.refl']]);
  const arithmetic = check('(n : Nat) : Nat', 'n + 2 * n').needs;
  assert.deepEqual([arithmetic.numerals, [...arithmetic.constants].sort()], [true, ['Nat.add', 'Nat.mul']]);
});

test('a chapter type states its types in full and uses its own parameters', () => {
  const declare = (constructors, signature = '(α : Type) : Type') =>
    declareTypes(leanCore(), [{ name: 'Box', signature, constructors }]);
  assert.throws(() => declare({ mk: '(x : _) : Box α' }), /state every type/);
  assert.throws(() => declare({ mk: '(x : α) : Box Nat' }), /own parameters/);
  declare({ mk: '(x : α) : Box α' });
});
