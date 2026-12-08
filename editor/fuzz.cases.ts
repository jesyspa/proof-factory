import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter } from '../campaign/read.mjs';
import { nightlyTest } from '../test-support/nightly.ts';
import { campaignWorkspace } from './campaign.ts';
import { comparable, fuzz } from './fuzz.ts';
import { elaborateWorkspace } from './workspace.ts';

// Few random edits leave a machine accepted, so a small sample can hold none.
nightlyTest('random edits: the elaborator and Lean agree on accept or reject', () => {
  const { problems, counts } = fuzz({ runs: 100, edits: 3, seed: 1 });
  assert.deepEqual(problems, []);
  assert.ok(counts.accepted > 0 && counts.rejected > 0, JSON.stringify(counts));
});

test('an unwired input whose value inference found is not a fault Lean can see', () => {
  // specialize := h a with Build's argument unwired: inference finds a, but
  // the chapter asks for Build's argument to be wired.
  const { workspace } = campaignWorkspace(readChapter('predicate.json'));
  const i = workspace.machines.findIndex((m) => m.name === 'specialize');
  const machine = structuredClone(workspace.machines[i]);
  machine.wires = machine.wires.filter((w) => w.id !== 'w27');
  const { analysis, verdict } = elaborateWorkspace({ ...workspace, machines: [...workspace.machines.slice(0, i), machine] }).machines.at(-1)!;
  assert.deepEqual(verdict.errors.map((e) => e.message), ['Wire this input']);
  assert.ok(verdict.candidate);
  assert.equal(comparable(machine, analysis, verdict.errors), false);
});
