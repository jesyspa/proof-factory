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

const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });

const { page, errors, close } = await openEditor();
await page.setViewportSize({ width: 1440, height: 900 });
await page.emulateMedia({ colorScheme: 'dark' });
const state = (f, arg) => page.evaluate(f, arg);
const floor = () => state(() => window.provingWithPipes.workspace.floors.at(-1));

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

// Starts a level from the menu and dismisses its intro.
async function startFromMenu(c, i, title) {
  if (await page.locator('#menu').isHidden()) await page.locator('#campaign:visible, #level-list:visible').click();
  await page.click(`[data-level="${c}/${i}"]`);
  await expectDialog(title);
  await page.click('#dialog-buttons button:has-text("Start")');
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

// A fresh browser has no workspace, so the campaign menu opens.
await page.locator('#menu').waitFor({ state: 'visible' });

// Delivery, through the menu's Start button: one wire from the dock hp to the result.
if ((await page.textContent('#menu-start')) !== 'Start: Delivery') throw new Error('The menu offers no start');
await page.click('#menu-start');
await expectDialog('Delivery');
await page.click('#dialog-buttons button:has-text("Start")');
await expectPalette([]);
if (await page.locator('#new-floor').isVisible()) throw new Error('Level mode shows floor editing');
if (await page.locator('#level-next').isVisible()) throw new Error('An unsolved level offers Next level');
const hp = await dock('hp');
const goal = await result();
await page.mouse.click(...await center(`[data-out="${hp}"]`));
await page.keyboard.press('Escape');
await page.mouse.click(...await center(`[data-in="${goal}"]`));
if (await page.locator('#dialog').isVisible()) throw new Error('Escape did not cancel the wire');
await page.mouse.click(...await center(`[data-out="${hp}"]`));
await expectSolved('Delivery', 'deliver');
if ((await floor()).wires.filter((w) => w.locked).length !== (await floor()).wires.length - 1) throw new Error('The statement changed');

// Staying on a solved floor still leaves campaign navigation in the toolbar.
await page.click('#dialog-buttons button:has-text("Stay here")');
await page.click('#level-list');
await page.locator('#menu').waitFor({ state: 'visible' });
await page.click('#menu-close');
await page.click('#level-next');
await expectDialog('Free sample');
await page.click('#dialog-buttons button:has-text("Start")');
await expectPalette(['const:True.intro']);
const intro = await place('const:True.intro', 450, 400);
await wire(`${intro}|out`, await result(), true);
await expectSolved('Free sample', 'trivial_truth');

// Assembly: And.intro hp hq. Wiring the inputs the wrong way round checks but
// proves q ∧ p, which does not solve the level.
await page.click('#dialog-buttons button:has-text("Next level")');
await expectDialog('Assembly');
await page.click('#dialog-buttons button:has-text("Start")');
const and = await place('const:And.intro', 400, 420);
await wire(`${and}|out`, await result());
await wire(await dock('hq'), `${and}|arg:2`);
await wire(await dock('hp'), `${and}|arg:3`);
if (await page.locator('#dialog').isVisible()) throw new Error('A wrong floor solved the level');
await wire(await dock('hp'), `${and}|arg:2`);
await wire(await dock('hq'), `${and}|arg:3`);
await expectSolved('Assembly', 'both');
await page.click('#dialog-buttons button:has-text("Levels")');

// Modus ponens from the menu: Build applies the dock h to hp.
await startFromMenu(0, 7, 'Build');
const h = (await floor()).nodes.find((n) => n.kind === 'floor').docks.find((d) => d.name === 'h');
await page.click(`[data-dock="${(await floor()).nodes[0].id}|${h.id}"]`);
await page.click('#build');
// The Build lands where the next click goes.
const built = await state(() => window.provingWithPipes.selection.node);
if (built !== (await floor()).nodes[0].id) throw new Error('Build placed a block before the click');
await page.mouse.move(...await center('#canvas'));
if (!(await page.locator('#overlay .landing').count())) throw new Error('No outline of the zone the Build lands in');
const canvas = await page.locator('#canvas').boundingBox();
await page.mouse.click(canvas.x + 380, canvas.y + 330);
const placed = await state(() => window.provingWithPipes.selection.node);
const isOpen = (id) => state((i) => window.provingWithPipes.view.open.has(i), id);
if (!await isOpen(placed)) throw new Error('The placed Build did not open');
await wire(await dock('hp'), `${placed}|arg:0`);
if (await isOpen(placed)) throw new Error('The Build stayed open after its sockets were filled');
await wire(`${placed}|out`, await result());
await expectSolved('Build', 'modus_ponens');
await page.click('#dialog-buttons button:has-text("Stay here")');

// Progress survives a reload, which resumes the last level.
await page.reload();
await expectDialog('Build');
await page.click('#dialog-buttons button:has-text("Start")');
const lean = await page.textContent('#lean');
if (!/theorem modus_ponens/.test(lean)) throw new Error(`Reload lost the level's floor:\n${lean}`);
await page.click('#level-list');
const solved = await page.locator('#chapters button.solved').count();
if (solved !== 4) throw new Error(`${solved} levels marked solved, expected 4`);

// Check the actual rendered dock labels and result gap at laptop size.
// Enter each floor from a manual zoom so the check also guards zoom reset.
const levels = await page.locator('#chapters [data-level]').evaluateAll((buttons) => buttons.map((b) => b.dataset.level));
for (const key of levels) {
  await page.click(`[data-level="${key}"]`);
  await page.click('#dialog-buttons button:has-text("Start")');
  const fail = await state(() => {
    const board = document.querySelector('#board');
    const { left, top } = board.getBoundingClientRect();
    const { workspace, view } = window.provingWithPipes;
    if (view.scale < 0.8) return `floor shrunk to ${Math.round(view.scale * 100)}%`;
    const root = workspace.floors.at(-1).nodes.find((n) => n.kind === 'floor');
    const frame = board.querySelector(`.lv0 [data-node="${root.id}"]`).getBoundingClientRect();
    if (frame.right > left + board.clientWidth) return 'floor frame wider than the board';
    const docks = [...board.querySelectorAll(`.lv0 [data-dock^="${root.id}|"]`)].map((el) => el.parentElement);
    const result = board.querySelector(`.lv0 [data-in="${root.id}|result"]`);
    if (!result) return 'missing result gap';
    const bounds = [...docks, result.closest('.lv0')].map((el) => el.getBoundingClientRect());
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
  if (out && key === '1/4') await page.screenshot({ path: join(out, 'pipeline.png') });
  await page.click('#zoom-in');
  await page.click('#level-list');
}

// Blueprint a machine: no λ zone is offered and congrArg's function is not
// filled in, so the function comes from the Blueprint button on Nat.succ.
await startFromMenu(2, 8, 'Blueprint a machine');
if ((await page.locator('[data-palette^="lambda"]').count()) !== 0) throw new Error('Blueprint a machine offers a λ zone');
const congr = await place('const:congrArg', 450, 470);
await wire(`${congr}|out`, await result());
await wire(await dock('h'), `${congr}|arg:5`);
if (await page.locator('#dialog').isVisible()) throw new Error("congrArg's function was filled in");
const succ = await place('const:Nat.succ', 250, 330);
await page.click('#blueprint');
const abstract = (await floor()).nodes.find((n) => n.id === succ).blueprint?.abstract;
if (Object.keys(abstract ?? {}).join() !== 'arg:0') throw new Error(`Blueprint abstracted ${JSON.stringify(abstract)}`);
// congrArg's output type mentions the function, so its socket is a level up.
// Problems names it; a click goes to its level and marks it.
const go = page.locator('#problems [data-goto]', { hasText: 'congrArg (level 1)' });
if ((await go.count()) !== 1) throw new Error(`Problems: ${await page.textContent('#problems')}`);
await go.click();
if ((await state(() => window.provingWithPipes.view.focus)) !== 1) throw new Error('Problems did not focus level 1');
if (!(await page.locator(`.socket-highlight`).count())) throw new Error('The missing socket is not marked');
await wire(`${succ}|out`, `${congr}|arg:4`);
await expectSolved('Blueprint a machine', 'succ_congr');
await page.click('#dialog-buttons button:has-text("Levels")');

// λ zone: a zone used in place, its inputs fed from outside.
const node = async (id) => (await floor()).nodes.find((n) => n.id === id);
async function inside(id, fx, fy) {
  const box = await page.locator(`[data-select="${id}"] >> nth=0`).boundingBox();
  const c = await page.locator('#canvas').boundingBox();
  return [box.x - c.x + box.width * fx, box.y - c.y + box.height * fy];
}
async function addInput(zone) {
  await page.click(`[data-select="${zone}"] >> nth=0`, { position: { x: 20, y: 8 }, force: true });
  await page.click('#add-dock');
  return (await node(zone)).docks.at(-1).id;
}
await startFromMenu(0, 8, 'λ zone');
if (await page.locator('#blueprint').isVisible()) throw new Error('λ zone offers Blueprint');
if ((await page.textContent('#add-dock')) !== 'Add input') throw new Error('The add input button is misnamed');
const left = await place('const:And.left', 250, 300);
const right = await place('const:And.right', 520, 300);
const zone = await place('lambda', 300, 420);
if ((await node(zone)).blueprint) throw new Error('A level placed a blueprinted λ zone');
const [d1, d2] = [await addInput(zone), await addInput(zone)];
const pair = await place('const:And.intro', ...await inside(zone, 0.5, 0.55));
if ((await node(pair)).zone !== zone) throw new Error('And.intro did not land in the λ zone');
await wire(await dock('h'), `${left}|arg:2`);
await wire(await dock('h'), `${right}|arg:2`);
await wire(`${left}|out`, `${zone}|gap:${d1}`);
await wire(`${right}|out`, `${zone}|gap:${d2}`);
await wire(`${zone}|dock:${d2}`, `${pair}|arg:2`);
await wire(`${zone}|dock:${d1}`, `${pair}|arg:3`);
await wire(`${pair}|out`, `${zone}|result`);
await wire(`${zone}|out`, await result());
await expectSolved('λ zone', 'swap_named');

// Blueprint: the same zone with its input left open is a function.
await page.click('#dialog-buttons button:has-text("Next level")');
await expectDialog('Blueprint');
await page.click('#dialog-buttons button:has-text("Start")');
const both = await place('const:And.intro', 450, 520);
await wire(`${both}|out`, await result());
for (const [x, from, port] of [[200, 'hq', 'arg:2'], [560, 'hp', 'arg:3']]) {
  const z = await place('lambda', x, 330);
  await addInput(z);
  await page.click('#blueprint');
  if (Object.keys((await node(z)).blueprint?.abstract ?? {}).length !== 1) throw new Error('Blueprint did not open the zone input');
  await wire(await dock(from), `${z}|result`);
  await wire(`${z}|out`, `${both}|${port}`);
}
await expectSolved('Blueprint', 'both_ways');
await page.click('#dialog-buttons button:has-text("Levels")');

// Even when every input is upstairs, the floor names the inputs there.
await startFromMenu(2, 9, 'Induction');
const previews = page.locator('.lv0 .stageinputs');
if ((await previews.allTextContents()).join() !== 'n') throw new Error('Level 0 does not point to n');
if (await page.locator(`[data-out="${await dock('n')}"]`).count()) throw new Error('The preview exposes a level-1 outlet');
if (out) await page.screenshot({ path: join(out, 'induction-floor.png') });
await page.click('#level-up');
await page.locator(`.lv1 [data-out="${await dock('n')}"]`).waitFor();
if (await previews.count()) throw new Error('The floor preview repeats the focused dock');
if (out) await page.screenshot({ path: join(out, 'induction-level-1.png') });

// Final inspection: two implication proofs side by side at laptop size.
await startFromMenu(0, 19, 'Final inspection');
const iff = await place('const:Iff.intro', 380, 540);
await wire(`${iff}|out`, await result());
const zones = [await place('lambda', 60, 195), await place('lambda', 430, 195)];
for (const [i, z] of zones.entries()) {
  const d = await addInput(z);
  await page.click('#blueprint');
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
  if (i === 1 && out) await page.screenshot({ path: join(out, 'final-inspection-floor.png') });
  await wire(`${pair}|out`, `${z}|result`);
}
await expectSolved('Final inspection', 'final-inspection-solved');
const board = await page.locator('#board').boundingBox();
const [first, second] = await Promise.all(zones.map((z) => page.locator(`.lv0 [data-node="${z}"]`).boundingBox()));
if (first.x + first.width > second.x || second.x + second.width > board.x + board.width) {
  throw new Error('Final inspection does not fit both implication zones side by side');
}

await page.click('#dialog-buttons button:has-text("Levels")');
await page.emulateMedia({ colorScheme: 'dark' });
await startFromMenu(2, 3, 'Looking inside');
const unwired = await place('match', 300, 290);
await wire(`${unwired}|out`, await result());
const scrutineeProblems = page.locator('#problems li', { hasText: 'Wire the scrutinee' });
assert.equal(await scrutineeProblems.count(), 1, await page.textContent('#problems'));
if (out) await page.screenshot({ path: join(out, 'unwired-match.png') });
await place('match', 600, 290);
assert.equal(await scrutineeProblems.count(), 2, await page.textContent('#problems'));

// Resume the solved floor to compare the statement and To Lean side by side.
const predicate = new Chapter(JSON.parse(readFileSync(new URL('../../campaign/predicate.json', import.meta.url), 'utf8')));
const nowhere = predicate.floor(predicate.index.get('not_exists'), { solution: true });
await state(([levelKey, saved]) => {
  const key = 'proving-with-pipes-campaign';
  const progress = JSON.parse(localStorage.getItem(key));
  progress.current = levelKey;
  progress.floors[levelKey] = saved;
  localStorage.setItem(key, JSON.stringify(progress));
}, [`${predicate.chapter.id}/not_exists`, nowhere]);
await page.reload();
await expectDialog('Nowhere');
await page.click('#dialog-buttons button:has-text("Start")');
const negated = /: ¬∃ x, P x/;
assert.match(await page.textContent('#level-statement'), negated);
assert.match(await page.textContent('#lean'), negated);
if (out) await page.screenshot({ path: join(out, 'negated-exists.png') });

await close();

if (errors.length) throw new Error(`Page errors: ${errors.join('; ')}`);
console.log(`Solved eight levels including Final inspection; checked ${levels.length} floor layouts and Induction’s raised input at 1440×900.`);
