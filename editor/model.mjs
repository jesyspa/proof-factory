// The workspace model: floors of zones, blocks, docks and wires, and the edits
// the editor makes to them. Nothing here checks terms or draws anything.

import { numeral } from '../core/notation.mjs';
import { CONTAINER_ZONES, isContainerZone } from './container-zones.mjs';

export const VERSION = 3;

const ZONE_KINDS = new Set(['floor', 'lambda', 'pi', 'arm', ...Object.keys(CONTAINER_ZONES)]);
export const isZone = (node) => ZONE_KINDS.has(node.kind);
// Zones whose docks get their types from `type:<dock>` sockets the player wires.
export const typedDocks = (node, dockId) => node.kind === 'floor' || node.kind === 'pi' ||
  (node.kind === 'lambda' && abstracted(node, `gap:${dockId}`));

// Blueprint is a toggle on a block or λ zone. These are the inputs it can abstract.
export const canBlueprint = (node) => !isContainerZone(node) && !['floor', 'arm', 'sort', 'pi'].includes(node.kind);
export const abstractable = (node, port) => node.kind === 'lambda' ? port.startsWith('gap:') :
  port === 'fn' || port === 'scrutinee' || port === 'motive' || /^(arg|index):/.test(port);
export const abstracted = (node, port) => !!node.blueprint && Object.hasOwn(node.blueprint.abstract ?? {}, port);

// Default sizes of new zones; after placement, sizes are the player's.
export const SIZES = {
  floor: { w: 960, h: 700 },
  lambda: { w: 240, h: 220 },
  pi: { w: 240, h: 220 },
  map: { w: 240, h: 220 },
  bind: { w: 240, h: 220 },
  match: { w: 560, h: 360 },
  arm: { w: 240, h: 220, gap: 20, top: 70 },
};

export const emptyWorkspace = () => ({ version: VERSION, floors: [] });

export function upgrade(workspace) {
  // A workspace opened in the sandbox keeps whole-graph diagnostics.
  delete workspace.resultOnly;
  const version = workspace.version ?? 1;
  if (version < 2) upgradeBlueprints(workspace);
  // Version 3 takes a Match's family from its scrutinee's type.
  for (const floor of workspace.floors ?? []) {
    for (const n of floor.nodes ?? []) if (n.kind === 'match') delete n.family;
    repair(floor);
  }
  workspace.version = VERSION;
  return workspace;
}

const KINDS = new Set([...ZONE_KINDS, 'match', 'const', 'sort', 'arrow', 'self', 'built']);

// Brings a hand-edited or damaged floor back to a shape the editor can work
// with: a zone chain that ends at the floor (a cycle would hang the layout),
// arms of existing Matches, docks on every zone, and no dangling wires.
// Returns whether anything changed.
export function repair(floor) {
  const before = JSON.stringify(floor);
  floor.nodes = (Array.isArray(floor.nodes) ? floor.nodes : []).filter((n) => n && typeof n.id === 'string' && KINDS.has(n.kind));
  floor.wires = Array.isArray(floor.wires) ? floor.wires : [];
  if (!Number.isInteger(floor.nextId)) floor.nextId = floor.nodes.length + floor.wires.length + 1;
  let root = rootOf(floor);
  if (!root) {
    root = { id: fresh(floor, 'f'), kind: 'floor', x: 20, y: 60, ...SIZES.floor, docks: [], resultX: SIZES.floor.w / 2 };
    floor.nodes.unshift(root);
  }
  floor.nodes = floor.nodes.filter((n) => n.kind !== 'floor' || n === root);
  delete root.zone;
  for (const n of floor.nodes) {
    if (isZone(n) && !Array.isArray(n.docks)) n.docks = [];
    if (isContainerZone(n)) {
      n.docks = n.docks.slice(0, 1);
      if (!n.docks[0]?.id) n.docks = [itemDock(floor)];
      delete n.blueprint;
    }
    for (const key of ['x', 'y', 'w', 'h']) if (key in n && !Number.isFinite(n[key])) n[key] = 0;
  }
  let nodes = nodeMap(floor);
  floor.nodes = floor.nodes.filter((n) => n.kind !== 'arm' || nodes.get(n.match)?.kind === 'match');
  nodes = nodeMap(floor);
  for (const n of floor.nodes) {
    if (n === root || n.kind === 'arm') continue;
    if (!isZone(nodes.get(n.zone) ?? {})) n.zone = root.id;
  }
  // Break cycles: a node whose zone chain does not reach the floor moves onto it.
  for (const n of floor.nodes) {
    const seen = new Set([n.id]);
    for (let z = parentZone(nodes, n); z != null; z = parentZone(nodes, nodes.get(z))) {
      if (z === root.id) break;
      if (seen.has(z)) {
        if (n.kind === 'arm') nodes.get(n.match).zone = root.id;
        else n.zone = root.id;
        break;
      }
      seen.add(z);
    }
  }
  const port = (p) => p && nodes.has(p.node) && typeof p.port === 'string';
  const taken = new Set();
  floor.wires = floor.wires.filter((w) => {
    if (!w || !port(w.from) || !port(w.to)) return false;
    const key = `${w.to.node}/${w.to.port}`;
    if (taken.has(key)) return false;
    taken.add(key);
    return true;
  });
  return JSON.stringify(floor) !== before;
}

// Version 1 blueprints were zones; a zone around a single block with capped docks
// becomes that block blueprinted, and any other becomes a blueprinted λ zone.
function upgradeBlueprints(workspace) {
  for (const floor of workspace.floors ?? []) {
    for (const zone of floor.nodes.filter((n) => n.kind === 'blueprint')) {
      const inside = floor.nodes.filter((n) => n.zone === zone.id);
      const block = inside.length === 1 && !isZone(inside[0]) ? inside[0] : null;
      if (block && zone.docks.every((d) => d.cap?.node === block.id)) {
        block.blueprint = { abstract: Object.fromEntries(zone.docks.map((d) => [d.cap.port, d.name])) };
        block.zone = zone.zone;
        floor.wires = floor.wires.filter((w) => !(w.from.node === zone.id && w.from.port.startsWith('dock:')) && w.to.node !== zone.id);
        for (const w of floor.wires) if (w.from.node === zone.id && w.from.port === 'out') w.from = { node: block.id, port: 'out' };
        floor.nodes = floor.nodes.filter((n) => n !== zone);
      } else {
        zone.kind = 'lambda';
        zone.blueprint = { abstract: Object.fromEntries(zone.docks.map((d) => [`gap:${d.id}`, d.name])) };
        for (const d of zone.docks) delete d.cap;
      }
    }
  }
}

// ---------- scopes ----------

export const nodeMap = (floor) => new Map(floor.nodes.map((n) => [n.id, n]));
export const rootOf = (floor) => floor.nodes.find((n) => n.kind === 'floor');

export function parentZone(nodes, node) {
  if (node.kind === 'arm') return nodes.get(node.match)?.zone ?? null;
  return node.zone ?? null;
}

// The zone in which a port's value is visible, or which a socket reads from.
export function outletScope(node, port) {
  return port.startsWith('dock:') ? node.id : node.zone;
}
export function socketScope(node, port) {
  if (isZone(node) && !port.startsWith('gap:')) return node.id;
  return node.zone;
}

export function withinScope(nodes, inner, outer) {
  return zonesBetween(nodes, inner, outer) !== null;
}

// The zones a value enters on its way from scope `outer` into scope `inner`,
// outermost first, or null when `inner` is not inside `outer`.
export function zonesBetween(nodes, inner, outer) {
  const path = [];
  for (let z = inner; z != null; z = parentZone(nodes, nodes.get(z) ?? {})) {
    if (z === outer) return path.reverse();
    path.push(z);
  }
  return null;
}

export function depth(nodes, node) {
  let d = 0;
  for (let z = parentZone(nodes, node); z != null; z = parentZone(nodes, nodes.get(z) ?? {})) d++;
  return d;
}

// A node with everything inside it: zone contents and a Match's arms.
export function subtree(floor, id) {
  const ids = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const n of floor.nodes) {
      if (ids.has(n.id)) continue;
      if ((n.kind === 'arm' && ids.has(n.match)) || ids.has(n.zone)) { ids.add(n.id); grew = true; }
    }
  }
  return ids;
}

// The innermost zone containing a point. A level's statement zones are
// locked and take no new blocks, so a block placed under one of them stays
// on the floor. sizes, the drawn sizes by id (scene.mjs), overrides the
// stored ones: a zone drawn larger to fit its contents takes blocks placed
// anywhere it is drawn.
export function zoneAt(floor, x, y, exclude = new Set(), sizes = new Map()) {
  let best = null;
  for (const n of floor.nodes) {
    if (!isZone(n) || n.locked || exclude.has(n.id)) continue;
    const { w, h } = sizes.get(n.id) ?? n;
    if (x >= n.x && x <= n.x + w && y >= n.y && y <= n.y + h && (!best || w * h < best.area)) best = { id: n.id, area: w * h };
  }
  return best?.id ?? rootOf(floor)?.id;
}

// ---------- names ----------

export function letters(used, order = 'xyzabcdefghpqrstuvw') {
  for (const c of order) if (!used.has(c)) return c;
  return `x${used.size}`;
}

// Binder names already in use on a floor, so a new one shadows nothing.
export function usedNames(floor) {
  const used = new Set();
  for (const n of floor.nodes) {
    for (const d of n.docks ?? []) used.add(d.name);
    for (const name of Object.values(n.blueprint?.abstract ?? {})) used.add(name);
  }
  return used;
}

// ---------- edits ----------

export const fresh = (floor, prefix) => `${prefix}${floor.nextId++}`;

export function addFloor(workspace, name) {
  const root = { id: 'f1', kind: 'floor', x: 20, y: 60, ...SIZES.floor, docks: [], resultX: SIZES.floor.w / 2 };
  const floor = { name, nextId: 2, wires: [], nodes: [root] };
  workspace.floors.push(floor);
  return floor;
}

// Earlier floors are available as constants only on the floors that follow them.
export function renameFloor(workspace, index, name) {
  const floor = workspace.floors[index];
  for (const later of workspace.floors.slice(index + 1)) {
    for (const node of later.nodes) {
      if (node.kind === 'const' && node.name === floor.name) node.name = name;
    }
  }
  floor.name = name;
}

const itemDock = (floor) => ({ id: fresh(floor, 'd'), name: letters(usedNames(floor)), x: 120 });

// template: { kind, name?, sort? }. Returns the new node.
export function placeNode(floor, template, x, y, level = 0, zone = zoneAt(floor, x, y)) {
  const node = { id: fresh(floor, template.kind[0]), kind: template.kind, zone, level, x: Math.round(x), y: Math.round(y) };
  if (template.kind === 'const') node.name = template.name;
  if (template.kind === 'sort') node.sort = template.sort;
  if (template.kind === 'lambda' || template.kind === 'pi' || isContainerZone(node)) {
    const size = SIZES[template.kind];
    Object.assign(node, { ...size, docks: isContainerZone(node) ? [itemDock(floor)] : [], resultX: size.w / 2 });
  }
  if (template.kind === 'match') Object.assign(node, { w: SIZES.match.w, h: SIZES.match.h });
  // A λ zone placed as a blueprint is a function: new parameters are abstracted.
  if (template.kind === 'lambda' && template.blueprint) node.blueprint = { abstract: {} };
  floor.nodes.push(node);
  return node;
}

export function placePaletteNode(floor, template, x, y, level, zone) {
  const node = placeNode(floor, template, x, y, level, zone);
  // Keep the initial input’s vertical feed to the right of the header controls.
  if (node.kind === 'lambda') addDock(floor, node.id, '', 174);
  return node;
}

// Gives each Match an arm per constructor of its scrutinee's family, once
// the analysis knows that family. matches: { [id]: { family, ctors: [{ name, fields }] } }.
export function syncArms(floor, matches) {
  let changed = false;
  const A = SIZES.arm;
  for (const m of floor.nodes.filter((n) => n.kind === 'match')) {
    const info = matches[m.id];
    if (!info) continue;
    const arms = () => floor.nodes.filter((n) => n.kind === 'arm' && n.match === m.id);
    for (const ctor of info.ctors) {
      if (arms().some((a) => a.ctor === ctor.name)) continue;
      const i = arms().length;
      const used = usedNames(floor);
      const docks = ctor.fields.map((hint, k) => {
        const name = hint && hint !== 'unused' && !used.has(hint) ? hint : letters(used, 'kjixyzabcdefgh');
        used.add(name);
        return { id: fresh(floor, 'd'), name, x: Math.round((A.w / (ctor.fields.length + 1)) * (k + 1)) };
      });
      floor.nodes.push({ id: fresh(floor, 'a'), kind: 'arm', match: m.id, ctor: ctor.name,
        x: m.x + A.gap + i * (A.w + A.gap), y: m.y + A.top, w: A.w, h: A.h, docks, resultX: A.w / 2 });
      m.w = Math.max(m.w, (i + 1) * (A.w + A.gap) + A.gap);
      m.h = Math.max(m.h, A.top + A.h + A.top);
      changed = true;
    }
  }
  return changed;
}

// A level fixes its statement: locked nodes and wires cannot change, and a
// locked node takes no new wires, except the floor's result.
function wireRefusal(floor, to) {
  const node = floor.nodes.find((n) => n.id === to.node);
  if (floor.wires.some((w) => w.locked && w.to.node === to.node && w.to.port === to.port)) return 'This wire is part of the statement';
  if (node?.locked && !(node.kind === 'floor' && to.port === 'result')) return 'The statement is fixed';
  return undefined;
}

// Returns the new wire, or a reason when the edit is refused.
export function addWire(floor, from, to) {
  const refused = wireRefusal(floor, to);
  if (refused) return refused;
  floor.wires = floor.wires.filter((w) => !(w.to.node === to.node && w.to.port === to.port));
  const wire = { id: fresh(floor, 'w'), from, to };
  floor.wires.push(wire);
  return wire;
}

export const wireDeleteRefusal = (wire) => !wire ? 'No such wire' : wire.locked ? 'This wire is part of the statement' : undefined;

export function deleteWire(floor, id) {
  const refused = wireDeleteRefusal(floor.wires.find((w) => w.id === id));
  if (refused) return refused;
  floor.wires = floor.wires.filter((w) => w.id !== id);
  return undefined;
}

export function dockDeleteRefusal(zone, dockId) {
  if (!zone?.docks?.some((d) => d.id === dockId)) return 'No such input';
  if (zone.locked) return 'The statement is fixed';
  if (zone.kind === 'arm') return 'Arm inputs are the constructor fields and cannot be removed';
  if (isContainerZone(zone)) return 'The item input cannot be removed';
}

export function deleteDock(floor, zoneId, dockId) {
  const zone = floor.nodes.find((n) => n.id === zoneId);
  const refused = dockDeleteRefusal(zone, dockId);
  if (refused) return refused;
  zone.docks = zone.docks.filter((x) => x.id !== dockId);
  if (zone.blueprint) delete zone.blueprint.abstract[`gap:${dockId}`];
  const ports = new Set([`dock:${dockId}`, `type:${dockId}`, `gap:${dockId}`]);
  floor.wires = floor.wires.filter((w) => !(w.from.node === zone.id && ports.has(w.from.port)) && !(w.to.node === zone.id && ports.has(w.to.port)));
  return undefined;
}

// matches is the analysis' view of each Match's family; an arm can only be
// deleted once its constructor no longer belongs to it.
export function nodeDeleteRefusal(node, matches = {}) {
  if (!node) return 'No such block';
  if (node.locked) return 'The statement is fixed';
  if (node.kind === 'floor') return 'Use “Delete machine” to remove the whole machine';
  if (node.kind === 'arm' && matches[node.match]?.ctors.some((c) => c.name === node.ctor)) return 'Delete the Match to remove its arms';
}

export function deleteNode(floor, id, matches = {}) {
  const refused = nodeDeleteRefusal(floor.nodes.find((n) => n.id === id), matches);
  if (refused) return refused;
  const ids = subtree(floor, id);
  floor.nodes = floor.nodes.filter((n) => !ids.has(n.id));
  floor.wires = floor.wires.filter((w) => !ids.has(w.from.node) && !ids.has(w.to.node));
  return undefined;
}

export const canAddDock = (zone) => !!zone && !zone.locked && ['floor', 'lambda', 'pi'].includes(zone.kind);

export function addDock(floor, zoneId, name, x) {
  const zone = floor.nodes.find((n) => n.id === zoneId);
  if (!canAddDock(zone)) return undefined;
  const d = { id: fresh(floor, 'd'), name: name || letters(new Set(zone.docks.map((q) => q.name))), x: Math.round(x) };
  // The zone widens for a dock past its right edge rather than stack it on the last one.
  zone.w = Math.max(zone.w, d.x + 70);
  zone.docks.push(d);
  // A blueprinted zone abstracts a new, unwired input by default.
  if (zone.blueprint) zone.blueprint.abstract[`gap:${d.id}`] = d.name;
  return d;
}

export const canRenameDock = (zone) => !!zone && !zone.locked && (isContainerZone(zone) || ['floor', 'lambda', 'pi'].includes(zone.kind));

export function renameDock(floor, id, dockId, name) {
  const zone = floor.nodes.find((n) => n.id === id);
  if (!canRenameDock(zone)) return;
  const dock = zone.docks.find((d) => d.id === dockId);
  if (!dock) return;
  dock.name = name;
  const abstract = zone.blueprint?.abstract;
  const gap = `gap:${dockId}`;
  if (abstract && Object.hasOwn(abstract, gap)) abstract[gap] = name;
}

const isWired = (floor, node, port) => floor.wires.some((w) => w.to.node === node && w.to.port === port);

function abstractName(floor, node, port) {
  if (node.kind === 'lambda') return node.docks.find((d) => `gap:${d.id}` === port)?.name ?? 'x';
  return letters(usedNames(floor));
}

// Blueprint toggles on a block or λ zone. Turning it on abstracts every
// unwired input the player supplies: not an implicit input, a Match index or
// an input the checker already fills in. sockets is the analysis' record of
// the node's sockets.
export function toggleBlueprint(floor, id, sockets = {}) {
  const node = floor.nodes.find((n) => n.id === id);
  if (!node || node.locked || !canBlueprint(node)) return false;
  if (node.blueprint) {
    delete node.blueprint;
    return true;
  }
  const inputs = node.kind === 'lambda' ? node.docks.map((d) => `gap:${d.id}`)
    : Object.keys(sockets).filter((p) => abstractable(node, p)).sort(portOrder);
  node.blueprint = { abstract: {} };
  for (const port of inputs) {
    if (!isWired(floor, node.id, port) && !sockets[port]?.forced && !sockets[port]?.implicit && !port.startsWith('index:')) node.blueprint.abstract[port] = abstractName(floor, node, port);
  }
  return true;
}

export function toggleAbstract(floor, id, port) {
  const node = floor.nodes.find((n) => n.id === id);
  if (!node?.blueprint || node.locked || !abstractable(node, port)) return false;
  const abs = node.blueprint.abstract;
  if (Object.hasOwn(abs, port)) delete abs[port];
  else abs[port] = abstractName(floor, node, port);
  return true;
}

// Build is application: a Build block takes the function on (nodeId, port).
// Returns the Build block, or a reason when the edit is refused: a level's
// statement zones take no new blocks, as zoneAt keeps placed blocks out of them.
// zone defaults to the zone the function comes from.
export function build(floor, nodeId, port, x, y, level, zone = undefined) {
  const node = floor.nodes.find((n) => n.id === nodeId);
  if (!node) return 'No such block';
  zone ??= port.startsWith('dock:') ? node.id : node.zone;
  const z = floor.nodes.find((n) => n.id === zone);
  if (z?.locked && z.kind !== 'floor') return 'The statement is fixed';
  const b = { id: fresh(floor, 'b'), kind: 'built', zone, level, x: Math.round(x), y: Math.round(y) };
  floor.nodes.push(b);
  addWire(floor, { node: nodeId, port }, { node: b.id, port: 'fn' });
  return b;
}

// Reducing a Build's arity must not hide a wire or a blueprint binder.
export function canSetBuildArity(floor, node, count, total) {
  if (node.kind !== 'built' || node.locked || !Number.isInteger(count) || count < 1 || count > total) return false;
  const removed = (port) => port.startsWith('arg:') && Number(port.slice(4)) >= count;
  return !floor.wires.some((w) => w.to.node === node.id && removed(w.to.port)) &&
    !Object.keys(node.blueprint?.abstract ?? {}).some(removed);
}

export function setBuildArity(floor, node, count, total) {
  if (!canSetBuildArity(floor, node, count, total)) return false;
  if (count === total) delete node.applyCount;
  else node.applyCount = count;
  return true;
}

// A number block is a numeral constant; stepping it keeps its wires, which
// still carry a Nat.
export function canStepNumber(node, delta) {
  return node.kind === 'const' && !node.locked && numeral(node.name) && Number(node.name) + delta >= 0;
}

export function stepNumber(node, delta) {
  if (!canStepNumber(node, delta)) return false;
  node.name = String(Number(node.name) + delta);
  return true;
}

export function moveBy(floor, id, dx, dy) {
  const nodes = nodeMap(floor);
  for (const n of subtree(floor, id)) {
    const m = nodes.get(n);
    m.x += dx;
    m.y += dy;
  }
}

// Commit a geometry-only edit. The statement and the wiring graph are fixed.
export function applyLayout(floor, layout) {
  const nodes = nodeMap(floor);
  let changed = false;
  for (const position of layout) {
    const n = nodes.get(position.id);
    if (!n || n.locked) continue;
    for (const key of ['x', 'y', 'w', 'h', 'resultX', 'compactArms']) {
      if (key in position && n[key] !== position[key]) {
        n[key] = position[key];
        changed = true;
      }
    }
    const docks = new Map((position.docks ?? []).map(({ id, x }) => [id, x]));
    for (const d of n.docks ?? []) {
      if (docks.has(d.id) && d.x !== docks.get(d.id)) {
        d.x = docks.get(d.id);
        changed = true;
      }
    }
  }
  return changed;
}

// Reparents a moved node into the zone under the given point.
export function settle(floor, id, x, y, sizes = undefined) {
  const node = floor.nodes.find((n) => n.id === id);
  if (node && !node.locked && node.kind !== 'arm' && node.kind !== 'floor') node.zone = zoneAt(floor, x, y, subtree(floor, id), sizes);
}

export function portOrder(a, b) {
  const rank = (p) => {
    if (p === 'fn') return -2;
    if (p === 'scrutinee') return -1;
    if (p === 'motive') return 1000;
    if (p.startsWith('index:')) return 500 + Number(p.slice(6));
    return Number(p.split(':')[1] ?? 0);
  };
  return rank(a) - rank(b);
}
