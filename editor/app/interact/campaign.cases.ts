import assert from 'node:assert/strict';
import test from 'node:test';
import type { CampaignFiles } from '../campaign-files.ts';
import type { Ctx } from '../view.ts';
import { setupCampaign } from './campaign.ts';

// The last job of a shift with a closing scene, followed by another shift.
async function lastJob() {
  const level = { id: 'last', title: 'Last' };
  const shift = { chapter: { id: 'a', title: 'A', levels: [level], scenes: [{ id: 'closing', before: 'end', beats: [] }] }, length: 1, level: () => level, prepare() {} };
  const game = {
    outline: [{ id: 'a', title: 'A', levels: [level] }, { id: 'b', title: 'B', levels: [level] }],
    c: 0, i: 0, solved: false, shift, job: level,
    open(c: number) { this.c = c; this.solved = false; },
    isSolved() { return this.solved; }, sawScene: () => false, markScene() {},
  };
  const played: string[] = [];
  let choices = new Map<string, () => unknown>();
  let open = false;
  const dialog = {
    show: (_title: string, _html: string, shown: [string, () => unknown][]) => { choices = new Map(shown); open = true; },
    close() { open = false; },
  };
  const next = {} as HTMLButtonElement;
  const campaign = setupCampaign({ game, refresh() {} } as unknown as Ctx, { shift: () => shift, load: async () => shift } as unknown as CampaignFiles,
    dialog as unknown as Parameters<typeof setupCampaign>[2], async (_shift, _number, scene) => { played.push(scene.id); },
    { directStart: true, resetBoard() {}, theme: { choice: () => 'system', set() {} }, leave() {}, visit() {},
      // The shift feedback prompt opens here, so the outro must be gone.
      afterOutro: (_shift, action) => { assert.equal(open, false); action(); } },
    {} as HTMLButtonElement, {} as HTMLButtonElement, next);
  await campaign.open(0, 0);
  game.solved = true;
  campaign.refresh();
  const settle = () => new Promise((done) => setImmediate(done));
  return { game, played, next, async choose(label: string) { choices.get(label)!(); await settle(); }, settle };
}

test('staying on a shift\'s last job leaves the closing scene for Next job', async (t) => {
  const had = 'window' in globalThis;
  if (!had) Object.assign(globalThis, { window: { requestIdleCallback() {} } });
  t.after(() => { if (!had) delete (globalThis as { window?: unknown }).window; });
  const stayed = await lastJob();
  await stayed.choose('Stay here');
  assert.deepEqual(stayed.played, []);
  stayed.next.onclick!({} as PointerEvent);
  await stayed.settle();
  assert.deepEqual([stayed.played, stayed.game.c], [['closing'], 1]);
  const moved = await lastJob();
  await moved.choose('Next job');
  assert.deepEqual([moved.played, moved.game.c], [['closing'], 1]);
});
