// Turns core terms into a floor: blocks, zones and wires, laid out as trees
// with values above their arguments' consumers and type trees to the left
// of the side sockets they feed. A term may contain holes,
// `{ tag: 'hole' }`, which stay unwired for the checker to fill in.
//
//   importFloor({ name, docks: [{ v, name, type }], resultType, body? }, { arity, locked })
//
// arity(name) is a constant's number of Π binders. With `locked`, every
// node and wire of the statement (the docks' types and the result type)
// is marked locked, so a level can fix it.
import { occurs, spine } from '../core/terms.mjs';
import { containerArgs, hasValueGaps } from './container-zones.mjs';
import { SIZES } from './model.mjs';

// The room the layout leaves for blocks and walls. Positions are model data,
// independent of the theme; a theme that draws larger grows zones to fit.
const M = {
  textW: (s, size = 11) => String(s).length * size * 0.62,
  block: { h: 38, minW: 72, labelSize: 13 },
  zone: { header: 40, bottom: 28 },
  outer: { side: 14, top: 30, bottom: 30 },
};

const GAP = { x: 40, y: 70, pad: 30 };

const isHole = (t) => t.tag === 'hole';

export function importFloor(def, { arity, locked = false, zones = {}, detached = false, starter = false }) {
  const nodes = [];
  const wires = [];
  let nextId = 1;
  const id = (prefix) => `${prefix}${nextId++}`;
  let lock = locked;
  const mark = (x) => (lock ? { ...x, locked: true } : x);
  const wire = (from, node, port) => {
    if (from) wires.push(mark({ id: id('w'), from, to: { node, port } }));
  };

  const root = mark({ id: id('f'), kind: 'floor', x: 20, y: 60, w: 0, h: 0, docks: [], resultX: 0 });
  nodes.push(root);
  const scope = new Map();

  // A layout tree: { node?, w, h, children, place(x, y) }. Children are the
  // trees of the values wired into the node, laid out in a row above it.
  const leaf = { w: 0, h: 0, children: [] };

  // Emits a term into a zone. Returns the outlet carrying its value (null for
  // a hole) and the layout tree of the blocks it made.
  function emit(term, zone, level) {
    if (isHole(term)) return { src: null, tree: null };
    if (term.tag === 'var') {
      const src = scope.get(term);
      if (!src) throw new Error(`Unbound variable ${term.hint}`);
      return { src, tree: null };
    }
    if (term.tag === 'sort') return block({ kind: 'sort', sort: term.level }, zone, level, [], ['Prop', 'Type'][term.level] ?? 'Type 1');
    if (term.tag === 'pi' && !occurs(term.v, term.body)) return block({ kind: 'arrow' }, zone, level, [['arg:0', term.domain], ['arg:1', term.body]], '→');
    if (term.tag === 'pi' || term.tag === 'lam') return binderZone(term, zone, level);
    if (term.tag === 'match') return matchZone(term, zone, level);
    if (term.tag === 'self') return block({ kind: 'self' }, zone, level, term.args.map((a, i) => [`arg:${i}`, a]), 'Self');
    const [head, args] = spine(term);
    // A λ applied to arguments is a λ zone used in place.
    if (head.tag === 'lam') return binderZone(head, zone, level, args);
    if (head.tag === 'const') {
      if (!lock && args.length === 4 && args.slice(0, 2).every(isHole)) {
        for (const [kind, entries] of Object.entries(zones)) {
          const op = entries.find((op) => op.name === head.name);
          if (!op) continue;
          const [container, fn] = containerArgs(op.first, ...args.slice(2));
          if (fn.tag === 'lam' && isHole(fn.domain)) return containerZone(kind, container, fn, zone, level);
        }
      }
      const n = arity(head.name);
      if (n === undefined) throw new Error(`Unknown constant ${head.name}`);
      const own = args.slice(0, n);
      const made = block({ kind: 'const', name: head.name }, zone, level, own.map((a, i) => [`arg:${i}`, a]), head.name);
      // Missing arguments are abstracted: partial application is a blueprint.
      if (own.length < n) {
        made.node.blueprint = { abstract: {} };
        for (let i = own.length; i < n; i++) made.node.blueprint.abstract[`arg:${i}`] = `x${i}`;
      }
      return args.length > n ? applyBuild(made, args.slice(n), zone, level) : made;
    }
    const fn = emit(head, zone, level);
    return applyBuild(fn, args, zone, level);
  }

  function applyBuild(fn, args, zone, level) {
    const made = block({ kind: 'built', applyCount: args.length }, zone, level, args.map((a, i) => [`arg:${i}`, a]), 'Build');
    wire(fn.src, made.node.id, 'fn');
    if (fn.tree) made.tree.children.unshift(fn.tree);
    return made;
  }

  // A block in a zone, with its inputs wired from the given terms.
  function block(fields, zone, level, inputs, label) {
    const node = mark({ id: id(fields.kind[0]), ...fields, zone: zone.id, level, x: 0, y: 0 });
    nodes.push(node);
    const children = [];
    for (const [port, term] of inputs) {
      const { src, tree } = emit(term, zone, level);
      wire(src, node.id, port);
      if (tree) children.push(tree);
    }
    const w = Math.max(M.block.minW, M.textW(label, M.block.labelSize) + 40, inputs.length * 34 + 20);
    const tree = column(children, w, M.block.h, (x, y) => { node.x = Math.round(x); node.y = Math.round(y); });
    return { src: { node: node.id, port: 'out' }, tree, node };
  }

  // A box of the given size with the children's trees in a row above it.
  function column(children, w, h, put) {
    const row = children.reduce((s, c) => s + c.w, 0) + GAP.x * Math.max(0, children.length - 1);
    const above = children.length ? Math.max(...children.map((c) => c.h)) + GAP.y : 0;
    const width = Math.max(w, row);
    return {
      w: width, h: above + h, children,
      place(x, y) {
        let cx = x + (width - row) / 2;
        for (const c of children) {
          c.place(cx, y + above - GAP.y - c.h);
          cx += c.w + GAP.x;
        }
        put(x + (width - w) / 2, y + above);
      },
    };
  }

  // Docks along a zone's top edge, wired types and the result inside it.
  function fillZone(zone, docks, result, level) {
    const inner = [];
    const outer = bound.length;
    for (const { v, name, type } of docks) {
      const dock = { id: id('d'), name, x: 0 };
      zone.docks.push(dock);
      const t = type && emit(type, zone, level + 1);
      if (t) {
        wire(t.src, zone.id, `type:${dock.id}`);
        if (t.tree) inner.push({ dock, tree: t.tree });
      }
      scope.set(v, { node: zone.id, port: `dock:${dock.id}` });
      bound.push(name);
    }
    const body = result ? emit(result, zone, level) : { src: null, tree: null };
    wire(body.src, zone.id, 'result');
    if (zone !== root) bound.length = outer;
    return { inner, body: body.tree };
  }

  function sizeZone(zone, { inner, body, resultType }, minW, minH) {
    const types = new Map(inner.map(({ dock, tree }) => [dock, tree]));
    const bandH = Math.max(0, ...inner.map(({ tree }) => tree.h));
    let right = GAP.pad, previous = -60;
    const band = [];
    for (const dock of zone.docks) {
      const tree = types.get(dock);
      if (tree) {
        band.push({ tree, x: right });
        right += tree.w;
      }
      dock.x = Math.round(Math.max(previous + 130, tree ? right + 72 : 0));
      previous = dock.x;
      if (tree) right += GAP.x;
    }
    const main = body ?? leaf;
    // Put the output type beside the proof when there is room. For a wide
    // starting proof, give it a separate row so the player needn't zoom out.
    const typeRoom = resultType ? resultType.w + GAP.x : 0;
    const stack = starter && body && resultType && main.w + typeRoom + 2 * GAP.pad > minW;
    const left = stack ? 0 : typeRoom;
    const w = Math.max(minW, previous + 70, main.w + left + 2 * GAP.pad,
      stack ? resultType.w + 2 * GAP.pad : 2 * (left + GAP.pad + 60));
    // Leave a routing band between the input outlets and the first row.
    const inputRoom = hasValueGaps(zone) && zone.docks.length ? 48
      : zone.kind === 'arm' && zone.docks.length ? (zone.docks.length > 2 ? 48 : 24) : 0;
    const top = M.zone.header + GAP.pad + inputRoom;
    const belowBand = top + (band.length ? bandH + GAP.y : 0);
    const resultTop = Math.max(0, ...band.filter(({ x }) => x < left + GAP.pad).map(({ tree }) => tree.h + GAP.x));
    const bottomRow = stack ? resultType.h + GAP.y : 0;
    const contentH = Math.max(bandH, body ? belowBand - top + main.h + bottomRow : 0, resultType ? resultTop + resultType.h : 0);
    const h = Math.max(minH, top + contentH + M.zone.bottom + 58);
    zone.w = Math.round(w);
    zone.h = Math.round(h);
    zone.resultX = Math.round(w / 2);
    return (x, y) => {
      zone.x = Math.round(x);
      zone.y = Math.round(y);
      for (const { tree, x: dx } of band) tree.place(x + dx, y + top);
      if (resultType) resultType.place(x + GAP.pad, y + h - M.zone.bottom - 58 - resultType.h);
      if (body) body.place(x + Math.max(left + GAP.pad, (w - main.w) / 2), y + h - M.zone.bottom - 30 - main.h - bottomRow);
    };
  }

  // Consecutive Π or λ binders share one zone; a Π stops at an unused
  // binder, which is an arrow block. A λ zone applied to `args`
  // takes them in the gaps above its first docks; the rest of its docks are
  // abstracted, so a λ zone with no arguments is a blueprint whose value is
  // the function. Its parameters' types are wired or inferred. Arguments
  // beyond its docks apply its result with a Build.
  function binderZone(term, outer, level, args = []) {
    const docks = [];
    let t = term;
    for (; t.tag === term.tag && (t.tag === 'lam' || occurs(t.v, t.body)); t = t.body) docks.push({ v: t.v, name: t.v.hint === 'unused' ? 'h' : t.v.hint, type: isHole(t.domain) ? null : t.domain });
    const zone = mark({ id: id(term.tag === 'pi' ? 'p' : 'l'), kind: term.tag === 'pi' ? 'pi' : 'lambda', zone: outer.id, level, x: 0, y: 0, w: 0, h: 0, docks: [], resultX: 0 });
    nodes.push(zone);
    uniqueNames(docks, term.tag === 'pi');
    const applied = args.slice(0, docks.length);
    const children = [];
    const gaps = applied.map((a) => {
      const r = emit(a, outer, level);
      if (r.tree) children.push(r.tree);
      return r.src;
    });
    const parts = fillZone(zone, docks, t, level);
    gaps.forEach((src, i) => wire(src, zone.id, `gap:${zone.docks[i].id}`));
    const open = zone.docks.slice(applied.length);
    if (zone.kind === 'lambda' && open.length) zone.blueprint = { abstract: Object.fromEntries(open.map((d) => [`gap:${d.id}`, d.name])) };
    const put = sizeZone(zone, parts, SIZES.lambda.w, SIZES.lambda.h);
    const O = M.outer;
    const tree = column(children, zone.w + 2 * O.side, zone.h + O.top + O.bottom, (x, y) => put(x + O.side, y + O.top));
    const made = { src: { node: zone.id, port: 'out' }, tree, node: zone };
    return args.length > applied.length ? applyBuild(made, args.slice(applied.length), outer, level) : made;
  }

  function containerZone(kind, container, fn, outer, level) {
    const zone = { id: id(kind[0]), kind, zone: outer.id, level, docks: [] };
    nodes.push(zone);
    const intake = emit(container, outer, level);
    const docks = [{ v: fn.v, name: fn.v.hint }];
    uniqueNames(docks);
    const parts = fillZone(zone, docks, fn.body, level);
    wire(intake.src, zone.id, `gap:${zone.docks[0].id}`);
    const put = sizeZone(zone, parts, SIZES[kind].w, SIZES[kind].h);
    zone.docks[0].x = Math.round(zone.w / 2);
    const tree = column(intake.tree ? [intake.tree] : [], zone.w, zone.h, put);
    return { src: { node: zone.id, port: 'out' }, tree, node: zone };
  }

  function matchZone(term, zone, level) {
    const m = mark({ id: id('m'), kind: 'match', zone: zone.id, level, x: 0, y: 0, w: 0, h: 0 });
    nodes.push(m);
    const children = [];
    const input = (port, t) => {
      const r = emit(t, zone, level);
      wire(r.src, m.id, port);
      if (r.tree) children.push(r.tree);
    };
    input('scrutinee', term.scrutinee);
    term.indices.forEach((t, j) => input(`index:${j}`, t));
    input('motive', term.motive);
    const A = SIZES.arm;
    const arms = term.arms.map(({ ctor, fields, body }) => {
      const arm = mark({ id: id('a'), kind: 'arm', match: m.id, ctor, x: 0, y: 0, w: 0, h: 0, docks: [], resultX: 0 });
      nodes.push(arm);
      const docks = fields.map((v) => ({ v, name: v.hint }));
      uniqueNames(docks);
      return { arm, put: sizeZone(arm, fillZone(arm, docks, body, level), A.w, A.h) };
    });
    m.w = Math.max(SIZES.match.w, arms.reduce((s, a) => s + a.arm.w + A.gap, A.gap));
    m.h = Math.max(SIZES.match.h, A.top + Math.max(0, ...arms.map((a) => a.arm.h)) + A.top);
    const tree = column(children, m.w, m.h, (x, y) => {
      m.x = Math.round(x);
      m.y = Math.round(y);
      let ax = x + A.gap;
      for (const a of arms) {
        a.put(ax, y + A.top);
        ax += a.arm.w + A.gap;
      }
    });
    return { src: { node: m.id, port: 'out' }, tree, node: m };
  }

  // Binder names on a floor shadow nothing: `_` and repeats get a fresh name.
  // A Π binder, part of a type as written, only avoids the names in scope,
  // so `∀ x` in two statement types stays `∀ x` in both.
  const used = new Set();
  const bound = [];
  function uniqueNames(docks, scoped = false) {
    const taken = scoped ? new Set(bound) : used;
    for (const d of docks) {
      const stem = !d.name || d.name === '_' || d.name === 'unused' ? 'h' : d.name;
      let name = stem;
      for (let i = 1; taken.has(name) || (scoped && docks.some((o) => o !== d && o.name === name && docks.indexOf(o) < docks.indexOf(d))); i++) name = `${stem}${i}`;
      if (!scoped) used.add(name);
      d.name = name;
    }
  }

  // The statement: docks and their types on level 1, the result type too.
  const docks = def.docks.map((d) => ({ ...d }));
  uniqueNames(docks);
  const statement = fillZone(root, docks, null, 0);
  const resultType = emit(def.resultType, root, 1);
  wire(resultType.src, root.id, 'resultType');
  lock = false;
  const body = def.body ? emit(def.body, root, 0) : { src: null, tree: null };
  if (!detached) wire(body.src, root.id, 'result');
  const place = sizeZone(root, { inner: statement.inner, body: body.tree, resultType: resultType.tree }, SIZES.floor.w, SIZES.floor.h);
  place(root.x, root.y);
  return { name: def.name, nextId, nodes, wires, ...(Object.keys(zones).length && { zones }) };
}
