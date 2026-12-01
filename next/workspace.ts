// Elaborates a workspace's machines in order, each a constant to the ones
// after it, and prints the checked ones as a Lean program.
import { declareTypes } from '../campaign/elaborate.mjs';
import { resultGraph } from '../campaign/result-graph.mjs';
import type { Core, Definition, InductiveEntry } from '../core/checker.mjs';
import { printCandidate, printDefinition, printInductive } from '../core/lean.mjs';
import { leanCore } from '../core/prelude.mjs';
import { anyTerm } from '../core/terms.mjs';
import type { Term } from '../core/terms.mjs';
import { elaborateMachine } from './elaborate.ts';
import type { Elaboration } from './elaborate.ts';
import { rootOf } from './graph.ts';
import type { Machine, Workspace } from './graph.ts';

export interface MachineResult { elaboration: Elaboration; lean?: string }
export interface WorkspaceResult {
  core: Core;
  machines: MachineResult[];
  // The checked machines as Lean, with the declared types they use.
  lean: string;
  // The last machine's rejected candidate after the checked machines, for
  // comparing the elaborator's verdict with Lean's.
  rejectedLean?: string;
}

const NAMESPACE = 'Floors';
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function elaborateWorkspace(workspace: Workspace, { resultOnly = false } = {}): WorkspaceResult {
  const core = leanCore();
  declareTypes(core, workspace.types);
  const types = (workspace.types ?? []).map(({ name }) => core.declaration(name) as InductiveEntry);
  // The declared types a term mentions, through constructors and projections.
  const mention = (names: Set<string>, ...terms: Term[]) => {
    for (const term of terms) anyTerm(term, (t) => {
      if (t.tag === 'const') {
        const entry = core.declaration(t.name);
        const family = entry.kind === 'constructor' ? entry.family : entry.kind === 'definition' ? entry.projection?.family : undefined;
        names.add(family?.name ?? t.name);
      }
      return false;
    });
  };
  const mentioned = new Set<string>();
  const machines: MachineResult[] = [];
  const options = (m: Machine) => ({ keepParameterNames: true, arity: rootOf(m)?.ports.length });
  for (const [i, machine] of workspace.machines.entries()) {
    const elaboration = elaborateMachine(core, machine);
    if (resultOnly && i === workspace.machines.length - 1) {
      const graph = resultGraph(machine, rootOf(machine));
      if (graph !== machine) {
        const checked = elaborateMachine(core, graph);
        // Keep socket labels and editing advice for loose blocks, without
        // letting them affect the checked definition or report failure on success.
        if (checked.definition || elaboration.definition) elaboration.errors = checked.errors;
        elaboration.definition = checked.definition;
        elaboration.candidate = checked.candidate;
      }
    }
    const r: MachineResult = { elaboration };
    if (!IDENT.test(machine.name)) elaboration.errors.push({ at: { kind: 'machine' }, message: `"${machine.name}" is not a valid name` });
    else if (elaboration.definition) {
      try {
        core.addDefinition(elaboration.definition);
        r.lean = printDefinition(core, machine.name, options(machine));
        mention(mentioned, elaboration.definition.type, elaboration.definition.body);
      } catch (error) {
        elaboration.errors.push({ at: { kind: 'machine' }, message: error instanceof Error ? error.message : String(error) });
        elaboration.candidate = elaboration.definition;
        delete elaboration.definition;
      }
    }
    machines.push(r);
  }
  const program = (definitions: string[], names: Set<string>) => {
    if (!definitions.length) return '';
    // Later types may use earlier ones, so walk the declarations backwards.
    for (const family of [...types].reverse()) {
      if (names.has(family.name)) mention(names, ...[...family.constructors.values()].map((c) => c.type));
    }
    const inductives = types.filter((f) => names.has(f.name)).map((f) => printInductive(core, f.name));
    return `namespace ${NAMESPACE}\n\n${[...inductives, ...definitions].join('\n')}\nend ${NAMESPACE}\n`;
  };
  const defs = machines.flatMap((m) => (m.lean ? [m.lean] : []));
  const result: WorkspaceResult = { core, machines, lean: program(defs, mentioned) };
  const last = machines.at(-1);
  const candidate: Definition | undefined = last?.elaboration.candidate;
  if (candidate && machines.slice(0, -1).every((m) => m.lean)) {
    try {
      const names = new Set(mentioned);
      mention(names, candidate.type, candidate.body);
      const source = printCandidate(core, candidate, { ...options(workspace.machines.at(-1)!), explicitInputs: true });
      result.rejectedLean = program([...defs, source], names);
    } catch { /* some rejected terms cannot be printed */ }
  }
  return result;
}
