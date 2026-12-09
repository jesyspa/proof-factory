import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { implicitInfo, printInductive } from '../core/lean.ts';
import { printTacticDefinition } from '../core/lean-tactics.ts';
import { leanCore } from '../core/prelude.ts';
import { leanAccepts } from '../core/lean-batch.ts';
import { nightlyTest } from '../test-support/nightly.ts';
import { assignLayers, layerOf } from '../editor/app/layers.ts';
import { boardWords } from '../core/notation.ts';
import { Shift } from '../editor/level.ts';
import { declareTypes } from './elaborate.mjs';
import { ChapterJobs } from './jobs.mjs';
import { highlightProblems, paletteShapeProblems, paletteUseProblems, writingProblems } from './lints.mjs';
import { inferable, parseNoInfer } from './no-infer.mjs';
import { format, manifests, outlined } from './outline.mjs';
import { readChapter as load, readChapters } from './read.mjs';
import { readMoves } from './comments.mjs';
import { needsClosure, needsProblems, openShifts, reducedNeeds, shiftStates } from './needs.mjs';
import { allBeats, outlineOf, parseChapter, parseManifest } from './schema.mjs';
import { floorOf, parseSolution, parseStatement, requirements } from './solution.mjs';

const chapters = readChapters();
const workshopChapters = readChapters('cub-fp-2026/');
const classicChapters = readChapters('classic.json');
const allChapters = [...chapters, ...classicChapters.filter(({ id }) => !chapters.some((c) => c.id === id)), ...workshopChapters];
test('each manifest outlines its chapters; run node campaign/outline.mjs to update', () => {
  for (const dir of manifests) {
    const { file, manifest } = outlined(dir);
    assert.equal(readFileSync(file, 'utf8'), format(manifest), `${dir}campaign.json`);
  }
});

// Explicit argument counts of the prelude's constants.
const preludeArity = (name) => {
  const core = leanCore();
  let type;
  try { type = core.declaration(name).type; } catch { return undefined; }
  let count = 0;
  for (; type.tag === 'pi'; type = type.body) count++;
  return count - (implicitInfo(core, name)?.skip ?? 0);
};

/** @param {{ kind: string, id: string, statement: string, solution: string }} level */
const leanDeclaration = ({ kind, id, statement, solution }) =>
  `${kind} ${id} ${statement} :=\n${solution.split('\n').map((line) => `  ${line}`).join('\n')}\n`;
const librarySource = (chapter) => (chapter.library ?? []).map(leanDeclaration);

// Lean needs the scrutinee's index as a discriminant for these, which a solution cannot write.
// The export test below covers them.
const exportOnly = new Map([['Indexed', new Set(['first_item', 'rest_items', 'pair_up'])]]);

function leanSource(chapter) {
  const skipped = exportOnly.get(chapter.id);
  const levels = [...librarySource(chapter), ...chapter.levels.filter(({ id }) => !skipped?.has(id)).map(leanDeclaration)];
  const types = (chapter.types ?? []).map(({ name, signature, constructors, fields }) => fields
    ? `structure ${name} ${signature} where\n${Object.entries(fields).map(([field, type]) => `  ${field} : ${type}\n`).join('')}`
    : `inductive ${name} ${signature} where\n${Object.entries(constructors).map(([ctor, text]) => `  | ${ctor} ${text}\n`).join('')}`);
  // A level may offer docks the solution does not need.
  return `set_option linter.unusedVariables false\n\nnamespace ${chapter.id}\n\n${[...types, ...levels].join('\n')}\nend ${chapter.id}\n`;
}

// The main campaign's topics are being filled in, so some have fewer than six jobs for now.
test('campaign shifts have at most 26 levels, and the classic ones at least 6', () => {
  assert.equal(chapters.length, 17);
  assert.equal(classicChapters.length, 9);
  for (const chapter of [...chapters, ...classicChapters]) {
    assert.ok(chapter.levels.length <= 26, `${chapter.id}: ${chapter.levels.length} levels`);
  }
  for (const chapter of classicChapters) assert.ok(chapter.levels.length >= 6, `${chapter.id}: ${chapter.levels.length} levels`);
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
      assert.ok(['theorem', 'def'].includes(level.kind), `${level.id}: kind ${level.kind}`);
    }
  }
});

test('each campaign opens with a scene or a first-job intro', () => {
  for (const [shift] of [chapters, classicChapters, workshopChapters]) {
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

test('campaigns highlight newly introduced controls that the job makes available', () => {
  assert.deepEqual([chapters, classicChapters].flatMap(highlightProblems), []);
});

test('palettes are complete and offer the relevant proof machines', () => {
  assert.deepEqual(allChapters.flatMap((chapter) => chapter.levels.flatMap(paletteShapeProblems)), []);
});

for (const chapter of [...allChapters, load('fixtures/zones.json')]) {
  nightlyTest(`${chapter.id}: solutions use only what their level allows`, () => {
    assert.deepEqual(paletteUseProblems(chapter, chapter.zones && shiftFor(chapter).zones), []);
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
    const source = [...(chapter.types ?? []).map(({ name }) => printInductive(shift.core, name)), ...librarySource(chapter)];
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

// The export prints the discriminants that Lean needs, so each job's board export must compile.
nightlyTest('Indexed: Lean 4.33 accepts the board exports of the reference solutions', () => {
  const chapter = chapters.find(({ id }) => id === 'Indexed');
  const shift = shiftFor(chapter);
  const source = (chapter.types ?? []).map(({ name }) => printInductive(shift.core, name));
  for (const [i, level] of chapter.levels.entries()) {
    const { lean } = shift.check(i, shift.machine(i, { solution: true })).machines.at(-1).verdict;
    assert.ok(lean, level.id);
    source.push(lean);
  }
  leanAccepts(`set_option linter.unusedVariables false\nnamespace ${chapter.id}\n${source.join('\n')}\nend ${chapter.id}\n`);
});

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

function checkScenes(chapters) {
  for (const chapter of chapters) {
    if (!chapter.scenes) continue;
    const shift = shiftFor(chapter);
    ChapterJobs.prototype.validate.call(shift);
    shift.validateScenes();
  }
}

test('the scene fixture\'s boards elaborate', () => checkScenes([load('fixtures/scenes.json')]));

// Elaborating every scene board is nightly; reading them is cheap, so a term the
// board cannot read fails in the fast suite too.
test('every scene board reads', () => {
  for (const chapter of allChapters) for (const scene of chapter.scenes ?? []) for (const [b, { board }] of allBeats(scene).entries()) {
    if (!board) continue;
    const at = `${chapter.id}.scenes (${scene.id}).beats[${b}].board`;
    assert.doesNotThrow(() => parseStatement(board.statement), `${at}.statement`);
    const term = typeof board.term === 'string' ? board.term : board.term.detached;
    assert.doesNotThrow(() => parseSolution(term), `${at}.term`);
  }
});

// The author server checks a shift's scenes before it writes.
nightlyTest('scene boards elaborate in every shift', () => checkScenes(allChapters));

// Checking every starting board is slow; the author server does it before it writes.
nightlyTest('no starting board already solves its job', () => {
  for (const chapter of allChapters) shiftFor(chapter).validate();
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
  fails((s) => { s[0].beats[2].board.term = 'p'; }, /scenes\[0\] \(opening\)\.beats\[2\]\.board\.term: This input takes/);
  fails((s) => { s[0].beats[1].board.term = { detached: 'nope' }; }, /beats\[1\]\.board: Unknown name nope/);
  fails((s) => { s[1].beats[2].board.term = 'h (fun x => hqr (hpq x))'; delete s[1].beats[2].board.play; },
    /scenes\[1\] \(workshop\)\.beats\[2\]\.board\.term: shows part of the solution of ready_made_function/);
  // The inside of the zone alone, with its binder renamed, and one step of it fed from an input.
  for (const board of [{ statement: '(p q r : Prop) (hpq : p → q) (hqr : q → r) : p → r', term: 'fun x => hqr (hpq x)' },
    { statement: '(p q : Prop) (a : p) (hpq : p → q) : q', term: 'hpq a' }]) {
    fails((s) => { s[1].beats[1].board = board; }, /beats\[1\]\.board\.term: shows part of the solution of ready_made_function/);
  }
  fails((s) => { s[1].beats[0].board.focus = ['h', 'hz']; }, /beats\[0\]\.board\.focus\[1\]: the board has no hz/);
});

test('a scene with a short version names what it introduces, and the version reads', () => {
  const data = () => {
    const d = JSON.parse(readFileSync(new URL('fixtures/scenes.json', import.meta.url), 'utf8'));
    Object.assign(d.scenes[1], { introduces: 'workshop', short: [{ id: 'quick', text: 'The workshop again.', board: structuredClone(d.scenes[1].beats[0].board) }] });
    return d;
  };
  const shift = new Shift(parseChapter(data(), 'fixture'));
  shift.validate();
  assert.equal(shift.chapter.scenes[1].short[0].id, 'quick');
  const bad = (change, error) => { const d = data(); change(d.scenes[1]); assert.throws(() => parseChapter(d, 'fixture'), error); };
  bad((s) => { delete s.short; }, /\.introduces: `introduces` and `short` come together/);
  bad((s) => { delete s.introduces; }, /\.short: `introduces` and `short` come together/);
  bad((s) => { s.short = []; }, /short: expected at least one beat/);
  bad((s) => { s.short[0].id = s.beats[0].id; }, /short\[0\]\.id: duplicate beat/);
  const broken = data();
  broken.scenes[1].short[0].board.term = 'p';
  assert.throws(() => new Shift(parseChapter(broken, 'fixture')).validate(), /scenes\[1\] \(workshop\)\.short\[0\]\.board\.term: /);
});

// A key shared by one scene alone would never choose a version.
test('every key a scene introduces is shared by scenes of two shifts or one shift', () => {
  const users = new Map();
  for (const chapter of allChapters) for (const scene of chapter.scenes ?? []) {
    if (scene.introduces === undefined) continue;
    users.set(scene.introduces, new Set([...users.get(scene.introduces) ?? [], `${chapter.id}/${scene.id}`]));
  }
  for (const [key, scenes] of users) assert.ok(scenes.size >= 2, `${key} is introduced by ${[...scenes]} alone`);
});

test('an empty list in a scene does not give a job away', () => {
  const chapter = load('lists.json');
  chapter.scenes = [{ id: 'empty', before: 'map', title: 'Empty', beats: [{ caption: 'Empty.', board: { statement: ': List Nat', term: 'List.nil' } }] }];
  checkScenes([chapter]);
});

test('player text follows the writing rules', () => {
  const found = [[allChapters.filter((c) => !workshopChapters.includes(c)), true], [workshopChapters, false], [[load('fixtures/scenes.json')], true]].flatMap(([list, vocabulary]) =>
    list.flatMap((chapter) => writingProblems(chapter, { vocabulary, names: chapters.includes(chapter) }).map((problem) => ({ chapter: chapter.id, ...problem }))));
  assert.deepEqual(found, []);
});

test('the main campaign’s text avoids the words the game replaced', () => {
  const chapter = load('draft/numbers.json');
  const said = (text) => {
    chapter.levels[0].intro = text;
    return writingProblems(chapter, { names: true }).map(({ code, term }) => `${code} ${term}`);
  };
  const banned = (...terms) => terms.map((term) => `banned-word ${term}`);
  assert.deepEqual(said('Add one to each item.'), banned('item'));
  assert.deepEqual(said('A solved job is a block on its socket.'), banned('job', 'block', 'socket'));
  assert.deepEqual(said('Your build uses a Build, “flag as number” and a function zone.'), banned('build', 'function zone'));
  assert.deepEqual(said('Use in place on an arm of a Π zone.'), banned('arm', 'Π zone', 'Use in place'));
});

test('player text names an input only where the board shows it', () => {
  const chapter = load('draft/numbers.json');
  const job = chapter.levels.find(({ id }) => id === 'compose');
  chapter.levels[0].intro = 'Add one to `n`, or `x`.';
  assert.deepEqual(writingProblems(chapter, { names: true }).map(({ job, code, term }) => [job, code, term]),
    [['plus_one', 'hidden-name', 'n']]);
  assert.deepEqual(job.showNames, ['f', 'g']);
  assert.deepEqual(writingProblems(chapter).filter((p) => p.code === 'hidden-name'), []);
});

test('player text uses the board word for a constant', () => {
  const chapter = load('implication.json');
  chapter.title = 'Using `Eq.refl`';
  chapter.levels[0].outro = 'Apply Nat.succ. Nat.add and succ_add stay, as does `add Nat.zero n`.';
  chapter.levels[1].outro = 'Reuse `succ_add`.';
  assert.deepEqual(writingProblems(chapter).map((p) => [p.code, p.term]), [
    ['board-word', 'Eq.refl'], ['board-word', 'Nat.succ'], ['board-word', 'succ_add'],
  ]);
});

test('every job with a board word exists', () => {
  // The classic campaign's originals of reworked shifts keep their words.
  const jobs = new Set([...allChapters, ...classicChapters].flatMap((chapter) => chapter.levels.map((level) => level.id)));
  assert.deepEqual([...boardWords.keys()].filter((name) => !name.includes('.') && name !== 'congrArg' && !jobs.has(name)), []);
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
  const shift = shiftFor(classicChapters.find(({ id }) => id === 'FunctorsAndMonads'));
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

test('a library entry copies an earlier job of its campaign, with the types it names', () => {
  for (const list of [chapters, classicChapters]) {
    for (const [c, chapter] of list.entries()) {
      for (const { from, id, title, kind, statement, solution } of chapter.library ?? []) {
        const at = `${chapter.id}.library ${id}`;
        const source = list.find((earlier) => needsClosure(list, c).has(earlier.id) && earlier.id === from);
        assert.ok(source, `${at}: ${from} is not a shift it needs`);
        const job = source.levels.find((level) => level.id === id);
        assert.ok(job, `${at}: ${from} has no job ${id}`);
        assert.deepEqual({ title, kind, statement, solution }, { title: job.title, kind: job.kind, statement: job.statement, solution: job.solution }, at);
        for (const type of source.types ?? []) {
          if (!new RegExp(`\\b${type.name}\\b`).test(`${statement} ${solution}`)) continue;
          assert.deepEqual(chapter.types?.find(({ name }) => name === type.name), type, `${at}: declare ${type.name} as ${from} does`);
        }
      }
    }
  }
});

test('a job uses a library entry as a built earlier job', () => {
  const shift = new Shift(parseChapter({
    id: 'Library', title: 'Library', intro: 'A shift with a library.',
    library: [
      { from: 'Earlier', id: 'double', title: 'Double', kind: 'def', statement: '(n : Nat) : Nat', solution: 'n + n' },
      { from: 'Earlier', id: 'quadruple', title: 'Quadruple', kind: 'def', statement: '(n : Nat) : Nat', solution: 'double (double n)' },
    ],
    levels: [{
      id: 'four', title: 'Four', kind: 'theorem', statement: ': quadruple 1 = 4',
      allows: { constants: ['Eq.refl', 'quadruple'], match: false, self: false, build: false, lambda: false, blueprint: false, numerals: true },
      solution: 'Eq.refl 4',
    }],
  }, 'library')).validate();
  assert.deepEqual(shift.dependencies(0), [-2, -1]);
  assert.equal(shift.length, 1);
  assert.ok(shift.solved(0, shift.check(0, shift.machine(0, { solution: true }))));
  assert.ok(!shift.solved(0, shift.check(0, shift.machine(0))));
  assert.deepEqual(paletteUseProblems(shift.chapter), []);
});

// b needs a, c needs a and b, d needs nothing, and e has no `needs`, so it needs all four.
const stub = (id, star) => ({ id, ...(star ? { star } : {}) });
const tree = [
  { id: 'a', levels: [stub('a1'), stub('a2', true)] },
  { id: 'b', needs: ['a'], levels: [stub('b1')] },
  { id: 'c', needs: ['a', 'b'], levels: [stub('c1')] },
  { id: 'd', needs: [], levels: [stub('d1')] },
  { id: 'e', levels: [stub('e1')] },
];

test('a shift without needs builds on every shift before it, and needs reach through other needs', () => {
  assert.deepEqual([...needsClosure(tree, 4)].sort(), ['a', 'b', 'c', 'd']);
  assert.deepEqual([...needsClosure(tree, 3)], []);
  assert.deepEqual([...needsClosure(tree, 2)].sort(), ['a', 'b']);
});

test('a shift is open once the shifts it needs are complete, and stars are not required', () => {
  const open = (...done) => openShifts(tree, (shift, id) => done.includes(id));
  assert.deepEqual(open(), [true, false, false, true, false]);
  assert.deepEqual(open('a1'), [true, true, false, true, false], 'a2 is starred');
  assert.deepEqual(open('a1', 'b1'), [true, true, true, true, false]);
  assert.deepEqual(open('a1', 'b1', 'c1', 'd1'), [true, true, true, true, true]);
  assert.deepEqual(open('a2', 'b1'), [true, false, false, true, false], 'a1 is not starred');
});

test('needs must name shifts, avoid cycles and follow the order of chapters', () => {
  assert.deepEqual(needsProblems(tree), []);
  const problems = (...needs) => needsProblems(tree.slice(0, 3).map((shift, i) => ({ ...shift, needs: needs[i] })));
  assert.equal(problems(undefined, ['zzz'])[0].code, 'unknown');
  assert.equal(problems(['b'], ['a'])[0].code, 'cycle');
  assert.equal(problems(['a'])[0].code, 'itself');
  assert.equal(problems(['c'], undefined, [])[0].code, 'order');
});

test('a highlight is new only to the shifts that build on its shift', () => {
  const chapter = (id, needs, highlights) => ({ id, ...(needs ? { needs } : {}), levels: [{ id: `${id}1`, allows: { constants: [], build: true }, highlights }] });
  const problem = (chapters) => highlightProblems(chapters).map(({ chapter }) => chapter);
  assert.deepEqual(problem([chapter('a', [], ['built']), chapter('b', ['a'], ['built'])]), ['b']);
  assert.deepEqual(problem([chapter('a', [], ['built']), chapter('b', [], ['built'])]), []);
  assert.deepEqual(problem([chapter('a', [], ['built']), chapter('b', undefined, ['built'])]), ['b']);
});

test('every campaign lists its shifts after the shifts they need', () => {
  for (const list of [chapters, classicChapters, workshopChapters]) assert.deepEqual(needsProblems(list), []);
});

test('moves.json sends each moved job and scene to a shift file that has it', () => {
  const moves = readMoves();
  const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
  for (const [from, { to, jobs = {}, scenes = {} }] of Object.entries(moves)) {
    for (const [kind, key, moved] of [['job', 'levels', jobs], ['scene', 'scenes', scenes]]) {
      for (const [id, file] of Object.entries(moved)) {
        if (file === null) continue;
        assert.ok(read(file)[key]?.some((item) => item.id === id), `${from}: ${kind} ${id} is not in ${file}`);
      }
    }
    if (to) assert.ok(read(to), `${from}: ${to} is missing`);
  }
});

test('the map draws only the needs that other needs do not imply, and shifts show their state', () => {
  assert.deepEqual(reducedNeeds(tree, 2), ['b'], 'c needs a and b, and b builds on a');
  assert.deepEqual(reducedNeeds(tree, 4), ['c', 'd'], 'e needs everything before it');
  const states = (...done) => shiftStates(tree, (shift, id) => done.includes(id));
  assert.deepEqual(states(), ['open', 'locked', 'locked', 'open', 'locked']);
  assert.deepEqual(states('a1', 'b1'), ['complete', 'complete', 'open', 'open', 'locked']);
  assert.deepEqual(shiftStates([{ id: 'x', levels: [stub('x1'), stub('x2')] }], (_, id) => id === 'x1'), ['progress']);
});

test('a shift may name its track, programs or proofs, and the outline copies it', () => {
  const chapter = (track) => ({ id: 'a', title: 'A', intro: 'i', ...(track ? { track } : {}), levels: [{ id: 'a1', title: 'One', kind: 'theorem', statement: 'True', solution: 'trivial', allows: { constants: [] } }] });
  const parsed = (track) => parseChapter(chapter(track), 'a.json');
  assert.equal(parsed().track, undefined);
  assert.equal(parsed('proofs').track, 'proofs');
  assert.throws(() => parsed('theory'), /programs.*proofs/);
  assert.equal(outlineOf(parsed('proofs')).track, 'proofs');
  assert.equal('track' in outlineOf(parsed()), false);
  const manifest = (track) => ({ title: 'T', chapters: ['a.json'], outline: [{ id: 'a', title: 'A', ...(track ? { track } : {}), levels: [{ id: 'a1', title: 'One' }] }] });
  assert.equal(parseManifest(manifest('proofs')).outline[0].track, 'proofs');
  assert.throws(() => parseManifest(manifest('x')), /track/);
});

test('every level names the parts of a list case h and t, as the scenes do', () => {
  for (const chapter of chapters) {
    for (const level of chapter.levels) {
      for (const source of [level.start, level.solution].filter((s) => typeof s === 'string')) {
        for (const [, front, rest] of source.matchAll(/\| List\.cons (\S+) (\S+) =>/g)) {
          assert.ok(front === 'h' || front === '_', `${level.id}: front is ${front}`);
          assert.ok(rest === 't' || rest === '_', `${level.id}: rest is ${rest}`);
        }
      }
    }
  }
});
