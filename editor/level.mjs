// Campaign levels as workspaces. A level's floor has its statement fixed:
// docks, their types and the result type are locked. Earlier levels the
// floor may use come first, built from their reference solutions and hidden.
import { elaborateChapter } from '../campaign/elaborate.mjs';
import { leanCore } from '../core/prelude.mjs';
import { analyzeWorkspace } from './analyze.mjs';
import { importFloor } from './import.mjs';
import { VERSION } from './model.mjs';

const piArity = (type) => {
  let n = 0;
  for (; type.tag === 'pi'; type = type.body) n++;
  return n;
};

// The constants a term mentions.
function constants(term, into = new Set()) {
  if (!term || typeof term !== 'object') return into;
  if (term.tag === 'const') into.add(term.name);
  for (const value of Object.values(term)) {
    if (Array.isArray(value)) value.forEach((x) => constants(x, into));
    else if (value && typeof value === 'object' && value.tag !== 'var') constants(value, into);
  }
  return into;
}

export class Chapter {
  constructor(chapter) {
    this.chapter = chapter;
    this.core = leanCore();
    this.defs = elaborateChapter(chapter, this.core);
    this.index = new Map(chapter.levels.map((l, i) => [l.id, i]));
  }

  arity = (name) => {
    const i = this.index.get(name);
    if (i !== undefined) return this.defs[i].docks.length;
    try { return piArity(this.core.declaration(name).type); } catch { return undefined; }
  };

  // Earlier levels that level i reaches through its statement, palette or
  // solution, and through theirs, in chapter order.
  dependencies(i) {
    const needed = new Set();
    const visit = (j, roots) => {
      for (const name of roots) {
        const k = this.index.get(name);
        if (k === undefined || k >= j || needed.has(k)) continue;
        needed.add(k);
        visit(k, this.mentions(k));
      }
    };
    visit(i, [...this.mentions(i), ...this.chapter.levels[i].allows.constants]);
    return [...needed].sort((a, b) => a - b);
  }

  mentions(i) {
    const d = this.defs[i];
    const set = constants(d.body);
    constants(d.resultType, set);
    for (const dock of d.docks) constants(dock.type, set);
    return set;
  }

  floor(i, { solution = false } = {}) {
    const d = this.defs[i];
    return importFloor(solution ? d : { ...d, body: undefined }, { arity: this.arity, locked: !solution });
  }

  // The workspace for level i: hidden earlier levels, then the level's floor
  // (the player's saved one, or the bare statement, or the reference solution).
  workspace(i, { saved, solution = false } = {}) {
    const earlier = this.dependencies(i).map((j) => ({ ...this.floor(j, { solution: true }), hidden: true }));
    const own = saved ?? this.floor(i, { solution });
    return { version: VERSION, floors: [...earlier, own] };
  }

  // The level's type, as the checker sees the reference solution.
  expectedType(i) {
    this.expected ??= new Map();
    if (!this.expected.has(i)) {
      const a = analyzeWorkspace(this.workspace(i, { solution: true })).floors.at(-1);
      this.expected.set(i, a.definition && !a.errors.length ? a.definition.type : null);
    }
    return this.expected.get(i);
  }

  // A floor wins when it checks and proves the level's statement.
  solved(i, analysis) {
    const a = analysis.floors.at(-1);
    const expected = this.expectedType(i);
    if (!a?.definition || !a.lean || a.errors.length || !expected) return false;
    try { return analysis.core.convertible(a.definition.type, expected); } catch { return false; }
  }
}
