// Campaign levels as workspaces. A level's floor has its statement fixed:
// docks, their types and the result type are locked. Earlier levels the
// floor may use come first, built from their reference solutions and hidden.
import { elaborateChapter } from '../campaign/elaborate.mjs';
import { leanCore } from '../core/prelude.mjs';
import { anyTerm, app, constant, instantiate, lam, pi, variable } from '../core/terms.mjs';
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

const nat = constant('Nat');
const num = (n) => (n ? app(constant('Nat.succ'), num(n - 1)) : constant('Nat.zero'));
const list = (ns) => ns.reduceRight((tail, n) => app(constant('List.cons'), nat, num(n), tail), app(constant('List.nil'), nat));
const isConst = (t, name) => t.tag === 'const' && t.name === name;

// The k-th set of sample inputs for a definition's binders: Nat for a type,
// small numbers, lists of numbers and functions on numbers. Null when a
// binder takes something else, such as a proof.
function samples(core, type, k) {
  const args = [];
  for (let t = core.whnf(type), j = 0; t.tag === 'pi'; j++, t = core.whnf(instantiate(t, args.at(-1)))) {
    const d = core.whnf(t.domain);
    const pick = (k + j) % 4;
    const fn = () => {
      const x = variable('x');
      return lam(x, nat, pick % 2 ? app(constant('Nat.succ'), x) : app(constant('Nat.succ'), app(constant('Nat.succ'), x)));
    };
    if (d.tag === 'sort' && d.level === 1) args.push(nat);
    else if (isConst(d, 'Nat')) args.push(num([0, 1, 3, 2][pick]));
    else if (d.tag === 'app' && isConst(d.fn, 'List') && isConst(core.whnf(d.args[0]), 'Nat')) args.push(list([[], [1], [2, 0, 1], [0, 3]][pick]));
    else if (d.tag === 'pi' && isConst(core.whnf(d.domain), 'Nat') && isConst(core.whnf(d.body), 'Nat')) args.push(fn());
    else return null;
  }
  return args;
}

export class Chapter {
  constructor(chapter) {
    this.chapter = chapter;
    this.core = leanCore();
    this.defs = elaborateChapter(chapter, this.core);
    this.index = new Map(chapter.levels.map((l, i) => [l.id, i]));
    this.zones = chapter.levels.map(({ allows, id }, i) => Object.fromEntries(
      Object.keys(CONTAINER_ZONES).filter((kind) => allows[kind]).map((kind) => {
        const entries = Object.entries(chapter.zones?.[kind] ?? {});
        if (!entries.length) throw new Error(`${id}: no implementations for ${kind} zones`);
        return [kind, entries.map(([family, name]) => {
          const j = this.index.get(name);
          if (j !== undefined && j >= i) throw new Error(`${id}: ${name} is not an earlier job`);
          const def = this.defs[j];
          const type = def ? def.docks.reduceRight((body, d) => pi(d.v, d.type, body), def.resultType)
            : this.core.declaration(name).type;
          const first = containerFirst(kind, family, type);
          if (first === undefined || this.arity(name) !== 4) {
            throw new Error(`${id}: ${name} has the wrong signature for a ${family} ${kind} zone`);
          }
          return { family, name, first };
        })];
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
      for (const { x, y, ...template } of this.chapter.levels[i].startingBlocks ?? []) {
        placePaletteNode(floor, template, root.x + x, root.y + y, 0, root.id);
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
    return { version: VERSION, ...(types ? { types } : {}), floors: [...earlier, own] };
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

  // A floor wins when it checks and proves the level's statement. Any term
  // of a def's type would do that, so a def must also compute what the
  // reference solution computes on a few sample inputs.
  solved(i, analysis) {
    const a = analysis.floors.at(-1);
    const expected = this.expectedType(i);
    if (!a?.definition || !a.lean || a.errors.length || !expected) return false;
    try {
      if (!analysis.core.convertible(a.definition.type, expected)) return false;
      return this.chapter.levels[i].kind !== 'def' || this.agrees(i, analysis.core, a.definition.name);
    } catch { return false; }
  }

  agrees(i, core, name) {
    const ref = this.reference(i);
    if (!ref) return false;
    const refName = `${name}.reference`;
    try { core.declaration(refName); } catch { core.addDefinition({ name: refName, type: ref.type, body: ref.body }); }
    for (let k = 0; k < 4; k++) {
      const args = samples(core, ref.type, k);
      if (!args) return true;
      if (!core.convertible(app(constant(name), ...args), app(constant(refName), ...args))) return false;
    }
    return true;
  }
}
