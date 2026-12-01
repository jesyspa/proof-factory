// @ts-check
// Runs Lean on a source text, for the tests and scripts. Node only.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

export const LEAN_TOOLCHAIN = 'leanprover/lean4:v4.33.0';

/** @param {string} source */
export const runLean = (source) =>
  spawnSync('lean', [`+${LEAN_TOOLCHAIN}`, '--stdin'], { input: source, encoding: 'utf8', maxBuffer: 1 << 26 });

// Asserts that Lean accepts the source; unless `warnings` is set, also that
// it prints nothing.
/**
 * @param {string} source
 * @param {{ warnings?: boolean }} [options]
 */
export function leanAccepts(source, { warnings = false } = {}) {
  const run = runLean(source);
  assert.ifError(run.error);
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}\n${source}`);
  if (!warnings) assert.equal(run.stdout + run.stderr, '', source);
}
