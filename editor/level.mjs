// Campaign levels as workspaces. A level's floor has its statement fixed:
// docks, their types and the result type are locked. Earlier levels the
// floor may use come first, built from their reference solutions and hidden.
import { behaviorCopy, behaviorCounterexample, behaviorExamples } from '../campaign/behavior.mjs';
import { behaviorGoal } from '../campaign/behavior-goals.mjs';
import { ChapterJobs } from '../campaign/jobs.mjs';
import { analyzeWorkspace } from './analyze.mjs';
import { importFloor } from './import.mjs';
import { blockBlueprintReference } from './job-hint.mjs';
import { VERSION, addWire, placePaletteNode, repair, rootOf } from './model.mjs';

export class Chapter extends ChapterJobs {
  floor(i, { solution = false, locked = !solution } = {}) {
    const d = this.defs[i];
    const floor = importFloor(solution ? d : { ...d, body: undefined }, { arity: this.arity, locked, zones: this.zones[i] });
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
    return blueprint && !lambda ? blockBlueprintReference(floor) : floor;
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
    return this.referenceData(i).definition;
  }

  referenceData(i) {
    this.references ??= new Map();
    if (!this.references.has(i)) {
      const { core, floors } = analyzeWorkspace(this.workspace(i, { solution: true }));
      const a = floors.at(-1);
      this.references.set(i, { core, definition: a.definition && !a.errors.length ? a.definition : null });
    }
    return this.references.get(i);
  }

  target(i) {
    const { id, kind } = this.chapter.levels[i];
    if (kind !== 'def') return null;
    const goal = behaviorGoal(this.chapter.id, id);
    const { core, definition } = this.referenceData(i);
    return { goal, examples: definition ? behaviorExamples(this.chapter.id, id, core, definition) : [] };
  }

  behaviorFeedback(i, analysis) {
    const { kind, id } = this.chapter.levels[i];
    const a = analysis.floors.at(-1);
    if (kind !== 'def' || !a?.definition || !a.lean || a.errors.length) return null;
    const reference = this.reference(i);
    let example;
    try {
      if (reference && analysis.core.convertible(a.definition.type, reference.type)) {
        example = behaviorCounterexample(this.chapter.id, id, analysis.core, a.definition.name, reference);
      }
    } catch { /* Without a reliable comparison, report only type-checking. */ }
    return example ? { message: behaviorCopy.wrong, example } : { message: behaviorCopy.untested };
  }

  solved(i, analysis) {
    const a = analysis.floors.at(-1);
    if (!a?.definition || !a.lean || a.errors.length) return false;
    return this.completes(i, analysis.core, a.definition, this.reference(i));
  }
}
