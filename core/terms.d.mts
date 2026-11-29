// Types for terms.mjs, for the TypeScript code in next/.
export interface Sort { readonly tag: 'sort'; readonly level: number }
export interface Var { readonly tag: 'var'; readonly hint: string }
export interface Const { readonly tag: 'const'; readonly name: string }
export interface Pi { readonly tag: 'pi'; readonly v: Var; readonly domain: Term; readonly body: Term }
export interface Lam { readonly tag: 'lam'; readonly v: Var; readonly domain: Term; readonly body: Term }
export interface App { readonly tag: 'app'; readonly fn: Term; readonly args: readonly Term[] }
export interface Arm { readonly ctor: string; readonly fields: readonly Var[]; readonly body: Term }
export interface Match {
  readonly tag: 'match'; readonly scrutinee: Term; readonly indices: readonly Term[];
  readonly motive: Term; readonly arms: readonly Arm[];
}
export interface Self { readonly tag: 'self'; readonly args: readonly Term[] }
export interface Sorry { readonly tag: 'sorry'; readonly type: Term }
// campaign/elaborate.mjs marks what Lean would infer with a hole.
export interface Hole { readonly tag: 'hole' }
export type Term = Sort | Var | Const | Pi | Lam | App | Match | Self | Sorry | Hole;
export type Binder = Pi | Lam;

export const Prop: Sort;
export const Type: Sort;
export const Type1: Sort;
export function variable(hint?: string): Var;
export function constant(name: string): Const;
export function pi(v: Var, domain: Term, body: Term): Pi;
export function lam(v: Var, domain: Term, body: Term): Lam;
export function app(fn: Term, ...args: Term[]): Term;
export function match(scrutinee: Term, indices: readonly Term[], motive: Term, arms: readonly Arm[]): Match;
export function arm(ctor: string, fields: readonly Var[], body: Term): Arm;
export function self(...args: Term[]): Self;
export function substitute(term: Term, values: ReadonlyMap<Var, Term>): Term;
export function instantiate(binder: Binder, value: Term): Term;
export function resolveSelf(term: Term, owner: string): Term;
export function children(t: Term): Term[];
export function anyTerm(t: Term, test: (t: Term) => boolean): boolean;
export function occurs(v: Var, t: Term): boolean;
export function spine(term: Term): [Term, Term[]];
export function refinement(indices: readonly Term[], params: readonly Term[], ctorIndices: readonly Term[]): Map<Var, Term>;
