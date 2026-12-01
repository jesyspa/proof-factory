// Campaign levels as workspaces. A level's floor has its statement fixed:
// docks, their types and the result type are locked. Earlier levels the
// floor may use come first, built from their reference solutions and hidden.
import { behaviorVerdict } from '../campaign/behavior.mjs';
import { elaborateChapter } from '../campaign/elaborate.mjs';
import { leanCore } from '../core/prelude.mjs';
import { anyTerm, pi } from '../core/terms.mjs';
import { analyzeWorkspace } from './analyze.mjs';
import { CONTAINER_ZONES, containerFirst } from './container-zones.mjs';
import { importFloor } from './import.mjs';
import { blockBlueprintReference } from './job-hint.mjs';
import { VERSION, placePaletteNode, repair, rootOf } from './model.mjs';

const piArity = (type) => {
  let n = 0;
  for (; type.tag === 'pi'; type = type.body) n++;
  return n;
};

// The constants a term mentions.
function constants(term, into = new Set()) {
  if (term) anyTerm(term, (t) => { if (t.tag === 'const') into.add(t.name); return false; });
  return into;
}

export class Chapter {
  constructor(chapter) {
    this.chapter = chapter;
    this.core = leanCore();
    this.defs = elaborateChapter(chapter, this.core);
    this.index = new Map(chapter.levels.map((l, i) => [l.id, i]));
    this.zones = chapter.levels.map(({ allows, id }, i) => Object.fromEntries(
      Object.keys(CONTAINER_ZONES).filter((kind) => allows[kind]).flatMap((kind) => {
        const implementations = Object.entries(chapter.zones?.[kind] ?? {}).flatMap(([family, name]) => {
          const j = this.index.get(name);
          if (j !== undefined && j >= i) return [];
          const def = this.defs[j];
          const type = def ? def.docks.reduceRight((body, d) => pi(d.v, d.type, body), def.resultType)
            : this.core.declaration(name).type;
          const first = containerFirst(kind, family, type);
          if (first === undefined || this.arity(name) !== 4) {
            throw new Error(`${id}: ${name} has the wrong signature for a ${family} ${kind} zone`);
          }
          return [{ family, name, first }];
        });
        return implementations.length ? [[kind, implementations]] : [];
      })));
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
    const implementations = Object.values(this.zones[i]).flat().map(({ name }) => name);
    visit(i, [...this.mentions(i), ...this.chapter.levels[i].allows.constants, ...implementations]);
    return [...needed].sort((a, b) => a - b);
  }

  mentions(i) {
    const d = this.defs[i];
    const set = constants(d.body);
    constants(d.resultType, set);
    for (const dock of d.docks) constants(dock.type, set);
    return set;
  }

  floor(i, { solution = false, locked = !solution } = {}) {
    const d = this.defs[i];
    const floor = importFloor(solution ? d : { ...d, body: undefined }, { arity: this.arity, locked, zones: this.zones[i] });
    if (!solution) {
      const root = rootOf(floor);
      for (const { x, y, level = 0, ...template } of this.chapter.levels[i].startingBlocks ?? []) {
        placePaletteNode(floor, template, root.x + x, root.y + y, level, root.id);
      }
    }
    return floor;
  }

  hintFloor(i) {
    const floor = this.floor(i, { solution: true, locked: true });
    const { blueprint, lambda } = this.chapter.levels[i].allows;
    return blueprint && !lambda ? blockBlueprintReference(floor) : floor;
  }

  // The workspace for level i: hidden earlier levels, then the level's floor
  // (the player's saved one, the starting floor, or the reference solution).
  workspace(i, { saved, solution = false, locked = !solution } = {}) {
    const earlier = this.dependencies(i).map((j) => ({ ...this.floor(j, { solution: true }), hidden: true }));
    const own = saved ? (repair(saved), saved) : this.floor(i, { solution, locked });
    if (Object.keys(this.zones[i]).length) own.zones = this.zones[i];
    else delete own.zones;
    const { noInfer } = this.chapter.levels[i];
    if (noInfer) own.noInfer = noInfer;
    else delete own.noInfer;
    const { types } = this.chapter;
    return { version: VERSION, resultOnly: true, ...(types ? { types } : {}), floors: [...earlier, own] };
  }

  needsUpperFloors(i) {
    // The statement is built upstairs even when all of the player's work is on the ground floor.
    const workspace = this.workspace(i, { solution: true, locked: true });
    const floor = workspace.floors.at(-1);
    const a = analyzeWorkspace(workspace).floors.at(-1);
    return floor.nodes.some((n) => !n.locked && a.levels[n.id] > 0) ||
      floor.wires.some((w) => !w.locked && a.wireLevels[w.id] > 0);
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

  // The reference solution's definition, as the checker sees it.
  reference(i) {
    this.references ??= new Map();
    if (!this.references.has(i)) {
      const a = analyzeWorkspace(this.workspace(i, { solution: true })).floors.at(-1);
      this.references.set(i, a.definition && !a.errors.length ? a.definition : null);
    }
    return this.references.get(i);
  }

  solved(i, analysis) {
    const a = analysis.floors.at(-1);
    const expected = this.expectedType(i);
    if (!a?.definition || !a.lean || a.errors.length || !expected) return false;
    const { kind, id } = this.chapter.levels[i];
    const { core } = analysis;
    try {
      if (!core.convertible(a.definition.type, expected)) return false;
      return kind !== 'def' || behaviorVerdict(this.chapter.id, id, core, a.definition.name, this.reference(i)) === 'passed';
    } catch { return false; }
  }
}
