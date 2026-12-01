// The shared term shapes used by the core and its consumers.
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
