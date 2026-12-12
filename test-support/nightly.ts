import test from 'node:test';
import type { TestContext } from 'node:test';
import { checkLean } from '../core/run-lean.ts';

export const runSlow = process.env.BOTS_RUN_SLOW === '1';

type Case = (context: TestContext) => void | Promise<void>;

export function nightlyTest(name: string, fn: Case) {
  if (runSlow) test(name, fn);
}

// Export tests can check the generated program locally. Only an explicit
// compiler run can decide whether Lean accepts or rejects it.
export function exportTest(name: string, fn: Case) {
  if (runSlow || checkLean) test(name, fn);
}

export function leanTest(name: string, fn: Case) {
  if (checkLean) test(name, fn);
}
