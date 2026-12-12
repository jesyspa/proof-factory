// Runs Lean on a source text, for the tests and scripts. Node only.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

export const LEAN_TOOLCHAIN = 'leanprover/lean4:v4.33.0';

export const checkLean = process.argv.includes('--check-lean') || process.env.PIPES_TEST_FLAGS === '--check-lean';

export function runLean(source: string) {
  if (!checkLean) throw new Error('Running Lean requires --check-lean');
  return spawnSync('lean', [`+${LEAN_TOOLCHAIN}`, '-j1', '--stdin'], { input: source, encoding: 'utf8', maxBuffer: 1 << 26 });
}

// Asserts that Lean accepts the source; unless `warnings` is set, also that
// it prints nothing.
export function leanAccepts(source: string, { warnings = false }: { warnings?: boolean } = {}) {
  const run = runLean(source);
  assert.ifError(run.error);
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}\n${source}`);
  if (!warnings) assert.equal(run.stdout + run.stderr, '', source);
}
