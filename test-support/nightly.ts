import test from 'node:test';
import type { TestContext } from 'node:test';

export const runSlow = process.env.BOTS_RUN_SLOW === '1';

export function nightlyTest(name: string, fn: (context: TestContext) => void | Promise<void>) {
  if (runSlow) test(name, fn);
}
