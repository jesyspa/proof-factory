// The interface: toolbar, palette, pointer and keyboard input. Edits go
// through model.mjs, checking through analyze.mjs, layout through scene.mjs,
// and drawing through the chosen theme (themes/).
import { behaviorCopy } from '../campaign/behavior.mjs';
import { parseChapter, parseManifest } from '../campaign/schema.mjs';
import { blockLabel, numeral } from '../core/notation.mjs';
import { leanCore } from '../core/prelude.mjs';
import { constant, spine } from '../core/terms.mjs';
import { analyzeWorkspace, canFeed, wirePreview } from './analyze.mjs';
import { machineExample } from './campaign-intro.mjs';
import { campaignHTML, canvasFloorName, canvasLevel, canvasLevels, esc, leanHTML } from './campaign-text.mjs';
import { CONTAINER_ZONES, hasValueGaps } from './container-zones.mjs';
import { applyJobHint, nextJobHint, portKey } from './job-hint.mjs';
import { Chapter } from './level.mjs';
import * as model from './model.mjs';
import { setupPlaytest } from './playtest.mjs';
import { diagnosticCode, linkCampaigns } from './playtest-schema.mjs';
import { buildScene, freeSpot, stageCandidates } from './scene.mjs';
import { tidyLayout } from './tidy.mjs';
import { themeById, themes } from './themes/index.mjs';
import * as svgKit from './themes/svg.mjs';

const params = new URLSearchParams(location.search);
const campaignId = linkCampaigns.includes(params.get('campaign')) ? params.get('campaign') : 'main';
const WORKSPACE_KEY = 'proof-factory-workspace';
// Campaign progress: { solved: { 'chapter/level': true }, floors: { 'chapter/level': floor }, current? }.
const PROGRESS_KEY = campaignId === 'main' ? 'proof-factory-campaign' : `proof-factory-campaign-${campaignId}`;
const THEME_KEY = 'proof-factory-theme';
// How many missing sockets Problems lists, each with a button to show it.
const MISSING_SHOWN = 6;
const HISTORY_LIMIT = 60;
// A namespace keeps a family's constructors, projections and eliminators together.
const family = (name) => name.includes('.') ? name.split('.')[0] : null;
const PRELUDE = (() => {
  const core = leanCore();
  const groups = new Map();
  for (const name of core.names()) {
    let type = core.infer(constant(name));
    while (type.tag === 'pi') type = type.body;
    const [head] = spine(type);
    const group = family(name) ?? (head.tag === 'const' ? head.name : head.tag === 'sort'
      ? (head.level === 0 ? 'Prop' : 'Type') : 'Depends on inputs');
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(name);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
})();

// A number block starts at 0; its − and + controls change it.
const NUMBER = ['const:0', 'Number'];

const $ = (id) => document.getElementById(id);
const svg = $('canvas');
const selectionActions = $('selection-actions');
const palette = $('palette');
const rename = $('rename');
const renameName = $('rename-name');
const digits = '1234567890';
const shortcuts = new Map();
for (const [id, key, display = key] of [
  ['build', 'G'], ['blueprint', 'B'], ['add-dock', 'I'], ['delete', 'Delete'],
  ['level-down', '['], ['level-up', ']'], ['zoom-out', '-'], ['zoom-in', '=', '+ / ='],
  ['fit-floor', 'F'], ['fit-zone', 'Shift+F'],
]) {
  const button = $(id);
  shortcuts.set(key.toLowerCase(), button);
  button.title += ` (${display})`;
  button.setAttribute('aria-keyshortcuts', key);
}
// Short problem labels use inline code without paragraph formatting.
const rich = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');

let theme = themeById(params.get('theme') ?? localStorage.getItem(THEME_KEY));
let workspace = load();
let current = 0;
const view = { focus: 0, expanded: false, scale: 1, open: new Set(), reserved: new Map() };
let shownFloor;
let selection = null; // { node } | { wire } | { node, dock } | { node, socket } | { node, outlet }
let placing = null;
let pendingWire = null;
let drag = null;
let analysis;
let scene;
let paletteMarkup;
let paletteKeys = [];
let floorTabsMarkup;
let renameTarget;
let activeFloorTab;
const past = [], future = [];
let committed;
let listedProblems = [];
// The campaign once loaded: { title, stars, hint, chapters: [Chapter] }. In level mode,
// level = { c, i, upperFloors, solved, won }; won remembers whether this visit earned the outro.
let campaign = null;
let level = null;
let jobHint = null;
let progress = loadProgress();

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(WORKSPACE_KEY));
    if (saved?.floors) return model.upgrade(saved);
  } catch { /* fall through to an empty workspace */ }
  return model.emptyWorkspace();
}

function loadProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(PROGRESS_KEY));
    if (saved?.solved) return { floors: {}, ...saved };
  } catch { /* fall through to no progress */ }
  return { solved: {}, floors: {} };
}
const saveProgress = () => localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));

const floor = () => workspace.floors[current];
const floorAnalysis = () => analysis?.floors[current];
const hasFloorControls = () => !level || level.upperFloors;
const topFloor = () => hasFloorControls() ? (floorAnalysis()?.maxLevel ?? 1) : 0;
const nodeById = (id) => floor()?.nodes.find((n) => n.id === id);

// Commit completed edits, including automatic Match arms. Workspace snapshots
// also cover floor renames that update references on later floors.
function commitWorkspace(reset) {
  const json = JSON.stringify(workspace);
  if (reset) past.length = future.length = 0;
  else if (committed && committed.json !== json) {
    past.push(committed);
    if (past.length > HISTORY_LIMIT) past.shift();
    future.length = 0;
  }
  committed = { json, current };
}

function restoreWorkspace(from, to) {
  if (drag || !from.length) return;
  to.push(committed);
  committed = from.pop();
  workspace = JSON.parse(committed.json);
  current = committed.current;
  selection = placing = null;
  hint('');
  changed();
}

// Re-checks after every edit. A Match gets its arms once its scrutinee's type is known.
function changed({ fitWidth = false, placed, resetHistory = false } = {}) {
  jobHint = null;
  if (shownFloor !== floor()) {
    shownFloor = floor();
    pendingWire = drag = null;
    view.open.clear();
    view.reserved.clear();
  }
  analysis = analyzeWorkspace(workspace);
  if (floor() && model.syncArms(floor(), floorAnalysis().matches)) analysis = analyzeWorkspace(workspace);
  for (const id of view.reserved.keys()) {
    if (!nodeById(id)) view.reserved.delete(id);
  }
  // Reserve the placed block's socket widths before inference can lengthen labels.
  const compact = level && placed?.kind === 'const' && hasValueGaps(nodeById(placed.zone) ?? {});
  if (placed && !model.isZone(placed) && !compact) view.reserved.set(placed.id, null);
  commitWorkspace(resetHistory);
  if (level) {
    const chapter = chapterOf(level.c);
    level.solved = chapter.solved(level.i, analysis);
    const feedback = level.solved ? null : chapter.behaviorFeedback(level.i, analysis);
    const markup = feedback ? behaviorFeedbackHTML(feedback) : '';
    if ($('behavior-feedback').innerHTML !== markup) $('behavior-feedback').innerHTML = markup;
  } else localStorage.setItem(WORKSPACE_KEY, committed.json);
  render({ fitWidth });
  if (level) levelChanged();
}

// ---------- campaign ----------

const chapterOf = (c) => campaign.chapters[c];
const levelData = (c = level.c, i = level.i) => chapterOf(c).chapter.levels[i];
const jobLabel = (c = level.c, i = level.i) => {
  const { title, star } = levelData(c, i);
  return `Level ${i + 1}: ${title}${campaign.stars && star === true ? ' ★' : ''}`;
};
const levelKey = (c, i) => `${chapterOf(c).chapter.id}/${levelData(c, i).id}`;
const allows = () => levelData().allows;
const playtest = setupPlaytest(campaignId, () => ({
  level: level ? { chapterId: chapterOf(level.c).chapter.id, levelId: levelData().id } : null,
  floor: floor() ?? null,
}), () => ({ problems: listedProblems, focus: view.focus, zoom: view.scale }));

async function loadCampaign() {
  if (campaign) return campaign;
  const dir = campaignId === 'main' ? '../campaign/' : `../campaign/${campaignId}/`;
  const get = async (file) => (await fetch(`${dir}${file}`)).json();
  const index = parseManifest(await get('campaign.json'));
  const chapters = await Promise.all(index.chapters.map(async (file) => new Chapter(parseChapter(await get(file), file))));
  campaign = { title: index.title, intro: index.intro, stars: index.stars === true, hint: index.hint !== false, chapters };
  return campaign;
}

// The player's floor is saved on every edit; solving shows the outro once.
function levelChanged() {
  const key = levelKey(level.c, level.i);
  progress.floors[key] = floor();
  const solved = !level.won && level.solved;
  if (playtest && !level.won) {
    const f = floorAnalysis();
    playtest.edit(f, { solved, lean: f.definition ? analysis.lean : analysis.rejectedLean });
  }
  if (solved) {
    const firstSolve = !progress.solved[key];
    level.won = true;
    progress.solved[key] = true;
    renderChrome();
    const next = nextLevel(level.c, level.i);
    const { chapter } = chapterOf(level.c);
    // Levels can be played in any order, so the last one need not finish the chapter.
    const unsolved = chapter.levels.filter((_, i) => !progress.solved[levelKey(level.c, i)]).length;
    const ending = unsolved ? `\n\nLast job of ${chapter.title}: ${unsolved} ${unsolved === 1 ? 'job is' : 'jobs are'} still unsolved.` :
      `\n\nShift complete: ${chapter.title}.`;
    const chapterCompleted = firstSolve && !unsolved;
    const outro = levelData().outro + (chapterCompleted || level.i === chapter.levels.length - 1 ? ending : '');
    const afterOutro = (action) => chapterCompleted && playtest
      ? () => playtest.chapterFeedback(chapter.title, action)
      : action;
    showDialog(`Solved: ${levelData().title}`, outro, [
      ...(next ? [['Next level', afterOutro(() => startLevel(...next))]] : []),
      ['Stay here', afterOutro(null)],
    ], { primary: !!next, boardBackdrop: true });
  }
  saveProgress();
}

function nextLevel(c, i) {
  if (i + 1 < chapterOf(c).chapter.levels.length) return [c, i + 1];
  return c + 1 < campaign.chapters.length ? [c + 1, 0] : null;
}

function startLevel(c, i, { restart = false } = {}) {
  playtest?.leave();
  const chapter = chapterOf(c);
  const target = chapter.target(i);
  level = { c, i, target, upperFloors: chapter.needsUpperFloors(i), won: false };
  $('level-target').innerHTML = target ? targetHTML(target) : '';
  const key = levelKey(c, i);
  if (restart) delete progress.floors[key];
  workspace = chapterOf(c).workspace(i, { saved: progress.floors[key] && structuredClone(progress.floors[key]) });
  current = workspace.floors.length - 1;
  Object.assign(view, { focus: 0, expanded: false, scale: 1 });
  selection = null;
  placing = null;
  progress.current = key;
  progress.mode = 'campaign';
  analysis = analyzeWorkspace(workspace);
  level.won = chapterOf(c).solved(i, analysis);
  changed({ fitWidth: true, resetHistory: true });
  if (!level.won) playtest?.start();
  $('board').scrollTo(0, 0);
  $('player-menu').focus({ preventScroll: true });
}

function leaveCampaign() {
  playtest?.leave();
  level = null;
  progress.mode = 'sandbox';
  saveProgress();
  workspace = load();
  current = 0;
  selection = null;
  placing = null;
  changed({ resetHistory: true });
}

async function openMenu() {
  await loadCampaign();
  $('menu-title').textContent = `Levels · ${campaign.title}`;
  const next = firstUnsolved();
  $('chapters').innerHTML = campaign.chapters.map((ch, c) => {
    const levels = ch.chapter.levels.map((_, i) => {
      const solved = progress.solved[levelKey(c, i)];
      const isNext = next && next[0] === c && next[1] === i;
      const current = levelKey(c, i) === progress.current;
      const { title, star } = levelData(c, i);
      return `<li><button data-level="${c}/${i}" class="${solved ? 'solved' : ''} ${isNext ? 'next' : ''}" ${current ? 'aria-current="true"' : ''} title="${esc(jobLabel(c, i))}${solved ? ' (solved)' : ''}">${solved ? '✓ ' : ''}${esc(title)}${campaign.stars && star ? ' ★' : ''}</button></li>`;
    }).join('');
    return `<h3>${esc(ch.chapter.title)}</h3><ol>${levels}</ol>`;
  }).join('');
  $('menu').hidden = false;
  ($('chapters').querySelector('[aria-current]') ?? $('chapters').querySelector('.next') ?? $('menu-close')).focus();
}

function findLevel(predicate) {
  return campaign.chapters.flatMap((ch, c) => ch.chapter.levels.map((_, i) => [c, i]))
    .find(([c, i]) => predicate(levelKey(c, i)));
}
const firstUnsolved = () => findLevel(key => !progress.solved[key]);
const savedLevel = () => findLevel(key => key === progress.current);

async function enterCampaign(back = playerMenu) {
  await loadCampaign();
  const saved = savedLevel();
  if (saved) return startLevel(...saved);
  const next = Object.keys(progress.solved).length && firstUnsolved();
  if (next) return startLevel(...next);
  const first = levelData(0, 0);
  showDialog(jobLabel(0, 0), campaign.intro ?? chapterOf(0).chapter.intro,
    [['Play level', () => startLevel(0, 0)], ['Back', back]], { primary: true, boardBackdrop: true });
  $('dialog-text').insertAdjacentHTML('beforeend', machineExample(theme) + campaignHTML(first.intro));
}

function welcome() {
  showDialog('Welcome to Proof Factory',
    'Build machines that prove statements and compute results. Learn one topic at a time in the Campaign, or explore freely in the Sandbox.',
    [['Campaign (recommended)', () => enterCampaign(welcome)], ['Sandbox', leaveCampaign]], { primary: true, boardBackdrop: true });
}

function playerMenu() {
  const next = level?.won && nextLevel(level.c, level.i);
  showDialog('Menu', '', [
    ...(level ? [['Resume level', null]] : [[progress.current ? 'Resume campaign' : 'Start campaign', () => enterCampaign()]]),
    ...(next ? [['Next level', () => startLevel(...next)]] : []),
    ['Levels', openMenu],
    ...(level ? [
      ['Sandbox', leaveCampaign],
      ['Restart level…', () => showDialog('Restart this level?', 'The wires and blocks on this board will be reset.', [
        ['Cancel', playerMenu], ['Restart', () => startLevel(level.c, level.i, { restart: true })],
      ])],
    ] : []),
    ['About', about], ['Close', null],
  ], { stacked: true });
}

function about() {
  const buttons = [['Back', playerMenu]];
  if (playtest) buttons.unshift(['Privacy', () => { about(); playtest.showPrivacy(); }]);
  showDialog('About Proof Factory', '', buttons);
  $('dialog-text').innerHTML = '<a href="https://jesyspa.dev">jesyspa.dev</a>';
}

function help() {
  showDialog('Help · Wiring', 'Drag from an outlet to a socket. Or click the outlet, then click the socket.', [['Close', null]]);
  $('dialog-text').insertAdjacentHTML('beforeend', `<svg class="wiring-help" viewBox="0 0 310 94" role="img" aria-label="A wire carrying a proof of p from an outlet to a socket">
    <rect class="zone floor" x="2" y="2" width="306" height="90" rx="4"/>
    <path d="M78 32v19h150v11" class="link pipe"/>
    <rect class="port pipe" x="63" y="17" width="30" height="15" rx="6"/>
    <rect class="port pipe" x="213" y="62" width="30" height="15" rx="6"/>
    <text class="porttext" x="78" y="28" text-anchor="middle">p</text><text class="porttext" x="228" y="73" text-anchor="middle">p</text>
    <text x="110" y="28">Outlet</text><text x="138" y="45">Wire</text><text x="149" y="73">Socket</text>
  </svg>`);
}

// buttons: [[label, action or null to just close]].
function showDialog(title, text, buttons, { primary = false, stacked = false, boardBackdrop = false } = {}) {
  const opener = document.activeElement;
  $('dialog-title').textContent = title;
  $('dialog-text').innerHTML = campaignHTML(text);
  $('dialog').classList.toggle('stacked', stacked);
  $('dialog').classList.toggle('board-backdrop', boardBackdrop);
  $('dialog-buttons').innerHTML = buttons.map(([label], k) => `<button data-choice="${k}"${primary && !k ? ' class="primary"' : ''}>${esc(label)}</button>`).join('');
  $('dialog').hidden = false;
  $('dialog').onclick = (e) => {
    const k = e.target.closest('[data-choice]')?.dataset.choice;
    if (k === undefined) return;
    $('dialog').hidden = true;
    (opener?.closest('.overlay') ? $('player-menu') : opener)?.focus({ preventScroll: true });
    buttons[k][1]?.();
  };
  $('dialog-buttons').querySelector('button')?.focus();
}

function hint(text) {
  $('hint').textContent = text ?? '';
}

// ---------- edits ----------

function deleteSelection() {
  const f = floor();
  if (!f || !canDeleteSelection()) return;
  const restoreFocus = document.activeElement === $('delete');
  let refused;
  if (selection.wire) refused = model.deleteWire(f, selection.wire);
  else if (selection.dock) refused = model.deleteDock(f, selection.node, selection.dock);
  else refused = model.deleteNode(f, selection.node, floorAnalysis().matches);
  if (refused) return hint(refused);
  playtest?.count('deletes');
  pendingWire = null;
  selection = null;
  changed();
  if (restoreFocus) svg.focus({ preventScroll: true });
}

function canDeleteSelection() {
  if (!selection || !floor()) return false;
  if (selection.wire) return !model.wireDeleteRefusal(floor().wires.find((w) => w.id === selection.wire));
  if (selection.socket || selection.outlet) return false;
  const node = nodeById(selection.node);
  return !(selection.dock ? model.dockDeleteRefusal(node, selection.dock) : model.nodeDeleteRefusal(node, floorAnalysis().matches));
}

const selectedFitSize = () => !selection?.socket && scene?.fitSizes.get(selection?.node);

function fitZone() {
  const size = selectedFitSize();
  if (!size) return;
  playtest?.count('zoneResizes');
  Object.assign(nodeById(selection.node), size);
  changed();
}

function tidyFloor() {
  if (drag || !floor()) return;
  const layout = tidyLayout(floor(), floorAnalysis(), view, theme.metrics);
  if (!layout) return hint('No tidy layout fits without overlaps or lost wire routes');
  hint('');
  if (model.applyLayout(floor(), layout)) changed();
}

function addDock(id = selection?.node) {
  const zone = nodeById(id);
  if (!zone || !['floor', 'lambda', 'pi'].includes(zone.kind)) return hint('Select a machine, λ or Π zone first');
  const last = zone.docks.at(-1);
  const x = last ? last.x + Math.max(130, theme.metrics.textW(`${last.name} : Nat`, 13) + 80) : Math.max(160, zone.w / 2);
  const d = model.addDock(floor(), zone.id, '', x);
  if (!d) return hint('The statement is fixed');
  selection = { node: zone.id, dock: d.id };
  changed();
}

function editableDock({ node, dock } = selection ?? {}) {
  const zone = nodeById(node);
  return model.canRenameDock(zone) ? zone.docks.find((d) => d.id === dock) : undefined;
}

function openRename(title, target) {
  renameTarget = target;
  $('rename-title').textContent = title;
  renameName.setCustomValidity('');
  renameName.value = target.name;
  rename.showModal();
  renameName.select();
}

function renameDock() {
  const d = editableDock();
  if (d) openRename('Rename input', d);
}

$('rename-form').onsubmit = (e) => {
  e.preventDefault();
  const name = renameName.value.trim();
  if (!name) renameName.setCustomValidity('Enter a name.');
  if (!renameName.reportValidity()) return;
  rename.close();
  if (renameTarget.name === name) return;
  model.renameDock(floor(), selection.node, renameTarget.id, name);
  changed();
};
renameName.oninput = () => renameName.setCustomValidity('');
$('rename-cancel').onclick = () => rename.close();

function blueprint(id = selection?.node) {
  const node = nodeById(id);
  if (!node || !model.canBlueprint(node)) return hint('Select a block or λ zone to blueprint');
  model.toggleBlueprint(floor(), node.id, floorAnalysis().sockets[node.id]);
  selection = { node: node.id };
  changed();
}

function canApplyFunction() {
  return !!selection?.outlet && (!level || allows().build) &&
    floorAnalysis()?.outlets[selection.node]?.[selection.outlet]?.callable;
}

function build() {
  if (!canApplyFunction()) return;
  const { node, outlet: port } = selection;
  pendingWire = null;
  placing = { kind: 'build-from', node, port, key: null };
  hint('Click where the Build goes');
  render();
  svg.focus({ preventScroll: true });
}

// Hit-test displayed frames, not saved coordinates. Prefer the topmost
// frame on the focused level when the level views are stacked.
function landingZone(p, exclude) {
  const zones = scene.items.filter((it) => it.type === 'zone' && it.role !== 'match' && !it.statement && !exclude?.has(it.id));
  const contains = ({ x, y, w, h }) => x <= p.x && p.x <= x + w && y <= p.y && p.y <= y + h;
  const inside = zones.filter((it) => it.role !== 'floor' && contains(it.rect));
  return inside.findLast((it) => it.vis === 'vivid') ?? inside.at(-1) ?? zones.find((it) => it.role === 'floor' && it.vis === 'vivid');
}

function showLanding(zone) {
  $('overlay').innerHTML = zone ? svgKit.landing(zone.rect, zone.id) : '';
}

// The same landing test drives the drag outline and the committed drop.
function moveLanding(d) {
  const node = nodeById(d.id), box = scene.boxes.get(d.id);
  if (!box || node.locked || node.kind === 'arm' || node.kind === 'floor') return;
  const o = scene.offset(floorAnalysis().levels[d.id] ?? node.level ?? 0);
  return landingZone({ x: o.x + box.x + box.w / 2, y: o.y + box.y + Math.min(box.h / 2, 20) }, d.excluded);
}

// ---------- rendering ----------

function setTheme(id, redraw = true) {
  theme = themeById(id);
  localStorage.setItem(THEME_KEY, theme.id);
  // Every theme's stylesheet stays loaded; only the chosen one applies.
  for (const t of themes) {
    let link = document.querySelector(`link[data-theme-css="${t.id}"]`);
    if (!link) {
      link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: t.css });
      link.dataset.themeCss = t.id;
      document.head.prepend(link);
    }
    link.media = t === theme ? 'all' : 'not all';
  }
  document.documentElement.dataset.theme = theme.id;
  if (redraw) render();
}

function setFloorFocus(focus) {
  const next = Math.max(0, Math.min(focus, topFloor()));
  if (next === view.focus) return;
  view.focus = next;
  pendingWire = null;
  if (drag?.type === 'wire') drag = null;
}

function render({ fitWidth = false, fitFloor = false } = {}) {
  setFloorFocus(view.focus);
  // While moving a block its drawn footprint must stay under the pointer.
  if (drag?.type !== 'move') {
    view.open.clear();
    if (selection?.node) view.open.add(selection.node);
  }
  const focused = document.activeElement?.dataset?.boardSelect;
  renderChrome();
  $('fit-floor').disabled = !floor();
  $('fit-zone').disabled = true;
  $('tidy').disabled = !floor()?.nodes.some((n) => !n.locked);
  $('formula-tooltip').hidden = true;
  const f = floor();
  if (!f) {
    svg.setAttribute('width', 800);
    svg.setAttribute('height', 400);
    svg.innerHTML = (theme.emptyMessage ?? svgKit.emptyMessage)();
    scene = null;
    selectionActions.hidden = true;
    return;
  }
  // While something is dragged, only the wires whose ends moved are routed again.
  const dragging = drag && drag.type !== 'wire' && scene ? { previous: scene.routes, dragging: drag.id,
    moving: drag.heldSizes && drag.id, heldSizes: drag.heldSizes } : {};
  const board = $('board');
  // The floor fills the board, so it is laid out for the board's size.
  const compactCircuit = level && !hasFloorControls() && !palette.childElementCount &&
    !allows().blueprint && f.nodes.every(n => n.locked);
  const options = { ...dragging, compactCircuit };
  const build = () => buildScene(f, floorAnalysis(),
    { ...view, board: { w: board.clientWidth / view.scale, h: board.clientHeight / view.scale } }, selection, theme.metrics, options);
  if (fitWidth || fitFloor) {
    // Measure at normal scale without viewport padding.
    const { frame } = buildScene(f, floorAnalysis(), { ...view, scale: 1 }, selection, theme.metrics, options);
    view.scale = Math.min(1, board.offsetWidth / frame.w, fitFloor ? board.offsetHeight / frame.h : Infinity);
    $('zoom-level').textContent = `${Math.round(view.scale * 100)}%`;
  }
  const size = () => [board.clientWidth, board.clientHeight].join();
  // A scrollbar that comes or goes changes the board's size; lay out again once.
  for (let tries = 0, was = null; tries < 2 && was !== size(); tries++) {
    was = size();
    scene = build();
    const { x, y, w, h } = scene.frame;
    svg.setAttribute('width', Math.floor(w * view.scale));
    svg.setAttribute('height', Math.floor(h * view.scale));
    const drawing = svgKit.drawScene(scene, theme, { stageLinks: hasFloorControls(), selectable: true });
    svg.innerHTML = `<g id="root" transform="scale(${view.scale}) translate(${-x} ${-y})">${drawing}<g id="overlay"></g></g>`;
  }
  if (focused) (boardTarget(focused) ?? svg).focus({ preventScroll: true });
  if (drag?.type === 'wire' && drag.moved) showWireTargets(drag.port);
  const hintAt = jobHint && drawJobHint();
  $('fit-zone').disabled = !selectedFitSize();
  if (fitFloor) board.scrollTo(0, 0);
  renderSelectionActions();
  playtest?.viewChanged();
  return hintAt;
}
addEventListener('resize', () => { if (!drag) render(); });

const boardTarget = (key) => svg.querySelector(`[data-board-select="${CSS.escape(key)}"]`);

function selectionAnchor() {
  if (!selection || !scene) return;
  const { node, wire, dock, outlet } = selection;
  const matches = (it) => wire ? it.type === 'wire' && it.id === wire
    : dock ? it.type === 'dock' && it.key === `${node}|${dock}`
    : outlet ? it.type === 'outlet' && it.key === `${node}|${outlet}`
    : it.id === node && ['block', 'blockEcho', 'zone'].includes(it.type);
  const it = scene.items.find((it) => it.vis === 'vivid' && matches(it)) ??
    scene.items.find((it) => it.reach && matches(it));
  if (!it) return;
  if (it.type === 'wire') {
    const i = Math.floor((it.points.length - 1) / 2);
    const a = it.points[i], b = it.points[i + 1] ?? a;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, w: 0, h: 0 };
  }
  if (it.type === 'outlet') return { x: it.x - it.w / 2, y: it.y - 8, w: it.w, h: 16 };
  const r = it.bp?.box ?? it.rect;
  return it.type === 'zone' ? { ...r, w: Math.min(r.w, 76), h: it.header, above: true } : r;
}

function renderSelectionActions() {
  const node = nodeById(selection?.node);
  const nodeSelected = node && !selection.dock && !selection.socket && !selection.outlet;
  $('build').hidden = !canApplyFunction();
  $('add-dock').hidden = !(nodeSelected && model.canAddDock(node) && (!level || allows()[node.kind]));
  $('blueprint').hidden = !(nodeSelected && !node.locked && model.canBlueprint(node) && (!level || allows().blueprint));
  $('delete').hidden = !canDeleteSelection();
  $('blueprint').setAttribute('aria-pressed', String(!!node?.blueprint));
  $('blueprint').classList.toggle('hint-focus', jobHint?.step.kind === 'blueprint');
  $('add-dock').classList.toggle('hint-focus', jobHint?.step.kind === 'dock');
  const anchor = !placing && !drag && selectionAnchor();
  if (!anchor || [...selectionActions.children].every((b) => b.hidden)) { selectionActions.hidden = true; return; }
  const board = $('board');
  const { clientWidth: width, clientHeight: height } = board;
  const { x, y } = scene.frame;
  const { scale } = view;
  const left = (anchor.x - x) * scale - board.scrollLeft;
  const top = (anchor.y - y) * scale - board.scrollTop;
  const right = left + anchor.w * scale, bottom = top + anchor.h * scale;
  selectionActions.hidden = right < 0 || left > width || bottom < 0 || top > height;
  if (selectionActions.hidden) return;
  selectionActions.style.maxWidth = `${Math.max(0, width - 8)}px`;
  const { offsetWidth: w, offsetHeight: h } = selectionActions;
  const beside = right + 8 + w <= width ? right + 8 : left - 8 - w;
  const side = !anchor.above && beside >= 4;
  const px = side ? beside : left;
  const py = side ? (top + bottom - h) / 2 : top - h - 8 >= 4 ? top - h - 8 : bottom + 8;
  selectionActions.style.left = `${Math.max(4, Math.min(px, width - w - 4))}px`;
  selectionActions.style.top = `${Math.max(4, Math.min(py, height - h - 4))}px`;
}
$('board').addEventListener('scroll', renderSelectionActions);

function renderPalette() {
  paletteKeys = [];
  const button = ([key, label], numbered) => {
    const i = paletteKeys.length;
    const digit = numbered && i < 2 * digits.length ? digits[i % digits.length] : null;
    const shortcut = digit && `${i >= digits.length ? 'Shift+' : ''}${digit}`;
    if (shortcut) paletteKeys.push(key);
    return `<button${svgKit.attr({ 'data-palette': key, title: shortcut ? `${label} (${shortcut})` : label,
      'aria-keyshortcuts': shortcut })}>${esc(label)}</button>`;
  };
  const section = (title, items) => items.length ? `<h3>${title}</h3>${items.map((item) => button(item, true)).join('')}` : '';
  const constants = (names) => names.map((n) => [`const:${n}`, blockLabel(n)]);
  const groups = level ? Map.groupBy(allows().constants, family) : null;
  const markup = !floor() ? '' : level ? [
    section('Blocks', [...constants(groups.get(null) ?? []), ...(allows().numerals ? [NUMBER] : [])]),
    ...[...groups].filter(([name]) => name).map(([name, names]) =>
      `<details open><summary>${esc(name)}</summary>${constants(names).map((item) => button(item, true)).join('')}</details>`),
    section('Structure', [allows().match && ['match', 'Match'], allows().self && ['self', 'Self']].filter(Boolean)),
    section('Functions', [allows().build && ['built', 'Build'], allows().lambda && ['lambda', 'λ zone'], allows().pi && ['pi', 'Π zone'],
      ...Object.entries(CONTAINER_ZONES).filter(([kind]) => floor().zones?.[kind])].filter(Boolean)),
  ].join('') : [
    section('Sorts', [['sort:0', 'Prop'], ['sort:1', 'Type']]),
    section('Structure', [['match', 'Match'], ['self', 'Self']]),
    section('Functions', [['built', 'Build'], ['lambda', 'λ zone'], ['pi', 'Π zone'], ['arrow', '→']]),
    section('Numbers', [NUMBER]),
    section('Earlier machines', workspace.floors.slice(0, current).map((f) => [`const:${f.name}`, f.name])),
    `<h3>Constants</h3>` + PRELUDE.map(([type, names]) =>
      `<details><summary>${esc(type)}</summary>${constants(names).map((item) => button(item, false)).join('')}</details>`).join(''),
  ].join('');
  if (markup !== paletteMarkup) {
    const expanded = new Map([...palette.querySelectorAll('details > summary')].map((el) => [el.textContent, el.parentElement.open]));
    palette.innerHTML = paletteMarkup = markup;
    for (const el of palette.querySelectorAll('summary')) el.parentElement.open = expanded.get(el.textContent) ?? el.parentElement.open;
  }
  for (const button of palette.querySelectorAll('button')) {
    button.classList.toggle('active', placing?.key === button.dataset.palette);
    button.classList.toggle('hint-focus', jobHint?.palette === button.dataset.palette);
  }
}

function targetHTML({ goal, examples }) {
  return `<h3>${behaviorCopy.goal}</h3>${goal ? `<p>${esc(goal)}</p>` : ''}${examples.length ?
    `<ul aria-label="${behaviorCopy.examples}">${examples.map(({ input, expected }) =>
      `<li><code>${esc(`${input} = ${expected}`)}</code></li>`).join('')}</ul>` : ''}`;
}

function behaviorFeedbackHTML({ message, example }) {
  if (!example) return `<p>${esc(message)}</p>`;
  const { input, actual, expected, scope } = example;
  return `<p class="behavior-mismatch">${esc(message)}</p><dl>${[
    [behaviorCopy.input, scope ? `${input}\n(${scope})` : input],
    [behaviorCopy.actual, actual], [behaviorCopy.expected, expected],
  ].map(([label, value]) => `<dt>${label}</dt><dd><code>${esc(value)}</code></dd>`).join('')}</dl>`;
}

function renderChrome() {
  $('floors').hidden = $('file-tools').hidden = !!level;
  if (level) closeFileActions();
  const tabs = level ? '' : workspace.floors.map((f, i) =>
    `<div class="floor-tab"><button data-floor="${i}" title="${esc(f.name)} (double-click or F2 to rename)" aria-keyshortcuts="F2">${esc(f.name)}</button><button class="square floor-delete" title="Delete ${esc(f.name)}" aria-label="Delete machine ${esc(f.name)}">×</button></div>`).join('');
  if (tabs !== floorTabsMarkup) $('floor-tabs').innerHTML = floorTabsMarkup = tabs;
  const active = level ? null : floorTab(current);
  if (active !== activeFloorTab) {
    activeFloorTab?.removeAttribute('aria-current');
    active?.setAttribute('aria-current', 'true');
    active?.parentElement.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    activeFloorTab = active;
  }
  // A level offers only the features it allows.
  $('job-hint').hidden = !level || !campaign.hint;
  $('job-hint').disabled = !!level?.solved;
  $('undo').disabled = !past.length;
  $('redo').disabled = !future.length;
  $('level-title').hidden = !level;
  $('level-info').hidden = !level;
  $('level-target').hidden = !level?.target?.goal && !level?.target?.examples.length;
  document.body.classList.toggle('def-job', !!level?.target);
  $('fit-zone').hidden = !!level && !allows().lambda && !allows().pi && !allows().match && !allows().map && !allows().bind;
  if (level) {
    const chapter = chapterOf(level.c).chapter;
    $('level-title').textContent = `${chapter.title} · ${jobLabel()}${level.solved ? ' ✓' : ''}`;
    $('level-heading').textContent = jobLabel();
    $('level-intro').innerHTML = campaignHTML(levelData().intro);
    $('level-statement').innerHTML = leanHTML(`${levelData().kind} ${levelData().id} ${levelData().statement}`);
  }
  $('floor-controls').hidden = !hasFloorControls();
  const floorName = canvasFloorName(view.focus);
  $('level-name').textContent = floorName[0].toUpperCase() + floorName.slice(1);
  $('level-down').disabled = view.focus === 0;
  $('level-up').disabled = view.focus >= topFloor();
  $('expand').setAttribute('aria-pressed', String(view.expanded));
  $('expand').textContent = view.expanded ? `One ${canvasLevel}` : `All ${canvasLevels}`;
  $('zoom-level').textContent = `${Math.round(view.scale * 100)}%`;
  renderPalette();
  $('board').classList.toggle('placing', !!placing);
  const problems = [];
  listedProblems = [];
  const f = floorAnalysis();
  const row = (text, style) => `<li${style ? ` class="${style}"` : ''}>${text}</li>`;
  const problem = (code, text, style) => {
    problems.push(row(text, style));
    if (playtest) listedProblems.push({ code, key: text });
  };
  if (f) {
    if (f.status === 'unfinished') problem('floor-unfinished', 'Machine unfinished', 'unfinished');
    const missingTexts = new Set(f.missing.map((m) => m.text));
    // Sockets to wire come first: an unwired socket often causes the
    // checker's errors below it, which then clear once it is wired.
    for (const m of f.missing.slice(0, MISSING_SHOWN)) {
      const canAbstract = m.port.startsWith('gap:') && nodeById(m.node)?.kind === 'lambda' && !nodeById(m.node)?.blueprint && (!level || allows().blueprint);
      const alternative = canAbstract ? ' or use To blueprint' : '';
      const host = hostLevel(f, m);
      const sources = inputSources(f, m);
      const links = sources.map(({ id, name, level: sourceLevel }) => {
        const link = `<button class="goto" data-goto="${esc(`${model.rootOf(floor()).id}|dock:${id}`)}" data-level="${view.expanded ? sourceLevel : host}">${rich(`\`${name}\``)}</button>`;
        return !m.required ? link : `${link} on ${sourceLevel ? canvasFloorName(sourceLevel) : 'the ground floor'}`;
      });
      const from = links.length ? `, from ${links.join(' or ')}${m.required ? '' : ' on the floor above'}` : '';
      // A socket that can be fed from a raised stage shows on its host, under the step.
      const at = sources.some((source) => source.level > host) ? host : m.level;
      const code = m.required ? 'required-wire' : !m.advice ? 'wire-socket' : m.port === 'out' ? 'match-wire-output' : 'match-wire-inputs';
      problem(code, `<button class="goto" data-goto="${esc(`${m.node}|${m.port}`)}" data-level="${at}">${rich(m.text)}</button>${from}${alternative}`, m.advice ? 'advice' : 'gap');
    }
    if (f.missing.length > MISSING_SHOWN) problem('unlisted-sockets', esc(`${f.missing.length - MISSING_SHOWN} more sockets to wire`), 'gap');
    for (const text of f.errors) if (!missingTexts.has(text)) problem(diagnosticCode(text), esc(text));
    for (const [id, text] of Object.entries(f.nodeErrors)) problem(diagnosticCode(text), esc(text), f.nodeAdvice.has(id) ? 'advice' : '');
    for (const [id, text] of Object.entries(f.wireErrors)) {
      // The Match already reports the scrutinee problem; keep the wire marked on the board.
      if (f.scrutineeErrorWires.has(id)) continue;
      const wire = floor().wires.find((w) => w.id === id);
      const socket = wire && `${wire.to.node}|${wire.to.port}`;
      // A wire from an input on a raised stage shows on its socket's level.
      const socketLevel = wire && f.sockets[wire.to.node]?.[wire.to.port]?.level;
      const fromStage = wire && level && wire.from.port.startsWith('dock:') && nodeById(wire.from.node)?.kind === 'floor' && socketLevel !== undefined;
      problem(diagnosticCode(text), socket ? `<button class="goto" data-goto="${esc(socket)}" data-wire-error="${esc(id)}" data-level="${fromStage ? socketLevel : f.wireLevels[id] ?? socketLevel ?? 0}">${esc(text)}</button>` : esc(text));
    }
    analysis.floors.forEach((other, i) => {
      if (other === f || workspace.floors[i].hidden) return;
      if (other.status === 'unfinished') problem('other-floor-unfinished', esc(`Machine ${other.name} unfinished`), 'gap');
      else if (other.errors.length || !other.lean) problem('other-floor-invalid', esc(`Machine ${other.name} does not check yet`));
    });
  }
  if (floor() && !problems.length) {
    if (!level || level.solved) problems.push(row(level ? '✓ Level solved' : '✓ Machine checks', 'ok'));
    else if (!level.target) problem('statement-not-proved', '✓ Machine checks, but does not prove the statement', 'ok');
  }
  $('problem-section').hidden = !!level?.target && !problems.length;
  $('problems').innerHTML = problems.join('');
  // Don't show only the hidden earlier floors when the current level has no export.
  $('lean').firstChild.innerHTML = leanHTML(level && f && !f.lean
    ? analysis.rejectedLean ?? (f.status === 'unfinished' ? '-- Machine unfinished' : '-- Machine does not check')
    : analysis?.lean || '');
}

// ---------- interaction ----------

// Pointer position in scene coordinates, and in model coordinates on the focused level.
function point(e) {
  const r = svg.getBoundingClientRect();
  const { x, y, w, h } = scene?.frame ?? { x: 0, y: 0, w: Infinity, h: Infinity };
  // Off the board, the pointer is at the floor's edge: there is nothing outside it.
  const clamp = (v, lo, span) => Math.min(Math.max(v, lo), lo + span);
  return { x: clamp((e.clientX - r.left) / view.scale + x, x, w), y: clamp((e.clientY - r.top) / view.scale + y, y, h) };
}
function positionInZone(p, zone) {
  const o = scene.offset(zone?.level ?? view.focus);
  const { dx, dy } = scene.layoutShift(zone?.id);
  return { x: p.x - o.x - dx, y: p.y - o.y - dy };
}

function parsePalette(key) {
  const [kind, arg] = key.split(/:(.*)/s);
  if (kind === 'const') return { kind, name: arg, key };
  if (kind === 'sort') return { kind, sort: Number(arg), key };
  return { kind, key };
}

function wirePort(t) {
  const out = t?.closest('[data-out]')?.dataset.out;
  const into = t?.closest('[data-in]')?.dataset.in;
  return out || into ? { out, into } : null;
}

// Ports take a press or a drop well beyond their drawn shape: the nearest
// port of the wanted kind ('in' or 'out') within PORT_REACH screen pixels.
const PORT_REACH = 20;
function portNear(e, want) {
  const direct = wirePort(document.elementFromPoint(e.clientX, e.clientY));
  if (direct && (!want || direct[want === 'in' ? 'into' : 'out'])) return direct;
  if (!scene) return null;
  const p = point(e), h = theme.metrics.port.h;
  let best = null, bestD = [PORT_REACH / view.scale, Infinity];
  for (const it of scene.items) {
    if ((it.type !== 'socket' && it.type !== 'outlet') || !it.key || it.statement) continue;
    if (want && (it.type === 'socket') !== (want === 'in')) continue;
    const [hw, hh] = it.edge ? [h / 2, it.w / 2] : [it.w / 2, h / 2];
    const d = [Math.hypot(Math.max(0, Math.abs(p.x - it.x) - hw), Math.max(0, Math.abs(p.y - it.y) - hh)), Math.hypot(p.x - it.x, p.y - it.y)];
    if (d[0] < bestD[0] || (d[0] === bestD[0] && d[1] < bestD[1])) { bestD = d; best = it; }
  }
  return best ? (best.type === 'socket' ? { into: best.key } : { out: best.key }) : null;
}

function showWire(port, p) {
  const start = scene.ports.get(port.out ?? port.into);
  $('overlay').innerHTML = start ? (theme.dragLine ?? svgKit.dragLine)(start, p) : '';
}

function wireEnds(a, b) {
  const out = a?.out ?? b?.out;
  const into = a?.into ?? b?.into;
  if (!out || !into || out === into) return;
  const endpoint = (key) => {
    const [node, port] = key.split('|');
    return { node, port };
  };
  return [endpoint(out), endpoint(into)];
}

function markWireFits(el, fits, dimOthers) {
  if (fits || dimOthers) el.closest('.wire-port').classList.add(fits ? 'wire-fit' : 'wire-miss');
}

// Probe each distinct visible counterpart once, not on every mouse move.
function showWireTargets(port, dimOthers = true) {
  const fits = wirePreview(workspace, current);
  const checked = new Map();
  for (const el of svg.querySelectorAll(port.out ? '[data-in]' : '[data-out]')) {
    const key = el.dataset.in ?? el.dataset.out;
    if (!checked.has(key)) {
      const ends = wireEnds(port, wirePort(el));
      checked.set(key, !!ends && fits(...ends));
    }
    markWireFits(el, checked.get(key), dimOthers);
  }
}

function centerBoard(at) {
  const board = $('board');
  if (at) board.scrollTo({ left: (at.x - scene.frame.x) * view.scale - board.clientWidth / 2,
    top: (at.y - scene.frame.y) * view.scale - board.clientHeight / 2 });
}

const hintPort = (end) => scene.items.find((it) => it.key === portKey(end) && it.vis === 'vivid') ??
  scene.items.find((it) => it.key === portKey(end));
function hintBox(id) {
  return scene.items.find((it) => it.id === id && it.vis === 'vivid' && ['block', 'zone'].includes(it.type))?.rect ??
    scene.items.find((it) => it.id === id && ['block', 'zone'].includes(it.type))?.rect;
}
function drawJobHint() {
  const { step, phase, label, slot } = jobHint;
  const overlay = $('overlay');
  overlay.innerHTML = '';
  const ring = (r) => r ? svgKit.rect(r, { class: 'job-hint-outline', rx: 5 }) : '';
  const markPort = (end) => {
    const key = portKey(end);
    for (const el of svg.querySelectorAll('[data-in], [data-out]')) {
      if ((el.dataset.in ?? el.dataset.out) === key) markWireFits(el, true, false);
    }
  };
  if (step.kind === 'output' || step.kind === 'socket') {
    markPort(step.to);
    showWireTargets({ into: portKey(step.to) }, false);
    const port = hintPort(step.to);
    if (!port) overlay.innerHTML = ring(hintBox(step.to.node));
    return port ?? hintBox(step.to.node);
  }
  if (step.kind === 'wire') {
    markPort(step.from);
    const a = hintPort(step.from), b = hintPort(step.to);
    if (!a) overlay.innerHTML = ring(hintBox(step.from.node));
    if (phase === 2) {
      markPort(step.to);
      if (!b) overlay.innerHTML += ring(hintBox(step.to.node));
      const pointAt = (it, end) => it ? scene.ports.get(it.key) : hintBox(end.node);
      const start = pointAt(a, step.from), end = pointAt(b, step.to);
      if (start && end) overlay.innerHTML += `<g class="job-hint-wire">${svgKit.dragLine(start, end)}</g>`;
    }
    return a ?? hintBox(step.from.node);
  }
  if (step.kind === 'blueprint' || step.kind === 'dock') {
    const box = hintBox(step.node);
    overlay.innerHTML = ring(box);
    const action = step.kind === 'blueprint' ? 'To blueprint' : 'Add input';
    if (phase === 2 && box) overlay.innerHTML += svgKit.text(box.x + 10, box.y + box.h - 10, action, { class: 'job-hint-label' });
    return box;
  }
  if (phase === 1) {
    const box = hintBox(step.reuse ?? step.zone);
    overlay.innerHTML = ring(box);
    return box && { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  }
  if (!slot) return;
  const { dx, dy } = scene.layoutShift(step.zone);
  const { x, y } = scene.offset(step.ref.level);
  const box = { ...slot, x: slot.x + dx + x, y: slot.y + dy + y };
  const { frame } = scene;
  svg.setAttribute('width', Math.floor(Math.max(frame.w, box.x + box.w - frame.x + 12) * view.scale));
  svg.setAttribute('height', Math.floor(Math.max(frame.h, box.y + box.h - frame.y + 12) * view.scale));
  overlay.innerHTML = `<g class="job-hint-ghost">${ring(box)}${svgKit.text(box.x + 12, box.y + 24, label, { class: 'job-hint-label' })}</g>`;
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

function hintBlockSlot({ ref, zone }) {
  const bounds = scene.boxes.get(zone) ?? nodeById(zone);
  const M = theme.metrics;
  const w = ref.w ?? Math.max(220, M.textW(jobHint.label) + 32), h = ref.h ?? 96;
  const pad = 4 * M.lane;
  const peers = floor().nodes.filter((n) => n.zone === zone && !n.locked)
    .map((n) => scene.boxes.get(n.id)).filter(Boolean);
  const x = bounds.x + pad, y = bounds.y + M.zone.header + pad;
  const xs = [x, ...peers.map((b) => b.x + b.w + pad)];
  const ys = [y, ...peers.map((b) => b.y + b.h + pad)].sort((a, b) => a - b);
  const { dx, dy } = scene.layoutShift(zone);
  for (const cy of ys) for (const cx of xs) {
    if (cx + w + pad > bounds.x + bounds.w && cx !== x) continue;
    if (peers.every((b) => cx + w + pad <= b.x || cx >= b.x + b.w + pad || cy + h + pad <= b.y || cy >= b.y + b.h + pad)) {
      return { x: cx - dx, y: cy - dy, w, h };
    }
  }
}

$('job-hint').onclick = () => {
  if (!level || !campaign.hint || level.solved || drag) return;
  pendingWire = placing = null;
  hint('');
  const first = !jobHint;
  if (!jobHint) {
    const chapter = chapterOf(level.c);
    level.hintReference ??= chapter.hintFloor(level.i);
    level.hintStarter ??= model.nodeMap(chapter.floor(level.i));
    const step = nextJobHint(floor(), level.hintReference, floorAnalysis(), level.hintStarter);
    const { ref } = step;
    const number = ref?.kind === 'const' && numeral(ref.name);
    const labels = { built: 'Build', lambda: 'λ zone', pi: 'Π zone', match: 'Match', self: 'Self', arrow: '→', ...CONTAINER_ZONES };
    const label = ref?.kind === 'const' ? blockLabel(ref.name) : ref?.kind === 'sort' ? ['Prop', 'Type'][ref.sort] : labels[ref?.kind];
    const key = ref?.kind === 'const' ? number ? 'const:0' : `const:${ref.name}` : ref?.kind;
    jobHint = { step, phase: 1, label, palette: step.kind === 'block' && !step.reuse ? key : null };
  } else if (!['output', 'socket'].includes(jobHint.step.kind) && ++jobHint.phase === 3) {
    const { step, slot } = jobHint;
    playtest?.hintPressed('apply');
    const placed = applyJobHint(floor(), step, slot && { x: slot.x, y: slot.y });
    if (placed) selection = { node: placed.id };
    changed();
    return;
  }
  const { step, phase } = jobHint;
  playtest?.hintPressed(['output', 'socket'].includes(step.kind) ? 'output' : first ? 'highlight' : 'preview');
  const a = floorAnalysis();
  setFloorFocus(step.to ? (a.sockets[step.to.node]?.[step.to.port]?.level ?? a.levels[step.to.node] ?? 0)
    : step.kind === 'block' ? step.ref.level : a.levels[step.node] ?? 0);
  if (step.kind === 'dock' || step.kind === 'blueprint') selection = { node: step.node };
  let at = render();
  const revealSocket = step.to && (step.kind === 'socket' || (step.kind === 'wire' && phase === 2)) && !hintPort(step.to);
  if (revealSocket || (step.kind === 'wire' && !hintPort(step.from))) {
    view.expanded = hasFloorControls();
    if (step.to && (revealSocket || (step.kind === 'wire' && phase === 2))) selection = { node: step.to.node, socket: step.to.port };
    at = render();
  }
  if (step.kind === 'block' && phase === 2) {
    jobHint.slot = hintBlockSlot(step);
    at = drawJobHint();
  }
  centerBoard(at);
};

function finishWire(a, b) {
  const ends = wireEnds(a, b);
  if (!ends) return false;
  const refused = model.addWire(floor(), ...ends);
  if (typeof refused === 'string') {
    hint(refused);
    render();
  } else {
    changed();
  }
  return true;
}

function choosePort(port, p) {
  const pending = pendingWire;
  pendingWire = null;
  if (finishWire(pending, port)) return;
  if (pending && (pending.out ?? pending.into) === (port.out ?? port.into)) { render(); return; }
  if (port.into) {
    const [node, socket] = port.into.split('|');
    // Without a pending outlet, clicking a blueprint socket toggles its cap.
    if (model.toggleAbstract(floor(), node, socket)) {
      selection = { node };
      changed();
      return;
    }
  } else {
    const [node, outlet] = port.out.split('|');
    selection = { node, outlet };
  }
  pendingWire = port;
  render();
  if (p) showWire(port, p);
}

const movedWire = (d, e) => Math.hypot(e.clientX - d.x, e.clientY - d.y) >= 4;

// Native SVG titles work on hover; show the full formula on keyboard focus too.
const formulaTooltip = $('formula-tooltip');
function showFocusedFormula() {
  const el = document.activeElement;
  formulaTooltip.hidden = true;
  if (!el?.matches('svg [data-formula]:focus-visible')) return;
  const r = el.getBoundingClientRect(), board = $('board').getBoundingClientRect();
  if (r.bottom < board.top || r.top > board.bottom || r.right < board.left || r.left > board.right) return;
  formulaTooltip.textContent = el.dataset.formula;
  formulaTooltip.hidden = false;
  formulaTooltip.style.left = `${Math.max(8, Math.min(r.left, innerWidth - formulaTooltip.offsetWidth - 8))}px`;
  formulaTooltip.style.top = `${r.bottom + 6 + formulaTooltip.offsetHeight < innerHeight ? r.bottom + 6 : Math.max(8, r.top - 6 - formulaTooltip.offsetHeight)}px`;
}
svg.addEventListener('focusin', showFocusedFormula);
svg.addEventListener('focusout', () => { formulaTooltip.hidden = true; });
$('board').addEventListener('scroll', showFocusedFormula);

// A raised stage takes the player to its level, as the level buttons do.
const focusStage = (el) => { setFloorFocus(Number(el.dataset.stage)); render(); };
svg.addEventListener('mousedown', (e) => {
  if (e.target.closest?.('.stagelink, .machine-controls')) return;
  if (e.button !== 0 || !floor()) return;
  const p = point(e);
  const t = e.target;
  hint('');
  if (jobHint) {
    jobHint = null;
    render();
  }
  if (placing) {
    const zone = landingZone(p);
    const m = positionInZone(p, zone);
    if (placing.kind === 'build-from') {
      const b = model.build(floor(), placing.node, placing.port, m.x, m.y, view.focus, zone?.id);
      placing = null;
      if (typeof b === 'string') { hint(b); render(); return; }
      selection = { node: b.id };
      changed({ placed: b });
      return;
    }
    const placed = model.placePaletteNode(floor(), placing, m.x, m.y, view.focus, zone?.id);
    selection = { node: placed.id };
    if (!e.shiftKey) placing = null;
    changed({ placed });
    return;
  }
  // Near a port, a press takes it, unless it is on a block, a dock or a
  // grip; with a wire pending, a press anywhere near a matching port ends it.
  const inside = (r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
  const onPart = t.closest?.('[data-dock], [data-resize], .select-only [data-select]') ||
    scene?.items.some((it) => (it.type === 'block' || it.type === 'blockEcho') && inside(it.bp?.box ?? it.rect));
  const port = wirePort(t) ?? (pendingWire ? portNear(e, pendingWire.out ? 'in' : 'out') : onPart ? null : portNear(e));
  if (port) {
    drag = { type: 'wire', port, x: e.clientX, y: e.clientY, moved: false };
    e.preventDefault();
    return;
  }
  if (pendingWire) {
    pendingWire = null;
    $('overlay').innerHTML = '';
  }
  const { resize, dock, wire, move } = t.dataset;
  if (resize) {
    const zone = nodeById(resize);
    if (zone.locked) return;
    const { w, h } = scene.sizes.get(resize);
    drag = { type: 'resize', id: resize, start: p, w, h, last: p, initialW: zone.w, initialH: zone.h };
    return;
  }
  if (dock) {
    const [node, d] = dock.split('|');
    selection = { node, dock: d };
    if (e.detail === 2 && editableDock()) {
      e.preventDefault();
      renameDock();
      return;
    }
    if (!nodeById(node).locked) drag = { type: 'dock', node, dock: d, last: p };
    render();
    return;
  }
  if (wire) {
    selection = { wire };
    render();
    return;
  }
  const sel = t.dataset.select ?? move;
  const block = sel && nodeById(sel);
  if (sel) {
    selection = { node: sel };
    if (move && !block.locked) {
      drag = { type: 'move', id: move, last: p, moved: false, excluded: model.subtree(floor(), move) };
      if (block.kind !== 'arm' && block.zone) {
        const zones = model.zonesBetween(model.nodeMap(floor()), block.zone, model.rootOf(floor()).id) ?? [];
        drag.heldSizes = new Map(zones.map((id) => [id, scene.sizes.get(id)]));
      }
    }
    render();
    return;
  }
  selection = null;
  render();
});

window.addEventListener('mousemove', (e) => {
  if (!drag) {
    if (pendingWire) showWire(pendingWire, point(e));
    else if (placing && scene) showLanding(e.target instanceof Element && svg.contains(e.target) ? landingZone(point(e)) : null);
    return;
  }
  const p = point(e);
  const f = floor();
  if (drag.type === 'wire') {
    if (!drag.moved && movedWire(drag, e)) {
      drag.moved = true;
      pendingWire = null;
      showWireTargets(drag.port);
    }
    showWire(pendingWire ?? drag.port, p);
    return;
  }
  const dx = p.x - drag.last.x, dy = p.y - drag.last.y;
  drag.last = p;
  if (drag.type === 'move') {
    model.moveBy(f, drag.id, dx, dy);
    drag.moved = true;
  } else if (drag.type === 'resize') {
    // A zone drawn larger than its stored size, to fit its contents, resizes from what is drawn.
    const n = nodeById(drag.id);
    n.w = Math.max(120, drag.w + p.x - drag.start.x);
    n.h = Math.max(80, drag.h + p.y - drag.start.y);
  } else if (drag.type === 'dock') {
    const n = nodeById(drag.node);
    const d = n.docks.find((q) => q.id === drag.dock);
    d.x = Math.max(20, Math.min(n.w - 20, d.x + dx));
  }
  render();
  if (drag.type === 'move') showLanding(moveLanding(drag));
});

window.addEventListener('mouseup', (e) => {
  if (e.button !== 0 || !drag) return;
  const d = drag;
  drag = null;
  if (d.type === 'wire') {
    if (d.moved || movedWire(d, e)) {
      pendingWire = null;
      if (!finishWire(d.port, portNear(e, d.port.out ? 'in' : 'out'))) render();
    } else choosePort(d.port, point(e));
    return;
  }
  if (d.type === 'resize') {
    const zone = nodeById(d.id);
    if (zone.w !== d.initialW || zone.h !== d.initialH) playtest?.count('zoneResizes');
  }
  if (d.type === 'move' && d.moved) {
    // The block lands where it was drawn, given way to its neighbours, and
    // moves aside out of a channel of other wires.
    const f = floor();
    const shift = scene.shifts.get(d.id);
    if (shift) model.moveBy(f, d.id, shift.dx, shift.dy);
    const zone = moveLanding(d);
    if (zone) {
      const from = scene.layoutShift(d.id), to = scene.layoutShift(zone.id);
      model.moveBy(f, d.id, from.dx - to.dx, from.dy - to.dy);
      nodeById(d.id).zone = zone.id;
    }
    const nudge = freeSpot(scene, f, d.id, theme.metrics);
    if (nudge) model.moveBy(f, d.id, nudge.dx, nudge.dy);
  }
  changed();
});

window.addEventListener('blur', () => {
  if (drag?.type !== 'wire') return;
  drag = pendingWire = null;
  render();
});

window.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.isComposing || e.altKey ||
      document.querySelector('dialog[open]') || !$('dialog').hidden ||
      e.target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
  if (!$('menu').hidden) {
    if (e.key === 'Escape') $('menu').hidden = true;
    return;
  }
  if (e.ctrlKey || e.metaKey) {
    const key = e.key.toLowerCase();
    if (key === 'z' || (key === 'y' && !e.shiftKey)) {
      e.preventDefault();
      if (!drag) $(key === 'y' || e.shiftKey ? 'redo' : 'undo').click();
    }
    return;
  }
  if (e.key === 'Escape') {
    jobHint = null;
    pendingWire = null;
    if (drag?.type === 'wire') drag = null;
    placing = null;
    selection = null;
    render();
    return;
  }
  if (!floor() || drag) return;
  const digit = e.shiftKey ? (e.code.match(/^Digit([0-9])$/)?.[1]) : e.key;
  const index = digit?.length === 1 ? digits.indexOf(digit) : -1;
  const item = index < 0 ? null : paletteKeys[index + (e.shiftKey ? digits.length : 0)];
  const key = e.key.toLowerCase();
  const command = key === '+' ? '=' : e.shiftKey ? `shift+${key}` : key === 'backspace' ? 'delete' : key;
  const button = shortcuts.get(command);
  const tab = command === 'f2' && e.target.closest?.('[data-floor]');
  const dock = command === 'f2' && editableDock();
  if (item || tab || dock || command === 'p' || (button && !button.hidden && !button.disabled)) {
    e.preventDefault();
    if (e.repeat && !['[', ']', '-', '='].includes(command)) return;
    if (item) choosePalette(item);
    else if (tab) renameFloor(Number(tab.dataset.floor));
    else if (dock) renameDock();
    else if (command === 'p') palette.querySelector('button')?.focus();
    else button.click();
  }
});

svg.addEventListener('click', (e) => {
  const el = e.target.closest?.('.stagelink');
  if (el) return focusStage(el);
  const control = e.target.closest?.('button[data-machine]');
  if (!control || control.getAttribute('aria-disabled') === 'true') return;
  const { machine, action } = control.dataset;
  const node = nodeById(machine);
  if (!node) return;
  hint('');
  pendingWire = placing = null;
  if (action === 'number-less' || action === 'number-more') {
    if (!model.stepNumber(node, action === 'number-more' ? 1 : -1)) return;
    selection = { node: machine };
    changed();
  } else {
    const { count, total } = floorAnalysis().applications[machine];
    if (!model.setBuildArity(floor(), node, count + (action === 'apply-more' ? 1 : -1), total)) return;
    selection = { node: machine };
    changed();
  }
  svg.querySelector(`[data-machine="${machine}"][data-action="${action}"]`)?.focus({ preventScroll: true });
});
svg.addEventListener('keydown', (e) => {
  const el = e.target.closest?.('.stagelink');
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const target = e.target.dataset?.boardSelect;
  if (!el && (!target || placing || drag)) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.repeat) return;
  if (el) return focusStage(el);
  const colon = target.indexOf(':');
  const kind = target.slice(0, colon), key = target.slice(colon + 1);
  if (kind === 'outlet' || kind === 'socket') return choosePort(kind === 'outlet' ? { out: key } : { into: key });
  const [node, dock] = key.split('|');
  pendingWire = null;
  selection = kind === 'wire' ? { wire: key } : kind === 'dock' ? { node, dock } : { node };
  render();
});

// Statement inputs that can feed a missing socket from a raised stage, or
// from its own level when it requires a wire and the types match.
function hostLevel(f, m) { return Math.min(m.level, f.levels[m.node] ?? m.level); }
function inputSources(f, m) {
  const root = model.rootOf(floor());
  const rec = f.sockets[m.node]?.[m.port];
  if (!level || !root?.locked || !rec || /^(type:|resultType$)/.test(m.port)) return [];
  const host = hostLevel(f, m);
  const known = rec.label && rec.label !== '?';
  return stageCandidates(floor(), m.node, m.port).flatMap(({ id, name }) => {
    const out = f.outlets[root.id]?.[`dock:${id}`];
    if (!out) return [];
    return canFeed(out, rec) && (out.level > host || (m.required && known && out.level === m.level))
      ? [{ id, name, level: out.level }] : [];
  });
}

// Focus the wire's level for a mismatch, or the socket's level for a gap;
// an input on a raised stage is picked out where it shows.
$('problems').addEventListener('click', (e) => {
  const b = e.target.closest('[data-goto]');
  if (!b) return;
  const [node, socket] = b.dataset.goto.split('|');
  const wire = b.dataset.wireError;
  setFloorFocus(Number(b.dataset.level));
  const socketLevel = floorAnalysis().sockets[node]?.[socket]?.level;
  if (wire && socketLevel !== undefined && (socketLevel > view.focus || socketLevel < view.focus - 1)) view.expanded = hasFloorControls();
  selection = socket.startsWith('dock:') && nodeById(node)?.kind === 'floor' ? { node, outlet: socket } : { node, socket, wire };
  render();
  centerBoard(scene?.ports.get(b.dataset.goto));
});
function choosePalette(key) {
  jobHint = null;
  pendingWire = null;
  placing = placing?.key === key ? null : parsePalette(key);
  hint(placing ? 'Click in the machine to place (Shift keeps placing)' : '');
  render();
}
palette.addEventListener('click', (e) => {
  const key = e.target.closest('[data-palette]')?.dataset.palette;
  if (key) choosePalette(key);
});
function floorTab(i) { return $('floor-tabs').querySelector(`[data-floor="${i}"]`); }

$('floor-tabs').addEventListener('click', (e) => {
  if (e.target.closest('.floor-delete')) {
    if (!floor() || !confirm(`Delete machine ${floor().name}?`)) return;
    workspace.floors.splice(current, 1);
    current = Math.max(0, current - 1);
    selection = null;
    changed();
    (floorTab(current) ?? $('new-floor')).focus();
    return;
  }
  const i = e.target.closest('[data-floor]')?.dataset.floor;
  if (i === undefined || Number(i) === current) return;
  current = Number(i);
  selection = placing = null;
  changed();
});
function renameFloor(i) {
  const tab = floorTab(i);
  if (!tab || tab.hidden) return;
  const { name: before } = workspace.floors[i];
  const input = document.createElement('input');
  input.value = before;
  input.setAttribute('aria-label', 'Machine name');
  tab.after(input);
  tab.hidden = true;
  const finish = () => {
    input.onblur = null;
    input.remove();
    tab.hidden = false;
  };
  input.onblur = finish;
  input.oninput = () => input.setCustomValidity('');
  input.onkeydown = (e) => {
    if (e.isComposing || !['Escape', 'Enter'].includes(e.key)) return;
    e.preventDefault();
    const name = input.value.trim();
    if (e.key === 'Enter' && name !== before) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) input.setCustomValidity('Not a valid machine name.');
      else if (workspace.floors.some((f) => f.name === name) || PRELUDE.some(([, names]) => names.includes(name))) {
        input.setCustomValidity('That name is already in use.');
      }
      if (!input.reportValidity()) return;
      finish();
      model.renameFloor(workspace, i, name);
      changed();
    } else finish();
    floorTab(i)?.focus();
  };
  input.focus();
  input.select();
}
$('floor-tabs').addEventListener('dblclick', (e) => {
  const tab = e.target.closest('[data-floor]');
  if (tab) renameFloor(Number(tab.dataset.floor));
});
$('new-floor').onclick = () => {
  let i = workspace.floors.length + 1;
  while (workspace.floors.some((f) => f.name === `machine${i}`)) i++;
  model.addFloor(workspace, `machine${i}`);
  current = workspace.floors.length - 1;
  selection = { node: model.rootOf(floor()).id };
  placing = null;
  changed();
  floorTab(current)?.focus();
};
$('player-menu').onclick = playerMenu;
$('help').onclick = help;
$('menu-close').onclick = () => { $('menu').hidden = true; $('player-menu').focus(); };
$('chapters').addEventListener('click', (e) => {
  const choice = e.target.closest('[data-level]')?.dataset.level;
  if (!choice) return;
  $('menu').hidden = true;
  const [c, i] = choice.split('/').map(Number);
  startLevel(c, i);
});
$('level-up').onclick = () => { setFloorFocus(view.focus + 1); render(); };
$('level-down').onclick = () => { setFloorFocus(view.focus - 1); render(); };
$('expand').onclick = () => {
  if (!hasFloorControls()) return;
  playtest?.count('allLevelsToggles');
  view.expanded = !view.expanded;
  render();
};
const zoom = (step) => {
  const scales = theme.metrics.scales;
  view.scale = step > 0 ? scales.find((s) => s > view.scale) ?? scales.at(-1)
    : scales.findLast((s) => s < view.scale) ?? Math.min(view.scale, scales[0]);
  render();
};
$('zoom-out').onclick = () => zoom(-1);
$('zoom-in').onclick = () => zoom(1);
$('fit-floor').onclick = () => {
  playtest?.count('fitFloorPresses');
  render({ fitFloor: true });
};
$('add-dock').onclick = () => {
  pendingWire = null;
  addDock();
  if (selection?.dock) (boardTarget(`dock:${selection.node}|${selection.dock}`) ?? svg).focus({ preventScroll: true });
};
$('fit-zone').onclick = fitZone;
$('tidy').onclick = tidyFloor;
$('blueprint').onclick = () => { pendingWire = null; blueprint(); };
$('build').onclick = build;
$('delete').onclick = deleteSelection;
$('undo').onclick = () => restoreWorkspace(past, future);
$('redo').onclick = () => restoreWorkspace(future, past);
function closeFileActions(restoreFocus = false) {
  if ($('file-actions').hidden) return;
  $('file-actions').hidden = true;
  $('file-toggle').setAttribute('aria-expanded', 'false');
  if (restoreFocus) $('file-toggle').focus();
}
$('file-toggle').onclick = () => {
  if (!$('file-actions').hidden) return closeFileActions();
  $('file-actions').hidden = false;
  $('file-toggle').setAttribute('aria-expanded', 'true');
};
$('file-tools').addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('file-actions').hidden) {
    e.preventDefault();
    closeFileActions(true);
  }
});
$('file-tools').addEventListener('focusout', (e) => {
  if (!$('file-tools').contains(e.relatedTarget)) closeFileActions();
});
document.addEventListener('pointerdown', (e) => {
  if (!$('file-tools').contains(e.target)) closeFileActions();
});
$('file-actions').addEventListener('click', (e) => {
  if (e.target.closest('button')) closeFileActions(true);
}, { capture: true });
$('load-file').onclick = () => $('load').click();
$('download').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(workspace, null, 1)], { type: 'application/json' }));
  a.download = 'workspace.json';
  a.click();
  URL.revokeObjectURL(a.href);
};
$('load').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const loaded = JSON.parse(await file.text());
    if (level) return;
    if (!Array.isArray(loaded.floors)) throw new Error('No machines in file');
    workspace = model.upgrade(loaded);
    current = 0;
    selection = null;
    changed();
  } catch (error) {
    hint(`Could not load: ${error.message}`);
  }
  e.target.value = '';
};
$('example').onclick = async () => {
  const example = await (await fetch('examples/induction.json')).json();
  if (level) return;
  workspace = model.upgrade(example);
  current = 0;
  selection = null;
  changed();
};
$('clear').onclick = () => {
  if (workspace.floors.length && !confirm('Clear the whole workspace?')) return;
  workspace = model.emptyWorkspace();
  current = 0;
  selection = null;
  changed();
};


// Exposed for inspection in tests and the console; edits go through the UI.
window.proofFactory = {
  get workspace() { return workspace; }, get analysis() { return analysis; },
  get selection() { return selection; }, get view() { return view; }, get theme() { return theme.id; },
  get level() { return level && { ...level, id: levelData().id }; },
};
setTheme(theme.id, false);
changed();
// A class link enters its campaign even if Sandbox was last open.
const reveal = () => document.body.classList.remove('booting');
if (campaignId !== 'main' || (progress.current && progress.mode !== 'sandbox')) {
  loadCampaign().then(() => {
    reveal();
    enterCampaign();
  }, reveal);
} else {
  reveal();
  if (!workspace.floors.length && progress.mode !== 'sandbox') welcome();
}
