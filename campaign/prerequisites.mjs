// @ts-check
import { anyTerm } from '../core/terms.ts';

/** @typedef {import('../core/terms.ts').Term} Term */
/** @typedef {{ body: Term; resultType: Term; docks: readonly { type: Term }[]; start?: { body: Term } }} Reference */

/** @param {Reference} reference */
function mentions({ body, resultType, docks, start }, includeStart = false) {
  /** @type {Set<string>} */
  const names = new Set();
  for (const term of [body, resultType, ...docks.map(({ type }) => type), ...(includeStart && start ? [start.body] : [])]) {
    anyTerm(term, (t) => {
      if (t.tag === 'const') names.add(t.name);
      return false;
    });
  }
  return names;
}

// Only the job being played needs its palette and permitted implementations.
// Hidden prerequisites are already built, so they contribute only the
// constants in their statements and references.
/**
 * @param {number} i
 * @param {ReadonlyMap<string, number>} index
 * @param {readonly Reference[]} references
 * @param {readonly string[]} palette
 * @param {Readonly<Record<string, readonly { name: string }[] | undefined>>} zones
 * @returns {number[]} Earlier jobs, in chapter order.
 */
export function prerequisites(i, index, references, palette, zones) {
  const implementations = Object.values(zones).flatMap((entries) => entries?.map(({ name }) => name) ?? []);
  return closure(i, [...mentions(references[i], true), ...palette, ...implementations], index, references);
}

// The jobs before `i` that a scene board's terms need.
/** @param {number} i @param {Reference} board @param {ReadonlyMap<string, number>} index @param {readonly Reference[]} references */
export const boardPrerequisites = (i, board, index, references) => closure(i, mentions(board), index, references);

/**
 * @param {number} i @param {Iterable<string>} names
 * @param {ReadonlyMap<string, number>} index @param {readonly Reference[]} references
 */
function closure(i, names, index, references) {
  /** @type {Set<number>} */
  const needed = new Set();
  /** @param {number} before @param {Iterable<string>} names */
  function visit(before, names) {
    for (const name of names) {
      const j = index.get(name);
      if (j === undefined || j >= before || needed.has(j)) continue;
      needed.add(j);
      visit(j, mentions(references[j]));
    }
  }
  visit(i, names);
  return [...needed].sort((a, b) => a - b);
}
