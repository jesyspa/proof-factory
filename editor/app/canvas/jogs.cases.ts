import assert from 'node:assert/strict';
import { readManifest } from '../../../campaign/read.mjs';
import { nightlyTest } from '../../../test-support/nightly.ts';
import type { Pt } from '../board.ts';
import { deferredGame, shiftFixtures } from '../game-fixture.ts';
import { JOG } from './routing.ts';
import { shapeFaults } from './shape-faults.ts';

// The lengths of a path's short runs between turns.
function jogs(path: Pt[]): number[] {
  const turns = path.filter((p, i) => {
    const a = path[i - 1], b = path[i + 1];
    return !a || !b || Math.abs((p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x)) > 1e-6;
  });
  return turns.slice(2, -1).map((p, i) => Math.hypot(p.x - turns[i + 1].x, p.y - turns[i + 1].y)).filter(d => d > 0.5 && d < JOG - 0.5);
}

// Boards where blocks and tags leave a wire no room to run straight or to turn
// fully, or its ports stand further apart than a dot gives. No count may grow;
// lower one that shrinks.
const CROWDED: Record<string, number> = {
  'Polymorphism/spread fresh': 1,
  'Polymorphism/swap_twice fresh': 1,
  'ComputationAndCases/both_false reference': 1,
  'IndexedData/count_is_index fresh': 1,
  'Polymorphism/swap reference': 1,
  'Equality/flip_rule fresh': 1,
  'Equality/flip_rule reference': 1,
  'ComputationAndCases/two_plus_two reference': 1,
  'InductivePredicates/even_or_next reference': 1,
};

nightlyTest('campaign openings and reference solutions keep the terraced shape and wires do not jog', () => {
  const game = deferredGame(shiftFixtures(...readManifest().chapters));
  const found = new Map<string, string[]>(), faults: string[] = [];
  for (const [c, shift] of game.outline.entries()) for (const [i, job] of shift.levels.entries()) {
    game.open(c, i, true);
    for (const phase of ['fresh', 'reference']) {
      if (phase === 'reference') game.load(game.shift.machine(i, { solution: true }));
      game.refineRoutes();
      faults.push(...shapeFaults(game.scene.full!).map(f => `${shift.id}/${job.id} ${phase}: ${f}`));
      found.set(`${shift.id}/${job.id} ${phase}`, game.scene.full!.wires.flatMap(({ wire: { from, to }, path }) =>
        jogs(path).map(d => `${from.node}.${from.port.kind} -> ${to.node}.${to.port.kind} ${d.toFixed(1)}`)));
    }
  }
  assert.deepEqual(faults, []);
  const wrong = [...found].filter(([board, list]) => list.length !== (CROWDED[board] ?? 0))
    .map(([board, list]) => `${board}: ${list.length} jogs, expected ${CROWDED[board] ?? 0}\n  ${list.join('\n  ')}`);
  assert.equal(wrong.length, 0, wrong.join('\n'));
});
