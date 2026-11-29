// Types for lean.mjs, for the TypeScript code in next/.
import type { Core, Definition } from './checker.mjs';

export interface ImplicitInfo { arity: number; skip: number; named?: [number, string][]; result?: string }
export const implicitArguments: Map<string, ImplicitInfo>;
export function implicitInfo(core: Core, name: string): ImplicitInfo | undefined;

export interface PrintOptions { keepParameterNames?: boolean; arity?: number; explicitInputs?: boolean }
export function printDefinition(core: Core, name: string, options?: PrintOptions): string;
export function printInductive(core: Core, name: string): string;
export function printDraft(core: Core, draft: Definition, options?: PrintOptions): string;
export function printCandidate(core: Core, candidate: Definition, options?: PrintOptions): string;
