// @ts-check
// A shift's jobs as both editors check them: the core with the shift's
// types, each job's terms and container implementations, which earlier jobs
// a job needs, and when a definition completes a job.
import { leanCore } from '../core/prelude.mjs';
import { behaviorVerdict } from './behavior.mjs';
import { resolveContainerImplementations } from './container-implementations.mjs';
import { elaborateChapter } from './elaborate.mjs';
import { prerequisites } from './prerequisites.mjs';

/** @typedef {import('../next/campaign-data.ts').Chapter} Chapter */
/** @typedef {import('../core/checker.mjs').Core} Core */
/** @typedef {import('../core/checker.mjs').Definition} Definition */
/** @typedef {import('../core/terms.mjs').Term} Term */
/** @typedef {import('./elaborate.mjs').LevelTerms} LevelTerms */
/** @typedef {import('./container-implementations.mjs').ContainerImplementations} ContainerImplementations */

/** @param {Term} t */
const piArity = (t) => {
  let n = 0;
  for (; t.tag === 'pi'; t = t.body) n++;
  return n;
};

export class ChapterJobs {
  /** @param {Chapter} chapter */
  constructor(chapter) {
    /** @type {Chapter} */
    this.chapter = chapter;
    /** @type {Core} */
    this.core = leanCore();
    /** @type {LevelTerms[]} */
    this.defs = elaborateChapter(chapter, this.core);
    /** @type {Map<string, number>} */
    this.index = new Map(chapter.levels.map((l, i) => [l.id, i]));
    /** @type {ContainerImplementations[]} Per job. */
    this.zones = resolveContainerImplementations(chapter, this.core, this.defs, this.index);
    chapter.levels.forEach(({ id, startingBlocks }, i) => {
      const at = `${chapter.id}/${id}`;
      for (const [n, starter] of (startingBlocks ?? []).entries()) {
        const { kind } = starter;
        if ((kind === 'map' || kind === 'bind') && !this.zones[i][kind]?.length)
          throw new Error(`${at}: startingBlocks[${n}] has no available ${kind} implementation`);
        if (kind === 'const') {
          const j = this.index.get(starter.name);
          if (this.arity(starter.name) === undefined || (j !== undefined && j >= i))
            throw new Error(`${at}: startingBlocks[${n}] names unavailable constant ${starter.name}`);
        }
      }
    });
  }

  // A job's input count, or a prelude constant's; undefined for an unknown name.
  /** @param {string} name @returns {number | undefined} */
  arity = (name) => {
    const i = this.index.get(name);
    if (i !== undefined) return this.defs[i].docks.length;
    try { return piArity(this.core.declaration(name).type); } catch { return undefined; }
  };

  /** @param {number} i @returns {number[]} The earlier jobs job i needs, in order. */
  dependencies(i) {
    return prerequisites(i, this.index, this.defs, this.chapter.levels[i].allows.constants, this.zones[i]);
  }

  // Whether a checked definition completes job i: its type is the reference
  // solution's, and a `def` passes the job's behavioral cases.
  /** @param {number} i @param {Core} core @param {Definition} definition @param {Definition | null} reference */
  completes(i, core, definition, reference) {
    if (!reference) return false;
    const { kind, id } = this.chapter.levels[i];
    try {
      if (!core.convertible(definition.type, reference.type)) return false;
      return kind !== 'def' || behaviorVerdict(this.chapter.id, id, core, definition.name, reference) === 'passed';
    } catch { return false; }
  }
}
