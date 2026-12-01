// @ts-check
// A job's `noInfer`: inputs the checker must leave for the player to wire.
// Authored as `"<block> <i>"`, for input i (from 0, implicit inputs counted)
// of a constant, of Self or of Build.

/** @typedef {{ const: string } | 'self' | 'build'} NoInferBlock */
/** @typedef {{ block: NoInferBlock, index: number }} NoInferRule */
/** @typedef {'const' | 'self' | 'build'} RuleBlockKind */

/**
 * Parses one authored entry. Throws on an entry that is not `"<block> <i>"`.
 * @param {string} entry
 * @returns {NoInferRule}
 */
export function parseNoInferEntry(entry) {
  const match = /^(\S+) (0|[1-9][0-9]*)$/.exec(entry);
  if (!match) throw new Error(`noInfer entry "${entry}" is not "<block> <input index>"`);
  const [, name, index] = match;
  /** @type {NoInferBlock} */
  const block = name === 'Self' ? 'self' : name === 'Build' ? 'build' : { const: name };
  return { block, index: Number(index) };
}

/** @param {readonly string[] | undefined} entries @returns {NoInferRule[]} */
export const parseNoInfer = (entries = []) => entries.map(parseNoInferEntry);

/** @param {NoInferRule} rule */
export const showNoInferRule = ({ block, index }) =>
  `${block === 'self' ? 'Self' : block === 'build' ? 'Build' : block.const} ${index}`;

/**
 * Whether the checker may infer input `index` of a block. Only a constant's,
 * Self's or Build's inputs can be listed; every other input stays inferable.
 * @param {readonly NoInferRule[]} rules
 * @param {RuleBlockKind | string} kind
 * @param {string | undefined} name The constant's name, for a `const` block.
 * @param {number} index
 */
export function inferable(rules, kind, name, index) {
  return !rules.some(({ block, index: i }) => i === index &&
    (typeof block === 'string' ? block === kind : kind === 'const' && block.const === name));
}
