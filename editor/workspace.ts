// Elaborates a workspace's machines in order, each a constant to the ones
// after it, and prints the checked ones as a Lean program.
import { declareTypes } from '../campaign/elaborate.mjs';
import type { NoInferRule } from '../campaign/no-infer.mjs';
import { resultGraph } from '../campaign/result-graph.mjs';
import type { Core, Definition, InductiveEntry } from '../core/checker.ts';
import { printCandidate, printConstantSignature, printDefinition, printDraft, printInductive } from '../core/lean.ts';
import { floorConstant } from '../core/notation.ts';
import { leanCore } from '../core/prelude.ts';
import { anyTerm } from '../core/terms.ts';
import type { Term } from '../core/terms.ts';
import { boardDeclaration, elaborateMachine } from './elaborate.ts';
import type { BoardAnalysis, ElabError } from './elaborate.ts';
import { rootOf } from './graph.ts';
import type { Machine, Workspace } from './graph.ts';

export interface ProofVerdict {
  definition?: Definition;
  candidate?: Definition;
  errors: ElabError[];
  lean?: string;
}

export interface MachineResult {
  analysis: BoardAnalysis;
  verdict: ProofVerdict;
  // Diagnostics shown by the editor, including loose faults when neither
  // graph elaborates to a definition. These do not decide the verdict.
  problems: ElabError[];
  draft?: Definition;
}
export interface WorkspaceResult {
  core: Core;
  machines: MachineResult[];
  // The checked machines as Lean, with the declared types they use.
  lean: string;
  // The last machine's rejected candidate after the checked machines, for
  // comparing the elaborator's verdict with Lean's.
  rejectedLean?: string;
  // The last machine's draft is not part of the checked program.
  draftLean?: string;
}

export function constantLean({ core, machines }: WorkspaceResult, name: string) {
  const entry = boardDeclaration(core, name);
  if (entry.kind === 'inductive' && entry.declared) return printInductive(core, entry.name).trimEnd();
  const published = machines.find(({ verdict }) => verdict.definition?.name === entry.name)?.verdict.lean;
  return published?.trimEnd() ?? printConstantSignature(core, entry.name);
}

const NAMESPACE = 'Floors';
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const options = (m: Machine) => ({ keepParameterNames: true, arity: rootOf(m)?.ports.length });

interface Compilation {
  core: Core;
  typeNames: string[];
  mentioned: Set<string>;
  machines: MachineResult[];
}

function start(types: Workspace['types']): Compilation {
  const core = leanCore();
  declareTypes(core, types);
  return { core, typeNames: (types ?? []).map(({ name }) => name), mentioned: new Set(), machines: [] };
}

// The declared types a term mentions, through constructors and projections.
function mention(core: Core, names: Set<string>, ...terms: Term[]) {
  for (const term of terms) anyTerm(term, (t) => {
    if (t.tag === 'const') {
      const entry = core.declaration(t.name);
      const family = entry.kind === 'constructor' ? entry.family : entry.kind === 'definition' ? entry.projection?.family : undefined;
      names.add(family?.name ?? t.name);
    }
    return false;
  });
}

function append({ core, mentioned, machines, typeNames }: Compilation, machine: Machine, resultOnly: boolean, noInfer: readonly NoInferRule[] = []) {
  const board = elaborateMachine(core, machine, noInfer);
  const graph = resultOnly ? resultGraph(machine, rootOf(machine)) : machine;
  const checked = graph === machine ? board : elaborateMachine(core, graph, noInfer);
  const { definition: boardDefinition, candidate: _boardCandidate, draft, ...analysis } = board;
  const name = floorConstant(machine.name);
  const internal = (def?: Definition) => def && { ...def, name };
  const { errors } = checked;
  const definition = internal(checked.definition);
  const verdict: ProofVerdict = { definition, candidate: internal(checked.candidate), errors: [...errors] };
  const problemErrors = definition || boardDefinition ? errors : analysis.errors;
  let publicationError: ElabError | undefined;
  if (!IDENT.test(machine.name) || machine.name === '_root_') {
    publicationError = { at: { kind: 'machine' }, message: `"${machine.name}" is not a valid name` };
    delete verdict.definition;
    delete verdict.candidate;
  } else if (typeNames.includes(machine.name)) {
    publicationError = { at: { kind: 'machine' }, message: `Duplicate constant: ${machine.name}` };
    delete verdict.definition;
    delete verdict.candidate;
  }
  else if (definition) {
    try {
      core.addDefinition(definition);
      verdict.lean = printDefinition(core, name, options(machine));
      mention(core, mentioned, definition.type, definition.body);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // A Self that does not shrink is marked on its block: one that no arm feeds, if any.
      const selves = /^Self (needs a smaller|calls must decrease)/.test(message) ? machine.nodes.filter((n) => n.kind === 'self') : [];
      const loops = selves.find((n) => !machine.wires.some((w) => w.to.node === n.id
        && machine.nodes.some((from) => from.id === w.from.node && from.kind === 'arm'))) ?? selves[0];
      publicationError = { at: loops ? { kind: 'node', node: loops.id } : { kind: 'machine' }, message };
      verdict.candidate = definition;
      delete verdict.definition;
    }
  }
  const problems = [...problemErrors];
  if (publicationError) {
    verdict.errors.push(publicationError);
    problems.push(publicationError);
  }
  machines.push({ analysis, verdict, problems, draft: publicationError || verdict.lean ? undefined : internal(draft) });
}

function finish({ core, typeNames, machines, mentioned }: Compilation, last?: Machine): WorkspaceResult {
  const types = typeNames.map((name) => core.declaration(name) as InductiveEntry);
  const program = (definitions: string[], names: Set<string>) => {
    if (!definitions.length) return '';
    // Later types may use earlier ones, so walk the declarations backwards.
    for (const family of [...types].reverse()) {
      if (names.has(family.name)) mention(core, names, ...[...family.constructors.values()].map((c) => c.type));
    }
    const inductives = types.filter((f) => names.has(f.name)).map((f) => printInductive(core, f.name));
    return `namespace ${NAMESPACE}\n\n${[...inductives, ...definitions].join('\n')}\nend ${NAMESPACE}\n`;
  };
  const defs = machines.flatMap(({ verdict }) => (verdict.lean ? [verdict.lean] : []));
  // Only the Lean panel and exports read the printed programs, so print them on first read.
  const result = { core, machines } as WorkspaceResult;
  const lazy = (key: 'lean' | 'draftLean' | 'rejectedLean', print: () => string | undefined) => {
    let value: string | undefined, done = false;
    Object.defineProperty(result, key, {
      enumerable: true, configurable: true,
      get: () => {
        if (!done) { value = print(); done = true; }
        return value;
      },
    });
  };
  lazy('lean', () => program(defs, new Set(mentioned)));
  const report = machines.at(-1);
  if (last && report && machines.slice(0, -1).every((m) => m.verdict.lean)) {
    const render = (def: Definition, source: string) => {
      const names = new Set(mentioned);
      mention(core, names, def.type, def.body);
      return program([...defs, source], names);
    };
    const { draft } = report, candidate = report.verdict.candidate;
    if (draft) {
      lazy('draftLean', () => {
        try { return render(draft, printDraft(core, draft, options(last))); }
        catch { return undefined; /* an ill-typed draft is not an export */ }
      });
    }
    if (candidate) {
      lazy('rejectedLean', () => {
        try { return render(candidate, printCandidate(core, candidate, { ...options(last), explicitInputs: true })); }
        catch { return undefined; /* some rejected terms cannot be printed */ }
      });
    }
  }
  return result;
}

export function elaborateWorkspace(workspace: Workspace, { resultOnly = false } = {}): WorkspaceResult {
  const state = start(workspace.types);
  for (const [i, machine] of workspace.machines.entries()) {
    append(state, machine, resultOnly && i === workspace.machines.length - 1, workspace.noInfer?.[machine.name]);
  }
  return finish(state, workspace.machines.at(-1));
}

// Compile the fixed prefix once. No part of the stored checker or reports is
// exposed to callers, and only the player machine uses result-only checking.
// The player machine takes its rules from `prerequisites.noInfer` by name.
export function prepareWorkspace(prerequisites: Workspace): (own: Machine) => WorkspaceResult {
  const prefix = start(prerequisites.types);
  const rules = (m: Machine) => prerequisites.noInfer?.[m.name];
  for (const machine of prerequisites.machines) append(prefix, machine, false, rules(machine));
  return (own) => {
    const core = prefix.core.fork();
    const machines = prefix.machines.map(({ analysis: { metas, ...analysis }, ...report }) => {
      const [store, copy] = metas.fork(core, { analysis, ...report });
      return { ...copy, analysis: { ...copy.analysis, metas: store } };
    });
    const state = { ...prefix, core, machines, mentioned: new Set(prefix.mentioned) };
    append(state, own, true, rules(own));
    return finish(state, own);
  };
}
