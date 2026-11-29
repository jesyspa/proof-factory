// Types for notation.mjs, for the TypeScript code in next/.
import type { Term, Var } from './terms.mjs';

export const atom: number;
export const call: number;
export const equality: number;
export const arrow: number;
export function numeral(name: string): boolean;
export function blockLabel(name: string): string;
export function logicNotation(head: Term, args: readonly Term[], render: (t: Term, min?: number) => string): [string, number] | undefined;
export function inferBinder(v: Var, body: Term, inScope: (v: Var) => boolean): boolean;
