import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { implicitArguments } from '../core/lean.mjs';
import { leanCore } from '../core/prelude.mjs';
import { floorOf, requirements } from './solution.mjs';

const load = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const campaign = load('campaign.json');
const chapters = campaign.chapters.map(load);
const features = ['match', 'self', 'blueprint', 'build', 'lambda'];

// A prelude constant's explicit arguments are its Π binders minus the ones
// Lean makes implicit.
const core = leanCore();
function preludeArity(name) {
  let type;
  try { type = core.declaration(name).type; } catch { return undefined; }
  let count = 0;
  for (; type.tag === 'pi'; type = type.body) count++;
  return count - (implicitArguments.get(name)?.skip ?? 0);
}

function leanSource(chapter) {
  const levels = chapter.levels.map(({ kind, id, statement, solution }) =>
    `${kind} ${id} ${statement} :=\n${solution.split('\n').map((line) => `  ${line}`).join('\n')}\n`);
  // A level may offer docks the solution does not need.
  return `set_option linter.unusedVariables false\n\nnamespace ${chapter.id}\n\n${levels.join('\n')}\nend ${chapter.id}\n`;
}

test('campaign has three chapters of 10–20 levels with unique ids', () => {
  assert.equal(chapters.length, 3);
  for (const chapter of chapters) {
    assert.ok(chapter.levels.length >= 10 && chapter.levels.length <= 20, `${chapter.id}: ${chapter.levels.length} levels`);
    const ids = chapter.levels.map((l) => l.id);
    assert.equal(new Set(ids).size, ids.length, `${chapter.id} repeats an id`);
    for (const level of chapter.levels) {
      assert.ok(level.title, `${level.id} has no title`);
      const sentences = (text) => text.match(/[.!?](\s|$)/g)?.length ?? 0;
      assert.ok(sentences(level.intro) >= 1 && sentences(level.intro) <= 3, `${level.id}: intro has ${sentences(level.intro)} sentences`);
      assert.ok(sentences(level.outro) >= 1 && sentences(level.outro) <= 4, `${level.id}: outro has ${sentences(level.outro)} sentences`);
      assert.ok(['theorem', 'def'].includes(level.kind), `${level.id}: kind ${level.kind}`);
      assert.deepEqual(Object.keys(level.allows).sort(), ['constants', ...features].sort(), `${level.id}: allows`);
    }
  }
});

for (const chapter of chapters) {
  test(`${chapter.id}: solutions use only what their level allows`, () => {
    const docks = new Map();
    for (const level of chapter.levels) {
      const floor = floorOf(level.statement, level.solution);
      const arity = (name) => docks.get(name) ?? preludeArity(name);
      for (const name of level.allows.constants) {
        assert.ok(arity(name) !== undefined, `${level.id}: palette constant ${name} is neither in the prelude nor an earlier level`);
      }
      const { needs, errors } = requirements(floor.body, floor.docks,
        { arity, self: { name: level.id, arity: floor.docks.length } });
      assert.deepEqual(errors, [], level.id);
      for (const name of needs.constants) {
        assert.ok(level.allows.constants.includes(name), `${level.id} uses ${name}, which its palette lacks`);
      }
      for (const feature of ['match', 'self', 'build']) {
        assert.ok(!needs[feature] || level.allows[feature], `${level.id} needs ${feature}`);
      }
      // An inner λ is either a λ zone or a blueprint; Lean cannot tell them apart.
      assert.ok(!needs.lambda || level.allows.lambda || level.allows.blueprint, `${level.id} needs a λ zone or blueprint`);
      docks.set(level.id, floor.docks.length);
    }
  });

  test(`${chapter.id}: Lean 4.33 accepts every reference solution`, () => {
    const source = leanSource(chapter);
    const lean = spawnSync('lean', ['+leanprover/lean4:v4.33.0', '--stdin'], { input: source, encoding: 'utf8' });
    assert.ifError(lean.error);
    assert.equal(lean.status, 0, `${lean.stdout}${lean.stderr}\n${source}`);
    assert.equal(lean.stdout + lean.stderr, '', source);
  });
}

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
});
