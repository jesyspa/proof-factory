// Check the workshop shows stars and no Hint, then replay main-campaign jobs through Hint.
// Run with: node editor/e2e/workshop.mjs [--from-start]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chapter } from '../level.mjs';
import { placePaletteNode, rootOf } from '../model.mjs';
import { openEditor } from './browser.mjs';

const load = (file) => JSON.parse(readFileSync(new URL(`../../campaign/${file}`, import.meta.url), 'utf8'));
const workshop = load('cub-fp-2026/campaign.json').chapters.map((file) => new Chapter(load(`cub-fp-2026/${file}`)));
const implication = new Chapter(load('implication.json'));
const mainLists = new Chapter(load('lists.json'));
const { page, errors, close } = await openEditor();
const starts = process.argv.includes('--from-start');
const main = page.url();
const link = `${main}?campaign=cub-fp-2026`;
const storage = 'proving-with-pipes-campaign';
const title = page.locator('#dialog-title');
const button = (text) => page.locator('#dialog-buttons').getByRole('button', { name: text, exact: true });
const hint = page.locator('#job-hint');
const floor = () => page.evaluate(() => window.provingWithPipes.workspace.floors.at(-1));
const fitInput = ({ node, port }) => page.locator(`.wire-fit [data-in="${node}|${port}"]`);
const fitOutput = ({ node, port }) => page.locator(`.wire-fit [data-out="${node}|${port}"]`);
async function openLevels() {
  await page.click('#player-menu');
  await button('Levels').click();
  await page.locator('#menu').waitFor({ state: 'visible' });
}

async function openSaved(storageKey, url, key, saved) {
  await page.evaluate(({ storageKey, key, saved }) => {
    const progress = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    localStorage.setItem(storageKey, JSON.stringify({ solved: {}, ...progress, current: key, floors: { ...progress.floors, [key]: saved } }));
  }, { storageKey, key, saved });
  await page.goto(url);
  await page.locator('#level-heading').waitFor({ state: 'visible' });
  assert.ok(await page.locator('#dialog').isHidden());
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
  await button('Campaign (recommended)').click();
  await button('Play level').click();
  await finishJobs(count);
}

async function finishJobs(count) {
  for (let i = 0; i < count; i++) {
    assert.ok(await button('Stay here').isHidden(), 'Fresh job started solved');
    const name = await page.locator('#level-heading').textContent();
    for (let presses = 0; presses < 180 && !(await button('Stay here').isVisible()); presses++) {
      await hint.evaluate((b) => b.click());
    }
    assert.ok(await button('Stay here').isVisible(), `${name}: Hint stalled; ${await page.locator('#problems').textContent()}`);
    await button(i === count - 1 ? 'Stay here' : 'Next level').click();
  }
}

try {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    await page.goto(link);
    await button('Play level').waitFor();
    assert.equal(await title.textContent(), 'Level 1: Delivery');
    await page.getByRole('img', { name: /Nat\.succ block/ }).waitFor();
    await button('Play level').click();
    await openLevels();
    assert.equal(await page.locator('#menu-title').textContent(), 'Levels · From wires to lists');
    const expectedStars = workshop.flatMap(({ chapter }, c) => chapter.levels.flatMap((l, i) => l.star ? [`${c}/${i}`] : []));
    assert.deepEqual(await page.locator('#chapters [data-level]').evaluateAll((buttons) =>
      buttons.filter((b) => b.textContent.endsWith('★')).map((b) => b.dataset.level)), expectedStars);
    await page.locator('[data-level="0/2"]').click();
    assert.match(await page.locator('#level-heading').textContent(), /Chain ★$/);
    assert.ok(await page.locator('#dialog').isHidden());
    const chain = await floor();
    assert.deepEqual(chain.nodes.filter((n) => !n.locked).map((n) => n.kind), ['built'], 'Chain starts with one Build');
    const root = rootOf(chain);
    const hp = root.docks.find((d) => d.name === 'hp');
    const dock = page.locator(`[data-dock="${root.id}|${hp.id}"]`);
    assert.deepEqual(await dock.locator('~ text').allTextContents(), ['p']);
    const label = page.locator('[data-formula="hp : p"]').filter({ has: dock });
    assert.equal(await label.locator(':scope > title').textContent(), 'hp : p');
    await page.keyboard.press('Tab');
    await label.focus();
    assert.equal(await page.locator('#formula-tooltip:visible').textContent(), 'hp : p');
    assert.match(await page.locator('#lean').textContent(), /\(hp : p\)/);
    assert.ok(await hint.isHidden(), 'The workshop manifest turns Hint off');
    await page.evaluate((key) => localStorage.removeItem(key), `${storage}-cub-fp-2026`);
  }
  console.log('Checked the workshop link, stars and names, and that it shows no Hint, with both browser preferences.');

  for (const [file, url, storageKey] of [
    ['naturals.json', main, storage],
    ['cub-fp-2026/numbers.json', link, `${storage}-cub-fp-2026`],
  ]) {
    const chapter = new Chapter(load(file));
    const i = chapter.index.get('add');
    const saved = chapter.hintFloor(i);
    const self = saved.nodes.find((n) => n.kind === 'self');
    const gap = saved.wires.find((w) => w.to.node === self.id && w.to.port === 'arg:1');
    saved.wires = saved.wires.filter((w) => w !== gap);
    const key = `${chapter.chapter.id}/add`;
    await openSaved(storageKey, url, key, saved);
    const problems = page.locator('#problems li');
    assert.deepEqual(await problems.evaluateAll((rows) => rows.map((r) => r.className)), ['unfinished', 'gap']);
    const advice = problems.nth(1).locator(`[data-goto="${gap.to.node}|${gap.to.port}"]`);
    assert.match(await advice.textContent(), /Self .*wire (?:to )?input n\b/);
    assert.equal(await page.locator('#lean').textContent(), '-- Machine unfinished');
    const won = () => page.evaluate(({ storageKey, key }) =>
      !!JSON.parse(localStorage.getItem(storageKey)).solved[key], { storageKey, key });
    assert.equal(await won(), false);
    await page.locator(`[data-out="${gap.from.node}|${gap.from.port}"]`).first().click();
    await page.locator(`[data-in="${gap.to.node}|${gap.to.port}"]`).first().click();
    assert.equal(await title.textContent(), `Solved: ${chapter.chapter.levels[i].title}`);
    assert.equal(await won(), true);
    await page.evaluate((key) => localStorage.removeItem(key), storageKey);
  }
  console.log('Checked that both Add jobs show wiring advice and only award a win after the recursive input is wired.');

  if (starts) await playFromStart(main, implication.chapter.levels.length);
  else await replay([implication], main, storage);
  await openLevels();
  assert.equal(await page.locator('#chapters button.solved').count(), implication.chapter.levels.length);
  console.log(`${starts ? 'Played' : 'Replayed'} all ${implication.chapter.levels.length} Implication jobs.`);

  const predicate = load('predicate.json');
  await page.locator('[data-level="2/0"]').click();
  await finishJobs(predicate.levels.length);
  console.log(`Played all ${predicate.levels.length} Predicate jobs from their starting boards.`);

  const lists = mainLists;
  for (const [i, job] of lists.chapter.levels.entries()) {
    if (i < lists.index.get('map')) continue;
    const saved = lists.hintFloor(i);
    const root = rootOf(saved);
    const gap = saved.wires.findLast((w) => !w.locked && w.to.node !== root.id);
    saved.wires = saved.wires.filter((w) => w !== gap);
    // An extra palette part breaks exact correspondence but should not
    // send Hint back to the already connected floor output.
    // A part the job already needs is no longer extra: Hint rightly helps wire it, so use an unneeded one.
    const extra = job.allows.constants.find((name) => !saved.nodes.some((n) => !n.locked && n.name === name));
    if (extra) placePaletteNode(saved, { kind: 'const', name: extra }, root.x + 100, root.y + 120, 0, root.id);
    await openSaved(storage, main, `${lists.chapter.id}/${job.id}`, saved);
    // Lean infers this job's removed input, so the floor is still solved and Hint has nothing to add.
    if (await hint.isDisabled()) { assert.equal(job.id, 'reverse_append_singleton'); continue; }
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
  await openSaved(storage, main, `${lists.chapter.id}/${job.id}`, alternate);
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
  console.log('Checked partial off-reference floors from the first map job through the end of Lists, including a different proof of the empty-list case.');
} finally {
  await close();
}
assert.deepEqual(errors, []);
