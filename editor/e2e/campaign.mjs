// Plays the first campaign levels through the interface: picks a level in
// the menu, wires its solution with the mouse, and expects the outro. Then
// reloads and checks the progress kept in localStorage.
//
//   node editor/e2e/campaign.mjs [output-dir]
//
// Uses the browser setup in browser.mjs. The output directory receives a
// screenshot of each solved level.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openEditor } from './browser.mjs';

const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });

const { page, errors, close } = await openEditor();
await page.setViewportSize({ width: 1440, height: 900 });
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

// Delivery: one wire from the dock hp to the result.
await startFromMenu(0, 0, 'Delivery');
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
await startFromMenu(0, 8, 'Build');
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

await close();

if (errors.length) throw new Error(`Page errors: ${errors.join('; ')}`);
console.log(`Solved Delivery, Free sample, Assembly, Build and Blueprint a machine; checked ${levels.length} floor layouts at 1440×900.`);
