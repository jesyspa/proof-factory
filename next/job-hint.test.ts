import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapters } from '../campaign/read.mjs';
import { Game, loadShifts } from './app/state.ts';
import { rootOf } from './graph.ts';
import type { End, Outlet } from './graph.ts';
import { applyJobHint, blockBlueprintReference, hintSources, nextJobHint } from './job-hint.ts';

const shifts = loadShifts(readChapters());
// Nested applications, dependent inputs, recursion and container blueprints.
const HINTED = ['Implication/compose', 'Predicate/not_exists', 'Naturals/mul', 'FunctorsAndMonads/state_bind'];
test('hints finish sampled jobs from their starting boards', () => {
  const game = new Game(shifts, null, 'main', 0).resume();
  let replayed = 0;
  for (const [c, shift] of shifts.entries()) {
    for (let i = 0; i < shift.length; i++) {
      if (!HINTED.includes(`${shift.chapter.id}/${shift.level(i).id}`)) continue;
      replayed++;
      game.open(c, i, true);
      assert.equal(game.solved, false, game.job.id);
      assert.equal(game.lean().ok, false, game.job.id);
      const { allows } = game.job;
      const options = { starter: game.start(), zones: shift.zones[i] };
      let ref = shift.machine(i, { solution: true, locked: true });
      if (allows.blueprint && !allows.lambda) ref = blockBlueprintReference(ref, options.starter);
      for (let remaining = ref.nodes.length * 3 + ref.wires.length; !game.solved; remaining--) {
        const step = nextJobHint(game.machine, ref, game.result.machines.at(-1)!.analysis, options);
        assert.ok(step.kind !== 'output' && step.kind !== 'socket' && remaining > 0, game.job.id + ': ' + JSON.stringify(step));
        game.applyHint(step);
        assert.equal(game.message, '', game.job.id);
      }
    }
  }
  assert.equal(replayed, HINTED.length);
});

function chain() {
  const game = new Game(shifts).resume();
  game.open(0, shifts[0].index.get('choose_chain')!, true);
  const root = rootOf(game.machine)!;
  assert.equal(game.place({ kind: 'build' }, root.id), undefined);
  const build = game.machine.nodes.find(n => n.kind === 'build' && !n.locked)!;
  const input = (name: string): End<Outlet> => ({ node: root.id, port: { kind: 'port', port: root.ports.find(p => p.name === name)!.id } });
  const next = () => nextJobHint(game.machine, game.shift.machine(game.i, { solution: true, locked: true }), game.analysis, { starter: game.start() });
  return { game, root, build, input, next };
}

test('a partly built chain keeps the player’s choice of which Build to wire first', () => {
  for (const fn of ['hpq', 'hqr']) {
    const { game, build, input, next } = chain();
    const to = { node: build.id, port: { kind: 'fn' } } as const;
    assert.equal(game.wire(input(fn), to), undefined);
    const initial = game.machine.wires.find(w => w.to.node === build.id)!;
    for (let remaining = 10; !game.solved; remaining--) {
      const step = next();
      assert.ok(step.kind !== 'output' && step.kind !== 'socket' && remaining > 0);
      assert.equal(game.edit(m => applyJobHint(m, step).error), undefined);
      assert.deepEqual(game.machine.wires.find(w => w.id === initial.id), initial);
    }
  }
});

test('a different path points to an open socket, then the output when no socket is open', () => {
  const { game, root, build, input, next } = chain();
  const to = { node: build.id, port: { kind: 'fn' } } as const;
  assert.equal(game.wire(input('hp'), to), undefined);
  assert.equal(game.place({ kind: 'build' }, root.id), undefined);
  const unwired = game.machine.nodes.find(n => !n.locked && n.kind === 'build' && n.id !== build.id)!;
  const gap = { ...to, node: unwired.id };
  assert.deepEqual(next(), { kind: 'socket', to: gap });
  const beforeProbe = structuredClone(game.machine);
  assert.deepEqual(hintSources(game.machine, gap, [input('hpq'), input('hp')], from => game.wireFits(from, gap)), [input('hpq')]);
  assert.deepEqual(game.machine, beforeProbe);
  assert.equal(game.wire(input('hp'), gap), undefined);
  assert.deepEqual(next(), { kind: 'output', to: { node: root.id, port: { kind: 'result' } } });
  const before = structuredClone(game.machine);
  assert.deepEqual(applyJobHint(game.machine, { kind: 'wire', from: input('hpq'), to }), { error: 'This socket is already wired' });
  assert.deepEqual(game.machine, before);
});
