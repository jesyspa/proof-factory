// Types for run-lean.mjs, for the TypeScript code in next/.
import type { SpawnSyncReturns } from 'node:child_process';

export const LEAN_TOOLCHAIN: string;
export function runLean(source: string): SpawnSyncReturns<string>;
export function leanAccepts(source: string, options?: { warnings?: boolean }): void;
