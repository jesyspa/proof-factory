// @ts-check
// A shift's jobs: the core with the shift's
// types, each job's terms and container implementations, which earlier jobs
// a job needs, and when a definition completes a job.
import { leanCore } from '../core/prelude.ts';
import { behaviorVerdict } from './behavior.mjs';
import { resolveContainerImplementations } from './container-implementations.mjs';
import { chapterElaborator } from './elaborate.mjs';
import { parseNoInfer, showNoInferRule } from './no-infer.mjs';
import { prerequisites } from './prerequisites.mjs';
import { parseStatement } from './solution.mjs';

/** @typedef {import('./schema.mjs').Chapter} Chapter */
/** @typedef {import('../core/checker.ts').Core} Core */
/** @typedef {import('../core/checker.ts').Definition} Definition */
/** @typedef {import('../core/terms.ts').Term} Term */
/** @typedef {import('./elaborate.mjs').LevelTerms} LevelTerms */
/** @typedef {import('./container-implementations.mjs').ContainerImplementations} ContainerImplementations */
/** @typedef {import('./no-infer.mjs').NoInferRule} NoInferRule */

/** @param {Term} t */
const piArity = (t) => {
  let n = 0;
  for (; t.tag === 'pi'; t = t.body) n++;
  return n;
};

// A list whose entries are computed on first read and kept. Indexing,
// `length` and iteration work as on an array; computing one entry may read
// others. Entries before 0 are read by index alone.
/** @template T @param {number} length @param {(i: number) => T} entry @param {number} [before] Entries at -before to -1. @returns {readonly T[]} */
export function lazyList(length, entry, before = 0) {
  /** @type {Map<number, T>} */
  const done = new Map();
  /** @param {number} i */
  const at = (i) => {
    if (!done.has(i)) done.set(i, entry(i));
    return /** @type {T} */ (done.get(i));
  };
  return new Proxy(/** @type {T[]} */ (Array.from({ length })), {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^(?:0|-?[1-9]\d*)$/.test(key) && Number(key) < length && Number(key) >= -before) return at(Number(key));
      return Reflect.get(target, key, receiver);
    },
  });
}

// Each job's terms, implementations and rules are built when the job, or a
// later job that uses it, is first opened. `validate` builds them all.
export class ChapterJobs {
  /** @param {Chapter} chapter */
  constructor(chapter) {
    /** @type {Chapter} */
    this.chapter = chapter;
    /** @type {Core} */
    this.core = leanCore();
    const levels = chapter.levels.length;
    /** The library entries, which come before job 0 at negative indices. */
    this.library = chapter.library ?? [];
    const before = this.library.length;
    /** @type {Map<string, number>} Jobs and library entries. */
    this.index = new Map([...this.library, ...chapter.levels].map((l, i) => [l.id, i - before]));
    const elaborator = chapterElaborator(chapter, this.core);
    /** A scene board's terms, with the names visible before job i. */
    this.boardTerms = elaborator.board;
    /** @type {readonly LevelTerms[]} */
    this.defs = lazyList(levels, elaborator.level, before);
    /** @type {readonly ContainerImplementations[]} Per job. */
    this.zones = lazyList(levels, (i) => resolveContainerImplementations(chapter, this.core, this.defs, this.index, i));
    /** @type {readonly NoInferRule[][]} Per job: the inputs the checker leaves for the player to wire. */
    this.noInferRules = lazyList(levels, (i) => {
      if (i < 0) return [];
      const { id, noInfer } = chapter.levels[i];
      const at = `${chapter.id}/${id}`;
      const rules = parseNoInfer(noInfer);
      for (const rule of rules) {
        const { block, index } = rule;
        const entry = `${at}: noInfer "${showNoInferRule(rule)}"`;
        // Build applies a function of any arity, so only its index's form is checked.
        const arity = block === 'build' ? Infinity : block === 'self' ? this.defs[i].docks.length : this.arity(block.const);
        if (arity === undefined) throw new Error(`${entry} names an unknown constant`);
        if (index >= arity) throw new Error(`${entry} is past the block's ${arity} inputs`);
      }
      return rules;
    }, before);
  }

  // Job i, or library entry i before job 0.
  /** @param {number} i */
  entry(i) { return i < 0 ? this.library[this.library.length + i] : this.chapter.levels[i]; }

  // Builds every job and checks what its authoring promises: each starting
  // block is available. Tests call this; play builds jobs on demand.
  validate() {
    const { chapter } = this;
    chapter.levels.forEach(({ id, startingBlocks }, i) => {
      const at = `${chapter.id}/${id}`;
      this.defs[i]; this.noInferRules[i];
      for (const [n, starter] of (startingBlocks ?? []).entries()) {
        const { kind } = starter;
        if ((kind === 'map' || kind === 'bind') && !this.zones[i][kind]?.length)
          throw new Error(`${at}: startingBlocks[${n}] has no available ${kind} implementation`);
        if (kind === 'lambda' && starter.inputType !== undefined && !this.defs[i].docks.some((d) => d.name === starter.inputType))
          throw new Error(`${at}: startingBlocks[${n}] takes its input type from unknown input ${starter.inputType}`);
        if (kind === 'const' && !/^\d+$/.test(starter.name ?? '')) {
          const j = this.index.get(starter.name ?? '');
          if (this.arity(starter.name ?? '') === undefined || (j !== undefined && j >= i))
            throw new Error(`${at}: startingBlocks[${n}] names unavailable constant ${starter.name}`);
        }
      }
      this.zones[i];
    });
    return this;
  }

  // A job's input count, or a prelude constant's; undefined for an unknown name.
  /** @param {string} name @returns {number | undefined} */
  arity = (name) => {
    const i = this.index.get(name);
    if (i !== undefined) return this.statementInputs(i);
    try { return piArity(this.core.declaration(name).type); } catch { return undefined; }
  };

  // Job i's input count, from its statement alone.
  /** @param {number} i */
  statementInputs(i) {
    let n = this.inputCounts.get(i);
    if (n === undefined) this.inputCounts.set(i, n = parseStatement(this.entry(i).statement).binders.length);
    return n;
  }
  /** @type {Map<number, number>} */
  inputCounts = new Map();

  // An example value may name an earlier job, such as a function for an input.
  /** @param {number} i @returns {number[]} The earlier jobs job i needs, in order. */
  dependencies(i) {
    const { allows, values = [] } = this.chapter.levels[i];
    const named = values.flatMap((row) => Object.values(row).flatMap((v) => v.match(/[\w.']+/g) ?? []));
    return prerequisites(i, this.index, this.defs, [...allows.constants, ...named], this.zones[i]);
  }

  // Whether a checked definition completes job i: its type is the reference
  // solution's, and a `def` passes the job's behavioral cases.
  /** @param {number} i @param {Core} core @param {Definition} definition @param {Definition | null} reference */
  completes(i, core, definition, reference) {
    if (!reference) return false;
    const { kind, id } = this.chapter.levels[i];
    try {
      if (!core.convertible(definition.type, reference.type)) return false;
      return kind !== 'def' || behaviorVerdict(this.chapter.id, id, core, definition.name, reference, this.statementInputs(i)) === 'passed';
    } catch { return false; }
  }
}
