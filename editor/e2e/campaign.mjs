// Plays the first campaign levels through the interface: picks a level in
// the menu, wires its solution with the mouse, and expects the outro. Then
// reloads and checks the progress kept in localStorage.
//
//   node editor/e2e/campaign.mjs [output-dir]
//
// Uses the browser setup in browser.mjs. The output directory receives a
// screenshot of each solved level.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Chapter } from '../level.mjs';
import { openEditor } from './browser.mjs';

const implication = JSON.parse(readFileSync(new URL('../../campaign/implication.json', import.meta.url), 'utf8'));
const implicationIndex = (id) => implication.levels.findIndex((level) => level.id === id);
const titleOf = (id) => implication.levels[implicationIndex(id)].title;
const naturals = JSON.parse(readFileSync(new URL('../../campaign/naturals.json', import.meta.url), 'utf8'));
const naturalsIndex = (id) => naturals.levels.findIndex((level) => level.id === id);
const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });

const { page, errors, close } = await openEditor();
await page.setViewportSize({ width: 1440, height: 900 });
await page.emulateMedia({ colorScheme: 'dark' });
const state = (f, arg) => page.evaluate(f, arg);
const floor = () => state(() => window.provingWithPipes.workspace.floors.at(-1));
const button = (name) => page.locator('#dialog-buttons').getByRole('button', { name, exact: true });
async function openMenu() {
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await expectDialog('Menu');
}
async function openLevels() {
  await openMenu();
  await button('Levels').click();
  await page.locator('#menu').waitFor({ state: 'visible' });
}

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

// Outlets and sockets by dock name or node id.
async function dock(name) {
  const f = await floor();
  const root = f.nodes.find((n) => n.kind === 'floor');
  return `${root.id}|dock:${root.docks.find((d) => d.name === name).id}`;
}
const result = async () => `${(await floor()).nodes.find((n) => n.kind === 'floor').id}|result`;
async function dockText(name) {
  const key = (await dock(name)).replace('|dock:', '|');
  return (await page.locator(`[data-dock="${key}"] ~ text`).allTextContents()).join(' ');
}
const raisedText = async (name) => page.locator(`.lv0 [data-out="${await dock(name)}"] + .porttext`).textContent();

async function wire(from, to, clicks = false) {
  const a = await center(`[data-out="${from}"]`);
  const b = await center(`[data-in="${to}"]`);
  if (clicks) {
    await page.mouse.click(...a);
    await page.mouse.move(...b);
    if (!(await page.locator('#overlay .drag').count())) throw new Error('No preview for the pending wire');
    await page.mouse.click(...b);
  } else await drag(a, b);
  const [fn, fp] = from.split('|');
  const [tn, tp] = to.split('|');
  if (!(await floor()).wires.some((w) => w.from.node === fn && w.from.port === fp && w.to.node === tn && w.to.port === tp)) {
    throw new Error(`Wire ${from} → ${to} was not drawn`);
  }
}

async function place(key, x, y) {
  await page.click(`[data-palette="${key}"]`);
  const box = await page.locator('#canvas').boundingBox();
  await page.mouse.click(box.x + x, box.y + y);
  return state(() => window.provingWithPipes.selection.node);
}

async function startFromMenu(c, i, title) {
  if (await page.locator('#menu').isHidden()) await openLevels();
  await page.click(`[data-level="${c}/${i}"]`);
  assert.ok(await page.locator('#dialog').isHidden());
  assert.ok((await page.textContent('#level-heading')).includes(title));
}

async function expectDialog(text) {
  await page.locator('#dialog').waitFor({ state: 'visible', timeout: 5000 });
  const title = await page.textContent('#dialog-title');
  if (!title.includes(text)) throw new Error(`Dialog "${title}", expected "${text}"`);
}

async function expectSolved(title, shot) {
  await expectDialog(`Solved: ${title}`);
  if (out) await page.screenshot({ path: join(out, `${shot}.png`) });
}

async function expectPalette(keys) {
  const shown = await page.locator('[data-palette]').evaluateAll((bs) => bs.map((b) => b.dataset.palette));
  if (shown.join() !== keys.join()) throw new Error(`Palette ${shown.join()}, expected ${keys.join()}`);
}

const focus = () => state(() => window.provingWithPipes.view.focus);
async function expectGroundOnly() {
  assert.ok(await page.locator('#floor-controls').isHidden());
  assert.equal(await page.locator('#canvas .stagelink').count(), 0);
  assert.equal(await focus(), 0);
}

// Two clicks from a fresh public visit to the first wiring job.
const firstTitle = titleOf('first_delivery');
await expectDialog('Welcome to Proving with Pipes');
await button('Campaign (recommended)').click();
await expectDialog(`Level 1: ${firstTitle}`);
await page.getByRole('img', { name: /Nat\.succ block/ }).waitFor();
assert.equal(await state(() => document.activeElement.textContent), 'Play level');
await button('Play level').click();
assert.ok(await page.locator('#dialog').isHidden());
assert.equal(await page.textContent('#level-heading'), `Level 1: ${firstTitle}`);
await expectPalette([]);
await expectGroundOnly();
if (await page.locator('#new-floor').isVisible()) throw new Error('Level mode shows floor editing');
await openMenu();
assert.ok(await button('Next level').isHidden(), 'An unsolved level offers Next level');
await button('Resume level').click();
assert.equal(await dockText('hp'), 'p');
assert.equal(await raisedText('p'), 'p : Prop');
assert.match(await page.textContent('#lean'), /\(hp : p\)/);
if (out) await page.screenshot({ path: join(out, 'deliver-start.png') });
const hp = await dock('hp');
const goal = await result();
await page.mouse.click(...await center(`[data-out="${hp}"]`));
await page.keyboard.press('Escape');
await page.mouse.click(...await center(`[data-in="${goal}"]`));
if (await page.locator('#dialog').isVisible()) throw new Error('Escape did not cancel the wire');
await page.mouse.click(...await center(`[data-out="${hp}"]`));
await expectSolved(firstTitle, 'first_delivery');
if ((await floor()).wires.filter((w) => w.locked).length !== (await floor()).wires.length - 1) throw new Error('The statement changed');

// Staying on a solved floor leaves navigation in Menu and only term export.
await button('Stay here').click();
assert.equal(await page.getByLabel('Lean proof style').count(), 0);
assert.equal(await page.getByRole('option', { name: 'Tactics' }).count(), 0);
assert.match(await page.textContent('#lean'), /:=\n  hp\n/);
await openLevels();
assert.equal(await page.textContent('#menu-title'), 'Levels · First Shifts');
assert.equal(await page.locator('#chapters [aria-current="true"]').textContent(), `✓ ${firstTitle}`);
await page.click('#menu-close');
assert.equal(await state(() => document.activeElement.id), 'player-menu');
await openMenu();
await button('Next level').click();
assert.ok(await page.locator('#dialog').isHidden());
assert.match(await page.textContent('#level-heading'), /Pick the proof$/);
await expectGroundOnly();
assert.equal(await dockText('hq'), 'q');
assert.equal(await raisedText('p'), 'p : Prop');
assert.equal(await raisedText('q'), 'q : Prop');
await wire(await dock('hq'), await result());
assert.ok(await page.locator('#dialog').isHidden(), 'A proof of q must not fill an order for p');
await wire(await dock('hp'), await result());
await expectSolved('Pick the proof', 'deliver');
await button('Next level').click();
assert.match(await page.textContent('#level-heading'), /Deliver a function$/);
await expectPalette([]);
await expectGroundOnly();
await wire(await dock('h'), await result());
await expectSolved('Deliver a function', 'deliver_machine');
await button('Next level').click();

async function restartLevel() {
  await openMenu();
  await button('Restart level…').click();
  await expectDialog('Restart this level?');
  await button('Restart').click();
}

// Reload keeps deletions; Restart restores the starter and its wires.
async function restartStarter(kind, title, shot) {
  const start = await floor();
  const starters = start.nodes.filter((n) => !n.locked);
  assert.deepEqual(starters.map((n) => n.kind), [kind]);
  const { id } = starters[0];
  const remaining = start.wires.filter((w) => w.from.node !== id && w.to.node !== id);
  assert.ok(start.wires.filter((w) => !remaining.includes(w)).every((w) => !w.locked));
  if (out) await page.screenshot({ path: join(out, `${shot}-start.png`) });
  const part = kind === 'lambda' ? '.band' : '.plate';
  await page.locator(`.lv0 ${part}[data-move="${id}"]`).first().click({ position: { x: 20, y: kind === 'lambda' ? 45 : 8 } });
  await page.keyboard.press('Delete');
  const edited = await floor();
  assert.deepEqual(edited.nodes, start.nodes.filter((n) => n.id !== id));
  assert.deepEqual(edited.wires, remaining);
  await page.reload();
  await page.locator('#level-heading').waitFor({ state: 'visible' });
  assert.ok((await page.textContent('#level-heading')).includes(title));
  assert.ok(await page.locator('#dialog').isHidden());
  assert.deepEqual(await floor(), edited);
  await restartLevel();
  assert.deepEqual(await floor(), start);
  return id;
}

// The function and result wires are already in place; only the proof is missing.
const modusTitle = titleOf('modus_ponens');
assert.ok((await page.textContent('#level-heading')).endsWith(modusTitle));
await expectPalette(['built']);
assert.equal(await page.locator('[data-palette="built"]').textContent(), 'Build');
assert.ok(await page.locator('#build').isHidden());
const build = async (name, x, y) => applyFunction(await dock(name), x, y);
async function applyFunction(outlet, x, y) {
  await page.click(`[data-out="${outlet}"]`);
  await page.getByRole('button', { name: 'Apply function' }).click();
  // The Build lands where the next click goes.
  assert.equal(await state(() => window.provingWithPipes.selection.node), outlet.split('|')[0]);
  const canvas = await page.locator('#canvas').boundingBox();
  await page.mouse.move(canvas.x + x, canvas.y + y);
  assert.ok(await page.locator('#overlay .landing').count(), 'No outline of the zone the Build lands in');
  await page.mouse.click(canvas.x + x, canvas.y + y);
  const placed = await state(() => window.provingWithPipes.selection.node);
  assert.ok(await isOpen(placed), 'The placed Build did not open');
  return placed;
}
const isOpen = (id) => state((i) => window.provingWithPipes.view.open.has(i), id);
const placed = await restartStarter('built', modusTitle, 'modus_ponens');
await expectGroundOnly();
await page.keyboard.press(']');
await page.keyboard.press('[');
await page.mouse.click(...await center('.lv0 .stage.above'));
await expectGroundOnly();
assert.equal(await dockText('h'), 'p → q');
await wire(await dock('hp'), await result());
assert.equal(await page.locator(`[data-goto="${placed}|arg:0"]`).textContent(), 'Build (ground floor): wire input 1 (p)');
const buildInput = `[data-in="${placed}|arg:0"]`;
const buildGoal = `[data-in="${await result()}"]`;
const buildProof = `[data-out="${await dock('hp')}"]`;
const buildFunction = `[data-out="${await dock('h')}"]`;
const outputHint = page.locator(`.wire-port:has(${buildGoal}) .output-hint`);
const target = (selector, fit) => page.locator(`.wire-${fit ? 'fit' : 'miss'} ${selector}`);
for (const colorScheme of ['light', 'dark']) {
  await page.emulateMedia({ colorScheme });
  assert.equal(await outputHint.count(), 1);
  assert.notEqual(await outputHint.evaluate((el) => getComputedStyle(el).animationName), 'none');
  const a = await center(buildProof), b = await center(buildInput);
  await page.mouse.move(...a);
  await page.mouse.down();
  await page.mouse.move(...b);
  assert.equal(await target(buildInput, true).count(), 1);
  assert.equal(await target(buildGoal, false).count(), 1);
  if (out) await page.screenshot({ path: join(out, `wire-hints-${colorScheme}.png`) });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await page.locator('.wire-fit, .wire-miss, #overlay .drag').count(), 0);
}
await page.emulateMedia({ reducedMotion: 'reduce' });
assert.equal(await outputHint.evaluate((el) => getComputedStyle(el).animationName), 'none');
await page.emulateMedia({ reducedMotion: 'no-preference' });
assert.equal(await outputHint.count(), 1, 'A mismatched result must still pulse');
const [a, b] = await Promise.all([center(buildInput), center(buildProof)]);
await page.mouse.move(...a);
await page.mouse.down();
await page.mouse.move(...b);
assert.equal(await target(buildProof, true).count(), 1);
assert.equal(await target(buildFunction, false).count(), 1);
await page.mouse.up();
assert.equal(await page.locator('.wire-fit, .wire-miss').count(), 0);
await wire(`${placed}|out`, await result());
assert.equal(await outputHint.count(), 0, 'A fitting result must stop pulsing');
await expectSolved(modusTitle, 'modus_ponens');
await button('Stay here').click();
await restartLevel();
await wire(await dock('hp'), `${placed}|arg:0`);
await expectDialog(`Solved: ${modusTitle}`);
await button('Stay here').click();
if (out) await page.screenshot({ path: join(out, 'build-controls.png') });

// Reload resumes the last level without an intro. While it loads, the
// free-play workspace stays hidden; Menu takes focus once the level opens.
const propData = JSON.parse(readFileSync(new URL('../../campaign/propositional.json', import.meta.url), 'utf8'));
const propositional = new Chapter(propData);
const inductiveData = JSON.parse(readFileSync(new URL('../../campaign/inductive.json', import.meta.url), 'utf8'));
const inductive = new Chapter(inductiveData);
function blankFloors(data, ids) {
  const blank = new Chapter({ ...data, levels: data.levels.map(({ start, ...job }) => job) });
  return Object.fromEntries(ids.map(id => [`${data.id}/${id}`, blank.floor(blank.index.get(id))]));
}
const saveFloors = floors => page.evaluate((saved) => {
  const key = 'proving-with-pipes-campaign', progress = JSON.parse(localStorage.getItem(key));
  Object.assign(progress.floors, saved);
  localStorage.setItem(key, JSON.stringify(progress));
}, floors);
const { promise: campaignReady, resolve: releaseCampaign } = Promise.withResolvers();
const holdCampaign = async (route) => { await campaignReady; await route.continue(); };
await page.route('**/campaign/campaign.json', holdCampaign);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.provingWithPipes);
assert.equal(await state(() => window.provingWithPipes.level), null, 'The campaign loaded before the check');
assert.equal(await page.locator('#floors').isVisible(), false, 'The free-play floor tabs show while a level loads');
releaseCampaign();
await page.locator('#level-heading').waitFor({ state: 'visible' });
await page.unroute('**/campaign/campaign.json', holdCampaign);
assert.ok(await page.locator('#dialog').isHidden());
assert.equal(await state(() => document.activeElement.id), 'player-menu');
const lean = await page.textContent('#lean');
if (!/theorem modus_ponens/.test(lean)) throw new Error(`Reload lost the level's floor:\n${lean}`);
await openLevels();
const solved = await page.locator('#chapters button.solved').count();
if (solved !== 4) throw new Error(`${solved} levels marked solved, expected 4`);

async function expectToolbarFits(key) {
  const { heightDelta, overflow } = await page.locator('.tools').evaluate((bar) => {
    const rows = [...bar.children].filter((el) => el.getClientRects().length).map((el) => {
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2;
    });
    return { overflow: bar.scrollWidth - bar.clientWidth, heightDelta: Math.max(...rows) - Math.min(...rows) };
  });
  assert.ok(overflow === 0 && heightDelta <= 1, `Level ${key}: toolbar does not fit at 1440px (overflow ${overflow}, row delta ${heightDelta})`);
}

// Check the actual rendered dock labels and result gap at laptop size.
// Enter each floor from a manual zoom so the check also guards zoom reset.
const levels = await page.locator('#chapters [data-level]').evaluateAll((buttons) => buttons.map((b) => b.dataset.level));
for (const key of levels) {
  await page.click(`[data-level="${key}"]`);
  const fail = await state(() => {
    const board = document.querySelector('#board');
    const { left, top } = board.getBoundingClientRect();
    const { workspace, view } = window.provingWithPipes;
    const floor = workspace.floors.at(-1);
    // The supplied chain and blueprint in double_eq_add make the floor wider.
    const minScale = floor.name === 'double_eq_add' ? 0.6 : 0.8;
    if (view.scale < minScale) return `floor shrunk to ${Math.round(view.scale * 100)}%`;
    const root = workspace.floors.at(-1).nodes.find((n) => n.kind === 'floor');
    const frame = board.querySelector(`.lv0 [data-node="${root.id}"]`).getBoundingClientRect();
    if (frame.right > left + board.clientWidth) return 'floor frame wider than the board';
    const docks = [...board.querySelectorAll(`.lv0 [data-dock^="${root.id}|"]`)].map((el) => el.parentElement);
    const result = board.querySelector(`.lv0 [data-in="${root.id}|result"]`);
    if (!result) return 'missing result gap';
    const visiblePorts = [...docks];
    // Tall prewired boards can scroll. Only an open output needs to be
    // reachable without scrolling on entry.
    if (!workspace.floors.at(-1).wires.some(({ to }) => to.node === root.id && to.port === 'result')) {
      visiblePorts.push(result.closest('.lv0'));
    }
    const bounds = visiblePorts.map((el) => el.getBoundingClientRect());
    for (const [i, a] of bounds.entries()) {
      if (a.left < left || a.right > left + board.clientWidth || a.top < top || a.bottom > top + board.clientHeight) {
        return `${i === docks.length ? 'result' : `dock ${i + 1}`} outside the board`;
      }
      if (bounds.slice(0, i).some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)) {
        return 'overlapping docks or result';
      }
    }
  });
  if (fail) throw new Error(`Level ${key}: ${fail}`);
  await expectToolbarFits(key);
  if (out && key === '2/4') await page.screenshot({ path: join(out, 'pipeline.png') });
  await page.click('#zoom-in');
  await openLevels();
}

// The sweep above checks the authored starts. The placement tests below
// build alternative proofs on saved blank boards.
await saveFloors({
  ...blankFloors(propData, ['cases', 'and_comm_iff']),
  ...blankFloors(inductiveData, ['mirror', 'tree_map', 'mirror_mirror', 'even_half']),
});
await page.reload();
await page.locator('#level-heading').waitFor({ state: 'visible' });

// Blueprint a block: no λ zone is offered and congrArg's function is not
// filled in, so the function comes from the Blueprint button on Nat.succ.
await startFromMenu(3, naturalsIndex('succ_congr'), 'Successor preserves equality');
assert.ok(await page.locator('#floor-controls').isVisible());
assert.equal(await focus(), 0);
await page.click('#level-up');
assert.equal(await focus(), 1);
await page.click('#level-down');
assert.equal(await focus(), 0);
if ((await page.locator('[data-palette^="lambda"]').count()) !== 0) throw new Error('Blueprint a block offers a λ zone');
const congr = (await floor()).nodes.find((n) => !n.locked && n.name === 'congrArg').id;
const succ = (await floor()).nodes.find((n) => !n.locked && n.name === 'Nat.succ').id;
assert.ok(!(await page.locator('#job-hint').isDisabled()), "congrArg's function was filled in");
await page.click('#level-up');
await page.locator(`.lv1 .plate[data-select="${succ}"]`).click();
await page.click('#blueprint');
const abstract = (await floor()).nodes.find((n) => n.id === succ).blueprint?.abstract;
if (Object.keys(abstract ?? {}).join() !== 'arg:0') throw new Error(`Blueprint abstracted ${JSON.stringify(abstract)}`);
// A click-to-click wire in progress is cancelled when the floor changes.
await page.mouse.click(...await center(`[data-out="${succ}|out"]`));
assert.equal(await page.locator('#overlay .drag').count(), 1);
await page.keyboard.press('[');
assert.equal(await state(() => window.provingWithPipes.view.focus), 0);
await page.keyboard.press(']');
await page.mouse.click(...await center(`[data-in="${congr}|arg:4"]`));
assert.ok(!(await floor()).wires.some((w) => w.from.node === succ && w.to.node === congr));
await page.keyboard.press('Escape');
await page.click('#level-down');
// The rightmost chevron above congrArg leads to its function socket.
const chevron = page.locator('.lv0 .stagelink:has(.link)').last();
await chevron.click();
assert.equal(await state(() => window.provingWithPipes.view.focus), 1);
await page.click('#level-down');
await chevron.focus();
await page.keyboard.press('Enter');
assert.equal(await state(() => window.provingWithPipes.view.focus), 1);
await page.click('#level-down');
// Problems also goes to the socket's level and marks it.
const go = page.locator('#problems [data-goto]', { hasText: 'congrArg (floor 1)' });
if ((await go.count()) !== 1) throw new Error(`Problems: ${await page.textContent('#problems')}`);
await go.click();
if ((await state(() => window.provingWithPipes.view.focus)) !== 1) throw new Error('Problems did not focus level 1');
if (!(await page.locator(`.socket-highlight`).count())) throw new Error('The missing socket is not marked');
const plate = page.locator(`.plate[data-select="${congr}"]`);
await plate.click();
assert.deepEqual(await state(() => window.provingWithPipes.selection), { node: congr });
await page.click('#level-up');
assert.ok(await page.locator(`.lv2 [data-in^="${congr}|"]`).count(), 'The opened block has type sockets upstairs');
await page.locator('#canvas').click({ position: { x: 70, y: 250 } });
assert.notEqual(await state(() => window.provingWithPipes.selection?.node), congr);
await page.click('#level-down');
await plate.click();
assert.deepEqual(await state(() => window.provingWithPipes.selection), { node: congr });
await wire(`${succ}|out`, `${congr}|arg:4`);
await expectSolved('Successor preserves equality', 'succ_congr');
await button('Stay here').click();

// Helpers for λ zones.
const node = async (id) => (await floor()).nodes.find((n) => n.id === id);
async function inside(id, fx, fy) {
  const box = await page.locator(`[data-select="${id}"] >> nth=0`).boundingBox();
  const c = await page.locator('#canvas').boundingBox();
  return [box.x - c.x + box.width * fx, box.y - c.y + box.height * fy];
}
const machineButton = (id, action) => page.locator(`[data-machine="${id}"][data-action="${action}"]`);
const firstInput = async (id) => (await node(id)).docks[0].id;
async function resizeMachine(id, dx, dy) {
  const grip = `[data-resize="${id}"]`;
  const board = page.locator('#board');
  const scroll = await board.evaluate((el) => [el.scrollLeft, el.scrollTop]);
  await page.locator(grip).scrollIntoViewIfNeeded();
  const [x, y] = await center(grip);
  await drag([x, y], [x + dx, y + dy]);
  await board.evaluate((el, pos) => el.scrollTo(...pos), scroll);
}
async function startImplication(id) {
  await startFromMenu(0, implicationIndex(id), titleOf(id));
  assert.ok(await page.locator('#job-hint').isEnabled(), `${id} must start unfinished`);
}
async function finishImplication(id, shot = id) {
  await expectSolved(titleOf(id), shot);
  await button('Stay here').click();
}
const starter = async (kind) => (await floor()).nodes.find((n) => n.kind === kind && !n.locked);
const zoneDock = (zone, name) => `${zone.id}|dock:${zone.docks.find((d) => d.name === name).id}`;

// Chain: a new Build feeds the prewired one.
await startImplication('chain');
const chainStarters = (await floor()).nodes.filter((n) => !n.locked);
assert.deepEqual(chainStarters.map((n) => n.kind), ['built']);
const firstUse = () => page.locator('button.first-use:visible').allTextContents();
assert.deepEqual(await firstUse(), ['Build'], 'Chain highlights Build in the palette');
if (out) await page.screenshot({ path: join(out, 'chain-start.png') });
await page.emulateMedia({ reducedMotion: 'reduce' });
assert.equal(await page.locator('[data-palette="built"]').evaluate((el) => getComputedStyle(el).animationName), 'none');
await page.emulateMedia({ reducedMotion: 'no-preference' });
await page.click('[data-palette="built"]');
assert.deepEqual(await firstUse(), [], 'A chosen tool needs no highlight');
await page.keyboard.press('Escape');
assert.deepEqual(await firstUse(), ['Build'], 'Cancelling brings the highlight back');
const step1 = await place('built', 220, 330);
assert.deepEqual(await firstUse(), [], 'Placing the Build ends its highlight');
await wire(await dock('hpq'), `${step1}|fn`);
await wire(await dock('hp'), `${step1}|arg:0`);
await wire(`${step1}|out`, `${chainStarters[0].id}|arg:0`);
await finishImplication('chain');

await startImplication('choose_chain');
let source = await dock('hp');
for (const [i, name] of ['hpq', 'hqr'].entries()) {
  const step = await build(name, 180 + i * 200, 320 + i * 72);
  await wire(source, `${step}|arg:0`);
  assert.ok(await isOpen(step), 'The Build closed itself once its sockets were filled');
  source = `${step}|out`;
}
await wire(source, await result());
await finishImplication('choose_chain');

await startImplication('two_sockets');
await wire(await dock('hq'), `${(await starter('built')).id}|arg:1`);
await finishImplication('two_sockets');

// Choosing the proposition for excluded middle highlights the way up.
await startFromMenu(1, propositional.index.get('by_contrapositive'), 'Prove q from the contrapositive');
assert.deepEqual(await firstUse(), ['▲']);
await page.click('#level-up');
assert.deepEqual(await firstUse(), [], 'Going up a floor ends its highlight');
await page.click('#level-down');
assert.deepEqual(await firstUse(), [], 'The way up is known');

// Change application depth on a two-input Build without replacing it.
const predicate = new Chapter(JSON.parse(readFileSync(new URL('../../campaign/predicate.json', import.meta.url), 'utf8')));
const openPredicate = (id) => startFromMenu(2, predicate.index.get(id), predicate.chapter.levels[predicate.index.get(id)].title);
await openPredicate('forall_chain');
const two = await build('hpq', 330, 340);
const application = () => state((id) => window.provingWithPipes.analysis.floors.at(-1).applications[id], two);
assert.deepEqual(await application(), { count: 2, total: 2 });
if (out) await page.screenshot({ path: join(out, 'build-full-application.png') });
await machineButton(two, 'apply-less').click();
assert.deepEqual(await application(), { count: 1, total: 2 });
assert.equal(await page.locator(`[data-in="${two}|arg:1"]`).count(), 0);
const outputType = () => state((id) => window.provingWithPipes.analysis.floors.at(-1).outlets[id].out.label, two);
assert.match(await outputType(), /→/);
if (out) await page.screenshot({ path: join(out, 'build-partial-application.png') });
await machineButton(two, 'apply-more').press('Enter');
assert.deepEqual(await application(), { count: 2, total: 2 });
await wire(await dock('hp'), `${two}|arg:1`);
assert.equal(await machineButton(two, 'apply-less').getAttribute('aria-disabled'), 'true');

// Ready-made function: complete the lone gap inside an already-connected blueprint.
await startImplication('ready_made_function');
await expectPalette(['built', 'lambda']);
const readyStart = await floor();
const suppliedZone = await starter('lambda');
assert.ok(suppliedZone.blueprint);
assert.equal(await state((id) => window.provingWithPipes.analysis.floors.at(-1).outlets[id].out.label, suppliedZone.id), 'p → r');
if (out) await page.screenshot({ path: join(out, 'ready-made-function-start.png') });
const missingInput = readyStart.nodes.find((n) => n.zone === suppliedZone.id && n.kind === 'built' &&
  !readyStart.wires.some((w) => w.to.node === n.id && w.to.port === 'arg:0'));
const finishBlueprint = () => wire(zoneDock(suppliedZone, 'hp'), `${missingInput.id}|arg:0`);
await finishBlueprint();
await button('Stay here').click();
await restartLevel();
assert.deepEqual(await floor(), readyStart);
await finishBlueprint();
await expectSolved(titleOf('ready_made_function'), 'ready-made-function');
await button('Next level').click();
assert.ok((await page.textContent('#level-heading')).endsWith(titleOf('identity')));

// If, then: fresh starters are blueprints, but a saved plain zone stays plain.
await startFromMenu(0, implicationIndex('assume'), titleOf('assume'));
await expectPalette(['lambda']);
if ((await page.textContent('#add-dock')) !== 'Add input') throw new Error('The add input button is misnamed');
const id = await restartStarter('lambda', titleOf('assume'), 'assume');
assert.ok((await node(id)).blueprint);
assert.equal((await node(id)).docks.length, 1);
const selectZone = (zoneId) => page.locator(`[data-board-select="node:${zoneId}"]`).first().press('Enter');
await selectZone(id);
assert.deepEqual(await firstUse(), ['Add input'], 'The starter is already a blueprint');
await page.getByRole('button', { name: 'Add input' }).click();
assert.equal((await node(id)).docks.length, 2);
await page.keyboard.press('Delete');
assert.equal((await node(id)).docks.length, 1);
await selectZone(id);
const blueprint = page.getByRole('button', { name: 'To blueprint' });
await blueprint.press('Enter');
assert.equal(await blueprint.getAttribute('aria-pressed'), 'false');
await page.reload();
await page.getByRole('heading', { name: new RegExp(`${titleOf('assume')}$`) }).waitFor();
assert.equal((await node(id)).blueprint, undefined, 'Reload preserves a plain zone');
for (let i = 0; i < 30 && !(await button('Stay here').isVisible()); i++) await page.locator('#job-hint').evaluate((b) => b.click());
await expectSolved(titleOf('assume'), 'assume');
await button('Stay here').click();
await openMenu();
await button('Restart level…').click();
await button('Restart').click();
await selectZone(id);
assert.equal(await blueprint.getAttribute('aria-pressed'), 'true');
assert.deepEqual(await firstUse(), ['Add input'], 'Restart highlights the input the player still needs to add');
if (Object.keys((await node(id)).blueprint?.abstract ?? {}).length !== 1) throw new Error('Blueprint did not open the zone input');
const beforeResize = await node(id);
const casing = await page.locator(`[data-node="${id}"] .outerwall`).boundingBox();
const inner = await page.locator(`[data-node="${id}"] .zone`).boundingBox();
const [gripX, gripY] = await center(`[data-resize="${id}"]`);
assert.ok(gripX > inner.x + inner.width && gripX < casing.x + casing.width && gripY > inner.y + inner.height);
await resizeMachine(id, 66, 38);
assert.ok((await node(id)).w > beforeResize.w && (await node(id)).h > beforeResize.h);
if (out) await page.screenshot({ path: join(out, 'blueprint-casing-resized.png') });
assert.deepEqual(await page.locator(`#problems [data-goto^="${id}|"]`).allTextContents(), ['λ zone (ground floor): wire result socket']);
assert.equal(await page.locator('[data-gate="value"]').count(), 0, 'The blueprint wall has a second, non-wiring port');

// Blueprint: the zone already delivers p → p, so only its result is open.
await startFromMenu(0, implicationIndex('identity'), titleOf('identity'));
const ready = (await floor()).nodes.find((n) => n.kind === 'lambda' && !n.locked);
assert.ok(ready.blueprint, 'Blueprint starts with a blueprint');
if (out) await page.screenshot({ path: join(out, 'identity-start.png') });
await wire(`${ready.id}|dock:${ready.docks[0].id}`, `${ready.id}|result`);
await expectSolved(titleOf('identity'), 'identity');
await button('Stay here').click();

// Keepsake: the blueprint's input type is wired, and the player connects the rest.
await startFromMenu(0, implicationIndex('keep'), titleOf('keep'));
const keeper = (await floor()).nodes.find((n) => n.kind === 'lambda' && !n.locked);
assert.ok(keeper.blueprint, 'Keepsake starts with a blueprint');
if (out) await page.screenshot({ path: join(out, 'keep-start.png') });
await wire(await dock('hp'), `${keeper.id}|result`);
await wire(`${keeper.id}|out`, await result());
await expectSolved(titleOf('keep'), 'keep');
await button('Stay here').click();

await startImplication('build_inside');
await wire(zoneDock(await starter('lambda'), 'hp'), `${(await starter('built')).id}|arg:0`);
await finishImplication('build_inside');

// Composition: Builds of outside functions inside a blueprinted zone.
await startImplication('compose');
assert.deepEqual(await firstUse(), ['λ zone']);
const comp = await place('lambda', 120, 300);
const cx = await firstInput(comp);
assert.ok((await node(comp)).blueprint);
await wire(`${comp}|out`, await result());
const inner1 = await build('hpq', ...await inside(comp, 0.3, 0.55));
const inner2 = await build('hqr', ...await inside(comp, 0.7, 0.55));
for (const b of [inner1, inner2]) if ((await node(b)).zone !== comp) throw new Error('A Build did not land in the λ zone');
await wire(`${comp}|dock:${cx}`, `${inner1}|arg:0`);
await wire(`${inner1}|out`, `${inner2}|arg:0`);
await wire(`${inner2}|out`, `${comp}|result`);
await finishImplication('compose');

await startImplication('machine_socket');
await wire(await dock('hpq'), `${(await starter('built')).id}|arg:0`);
await finishImplication('machine_socket');

await startImplication('feed');
const fz = await starter('lambda');
assert.ok(fz.blueprint);
await wire(await dock('hq'), `${fz.id}|result`);
await finishImplication('feed');

await startImplication('flip');
const flipped = await starter('lambda');
const flippedBuild = await applyFunction(zoneDock(flipped, 'h'), ...await inside(flipped.id, 0.55, 0.6));
await wire(zoneDock(flipped, 'hp'), `${flippedBuild}|arg:0`);
await wire(zoneDock(flipped, 'hq'), `${flippedBuild}|arg:1`);
await wire(`${flippedBuild}|out`, `${flipped.id}|result`);
await finishImplication('flip');

// Reversing the inputs of And.intro does not prove the requested conjunction.
await startFromMenu(1, 0, 'Prove True');
await expectPalette(['const:True.intro', 'built', 'lambda']);
const intro = await place('const:True.intro', 450, 400);
await wire(`${intro}|out`, await result(), true);
await expectSolved('Prove True', 'trivial_truth');
await button('Next level').click();
assert.match(await page.textContent('#level-heading'), /Prove both claims$/);
const and = (await floor()).nodes.find((n) => !n.locked && n.name === 'And.intro').id;
await wire(await dock('hq'), `${and}|arg:2`);
await wire(await dock('hp'), `${and}|arg:3`);
if (await page.locator('#dialog').isVisible()) throw new Error('A wrong floor solved the level');
await wire(await dock('hp'), `${and}|arg:2`);
await wire(await dock('hq'), `${and}|arg:3`);
await expectSolved('Prove both claims', 'both');
await button('Stay here').click();

// Even when every input is upstairs, the floor's raised stage offers each
// as an outlet, so it can be wired from level 0.
await startFromMenu(3, naturalsIndex('zero_add'), 'Adding to zero gives the same number');
const n = await dock('n');
if ((await page.locator(`.lv0 [data-out="${n}"]`).count()) !== 1) throw new Error('Level 0 does not offer n as an outlet');
if (out) await page.screenshot({ path: join(out, 'induction-floor.png') });
await page.click('#level-up');
await page.locator(`.lv1 [data-out="${n}"]`).waitFor();
if ((await page.locator(`[data-out="${n}"]`).count()) !== 1) throw new Error('The raised stage repeats the focused dock');
if (out) await page.screenshot({ path: join(out, 'induction-level-1.png') });
const topFloor = await state(() => window.provingWithPipes.analysis.floors.at(-1).maxLevel);
for (let l = 1; l < topFloor; l++) await page.click('#level-up');
assert.ok(await page.locator('#level-up').isDisabled(), 'The up arrow must stop at the highest floor');
await page.keyboard.press(']');
assert.equal(await state(() => window.provingWithPipes.view.focus), topFloor, 'The shortcut must stop at the highest floor');

// Final inspection: two implication proofs side by side at laptop size.
await startFromMenu(1, propositional.index.get('and_comm_iff'), 'Swapping a pair preserves the claim');
const iff = await place('const:Iff.intro', 380, 540);
await wire(`${iff}|out`, await result());
await page.click('#zoom-out');
const iffLabels = await page.locator(`.lv0 [data-in^="${iff}|arg:"] + .porttext`).allTextContents();
assert.deepEqual(iffLabels, ['p ∧ q → q ∧ p', 'q ∧ p → p ∧ q']);
if (out) await page.screenshot({ path: join(out, 'iff-sockets.png') });
await page.click('#zoom-in');
const zones = [await place('lambda', 60, 195), await place('lambda', 430, 195)];
for (const [i, z] of zones.entries()) {
  const d = await firstInput(z);
  assert.ok((await node(z)).blueprint);
  await wire(`${z}|out`, `${iff}|arg:${i + 2}`);
  const [x, y] = await inside(z, 0.18, 0.5);
  const ar = await place('const:And.right', x, y);
  const al = await place('const:And.left', x + 112, y);
  await wire(`${z}|dock:${d}`, `${ar}|arg:2`);
  await wire(`${z}|dock:${d}`, `${al}|arg:2`);
  const pair = await place('const:And.intro', ...await inside(z, 0.19, 0.79));
  if ((await node(pair)).zone !== z) throw new Error('And.intro did not land in the implication');
  await wire(`${ar}|out`, `${pair}|arg:2`);
  await wire(`${al}|out`, `${pair}|arg:3`);
  await page.locator(`.lv0 [data-move="${z}"].band`).first().click({ position: { x: 20, y: 8 } });
  const before = await node(z);
  await page.click('#fit-zone');
  const fitted = await node(z);
  assert.ok(fitted.w > before.w && fitted.h > before.h);
  assert.deepEqual([fitted.x, fitted.y], [before.x, before.y]);
  await page.click('#fit-zone');
  assert.deepEqual(await node(z), fitted);
  if (i === 1 && out) await page.screenshot({ path: join(out, 'final-inspection-floor.png') });
  await wire(`${pair}|out`, `${z}|result`);
}
await expectSolved('Swapping a pair preserves the claim', 'final-inspection-solved');
const board = await page.locator('#board').boundingBox();
const [first, second] = await Promise.all(zones.map((z) => page.locator(`.lv0 [data-node="${z}"]`).boundingBox()));
if (first.x + first.width > second.x || second.x + second.width > board.x + board.width) {
  throw new Error('Final inspection does not fit both implication zones side by side');
}

await button('Stay here').click();
await page.emulateMedia({ colorScheme: 'dark' });
await startFromMenu(3, naturalsIndex('replace_zero'), 'Replace zero');
const unwired = (await floor()).nodes.find((n) => n.kind === 'match').id;
assert.equal(await page.locator('.lv0 .link').count(), 0, 'A new Match draws a stray hidden-level link');
if (out) await page.screenshot({ path: join(out, 'unwired-match.png') });
await wire(`${unwired}|out`, await result());
const scrutineeProblems = page.locator('#problems li.advice', { hasText: "Match's top socket" });
assert.equal(await scrutineeProblems.count(), 1, await page.textContent('#problems'));
await place('match', 600, 290);
assert.equal(await scrutineeProblems.count(), 2, await page.textContent('#problems'));

// Either way: a captured function enters below the arm's own field outlet.
await startFromMenu(1, propositional.index.get('cases'), 'Prove a claim in either case');
const cases = await place('match', 220, 240);
await wire(`${cases}|out`, await result());
await wire(await dock('h'), `${cases}|scrutinee`);
for (const [ctor, name] of [['Or.inl', 'hpr'], ['Or.inr', 'hqr']]) {
  const arm = (await floor()).nodes.find((a) => a.match === cases && a.ctor === ctor);
  const input = `${arm.id}|dock:${arm.docks[0].id}`;
  const machine = await build(name, ...await inside(arm.id, 0.51, 0.62));
  await wire(input, `${machine}|arg:0`);
  await wire(`${machine}|out`, `${arm.id}|result`);
  const title = await page.locator(`.lv0 [data-node="${arm.id}"] .zonetitle`).boundingBox();
  const dockBox = await page.locator(`.lv0 [data-dock="${arm.id}|${arm.docks[0].id}"]`).boundingBox();
  assert.ok(title.y + title.height <= dockBox.y, `${ctor} title overlaps its first field`);
  if (ctor === 'Or.inr') {
    const [_, outletY] = await center(`.lv0 [data-out="${input}"]`);
    const gates = await page.locator('.lv0 [data-gate="capture"]').all();
    const frame = await page.locator(`.lv0 [data-node="${arm.id}"] .zone`).boundingBox();
    const centers = await Promise.all(gates.map(async (g) => {
      const b = await g.boundingBox();
      return [b.x + b.width / 2, b.y + b.height / 2];
    }));
    const capture = centers.find(([x, y]) => (Math.abs(x - frame.x) < 2 || Math.abs(x - frame.x - frame.width) < 2)
      && y > frame.y && y < frame.y + frame.height);
    assert.ok(capture && capture[1] > outletY + 12, 'The capture lines up with the field outlet');
  }
}
await expectDialog('Solved: Prove a claim in either case');
await page.click('#dialog-buttons button:has-text("Stay here")');
if (out) await page.screenshot({ path: join(out, 'either-way.png') });
const [leftArm, rightArm] = (await floor()).nodes.filter((a) => a.match === cases);
await page.locator(`.lv0 [data-move="${leftArm.id}"].band`).first().click({ position: { x: 20, y: 8 } });
await page.click('#fit-zone');
const grown = await node(leftArm.id);
assert.ok(grown.w > leftArm.w && grown.h > leftArm.h);
const armFrame = (id) => page.locator(`[data-node="${id}"] .zone.arm`);
async function expectSeparateArms(left, right) {
  const l = await armFrame(left).boundingBox(), r = await armFrame(right).boundingBox();
  assert.ok(l.x + l.width < r.x, 'Rendered Match arms overlap');
  return [l, r];
}
const beforeArms = await expectSeparateArms(leftArm.id, rightArm.id);
if (out) await page.screenshot({ path: join(out, 'either-way-fit.png') });
await resizeMachine(cases, 90, 48);
const afterArms = await expectSeparateArms(leftArm.id, rightArm.id);
for (let i = 0; i < beforeArms.length; i++) {
  assert.ok(afterArms[i].width > beforeArms[i].width && afterArms[i].height > beforeArms[i].height);
}
assert.ok(Math.abs(afterArms[0].y + afterArms[0].height - afterArms[1].y - afterArms[1].height) < 1);
if (out) await page.screenshot({ path: join(out, 'match-resized.png') });

await startFromMenu(1, propositional.index.get('modus_tollens'), 'Rule out the premise');
for (const [name, x] of [['p', 290], ['q', 530]]) {
  const m = await place('match', x, 260);
  if (name === 'p') await wire(`${m}|out`, await result());
  await wire(await dock(name), `${m}|scrutinee`);
  assert.ok(!(await floor()).nodes.some((n) => n.match === m));
}
assert.deepEqual(await page.locator('#problems li').allTextContents(), [
  'Match has no arms: “p” is a proposition, not a proof.',
  'Match has no arms: “q” is a proposition, not a proof.',
]);
if (out) await page.screenshot({ path: join(out, 'match-propositions.png') });

await startFromMenu(1, propositional.index.get('contradiction'), 'Any claim follows from a contradiction');
const empty = await place('match', 180, 425);
const falseProof = await build('hnp', 370, 245);
await wire(await dock('hp'), `${falseProof}|arg:0`);
await wire(`${empty}|out`, await result());
await wire(`${falseProof}|out`, `${empty}|scrutinee`);
await expectDialog('Solved: Any claim follows from a contradiction');
const nomatch = /nomatch hnp hp/;
assert.match(await page.textContent('#dialog-text'), nomatch);
assert.match(await page.textContent('#lean'), nomatch);
await page.click('#dialog-buttons button:has-text("Stay here")');
if (out) await page.screenshot({ path: join(out, 'contradiction.png') });

async function openArms(input) {
  const from = await dock(input);
  if (!await page.locator(`[data-out="${from}"]`).count()) await page.click('#level-up');
  const m = await place('match', 45, 230);
  await wire(from, `${m}|scrutinee`);
  await wire(`${m}|out`, await result());
  if (await page.textContent('#level-name') !== 'Ground floor') await page.click('#level-down');
  return (await floor()).nodes.filter((a) => a.match === m);
}

await startFromMenu(6, 3, 'Mirror');
const [, tree] = await openArms('t');
const fieldRects = await page.locator(`[data-dock^="${tree.id}|"]`).evaluateAll((els) => els.map((el) => {
  const { left, right } = el.getBoundingClientRect();
  return [left, right];
}));
assert.equal(fieldRects.length, 3);
for (let i = 1; i < fieldRects.length; i++) assert.ok(fieldRects[i - 1][1] < fieldRects[i][0]);
const valueOutlet = page.locator(`[data-out="${tree.id}|dock:${tree.docks[1].id}"]`);
await valueOutlet.click(); // The middle outlet must take the click at its centre.
await page.keyboard.press('Escape');
const self = await place('self', ...await inside(tree.id, 0.1, 0.53));
assert.match(await page.locator(`[data-goto="${self}|arg:1"]`).textContent(), /wire input t\b/);
if (out) await page.screenshot({ path: join(out, '04-tree-fields-and-self.png') });

await startFromMenu(6, 6, 'Mirror twice');
const [leaf, branch] = await openArms('t');
const [, beforeBranch] = await expectSeparateArms(leaf.id, branch.id);
const [leafX, leafY] = await inside(leaf.id, 0.77, 0.56);
const refl = await place('const:Eq.refl', leafX, leafY);
await wire(`${refl}|out`, `${leaf.id}|result`);
const [, afterBranch] = await expectSeparateArms(leaf.id, branch.id);
assert.ok(afterBranch.x > beforeBranch.x, 'Growing an arm did not move its sibling');
const formula = page.locator(`[data-formula]:has([data-in="${leaf.id}|result"]), [data-formula]:has([data-in="${branch.id}|result"])`).last();
assert.ok(await formula.count(), 'No full formula on the truncated arm result');
await page.keyboard.press('Tab');
await formula.focus();
assert.equal(await page.locator('#formula-tooltip:visible').textContent(), await formula.getAttribute('data-formula'));
if (out) await page.screenshot({ path: join(out, '07-full-formula-on-focus.png') });
const [bx, by] = await inside(branch.id, 0.13, 0.55);
await page.click('[data-palette="self"]');
await page.locator('#hint').waitFor();
await expectToolbarFits();
const canvasBox = await page.locator('#canvas').boundingBox();
await page.mouse.move(canvasBox.x + bx, canvasBox.y + by);
await page.locator(`#overlay [data-landing="${branch.id}"]`).waitFor();
if (out) await page.screenshot({ path: join(out, '07-reflow-and-placement.png') });
await page.mouse.click(canvasBox.x + bx, canvasBox.y + by);
assert.equal((await node(await state(() => window.provingWithPipes.selection.node))).zone, branch.id);

await startFromMenu(6, inductive.index.get('even_half'), 'Evens are doubles');
await page.click('#zoom-out');
const [zero, step] = await openArms('h');
const recurse = await place('self', ...await inside(step.id, 0.12, 0.52));
await wire(`${step.id}|dock:${step.docks[1].id}`, `${recurse}|arg:1`);
const nested = await place('match', ...await inside(step.id, 0.51, 0.68));
await wire(`${recurse}|out`, `${nested}|scrutinee`);
const witness = (await floor()).nodes.find((a) => a.match === nested);
assert.equal(witness.ctor, 'Exists.intro');
const [, stepBefore] = await expectSeparateArms(zero.id, step.id);
const witnessBefore = await armFrame(witness.id).boundingBox();
await resizeMachine(zero.id, 135, 0);
const [, stepAfter] = await expectSeparateArms(zero.id, step.id);
const witnessAfter = await armFrame(witness.id).boundingBox();
assert.ok(stepAfter.x > stepBefore.x);
assert.ok(Math.abs((witnessAfter.x - witnessBefore.x) - (stepAfter.x - stepBefore.x)) < 1, 'Nested arm did not move with its parent');
const movable = await place('const:congrArg', 110, 82);
const moveFrom = await center(`[data-move="${movable}"]`);
const moveTo = [witnessAfter.x + witnessAfter.width * 0.42, witnessAfter.y + witnessAfter.height * 0.57];
await page.mouse.move(...moveFrom);
await page.mouse.down();
await page.mouse.move(...moveTo, { steps: 6 });
if (out) await page.screenshot({ path: join(out, '11-nested-arm-drag.png') });
assert.equal(await page.locator('#overlay .landing').getAttribute('data-landing', { timeout: 1000 }), witness.id);
await page.mouse.up();
assert.equal((await node(movable)).zone, witness.id);
const dropped = await page.locator(`[data-move="${movable}"]`).boundingBox();
assert.ok(dropped.x >= (await armFrame(witness.id).boundingBox()).x, 'Dropped block extends past the arm’s left wall');

// Use the first universal proof at an explicit value on the staged board.
await openPredicate('specialize');
const firstBuild = (await floor()).nodes.find((n) => !n.locked && n.kind === 'built').id;
assert.ok(await page.locator('#dialog').isHidden());
await page.click('#level-up');
await wire(await dock('a'), `${firstBuild}|arg:0`);
await expectSolved('Prove P at a', 'specialize');
await button('Stay here').click();

// Supply the witness, not another proof of P a.
await openPredicate('witness');
const firstExists = (await floor()).nodes.find((n) => !n.locked && n.name === 'Exists.intro').id;
await page.click('#level-up');
await wire(await dock('a'), `${firstExists}|arg:2`);
await expectSolved('Show P holds somewhere', 'witness');
await button('Stay here').click();

// Prove the first equality without wiring the inferred value.
await openPredicate('reflexive');
await expectPalette(['const:Eq.refl']);
const firstRefl = await place('const:Eq.refl', 380, 240);
await wire(`${firstRefl}|out`, await result());
await expectSolved('Prove a equals itself', 'reflexive');
await button('Stay here').click();

// Excluded middle needs the universal claim itself, not just a matching result.
await openPredicate('forall_em');
const em = (await floor()).nodes.find((n) => !n.locked && n.name === 'Classical.em').id;
const delivery = await result();
assert.ok((await floor()).wires.some((w) => w.from.node === em && `${w.to.node}|${w.to.port}` === delivery));
assert.ok(await page.locator('#dialog').isHidden(), 'Classical.em solved without a proposition');
assert.equal(await page.locator(`#problems .gap [data-goto="${em}|arg:0"]`).count(), 1);
await page.click('#level-up');
const universal = await place('pi', 220, 280);
assert.equal((await node(universal)).kind, 'pi');
await page.click('#add-dock');
const binder = await firstInput(universal);
// The domain socket is a floor above the Π body's wiring.
await page.click('#level-up');
const natType = await place('const:Nat', 100, 230);
await wire(`${natType}|out`, `${universal}|type:${binder}`);
await page.click('#level-down');
const predicateAtInput = await build('P', ...await inside(universal, 0.3, 0.52));
assert.equal((await node(predicateAtInput)).zone, universal, 'Build did not land inside Π');
await wire(`${predicateAtInput}|out`, `${universal}|result`);
await wire(`${universal}|out`, `${em}|arg:0`);
assert.ok(await page.locator('#dialog').isHidden(), 'The goal inferred the bound value for P');
await wire(`${universal}|dock:${binder}`, `${predicateAtInput}|arg:0`);
await expectSolved('Either every number satisfies P or not', 'forall-em');
await page.click('#dialog-buttons button:has-text("Stay here")');

// Resume the solved floor to compare the statement and To Lean side by side.
const nowhere = predicate.floor(predicate.index.get('not_exists'), { solution: true });
await state(([levelKey, saved]) => {
  const key = 'proving-with-pipes-campaign';
  const progress = JSON.parse(localStorage.getItem(key));
  progress.current = levelKey;
  progress.floors[levelKey] = saved;
  localStorage.setItem(key, JSON.stringify(progress));
}, [`${predicate.chapter.id}/not_exists`, nowhere]);
await page.reload();
await page.getByRole('heading', { name: /Show P holds nowhere$/ }).waitFor();
const negated = /: ¬∃ x, P x/;
assert.match(await page.textContent('#level-statement'), negated);
assert.match(await page.textContent('#lean'), negated);
if (out) await page.screenshot({ path: join(out, 'negated-exists.png') });

// Full cycle on level 0 only: Problems points the Match's top socket at l on
// the raised stage, and the wire comes down the step from there.
await startFromMenu(6, 1, 'Full cycle');
const cycle = await place('match', 40, 220);
await wire(`${cycle}|out`, await result());
const l = await dock('l');
const pointer = page.locator(`#problems [data-goto="${l}"]`);
assert.equal(await pointer.count(), 1, await page.textContent('#problems'));
await pointer.click();
assert.deepEqual(await state(() => window.provingWithPipes.selection), { node: l.split('|')[0], outlet: l.split('|')[1] });
await page.locator('.lv0 .socket-highlight').waitFor();
await page.click('#expand');
await pointer.click();
assert.equal(await state(() => window.provingWithPipes.view.focus), 1);
const highlighted = await page.locator('.lv1 .socket-highlight').boundingBox();
const actualOutlet = await page.locator(`.lv1 [data-out="${l}"]`).boundingBox();
assert.ok(highlighted && actualOutlet && Math.abs(highlighted.x + highlighted.width / 2 - actualOutlet.x - actualOutlet.width / 2) < 1,
  'Problems must highlight the real outlet in All floors');
await page.click('#expand');
await page.click('#level-down');
await wire(l, `${cycle}|scrutinee`);
const down = (await floor()).wires.find((w) => `${w.from.node}|${w.from.port}` === l && w.to.node === cycle);
if (out) await page.screenshot({ path: join(out, 'full-cycle-wired.png') });
assert.equal(await page.locator(`.lv0 [data-wire="${down.id}"]`).count(), 1, 'The wire from the raised stage does not show on level 0');
await page.click('#level-up');
await page.locator(`.lv1 [data-in="${cycle}|scrutinee"]`).waitFor();
await page.locator(`.lv1 [data-select="${cycle}"].band`).click({ position: { x: 12, y: 3 } });
assert.deepEqual(await state(() => window.provingWithPipes.selection), { node: cycle });
await page.click('#level-down');
await page.click('#zoom-out');
for (const arm of (await floor()).nodes.filter((a) => a.match === cycle)) {
  const refl = await place('const:Eq.refl', ...await inside(arm.id, 0.2, 0.45));
  await wire(`${refl}|out`, `${arm.id}|result`);
}
await expectDialog('Solved: Full cycle');
assert.deepEqual(await state(() => [window.provingWithPipes.view.focus, window.provingWithPipes.view.expanded]), [0, false]);
await page.click('#dialog-buttons button:has-text("Stay here")');
if (out) await page.screenshot({ path: join(out, 'full-cycle-level-0.png') });

// Map over a tree on level 0 only: t and α come down from the step, and
// Problems points Self's α there.
await startFromMenu(6, 5, 'Map over a tree');
await page.click('#zoom-out');
const map = await place('match', 30, 200);
await wire(`${map}|out`, await result());
await wire(await dock('t'), `${map}|scrutinee`);
const arms = (await floor()).nodes.filter((a) => a.match === map);
const leafArm = arms.find((a) => a.ctor === 'Tree.leaf'), nodeArm = arms.find((a) => a.ctor === 'Tree.node');
const empty2 = await place('const:Tree.leaf', ...await inside(leafArm.id, 0.4, 0.5));
await wire(`${empty2}|out`, `${leafArm.id}|result`);
const fieldOut = (name) => `${nodeArm.id}|dock:${nodeArm.docks.find((d) => d.name === name).id}`;
const tnode = await place('const:Tree.node', ...await inside(nodeArm.id, 0.3, 0.8));
await wire(`${tnode}|out`, `${nodeArm.id}|result`);
const applied = await build('f', ...await inside(nodeArm.id, 0.45, 0.55));
await wire(fieldOut('value'), `${applied}|arg:0`);
await wire(`${applied}|out`, `${tnode}|arg:2`);
const selves = [];
for (const [side, port, fx] of [['left', 'arg:1', 0.12], ['right', 'arg:3', 0.75]]) {
  const self = await place('self', ...await inside(nodeArm.id, fx, 0.4));
  await wire(await dock('f'), `${self}|arg:2`);
  await wire(fieldOut(side), `${self}|arg:3`);
  await wire(`${self}|out`, `${tnode}|${port}`);
  selves.push(self);
}
const alpha = await dock('α');
assert.ok(await page.locator(`#problems [data-goto="${alpha}"]`).count() >= 1, await page.textContent('#problems'));
if (out) await page.screenshot({ path: join(out, 'map-alpha.png') });
for (const self of selves) await wire(alpha, `${self}|arg:0`);
await expectDialog('Solved: Map over a tree');
assert.deepEqual(await state(() => [window.provingWithPipes.view.focus, window.provingWithPipes.view.expanded]), [0, false]);
await page.click('#dialog-buttons button:has-text("Stay here")');
if (out) await page.screenshot({ path: join(out, 'map-level-0.png') });

// Records: a dependent result raises the fields, not the whole arm.
await startFromMenu(7, 4, 'Swap twice');
await page.click('#level-up');
const swapMatch = await place('match', 530, 269);
await wire(await dock('p'), `${swapMatch}|scrutinee`);
assert.match(await page.locator('#problems .advice').textContent(), /wire its output first/);
if (out) await page.screenshot({ path: join(out, 'records-advice.png') });
await wire(`${swapMatch}|out`, await result());
const pointArm = (await floor()).nodes.find((a) => a.match === swapMatch);
await page.click('#level-down');
const firstField = pointArm.docks[0];
await page.getByRole('button', { name: `Show ${firstField.name} on floor 1` }).click();
await page.locator(`.lv1 [data-out="${pointArm.id}|dock:${firstField.id}"]`).waitFor();
await page.click('#level-down');
const eq = await place('const:Eq.refl', ...await inside(pointArm.id, 0.53, 0.16));
const header = await page.locator(`[data-node="${pointArm.id}"] .band.arm`).first().boundingBox();
const eqLink = await page.locator('.lv0 .link').last().boundingBox();
assert.ok(eqLink.y >= header.y + header.height, 'Eq.refl’s input link crosses the arm header');
const boardFits = () => page.locator('#board').evaluate((b) => b.scrollWidth === b.clientWidth);
assert.ok(await boardFits(), 'The fixture must fit before solving');
if (out) await page.screenshot({ path: join(out, 'records-placed.png') });
await wire(`${eq}|out`, `${pointArm.id}|result`);
await expectDialog('Solved: Swap twice');
await page.click('#dialog-buttons button:has-text("Stay here")');
assert.ok(await boardFits(), 'Solving widened the floor for inferred labels');
if (out) await page.screenshot({ path: join(out, 'records-solved.png') });

await openMenu();
await button('Sandbox').click();
await page.click('#file-toggle');
await page.click('#example');
await page.locator('#board [data-select]').first().waitFor();
assert.ok(await page.locator('#floor-controls').isVisible());
await page.click('#level-up');
assert.ok(await focus() > 0);
await page.click('#level-down');
await page.click('[data-palette="built"]');
await page.locator('#hint').waitFor();
await expectToolbarFits();
if (out) await page.screenshot({ path: join(out, 'free-toolbar.png') });
// Enter by link from a browser with both main progress and a free workspace.
const mainUrl = page.url();
const mainProgress = () => state(() => localStorage.getItem('proving-with-pipes-campaign'));
const savedMain = await mainProgress();
await page.goto(`${mainUrl}?campaign=cub-fp-2026`);
await expectDialog('Level 1: Delivery');
await button('Play level').click();
await openLevels();
assert.equal(await page.textContent('#menu-title'), 'Levels · From wires to lists');
assert.equal(await page.locator('#chapters h3').count(), 3);
assert.equal(await page.locator('#chapters button.solved').count(), 0);
assert.match(await page.textContent('[data-level="0/2"]'), /Chain ★$/);
assert.doesNotMatch(await page.textContent('[data-level="0/0"]'), /★/);
await page.click('#menu-close');
assert.equal(await dockText('hp'), 'p');
assert.equal(await raisedText('p'), 'p : Prop');
assert.match(await page.textContent('#lean'), /\(hp : p\)/);
if (out) await page.screenshot({ path: join(out, 'workshop-job.png') });
await wire(await dock('hp'), await result());
await expectSolved('Delivery', 'workshop-solved');
await page.reload();
await page.getByRole('heading', { name: 'Level 1: Delivery' }).waitFor();
assert.ok(await page.locator('#dialog').isHidden());
await openLevels();
assert.deepEqual(await page.locator('#chapters button.solved').allTextContents(), ['✓ Delivery']);
await startFromMenu(0, 1, 'Build');
assert.equal(await dockText('h'), 'p → q');
assert.equal(await raisedText('p'), 'p : Prop');
assert.equal(await raisedText('q'), 'q : Prop');
if (out) await page.screenshot({ path: join(out, 'workshop-build.png') });
const workshopBuild = (await floor()).nodes.find((n) => n.kind === 'built').id;
await wire(await dock('h'), `${workshopBuild}|fn`);
await wire(await dock('hp'), `${workshopBuild}|arg:0`);
await wire(`${workshopBuild}|out`, await result());
await expectSolved('Build', 'workshop-build-solved');
await button('Stay here').click();
await startFromMenu(0, 2, 'Chain');
assert.match(await page.textContent('#level-title'), /Chain ★$/);
assert.match(await page.textContent('#level-heading'), /Chain ★$/);
const workshopWiring = JSON.parse(readFileSync(new URL('../../campaign/cub-fp-2026/wiring.json', import.meta.url), 'utf8'));
await startFromMenu(0, workshopWiring.levels.findIndex((job) => job.id === 'compose'), 'Compose');
if (out) await page.screenshot({ path: join(out, 'workshop-compose-start.png') });
const workshopZone = await place('lambda', 120, 300);
assert.ok((await node(workshopZone)).blueprint, 'Workshop palette places a blueprint');
assert.equal(await mainProgress(), savedMain);
await page.goto(mainUrl);
assert.ok(await page.locator('#level-heading').isHidden(), 'Sandbox should persist on the public URL');
await openMenu();
await button('Resume campaign').click();
await page.getByRole('heading', { name: /Swap twice$/ }).waitFor();
assert.ok(await page.locator('#dialog').isHidden());
await openLevels();
assert.equal(await page.textContent('#menu-title'), 'Levels · First Shifts');
assert.doesNotMatch(await page.textContent('#chapters'), /Chain equations/);
assert.doesNotMatch(await page.textContent('#chapters'), /★/);
await close();

if (errors.length) throw new Error(`Page errors: ${errors.join('; ')}`);
console.log(`Solved campaign jobs, including Full cycle and Map over a tree from level 0; checked ${levels.length} layouts, toolbar fit, raised inputs, Match arm placement at 1440×900, and the link-only workshop.`);
