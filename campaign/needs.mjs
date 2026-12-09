// @ts-check
// Which shifts build on which. A shift's `needs` lists the ids of the shifts it
// builds on; a shift without `needs` builds on every shift before it in the
// manifest's `chapters`. Everything that used to rely on that order asks here.

/** @typedef {{ id: string, needs?: string[], levels: { id: string, star?: boolean }[] }} Shifted */

/** The ids of the shifts shift `c` directly needs. @param {readonly Shifted[]} shifts @param {number} c @returns {string[]} */
export const needsOf = (shifts, c) => shifts[c].needs ?? shifts.slice(0, c).map(({ id }) => id);

/** The ids of every shift that shift `c` builds on, directly or not. @param {readonly Shifted[]} shifts @param {number} c @returns {Set<string>} */
export function needsClosure(shifts, c) {
  /** @type {Set<string>} */
  const found = new Set();
  const todo = [...needsOf(shifts, c)];
  for (let id = todo.pop(); id !== undefined; id = todo.pop()) {
    if (found.has(id)) continue;
    found.add(id);
    const at = shifts.findIndex((s) => s.id === id);
    if (at >= 0) todo.push(...needsOf(shifts, at));
  }
  return found;
}

/**
 * The ids of the shifts shift `c` needs that no other of its needs builds on
 * already: the dependencies worth drawing, since the rest follow from them.
 * @param {readonly Shifted[]} shifts @param {number} c @returns {string[]}
 */
export function reducedNeeds(shifts, c) {
  const needs = needsOf(shifts, c);
  const closures = new Map(needs.map((id) => [id, needsClosure(shifts, shifts.findIndex((s) => s.id === id))]));
  return needs.filter((id) => !needs.some((other) => other !== id && closures.get(other)?.has(id)));
}

/** @typedef {'complete' | 'progress' | 'open' | 'locked'} ShiftState */

/**
 * Where each shift stands, by position: complete, started (some job solved),
 * open (every shift it needs is complete) or locked.
 * @param {readonly Shifted[]} shifts
 * @param {(shift: string, job: string) => boolean} solved
 * @returns {ShiftState[]}
 */
export function shiftStates(shifts, solved) {
  const open = openShifts(shifts, solved);
  return shifts.map((s, c) => s.levels.every((job) => job.star || solved(s.id, job.id)) ? 'complete'
    : !open[c] ? 'locked' : s.levels.some((job) => solved(s.id, job.id)) ? 'progress' : 'open');
}

/**
 * Which shifts are open, by position, given what the player has solved. A shift
 * is open when every shift it needs is complete; a shift is complete when every
 * job without `star` is solved.
 * @param {readonly Shifted[]} shifts
 * @param {(shift: string, job: string) => boolean} solved
 * @returns {boolean[]}
 */
export function openShifts(shifts, solved) {
  const complete = new Map(shifts.map((s) => [s.id, s.levels.every((job) => job.star || solved(s.id, job.id))]));
  return shifts.map((_, c) => needsOf(shifts, c).every((id) => complete.get(id) ?? false));
}

/**
 * What is wrong with the shifts' `needs`, given in the order of `chapters`:
 * a name that is no shift, a cycle, and a shift listed before one it needs.
 * @param {readonly Shifted[]} shifts @returns {{ shift: string, code: string, message: string }[]}
 */
export function needsProblems(shifts) {
  /** @type {{ shift: string, code: string, message: string }[]} */
  const found = [];
  const position = new Map(shifts.map(({ id }, c) => [id, c]));
  shifts.forEach(({ id, needs }, c) => {
    for (const need of needs ?? []) {
      if (!position.has(need)) found.push({ shift: id, code: 'unknown', message: `needs ${need}, which is not a shift of the campaign` });
      else if (need === id) found.push({ shift: id, code: 'itself', message: 'needs itself' });
      else if (needsClosure(shifts, /** @type {number} */ (position.get(need))).has(id)) found.push({ shift: id, code: 'cycle', message: `needs ${need}, which needs it back` });
      else if (/** @type {number} */ (position.get(need)) > c) found.push({ shift: id, code: 'order', message: `is listed before ${need}, which it needs` });
    }
  });
  return found;
}
