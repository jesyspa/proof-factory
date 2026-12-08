import assert from 'node:assert/strict';
import { readManifest } from '../../../campaign/read.mjs';
import { nightlyTest } from '../../../test-support/nightly.ts';
import type { Pt } from '../board.ts';
import { deferredGame, shiftFixtures } from '../game-fixture.ts';
import { JOG } from './routing.ts';

// The lengths of a path's short runs between turns.
function jogs(path: Pt[]): number[] {
  const turns = path.filter((p, i) => {
    const a = path[i - 1], b = path[i + 1];
    return !a || !b || Math.abs((p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x)) > 1e-6;
  });
  return turns.slice(2, -1).map((p, i) => Math.hypot(p.x - turns[i + 1].x, p.y - turns[i + 1].y)).filter(d => d > 0.5 && d < JOG - 0.5);
}

// Boards in the later shifts where blocks and tags leave a long wire no room to
// run straight or to turn fully. No count may grow; lower one that shrinks.
const CROWDED: Record<string, number> = {
  'Predicate/match_exists_build reference': 2,
  'Predicate/flip_rule fresh': 1,
  'Predicate/flip_rule reference': 1,
  'Predicate/congruence fresh': 1,
  'Predicate/congr_chain fresh': 1,
  'Predicate/congr_chain reference': 2,
  'Lists/map_append reference': 2,
  'Lists/map_map fresh': 2,
  'Lists/length_append reference': 1,
  'Lists/reverse_append_singleton reference': 1,
  'FunctorsAndMonads/map_then_bind fresh': 1,
};

nightlyTest('wires on campaign openings and reference solutions do not jog', () => {
  const game = deferredGame(shiftFixtures(...readManifest().chapters));
  const found = new Map<string, string[]>();
  for (const [c, shift] of game.outline.entries()) for (const [i, job] of shift.levels.entries()) {
    game.open(c, i, true);
    for (const phase of ['fresh', 'reference']) {
      if (phase === 'reference') game.load(game.shift.machine(i, { solution: true }));
      game.refineRoutes();
      found.set(`${shift.id}/${job.id} ${phase}`, game.scene.full!.wires.flatMap(({ wire: { from, to }, path }) =>
        jogs(path).map(d => `${from.node}.${from.port.kind} -> ${to.node}.${to.port.kind} ${d.toFixed(1)}`)));
    }
  }
  const wrong = [...found].filter(([board, list]) => list.length !== (CROWDED[board] ?? 0))
    .map(([board, list]) => `${board}: ${list.length} jogs, expected ${CROWDED[board] ?? 0}\n  ${list.join('\n  ')}`);
  assert.equal(wrong.length, 0, wrong.join('\n'));
});
