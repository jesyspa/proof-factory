// Lays a floor out as a list of drawable items, using the analysis for labels,
// levels and wire kinds and the theme's metrics for sizes. Which levels show,
// and how much of each block, follows the view:
//   view = { focus, expanded, scale, open: Set<node id> }
// One level is in focus and the one below shows through as a ghost. Expanded,
// every level shows, each shifted by the theme's level offset. A block shows
// its internals (signature-fixed types and how its inputs determine them) when
// zoomed in, or when it is opened on its own. A zone or Match is drawn at
// least as large as the player made it, and larger when its contents need it,
// so an opened block stays inside its arm. Sizes come from the theme's metrics.
import { SIZES, abstracted, depth, isZone, nodeMap, outletScope, portOrder, socketScope, typedDocks, zonesBetween } from './model.mjs';

const LAYER = { zone: 0, route: 1, wire: 2, block: 3, port: 4, mark: 5 };

export function buildScene(floor, analysis, view, selection, M) {
  const A = analysis;
  const nodes = nodeMap(floor);
  const maxLevel = Math.max(A.maxLevel ?? 1, view.focus);
  const items = [];
  const ports = new Map();
  const boxes = new Map();

  const offset = (level) => (view.expanded ? { x: level * M.levels.dx, y: (maxLevel - level) * -M.levels.dy } : { x: 0, y: 0 });
  const at = (p, level) => {
    const o = offset(level);
    return { ...p, x: p.x + o.x, y: p.y + o.y };
  };
  const visibility = (level) => {
    if (view.expanded) return level === view.focus ? 'vivid' : 'dim';
    if (level === view.focus) return 'vivid';
    if (level === view.focus - 1) return 'ghost';
    return 'hidden';
  };
  function emit(layer, level, item, { raw = false } = {}) {
    const vis = visibility(level);
    if (vis === 'hidden') return;
    items.push({ ...(raw ? item : shift(item, offset(level))), layer, level, vis });
  }

  const portW = (label) => Math.max(M.port.min, M.textW(label) + M.port.pad);
  const wireInto = new Map(floor.wires.map((w) => [`${w.to.node}|${w.to.port}`, w]));
  const isSelected = (id) => selection?.node === id && !selection.dock && !selection.socket;
  const levelOf = (id) => A.levels[id] ?? nodes.get(id)?.level ?? 0;
  const detailed = (id) => view.scale >= M.detailScale || view.open.has(id);

  // A socket or outlet off its host's level rises to its own level, which
  // shows when several levels are shown at once.
  function riser(p, from, to) {
    if (view.expanded && from !== to) emit(LAYER.route, Math.max(from, to), { type: 'riser', from: at(p, from), to: at(p, to) }, { raw: true });
  }

  function socket(nodeId, port, x, y, rec = {}, host, opts = {}) {
    const level = rec.level ?? host;
    const key = `${nodeId}|${port}`;
    const h = M.port.h;
    // A socket on a side edge takes its wire from that side.
    const end = opts.edge ? { x: x + (opts.edge === 'left' ? -h : h) / 2, y, dir: 'h', side: opts.edge } : { x, y: y - h / 2 };
    ports.set(key, { ...at(end, level), level });
    const wire = wireInto.get(key);
    const kind = (wire && A.wireKinds[wire.id]) || rec.kind || 'belt';
    const label = opts.label ?? rec.label ?? '';
    const title = rec.error ?? (rec.capped ? `Abstracted by the blueprint: ${rec.label}. Click to wire it instead` :
      rec.forced ? `Filled in automatically: ${rec.label} : ${rec.type}` : rec.missing ? `Unwired: ${rec.label}` : rec.label);
    riser({ x, y }, host, level);
    if (selection?.node === nodeId && selection.socket === port) emit(LAYER.mark, level, { type: 'highlight', x, y, w: Math.max(opts.w ?? portW(label), 18), h });
    emit(LAYER.port, level, {
      type: 'socket', key, x, y, w: opts.w ?? portW(label), label, kind, title, reach: true, edge: opts.edge,
      flags: { missing: rec.missing, error: !!rec.error, capped: rec.capped, forced: rec.forced },
    });
  }

  function outlet(nodeId, port, x, y, rec = {}, host, label = rec.label ?? '') {
    const level = rec.level ?? host;
    const key = `${nodeId}|${port}`;
    ports.set(key, { ...at({ x, y: y + M.port.h / 2 }, level), level });
    riser({ x, y }, host, level);
    emit(LAYER.port, level, { type: 'outlet', key, x, y, w: label ? portW(label) : M.port.nub + 6, label, kind: rec.kind ?? 'belt', title: rec.label, reach: true });
  }

  // The highest level of anything inside each zone, so its frame shows there.
  const contentMax = new Map();
  function parent(id) {
    const n = nodes.get(id);
    if (!n) return null;
    return n.kind === 'arm' ? n.match : n.zone ?? null;
  }
  const raise = (start, level) => {
    for (let z = start; z != null; z = parent(z)) contentMax.set(z, Math.max(contentMax.get(z) ?? 0, level));
  };
  for (const n of floor.nodes) {
    const levels = [levelOf(n.id), ...Object.values(A.sockets[n.id] ?? {}).map((r) => r.level ?? 0),
      ...Object.values(A.outlets[n.id] ?? {}).map((r) => r.level ?? 0)];
    raise(isZone(n) || n.kind === 'match' ? n.id : n.zone, Math.max(...levels));
  }

  // Zoomed out, a socket the player still has to deal with (unwired, or
  // capped by a blueprint) shows its expected type, shortened; a wired or
  // filled-in socket is a bare nub. The tooltip has the whole type.
  // A label cut to a width; the tooltip keeps all of it.
  const cut = (label, width) => {
    if (M.textW(label) + M.port.pad <= width) return label;
    let n = label.length;
    while (n > 1 && M.textW(`${label.slice(0, n - 1)}…`) + M.port.pad > width) n--;
    return `${label.slice(0, n - 1)}…`;
  };
  const short = (label) => (!label ? '?' : label.length > 24 ? `${label.slice(0, 23)}…` : label);
  // Zoomed out, a forced input is hidden unless a wire runs into it.
  const shown = (id, p, full) => full || !A.sockets[id][p].forced || wireInto.has(`${id}|${p}`);
  const labelFor = (rec, full) => (full ? rec.label : rec.missing || rec.capped ? short(rec.label) : '');

  // Sockets in a row along a block's top edge.
  function row(id, ports, show, x0, width) {
    const recs = A.sockets[id] ?? {};
    const widths = ports.map((p) => {
      const label = show(p) ? recs[p].label : labelFor(recs[p], false);
      return show(p) || label ? portW(label) : M.port.nub + 6;
    });
    const total = widths.reduce((a, b) => a + b + M.port.gap, M.port.gap);
    const xs = new Map();
    let x = x0 + (width - total) / 2 + M.port.gap;
    ports.forEach((p, i) => { xs.set(p, x + widths[i] / 2); x += widths[i] + M.port.gap; });
    return { xs, widths: new Map(ports.map((p, i) => [p, widths[i]])), total };
  }

  // A block's size and the place of each of its parts.
  function blockLayout(n) {
    const full = detailed(n.id);
    const recs = A.sockets[n.id] ?? {};
    const ports = Object.keys(recs).filter((p) => shown(n.id, p, full) && !(n.kind === 'built' && p === 'fn')).sort(portOrder);
    const out = A.outlets[n.id]?.out;
    const outLabel = full ? out?.label ?? '' : '';
    const deps = full ? A.deps[n.id] ?? {} : {};
    const lanes = Object.keys(deps).sort((a, b) => (a === 'out') - (b === 'out') || portOrder(a, b));
    // Self and Build are told apart by their shapes, not by text.
    const label = { const: n.name, sort: ['Prop', 'Type', 'Type 1'][n.sort], self: '', built: '' }[n.kind] ?? n.kind;
    const labelW = label ? M.textW(label, M.block.labelSize) + 28 : 0;
    const probe = row(n.id, ports, () => full, 0, 0);
    const outW = portW(outLabel);
    const w = Math.max(labelW + (deps.out ? outW + 12 : 0), probe.total, outW + 30, M.block.minW);
    // Zoomed in with a dependent result type, the outlet moves right of the label.
    const outX = deps.out ? n.x + w - outW / 2 - 8 : n.x + w / 2;
    const h = lanes.length ? M.block.openH + lanes.length * M.block.lane : M.block.h;
    const { xs, widths } = row(n.id, ports, () => full, n.x, w);
    const r = { x: n.x, y: n.y, w, h };
    let bp = null;
    if (n.blueprint) {
      const B = M.bpBlock;
      const box = { x: n.x - B.side, y: n.y - B.top, w: w + 2 * B.side, h: h + B.top + B.bottom };
      const gaps = ports.filter((p) => !abstracted(n, p)).map((p) => [xs.get(p) - widths.get(p) / 2 - 3, xs.get(p) + widths.get(p) / 2 + 3]);
      bp = { box, gaps };
    }
    const outY = bp ? bp.box.y + bp.box.h : n.y + h;
    return { full, recs, ports, out, outLabel, deps, lanes, label, labelW, outX, outY, w, h, xs, widths, r, bp, box: bp?.box ?? r };
  }
  const layouts = new Map(floor.nodes.filter((n) => !isZone(n) && n.kind !== 'match').map((n) => [n.id, blockLayout(n)]));

  function dockLayout(n, level) {
    return (n.docks ?? []).map((d) => {
      const out = A.outlets[n.id]?.[`dock:${d.id}`] ?? {};
      const nw = M.textW(`${d.name} :`, M.dock.size);
      const tw = portW(out.label || '?');
      // A typed dock keeps room on its right for its type socket.
      return { d, out, level: out.level ?? level, nw, tw, w: nw + tw + 24, side: typedDocks(n, d.id) ? M.port.h : 0 };
    });
  }

  // Keep the locked statement's machinery from sizing the player's floor.
  // The docks are packed separately for each level, in binder order.
  const fixedFloor = floor.nodes.find((n) => n.kind === 'floor' && n.locked);
  function packDocks(docks) {
    const rows = new Map();
    const widths = new Map();
    for (const dock of docks) (rows.get(dock.level) ?? rows.set(dock.level, []).get(dock.level)).push(dock);
    for (const [level, row] of rows) {
      const rowW = row.reduce((w, dock) => w + dock.w + dock.side, 0) + M.port.gap * (row.length - 1);
      const width = Math.max(SIZES.floor.w, rowW + 2 * M.zone.pad);
      widths.set(level, width);
      let x = (width - rowW) / 2;
      for (const dock of row) {
        dock.x = x + dock.w / 2;
        x += dock.w + dock.side + M.port.gap;
      }
    }
    return widths;
  }

  // Zones and Matches grow to hold their contents, innermost first. Only the
  // right and bottom edges move; the player places the top-left corner.
  const fitted = new Map();
  const walled = (n) => (n.kind === 'lambda' && n.blueprint) || n.kind === 'pi';
  const outerOf = (r) => ({ x: r.x - M.outer.side, y: r.y - M.outer.top, w: r.w + 2 * M.outer.side, h: r.h + M.outer.top + M.outer.bottom });
  const rectOf = (n) => ({ x: n.x, y: n.y, ...(fitted.get(n.id) ?? { w: n.w, h: n.h }) });
  const footprint = (n) => {
    if (layouts.has(n.id)) return layouts.get(n.id).box;
    return walled(n) ? outerOf(rectOf(n)) : rectOf(n);
  };
  const nesting = (id) => { let d = 0; for (let z = parent(id); z != null; z = parent(z)) d++; return d; };
  const containers = floor.nodes.filter((n) => isZone(n) || n.kind === 'match').sort((a, b) => nesting(b.id) - nesting(a.id));
  function fitContents(z, { w, h }, include = () => true) {
    const bottom = z.kind === 'match' ? M.match.bottom : M.zone.bottom;
    for (const c of floor.nodes) {
      if (parent(c.id) !== z.id || !include(c)) continue;
      const b = footprint(c);
      // Room below for the outlet and its label.
      w = Math.max(w, b.x + b.w + M.zone.pad - z.x);
      h = Math.max(h, b.y + b.h + M.port.h + M.zone.pad + bottom - z.y);
    }
    return { w, h };
  }
  for (const z of containers) fitted.set(z.id, fitContents(z, z));

  function frames(n, level, item, upperRect = item.rect) {
    emit(LAYER.zone, level, item);
    const top = Math.max(contentMax.get(n.id) ?? level, n.kind === 'floor' ? maxLevel : level);
    for (let l = level + 1; l <= top; l++) {
      const echo = !(n.kind === 'floor' && l === 1);
      emit(LAYER.zone, l, { ...item, rect: upperRect, role: n.kind === 'floor' ? 'statement' : item.role, echo, resizable: false,
        outer: echo ? null : outerOf(upperRect), title: echo ? '' : `∀ ${floor.name}` });
    }
  }

  function zone(n) {
    const level = levelOf(n.id);
    const upper = rectOf(n);
    const compact = n === fixedFloor;
    const sockets = A.sockets[n.id] ?? {};
    const docks = dockLayout(n, level);
    let r = upper, resultX = n.resultX;
    if (compact) {
      const widths = packDocks(docks);
      const w = Math.max(widths.get(level) ?? SIZES.floor.w, portW(sockets.result?.label ?? '') + 2 * M.zone.pad);
      const size = fitContents(n, { w, h: SIZES.floor.h }, (c) => levelOf(c.id) === level);
      r = { x: n.x, y: n.y, ...size };
      resultX = w / 2;
      upper.w = Math.max(upper.w, ...widths.values());
    }
    const outer = walled(n) ? outerOf(r) : null;
    boxes.set(n.id, compact && (view.focus > level || view.expanded) ? outerOf(upper) : outer ?? r);
    const role = n.kind === 'lambda' && n.blueprint ? 'blueprint' : n.kind;
    // Names from Lean only: λ, blueprint and Π zones are told apart by their walls.
    const title = { floor: floor.name, arm: n.ctor }[n.kind] ?? '';
    const gaps = [];
    const H = M.zone.header;
    for (const { d, out, level: dl, nw, tw, w, x = d.x } of docks) {
      const cx = r.x + x;
      const cy = r.y + H / 2 + 6;
      const typeLabel = out.label || '?';
      const dr = { x: cx - w / 2, y: cy - M.dock.h / 2, w, h: M.dock.h };
      const slot = { x: dr.x + nw + 14, y: cy - M.port.h / 2, w: tw, h: M.port.h };
      // Ghost outlets remain reachable without mixing their labels into the focused row.
      if (!(compact && visibility(dl) === 'ghost')) emit(LAYER.port, dl, {
        type: 'dock', key: `${n.id}|${d.id}`, rect: dr, slot, name: d.name, typeLabel, kind: out.kind,
        selected: selection?.node === n.id && selection.dock === d.id,
      });
      outlet(n.id, `dock:${d.id}`, cx, r.y + H, out, dl, '');
      // A dock's type plugs into its side, wired internally into its type
      // slot, so it stays apart from the value leaving below.
      if (typedDocks(n, d.id)) {
        const rec = sockets[`type:${d.id}`];
        const sx = dr.x + dr.w + M.port.h / 2;
        socket(n.id, `type:${d.id}`, sx, cy, rec, dl, { label: '', w: 18, edge: 'right' });
        emit(LAYER.route, rec?.level ?? dl + 1, { type: 'internal', points: [{ x: dr.x + dr.w, y: cy }, { x: slot.x + slot.w, y: cy }] });
      }
      if (n.kind === 'lambda' && !abstracted(n, `gap:${d.id}`)) {
        // An argument given in place enters through a gap above its dock.
        const gy = outer ? outer.y : r.y;
        if (outer) gaps.push([cx - 12, cx + 12]);
        const rec = sockets[`gap:${d.id}`];
        socket(n.id, `gap:${d.id}`, cx, gy, rec, level, { label: '' });
        emit(LAYER.route, rec?.level ?? level, { type: 'route', points: [{ x: cx, y: gy + 8 }, { x: cx, y: dr.y }] });
      }
    }
    if (n.kind !== 'arm') {
      frames(n, level, { type: 'zone', id: n.id, role, rect: r, outer, header: H, bottom: M.zone.bottom, title, gaps,
        selected: isSelected(n.id), movable: n.kind !== 'floor', resizable: !compact }, upper);
    }
    const rx = r.x + resultX;
    const ry = r.y + r.h - M.zone.result;
    // The result's type stays inside its zone: cut at the zone's edges.
    const room = M.port.beside ? r.x + r.w - rx - 10 : 2 * Math.min(rx - r.x, r.x + r.w - rx) - 12;
    const resultLabel = compact ? sockets.result?.label ?? '' : cut(sockets.result?.label ?? '', Math.max(room, M.port.min));
    const resultW = Math.min(portW(resultLabel), Math.max(room, M.port.min));
    socket(n.id, 'result', rx, ry, sockets.result, level, { label: resultLabel, w: resultW });
    if (n.kind === 'floor') {
      // The result's type plugs into the result's side, past a label printed beside it.
      const reach = M.port.beside && resultLabel ? 7 + M.textW(resultLabel) + 4 : resultW / 2;
      socket(n.id, 'resultType', (compact ? upper.x + n.resultX : rx) + reach + M.port.h / 2,
        upper.y + upper.h - M.zone.result, sockets.resultType, level, { label: '', w: 18, edge: 'right' });
    }
    if (n.kind === 'lambda' && !n.blueprint) {
      // Used in place: the result passes through its gap.
      emit(LAYER.route, level, { type: 'route', points: [{ x: rx, y: ry + 8 }, { x: rx, y: r.y + r.h - 8 }] });
      outlet(n.id, 'out', rx, r.y + r.h, A.outlets[n.id]?.out, level);
    }
    if (outer) {
      // The whole inner zone is the value; only the function leaves.
      const ox = outer.x + outer.w / 2;
      emit(LAYER.port, level, { type: 'gate', role: 'value', x: ox, y: outer.y + outer.h - M.outer.bottom / 2 - 2 });
      emit(LAYER.route, level, { type: 'route', points: [{ x: ox, y: outer.y + outer.h - M.outer.bottom / 2 - 2 }, { x: ox, y: outer.y + outer.h - M.port.h / 2 }] });
      outlet(n.id, 'out', ox, outer.y + outer.h, A.outlets[n.id]?.out, level);
    }
    if (A.nodeErrors[n.id]) emit(LAYER.mark, level, { type: 'error', x: r.x + 8, y: ry - 16, text: A.nodeErrors[n.id] });
    return { r, level };
  }

  // A Match's flow is one connected track: the scrutinee's socket feeds the
  // dispatch band, which feeds the top of each arm; each arm's result feeds
  // the collect band, which feeds the Match's outlet.
  function arm(a, m, flow) {
    const level = levelOf(m.id);
    const { r } = zone(a);
    frames(a, level, { type: 'zone', id: a.id, role: 'arm', rect: r, header: M.zone.header, bottom: M.zone.bottom, title: a.ctor,
      selected: isSelected(a.id), movable: true, resizable: true });
    const ax = r.x + r.w / 2;
    const { dx, top, cx, bottom } = flow;
    emit(LAYER.route, level, { type: 'route', points: [{ x: dx, y: top }, { x: dx, y: top + 8 }, { x: ax, y: top + 8 }, { x: ax, y: r.y }] });
    const rx = r.x + a.resultX;
    emit(LAYER.route, level, { type: 'route', points: [{ x: rx, y: r.y + r.h - M.zone.result + M.port.h / 2 }, { x: rx, y: bottom - 8 },
      { x: cx, y: bottom - 8 }, { x: cx, y: bottom }] });
  }

  function match(m) {
    const level = levelOf(m.id);
    const r = rectOf(m);
    boxes.set(m.id, r);
    const info = A.matches[m.id];
    frames(m, level, { type: 'zone', id: m.id, role: 'match', rect: r, header: M.match.top, bottom: M.match.bottom,
      title: info?.family ?? '', selected: isSelected(m.id), movable: true, resizable: true });
    const recs = A.sockets[m.id] ?? {};
    const full = detailed(m.id);
    const ports = Object.keys(recs).filter((p) => shown(m.id, p, full)).sort(portOrder);
    const { xs, widths } = row(m.id, ports, () => full, r.x, r.w);
    for (const p of ports) socket(m.id, p, xs.get(p), r.y, recs[p], level, { label: labelFor(recs[p], full), w: widths.get(p) });
    const cx = r.x + r.w / 2;
    const dx = xs.get('scrutinee') ?? cx;
    const top = r.y + M.match.top;
    const bottom = r.y + r.h - M.match.bottom;
    const gy = { dispatch: top - M.match.top / 2 + M.port.h / 4, collect: bottom + M.match.bottom / 2 - M.port.h / 4 };
    emit(LAYER.route, level, { type: 'route', points: [{ x: dx, y: r.y + M.port.h / 2 }, { x: dx, y: top }] });
    emit(LAYER.port, level, { type: 'gate', role: 'dispatch', x: dx, y: gy.dispatch });
    emit(LAYER.route, level, { type: 'route', points: [{ x: cx, y: bottom }, { x: cx, y: r.y + r.h - M.port.h / 2 }] });
    emit(LAYER.port, level, { type: 'gate', role: 'collect', x: cx, y: gy.collect });
    const out = A.outlets[m.id]?.out;
    outlet(m.id, 'out', cx, r.y + r.h, out, level, full ? out?.label ?? '' : '');
    if (A.nodeErrors[m.id]) emit(LAYER.mark, level, { type: 'error', x: r.x + 8, y: r.y + r.h - M.match.bottom - 14, text: A.nodeErrors[m.id] });
    for (const a of floor.nodes.filter((x) => x.kind === 'arm' && x.match === m.id)) arm(a, m, { dx, top, cx, bottom });
  }

  function block(n) {
    const L = levelOf(n.id);
    const role = A.roles[n.id] ?? 'const';
    const { full, recs, ports, out, outLabel, deps, lanes, label, labelW, outX, outY, w, h, xs, widths, r, bp } = layouts.get(n.id);
    boxes.set(n.id, bp?.box ?? r);
    const labelX = lanes.length ? n.x + labelW / 2 : n.x + w / 2;
    emit(LAYER.block, L, {
      type: 'block', id: n.id, role, rect: r, label, labelX, labelY: lanes.length ? n.y + h - 10 : n.y + h / 2 + 5,
      selected: isSelected(n.id), bp,
    });
    for (const p of ports) socket(n.id, p, xs.get(p), n.y, recs[p], L, { label: labelFor(recs[p], full), w: widths.get(p) });
    // Build's function plugs into a slot on its left side.
    if (n.kind === 'built') socket(n.id, 'fn', (bp?.box ?? r).x, n.y + h / 2, recs.fn, L, { label: '', w: M.block.slot, edge: 'left' });
    outlet(n.id, 'out', outX, outY, out, L, outLabel);
    // Zoomed in: each type that depends on inputs sits in a slot a level
    // above its port, with internal wiring from the inputs it depends on.
    lanes.forEach((p, i) => {
      const isOut = p === 'out';
      const portLevel = isOut ? L : recs[p]?.level ?? L;
      const slotLevel = portLevel + 1;
      const sx = isOut ? outX : xs.get(p);
      const sy = isOut ? n.y + h - 18 : n.y + M.block.slotRow;
      const slotLabel = isOut ? out?.label ?? '' : (recs[p]?.forced ? recs[p].type : recs[p]?.label) ?? '';
      emit(LAYER.port, slotLevel, { type: 'slot', x: sx, y: sy, w: portW(slotLabel), label: slotLabel, kind: 'type' });
      const portY = isOut ? n.y + h : n.y;
      emit(LAYER.route, slotLevel, { type: 'riser', from: at({ x: sx, y: sy + (isOut ? 8 : -8) }, slotLevel), to: at({ x: sx, y: portY }, portLevel) }, { raw: true });
      const laneY = n.y + M.block.laneTop + i * M.block.lane;
      for (const d of deps[p]) {
        if (!xs.has(d)) continue;
        emit(LAYER.route, slotLevel, { type: 'internal', points: [{ x: xs.get(d), y: n.y + 8 }, { x: xs.get(d), y: laneY }, { x: sx, y: laneY }, { x: sx, y: sy + (isOut ? -8 : 8) }] });
      }
    });
    if (A.nodeErrors[n.id]) emit(LAYER.mark, L, { type: 'error', x: n.x, y: outY + 30, text: A.nodeErrors[n.id] });
  }

  const ordered = [...floor.nodes].sort((a, b) => depth(nodes, a) - depth(nodes, b));
  for (const n of ordered) {
    if (n.kind === 'match') match(n);
    else if (n.kind === 'arm') continue;
    else if (isZone(n)) zone(n);
  }
  for (const n of ordered) if (!isZone(n) && n.kind !== 'match') block(n);
  wires();

  function wires() {
    // Captured values enter a zone through a gate in its side wall, one gate
    // per value and zone, and split only inside it.
    const captures = new Map();
    const gate = (zoneId, srcKey, src, level) => {
      const list = captures.get(zoneId) ?? captures.set(zoneId, []).get(zoneId);
      if (!list.includes(srcKey)) list.push(srcKey);
      const box = boxes.get(zoneId);
      const z = nodes.get(zoneId);
      const side = src.x < at({ x: box.x + box.w / 2, y: 0 }, level).x ? 'left' : 'right';
      const top = box.y + ((z.kind === 'lambda' && z.blueprint) || z.kind === 'pi' ? M.outer.top : 0) + M.zone.header;
      return { ...at({ x: side === 'left' ? box.x : box.x + box.w, y: top + M.capture.first + list.indexOf(srcKey) * M.capture.step }, level), dir: 'h', side, key: `${zoneId}|${srcKey}` };
    };
    const bundles = new Map();
    for (const w of floor.wires) {
      const srcKey = `${w.from.node}|${w.from.port}`;
      const dstKey = `${w.to.node}|${w.to.port}`;
      const a = ports.get(srcKey);
      const b = ports.get(dstKey);
      const src = nodes.get(w.from.node);
      const dst = nodes.get(w.to.node);
      if (!a || !b || !src || !dst) continue;
      const level = A.wireLevels[w.id] ?? a.level;
      const kind = A.wireKinds[w.id] ?? A.sockets[w.to.node]?.[w.to.port]?.kind ?? 'belt';
      const err = A.wireErrors[w.id];
      if (visibility(level) === 'hidden') {
        // The wire runs on a level that is not shown; mark where it comes down.
        if (visibility(b.level) === 'vivid') emit(LAYER.wire, b.level, { type: 'drop', x: b.x, y: b.y, kind, title: `Wired from level ${level}` }, { raw: true });
        continue;
      }
      // A zone's own header sockets (its dock types) take their wires from above, not through a side wall.
      const path = (zonesBetween(nodes, socketScope(dst, w.to.port), outletScope(src, w.from.port)) ?? [])
        .filter((z) => !(z === dst.id && w.to.port.startsWith('type:')));
      const gates = path.map((z) => gate(z, srcKey, a, level));
      const key = err ? w.id : `${srcKey}|${gates.at(-1)?.key ?? ''}|${kind}`;
      const item = { w, a: { ...a, dir: 'v' }, gates, b: { dir: 'v', ...b }, level, kind, err };
      (bundles.get(key) ?? bundles.set(key, []).get(key)).push(item);
    }
    for (const bundle of bundles.values()) {
      const { a, gates, level, kind } = bundle[0];
      const prefix = gates.length ? [a, ...gates] : [];
      if (prefix.length) {
        emit(LAYER.wire, level, { type: 'wire', points: prefix, kind }, { raw: true });
        for (const g of gates) emit(LAYER.port, level, { type: 'gate', role: 'capture', x: g.x, y: g.y }, { raw: true });
      }
      const start = gates.at(-1) ?? a;
      for (const group of clusters(bundle)) {
        let shared = [];
        let from = start;
        if (group.length > 1) {
          const split = junction(start, group);
          shared = [start, { ...split, dir: 'v' }];
          emit(LAYER.wire, level, { type: 'wire', points: shared, kind }, { raw: true });
          emit(LAYER.wire, level, { type: 'junction', x: split.x, y: split.y, kind }, { raw: true });
          from = { ...split, dir: 'v' };
        }
        for (const { w, b, err } of group) {
          emit(LAYER.wire, level, { type: 'wire', id: w.id, points: [from, b], hit: [...prefix, ...shared].length ? [...prefix, ...shared] : null, kind, err,
            selected: selection?.wire === w.id }, { raw: true });
        }
      }
    }
  }

  let maxX = 1000, maxY = 800;
  for (const box of boxes.values()) {
    maxX = Math.max(maxX, box.x + box.w + 200);
    maxY = Math.max(maxY, box.y + box.h + 200);
  }

  const top = offset(0);
  return { items, ports, boxes, sizes: fitted, offset, maxLevel, size: { w: maxX + top.x + (view.expanded ? maxLevel * M.levels.dx : 0), h: maxY + top.y } };
}

function shift(item, o) {
  if (!o.x && !o.y) return item;
  const mv = (p) => (p ? { ...p, x: p.x + o.x, y: p.y + o.y } : p);
  const out = { ...item };
  if (typeof out.x === 'number') out.x += o.x;
  if (typeof out.y === 'number') out.y += o.y;
  for (const k of ['rect', 'outer', 'slot']) out[k] = mv(out[k]);
  if (out.points) out.points = out.points.map(mv);
  if (out.gaps) out.gaps = out.gaps.map(([a, b]) => [a + o.x, b + o.x]);
  if (out.bp) out.bp = { box: mv(out.bp.box), gaps: out.bp.gaps.map(([a, b]) => [a + o.x, b + o.x]) };
  if (typeof out.labelX === 'number') out.labelX += o.x;
  if (typeof out.labelY === 'number') out.labelY += o.y;
  return out;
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
