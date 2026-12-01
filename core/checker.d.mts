// Types for checker.mjs, for the TypeScript code in next/.
import type { Term, Var } from './terms.mjs';

export class CheckError extends Error {}

export type Scope = ReadonlyMap<Var, Term>;
export interface Signature { name: string; type: Term }

export interface InductiveEntry {
  kind: 'inductive'; name: string; type: Term; parameters: number; arity: number;
  elimination: 'prop' | 'any'; constructors: Map<string, ConstructorEntry>; declared: boolean;
  projections?: string[];
}
export interface ConstructorEntry { kind: 'constructor'; name: string; family: InductiveEntry; type: Term; fields: number }
export interface DefinitionEntry {
  kind: 'definition'; name: string; type: Term; body: Term; value: Term; theorem: boolean;
  decreasing?: number; numeral?: boolean; projection?: { family: InductiveEntry; index: number };
}
export interface AxiomEntry { kind: 'axiom'; name: string; type: Term }
export type Entry = InductiveEntry | ConstructorEntry | DefinitionEntry | AxiomEntry;

export interface Definition { name: string; type: Term; body: Term }

export class Core {
  fork(): Core;
  declaration(name: string): Entry;
  names(): string[];
  addInductive(spec: { name: string; type: Term; parameters: number; elimination?: 'prop' | 'any';
    constructors: Signature[]; declared?: boolean }): void;
  addStructure(spec: { name: string; type: Term; parameters: number; constructor: Signature; fields: string[] }): void;
  addAxiom(spec: Signature): void;
  addDefinition(definition: Definition): void;
  checkDraft(definition: Definition): DefinitionEntry;
  infer(term: Term, scope?: Scope): Term;
  check(term: Term, type: Term): void;
  whnf(term: Term): Term;
  convertible(a: Term, b: Term, scope?: Scope): boolean;
}
