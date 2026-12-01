// Jobs on the machine model. A job's floor is a machine whose statement (the
// inputs, their types and the result type) is locked; earlier jobs it can
// use come first as hidden machines built from their reference solutions.
import { elaborateChapter } from '../campaign/elaborate.mjs';
import type { Chapter as ChapterData, Level, LevelTerms } from '../campaign/elaborate.mjs';
import type { Core, Definition } from '../core/checker.mjs';
import { leanCore } from '../core/prelude.mjs';
import { anyTerm, app, constant, instantiate, lam, pi, variable } from '../core/terms.mjs';
import type { Term } from '../core/terms.mjs';
import { alphaEqual } from '../core/unify.mjs';
import { Type } from '../core/terms.mjs';
import { importMachine, parseNoInfer } from './import.ts';
import type { Machine, Workspace } from './graph.ts';
import { elaborateWorkspace } from './workspace.ts';
import type { WorkspaceResult } from './workspace.ts';

export type ContainerKind = 'map' | 'bind';
export const CONTAINER_KINDS: readonly ContainerKind[] = ['map', 'bind'];
// A container zone: a constant taking the container and a function, with the
// item types first. `first` says the container comes before the function.
export interface Implementation { family: string; name: string; first: boolean }

const piArity = (t: Term) => {
  let n = 0;
  for (; t.tag === 'pi'; t = t.body) n++;
  return n;
};

// The signature `(α β : Type) → F α → (α → β) → F β` (or `(α → F β)` for a
// bind), in either argument order. Undefined for any other signature.
export function containerFirst(kind: ContainerKind, family: string, type: Term): boolean | undefined {
  const A = variable('α'), B = variable('β');
  const F = (item: Term) => app(constant(family), item);
  const arrow = (domain: Term, body: Term) => pi(variable('unused'), domain, body);
  const fn = arrow(A, kind === 'bind' ? F(B) : B);
  const signature = (a: Term, b: Term) => pi(A, Type, pi(B, Type, arrow(a, arrow(b, F(B)))));
  if (alphaEqual(type, signature(F(A), fn))) return true;
  if (alphaEqual(type, signature(fn, F(A)))) return false;
  return undefined;
}

const constants = (term: Term | undefined, into = new Set<string>()) => {
  if (term) anyTerm(term, (t) => { if (t.tag === 'const') into.add(t.name); return false; });
  return into;
};

const nat = constant('Nat');
const num = (n: number): Term => (n ? app(constant('Nat.succ'), num(n - 1)) : constant('Nat.zero'));
const list = (ns: number[]) => ns.reduceRight((tail: Term, n) => app(constant('List.cons'), nat, num(n), tail), app(constant('List.nil'), nat));
const isConst = (t: Term, name: string) => t.tag === 'const' && t.name === name;

// The k-th set of sample inputs for a definition's binders. Null when a
// binder takes something other than types, numbers, lists of numbers and
// functions on numbers.
function samples(core: Core, type: Term, k: number): Term[] | null {
  const args: Term[] = [];
  let t = core.whnf(type);
  for (let j = 0; t.tag === 'pi'; j++) {
    const d = core.whnf(t.domain);
    const pick = (k + j) % 4;
    if (d.tag === 'sort' && d.level === 1) args.push(nat);
    else if (isConst(d, 'Nat')) args.push(num([0, 1, 3, 2][pick]));
    else if (d.tag === 'app' && isConst(d.fn, 'List') && isConst(core.whnf(d.args[0]), 'Nat')) args.push(list([[], [1], [2, 0, 1], [0, 3]][pick]));
    else if (d.tag === 'pi' && isConst(core.whnf(d.domain), 'Nat') && isConst(core.whnf(d.body), 'Nat')) {
      const x = variable('x');
      args.push(lam(x, nat, pick % 2 ? app(constant('Nat.succ'), x) : app(constant('Nat.succ'), app(constant('Nat.succ'), x))));
    } else return null;
    t = core.whnf(instantiate(t, args.at(-1)!));
  }
  return args;
}

export class Shift {
  chapter: ChapterData;
  core: Core;
  defs: LevelTerms[];
  index: Map<string, number>;
  // Per job: its container zone implementations.
  zones: Partial<Record<ContainerKind, Implementation[]>>[];
  private expected = new Map<number, Term | null>();
  private references = new Map<number, Definition | null>();

  constructor(chapter: ChapterData) {
    this.chapter = chapter;
    this.core = leanCore();
    this.defs = elaborateChapter(chapter, this.core);
    this.index = new Map(chapter.levels.map((l, i) => [l.id, i]));
    this.zones = chapter.levels.map(({ allows, id }, i) => {
      const zones: Partial<Record<ContainerKind, Implementation[]>> = {};
      for (const kind of CONTAINER_KINDS) {
        if (!allows[kind]) continue;
        const list: Implementation[] = [];
        for (const [family, name] of Object.entries(chapter.zones?.[kind] ?? {})) {
          const j = this.index.get(name);
          if (j !== undefined && j >= i) continue;
          const def = j === undefined ? undefined : this.defs[j];
          const type = def ? def.docks.reduceRight((body: Term, d) => pi(d.v, d.type, body), def.resultType)
            : this.core.declaration(name).type;
          const first = containerFirst(kind, family, type);
          if (first === undefined || this.arity(name) !== 4) throw new Error(`${id}: ${name} has the wrong signature for a ${family} ${kind} zone`);
          list.push({ family, name, first });
        }
        if (list.length) zones[kind] = list;
      }
      return zones;
    });
  }

  get length() { return this.chapter.levels.length; }
  level(i: number): Level { return this.chapter.levels[i]; }

  arity = (name: string): number | undefined => {
    const i = this.index.get(name);
    if (i !== undefined) return this.defs[i].docks.length;
    try { return piArity(this.core.declaration(name).type); } catch { return undefined; }
  };

  mentions(i: number): Set<string> {
    const d = this.defs[i];
    const set = constants(d.body);
    constants(d.resultType, set);
    for (const dock of d.docks) constants(dock.type, set);
    return set;
  }

  // Earlier jobs that job i reaches through its statement, palette or
  // solution, and through theirs, in chapter order.
  dependencies(i: number): number[] {
    const needed = new Set<number>();
    const visit = (j: number, roots: Iterable<string>) => {
      for (const name of roots) {
        const k = this.index.get(name);
        if (k === undefined || k >= j || needed.has(k)) continue;
        needed.add(k);
        visit(k, this.mentions(k));
      }
    };
    const implementations = Object.values(this.zones[i]).flat().map(({ name }) => name);
    visit(i, [...this.mentions(i), ...this.level(i).allows.constants, ...implementations]);
    return [...needed].sort((a, b) => a - b);
  }

  noInfer(i: number) { return parseNoInfer(this.level(i).noInfer); }

  // Job i as a machine. The statement is locked; the body is empty, or the
  // reference solution with `solution`.
  machine(i: number, { solution = false, locked = !solution }: { solution?: boolean; locked?: boolean } = {}): Machine {
    const d = this.defs[i];
    const def: LevelTerms = solution ? d : { ...d, body: { tag: 'hole' } };
    return importMachine(def, { arity: this.arity, locked, noInfer: this.noInfer(i) });
  }

  // The earlier machines job i may use, then the player's machine.
  workspace(i: number, own: Machine): Workspace {
    const earlier = this.dependencies(i).map((j) => this.machine(j, { solution: true }));
    return { ...(this.chapter.types ? { types: this.chapter.types } : {}), machines: [...earlier, own] };
  }

  check(i: number, own: Machine): WorkspaceResult { return elaborateWorkspace(this.workspace(i, own)); }

  private reference(i: number): Definition | null {
    if (!this.references.has(i)) {
      const r = elaborateWorkspace(this.workspace(i, this.machine(i, { solution: true }))).machines.at(-1)!;
      this.references.set(i, r.elaboration.definition && !r.elaboration.errors.length ? r.elaboration.definition : null);
    }
    return this.references.get(i)!;
  }

  expectedType(i: number): Term | null {
    if (!this.expected.has(i)) this.expected.set(i, this.reference(i)?.type ?? null);
    return this.expected.get(i)!;
  }

  // A machine wins when it checks and proves the job's statement. Any term
  // of a def's type would do that, so a def must also compute what the
  // reference solution computes on a few sample inputs.
  solved(i: number, result: WorkspaceResult): boolean {
    const last = result.machines.at(-1);
    const expected = this.expectedType(i);
    const definition = last?.elaboration.definition;
    if (!definition || !last.lean || last.elaboration.errors.length || !expected) return false;
    try {
      if (!result.core.convertible(definition.type, expected)) return false;
      return this.level(i).kind !== 'def' || this.agrees(i, result.core, definition.name);
    } catch { return false; }
  }

  private agrees(i: number, core: Core, name: string): boolean {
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
