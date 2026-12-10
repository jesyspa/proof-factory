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

// Boards where blocks and tags leave a wire no room to run straight or to turn
// fully, or its ports stand further apart than a dot gives. No count may grow;
// lower one that shrinks.
const CROWDED: Record<string, number> = {
  'PredicateLogic/match_exists_build reference': 3,
  'Equality/congr_chain fresh': 1,
  'PredicateLogic/generalize reference': 1,
  'PredicateLogic/forall_trans fresh': 1,
  'PredicateLogic/forall_trans reference': 2,
  'PredicateLogic/match_exists reference': 1,
  'Polymorphism/spread fresh': 1,
  'Polymorphism/swap_twice fresh': 1,
  'PredicateLogic/moved_witness reference': 1,
  'Equality/symmetric fresh': 1,
  'Equality/symmetric reference': 1,
  'Equality/both_arguments fresh': 3,
  'Equality/both_arguments reference': 2,
  'Equality/through_witness fresh': 2,
  'Equality/through_witness reference': 2,
  'ComputationAndCases/both_false reference': 1,
  'ComputationAndCases/both_same fresh': 1,
  'InductionOnNumbers/add_succ reference': 1,
  'InductionOnNumbers/succ_congr reference': 1,
  'InductionOnNumbers/succ_add reference': 1,
  'InductionOnNumbers/add_assoc fresh': 1,
  'InductionOnNumbers/add_assoc reference': 1,
  'InductionOnNumbers/add_comm reference': 1,
  'InductivePredicates/even_add reference': 1,
  'IndexedData/first_item fresh': 1,
  'IndexedData/copies fresh': 1,
  'IndexedData/count fresh': 1,
  'IndexedData/count_is_index fresh': 2,
  'IndexedData/join fresh': 1,
  'IndexedData/flatten fresh': 1,
  'Polymorphism/swap reference': 1,
  'ListsAndTrees/append fresh': 1,
  'ClassicalLogic/excluded_middle reference': 1,
  'Equality/flip_rule fresh': 1,
  'Equality/flip_rule reference': 1,
  'Equality/chain_two fresh': 1,
  'Equality/congruence fresh': 1,
  'ComputationAndCases/two_plus_two reference': 1,
  'InductionOnNumbers/add_succ fresh': 1,
  'InductionOnNumbers/succ_add fresh': 1,
  'InductionOnNumbers/mul_one reference': 1,
  'InductionOnListsAndTrees/reverse_append_singleton fresh': 1,
  'InductionOnListsAndTrees/mirror_mirror fresh': 1,
  'InductivePredicates/even_or_next reference': 1,
  'IndexedData/copies reference': 1,
  'IndexedData/count_is_index reference': 2,
  'IndexedData/pair_up reference': 1,
  'IndexedData/unpair fresh': 1,
  'IndexedData/flatten reference': 1,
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
