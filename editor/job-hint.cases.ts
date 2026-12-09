import assert from 'node:assert/strict';
import test from 'node:test';
import { parseChapter } from '../campaign/schema.mjs';
import { nightlyTest } from '../test-support/nightly.ts';
import { campaignFixture, deferredGame, shiftFixtures } from './app/game-fixture.ts';
import { Game } from './app/state.ts';
import { plugOf } from './app/canvas/scene.ts';
import { portLayer } from './app/layers.ts';
import { rootOf } from './graph.ts';
import type { End, Outlet } from './graph.ts';
import { Shift } from './level.ts';
import { applyJobHint, hintSources, nextJobHint, strayText } from './job-hint.ts';

const shifts = campaignFixture();
const game = deferredGame(shifts);
// Nested applications, dependent inputs, recursion and container blueprints.
const HINTED = ['Implication/compose', 'Predicate/not_exists', 'Naturals/mul', 'FunctorsAndMonads/state_bind'];
nightlyTest('hints finish sampled jobs from their starting boards', () => {
  let replayed = 0;
  for (const [c, shift] of shifts.entries()) {
    for (let i = 0; i < shift.length; i++) {
      // A shift without layers must be solvable from what it shows.
      if (shift.chapter.layers !== false && !HINTED.includes(`${shift.chapter.id}/${shift.level(i).id}`)) continue;
      replayed++;
      game.open(c, i, true);
      assert.equal(game.solved, false, game.job.id);
      assert.equal(game.lean().ok, false, game.job.id);
      const starter = game.start();
      const { ref, unseen } = game.hintGuide(starter);
      const options = { starter, unseen, zones: shift.zones[i] };
      for (let remaining = ref.nodes.length * 3 + ref.wires.length; !game.solved; remaining--) {
        const step = nextJobHint(game.machine, ref, game.result.machines.at(-1)!.analysis, options);
        assert.ok(step.kind !== 'output' && step.kind !== 'socket' && remaining > 0, game.job.id + ': ' + JSON.stringify(step));
        if (game.flat && step.kind === 'wire') assert.equal(portLayer(game.layers, step.to.node, step.to.port), 0, game.job.id);
        game.applyHint(step);
        assert.equal(game.message, '', game.job.id);
      }
    }
  }
  assert.equal(replayed, HINTED.length - 1 + shifts.flatMap(s => s.chapter.layers === false ? s.chapter.levels : []).length);
});

function chain() {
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
  const open = next();
  assert.ok(open.kind === 'socket');
  assert.deepEqual(open.to, gap);
  const beforeProbe = structuredClone(game.machine);
  assert.deepEqual(hintSources(game.machine, gap, [input('hpq'), input('hp')], from => game.wireFits(from, gap)), [input('hpq')]);
  assert.deepEqual(game.machine, beforeProbe);
  assert.equal(game.wire(input('hp'), gap), undefined);
  const stuck = next();
  assert.ok(stuck.kind === 'output');
  assert.deepEqual(stuck.to, { node: root.id, port: { kind: 'result' } });
  const before = structuredClone(game.machine);
  assert.deepEqual(applyJobHint(game.machine, { kind: 'wire', from: input('hpq'), to }), { error: 'This socket is already wired' });
  assert.deepEqual(game.machine, before);
});

nightlyTest('hints finish a let as one blueprint feeding two Builds', () => {
  const shift = new Shift(parseChapter({ id: 'T', title: 'T', intro: 'i', levels: [{
    id: 'twice', title: 't', kind: 'theorem', statement: '(n : Nat) : Nat',
    allows: { constants: ['Nat.add'], match: false, self: false, build: true, lambda: true, blueprint: true },
    solution: 'let double := fun (x : Nat) => x + x; double (double n)' }] }, 'T'));
  const own = new Game([shift]);
  own.open(0, 0, true);
  const ref = shift.machine(0, { solution: true, locked: true });
  for (let remaining = 30; !own.solved; remaining--) {
    const step = nextJobHint(own.machine, ref, own.analysis, { starter: own.start() });
    assert.ok(step.kind !== 'output' && step.kind !== 'socket' && remaining > 0);
    own.applyHint(step);
  }
  const [zone, ...rest] = own.machine.nodes.filter(n => n.kind === 'lambda');
  assert.equal(rest.length, 0);
  assert.equal(own.machine.wires.filter(w => w.from.node === zone.id && w.to.port.kind === 'fn').length, 2);
});

test('off the reference path, the hint names what does not belong without editing the board', () => {
  const drafts = shiftFixtures('draft/shift2.json');
  const own = deferredGame(drafts);
  own.open(0, drafts[0].index.get('wrap')!, true);
  const root = rootOf(own.machine)!;
  assert.equal(own.place({ kind: 'const', name: 'Sum.inr' }, root.id), undefined);
  const right = own.machine.nodes.find(n => !n.locked && n.kind === 'const')!;
  assert.equal(own.wire({ node: right.id, port: { kind: 'out' } }, { node: root.id, port: { kind: 'result' } }), undefined);
  const guide = own.hintGuide(own.start());
  const named = () => {
    const before = structuredClone(own.machine);
    const step = nextJobHint(own.machine, guide.ref, own.analysis, { starter: own.start() });
    assert.deepEqual(own.machine, before);
    assert.ok((step.kind === 'output' || step.kind === 'socket') && step.stray);
    assert.equal(step.stray.node, right.id);
    assert.equal(strayText(own.machine, step.stray), 'The hint’s solution has no “right” here.');
  };
  named();
  assert.equal(own.wire({ node: root.id, port: { kind: 'port', port: root.ports[0].id } }, { node: right.id, port: { kind: 'arg', index: 2 } }), undefined);
  named();
});

test('a function zone’s hinted outline ends above the job’s output', () => {
  const drafts = shiftFixtures('draft/shift5.json');
  const own = deferredGame(drafts);
  for (const id of ['forall_trans', 'not_exists']) {
    own.open(0, drafts[0].index.get(id)!, true);
    const { ref, unseen } = own.hintGuide(own.start());
    const step = nextJobHint(own.machine, ref, own.analysis, { starter: own.start(), unseen });
    assert.ok(step.kind === 'block' && step.ref.kind === 'lambda', id);
    const box = own.hintLanding(step).box!;
    const out = plugOf(own.scene.byId.get(rootOf(own.machine)!.id), 'socket', 'result')!;
    assert.ok(box.h > 0 && box.y + box.h < Math.min(out.pill!.y, out.at.y), id);
  }
});
