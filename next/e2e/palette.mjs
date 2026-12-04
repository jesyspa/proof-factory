// The palette's grouping and shortcuts, Shift to keep placing, and the
// first-use highlights on the controls a job asks for.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { at, openJob, ready, view } from './helpers.mjs';

const { page, errors, close } = await openNext();
await ready(page);
const lit = () => page.$$eval('.first-use', (els) => els.map((e) => e.id || e.dataset.palette || e.getAttribute('data-addport') && 'addport'));
const count = (kind) => page.evaluate((kind) => window.__next.game.machine.nodes.filter((n) => n.kind === kind && !n.locked).length, kind);
const screen = (x, y) => page.evaluate(([x, y]) => {
  const { view, ctx } = window.__next;
  const r = ctx.svg.getBoundingClientRect();
  return { x: r.left + (x - view.camera.x) * view.camera.scale, y: r.top + (y - view.camera.y) * view.camera.scale };
}, [x, y]);

// Families sit in their own open group; every button shows its shortcut.
await openJob(page, 'even_half');
assert.deepEqual(await page.$$eval('#palette > h3, #palette summary', (e) => e.map((x) => x.textContent)), ['Blocks', 'Nat', 'Even', 'Exists', 'Eq', 'Structure', 'Functions']);
assert.equal(await page.$eval('#palette details', (d) => d.open), true);
assert.equal(await page.getAttribute('#palette [data-palette="const:double"]', 'aria-keyshortcuts'), '1');
assert.equal(await page.textContent('#palette [data-palette="const:double"] kbd'), '1');
assert.equal(await page.getAttribute('#palette [data-palette="number"]', 'title'), 'Number (3)');

// P focuses the palette; a digit arms its block and the placing line appears.
await openJob(page, 'chain');
await view(page);
await page.locator('#board').click({ position: { x: 5, y: 5 } });
await page.keyboard.press('p');
assert.equal(await page.evaluate(() => document.activeElement.dataset.palette), 'build');
assert.deepEqual(await lit(), ['build'], 'Build pulses before it is used');
await page.locator('#board').click({ position: { x: 5, y: 5 } });
await page.keyboard.press('1');
assert.equal(await page.getAttribute('#palette [data-palette="build"]', 'class'), 'active');
assert.equal(await page.textContent('#placing-line'), 'Click in the machine to place (Shift keeps placing)');
assert.deepEqual(await lit(), [], 'the chosen block does not pulse');

// Shift keeps the block; a plain click places the last one.
const before = await count('build');
let p = await screen(420, 160);
await page.keyboard.down('Shift');
await page.mouse.click(p.x, p.y);
await page.keyboard.up('Shift');
assert.equal(await count('build'), before + 1);
assert.ok(await page.evaluate(() => !!window.__next.view.placing), 'Shift keeps placing');
p = await screen(420, 320);
await page.mouse.click(p.x, p.y);
assert.equal(await count('build'), before + 2);
assert.equal(await page.evaluate(() => window.__next.view.placing), null);
assert.equal(await page.textContent('#placing-line'), '');
assert.deepEqual(await lit(), [], 'Build stops pulsing once used');
await page.keyboard.press('Control+z');
await page.keyboard.press('Control+z');
assert.deepEqual(await lit(), ['build'], 'undoing the new blocks lights Build again');

// The player chooses a height while carrying a block, with keys or buttons.
await openJob(page, 'by_contrapositive');
await view(page);
assert.ok(await page.locator('#carry').isHidden());
await page.click('[data-palette="const:Classical.em"]');
assert.deepEqual(await lit(), ['carry-raise']);
await page.keyboard.press('PageUp');
assert.equal(await page.textContent('#carry-deck'), 'Deck 1');
await page.click('#carry-lower');
assert.equal(await page.textContent('#carry-deck'), 'Deck 0');
await page.click('#carry-raise');
const raised = await page.evaluate(() => {
  const { game } = window.__next;
  const root = game.scene.nodes[0];
  return { x: root.interior.x + root.interior.w / 2, y: root.interior.y + root.interior.h - 20 };
});
p = await screen(raised.x, raised.y);
const chosenDecks = () => page.evaluate(() => Object.entries(window.__next.game.presentation.decks));
const existing = new Map(await chosenDecks());
await page.mouse.click(p.x, p.y);
const added = (await chosenDecks()).filter(([id]) => !existing.has(id));
assert.deepEqual(added.map(([, deck]) => deck), [1]);
assert.ok(await page.locator('#carry').isHidden());
assert.deepEqual(await lit(), []);
const [carried] = added[0];
const part = await at(page, carried, 'node');
await page.mouse.move(part.x, part.y);
await page.mouse.down();
await page.mouse.move(part.x + 45, part.y);
await page.keyboard.press('PageDown');
assert.equal(await page.textContent('#carry-deck'), 'Deck 0');
await page.mouse.up();
assert.equal(new Map(await chosenDecks()).get(carried), 0);
assert.ok(await page.locator('#carry').isHidden());

// Fixed statement terraces don't advertise deck changes for the identity proof.
await openJob(page, 'identity');
await page.click('[data-palette="lambda"]');
assert.ok(await page.locator('#carry').isHidden());
await page.keyboard.press('Escape');
const identityZone = await page.evaluate(() => window.__next.game.scene.nodes.find(n => n.kind === 'lambda').id);
p = await at(page, identityZone, 'node');
await page.mouse.click(p.x, p.y);
assert.ok(await page.locator('#selection-actions').isVisible());
assert.ok(await page.locator('#raise').isHidden());
assert.ok(await page.locator('#lower').isHidden());
const onlyInput = page.locator(`#board [data-outlet^="${identityZone}|port:"]`);
const plate = await onlyInput.locator('.type-tag text').boundingBox();
await page.mouse.click(plate.x + plate.width / 2, plate.y + plate.height / 2);
await page.getByRole('button', { name: 'Edit input…' }).click();
assert.ok(await page.locator('#argument-mode').isHidden(), 'the sole bound parameter cannot be supplied on a blueprint');
await page.getByRole('button', { name: 'Cancel' }).click();

// The drawn Add input pulses on the pre-blueprinted λ.
await openJob(page, 'assume');
await view(page);
assert.equal(await page.locator('#blueprint').isVisible(), false);
const lambda = await page.evaluate(() => window.__next.game.machine.nodes.find(n => n.kind === 'lambda' && !n.locked).id);
p = await at(page, lambda, 'node');
await page.mouse.click(p.x, p.y);
assert.equal(await page.locator('#blueprint').textContent(), 'Use in place');
assert.deepEqual(await lit(), ['addport']);

assert.deepEqual(errors, []);
await close();
console.log('palette: ok');
