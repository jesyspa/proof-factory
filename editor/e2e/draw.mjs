// Draws add and addZero in the editor from an empty workspace, using only
// mouse and keyboard input, then runs Lean on the editor's To Lean output.
//
//   node editor/e2e/draw.mjs [output-dir]
//
// Uses Playwright from the project or the global npm root, and the system
// Chromium (override with CHROMIUM). The output directory receives
// screenshots and the drawn workspace as JSON.
import { execSync, spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });

async function playwright() {
  try {
    return await import('playwright');
  } catch {
    const global = execSync('npm root -g', { encoding: 'utf8' }).trim();
    return createRequire(join(global, '/'))('playwright');
  }
}

function serve() {
  const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
  const server = createServer((req, res) => {
    const path = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    const file = path.endsWith('/') ? join(path, 'index.html') : path;
    if (!file.startsWith(root) || !existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const server = await serve();
const { chromium } = await playwright();
const executablePath = process.env.CHROMIUM ?? ['/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync);
const browser = await chromium.launch({ executablePath });
const page = await browser.newPage({ viewport: { width: 1900, height: 1250 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
await page.goto(`http://127.0.0.1:${server.address().port}/editor/`);

const state = (f, arg) => page.evaluate(f, arg);
const selected = () => state(() => window.provingWithPipes.selection);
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
  await page.click(`[data-palette="${key}"]`);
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

async function wire(from, to) {
  const before = await state(() => window.provingWithPipes.workspace.floors.reduce((n, f) => n + f.wires.length, 0));
  await drag(await center(`[data-out="${from}"]`), await center(`[data-in="${to}"]`));
  const after = await state(() => window.provingWithPipes.workspace.floors.reduce((n, f) => n + f.wires.length, 0));
  if (after <= before && !(await state(([t]) => {
    const [node, port] = t.split('|');
    return window.provingWithPipes.workspace.floors.some((f) => f.wires.some((w) => w.to.node === node && w.to.port === port));
  }, [to]))) {
    await shoot('failure');
    throw new Error(`Wire ${from} → ${to} was not drawn`);
  }
}

const nodeOf = (id) => state((i) => window.provingWithPipes.workspace.floors.at(-1).nodes.find((n) => n.id === i), id);
const nodeExists = async (id) => !!(await nodeOf(id));

async function resize(id, dx, dy) {
  const [x, y] = await center(`[data-resize="${id}"]`);
  await drag([x, y], [x + dx, y + dy]);
}

async function select(id) {
  await page.click(`[data-select="${id}"] >> nth=0`, { position: { x: 6, y: 6 } });
}

async function newFloor(name, docks) {
  await page.fill('#name', name);
  await page.click('#new-floor');
  const floor = (await selected()).node;
  const ids = [];
  for (const dock of docks) {
    await select(floor);
    await page.fill('#name', dock);
    await page.click('#add-dock');
    ids.push((await selected()).dock);
  }
  return [floor, ids];
}

async function addDock(zone, name) {
  await select(zone);
  await page.fill('#name', name);
  await page.click('#add-dock');
  return (await selected()).dock;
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

async function expectAutomation(id, count) {
  const shown = await page.locator(`[data-auto="${id}"] .autocount`).textContent().catch(() => null);
  if (shown !== String(count)) throw new Error(`Block ${id} shows ${shown} automatic inputs, expected ${count}`);
}

async function shoot(name) {
  if (out) await page.screenshot({ path: join(out, `${name}.png`) });
}

// ---------- add ----------
await page.click('#clear');
{
  const [F, [m, n]] = await newFloor('add', ['m', 'n']);
  await resize(F, 0, 100);
  await setLevel(1);
  const nat = await place('const:Nat', 60, 90);
  for (const port of [`type:${m}`, `type:${n}`, 'resultType']) await wire(`${nat}|out`, `${F}|${port}`);
  // A blueprinted zone abstracts its new dock; nothing needs it here, so delete it.
  const [spare] = await blueprintZone(700, 110, ['x']);
  await select(spare);
  await page.keyboard.press('Delete');
  if (await nodeExists(spare)) throw new Error('Delete did not remove the blueprint zone');
  await setLevel(0);
  const match = await place('match:Nat', 60, 340);
  await resize(match, 300, 60);
  const { 'Nat.zero': zero, 'Nat.succ': succ } = await arms(match);
  await resize(succ.id, 280, 60);
  await wire(`${F}|dock:${n}`, `${match}|scrutinee`);
  await wire(`${F}|dock:${m}`, `${zero.id}|result`);
  const self = await place('self', 420, 490);
  await wire(`${F}|dock:${m}`, `${self}|arg:0`);
  await wire(`${succ.id}|dock:${succ.docks[0]}`, `${self}|arg:1`);
  const step = await place('const:Nat.succ', 440, 580);
  await wire(`${self}|out`, `${step}|arg:0`);
  await wire(`${step}|out`, `${succ.id}|result`);
  await wire(`${match}|out`, `${F}|result`);
  // The motive is abstracted out of the result type.
  await expectAutomation(match, 1);
  await setLevel(1);
  await shoot('add-scaffolding');
  await setLevel(0);
  await shoot('add-floor');
}

// ---------- addZero ----------
{
  const [F, [n]] = await newFloor('addZero', ['n']);
  await resize(F, 0, 300);
  await setLevel(1);
  const nat = await place('const:Nat', 60, 90);
  await wire(`${nat}|out`, `${F}|type:${n}`);
  // Statement: add 0 n = n. Eq's type argument is filled in from add's.
  const z1 = await place('const:Nat.zero', 60, 170);
  const add1 = await place('const:add', 200, 170);
  const eq1 = await place('const:Eq', 160, 260);
  await wire(`${z1}|out`, `${add1}|arg:0`);
  await wire(`${F}|dock:${n}`, `${add1}|arg:1`);
  await wire(`${add1}|out`, `${eq1}|arg:1`);
  await wire(`${F}|dock:${n}`, `${eq1}|arg:2`);
  await wire(`${eq1}|out`, `${F}|resultType`);
  await expectAutomation(eq1, 1);
  // Each thing shows on its own level: the data dock n is faint one level up.
  if (!(await page.locator(`[data-dock="${F}|${n}"]`).evaluate((e) => e.closest('.ghost') !== null))) {
    throw new Error('Dock n is not faint on level 1');
  }
  await setLevel(0);
  const match = await place('match:Nat', 40, 480);
  await resize(match, 380, 160);
  const { 'Nat.zero': zero, 'Nat.succ': succ } = await arms(match);
  await resize(succ.id, 360, 140);
  await wire(`${F}|dock:${n}`, `${match}|scrutinee`);
  await wire(`${match}|out`, `${F}|result`);
  // Nat.zero arm: Eq.refl 0.
  const z3 = await place('const:Nat.zero', 100, 620);
  const refl = await place('const:Eq.refl', 100, 700);
  await wire(`${z3}|out`, `${refl}|arg:1`);
  await wire(`${refl}|out`, `${zero.id}|result`);
  // Nat.succ arm: congrArg (fun x => Nat.succ x) (Self k).
  const k = `${succ.id}|dock:${succ.docks[0]}`;
  // Blueprint toggles on the block itself and abstracts its unwired input;
  // clicking a socket of the blueprinted block toggles that input.
  const lifted = await place('const:Nat.succ', 600, 680);
  if (JSON.stringify(await toggleBlueprint(lifted)) !== '{"arg:0":"x"}') throw new Error('Blueprint did not abstract arg:0');
  if (await toggleBlueprint(lifted)) throw new Error('Blueprint did not toggle off');
  await toggleBlueprint(lifted);
  const abstractedNow = async () => Object.keys((await nodeOf(lifted)).blueprint.abstract);
  await page.click(`[data-in="${lifted}|arg:0"]`);
  if ((await abstractedNow()).length) throw new Error('Clicking the capped socket did not reopen it');
  await page.click(`[data-in="${lifted}|arg:0"]`);
  if ((await abstractedNow()).join() !== 'arg:0') throw new Error('Clicking the open socket did not cap it');
  // Exercise deletion and moving: place a stray block, delete it, and
  // place Self off to one side before dragging it into the arm.
  const stray = await place('const:Nat', 820, 700);
  await page.keyboard.press('Delete');
  if (await nodeExists(stray)) throw new Error('Delete did not remove the block');
  const self = await place('self', 1000, 330);
  await drag(await center(`[data-node="${self}"] .plate`), await canvasPoint(850, 680));
  if ((await nodeOf(self)).zone !== succ.id) throw new Error('Self did not move into the Nat.succ arm');
  await wire(k, `${self}|arg:0`);
  const congr = await place('const:congrArg', 380, 820);
  await wire(`${lifted}|out`, `${congr}|arg:4`);
  await wire(`${self}|out`, `${congr}|arg:5`);
  await wire(`${congr}|out`, `${succ.id}|result`);
  // congrArg's α, β, a₁ and a₂, Eq.refl's α and the motive are filled in.
  await expectAutomation(congr, 4);
  await expectAutomation(refl, 1);
  await expectAutomation(match, 1);
  const a1 = await state((id) => window.provingWithPipes.analysis.floors.at(-1).sockets[id]['arg:2'], congr);
  if (!a1.forced || a1.label !== 'add 0 k') throw new Error(`congrArg's a₁: ${JSON.stringify(a1)}`);
  if (!(await page.locator(`[data-in="${congr}|arg:2"]`).getAttribute('class')).includes('forced')) {
    throw new Error('congrArg\'s a₁ socket lacks the automation marker');
  }
  // A wire into a forced input must agree with the inferred value.
  await wire(k, `${congr}|arg:2`);
  const clash = await state(() => Object.values(window.provingWithPipes.analysis.floors.at(-1).wireErrors));
  if (clash.join() !== 'Inferred add 0 k, but the wire carries k') throw new Error(`Disagreeing wire: ${clash}`);
  await deleteWireInto(congr, 'arg:2');
  await setLevel(1);
  const scaffolding = await state(() => {
    const f = window.provingWithPipes.workspace.floors.at(-1);
    const a = window.provingWithPipes.analysis.floors.at(-1);
    return f.wires.filter((w) => a.wireLevels[w.id] >= 1).map((w) => w.to);
  });
  const statement = new Set([F, add1, eq1]);
  if (!scaffolding.every((t) => statement.has(t.node))) throw new Error(`Scaffolding wires beyond the statement: ${JSON.stringify(scaffolding)}`);
  await shoot('addZero-scaffolding');
  await setLevel(0);
  await shoot('addZero-floor');
  // Build puts the blueprint's function back on the floor as a block.
  await select(lifted);
  await page.click('#build');
  const built = (await selected()).node;
  const sockets = await state((id) => window.provingWithPipes.analysis.floors.at(-1).sockets[id], built);
  if (sockets['arg:0']?.label !== 'Nat') throw new Error(`Build block sockets: ${JSON.stringify(sockets)}`);
  await page.keyboard.press('Delete');
}

// Save: download the JSON, then reload and rely on localStorage.
const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
const saved = JSON.parse(readFileSync(await download.path(), 'utf8'));
if (saved.floors.length !== 2) throw new Error('Downloaded workspace lacks the floors');
const before = await page.textContent('#lean');
await page.reload();
if ((await page.textContent('#lean')) !== before) throw new Error('Reload lost the workspace');

const problems = await page.textContent('#problems');
const lean = await page.textContent('#lean');
const workspace = await state(() => window.provingWithPipes.workspace);
if (out) writeFileSync(join(out, 'workspace.json'), `${JSON.stringify(workspace, null, 1)}\n`);
await browser.close();
server.close();

if (errors.length) throw new Error(`Page errors: ${errors.join('; ')}`);
if (!/^def add /.test(lean) || !/theorem addZero /.test(lean)) throw new Error(`Missing Lean output. Problems: ${problems}\n${lean}`);
const result = spawnSync('lean', ['+leanprover/lean4:v4.33.0', '--stdin'], { input: lean, encoding: 'utf8' });
if (result.error) throw result.error;
if (result.status !== 0 || result.stdout + result.stderr) throw new Error(`Lean rejected the output:\n${result.stdout}${result.stderr}\n${lean}`);
console.log('Drew add and addZero; Lean 4.33 accepts the To Lean output.');
