// Lean checks for the unit tests, batched into one Lean run per test file:
// starting Lean costs more than checking most sources. `leanAccepts` queues
// a source; a hook after the file's tests runs Lean once on all of them and
// fails naming each source Lean rejected and where it was queued. Node only.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after } from 'node:test';
import { LEAN_TOOLCHAIN } from './run-lean.ts';

const queued: { source: string; warnings: boolean; where: string }[] = [];

// Queues a check that Lean accepts the source; unless `warnings` is set, also
// that Lean prints nothing for it. Each source sits in its own namespace.
export function leanAccepts(source: string, { warnings = false }: { warnings?: boolean } = {}) {
  const where = new Error().stack!.split('\n').slice(2).find((line) => !line.includes('lean-batch.ts'))?.trim() ?? '';
  queued.push({ source, warnings, where });
}

after(() => {
  if (!queued.length) return;
  const starts: number[] = [];
  let line = 1;
  const text = queued.map(({ source }, k) => {
    const part = `namespace LeanBatch${k}\n${source}\nend LeanBatch${k}\n`;
    starts.push(line);
    line += part.split('\n').length - 1;
    return part;
  }).join('');
  const run = spawnSync('lean', [`+${LEAN_TOOLCHAIN}`, '-j1', '--stdin'], { input: text, encoding: 'utf8' });
  assert.ifError(run.error);
  const output = run.stdout + run.stderr;
  const messages = new Map<number, string[]>();
  for (const message of output.split(/^(?=<stdin>:\d+:\d+: )/m)) {
    const m = /^<stdin>:(\d+):\d+: (\w+)/.exec(message);
    const k = m ? starts.findLastIndex((s) => s <= Number(m[1])) : -1;
    if (!messages.has(k)) messages.set(k, []);
    messages.get(k)!.push(message);
  }
  const failures = [...messages].filter(([k, list]) => k < 0 ? list.some((s) => s.trim()) :
    !queued[k].warnings || list.some((s) => /^<stdin>:\d+:\d+: error/.test(s)));
  const report = failures.map(([k, list]) => k < 0 ? list.join('') : `${queued[k].where}\n${list.join('')}\n${queued[k].source}`);
  assert.equal(run.status === 0 || failures.length > 0, true, output);
  assert.deepEqual(report, []);
});
