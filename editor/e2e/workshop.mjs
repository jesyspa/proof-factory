// Replay the workshop and opening shift through the editor's checker and Hint UI.
// Run with: node editor/e2e/workshop.mjs [--from-start]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chapter } from '../level.mjs';
import { placePaletteNode, rootOf } from '../model.mjs';
import { openEditor } from './browser.mjs';

const load = (file) => JSON.parse(readFileSync(new URL(`../../campaign/${file}`, import.meta.url), 'utf8'));
const workshop = load('workshop/campaign.json').chapters.map((file) => new Chapter(load(`workshop/${file}`)));
const implication = new Chapter(load('implication.json'));
const { page, errors, close } = await openEditor();
const starts = process.argv.includes('--from-start');
const main = page.url();
const link = `${main}?campaign=workshop`;
const storage = 'proving-with-pipes-campaign';
const title = page.locator('#dialog-title');
const button = (text) => page.locator('#dialog-buttons').getByRole('button', { name: text, exact: true });
const hint = page.locator('#job-hint');
const floor = () => page.evaluate(() => window.provingWithPipes.workspace.floors.at(-1));
const fitInput = ({ node, port }) => page.locator(`.wire-fit [data-in="${node}|${port}"]`);
const fitOutput = ({ node, port }) => page.locator(`.wire-fit [data-out="${node}|${port}"]`);

async function openSaved(storageKey, url, key, saved) {
  await page.evaluate(({ storageKey, key, saved }) => {
    const progress = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    localStorage.setItem(storageKey, JSON.stringify({ solved: {}, ...progress, current: key, floors: { ...progress.floors, [key]: saved } }));
  }, { storageKey, key, saved });
  await page.goto(url);
  await button('Start').click();
}

async function replay(chapters, url, storageKey) {
  for (const chapter of chapters) for (const [i, job] of chapter.chapter.levels.entries()) {
    const saved = chapter.hintFloor(i);
    const output = saved.wires.find((w) => w.to.node === rootOf(saved).id && w.to.port === 'result');
    assert.ok(output, job.id);
    saved.wires = saved.wires.filter((w) => w !== output);
    await openSaved(storageKey, url, `${chapter.chapter.id}/${job.id}`, saved);
    // The final delivery completes the actual reference floor in the browser,
    // without premarking it solved in storage.
    await hint.click();
    await hint.click();
    await fitInput(output.to).first().waitFor({ timeout: 5000 }).catch(() => {
      throw new Error(`${job.id}: second Hint did not show the floor output`);
    });
    await hint.click();
    assert.equal(await title.textContent(), `Solved: ${job.title}`);
    assert.ok((await floor()).wires.some((w) => JSON.stringify([w.from, w.to]) === JSON.stringify([output.from, output.to])), job.id);
    await button('Stay here').click();
  }
}

async function playFromStart(url, count) {
  await page.goto(url);
  await page.locator('#menu-start').click();
  for (let i = 0; i < count; i++) {
    const name = await title.textContent();
    await button('Start').click();
    for (let presses = 0; presses < 180 && !(await button('Stay here').isVisible()); presses++) {
      await hint.evaluate((b) => b.click());
    }
    assert.ok(await button('Stay here').isVisible(), `${name}: Hint stalled; ${await page.locator('#problems').textContent()}`);
    await button(i === count - 1 ? 'Stay here' : 'Next job').click();
  }
}

try {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    await page.goto(link);
    await page.locator('#chapters [data-level]').last().waitFor();
    assert.equal(await page.locator('#menu-title').textContent(), 'From wires to lists');
    const expectedStars = workshop.flatMap(({ chapter }, c) => chapter.levels.flatMap((l, i) => l.star ? [`${c}/${i}`] : []));
    assert.deepEqual(await page.locator('#chapters [data-level]').evaluateAll((buttons) =>
      buttons.filter((b) => b.textContent.endsWith('★')).map((b) => b.dataset.level)), expectedStars);
    await page.locator('[data-level="0/2"]').click();
    assert.match(await title.textContent(), /Chain ★$/);
    await button('Start').click();
    const root = rootOf(await floor());
    const hp = root.docks.find((d) => d.name === 'hp');
    const dock = page.locator(`[data-dock="${root.id}|${hp.id}"]`);
    assert.deepEqual(await dock.locator('~ text').allTextContents(), ['p']);
    const label = page.locator('[data-formula="hp : p"]').filter({ has: dock });
    assert.equal(await label.locator(':scope > title').textContent(), 'hp : p');
    await page.keyboard.press('Tab');
    await label.focus();
    assert.equal(await page.locator('#formula-tooltip:visible').textContent(), 'hp : p');
    assert.match(await page.locator('#lean').textContent(), /\(hp : p\)/);
    await hint.click();
    assert.ok(await page.locator('.hint-focus[data-palette="built"]').isVisible());
    await hint.click();
    assert.match(await page.locator('#overlay .job-hint-ghost').textContent(), /Build/);
    await page.evaluate((key) => localStorage.removeItem(key), `${storage}-workshop`);
  }
  if (starts) await playFromStart(link, 30);
  else await replay(workshop, link, `${storage}-workshop`);
  await page.locator('#level-list').click();
  assert.equal(await page.locator('#chapters button.solved').count(), 30);
  console.log(`${starts ? 'Played' : 'Replayed'} all 30 workshop jobs; checked link, stars, names and hints with both browser preferences.`);

  if (starts) await playFromStart(main, implication.chapter.levels.length);
  else await replay([implication], main, storage);
  await page.locator('#level-list').click();
  assert.equal(await page.locator('#chapters button.solved').count(), implication.chapter.levels.length);
  console.log(`${starts ? 'Played' : 'Replayed'} all ${implication.chapter.levels.length} Implication jobs.`);

  const lists = workshop.at(-1);
  for (const [i, job] of lists.chapter.levels.entries()) {
    if (i < lists.index.get('append_nil')) continue;
    const saved = lists.hintFloor(i);
    const root = rootOf(saved);
    const gap = saved.wires.findLast((w) => !w.locked && w.to.node !== root.id);
    saved.wires = saved.wires.filter((w) => w !== gap);
    // An extra palette part breaks exact correspondence but should not
    // send Hint back to the already connected floor output.
    placePaletteNode(saved, { kind: 'const', name: job.allows.constants[0] }, root.x + 100, root.y + 120, 0, root.id);
    await openSaved(`${storage}-workshop`, link, `${lists.chapter.id}/${job.id}`, saved);
    await hint.click();
    await fitInput(gap.to).first().waitFor({ timeout: 5000 }).catch(() => {
      throw new Error(`${job.id}: Hint did not show the open socket`);
    });
    assert.ok(await fitOutput(gap.from).count(), `${job.id}: Hint missed a compatible outlet`);
  }
  const i = lists.index.get('reverse_append');
  const data = structuredClone(lists.chapter);
  const job = data.levels[i];
  job.solution = job.solution.replace('Eq.symm (append_nil α (reverse α ys))',
    'Eq.symm (Eq.symm (Eq.symm (append_nil α (reverse α ys))))');
  const alternate = new Chapter(data).hintFloor(i);
  const arm = alternate.nodes.find((n) => n.ctor === 'List.nil' && n.kind === 'arm');
  const delivery = alternate.wires.find((w) => w.to.node === arm.id && w.to.port === 'result');
  alternate.wires = alternate.wires.filter((w) => w !== delivery);
  // Leave the player's alternate proof unwired in the empty arm, not an empty floor.
  await openSaved(`${storage}-workshop`, link, `${lists.chapter.id}/${job.id}`, alternate);
  const before = await floor();
  await hint.click();
  await fitInput(delivery.to).first().waitFor({ timeout: 5000 });
  assert.ok(await fitOutput(delivery.from).count());
  await hint.click();
  await hint.click();
  assert.deepEqual(await floor(), before, 'Hints must not overwrite an off-reference proof');
  await fitOutput(delivery.from).first().click();
  await page.locator(`[data-in="${delivery.to.node}|${delivery.to.port}"]`).first().click();
  assert.equal(await title.textContent(), `Solved: ${job.title}`);
  console.log('Checked partial off-reference floors for workshop jobs 21–30, including a different proof of the empty-list case.');
} finally {
  await close();
}
assert.deepEqual(errors, []);
