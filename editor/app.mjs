// The interface: toolbar, palette, pointer and keyboard input. Edits go
// through model.mjs, checking through analyze.mjs, layout through scene.mjs,
// and drawing through theme.mjs.
import { analyzeWorkspace } from './analyze.mjs';
import * as model from './model.mjs';
import { buildScene } from './scene.mjs';
import { dragLine, draw, emptyMessage, metrics } from './theme.mjs';

const STORAGE = 'proving-with-pipes-workspace';
const PRELUDE = ['Nat', 'Nat.zero', 'Nat.succ', 'Eq', 'Eq.refl', 'congrArg', 'And', 'And.intro', 'And.left', 'And.right',
  'Or', 'Or.inl', 'Or.inr', 'Exists', 'Exists.intro', 'Exists.elim', 'True', 'True.intro', 'False'];

const $ = (id) => document.getElementById(id);
const svg = $('canvas');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

let workspace = load();
let current = 0;
const view = { focus: 0, expanded: false, scale: 1, open: new Set() };
let selection = null; // { node } | { wire } | { node, dock }
let placing = null;
let drag = null;
let analysis;
let scene;

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE));
    if (saved?.floors) return model.upgrade(saved);
  } catch { /* fall through to an empty workspace */ }
  return model.emptyWorkspace();
}

const floor = () => workspace.floors[current];
const floorAnalysis = () => analysis?.floors[current];
const nodeById = (id) => floor()?.nodes.find((n) => n.id === id);

// Re-checks after every edit. A Match gets its arms once its scrutinee's type is known.
function changed() {
  analysis = analyzeWorkspace(workspace);
  if (floor() && model.syncArms(floor(), floorAnalysis().matches)) analysis = analyzeWorkspace(workspace);
  localStorage.setItem(STORAGE, JSON.stringify(workspace));
  render();
}

function hint(text) {
  $('hint').textContent = text ?? '';
}

// ---------- edits ----------

function deleteSelection() {
  const f = floor();
  if (!f || !selection) return;
  let refused;
  if (selection.wire) model.deleteWire(f, selection.wire);
  else if (selection.dock) refused = model.deleteDock(f, selection.node, selection.dock);
  else refused = model.deleteNode(f, selection.node, floorAnalysis().matches);
  if (refused) return hint(refused);
  selection = null;
  changed();
}

function addDock() {
  const zone = selection && nodeById(selection.node);
  if (!zone || !['floor', 'lambda', 'pi'].includes(zone.kind)) return hint('Select a floor, λ or Π zone first');
  const name = $('name').value.trim();
  const last = zone.docks.at(-1);
  const x = last ? last.x + Math.max(130, metrics.textW(`${name || 'x'} : Nat`, 13) + 80) : Math.max(160, zone.w / 2);
  const d = model.addDock(floor(), zone.id, name, x);
  $('name').value = '';
  selection = { node: zone.id, dock: d.id };
  changed();
}

function blueprint() {
  const node = selection?.node && !selection.dock && nodeById(selection.node);
  if (!node || !model.canBlueprint(node)) return hint('Select a block or λ zone to blueprint');
  model.toggleBlueprint(floor(), node.id, floorAnalysis().sockets[node.id]);
  selection = { node: node.id };
  changed();
}

function build() {
  const node = selection && nodeById(selection.node);
  if (!node || node.kind === 'arm' || (node.kind === 'floor' && !selection.dock)) return hint('Select a function-valued block, zone or dock');
  const port = selection.dock ? `dock:${selection.dock}` : 'out';
  const box = scene.boxes.get(node.id);
  const dock = selection.dock && node.docks.find((d) => d.id === selection.dock);
  const [x, y] = dock ? [node.x + dock.x - 40, node.y + 80] : [box.x, box.y + box.h + 70];
  const level = floorAnalysis().outlets[node.id]?.[port]?.level ?? view.focus;
  selection = { node: model.build(floor(), node.id, port, x, y, level).id };
  changed();
}

// Zooming in on one block shows how it works.
function toggleOpen(id) {
  if (view.open.has(id)) view.open.delete(id);
  else view.open.add(id);
  render();
}

// ---------- rendering ----------

function render() {
  renderChrome();
  const f = floor();
  if (!f) {
    svg.setAttribute('width', 800);
    svg.setAttribute('height', 400);
    svg.innerHTML = emptyMessage();
    scene = null;
    return;
  }
  scene = buildScene(f, floorAnalysis(), view, selection);
  svg.setAttribute('width', scene.size.w * view.scale);
  svg.setAttribute('height', scene.size.h * view.scale);
  svg.innerHTML = `<g id="root" transform="scale(${view.scale})">${draw(scene)}<g id="overlay"></g></g>`;
}

function renderChrome() {
  $('floors').innerHTML = workspace.floors.map((f, i) =>
    `<button class="${i === current ? 'active' : ''}" data-floor="${i}">${esc(f.name)}</button>`).join('');
  const top = scene?.maxLevel ?? floorAnalysis()?.maxLevel ?? 1;
  $('level-name').textContent = view.focus === 0 ? 'Floor · 0' : `Level ${view.focus}`;
  $('level-down').disabled = view.focus === 0;
  $('level-up').disabled = view.focus > top;
  $('expand').classList.toggle('active', view.expanded);
  $('expand').textContent = view.expanded ? 'One level' : 'All levels';
  $('zoom-level').textContent = `${Math.round(view.scale * 100)}%`;
  const earlier = workspace.floors.slice(0, current).map((f) => f.name);
  const section = (title, items) => `<h3>${title}</h3>` + items.map(([key, label]) =>
    `<button data-palette="${esc(key)}" class="${placing?.key === key ? 'active' : ''}">${esc(label)}</button>`).join('');
  $('palette').innerHTML = floor() ? [
    section('Constants', PRELUDE.map((n) => [`const:${n}`, n])),
    earlier.length ? section('Earlier floors', earlier.map((n) => [`const:${n}`, n])) : '',
    section('Sorts', [['sort:0', 'Prop'], ['sort:1', 'Type']]),
    section('Structure', [['match', 'Match'], ['self', 'Self']]),
    section('Functions', [['built', 'Build'], ['lambda', 'λ zone'], ['pi', 'Π zone']]),
  ].join('') : '';
  $('board').classList.toggle('placing', !!placing);
  const problems = [];
  const f = floorAnalysis();
  if (f) {
    problems.push(...f.errors, ...Object.values(f.nodeErrors), ...Object.values(f.wireErrors));
    for (const other of analysis.floors) {
      if (other !== f && (other.errors.length || !other.lean)) problems.push(`Floor ${other.name} does not check yet`);
    }
  }
  $('problems').innerHTML = floor() ? (problems.length ? problems.map((p) => `<li>${esc(p)}</li>`).join('') : '<li class="ok">✓ Floor checks</li>') : '';
  $('lean').firstChild.textContent = analysis?.lean || '';
}

// ---------- interaction ----------

// Pointer position in scene coordinates, and in model coordinates on the focused level.
function point(e) {
  const r = svg.getBoundingClientRect();
  return { x: (e.clientX - r.left) / view.scale, y: (e.clientY - r.top) / view.scale };
}
function modelPoint(p) {
  const o = scene?.offset(view.focus) ?? { x: 0, y: 0 };
  return { x: p.x - o.x, y: p.y - o.y };
}

function parsePalette(key) {
  const [kind, arg] = key.split(/:(.*)/s);
  if (kind === 'const') return { kind, name: arg, key };
  if (kind === 'sort') return { kind, sort: Number(arg), key };
  return { kind, key };
}

svg.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !floor()) return;
  const p = point(e);
  const t = e.target;
  hint('');
  if (placing) {
    const m = modelPoint(p);
    selection = { node: model.placeNode(floor(), placing, m.x, m.y, view.focus).id };
    if (!e.shiftKey) placing = null;
    changed();
    return;
  }
  const out = t.closest('[data-out]')?.dataset.out;
  const into = t.closest('[data-in]')?.dataset.in;
  if (out || into) {
    drag = { type: 'wire', out, into, start: scene.ports.get(out ?? into), x: p.x, y: p.y };
    e.preventDefault();
    return;
  }
  const { resize, dock, wire, move } = t.dataset;
  if (resize) {
    drag = { type: 'resize', id: resize, last: p };
    return;
  }
  if (dock) {
    const [node, d] = dock.split('|');
    selection = { node, dock: d };
    drag = { type: 'dock', node, dock: d, last: p };
    render();
    return;
  }
  if (wire) {
    selection = { wire };
    render();
    return;
  }
  const sel = t.dataset.select ?? move;
  // A double-click zooms in on one block (the board re-renders between clicks).
  const block = sel && nodeById(sel);
  if (e.detail === 2 && block && !model.isZone(block)) {
    toggleOpen(sel);
    return;
  }
  if (sel) {
    selection = { node: sel };
    if (move) drag = { type: 'move', id: move, last: p, moved: false };
    render();
    return;
  }
  selection = null;
  render();
});

window.addEventListener('mousemove', (e) => {
  if (!drag) return;
  const p = point(e);
  const f = floor();
  if (drag.type === 'wire') {
    $('overlay').innerHTML = dragLine(drag.start ?? { x: drag.x, y: drag.y }, p);
    return;
  }
  const dx = p.x - drag.last.x, dy = p.y - drag.last.y;
  drag.last = p;
  if (drag.type === 'move') {
    model.moveBy(f, drag.id, dx, dy);
    drag.moved = true;
  } else if (drag.type === 'resize') {
    const n = nodeById(drag.id);
    n.w = Math.max(120, n.w + dx);
    n.h = Math.max(80, n.h + dy);
  } else if (drag.type === 'dock') {
    const n = nodeById(drag.node);
    const d = n.docks.find((q) => q.id === drag.dock);
    d.x = Math.max(20, Math.min(n.w - 20, d.x + dx));
  }
  render();
});

window.addEventListener('mouseup', (e) => {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (d.type === 'wire') {
    const t = document.elementFromPoint(e.clientX, e.clientY);
    const p = point(e);
    if (d.into && Math.hypot(p.x - d.x, p.y - d.y) < 4) {
      // A click on a socket of a blueprinted thing toggles whether it is abstracted.
      const [node, port] = d.into.split('|');
      if (model.toggleAbstract(floor(), node, port)) {
        selection = { node };
        changed();
        return;
      }
    }
    const out = d.out ?? t?.closest?.('[data-out]')?.dataset.out;
    const into = d.into ?? t?.closest?.('[data-in]')?.dataset.in;
    if (out && into && (d.out ? !d.into : true) && out !== d.into) {
      const [fn, fp] = out.split('|');
      const [tn, tp] = into.split('|');
      model.addWire(floor(), { node: fn, port: fp }, { node: tn, port: tp });
      changed();
    } else {
      render();
    }
    return;
  }
  if (d.type === 'move' && d.moved) {
    const box = scene.boxes.get(d.id);
    if (box) model.settle(floor(), d.id, box.x + box.w / 2, box.y + Math.min(box.h / 2, 20));
  }
  changed();
});

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.key === 'Delete' || e.key === 'Backspace') deleteSelection();
  if (e.key === 'Escape') { placing = null; selection = null; render(); }
});

$('palette').addEventListener('click', (e) => {
  const key = e.target.closest('[data-palette]')?.dataset.palette;
  if (!key) return;
  placing = placing?.key === key ? null : parsePalette(key);
  hint(placing ? 'Click on the floor to place (Shift keeps placing)' : '');
  render();
});
$('floors').addEventListener('click', (e) => {
  const i = e.target.closest('[data-floor]')?.dataset.floor;
  if (i === undefined) return;
  current = Number(i);
  selection = null;
  changed();
});
$('new-floor').onclick = () => {
  const name = $('name').value.trim() || `floor${workspace.floors.length + 1}`;
  $('name').value = '';
  model.addFloor(workspace, name);
  current = workspace.floors.length - 1;
  selection = { node: model.rootOf(floor()).id };
  changed();
};
$('rename-floor').onclick = () => {
  const name = $('name').value.trim();
  if (!floor() || !name) return hint('Type the new name first');
  floor().name = name;
  $('name').value = '';
  changed();
};
$('delete-floor').onclick = () => {
  if (!floor() || !confirm(`Delete floor ${floor().name}?`)) return;
  workspace.floors.splice(current, 1);
  current = Math.max(0, current - 1);
  selection = null;
  changed();
};
$('level-up').onclick = () => { view.focus++; render(); };
$('level-down').onclick = () => { view.focus = Math.max(0, view.focus - 1); render(); };
$('expand').onclick = () => { view.expanded = !view.expanded; render(); };
const zoom = (step) => {
  const scales = metrics.scales;
  const i = scales.findIndex((s) => s >= view.scale);
  view.scale = scales[Math.max(0, Math.min(scales.length - 1, (i < 0 ? scales.length - 1 : i) + step))];
  render();
};
$('zoom-out').onclick = () => zoom(-1);
$('zoom-in').onclick = () => zoom(1);
$('open').onclick = () => {
  const node = selection?.node && nodeById(selection.node);
  if (!node || model.isZone(node)) return hint('Select a block or Match to zoom in on');
  toggleOpen(node.id);
};
$('add-dock').onclick = addDock;
$('blueprint').onclick = blueprint;
$('build').onclick = build;
$('delete').onclick = deleteSelection;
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
    if (!Array.isArray(loaded.floors)) throw new Error('No floors in file');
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
  workspace = model.upgrade(await (await fetch('examples/induction.json')).json());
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
window.provingWithPipes = {
  get workspace() { return workspace; }, get analysis() { return analysis; },
  get selection() { return selection; }, get view() { return view; },
};
changed();
