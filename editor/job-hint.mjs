import { isContainerZone } from './container-zones.mjs';
import { abstracted, addDock, addWire, fresh, nodeMap, rootOf, usedNames, letters } from './model.mjs';

export const portKey = ({ node, port }) => `${node}|${port}`;
const parent = (n) => n.match ?? n.zone;

// Dock identities are local to a floor; their positions in the parameter list
// are stable across renames and automatic Match arm creation.
function translatePort(port, from, to) {
  const [kind, id] = port.split(':');
  if (!['dock', 'type', 'gap'].includes(kind)) return port;
  const d = to.docks?.[from.docks?.findIndex((d) => d.id === id)];
  return d && `${kind}:${d.id}`;
}

// A source-level `fun` can describe a partial application on jobs that
// provide Blueprint but no λ tool. Use the same board shape players can make.
export function blockBlueprintReference(floor, start) {
  // Keep the zone form when it is already part of the authored start.
  const kept = start?.nodes.some((n) => !n.locked && n.kind === 'lambda')
    ? correspondence(start, floor, nodeMap(start))?.mapped : undefined;
  for (const zone of floor.nodes.filter((n) => !n.locked && n.kind === 'lambda' && n.docks.length === 1)) {
    if (kept?.has(zone.id)) continue;
    const [dock] = zone.docks;
    if (!abstracted(zone, `gap:${dock.id}`)) continue;
    const inside = floor.nodes.filter((n) => n.zone === zone.id);
    if (inside.some((n) => n.kind !== 'const' && n.kind !== 'built')) continue;
    const incoming = floor.wires.filter((w) => w.to.node === zone.id);
    if (incoming.length !== 1 || incoming[0].to.port !== 'result' || incoming[0].from.port !== 'out') continue;
    const block = inside.find((n) => n.id === incoming[0].from.node);
    if (block?.kind !== 'const' || block.blueprint) continue;
    const outgoing = floor.wires.filter((w) => w.from.node === zone.id);
    const binders = outgoing.filter((w) => w.from.port !== 'out');
    const input = binders[0];
    if (binders.length !== 1 || input.from.port !== `dock:${dock.id}` || input.to.node !== block.id || !input.to.port.startsWith('arg:')) continue;
    if (floor.wires.some((w) => w.from.node === block.id && w !== incoming[0])) continue;
    block.blueprint = { abstract: { [input.to.port]: dock.name } };
    for (const n of inside) n.zone = zone.zone;
    floor.nodes = floor.nodes.filter((n) => n !== zone);
    floor.wires = floor.wires.filter((w) => w !== input && w !== incoming[0]).map((w) =>
      w.from.node === zone.id ? { ...w, from: { node: block.id, port: 'out' } } : w);
  }
  return floor;
}

const caps = (n) => Object.keys(n.blueprint?.abstract ?? {}).sort();
function samePart(n, r) {
  return n.kind === r.kind && n.name === r.name && n.sort === r.sort && n.ctor === r.ctor &&
    (n.kind === 'lambda' ? n.docks.length <= r.docks.length : n.docks?.length === r.docks?.length) &&
    (n.applyCount == null || n.applyCount === r.applyCount) &&
    (n.kind === 'lambda' || !n.blueprint || (r.blueprint && caps(n).join() === caps(r).join()));
}

// Embed the player's partial graph, without looking at coordinates. Wires
// disambiguate identical blocks. Stop rather than guessing on a large search.
function correspondence(floor, ref, starter) {
  const live = nodeMap(floor), target = nodeMap(ref);
  const parts = floor.nodes.filter((n) => !n.locked);
  const mapping = new Map(floor.nodes.filter((n) => n.locked).map((n) => [n.id, n.id]));
  const used = new Set(mapping.values());
  const wires = floor.wires.filter((w) => !w.locked);
  // Some jobs give players parts to move into an arm or λ zone. An untouched,
  // disconnected part at its delivery spot does not commit them to a path.
  const loose = new Set(parts.filter((n) => {
    const s = starter.get(n.id);
    return s && samePart(n, s) && samePart(s, n) && !!s.blueprint === !!n.blueprint && caps(s).join() === caps(n).join() &&
      s.zone === n.zone && s.x === n.x && s.y === n.y &&
      !wires.some(({ from, to }) => from.node === n.id || to.node === n.id) && !parts.some((p) => parent(p) === n.id);
  }).map((n) => n.id));
  const into = new Map(ref.wires.map((w) => [portKey(w.to), w.from]));
  const candidates = new Map(parts.map((n) => [n.id, ref.nodes.filter((r) => !r.locked && samePart(n, r))]));
  const mapEnd = ({ node, port }) => ({ node: mapping.get(node), port: translatePort(port, live.get(node), target.get(mapping.get(node))) });
  const consistent = () => wires.every(({ from, to }) => {
    if (!mapping.has(from.node) || !mapping.has(to.node)) return true;
    const expected = into.get(portKey(mapEnd(to)));
    return expected && portKey(expected) === portKey(mapEnd(from));
  });
  let budget = 2000;
  function search(left) {
    if (!left.length) return consistent();
    if (--budget < 0) return false;
    // Parents must already be mapped; among ready parts try constrained ones first.
    const ready = left.filter((n) => mapping.has(parent(n))).map((n) => [n, candidates.get(n.id)
      .filter((r) => parent(r) === mapping.get(parent(n)) && !used.has(r.id))]);
    ready.sort(([n, a], [p, b]) => Number(loose.has(n.id)) - Number(loose.has(p.id)) || a.length - b.length);
    if (!ready.length) return false;
    const [n, options] = ready[0];
    const rest = left.filter((p) => p !== n);
    for (const r of options) {
      mapping.set(n.id, r.id);
      used.add(r.id);
      if (consistent() && search(rest)) return true;
      mapping.delete(n.id);
      used.delete(r.id);
    }
    return loose.has(n.id) && search(rest);
  }
  if (search(parts)) return { mapped: new Map([...mapping].map(([n, r]) => [r, live.get(n)])),
    spare: parts.filter((n) => loose.has(n.id) && !mapping.has(n.id)) };
}

export function nextJobHint(floor, ref, analysis, starter = new Map()) {
  const root = rootOf(floor);
  const output = { kind: 'output', to: { node: root.id, port: 'result' } };
  const match = correspondence(floor, ref, starter);
  if (!match) {
    // The checker knows what the player's own graph still needs. Follow one
    // of its open inputs without replacing a wire or guessing a new block.
    const occupied = new Set(floor.wires.map((w) => portKey(w.to)));
    const gap = analysis.missing.find(({ node, port, advice }) =>
      !advice && !occupied.has(portKey({ node, port })));
    return gap && portKey(gap) !== portKey(output.to)
      ? { kind: 'socket', to: { node: gap.node, port: gap.port } } : output;
  }
  const { mapped, spare } = match;
  const nodes = nodeMap(ref);
  const into = new Map(floor.wires.map((w) => [portKey(w.to), w]));
  const end = ({ node, port }) => ({ node: mapped.get(node).id, port: translatePort(port, nodes.get(node), mapped.get(node)) });
  const incoming = new Map();
  for (const w of ref.wires.filter((w) => !w.locked)) {
    if (!incoming.has(w.to.node)) incoming.set(w.to.node, []);
    incoming.get(w.to.node).push(w);
  }
  const visited = new Set();
  function scaffold(id) {
    const r = nodes.get(id), n = mapped.get(id);
    if (!n) return r.kind === 'arm' ? output : { kind: 'block', ref: r, zone: mapped.get(r.zone).id,
      reuse: spare.find((p) => samePart(p, r))?.id };
    if (r.kind === 'lambda' && n.docks.length < r.docks.length) return { kind: 'dock', ref: r, node: n.id };
    const switchZone = r.kind === 'lambda' && (!!r.blueprint !== !!n.blueprint ||
      caps(r).map((p) => translatePort(p, r, n)).sort().join() !== caps(n).join());
    if (switchZone || (r.kind !== 'const' && r.blueprint && !n.blueprint)) return { kind: 'blueprint', ref: r, node: n.id };
  }
  function follow({ from, to }) {
    const id = from.node;
    const lambda = from.port === 'out' && nodes.get(id).kind === 'lambda';
    const step = from.port === 'out' && (lambda ? scaffold(id) : visit(id));
    if (step) return step;
    if (!mapped.has(id)) return output;
    const source = end(from), dest = end(to);
    const socket = analysis.sockets[dest.node]?.[dest.port];
    // Imported terms can make some inferred inputs explicit.
    if (!into.has(portKey(dest)) && !(socket?.forced && !socket.missing)) return { kind: 'wire', from: source, to: dest };
    // A λ zone learns its parameter types from the socket it feeds.
    if (lambda) return visit(id);
  }
  function visit(id) {
    if (visited.has(id) || nodes.get(id).locked) return;
    visited.add(id);
    const step = scaffold(id);
    if (step) return step;
    const r = nodes.get(id);
    const inputs = incoming.get(id) ?? [];
    // Build needs its function first; a Map or Bind needs its container first.
    const first = (w) => w.to.port === 'fn' || (isContainerZone(r) && w.to.port.startsWith('gap:'));
    for (const w of [...inputs.filter(first), ...inputs.filter((w) => !first(w))]) {
      const step = follow(w);
      if (step) return step;
    }
    if (r.kind === 'const' && r.blueprint && !mapped.get(id).blueprint) return { kind: 'blueprint', ref: r, node: mapped.get(id).id };
    if (r.kind === 'match') {
      for (const arm of ref.nodes.filter((a) => a.match === id)) {
        const step = visit(arm.id);
        if (step) return step;
      }
    }
  }
  // Start at the delivered value; the locked root still has one editable socket.
  const result = incoming.get(rootOf(ref).id)?.find((w) => w.to.port === 'result');
  return (result && follow(result)) || output;
}

function copyBlueprint(floor, ref, node) {
  const used = usedNames(floor);
  node.blueprint = { abstract: {} };
  for (const port of caps(ref)) {
    const p = translatePort(port, ref, node);
    const dock = node.docks?.find((d) => p === `gap:${d.id}`);
    const name = dock?.name ?? letters(used);
    used.add(name);
    node.blueprint.abstract[p] = name;
  }
}

export function applyJobHint(floor, step, position) {
  if (step.kind === 'wire') {
    // Even an editable wire is the player's work, not ours to replace.
    if (!floor.wires.some((w) => portKey(w.to) === portKey(step.to))) addWire(floor, step.from, step.to);
  } else if (step.kind === 'dock') {
    const node = nodeMap(floor).get(step.node);
    const used = usedNames(floor);
    const { name, id } = step.ref.docks[node.docks.length];
    const dock = addDock(floor, node.id, used.has(name) ? letters(used) : name, (node.docks.at(-1)?.x ?? 44) + 130);
    if (node.blueprint && !abstracted(step.ref, `gap:${id}`)) delete node.blueprint.abstract[`gap:${dock.id}`];
  } else if (step.kind === 'blueprint') {
    const node = nodeMap(floor).get(step.node);
    const { ref } = step;
    if (node.kind === 'lambda') {
      // A cap swaps an exterior argument socket for an interior type socket.
      // Do not hide either kind of socket while a player's wire uses it.
      const hidesWire = floor.wires.some(({ to }) => to.node === node.id && node.docks.some(({ id }) => {
        const gap = `gap:${id}`;
        return abstracted(ref, translatePort(gap, node, ref)) ? to.port === gap : to.port === `type:${id}`;
      }));
      if (hidesWire) return;
      if (ref.blueprint) copyBlueprint(floor, ref, node);
      else delete node.blueprint;
    } else if (!node.blueprint && !floor.wires.some((w) => w.to.node === node.id && abstracted(ref, translatePort(w.to.port, node, ref)))) {
      copyBlueprint(floor, ref, node);
    }
  } else if (step.kind === 'block') {
    const { ref, zone, reuse } = step;
    if (reuse) {
      const node = nodeMap(floor).get(reuse);
      Object.assign(node, position, { zone, level: ref.level });
      return node;
    }
    const node = { ...ref, ...position, id: fresh(floor, ref.kind[0]), zone };
    delete node.blueprint;
    if (ref.docks) {
      const used = usedNames(floor);
      node.docks = ref.docks.map((d) => {
        const name = used.has(d.name) ? letters(used) : d.name;
        used.add(name);
        return { ...d, name, id: fresh(floor, 'd') };
      });
    }
    if (ref.kind !== 'const' && ref.blueprint) copyBlueprint(floor, ref, node);
    floor.nodes.push(node);
    return node;
  }
}
