// Undo and redo in the editor: toolbar #undo/#redo and the keyboard, over
// place, move, wire, delete, rename, resize, Tidy, Build count, Number value, and a
// locked campaign statement.
//
//   node editor/e2e/history.mjs [output-dir]
//
// The output directory receives a dark 1440×900 screenshot with both history
// buttons active.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openEditor } from './browser.mjs';

const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });

const { page, errors, close } = await openEditor();
await page.setViewportSize({ width: 1440, height: 900 });
await page.emulateMedia({ colorScheme: 'dark' });
const state = (f, arg) => page.evaluate(f, arg);
const floor = () => state(() => JSON.parse(JSON.stringify(window.provingWithPipes.workspace.floors.at(-1) ?? null)));
const selected = () => state(() => window.provingWithPipes.selection);
const nodeOf = async (id) => (await floor()).nodes.find((n) => n.id === id);
const enabled = async (sel) => (await page.locator(sel).getAttribute('aria-disabled')) !== 'true' && !(await page.locator(sel).isDisabled());

async function center(selector) {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`Not visible: ${selector}`);
  return [box.x + box.width / 2, box.y + box.height / 2];
}
async function drag(from, to) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 6 });
  await page.mouse.up();
}
async function place(key, x, y) {
  const item = page.locator(`[data-palette="${key}"]`);
  const closed = page.locator('details:not([open])').filter({ has: item }).locator('summary');
  if (await closed.count()) await closed.click();
  await item.click();
  const box = await page.locator('#canvas').boundingBox();
  await page.mouse.click(box.x + x, box.y + y);
  return (await selected()).node;
}
const select = (id) => page.click(`[data-select="${id}"] >> nth=0`, { position: { x: 20, y: 8 }, force: true });

// Runs `act`, then checks that undo restores the floor from before, redo
// restores the floor from after, through the toolbar and each shortcut.
async function check(name, act) {
  const before = await floor();
  await act();
  const after = await floor();
  assert.notDeepEqual(after, before, `${name}: the action changed nothing`);
  assert.ok(await enabled('#undo'), `${name}: Undo is not active`);
  assert.ok(!(await enabled('#redo')), `${name}: Redo is active before any undo`);
  await page.click('#undo');
  assert.deepEqual(await floor(), before, `${name}: toolbar Undo`);
  assert.ok(await enabled('#redo'), `${name}: Redo is not active after Undo`);
  await page.click('#redo');
  assert.deepEqual(await floor(), after, `${name}: toolbar Redo`);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await floor(), before, `${name}: Ctrl+Z`);
  await page.keyboard.press('Control+Shift+z');
  assert.deepEqual(await floor(), after, `${name}: Ctrl+Shift+Z`);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await floor(), before, `${name}: Ctrl+Z again`);
  await page.keyboard.press('Control+y');
  assert.deepEqual(await floor(), after, `${name}: Ctrl+Y`);
  return { before, after };
}

// ---------- free editor ----------
await page.click('#menu-close');
await page.click('#file-toggle');
await page.click('#clear');
assert.ok(!(await enabled('#undo')), 'Undo is active on a cleared workspace');
assert.ok(!(await enabled('#redo')), 'Redo is active on a cleared workspace');

await page.click('#new-floor');
await page.click('#level-up');
let a, b;
await check('place', async () => { a = await place('const:Nat', 80, 120); });
await check('place second', async () => { b = await place('const:Nat', 80, 260); });

await check('move', async () => {
  const [x, y] = await center(`[data-select="${a}"] >> nth=0`);
  await drag([x + 10, y], [x + 140, y + 60]);
});

// Wire a Number's output to nothing yet: use a Build block to receive wires.
const nat = a;
await check('wire', async () => {
  const f = await floor();
  const root = f.nodes.find((n) => n.kind === 'floor');
  await drag(await center(`[data-out="${nat}|out"]`), await center(`[data-in="${root.id}|resultType"]`));
});

await select((await floor()).nodes.find((n) => n.kind === 'floor').id);
await page.keyboard.press('i');
await check('rename', async () => {
  await page.keyboard.press('F2');
  await page.fill('#rename-name', 'renamed');
  await page.press('#rename-name', 'Enter');
});

const zone = await place('lambda', 500, 120);
await check('resize', async () => {
  await drag(await center(`[data-resize="${zone}"]`), (([x, y]) => [x + 90, y + 70])(await center(`[data-resize="${zone}"]`)));
});

const tidied = await check('Tidy', async () => { await page.click('#tidy'); });
const size = ({ nodes }, id) => nodes.find((n) => n.id === id);
assert.ok(size(tidied.after, zone).w < size(tidied.before, zone).w, 'Tidy did not shrink the λ zone');

// Number value: the stepper on a Number machine.
const num = await place('const:0', 80, 400);
const value = async () => JSON.stringify((await nodeOf(num)));
await check('number value', async () => { await page.click(`[data-machine="${num}"][data-action="number-more"]`); });
assert.notEqual(await value(), undefined);

await check('delete', async () => {
  await select(a);
  await page.keyboard.press('Delete');
});

// Typing in a field keeps the browser's own undo; the editor ignores it.
await select((await floor()).nodes.find((n) => n.kind === 'floor').id);
await page.keyboard.press('i');
await page.keyboard.press('F2');
const rename = page.locator('#rename-name');
await rename.fill('draft');
const snapshot = await floor();
await page.keyboard.press('Control+z');
assert.deepEqual(await floor(), snapshot, 'Ctrl+Z in a text field undid the workspace');
await page.keyboard.press('Escape');

// A new edit after Undo drops the redo history.
await page.keyboard.press('Control+z');
assert.ok(await enabled('#redo'), 'Redo is inactive after Undo');
await place('const:Nat', 700, 500);
assert.ok(!(await enabled('#redo')), 'A new edit left Redo active');

// Screenshot: both buttons active.
await page.keyboard.press('Control+z');
assert.ok((await enabled('#undo')) && (await enabled('#redo')));
if (out) await page.screenshot({ path: join(out, 'history-dark.png') });

// ---------- locked campaign statement ----------
await page.click('#campaign');
await page.click('[data-level="0/0"]');
await page.locator('#dialog').waitFor({ state: 'visible' });
await page.click('#dialog-buttons button:has-text("Start")');
assert.ok(!(await enabled('#undo')), 'A fresh level has history');
const fresh = await floor();
const root = fresh.nodes.find((n) => n.kind === 'floor');
const hp = `${root.id}|dock:${root.docks.find((d) => d.name === 'hp').id}`;
await page.keyboard.press('Control+z');
assert.deepEqual(await floor(), fresh, 'Undo on a fresh level changed the statement');
await check('level wire', async () => {
  await drag(await center(`[data-out="${hp}"]`), await center(`[data-in="${root.id}|result"]`));
  if (await page.locator('#dialog').isVisible()) await page.click('#dialog-buttons button:has-text("Stay here")');
});
// Undoing back to the start keeps every locked wire of the statement.
while (await enabled('#undo')) await page.click('#undo');
assert.deepEqual(await floor(), fresh, 'Undo broke the locked statement');
assert.ok((await floor()).wires.every((w) => w.locked), 'Undo unlocked a statement wire');

// Build count, in a level where Build has two inputs.
await page.click('#level-list');
await page.click('[data-level="2/1"]');
await page.locator('#dialog').waitFor({ state: 'visible' });
await page.click('#dialog-buttons button:has-text("Start")');
assert.ok(!(await enabled('#undo')), 'A new level has history');
const lvl = await floor();
const top = lvl.nodes.find((n) => n.kind === 'floor');
await page.click(`[data-dock="${top.id}|${top.docks.find((d) => d.name === 'h').id}"]`);
await page.click('#build');
const cbox = await page.locator('#canvas').boundingBox();
await page.mouse.click(cbox.x + 330, cbox.y + 340);
const built = (await selected()).node;
const apps = () => state((id) => window.provingWithPipes.analysis.floors.at(-1).applications[id], built);
assert.deepEqual(await apps(), { count: 2, total: 2 });
await check('build count', async () => { await page.click(`[data-machine="${built}"][data-action="apply-less"]`); });
assert.deepEqual(await apps(), { count: 1, total: 2 }, 'Redo left the Build count off');

assert.deepEqual(errors, [], errors.join('\n'));
await close();
console.log('history: ok');
