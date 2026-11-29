// Draws add and addZero in the editor from an empty workspace, using only
// mouse and keyboard input, then runs Lean on the editor's To Lean output.
//
//   node editor/e2e/draw.mjs [output-dir]
//
// Uses the browser setup in browser.mjs. The output directory receives
// screenshots and the drawn workspace as JSON.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runLean } from '../../core/run-lean.mjs';
import { openEditor } from './browser.mjs';

const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });

const { page, errors, close } = await openEditor();
// An empty workspace opens the campaign menu; this script uses the free editor.
await page.click('#menu-close');

const state = (f, arg) => page.evaluate(f, arg);
const selected = () => state(() => window.provingWithPipes.selection);
const analysis = () => state(() => window.provingWithPipes.analysis.floors.at(-1));
let level = 0;

async function setLevel(target) {
  while (level < target) { await page.click('#level-up'); level++; }
  while (level > target) { await page.click('#level-down'); level--; }
}

async function canvasPoint(x, y) {
  const box = await page.locator('#canvas').boundingBox();
  return [box.x + x, box.y + y];
}

async function place(key, x, y) {
  const item = page.locator(`[data-palette="${key}"]`);
  const closedGroup = page.locator('details:not([open])').filter({ has: item }).locator('summary');
  if (await closedGroup.count()) await closedGroup.click();
  await item.click();
  await page.mouse.click(...await canvasPoint(x, y));
  return (await selected()).node;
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

// The levels of an outlet and a socket, as the analysis places them.
const levelsOf = (from, to) => state(([f, t]) => {
  const a = window.provingWithPipes.analysis.floors.at(-1);
  const [fn, fp] = f.split('|');
  const [tn, tp] = t.split('|');
  return [a.outlets[fn]?.[fp]?.level ?? a.levels[fn] ?? 0, a.sockets[tn]?.[tp]?.level ?? 0];
}, [from, to]);

// Draws a wire on the level of its higher end; the lower end shows through.
// With `miss`, the drag starts below the outlet and drops beside the
// socket, off their drawn shapes, as a hurried player does.
async function wire(from, to, { miss = 0 } = {}) {
  const [ls, lt] = await levelsOf(from, to);
  if (Math.abs(ls - lt) > 1) throw new Error(`Wire ${from} → ${to} spans levels ${ls} and ${lt}`);
  await setLevel(Math.max(ls, lt));
  const edge = async (selector, dx, dy) => {
    const box = await page.locator(selector).boundingBox();
    if (!box) throw new Error(`Not visible: ${selector}`);
    return [box.x + box.width / 2 + (dx ? dx * (box.width / 2 + miss) : 0), box.y + box.height / 2 + (dy ? dy * (box.height / 2 + miss) : 0)];
  };
  await drag(await edge(`[data-out="${from}"]`, 0, miss ? 1 : 0), await edge(`[data-in="${to}"]`, miss ? 1 : 0, 0));
  const drawn = await state(([f, t]) => window.provingWithPipes.workspace.floors.at(-1).wires
    .some((w) => `${w.from.node}|${w.from.port}` === f && `${w.to.node}|${w.to.port}` === t), [from, to]);
  if (!drawn) {
    await shoot('failure');
    throw new Error(`Wire ${from} → ${to} was not drawn`);
  }
}

const nodeOf = (id) => state((i) => window.provingWithPipes.workspace.floors.at(-1).nodes.find((n) => n.id === i), id);
const nodeExists = async (id) => !!(await nodeOf(id));
const levelOfNode = async (id) => (await analysis()).levels[id] ?? (await nodeOf(id)).level ?? 0;

async function resize(id, dx, dy) {
  await setLevel(await levelOfNode(id));
  const [x, y] = await center(`[data-resize="${id}"]`);
  await drag([x, y], [x + dx, y + dy]);
}

// Build places its block where the next click goes; click below the selection.
async function buildBelow(id) {
  const box = await page.locator(`[data-node="${id}"] >> nth=0`).boundingBox();
  await page.click('#build');
  await page.mouse.click(box.x + 10, box.y + box.height + 70);
  return (await selected()).node;
}

async function select(id) {
  await setLevel(await levelOfNode(id));
  await page.click(`[data-select="${id}"] >> nth=0`, { position: { x: 20, y: 8 }, force: true });
}

// Double-clicking a block zooms in on it alone.
async function open(id) {
  await setLevel(await levelOfNode(id));
  await page.dblclick(`[data-select="${id}"] >> nth=0`, { position: { x: 20, y: 8 }, force: true });
  if (!(await state((i) => window.provingWithPipes.view.open.has(i), id))) throw new Error(`Block ${id} did not open`);
}

async function saveName(name) {
  await page.fill('#rename-name', name);
  await page.press('#rename-name', 'Enter');
}

async function addDock(zone, name) {
  await select(zone);
  await page.keyboard.press('i');
  await page.keyboard.press('F2');
  await saveName(name);
  return (await selected()).dock;
}

async function newFloor(name, docks) {
  await page.click('#new-floor');
  await page.locator('#floors [aria-current]').dblclick();
  const input = page.getByRole('textbox', { name: 'Machine name' });
  await input.fill(name);
  await input.press('Enter');
  level = await state(() => window.provingWithPipes.view.focus);
  const floor = (await selected()).node;
  const ids = [];
  for (const dock of docks) ids.push(await addDock(floor, dock));
  return [floor, ids];
}

const arms = (match) => state(([m]) => {
  const f = window.provingWithPipes.workspace.floors.at(-1);
  return Object.fromEntries(f.nodes.filter((n) => n.match === m).map((n) => [n.ctor, { id: n.id, docks: n.docks.map((d) => d.id) }]));
}, [match]);

// Toggles blueprint on a block or zone and returns its abstracted inputs.
async function toggleBlueprint(id) {
  await select(id);
  await page.click('#blueprint');
  return (await nodeOf(id)).blueprint?.abstract;
}

async function blueprintZone(x, y, docks, [dw, dh] = [0, 0]) {
  const zone = await place('lambda', x, y);
  if (dw || dh) await resize(zone, dw, dh);
  await page.locator(`[data-dock="${zone}|${(await nodeOf(zone)).docks[0].id}"]`).click();
  await page.keyboard.press('Delete');
  const ids = [];
  for (const name of docks) ids.push(await addDock(zone, name));
  const abs = await toggleBlueprint(zone);
  if (Object.keys(abs ?? {}).sort().join() !== ids.map((d) => `gap:${d}`).sort().join()) {
    throw new Error(`Blueprint did not abstract the zone's unwired inputs: ${JSON.stringify(abs)}`);
  }
  return [zone, ids];
}

// Clicks a wire near its target, where it no longer shares a path, and deletes it.
async function deleteWireInto(node, port) {
  const id = await state(([n, p]) => window.provingWithPipes.workspace.floors.at(-1).wires.find((w) => w.to.node === n && w.to.port === p).id, [node, port]);
  const [x, y] = await page.locator(`[data-wire="${id}"]`).evaluate((path) => {
    const q = path.getPointAtLength(path.getTotalLength() - 25);
    const m = path.getScreenCTM();
    return [m.a * q.x + m.c * q.y + m.e, m.b * q.x + m.d * q.y + m.f];
  });
  await page.mouse.click(x, y);
  await page.keyboard.press('Delete');
  if (await state((i) => window.provingWithPipes.workspace.floors.at(-1).wires.some((w) => w.id === i), id)) {
    throw new Error(`Wire ${id} was not deleted`);
  }
}

// The checker fills in count inputs of the block; zoomed out, they stay hidden.
async function expectAutomation(id, count) {
  const filled = (await analysis()).automation[id] ?? 0;
  if (filled !== count) throw new Error(`Block ${id} has ${filled} automatic inputs, expected ${count}`);
  if (await page.locator(`[data-node="${id}"] .auto`).count()) throw new Error(`Block ${id} shows a mark for its automatic inputs`);
}

async function expectLevels(id, expected) {
  const sockets = (await analysis()).sockets[id];
  const actual = Object.fromEntries(Object.keys(expected).map((p) => [p, sockets[p]?.level]));
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`Levels of ${id}: ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
}

async function shoot(name) {
  if (out) await page.screenshot({ path: join(out, `${name}.png`) });
}

// ---------- add ----------
await page.click('#file-toggle');
await page.click('#clear');
{
  const [F, [m, n]] = await newFloor('add', ['m', 'n']);
  await setLevel(1);
  const nat = await place('const:Nat', 60, 120);
  for (const port of [`type:${m}`, `type:${n}`, 'resultType']) await wire(`${nat}|out`, `${F}|${port}`);
  assert.equal(await page.locator('#problems .unfinished').textContent(), 'Machine unfinished');
  const draft = runLean(await page.textContent('#lean'));
  assert.ifError(draft.error);
  assert.equal(draft.status, 0, draft.stdout + draft.stderr);
  assert.match(draft.stdout + draft.stderr, /warning:.*sorry/);
  // A blueprinted zone abstracts its new dock; nothing needs it here, so delete it.
  const [spare] = await blueprintZone(700, 130, ['x']);
  await select(spare);
  await page.keyboard.press('Delete');
  if (await nodeExists(spare)) throw new Error('Delete did not remove the blueprint zone');
  // One Match block: its arms come from the scrutinee's type.
  await setLevel(0);
  const match = await place('match', 60, 340);
  if (Object.keys(await arms(match)).length) throw new Error('A Match without a scrutinee has arms');
  await wire(`${F}|dock:${n}`, `${match}|scrutinee`);
  const { 'Nat.zero': zero, 'Nat.succ': succ } = await arms(match);
  if (!zero || !succ) throw new Error('Wiring a Nat scrutinee did not give the Nat arms');
  await resize(match, 300, 60);
  await resize(succ.id, 280, 60);
  await wire(`${F}|dock:${m}`, `${zero.id}|result`);
  const self = await place('self', 420, 490);
  await wire(`${F}|dock:${m}`, `${self}|arg:0`);
  await wire(`${succ.id}|dock:${succ.docks[0]}`, `${self}|arg:1`);
  const step = await place('const:Nat.succ', 440, 580);
  const stepGeometry = async () => [
    ...Object.values(await page.locator(`[data-node="${step}"]`).boundingBox()),
    ...await center(`[data-in="${step}|arg:0"]`),
    ...await center(`[data-out="${step}|out"]`),
  ].map((v) => Math.round(v * 100));
  const beforeWire = await stepGeometry();
  const stepAt = await state((id) => { const n = window.provingWithPipes.workspace.floors.flatMap((f) => f.nodes).find((m) => m.id === id); return [n.x, n.y]; }, step);
  assert.equal(await state((id) => window.provingWithPipes.view.open.has(id), step), true);
  await shoot('auto-detail-before');
  await wire(`${self}|out`, `${step}|arg:0`);
  assert.equal(await state((id) => window.provingWithPipes.view.open.has(id), step), false);
  // Once wired, the block closes to a small block at the same top left.
  const afterWire = await stepGeometry();
  assert.ok(afterWire[3] < beforeWire[3], 'auto-detail did not close to a small block');
  assert.deepEqual(await state((id) => { const n = window.provingWithPipes.workspace.floors.flatMap((f) => f.nodes).find((m) => m.id === id); return [n.x, n.y]; }, step), stepAt, 'closing auto-detail moved the block');
  await shoot('auto-detail-after');
  await wire(`${step}|out`, `${succ.id}|result`, { miss: 10 });
  await wire(`${match}|out`, `${F}|result`);
  // The motive is abstracted out of the result type.
  await setLevel(0);
  await expectAutomation(match, 1);
  // m enters the Nat.succ arm as a captured value, through a gate in its side wall.
  if (!(await page.locator('[data-gate="capture"]').count())) throw new Error('No side gate for the captured m');
  await setLevel(1);
  await shoot('add-level-1');
  await setLevel(0);
  await shoot('add-floor');
}

// ---------- addZero ----------
{
  const [F, [n]] = await newFloor('addZero', ['n']);
  await setLevel(1);
  const nat = await place('const:Nat', 60, 120);
  await wire(`${nat}|out`, `${F}|type:${n}`);
  // The family fun j => add 0 j = j, built once as a blueprinted zone.
  const [P, [j]] = await blueprintZone(540, 150, ['j'], [160, 150]);
  await wire(`${nat}|out`, `${P}|type:${j}`);
  const z1 = await place('const:Nat.zero', 560, 220);
  const add1 = await place('const:add', 680, 220);
  const eq1 = await place('const:Eq', 640, 320);
  await wire(`${z1}|out`, `${add1}|arg:0`);
  await wire(`${P}|dock:${j}`, `${add1}|arg:1`);
  await wire(`${add1}|out`, `${eq1}|arg:1`);
  await wire(`${P}|dock:${j}`, `${eq1}|arg:2`);
  await wire(`${eq1}|out`, `${P}|result`);
  await expectAutomation(eq1, 1);
  const family = (await analysis()).outlets[P].out;
  if (family.label !== 'Nat → Prop' || family.kind !== 'type') throw new Error(`Blueprint outlet: ${JSON.stringify(family)}`);
  // The statement is the family built at n; Build takes its type from its input wire.
  await select(P);
  const statement = await buildBelow(P);
  const fn = (await analysis()).sockets[statement].fn;
  if (fn.label !== 'Nat → Prop') throw new Error(`Build's input: ${JSON.stringify(fn)}`);
  await wire(`${F}|dock:${n}`, `${statement}|arg:0`);
  await wire(`${statement}|out`, `${F}|resultType`);
  // By dependency, n moves up to level 1 and Nat to level 2: the data dock n is faint there.
  await setLevel(2);
  if (!(await page.locator(`[data-dock="${F}|${n}"]`).evaluate((e) => e.closest('.ghost') !== null))) {
    throw new Error('Dock n is not faint on level 2');
  }
  await setLevel(0);
  const match = await place('match', 40, 640);
  await wire(`${F}|dock:${n}`, `${match}|scrutinee`);
  const { 'Nat.zero': zero, 'Nat.succ': succ } = await arms(match);
  await resize(match, 340, 200);
  await resize(succ.id, 360, 160);
  // A new Match stays open while its motive is still missing.
  if (!(await state((i) => window.provingWithPipes.view.open.has(i), match))) throw new Error('The unfinished Match did not stay open');
  await wire(`${P}|out`, `${match}|motive`);
  await wire(`${match}|out`, `${F}|result`);
  // Nat.zero arm: Eq.refl 0.
  await setLevel(1);
  const z3 = await place('const:Nat.zero', 100, 790);
  await setLevel(0);
  const refl = await place('const:Eq.refl', 100, 860);
  await wire(`${z3}|out`, `${refl}|arg:1`);
  await wire(`${refl}|out`, `${zero.id}|result`);
  // Nat.succ arm: congrArg (fun x => Nat.succ x) (Self k).
  const k = `${succ.id}|dock:${succ.docks[0]}`;
  // Blueprint toggles on the block itself and abstracts its unwired input;
  // clicking a socket of the blueprinted block toggles that input.
  await setLevel(1);
  const lifted = await place('const:Nat.succ', 640, 820);
  if (JSON.stringify(await toggleBlueprint(lifted)) !== '{"arg:0":"x"}') throw new Error(`Blueprint did not abstract arg:0: ${JSON.stringify(await nodeOf(lifted))}`);
  if (await toggleBlueprint(lifted)) throw new Error('Blueprint did not toggle off');
  await toggleBlueprint(lifted);
  const abstractedNow = async () => Object.keys((await nodeOf(lifted)).blueprint.abstract);
  await page.click(`[data-in="${lifted}|arg:0"]`);
  if ((await abstractedNow()).length) throw new Error('Clicking the capped socket did not reopen it');
  await page.click(`[data-in="${lifted}|arg:0"]`);
  if ((await abstractedNow()).join() !== 'arg:0') throw new Error('Clicking the open socket did not cap it');
  // Exercise deletion and moving: place a stray block, delete it, and
  // place Self off to one side before dragging it into the arm.
  const stray = await place('const:Nat', 820, 820);
  await page.keyboard.press('Delete');
  if (await nodeExists(stray)) throw new Error('Delete did not remove the block');
  await setLevel(0);
  const self = await place('self', 1000, 330);
  await drag(await center(`[data-move="${self}"]`), await canvasPoint(850, 840));
  if ((await nodeOf(self)).zone !== succ.id) throw new Error('Self did not move into the Nat.succ arm');
  await wire(k, `${self}|arg:0`);
  await setLevel(0);
  const congr = await place('const:congrArg', 420, 980);
  await wire(`${lifted}|out`, `${congr}|arg:4`);
  await wire(`${self}|out`, `${congr}|arg:5`);
  await wire(`${congr}|out`, `${succ.id}|result`);
  // congrArg's α, β, a₁ and a₂ and Eq.refl's α are filled in. The Match
  // fills in nothing, as its motive is wired.
  await setLevel(0);
  await expectAutomation(congr, 4);
  await expectAutomation(refl, 1);
  await expectAutomation(match, 0);
  // congrArg spreads over three levels: h on the floor, f, a₁ and a₂ one
  // level up, and α and β above them.
  await expectLevels(congr, { 'arg:0': 2, 'arg:1': 2, 'arg:2': 1, 'arg:3': 1, 'arg:4': 1, 'arg:5': 0 });
  const a1 = (await analysis()).sockets[congr]['arg:2'];
  if (!a1.forced || a1.label !== 'add 0 k') throw new Error(`congrArg's a₁: ${JSON.stringify(a1)}`);
  // Zoomed out, the filled-in inputs are hidden; zoomed in on congrArg, they show.
  await setLevel(1);
  if (await page.locator(`[data-in="${congr}|arg:2"]`).count()) throw new Error('A zoomed-out congrArg shows its filled-in inputs');
  await open(congr);
  await setLevel(1);
  if (!await page.locator(`[data-in="${congr}|arg:2"]`).getAttribute('data-forced')) {
    throw new Error('congrArg\'s a₁ socket lacks the automation marker');
  }
  await shoot('addZero-congrArg-level-1');
  await setLevel(2);
  await shoot('addZero-congrArg-level-2');
  // A wire into a forced input must agree with the inferred value.
  await wire(k, `${congr}|arg:2`);
  const [[badWire, clash]] = Object.entries((await analysis()).wireErrors);
  assert.equal(clash, 'Inferred add 0 k, but the wire carries k');
  await setLevel(0);
  await page.locator(`[data-wire-error="${badWire}"]`).click();
  level = await state(() => window.provingWithPipes.view.focus);
  const fault = page.locator('.wire-fault.selected');
  assert.equal(await fault.getAttribute('d'), await page.locator(`[data-wire="${badWire}"]`).getAttribute('d'));
  assert.notEqual(await fault.evaluate((path) => getComputedStyle(path).stroke), 'none');
  assert.equal(await page.locator('#problems .unfinished').count(), 0);
  await shoot('failing-wire');
  await deleteWireInto(congr, 'arg:2');
  // The floor holds only proof wiring.
  const floorWires = await state(() => {
    const f = window.provingWithPipes.workspace.floors.at(-1);
    const a = window.provingWithPipes.analysis.floors.at(-1);
    return f.wires.filter((w) => a.wireLevels[w.id] === 0).map((w) => [w.id, a.wireKinds[w.id]]);
  });
  if (!floorWires.length || floorWires.some(([, kind]) => kind !== 'pipe')) throw new Error(`Floor wires that are not proofs: ${JSON.stringify(floorWires)}`);
  for (const l of [2, 1, 0]) {
    await setLevel(l);
    await shoot(`addZero-level-${l}`);
  }
  // Show every level at once, then contract back to one.
  await page.click('#expand');
  await shoot('addZero-all-levels');
  await page.click('#expand');
  if (await state(() => window.provingWithPipes.view.expanded)) throw new Error('The view did not contract');
  await page.click('#zoom-in');
  await shoot('addZero-zoomed-in');
  await page.click('#zoom-out');
  // Build puts a blueprint's function back on the floor as a block.
  await select(lifted);
  const built = await buildBelow(lifted);
  const sockets = (await analysis()).sockets[built];
  if (sockets['arg:0']?.label !== 'Nat') throw new Error(`Build block sockets: ${JSON.stringify(sockets)}`);
  await page.keyboard.press('Delete');
}

// Save: download the JSON, then reload and rely on localStorage.
await page.click('#file-toggle');
const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
const saved = JSON.parse(readFileSync(await download.path(), 'utf8'));
if (saved.floors.length !== 2) throw new Error('Downloaded workspace lacks the floors');
const before = await page.textContent('#lean');
await page.reload();
if ((await page.textContent('#lean')) !== before) throw new Error('Reload lost the workspace');

// Themes: each draws the same interactive parts, and the choice survives a reload.
level = 0;
await page.click('[data-floor="1"]');
const parts = () => state(() => ['data-in', 'data-out', 'data-dock', 'data-select', 'data-wire']
  .map((a) => document.querySelectorAll(`#canvas [${a}]`).length).join());
const themeIds = await page.locator('#theme option').evaluateAll((os) => os.map((o) => o.value));
if (themeIds.length < 2) throw new Error(`Expected several themes, got ${themeIds}`);
const reference = await parts();
for (const theme of themeIds) {
  await page.selectOption('#theme', theme);
  if ((await state(() => window.provingWithPipes.theme)) !== theme) throw new Error(`Theme ${theme} did not apply`);
  await page.waitForFunction((t) => document.querySelector(`link[data-theme-css="${t}"]`)?.sheet, theme);
  if ((await parts()) !== reference) throw new Error(`Theme ${theme} draws ${await parts()} interactive parts, not ${reference}`);
  for (const l of [0, 1, 2]) {
    await setLevel(l);
    await shoot(`theme-${theme}-level-${l}`);
  }
  await setLevel(0);
  await page.click('#expand');
  await shoot(`theme-${theme}-all-levels`);
  await page.click('#expand');
  await page.click('#zoom-in');
  await shoot(`theme-${theme}-zoomed-in`);
  await page.click('#zoom-out');
}
await page.reload();
if ((await state(() => window.provingWithPipes.theme)) !== themeIds.at(-1)) throw new Error('Reload lost the theme');
await page.selectOption('#theme', themeIds[0]);

const problems = await page.textContent('#problems');
const lean = await page.textContent('#lean');
const workspace = await state(() => window.provingWithPipes.workspace);
if (out) writeFileSync(join(out, 'workspace.json'), `${JSON.stringify(workspace, null, 1)}\n`);

await page.click('#new-floor');
const thirdTab = page.locator('#floors [aria-current]');
await thirdTab.press('F2');
const floorName = page.getByRole('textbox', { name: 'Machine name' });
await floorName.fill('add');
await floorName.press('Enter');
assert.equal(await floorName.evaluate((input) => input.validity.valid), false, 'Machine names must remain unique');
await floorName.press('Escape');
assert.equal(await thirdTab.textContent(), 'machine3');
await page.getByRole('button', { name: 'Delete machine machine3' }).click();
assert.equal(await thirdTab.textContent(), 'addZero');
assert.equal(await page.locator('#floors [data-floor]').count(), 2);
await close();

if (errors.length) throw new Error(`Page errors: ${errors.join('; ')}`);
if (!/^def add /m.test(lean) || !/theorem addZero /.test(lean)) throw new Error(`Missing Lean output. Problems: ${problems}\n${lean}`);
const result = runLean(lean);
if (result.error) throw result.error;
if (result.status !== 0 || result.stdout + result.stderr) throw new Error(`Lean rejected the output:\n${result.stdout}${result.stderr}\n${lean}`);
console.log('Drew add and addZero; Lean 4.33 accepts the To Lean output.');
