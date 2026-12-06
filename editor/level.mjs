// Campaign levels as workspaces. A level's floor has its statement fixed:
// docks, their types and the result type are locked. Earlier levels the
// floor may use come first, built from their reference solutions and hidden.
import { ChapterJobs } from '../campaign/jobs.mjs';
import { numeral } from '../core/notation.ts';
import { analyzeWorkspace } from './analyze.mjs';
import { importFloor } from './import.mjs';
import { blockBlueprintReference } from './job-hint.mjs';
import { VERSION, addWire, placePaletteNode, repair, rootOf } from './model.mjs';

// How often a floor uses each control a job can highlight.
export function controlUses(floor) {
  const uses = new Map();
  const add = (control, n = 1) => uses.set(control, (uses.get(control) ?? 0) + n);
  for (const n of floor.nodes) {
    if (n.locked) continue;
    add(n.kind !== 'const' ? n.kind : numeral(n.name) ? 'number' : n.name);
    if (n.kind === 'lambda') add('input', n.docks.length - 1);
    // Campaign λ zones are already blueprints when placed.
    if (n.blueprint && n.kind !== 'lambda') add('blueprint');
  }
  return uses;
}

// The highlighted controls the player has yet to use on this floor.
export function pendingHighlights(level, floor, start) {
  const uses = controlUses(floor), before = controlUses(start);
  return (level.highlights ?? []).filter((c) => (uses.get(c) ?? 0) <= (before.get(c) ?? 0));
}

export class Chapter extends ChapterJobs {
  constructor(chapter) {
    super(chapter);
    this.validate();
    this.defs.forEach(({ start, name }, i) => {
      if (start && this.solved(i, analyzeWorkspace(this.workspace(i))))
        throw new Error(`${chapter.id}/${name}: start already solves the job`);
    });
  }

  floor(i, { solution = false, locked = !solution } = {}) {
    const d = this.defs[i];
    const start = solution ? undefined : d.start;
    const floor = importFloor(solution ? d : { ...d, body: start?.body },
      { arity: this.arity, locked, zones: this.zones[i], detached: start?.detached, starter: !!start });
    if (!solution) {
      const root = rootOf(floor);
      for (const { x, y, level = 0, delivers, inputType, ...template } of this.chapter.levels[i].startingBlocks ?? []) {
        const node = placePaletteNode(floor, template, root.x + x, root.y + y, level, root.id);
        if (delivers) addWire(floor, { node: node.id, port: 'out' }, { node: root.id, port: 'result' });
        if (inputType !== undefined) {
          const from = root.docks.find((d) => d.name === inputType);
          addWire(floor, { node: root.id, port: `dock:${from.id}` }, { node: node.id, port: `type:${node.docks[0].id}` });
        }
      }
    }
    return floor;
  }

  hintFloor(i) {
    const floor = this.floor(i, { solution: true, locked: true });
    const { blueprint, lambda } = this.chapter.levels[i].allows;
    return blueprint && !lambda ? blockBlueprintReference(floor, this.floor(i)) : floor;
  }

  // The workspace for level i: hidden earlier levels, then the level's floor
  // (the player's saved one, the starting floor, or the reference solution).
  workspace(i, { saved, solution = false, locked = !solution } = {}) {
    const earlier = this.dependencies(i).map((j) => ({ ...this.floor(j, { solution: true }), hidden: true }));
    const own = saved ? (repair(saved), saved) : this.floor(i, { solution, locked });
    if (Object.keys(this.zones[i]).length) own.zones = this.zones[i];
    else delete own.zones;
    // The job's rules replace whatever the saved floor carries.
    const noInfer = this.noInferRules[i];
    if (noInfer.length) own.noInfer = noInfer;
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
    if (!a?.definition || !a.lean || a.errors.length) return false;
    return this.completes(i, analysis.core, a.definition, this.reference(i));
  }
}
