import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { implicitInfo, printInductive } from '../core/lean.ts';
import { leanCore } from '../core/prelude.ts';
import { leanAccepts } from '../core/lean-batch.ts';
import { nightlyTest } from '../test-support/nightly.ts';
import { assignLayers, layerOf } from '../editor/app/layers.ts';
import { Shift } from '../editor/level.ts';
import { declareTypes } from './elaborate.mjs';
import { ChapterJobs } from './jobs.mjs';
import { highlightProblems, orderProblems, paletteShapeProblems, paletteUseProblems, writingProblems } from './lints.mjs';
import { inferable, parseNoInfer } from './no-infer.mjs';
import { format, manifests, outlined } from './outline.mjs';
import { readChapter as load, readChapters } from './read.mjs';
import { needsClosure, needsProblems, openShifts, reducedNeeds, shiftStates } from './needs.mjs';
import { allBeats, outlineOf, parseChapter, parseManifest } from './schema.mjs';
import { floorOf, parseSolution, parseStatement, requirements } from './solution.mjs';

const chapters = readChapters();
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
const exportOnly = new Map([['IndexedData', new Set(['first_item', 'pair_up'])]]);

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
test('campaign shifts have at most 26 levels', () => {
  assert.equal(chapters.length, 18);
  for (const chapter of chapters) {
    assert.ok(chapter.levels.length <= 26, `${chapter.id}: ${chapter.levels.length} levels`);
  }
});

test('shifts and jobs have unique ids and valid job metadata', () => {
  assert.equal(new Set(chapters.map(({ id }) => id)).size, chapters.length);
  for (const chapter of chapters) {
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

// Every level has an intro so the copy beside the board can connect it to the goal.
test('every campaign level has an intro', () => {
  for (const chapter of chapters) for (const level of chapter.levels) {
    assert.ok(level.intro?.trim(), `${chapter.id}/${level.id}: missing intro`);
  }
});

const shifts = new WeakMap();
function shiftFor(data) {
  if (!shifts.has(data)) shifts.set(data, new Shift(data));
  return shifts.get(data);
}

// Every goal formula with a logical connective or quantifier has a reading so
// the player can understand what the displayed notation asks them to prove.
test('proof goals with logical symbols have readings', () => {
  for (const chapter of chapters) chapter.levels.forEach((level, i) => {
    if (level.kind !== 'theorem') return;
    const { claim, reading } = shiftFor(chapter).target(i);
    assert.ok(claim, `${chapter.id}/${level.id}: missing proof goal formula`);
    if (/[∧∨→¬∀∃↔]/u.test(claim)) assert.ok(reading?.trim(), `${chapter.id}/${level.id}: missing reading for ${claim}`);
  });
});

nightlyTest('starting blocks start on the floor the reference solution uses them on', () => {
  for (const chapter of chapters) {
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
  assert.deepEqual([chapters].flatMap(highlightProblems), []);
});

test('palettes are complete and offer the relevant proof machines', () => {
  assert.deepEqual(chapters.flatMap((chapter) => chapter.levels.flatMap(paletteShapeProblems)), []);
});

for (const chapter of [...chapters, load('fixtures/zones.json'), load('fixtures/boards.json')]) {
  nightlyTest(`${chapter.id}: solutions use only what their level allows`, () => {
    assert.deepEqual(paletteUseProblems(chapter, chapter.zones && shiftFor(chapter).zones), []);
  });

  nightlyTest(`${chapter.id}: Lean 4.33 accepts every reference solution`, () => {
    const source = leanSource(chapter);
    leanAccepts(source);
  });
}

// The export prints the discriminants that Lean needs, so each job's board export must compile.
nightlyTest('IndexedData: Lean 4.33 accepts the board exports of the reference solutions', () => {
  const chapter = chapters.find(({ id }) => id === 'IndexedData');
  const shift = shiftFor(chapter);
  const source = (chapter.types ?? []).map(({ name }) => printInductive(shift.core, name));
  for (const [i, level] of chapter.levels.entries()) {
    const { lean } = shift.check(i, shift.machine(i, { solution: true })).machines.at(-1).verdict;
    assert.ok(lean, level.id);
    source.push(lean);
  }
  leanAccepts(`set_option linter.unusedVariables false\nnamespace ${chapter.id}\n${source.join('\n')}\nend ${chapter.id}\n`);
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
  for (const chapter of chapters) for (const scene of chapter.scenes ?? []) for (const [b, { board }] of allBeats(scene).entries()) {
    if (!board) continue;
    const at = `${chapter.id}.scenes (${scene.id}).beats[${b}].board`;
    assert.doesNotThrow(() => parseStatement(board.statement), `${at}.statement`);
    const term = typeof board.term === 'string' ? board.term : board.term.detached;
    assert.doesNotThrow(() => parseSolution(term), `${at}.term`);
  }
});

// The author server checks a shift's scenes before it writes.
nightlyTest('scene boards elaborate in every shift', () => checkScenes(chapters));

// Checking every starting board is slow; the author server does it before it writes.
nightlyTest('no starting board already solves its job', () => {
  for (const chapter of chapters) shiftFor(chapter).validate();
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
  const bubble = (ports) => ({ text: 'Ports', ports });
  fails((s) => { s[1].beats[0].bubble = bubble(['h', 'hz']); }, /beats\[0\]\.bubble\.ports\[1\]/);
  fails((s) => { s[1].beats[0].bubble = bubble([]); }, /beats\[0\]\.bubble\.ports/);
  fails((s) => { s[0].beats[0].bubble = bubble(['output']); }, /beats\[0\]\.bubble/);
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
  for (const chapter of chapters) for (const scene of chapter.scenes ?? []) {
    if (scene.introduces === undefined) continue;
    users.set(scene.introduces, new Set([...users.get(scene.introduces) ?? [], `${chapter.id}/${scene.id}`]));
  }
  for (const [key, scenes] of users) assert.ok(scenes.size >= 2, `${key} is introduced by ${[...scenes]} alone`);
});

test('player text follows the writing rules', () => {
  const found = [...chapters.map((chapter) => ({ chapter, names: true })), { chapter: load('fixtures/scenes.json'), names: false }]
    .flatMap(({ chapter, names }) => writingProblems(chapter, { names }).map((problem) => ({ chapter: chapter.id, ...problem })));
  assert.deepEqual(found.filter(({ code }) => code !== 'order'), []);
});

// Campaign text states what the game does and what the goal is. It never gives
// orders, even for one move or in a hint, because the player decides what to do
// and in what order.
test('no campaign sentence opens with a command verb', () => {
  const found = [...chapters, ...readChapters('sandbox/')]
    .flatMap((chapter) => orderProblems(chapter).map((problem) => ({ chapter: chapter.id, ...problem })));
  assert.deepEqual(found, []);
});

// The animation shows values moving along pipes. A blueprint takes no values,
// since it is put on a pipe rather than used, so a scene never animates a
// board that holds one.
test('no scene animates a board that holds a blueprint', () => {
  /** @param {any} t @returns {boolean} */
  const holdsBlueprint = (t) => {
    if (!t || typeof t !== 'object') return false;
    if (t.tag === 'fun') return true;
    if (t.tag === 'app' && t.fn.tag === 'fun') {
      const args = t.args.filter((a) => !a.named);
      return args.length < t.fn.binders.length || holdsBlueprint(t.fn.body) || args.some((a) => holdsBlueprint(a.value));
    }
    return Object.values(t).some((v) => Array.isArray(v) ? v.some(holdsBlueprint) : holdsBlueprint(v));
  };
  const animated = chapters.flatMap((chapter) => (chapter.scenes ?? []).flatMap((scene) => allBeats(scene).flatMap(({ id, board }) =>
    board?.play === 'run' || board?.play === 'deliver' ? [{ at: `${chapter.id}/${scene.id}/${id}`, term: typeof board.term === 'string' ? board.term : board.term.detached }] : [])));
  assert.ok(animated.length > 0);
  assert.deepEqual(animated.filter(({ term }) => holdsBlueprint(parseSolution(term))).map(({ at }) => at), []);
  assert.equal(holdsBlueprint(parseSolution('let f := fun x => Shape.turn x; f s')), true);
  assert.equal(holdsBlueprint(parseSolution('(fun x => Shape.turn x) s')), false);
});

test('level text states what the game does instead of ordering moves', () => {
  const chapter = load('fixtures/boards.json');
  const said = (text) => {
    chapter.levels[0].intro = text;
    return writingProblems(chapter, { names: true }).filter(({ code }) => code === 'order').length;
  };
  assert.equal(said('Select “paint” and choose Make blueprint.'), 1);
  assert.equal(said('Place a Match and pipe the pair to it.'), 1);
  assert.equal(said('Use the function on the shape, then use it on the result.'), 1);
  assert.equal(said('Make blueprint turns a block into a function. “paint” fills a shape, and a Build uses a function.'), 0);
  assert.equal(said('Make a list of the values, then the branch’s own value.'), 1);
  assert.equal(said('This board has room. Pipe the output.\n\nThen, add a second block.'), 2);
  assert.equal(said('`Build` takes a function. “turn” takes a shape.'), 0);
  assert.equal(said('Make blueprint.'), 1);
});

test('the command check reaches scene captions and bubbles in both versions', () => {
  const chapter = load('fixtures/scenes.json');
  const scene = chapter.scenes[0];
  scene.beats[0].text = 'Connect the ports.';
  scene.short = [{ id: 'short', text: 'Draw a zone.', bubble: { text: 'Fill this port.', ports: ['output'] } }];
  assert.deepEqual(orderProblems({ ...chapter, scenes: [scene] }).map(({ beat, field }) => [beat, field]), [
    [0, 'text'], [scene.beats.length, 'text'], [scene.beats.length, 'bubble'],
  ]);
});

test('the main campaign’s text avoids the words the game replaced', () => {
  const chapter = load('fixtures/boards.json');
  const said = (text) => {
    chapter.levels[0].intro = text;
    return writingProblems(chapter, { names: true }).filter(({ code }) => code === 'banned-word').map(({ code, term }) => `${code} ${term}`);
  };
  const banned = (...terms) => terms.map((term) => `banned-word ${term}`);
  assert.deepEqual(said('Add one to each item.'), banned('item'));
  assert.deepEqual(said('A solved job is a block on its socket.'), banned('job', 'socket'));
  assert.deepEqual(said('Your build uses a Build, “flag as number” and a function zone.'), banned('build', 'function zone'));
  assert.deepEqual(said('Wiring is done.'), banned('Wiring'));
  assert.deepEqual(said('Leave it unwired.'), banned('unwired'));
  assert.deepEqual(said('Use in place on an arm of a Π zone.'), banned('arm', 'Π zone', 'Use in place'));
});

test('player text names an input only where the board shows it', () => {
  const chapter = load('fixtures/boards.json');
  const job = chapter.levels.find(({ id }) => id === 'forall_trans');
  job.showNames = ['hp'];
  job.intro = 'Use `hp`, or `h`.';
  assert.deepEqual(writingProblems(chapter, { names: true }).filter((p) => p.code === 'hidden-name').map(({ job, term }) => [job, term]),
    [['forall_trans', 'h']]);
  assert.deepEqual(writingProblems(chapter).filter((p) => p.code === 'hidden-name'), []);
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

test('the solution check reads type notation in a term as the blocks it stands for', () => {
  const check = (solution) => {
    const floor = floorOf('(P : Nat → Prop) : Prop', solution);
    const { needs, errors } = requirements(floor.body, floor.docks, { arity: preludeArity });
    return { ...needs, constants: [...needs.constants].sort(), errors };
  };
  assert.deepEqual(check('∃ x, ¬P x'), check('Exists (fun x => Not (P x))'));
  assert.deepEqual(check('P 0 ∧ (P 1 ∨ P 2 = P 3)'), check('And (P 0) (Or (P 1) (Eq (P 2) (P 3)))'));
  assert.equal(check('P 0 → P 1').pi, true);
});

test('a chapter type states its types in full and uses its own parameters', () => {
  const declare = (constructors, signature = '(α : Type) : Type') =>
    declareTypes(leanCore(), [{ name: 'Box', signature, constructors }]);
  assert.throws(() => declare({ mk: '(x : _) : Box α' }), /state every type/);
  assert.throws(() => declare({ mk: '(x : α) : Box Nat' }), /own parameters/);
  declare({ mk: '(x : α) : Box α' });
});

test('a library entry copies an earlier job of its campaign, with the types it names', () => {
  for (const list of [chapters]) {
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
  assert.deepEqual(needsProblems(chapters), []);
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
          // A case inside another list case primes its names, to keep both in reach.
          assert.ok(/^(h'?|_)$/.test(front), `${level.id}: front is ${front}`);
          assert.ok(/^(t'?|_)$/.test(rest), `${level.id}: rest is ${rest}`);
        }
      }
    }
  }
});
