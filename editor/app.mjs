import { leanCore } from '../core/prelude.mjs';
import { abstractable, abstracted, analyzeWorkspace, canBlueprint, isZone, upgrade } from './analyze.mjs';

const STORAGE = 'proving-with-pipes-workspace';
const PRELUDE = ['Nat', 'Nat.zero', 'Nat.succ', 'Eq', 'Eq.refl', 'congrArg', 'And', 'And.intro', 'And.left', 'And.right',
  'Or', 'Or.inl', 'Or.inr', 'Exists', 'Exists.intro', 'Exists.elim', 'True', 'True.intro', 'False'];
const FAMILIES = ['Nat', 'Eq', 'And', 'Or', 'Exists', 'True', 'False'];
const LEVEL_NAMES = ['Floor', 'Scaffolding'];
const meta = leanCore();

const $ = (id) => document.getElementById(id);
const svg = $('canvas');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const textW = (s, size = 11) => String(s).length * size * 0.62;

let workspace = load();
let current = 0;
let focus = 0;
let selection = null; // { node } | { wire } | { node, dock }
let placing = null;
let drag = null;
let analysis;
let ports = new Map();
let boxes = new Map();

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE));
    if (saved?.floors) return upgrade(saved);
  } catch { /* fall through to an empty workspace */ }
  return { version: 2, floors: [] };
}

const floor = () => workspace.floors[current];
const nodeMap = () => new Map(floor().nodes.map((n) => [n.id, n]));
const fresh = (prefix) => `${prefix}${floor().nextId++}`;

function changed() {
  analysis = analyzeWorkspace(workspace);
  localStorage.setItem(STORAGE, JSON.stringify(workspace));
  render();
}

// ---------- model edits ----------

function newFloor(name) {
  workspace.floors.push({ name, nextId: 2, wires: [], nodes: [{ id: 'f1', kind: 'floor', x: 20, y: 40, w: 960, h: 700, docks: [], resultX: 480 }] });
  current = workspace.floors.length - 1;
  selection = { node: 'f1' };
}

function zoneRect(n) {
  return { x: n.x, y: n.y, w: n.w, h: n.h };
}

function subtree(id, nodes = nodeMap()) {
  const ids = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of nodes.values()) {
      if (ids.has(n.id)) continue;
      if ((n.kind === 'arm' && ids.has(n.match)) || ids.has(n.zone)) { ids.add(n.id); grew = true; }
    }
  }
  return ids;
}

function zoneAt(x, y, exclude = new Set()) {
  let best = null;
  for (const n of floor().nodes) {
    if (!isZone(n) || exclude.has(n.id)) continue;
    if (x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h) {
      if (!best || n.w * n.h < best.w * best.h) best = n;
    }
  }
  return best?.id ?? floor().nodes.find((n) => n.kind === 'floor')?.id;
}

function letters(used) {
  for (const c of 'xyzabcdefghpqrstuvw') if (!used.has(c)) return c;
  return `x${used.size}`;
}

function place(template, x, y) {
  const f = floor();
  const id = fresh(template.kind[0]);
  const base = { id, kind: template.kind, zone: zoneAt(x, y), level: focus, x: Math.round(x), y: Math.round(y) };
  if (template.kind === 'const') base.name = template.name;
  if (template.kind === 'sort') base.sort = template.sort;
  if (template.kind === 'lambda') Object.assign(base, { w: 220, h: 150, docks: [], resultX: 110 });
  f.nodes.push(base);
  if (template.kind === 'match') {
    const family = meta.declaration(template.family);
    const ctors = [...family.constructors.values()];
    const armW = 240;
    Object.assign(base, { family: template.family, w: Math.max(320, ctors.length * (armW + 20) + 20), h: 360 });
    ctors.forEach((ctor, i) => {
      let type = ctor.type;
      for (let p = 0; p < family.parameters; p++) type = meta.whnf(type).body;
      const used = new Set();
      const docks = [];
      for (let k = 0; k < ctor.fields; k++) {
        const b = meta.whnf(type);
        let name = b.v.hint;
        if (name === 'unused' || used.has(name)) name = ctor.name === 'Nat.succ' ? 'k' : letters(used);
        used.add(name);
        docks.push({ id: fresh('d'), name, x: Math.round((armW / (ctor.fields + 1)) * (k + 1)) });
        type = b.body;
      }
      f.nodes.push({ id: fresh('a'), kind: 'arm', match: id, ctor: ctor.name, x: base.x + 20 + i * (armW + 20), y: base.y + 80,
        w: armW, h: 220, docks, resultX: armW / 2 });
    });
  }
  selection = { node: id };
  return id;
}

function addWire(from, to) {
  const f = floor();
  f.wires = f.wires.filter((w) => !(w.to.node === to.node && w.to.port === to.port));
  f.wires.push({ id: fresh('w'), from, to });
}

function deleteSelection() {
  const f = floor();
  if (!f || !selection) return;
  if (selection.wire) {
    f.wires = f.wires.filter((w) => w.id !== selection.wire);
  } else if (selection.dock) {
    const zone = f.nodes.find((n) => n.id === selection.node);
    if (zone.kind === 'arm') return hint('Arm docks are the constructor fields and cannot be removed');
    const d = selection.dock;
    zone.docks = zone.docks.filter((x) => x.id !== d);
    if (zone.blueprint) delete zone.blueprint.abstract[`gap:${d}`];
    const ports = new Set([`dock:${d}`, `type:${d}`, `gap:${d}`]);
    f.wires = f.wires.filter((w) => !(w.from.node === zone.id && ports.has(w.from.port)) && !(w.to.node === zone.id && ports.has(w.to.port)));
  } else {
    const node = f.nodes.find((n) => n.id === selection.node);
    if (!node) return;
    if (node.kind === 'floor') return hint('Use “Delete floor” to remove the whole floor');
    if (node.kind === 'arm') return hint('Delete the Match to remove its arms');
    const ids = subtree(node.id);
    f.nodes = f.nodes.filter((n) => !ids.has(n.id));
    f.wires = f.wires.filter((w) => !ids.has(w.from.node) && !ids.has(w.to.node));
  }
  selection = null;
  changed();
}

function addDock() {
  const zone = selection && floor()?.nodes.find((n) => n.id === selection.node);
  if (!zone || !['floor', 'lambda'].includes(zone.kind)) return hint('Select a floor or λ zone first');
  const used = new Set(zone.docks.map((d) => d.name));
  const name = $('name').value.trim() || letters(used);
  const last = zone.docks.at(-1);
  const x = last ? last.x + Math.max(130, textW(`${name} : Nat`, 13) + 80) : zone.w / 2;
  const d = { id: fresh('d'), name, x: Math.round(Math.min(x, zone.w - 40)) };
  zone.docks.push(d);
  // A blueprinted zone abstracts a new, unwired input by default.
  if (zone.blueprint) zone.blueprint.abstract[`gap:${d.id}`] = name;
  $('name').value = '';
  selection = { node: zone.id, dock: d.id };
  changed();
}

// Binder names already in use on this floor, so a new one shadows nothing.
function usedNames() {
  const used = new Set();
  for (const n of floor().nodes) {
    for (const d of n.docks ?? []) used.add(d.name);
    for (const name of Object.values(n.blueprint?.abstract ?? {})) used.add(name);
  }
  return used;
}

const isWired = (node, port) => floor().wires.some((w) => w.to.node === node && w.to.port === port);

function abstractName(node, port) {
  if (node.kind === 'lambda') return node.docks.find((d) => `gap:${d.id}` === port)?.name ?? 'x';
  return letters(usedNames());
}

// Blueprint toggles on the selected block or λ zone. Turning it on abstracts
// every unwired input; clicking a socket afterwards toggles that input.
function blueprint() {
  const node = selection?.node && floor()?.nodes.find((n) => n.id === selection.node);
  if (!node || selection.wire || !canBlueprint(node)) return hint('Select a block or λ zone to blueprint');
  if (node.blueprint) {
    delete node.blueprint;
  } else {
    const inputs = node.kind === 'lambda' ? node.docks.map((d) => `gap:${d.id}`)
      : Object.keys(analysis.floors[current].sockets[node.id] ?? {}).filter((p) => abstractable(node, p)).sort(portOrder);
    node.blueprint = { abstract: {} };
    // Inputs the checker fills in stay open.
    const sockets = analysis.floors[current].sockets[node.id] ?? {};
    for (const port of inputs) {
      if (!isWired(node.id, port) && !sockets[port]?.forced) node.blueprint.abstract[port] = abstractName(node, port);
    }
  }
  selection = { node: node.id };
  changed();
}

function toggleAbstract(id, port) {
  const node = floor().nodes.find((n) => n.id === id);
  if (!node?.blueprint || !abstractable(node, port)) return false;
  const abs = node.blueprint.abstract;
  if (Object.hasOwn(abs, port)) delete abs[port];
  else abs[port] = abstractName(node, port);
  selection = { node: id };
  changed();
  return true;
}

function build() {
  const f = floor();
  const node = selection && f?.nodes.find((n) => n.id === selection.node);
  if (!node || node.kind === 'arm' || (node.kind === 'floor' && !selection.dock)) return hint('Select a function-valued block, zone or dock');
  const port = selection.dock ? `dock:${selection.dock}` : 'out';
  const box = boxes.get(node.id);
  const zone = selection.dock ? node.id : node.zone;
  const y = selection.dock ? node.y + 60 : box.y + box.h + 70;
  const x = selection.dock ? node.x + node.docks.find((d) => d.id === selection.dock).x - 40 : box.x;
  const id = fresh('b');
  f.nodes.push({ id, kind: 'built', zone, level: node.level ?? focus, x: Math.round(x), y: Math.round(y) });
  addWire({ node: node.id, port }, { node: id, port: 'fn' });
  selection = { node: id };
  changed();
}

function moveBy(id, dx, dy) {
  const nodes = nodeMap();
  for (const n of subtree(id, nodes)) {
    const m = nodes.get(n);
    m.x += dx;
    m.y += dy;
  }
}

// ---------- rendering ----------

function hint(text) {
  $('hint').textContent = text ?? '';
}

function visibility(level) {
  if (level === focus) return 'vivid';
  if (level === focus - 1) return 'ghost';
  return 'hidden';
}

function socketLevel(nodeId, port) {
  return analysis.floors[current].sockets[nodeId]?.[port]?.level;
}

function portOrder(a, b) {
  const rank = (p) => (p === 'fn' ? -2 : p === 'scrutinee' ? -1 : p === 'motive' ? 1000 : Number(p.split(':')[1] ?? 0));
  const ia = a.startsWith('index:') ? 500 + rank(a) : rank(a);
  const ib = b.startsWith('index:') ? 500 + rank(b) : rank(b);
  return ia - ib;
}

function socketShape(nodeId, port, x, y, record, opts = {}) {
  const level = record?.level ?? 0;
  const vis = visibility(level);
  if (vis === 'hidden') return '';
  const label = opts.label ?? record?.label ?? '';
  const w = opts.width ?? Math.max(24, textW(label) + 14);
  const f = analysis.floors[current];
  const wire = floor().wires.find((q) => q.to.node === nodeId && q.to.port === port);
  const kind = (wire && f.wireKinds[wire.id]) || (level >= 1 ? 'type' : 'belt');
  ports.set(`${nodeId}|${port}`, { x, y: y - 8, dir: 'in' });
  const capped = record?.capped;
  const forced = record?.forced;
  const cls = ['port', kind, record?.missing ? 'hole' : '', record?.error ? 'bad' : '', capped ? 'capped' : '', forced ? 'forced' : ''].join(' ');
  const rx = kind === 'pipe' ? 8 : 2;
  const title = record?.error ?? (capped ? `Abstracted by the blueprint: ${label}. Click to wire it instead` :
    forced ? `Filled in automatically: ${label} : ${record.type}` : record?.missing ? `Unwired: ${label}` : label);
  // A capped input is closed off by a lid on top.
  const lid = capped ? `<rect class="lid" x="${x - w / 2 - 3}" y="${y - 12}" width="${w + 6}" height="6" rx="2"/>` : '';
  return `<g class="${kind} ${vis === 'ghost' ? 'ghost' : ''}"><rect class="${cls}" data-in="${nodeId}|${port}" x="${x - w / 2}" y="${y - 8}" width="${w}" height="16" rx="${rx}">` +
    `<title>${esc(title)}</title></rect>` +
    `<text x="${x}" y="${y + 4}" text-anchor="middle" class="porttext">${esc(label)}</text>${lid}` +
    (forced ? autoMark(x - w / 2, y - 8) : '') + '</g>';
}

// The automation marker: an amber ✱, with the count of filled inputs on a block.
function autoMark(x, y, count, id) {
  const mark = `<g class="auto" transform="translate(${x} ${y})"><circle r="5.5"/><path d="M-3.2 0H3.2M-1.6 -2.8L1.6 2.8M1.6 -2.8L-1.6 2.8"/></g>`;
  if (count === undefined) return mark;
  return `<g data-auto="${id}">${mark}<text x="${x + 9}" y="${y + 4}" class="autocount">${count}</text>` +
    `<title>${count} input${count > 1 ? 's' : ''} filled in automatically</title></g>`;
}

function outletShape(nodeId, port, x, y, record, vis) {
  if (vis === 'hidden') return '';
  const label = record?.label ?? '';
  const kind = record?.kind ?? 'belt';
  const w = Math.max(24, textW(label) + 14);
  ports.set(`${nodeId}|${port}`, { x, y: y + 8, dir: 'out' });
  // Outlets on the faint level below stay grabbable, so values can rise to this level.
  return `<g class="${kind} ${vis === 'ghost' ? 'ghost reach' : ''}"><rect class="port ${kind}" data-out="${nodeId}|${port}" x="${x - w / 2}" y="${y - 8}" width="${w}" height="16" rx="${kind === 'pipe' ? 8 : 2}"><title>${esc(label)}</title></rect>` +
    `<text x="${x}" y="${y + 4}" text-anchor="middle" class="porttext">${esc(label)}</text></g>`;
}

function blockLabel(n) {
  if (n.kind === 'const') return n.name;
  if (n.kind === 'sort') return ['Prop', 'Type', 'Type 1'][n.sort];
  if (n.kind === 'self') return 'Self';
  if (n.kind === 'built') return 'Build';
  return n.kind;
}

// Internal wiring from earlier inputs to the sockets whose types mention them.
// It is type information, so it sits a level above the socket it feeds.
function internalWiring(n, f, at, top, lanes) {
  const sockets = f.sockets[n.id] ?? {};
  let s = '';
  lanes.forEach((port, lane) => {
    const i = at.get(port);
    if (i === undefined) return;
    const y = top + 13 + lane * 5;
    for (const dep of f.deps[n.id][port]) {
      const j = at.get(dep);
      if (j === undefined) continue;
      const vis = visibility(Math.max(sockets[dep].level, sockets[port].level + 1));
      if (vis === 'hidden') continue;
      s += `<path class="internal ${vis === 'ghost' ? 'ghost' : ''}" d="M${j} ${top + 8} V${y} H${i} V${top + 8}"/>`;
    }
  });
  return s;
}

function renderBlock(n, f) {
  const vis = visibility(n.level ?? 0);
  const sockets = f.sockets[n.id] ?? {};
  const visible = Object.keys(sockets).filter((p) => visibility(sockets[p].level) !== 'hidden').sort(portOrder);
  const widths = visible.map((p) => Math.max(24, textW(sockets[p].label) + 14));
  const label = blockLabel(n);
  const outlet = f.outlets[n.id]?.out;
  const total = widths.reduce((a, b) => a + b + 8, 8);
  const auto = f.automation[n.id];
  const w = Math.max(textW(label, 13) + 44 + (auto ? 44 : 0), total, textW(outlet?.label ?? '') + 40, 80);
  const lanes = Object.keys(f.deps[n.id] ?? {}).sort(portOrder);
  const h = 40 + lanes.length * 5;
  const bp = n.blueprint;
  // A blueprinted block sits in a tight box; only its function outlet leaves.
  const box = bp ? { x: n.x - 8, y: n.y - 12, w: w + 16, h: h + 20 } : { x: n.x, y: n.y, w, h };
  boxes.set(n.id, box);
  const at = new Map();
  let x = n.x + (w - total) / 2 + 8;
  visible.forEach((p, i) => { at.set(p, x + widths[i] / 2); x += widths[i] + 8; });
  let s = '';
  const sel = selection?.node === n.id && !selection.dock ? 'selected' : '';
  if (bp && vis !== 'hidden') {
    // Inputs that stay open pass through gaps in the box's top wall.
    const gaps = visible.map((p, i) => [p, widths[i]]).filter(([p]) => !abstracted(n, p))
      .map(([p, pw]) => [at.get(p) - pw / 2 - 3, at.get(p) + pw / 2 + 3]);
    let top = `M${box.x} ${box.y}`;
    for (const [g0, g1] of gaps) top += ` H${g0} M${g1} ${box.y}`;
    top += ` H${box.x + box.w}`;
    s += `<g class="${vis === 'ghost' ? 'ghost' : ''} ${sel}"><rect class="bpbox" data-select="${n.id}" data-move="${n.id}" x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="4"/>` +
      `<path class="bpwall" d="${top} M${box.x} ${box.y} V${box.y + box.h} H${box.x + box.w} V${box.y}"/></g>`;
  }
  if (vis !== 'hidden') {
    s += `<g class="${vis === 'ghost' ? 'ghost' : ''} ${sel}" data-node="${n.id}">` +
      `<rect class="plate" data-select="${n.id}" data-move="${n.id}" x="${n.x}" y="${n.y}" width="${w}" height="${h}" rx="3"/>` +
      `<rect class="inset" x="${n.x + 6}" y="${n.y + 6}" width="${w - 12}" height="${h - 12}" rx="3"/>` +
      [[7, 7], [7, h - 7], [w - 7, 7], [w - 7, h - 7]].map(([dx, dy]) => `<circle class="rivet" cx="${n.x + dx}" cy="${n.y + dy}" r="2.3"/>`).join('') +
      `<text x="${n.x + w / 2}" y="${n.y + h - 16}" text-anchor="middle">${esc(label)}</text>` +
      (auto ? autoMark(n.x + w - 28, n.y + h - 20, auto, n.id) : '');
    if (f.nodeErrors[n.id]) s += `<text class="nodeerr" x="${n.x}" y="${box.y + box.h + 30}">${esc(f.nodeErrors[n.id])}</text>`;
    s += '</g>';
  }
  s += internalWiring(n, f, at, n.y, lanes);
  for (const p of visible) s += socketShape(n.id, p, at.get(p), n.y, sockets[p]);
  if (bp) {
    const cx = n.x + w / 2;
    const bottom = box.y + box.h;
    if (vis !== 'hidden') {
      s += `<g class="${vis === 'ghost' ? 'ghost' : ''}"><rect class="gate blueprint" x="${cx - 18}" y="${bottom - 8}" width="36" height="16" rx="5"/>` +
        `<text class="porttext" x="${cx}" y="${bottom + 4}" text-anchor="middle">λ</text></g>`;
    }
    s += outletShape(n.id, 'out', cx, bottom + 18, outlet, vis);
  } else {
    s += outletShape(n.id, 'out', n.x + w / 2, n.y + h, outlet, vis);
  }
  return s;
}

function zoneTitle(n) {
  if (n.kind === 'lambda' && n.blueprint) return 'Blueprint';
  return { floor: n.name ?? floor().name, lambda: 'λ zone', arm: n.ctor }[n.kind];
}

// The outer wall of a blueprinted zone: it caps the parameters above and the result below.
const OUTER = { side: 18, top: 36, bottom: 30 };
const outerRect = (n) => ({ x: n.x - OUTER.side, y: n.y - OUTER.top, w: n.w + 2 * OUTER.side, h: n.h + OUTER.top + OUTER.bottom });

function renderZoneBody(n, vis) {
  const sel = selection?.node === n.id && !selection.dock ? 'selected' : '';
  const title = n.kind === 'floor' ? floor().name : zoneTitle(n);
  const tw = textW(title, 12) + 18;
  const movable = n.kind === 'floor' ? '' : `data-move="${n.id}"`;
  const tab = n.blueprint ? 'blueprint' : n.kind;
  let outer = '';
  if (n.blueprint) {
    const o = outerRect(n);
    outer = `<rect class="outerwall ${sel}" data-select="${n.id}" ${movable} x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" rx="6"/>`;
  }
  return `<g class="${vis === 'ghost' ? 'ghost' : ''}" data-node="${n.id}">${outer}` +
    `<rect class="zone ${n.kind} ${n.blueprint ? '' : sel}" data-select="${n.id}" ${movable} x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="3"/>` +
    `<rect class="tab ${tab}" data-select="${n.id}" ${movable} x="${n.x}" y="${n.y + 22}" width="${tw}" height="22" rx="3"/>` +
    `<text class="tabtext" x="${n.x + 8}" y="${n.y + 38}">${esc(title)}</text>` +
    `<rect class="resize" data-resize="${n.id}" x="${n.x + n.w - 10}" y="${n.y + n.h - 10}" width="10" height="10"/></g>`;
}

// A dock shows its name and a type slot. When the player supplies the type,
// the type input sits on the dock and wires internally into the slot.
function renderDock(n, d, f, zoneVis) {
  const sockets = f.sockets[n.id] ?? {};
  const out = f.outlets[n.id]?.[`dock:${d.id}`];
  const vis = zoneVis === 'hidden' ? 'hidden' : visibility(out?.level ?? 0);
  const typeIn = sockets[`type:${d.id}`];
  const name = `${d.name} :`;
  const type = out?.label || '?';
  const nw = textW(name, 13);
  const tw = textW(type) + 14;
  const w = nw + tw + 28 + (typeIn ? 26 : 0);
  const cx = n.x + d.x;
  const left = cx - w / 2;
  const slotX = left + nw + 16;
  let s = '';
  if (vis !== 'hidden') {
    const sel = selection?.node === n.id && selection.dock === d.id ? 'selected' : '';
    s += `<g class="${vis === 'ghost' ? 'ghost' : ''}"><rect class="dock ${sel}" data-dock="${n.id}|${d.id}" x="${left}" y="${n.y - 15}" width="${w}" height="30" rx="3"/>` +
      `<text x="${left + 10}" y="${n.y + 5}">${esc(name)}</text>` +
      `<rect class="slot ${out?.kind ?? ''}" x="${slotX}" y="${n.y - 9}" width="${tw}" height="18" rx="2"/>` +
      `<text class="porttext" x="${slotX + tw / 2}" y="${n.y + 4}" text-anchor="middle">${esc(type)}</text></g>`;
  }
  if (typeIn) {
    const px = slotX + tw + 14;
    const tvis = visibility(typeIn.level);
    if (tvis !== 'hidden') s += `<path class="internal ${tvis === 'ghost' ? 'ghost' : ''}" d="M${px} ${n.y - 7} V${n.y} H${slotX + tw}"/>`;
    s += socketShape(n.id, `type:${d.id}`, px, n.y - 15, typeIn, { label: '', width: 18 });
  }
  s += outletShape(n.id, `dock:${d.id}`, cx, n.y + 23, { ...out, label: '' }, vis);
  if (n.kind === 'lambda') {
    // The gap that feeds the dock; a blueprint's outer wall caps it or lets it through.
    const gx = left + nw / 2 + 8;
    const gy = n.blueprint ? n.y - OUTER.top : n.y - 25;
    const gvis = visibility(sockets[`gap:${d.id}`]?.level ?? 0);
    if (gvis !== 'hidden' && !abstracted(n, `gap:${d.id}`)) s += `<path class="route ${gvis === 'ghost' ? 'ghost' : ''}" d="M${gx} ${gy + 8} V${n.y - 15}"/>`;
    s += socketShape(n.id, `gap:${d.id}`, gx, gy, sockets[`gap:${d.id}`], { label: '' });
  }
  return s;
}

function renderZoneWall(n, f, vis) {
  if (vis === 'hidden') return '';
  let s = '';
  const sockets = f.sockets[n.id] ?? {};
  for (const d of n.docks ?? []) s += renderDock(n, d, f, vis);
  const cx = n.x + n.resultX;
  const bottom = n.y + n.h;
  s += socketShape(n.id, 'result', cx, bottom, sockets.result);
  if (n.kind === 'floor') {
    const rw = Math.max(24, textW(sockets.result?.label ?? '') + 14);
    s += socketShape(n.id, 'resultType', cx + rw / 2 + 50, bottom, sockets.resultType);
  }
  if (n.kind === 'lambda') {
    const g = vis === 'ghost' ? 'ghost' : '';
    if (n.blueprint) {
      // The result is capped by the outer wall; only the function leaves.
      const wall = bottom + OUTER.bottom;
      s += `<g class="${g}"><path class="route" d="M${cx} ${bottom + 8} V${wall - 10}"/>` +
        `<rect class="gate blueprint" x="${cx - 30}" y="${wall - 10}" width="60" height="20" rx="6"/>` +
        `<text class="porttext" x="${cx}" y="${wall + 4}" text-anchor="middle">λ</text></g>`;
      s += outletShape(n.id, 'out', cx, wall + 26, f.outlets[n.id]?.out, vis);
    } else {
      s += `<g class="${g}"><rect class="gate" x="${cx - 36}" y="${bottom + 10}" width="72" height="20" rx="6"/>` +
        `<text class="porttext" x="${cx}" y="${bottom + 24}" text-anchor="middle">in place</text></g>`;
      s += outletShape(n.id, 'out', cx, bottom + 40, f.outlets[n.id]?.out, vis);
    }
  }
  if (f.nodeErrors[n.id]) s += `<text class="nodeerr" x="${n.x + 8}" y="${bottom - 14}">${esc(f.nodeErrors[n.id])}</text>`;
  return s;
}

function renderMatch(n, f, nodes) {
  const vis = visibility(n.level ?? 0);
  boxes.set(n.id, zoneRect(n));
  if (vis === 'hidden') return ['', ''];
  const sel = selection?.node === n.id ? 'selected' : '';
  const cx = n.x + n.w / 2;
  const title = `Match · ${n.family}`;
  const g = vis === 'ghost' ? 'ghost' : '';
  let body = `<g class="${g}" data-node="${n.id}"><rect class="zone match ${sel}" data-select="${n.id}" data-move="${n.id}" x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="3"/>` +
    `<rect class="tab" data-select="${n.id}" data-move="${n.id}" x="${n.x}" y="${n.y + 16}" width="${textW(title, 12) + 18}" height="22" rx="3"/>` +
    `<text class="tabtext" x="${n.x + 8}" y="${n.y + 32}">${esc(title)}</text>` +
    `<rect class="resize" data-resize="${n.id}" x="${n.x + n.w - 10}" y="${n.y + n.h - 10}" width="10" height="10"/>`;
  const arms = [...nodes.values()].filter((a) => a.kind === 'arm' && a.match === n.id);
  for (const a of arms) {
    const ax = a.x + a.w / 2;
    body += `<path class="route" d="M${cx} ${n.y + 46} V${n.y + 56} H${ax} V${a.y}"/>`;
    body += `<path class="route" d="M${a.x + a.resultX} ${a.y + a.h + 8} V${n.y + n.h - 50} H${cx} V${n.y + n.h - 44}"/>`;
  }
  body += '</g>';
  const sockets = f.sockets[n.id] ?? {};
  let top = `<g class="${g}"><rect class="gate" x="${cx - 40}" y="${n.y + 26}" width="80" height="20" rx="6"/><text class="porttext" x="${cx}" y="${n.y + 40}" text-anchor="middle">dispatch</text>` +
    `<rect class="gate" x="${cx - 40}" y="${n.y + n.h - 44}" width="80" height="20" rx="6"/><text class="porttext" x="${cx}" y="${n.y + n.h - 30}" text-anchor="middle">collect</text>` +
    (f.automation[n.id] ? autoMark(cx + 54, n.y + 36, f.automation[n.id], n.id) : '') + '</g>';
  top += socketShape(n.id, 'scrutinee', cx, n.y, sockets.scrutinee);
  const sw = Math.max(24, textW(sockets.scrutinee?.label ?? '') + 14);
  let mx = cx + sw / 2 + 20;
  const motiveW = Math.max(24, textW(sockets.motive?.label ?? '') + 14);
  top += socketShape(n.id, 'motive', mx + motiveW / 2, n.y, sockets.motive);
  mx = cx - sw / 2 - 20;
  for (const p of Object.keys(sockets).filter((q) => q.startsWith('index:')).sort(portOrder).reverse()) {
    const w = Math.max(24, textW(sockets[p].label) + 14);
    top += socketShape(n.id, p, mx - w / 2, n.y, sockets[p]);
    mx -= w + 10;
  }
  top += outletShape(n.id, 'out', cx, n.y + n.h, f.outlets[n.id]?.out, vis);
  if (f.nodeErrors[n.id]) top += `<text class="nodeerr" x="${n.x + 8}" y="${n.y + n.h - 10}">${esc(f.nodeErrors[n.id])}</text>`;
  return [body, top];
}

function wirePath(a, b) {
  const dy = Math.max(30, Math.abs(b.y - a.y) / 2);
  return `M${a.x} ${a.y} C${a.x} ${a.y + dy} ${b.x} ${b.y - dy} ${b.x} ${b.y}`;
}

// Targets close together share one wire that splits near them.
function clusters(items, reach = 240) {
  const groups = items.map((it) => [it]);
  const near = (g, h) => g.some((p) => h.some((q) => Math.hypot(p.b.x - q.b.x, p.b.y - q.b.y) < reach));
  for (let merged = true; merged;) {
    merged = false;
    for (let i = 0; i < groups.length && !merged; i++) {
      for (let j = i + 1; j < groups.length && !merged; j++) {
        if (near(groups[i], groups[j])) { groups[i].push(...groups.splice(j, 1)[0]); merged = true; }
      }
    }
  }
  return groups;
}

function junction(a, group) {
  const x = group.reduce((t, it) => t + it.b.x, 0) / group.length;
  const top = Math.min(...group.map((it) => it.b.y));
  const y = top - 40 > a.y + 30 ? top - 40 : (a.y + top) / 2;
  return { x, y };
}

function renderWires(f0, f) {
  const bundles = new Map();
  const items = [];
  for (const w of f0.wires) {
    const a = ports.get(`${w.from.node}|${w.from.port}`);
    const b = ports.get(`${w.to.node}|${w.to.port}`);
    const level = f.wireLevels[w.id] ?? socketLevel(w.to.node, w.to.port) ?? 0;
    const vis = visibility(level);
    if (!a || !b || vis === 'hidden') continue;
    const item = { w, a, b, vis, kind: f.wireKinds[w.id] ?? (level >= 1 ? 'type' : 'belt'), err: f.wireErrors[w.id] };
    // A faulty wire runs on its own so the fault is plain to see.
    const key = item.err ? w.id : `${w.from.node}|${w.from.port}|${vis}|${item.kind}`;
    if (!bundles.has(key)) bundles.set(key, []);
    bundles.get(key).push(item);
  }
  const stroke = (kind, d) => `<path class="wire rail" d="${d}"/>${kind === 'type' ? '' : `<path class="wire inner" d="${d}"/>`}`;
  let s = '';
  for (const bundle of bundles.values()) {
    for (const group of clusters(bundle)) {
      const { a, vis, kind } = group[0];
      const cls = `${kind} ${vis === 'ghost' ? 'ghost' : ''}`;
      let shared = '';
      let split = null;
      if (group.length > 1) {
        split = junction(a, group);
        shared = wirePath(a, split);
        s += `<g class="${cls}">${stroke(kind, shared)}<circle class="junction" cx="${split.x}" cy="${split.y}" r="4"/></g>`;
      }
      for (const { w, b, err } of group) {
        const d = split ? wirePath(split, b) : wirePath(a, b);
        const sel = selection?.wire === w.id ? 'selected' : '';
        s += `<g class="${cls} ${err ? 'bad' : ''} ${sel}">${stroke(kind, d)}` +
          `<path class="hit" data-wire="${w.id}" d="${shared} ${d}"><title>${esc(err ?? '')}</title></path>` +
          (err ? `<text class="errtext" x="${(a.x + b.x) / 2 + 6}" y="${(a.y + b.y) / 2}">${esc(err)}</text>` : '') + '</g>';
      }
    }
  }
  return s;
}

function depth(n, nodes) {
  let d = 0;
  for (let z = n.kind === 'arm' ? n.match : n.zone; z; z = nodes.get(z)?.kind === 'arm' ? nodes.get(z).match : nodes.get(z)?.zone) d++;
  return d;
}

function render() {
  renderChrome();
  ports = new Map();
  boxes = new Map();
  const f0 = floor();
  if (!f0) {
    svg.setAttribute('width', 800);
    svg.setAttribute('height', 400);
    svg.innerHTML = '<text x="40" y="60">Empty workspace. Type a name and press “New floor”.</text>';
    return;
  }
  const f = analysis.floors[current];
  const nodes = nodeMap();
  const ordered = [...nodes.values()].sort((a, b) => depth(a, nodes) - depth(b, nodes));
  let bodies = '';
  let walls = '';
  let blocks = '';
  for (const n of ordered) {
    if (n.kind === 'match') {
      const [b, t] = renderMatch(n, f, nodes);
      bodies += b;
      walls += t;
    } else if (isZone(n)) {
      const level = n.kind === 'arm' ? nodes.get(n.match)?.level ?? 0 : n.level ?? 0;
      const vis = visibility(level);
      boxes.set(n.id, n.blueprint ? outerRect(n) : zoneRect(n));
      if (vis !== 'hidden') bodies += renderZoneBody(n, vis);
      walls += renderZoneWall(n, f, vis);
    } else {
      blocks += renderBlock(n, f);
    }
  }
  const wires = renderWires(f0, f);
  let maxX = 1000, maxY = 800;
  for (const n of nodes.values()) {
    const box = boxes.get(n.id) ?? { x: n.x, y: n.y, w: n.w ?? 100, h: n.h ?? 40 };
    maxX = Math.max(maxX, box.x + box.w + 200);
    maxY = Math.max(maxY, box.y + box.h + 200);
  }
  svg.setAttribute('width', maxX);
  svg.setAttribute('height', maxY);
  const grid = '<defs><pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse"><path class="gridline" d="M24 0H0V24"/></pattern></defs>' +
    `<rect width="${maxX}" height="${maxY}" fill="url(#grid)" data-background="1"/>`;
  svg.innerHTML = grid + bodies + wires + blocks + walls + '<g id="overlay"></g>';
}

function renderChrome() {
  $('floors').innerHTML = workspace.floors.map((f, i) =>
    `<button class="${i === current ? 'active' : ''}" data-floor="${i}">${esc(f.name)}</button>`).join('');
  $('level-name').textContent = `${LEVEL_NAMES[focus] ?? 'Level'} · ${focus}`;
  $('level-down').disabled = focus === 0;
  const earlier = workspace.floors.slice(0, current).map((f) => f.name);
  const section = (title, items) => `<h3>${title}</h3>` + items.map(([key, label]) =>
    `<button data-palette="${esc(key)}" class="${placing?.key === key ? 'active' : ''}">${esc(label)}</button>`).join('');
  $('palette').innerHTML = floor() ? [
    section('Constants', PRELUDE.map((n) => [`const:${n}`, n])),
    earlier.length ? section('Earlier floors', earlier.map((n) => [`const:${n}`, n])) : '',
    section('Sorts', [['sort:0', 'Prop'], ['sort:1', 'Type']]),
    section('Match', FAMILIES.map((n) => [`match:${n}`, `Match ${n}`])),
    section('Recursion', [['self', 'Self']]),
    section('Functions', [['built', 'Build'], ['lambda', 'λ zone']]),
  ].join('') : '';
  $('board').classList.toggle('placing', !!placing);
  const problems = [];
  if (analysis) {
    const f = analysis.floors[current];
    if (f) {
      problems.push(...f.errors, ...Object.values(f.nodeErrors), ...Object.values(f.wireErrors));
      for (const other of analysis.floors) {
        if (other !== f && (other.errors.length || !other.lean)) problems.push(`Floor ${other.name} does not check yet`);
      }
    }
  }
  $('problems').innerHTML = floor() ? (problems.length ? problems.map((p) => `<li>${esc(p)}</li>`).join('') : '<li class="ok">✓ Floor checks</li>') : '';
  $('lean').firstChild.textContent = analysis?.lean || '';
}

// ---------- interaction ----------

function point(e) {
  const r = svg.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function parsePalette(key) {
  const [kind, arg] = key.split(/:(.*)/s);
  if (kind === 'const') return { kind, name: arg, key };
  if (kind === 'sort') return { kind, sort: Number(arg), key };
  if (kind === 'match') return { kind, family: arg, key };
  return { kind, key };
}

svg.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !floor()) return;
  const p = point(e);
  const t = e.target;
  hint('');
  if (placing) {
    place(placing, p.x, p.y);
    if (!e.shiftKey) placing = null;
    changed();
    return;
  }
  const out = t.closest('[data-out]')?.dataset.out;
  const into = t.closest('[data-in]')?.dataset.in;
  if (out || into) {
    drag = { type: 'wire', out, into, start: ports.get(out ?? into), x: p.x, y: p.y };
    e.preventDefault();
    return;
  }
  const resize = t.dataset.resize;
  if (resize) {
    drag = { type: 'resize', id: resize, last: p };
    return;
  }
  const dock = t.dataset.dock;
  if (dock) {
    const [node, d] = dock.split('|');
    selection = { node, dock: d };
    drag = { type: 'dock', node, dock: d, last: p };
    render();
    return;
  }
  const wire = t.dataset.wire;
  if (wire) {
    selection = { wire };
    render();
    return;
  }
  const move = t.dataset.move;
  const sel = t.dataset.select ?? move;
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
    const s = drag.start ?? { x: drag.x, y: drag.y };
    document.getElementById('overlay').innerHTML = `<path class="drag" d="M${s.x} ${s.y} L${p.x} ${p.y}"/>`;
    return;
  }
  const dx = p.x - drag.last.x, dy = p.y - drag.last.y;
  drag.last = p;
  if (drag.type === 'move') {
    moveBy(drag.id, dx, dy);
    drag.moved = true;
  } else if (drag.type === 'resize') {
    const n = f.nodes.find((m) => m.id === drag.id);
    n.w = Math.max(120, n.w + dx);
    n.h = Math.max(80, n.h + dy);
  } else if (drag.type === 'dock') {
    const n = f.nodes.find((m) => m.id === drag.node);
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
      const [node, port] = d.into.split('|');
      if (toggleAbstract(node, port)) return;
    }
    const out = d.out ?? t?.closest?.('[data-out]')?.dataset.out;
    const into = d.into ?? t?.closest?.('[data-in]')?.dataset.in;
    if (out && into && (d.out ? !d.into : true) && out !== d.into) {
      const [fn, fp] = out.split('|');
      const [tn, tp] = into.split('|');
      addWire({ node: fn, port: fp }, { node: tn, port: tp });
      changed();
    } else {
      render();
    }
    return;
  }
  if (d.type === 'move' && d.moved) {
    const nodes = nodeMap();
    const n = nodes.get(d.id);
    if (n.kind !== 'arm') {
      const box = boxes.get(n.id) ?? { x: n.x, y: n.y, w: 0, h: 0 };
      n.zone = zoneAt(box.x + box.w / 2, box.y + Math.min(box.h / 2, 20), subtree(n.id, nodes));
    }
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
  newFloor(name);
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
$('level-up').onclick = () => { focus++; render(); };
$('level-down').onclick = () => { focus = Math.max(0, focus - 1); render(); };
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
    workspace = upgrade(loaded);
    current = 0;
    selection = null;
    changed();
  } catch (error) {
    hint(`Could not load: ${error.message}`);
  }
  e.target.value = '';
};
$('example').onclick = async () => {
  workspace = upgrade(await (await fetch('examples/induction.json')).json());
  current = 0;
  selection = null;
  changed();
};
$('clear').onclick = () => {
  if (workspace.floors.length && !confirm('Clear the whole workspace?')) return;
  workspace = { version: 2, floors: [] };
  current = 0;
  selection = null;
  changed();
};

// Exposed for inspection in tests and the console; edits go through the UI.
window.provingWithPipes = { get workspace() { return workspace; }, get analysis() { return analysis; }, get selection() { return selection; } };
changed();
