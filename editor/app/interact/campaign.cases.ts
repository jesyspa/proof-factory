import assert from 'node:assert/strict';
import test from 'node:test';
import type { CampaignFiles } from '../campaign-files.ts';
import type { Ctx } from '../view.ts';
import { setupCampaign } from './campaign.ts';

// The last job of a shift with a closing scene, followed by another shift.
async function lastJob(scenes = [{ id: 'closing', before: 'end', beats: [] }], saw = false) {
  const level = { id: 'last', title: 'Last' };
  const shift = { chapter: { id: 'a', title: 'A', levels: [level], scenes }, length: 1, level: () => level, prepare() {} };
  const game = {
    outline: [{ id: 'a', title: 'A', levels: [level] }, { id: 'b', title: 'B', levels: [level] }],
    c: 0, i: 0, solved: false, shift, job: level,
    open(c: number) { this.c = c; this.solved = false; },
    isSolved() { return this.solved; }, isOpen: () => true, openShifts: () => [true, true], sawScene: () => saw, sceneVariant: () => undefined, sawIntro: () => false, markScene() {},
  };
  const played: string[] = [];
  let choices = new Map<string, () => unknown>();
  let open = false;
  const dialog = {
    show: (_title: string, _html: string, shown: [string, () => unknown][]) => { choices = new Map(shown); open = true; },
    close() { open = false; },
  };
  const next = {} as HTMLButtonElement;
  const intro = {} as HTMLButtonElement;
  const mapped: unknown[] = [];
  const drawMap = (() => ({ show: (view: unknown) => { mapped.push(view); }, close() {}, isOpen: false })) as unknown as Parameters<typeof setupCampaign>[9];
  const campaign = setupCampaign({ game, refresh() {} } as unknown as Ctx, { shift: () => shift, load: async () => shift } as unknown as CampaignFiles,
    dialog as unknown as Parameters<typeof setupCampaign>[2], async (_shift, _number, scene) => { played.push(scene.id); return undefined; },
    { prepareBoard: () => {
      const floor = { x: 0, y: 0, w: 600, h: 400 };
      return { floor, bounds: floor, insets: { left: 0, top: 0, right: 0, bottom: 0 } };
    }, welcomeBoard() {},
      theme: { choice: () => 'system', set() {} }, leave() {}, visit() {},
      sandbox: false, openSandbox() {}, openMainMenu() {},
      // The topic feedback prompt opens here, so the outro must be gone.
      afterOutro: (title, action) => { assert.equal(open, false); if (title) played.push(`end of ${title}`); action(); } },
    {} as HTMLButtonElement, {} as HTMLButtonElement, next, intro, drawMap);
  await campaign.open(0, 0);
  game.solved = true;
  campaign.refresh();
  const settle = () => new Promise((done) => setImmediate(done));
  return { game, played, mapped, next, intro, async choose(label: string) { choices.get(label)!(); await settle(); }, settle };
}

test('staying on a topic\'s last level leaves the closing scene for Next level', async (t) => {
  const had = 'window' in globalThis;
  if (!had) Object.assign(globalThis, { window: { requestIdleCallback() {} } });
  t.after(() => { if (!had) delete (globalThis as { window?: unknown }).window; });
  const stayed = await lastJob();
  await stayed.choose('Stay here');
  assert.deepEqual(stayed.played, []);
  stayed.next.onclick!({} as PointerEvent);
  await stayed.settle();
  // The shift ends, and asks for feedback, only after its closing scene; then the map shows what it opened.
  await stayed.choose('Continue');
  assert.deepEqual([stayed.played, stayed.mapped], [['closing', 'end of A'], [{ landing: 0 }]]);
  const moved = await lastJob();
  await moved.choose('Next level');
  await moved.choose('Continue');
  assert.deepEqual([moved.played, moved.mapped], [['closing', 'end of A'], [{ landing: 0 }]]);
});

test('the opening slides can be played again from the level', async (t) => {
  const had = 'window' in globalThis;
  if (!had) Object.assign(globalThis, { window: { requestIdleCallback() {} } });
  t.after(() => { if (!had) delete (globalThis as { window?: unknown }).window; });
  const none = await lastJob();
  assert.equal(none.intro.hidden, true);
  const seen = await lastJob([{ id: 'opening', before: 'last', beats: [] }], true);
  assert.equal(seen.intro.hidden, false);
  seen.intro.onclick!({} as PointerEvent);
  await seen.settle();
  assert.deepEqual(seen.played, ['opening']);
});
