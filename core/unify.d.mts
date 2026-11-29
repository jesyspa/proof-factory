// Types for unify.mjs, for the TypeScript code in next/. Only what next/ uses.
import type { Term, Var } from './terms.mjs';

export function alphaEqual(a: Term, b: Term, renaming?: Map<Var, Var>): boolean;
