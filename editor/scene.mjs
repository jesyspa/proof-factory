// Lays a floor out as a list of drawable items, using the analysis for labels,
// levels and wire kinds and the theme's metrics for sizes. Which levels show,
// and how much of each block, follows the view:
//   view = { focus, expanded, scale, open: Set<node id>, reserved?: Map }
// One level is in focus and the one below shows through as a ghost. Expanded,
// every level shows, each shifted by the theme's level offset. A block shows
// its internals (signature-fixed types and how its inputs determine them) when
// opened. A zone or Match is drawn at
// least as large as the player made it, and larger when its contents need it,
// so an opened block stays inside its arm. Sizes come from the theme's metrics.
// Wires are routed in corridors (route.mjs) on a grid of lanes M.lane apart;
// ports sit on that grid. options.previous, the routes of an earlier scene,
// keeps every net whose ends have not moved as it was, so dragging a block
// reroutes only its own wires; options.dragging names the block being
// dragged, which gives way to the others (see spread).
import { blockLabel, numeral } from '../core/notation.mjs';
import { shortLabel } from '../core/short-labels.mjs';
import { wireFits } from './analyze.mjs';
import { canvasFloorName } from './campaign-text.mjs';
import { CONTAINER_ZONES, hasValueGaps, isContainerZone } from './container-zones.mjs';
import { SIZES, abstracted, canRenameDock, canSetBuildArity, canStepNumber, depth, isZone, nodeMap, portOrder, typedDocks, withinScope } from './model.mjs';
import { routeNets } from './route.mjs';

// The margin the board keeps around the floor's walls.
const EDGE = 4;
const LAYER = { floor: -1, zone: 0, route: 1, wire: 2, fault: 2.5, blockEcho: 2.9, block: 3, port: 4, mark: 5 };

// The inputs of a level's statement floor that may feed a socket from a
// raised stage: a Self's argument only from its own input, and not from the
// input a Match takes apart, which recursion must not pass on unchanged.
export function stageCandidates(floor, nodeId, port) {
  const root = floor.nodes.find((n) => n.kind === 'floor' && n.locked);
  if (!root) return [];
  if (floor.nodes.find((n) => n.id === nodeId)?.kind !== 'self') return root.docks;
  const d = root.docks[Number(port.split(':')[1])];
  const split = d && floor.wires.some((w) => w.from.node === root.id && w.from.port === `dock:${d.id}` && w.to.port === 'scrutinee');
  return d && !split ? [d] : [];
}

export function buildScene(floor, analysis, view, selection, M, options = {}) {
  const A = analysis;
  const saved = nodeMap(floor);
  // Statement packing and arm reflow move whole subtrees for display only.
  floor = { ...floor, nodes: floor.nodes.map((n) => ({ ...n })) };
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
  // A level's locked statement machinery (its blocks, zones and wires, but
  // not the floor with its docks and result) is drawn muted and takes no
  // clicks, so the player's own blocks stand out.
  let muted = false;
  function emit(layer, level, item, { raw = false } = {}) {
    const vis = visibility(level);
    if (vis === 'hidden') return;
    items.push({ ...(raw ? item : shift(item, offset(level))), layer, level, vis, ...(muted ? { statement: true } : {}) });
  }
  const mute = (on, f) => { const was = muted; muted = on; try { return f(); } finally { muted = was; } };
  const statement = (n) => n.locked && n.kind !== 'floor';

  const pitch = M.lane ?? 12;
  // A port's centre on the lane grid.
  const lane = (v) => Math.round(v / pitch) * pitch;
  const portW = (label) => Math.max(M.port.min, M.textW(label) + M.port.pad);
  const formulaWidth = 14 * pitch;
  const formulaW = (label) => Math.min(portW(label), formulaWidth);
  const wireInto = new Map(floor.wires.map((w) => [`${w.to.node}|${w.to.port}`, w]));
  const wiredFrom = new Set(floor.wires.map((w) => `${w.from.node}|${w.from.port}`));
  const isSelected = (id) => selection?.node === id && !selection.dock && !selection.socket && !selection.outlet;
  const levelOf = (id) => A.levels[id] ?? nodes.get(id)?.level ?? 0;
  const detailed = (id) => view.open.has(id);
  const selectFromSocket = (n, home, socketLevels) =>
    !view.expanded && !n.locked && home < view.focus && socketLevels.includes(view.focus);
  // A closed block has a short label on its left and flow lines on its right.
  const S = M.small;
  const isSmall = (id) => !!S && !detailed(id);

  // A socket or outlet off its host's level rises to its own level, which
  // shows when several levels are shown at once.
  function riser(p, from, to, origin = p) {
    if (view.expanded && from !== to) emit(LAYER.route, Math.max(from, to), { type: 'riser', from: at(origin, from), to: at(p, to) }, { raw: true });
  }
  // A port whose own level is above its host's and not shown: its host
  // marks the spot with a link up, one chevron per level it rises.
  function uplink(p, from, to, kind) {
    if (to > from && visibility(to) === 'hidden' && visibility(from) !== 'hidden') {
      emit(LAYER.wire, from, { type: 'link', x: p.x, y: p.y, n: to - from, kind, target: visibility(from) === 'vivid' ? to : undefined });
    }
  }

  // A player's wire from an input that shows on a raised stage of the
  // focused level, into anything but a type, which always enters from above.
  const fromStage = (w) => !view.expanded && !!fixedFloor && !w?.locked && w?.from.node === fixedFloor.id &&
    w.from.port.startsWith('dock:') && !/^(type:|resultType$)/.test(w.to.port) &&
    (A.outlets[fixedFloor.id]?.[w.from.port]?.level ?? 0) > view.focus;

  // An unwired socket that an input on a raised stage of the focused level
  // could feed: of the input's type, or of its kind while its type is unknown.
  const stageCanFeed = (rec, host, nodeId, port) => {
    if (view.expanded || !fixedFloor || !rec.missing || host !== view.focus || /^(type:|resultType$)/.test(port)) return false;
    const known = rec.label && rec.label !== '?';
    return stageCandidates(floor, nodeId, port).some((d) => {
      const out = A.outlets[fixedFloor.id]?.[`dock:${d.id}`];
      return out && out.level > host && (known ? (out.typeKey ?? out.label) === (rec.typeKey ?? rec.label) : out.kind === rec.kind);
    });
  };

  function socket(nodeId, port, x, y, rec = {}, host, opts = {}) {
    const key = `${nodeId}|${port}`;
    const wire = wireInto.get(key);
    // A socket on a hidden level above its focused host, fed from a raised
    // stage or still to be wired from one, shows on its host, where that
    // wire comes down to it.
    const down = (fromStage(wire) || (!wire && stageCanFeed(rec, host, nodeId, port))) &&
      visibility(rec.level ?? host) === 'hidden' && visibility(host) === 'vivid';
    const level = down ? host : rec.level ?? host;
    const h = M.port.h;
    // A socket on a side edge takes its wire from that side.
    const end = opts.edge ? { x: x + (opts.edge === 'left' ? -h : h) / 2, y, edge: opts.edge } : { x, y: y - h / 2 };
    ports.set(key, { ...at(end, level), level });
    const kind = (wire && A.wireKinds[wire.id]) || rec.kind || 'belt';
    const label = opts.label ?? rec.label ?? '';
    const fault = wire && A.wireErrors[wire.id];
    const title = fault ?? opts.title ?? rec.error ?? (rec.valueLabel ? `${rec.valueLabel} : ${rec.label}` : rec.capped ? `Abstracted by the blueprint: ${rec.label}. Click to wire it instead` :
      rec.forced ? `Filled in automatically: ${rec.label} : ${rec.type}` : rec.missing ? `Unwired: ${rec.label}` : rec.label);
    riser({ x, y }, host, level, opts.origin);
    // A type always enters from above. A Match's motive normally fills itself;
    // show a hidden-level link there only when the player actually wires it.
    if (!/^(type:|resultType$)/.test(port) && (port !== 'motive' || wire)) uplink({ x, y: y - h / 2 }, host, level, kind);
    if (selection?.node === nodeId && selection.socket === port) emit(LAYER.mark, level, { type: 'highlight', x, y, w: Math.max(opts.w ?? portW(label), 18), h });
    emit(LAYER.port, level, {
      type: 'socket', key, x, y, w: opts.w ?? portW(label), label, kind, title, reach: true, edge: opts.edge,
      slot: isTypeSlot(rec, port), seal: opts.seal, wired: !!wire,
      outputHint: port === 'result' && nodes.get(nodeId)?.kind === 'floor' && !(wire && wireFits(A, wire.id)),
      fullLabel: label && label.endsWith('…') ? rec.valueLabel ?? rec.label : undefined,
      flags: { missing: rec.missing, error: !!fault || (!!rec.error && !rec.missing), capped: rec.capped, forced: rec.forced },
    });
    return level;
  }

  function outlet(nodeId, port, x, y, rec = {}, host, label = rec.label ?? '') {
    const level = rec.level ?? host;
    const key = `${nodeId}|${port}`;
    ports.set(key, { ...at({ x, y: y + M.port.h / 2 }, level), level });
    riser({ x, y }, host, level);
    const w = label ? portW(label) : M.port.nub + 6;
    if (selection?.node === nodeId && selection.outlet === port) emit(LAYER.mark, level, { type: 'highlight', x, y, w, h: M.port.h });
    emit(LAYER.port, level, { type: 'outlet', key, x, y, w, label, kind: rec.kind ?? 'belt', title: rec.label, reach: true, wired: wiredFrom.has(key),
      fullLabel: label && label !== rec.label ? rec.label : undefined });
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

  // Labels fit the reserved width; the tooltip keeps the whole formula.
  const cut = (label, width) => {
    if (M.textW(label) + M.port.pad <= width) return label;
    let n = label.length;
    while (n > 1 && M.textW(`${label.slice(0, n - 1)}…`) + M.port.pad > width) n--;
    return `${label.slice(0, n - 1)}…`;
  };
  const short = (label) => (!label ? '?' : label.length > 24 ? `${label.slice(0, 23)}…` : label);
  // On a closed block, a forced input is hidden unless a wire runs into it.
  // A Match's index inputs are always read off the scrutinee's type, as Lean
  // never asks for them, so even a detailed Match shows them only when wired.
  const shown = (id, p, full) => (full && !p.startsWith('index:')) || !A.sockets[id][p].forced || wireInto.has(`${id}|${p}`);
  // Ordinary connected inputs reduce to nubs; type inputs and the Match's
  // scrutinee keep their labels so their roles stay visible.
  const isTypeSlot = (rec, p) => /^(type:|resultType$|motive$)/.test(p) || (rec.kind === 'type' && p !== 'result');
  const labelFor = (rec, full, p) => {
    const label = rec.valueLabel ?? rec.label;
    if (full) return label ?? '';
    return isTypeSlot(rec, p) || p === 'scrutinee' || rec.missing || rec.capped ? short(label) : '';
  };
  const nubW = M.port.nub + 6;

  // Keep the space set aside on placement, even when solving changes the
  // labels or the player closes the block. A different socket schema needs a
  // new row.
  function reserve(id, ports, full, outLabel, detail = full) {
    const widths = ports.map((p) => {
      const label = labelFor(A.sockets[id][p], detail, p);
      return full || label ? formulaW(label) : nubW;
    });
    const outW = formulaW(outLabel);
    if (!view.reserved?.has(id)) return { widths, outW };
    const shape = ports.join('|');
    const before = view.reserved.get(id);
    if (before?.metrics === M && before.shape === shape) {
      // Inference can lengthen a label. A socket or outlet the player has
      // yet to wire grows, so its type stays readable. Once it is wired or
      // the checker fills it, it keeps its width, and a longer label is cut
      // to fit with the whole of it in the tooltip.
      const unwired = (p) => !A.sockets[id][p].forced && !wireInto.has(`${id}|${p}`);
      const widthsNow = widths.map((w, i) => (unwired(ports[i]) ? Math.max(w, before.widths[i]) : before.widths[i]));
      const outNow = wiredFrom.has(`${id}|out`) ? before.outW : Math.max(outW, before.outW);
      return { ...before, widths: widthsNow, outW: outNow };
    }
    const size = { metrics: M, shape, widths, outW };
    view.reserved.set(id, size);
    return size;
  }

  // Sockets in a row along a block's top edge.
  function row(ports, widths, x0, width, gap = M.port.gap) {
    // Centres a whole number of lanes apart, the first on the grid, and at
    // least two lanes apart, so the wires into neighbouring sockets keep a
    // gap between them (route.mjs DEFAULTS.apart).
    const cs = [];
    widths.forEach((w, i) => cs.push(i ? Math.max(cs[i - 1] + 2 * pitch, Math.ceil((cs[i - 1] + widths[i - 1] / 2 + gap + w / 2) / pitch) * pitch) : 0));
    const span = ports.length ? cs.at(-1) + widths[0] / 2 + widths.at(-1) / 2 : 0;
    const total = span + 2 * gap;
    const first = lane(x0 + (width - span) / 2 + (widths[0] ?? 0) / 2);
    const xs = new Map(ports.map((p, i) => [p, first + cs[i]]));
    return { xs, widths: new Map(ports.map((p, i) => [p, widths[i]])), total };
  }

  // Where a blueprint's outlet leaves its wall: at the bottom right corner,
  // or the left one when the inner output is near the right, so the outlet
  // never lines up with the output inside, which ends inside the wall.
  function bpOutletX(box, innerX) {
    const right = Math.floor((box.x + box.w - M.port.nub) / pitch) * pitch;
    const left = Math.ceil((box.x + M.port.nub) / pitch) * pitch;
    return right - innerX >= 2 * pitch ? right : left;
  }

  // A small block: the short label on the left; on the right the inputs
  // along the top run down as thin lines that join above the output, and
  // the Number and Build controls sit at the right end. The output keeps
  // its type's label, cut to fit a formula's width.
  function smallLayout(n) {
    const x = lane(n.x);
    const recs = A.sockets[n.id] ?? {};
    const ports = Object.keys(recs).filter((p) => shown(n.id, p, false) && !(n.kind === 'built' && p === 'fn')).sort(portOrder);
    const out = A.outlets[n.id]?.out;
    const application = A.applications?.[n.id];
    const number = n.kind === 'const' && !n.locked && numeral(n.name);
    const adjustable = (!n.locked && application?.total > 1) || number;
    const label = { const: n.kind === 'const' && shortLabel(n.name), sort: ['Prop', 'Type', 'Type 1'][n.sort], arrow: '→', self: 'Self', built: '' }[n.kind] ?? n.kind;
    const labelW = Math.max(label ? M.textW(label, S.labelSize) + 14 : 0, n.kind === 'built' ? 22 : 0);
    const portWidths = ports.map((p) => { const l = labelFor(recs[p], false, p); return l ? formulaW(l) : S.nub; });
    const flowW = Math.max(row(ports, portWidths, 0, 0, S.gap).total, 2 * pitch);
    const controlsW = number ? 40 : adjustable ? 64 : 0;
    const w = Math.ceil(Math.max(S.w, labelW + flowW + controlsW) / pitch) * pitch;
    const flow0 = x + labelW, flowEnd = x + w - controlsW;
    const { xs, widths } = row(ports, portWidths, flow0, flowEnd - flow0, S.gap);
    const outX = lane((flow0 + flowEnd) / 2);
    const h = S.h;
    const r = { x, y: n.y, w, h };
    const outLabel = cut(out?.label ?? '', formulaWidth);
    let bp = null;
    if (n.blueprint) {
      const B = M.bpBlock;
      const box = { x: x - B.side, y: n.y - B.top, w: w + 2 * B.side, h: h + B.top + B.bottom };
      const gaps = ports.filter((p) => !abstracted(n, p)).map((p) => [xs.get(p) - widths.get(p) / 2 - 3, xs.get(p) + widths.get(p) / 2 + 3]);
      bp = { box, gaps };
    }
    // Port pills hang mostly off the block, leaving its face to the label.
    const outY = (bp ? bp.box.y + bp.box.h : n.y + h) + S.hang;
    const bpX = bp ? bpOutletX(bp.box, outX) : outX;
    const flow = { xs: ports.map((p) => xs.get(p)), outX, y0: n.y, y1: n.y + h, joinY: n.y + Math.round(h / 2) };
    const controls = adjustable ? { x: flowEnd, y: n.y + (h - 18) / 2, w: controlsW - 2, h: 18 } : null;
    return { full: false, small: true, recs, ports, out, outLabel, deps: {}, lanes: [], label, labelW, outX, outY, bpX, w, h, xs, widths, r, bp, adjustable, number, flow, controls, box: bp?.box ?? r };
  }

  // A block's size and the place of each of its parts.
  function blockLayout(n) {
    if (isSmall(n.id)) return smallLayout(n);
    const x = lane(n.x);
    const full = detailed(n.id);
    const roomy = full || view.reserved?.has(n.id);
    const recs = A.sockets[n.id] ?? {};
    const ports = Object.keys(recs).filter((p) => shown(n.id, p, roomy) && !(n.kind === 'built' && p === 'fn')).sort(portOrder);
    const out = A.outlets[n.id]?.out;
    const application = A.applications?.[n.id];
    const number = n.kind === 'const' && !n.locked && numeral(n.name);
    const adjustable = (!n.locked && application?.total > 1) || number;
    const reserveOut = full || application?.count < application?.total;
    const { widths: reservedWidths, outW } = reserve(n.id, ports, roomy, reserveOut ? out?.label ?? '' : '', full);
    const deps = roomy ? A.deps[n.id] ?? {} : {};
    const lanes = Object.keys(deps).sort((a, b) => (a === 'out') - (b === 'out') || portOrder(a, b));
    const label = { const: n.kind === 'const' && blockLabel(n.name), sort: ['Prop', 'Type', 'Type 1'][n.sort], arrow: '→', self: 'Self', built: '' }[n.kind] ?? n.kind;
    const labelW = label ? M.textW(label, M.block.labelSize) + 28 : 0;
    const probe = row(ports, reservedWidths, 0, 0);
    const faceW = labelW + (deps.out ? outW + 12 : 0) + (number ? 56 : adjustable ? 120 : 0);
    const w = Math.ceil(Math.max(faceW, probe.total, outW + 30, M.block.minW) / pitch) * pitch;
    // Keep an inferred result label from widening a closed block or its zone.
    const outLabel = cut(out?.label ?? '', Math.min(formulaWidth, reserveOut ? outW : w - M.port.gap));
    // With a dependent result type, the outlet moves right of the label.
    const outX = deps.out ? Math.floor((x + w - Math.max(outW, portW(outLabel)) / 2 - 8) / pitch) * pitch : lane(x + w / 2);
    const h = lanes.length ? M.block.openH + lanes.length * M.block.lane : M.block.h;
    const { xs, widths } = row(ports, reservedWidths, x, w);
    const r = { x, y: n.y, w, h };
    let bp = null;
    if (n.blueprint) {
      const B = M.bpBlock;
      const box = { x: x - B.side, y: n.y - B.top, w: w + 2 * B.side, h: h + B.top + B.bottom };
      const gaps = ports.filter((p) => !abstracted(n, p)).map((p) => [xs.get(p) - widths.get(p) / 2 - 3, xs.get(p) + widths.get(p) / 2 + 3]);
      bp = { box, gaps };
    }
    const outY = bp ? bp.box.y + bp.box.h : n.y + h;
    const bpX = bp ? bpOutletX(bp.box, outX) : outX;
    return { full, recs, ports, out, outLabel, deps, lanes, label, labelW, outX, outY, bpX, w, h, xs, widths, r, bp, adjustable, number, box: bp?.box ?? r };
  }

  const layouts = new Map();
  const shifts = new Map();
  const placed = new Map();

  const inputDocks = floor.nodes.flatMap((n) => (n.docks ?? []).map((d) => ({
    zone: n.id, d, out: A.outlets[n.id]?.[`dock:${d.id}`] ?? {},
  })));
  const dockNames = new Map();
  // Compare inputs that can be used together. Sibling arms never share inputs.
  for (const { zone, d, out } of inputDocks) {
    const nameNeeded = out.namedInFormula || inputDocks.some((other) => other.d !== d &&
      ((out.label || '?') === (other.out.label || '?') || (out.typeKey && out.typeKey === other.out.typeKey)) &&
      (withinScope(nodes, zone, other.zone) || withinScope(nodes, other.zone, zone)));
    if (nameNeeded) dockNames.set(d, d.name);
  }
  const withName = (name, type) => name ? `${name} : ${type}` : type;
  function dockLayout(n, level) {
    return (n.docks ?? []).map((d) => {
      const out = A.outlets[n.id]?.[`dock:${d.id}`] ?? {};
      const name = dockNames.get(d);
      const type = out.label || '?';
      const nw = name ? M.textW(`${name} :`, M.dock.size) + 2 : 0;
      const tw = n.kind === 'arm' ? formulaW(type) : portW(type);
      // A typed dock keeps room on its left for its type socket.
      return { d, out, name, type, level: out.level ?? level, nw, tw, w: nw + tw + 24, side: typedDocks(n, d.id) ? M.port.h : 0 };
    });
  }

  // The header is staged by level, highest level first, so what a dock's
  // type depends on enters left of it; within a level docks keep binder
  // order. When all levels fit in one row of the floor's usual width, each
  // level takes its own stage of that row. Otherwise each level's header
  // starts with a compact raised stage naming each higher level's inputs,
  // after the floor's name, and its own docks follow, over the other
  // levels' places.
  const fixedFloor = floor.nodes.find((n) => n.kind === 'floor' && n.locked);
  function packDocks(docks) {
    const levels = [...new Set(docks.map((dock) => dock.level))].sort((a, b) => b - a);
    const rows = new Map(levels.map((l) => [l, docks.filter((dock) => dock.level === l)]));
    // A raised stage holds a chevron and an outlet for each input on its level.
    const labels = new Map(levels.map((l) => {
      const inputs = rows.get(l).map(({ d, out, name, type }) => {
        const full = name || type;
        const w = formulaW(full);
        return { d, out, full, description: withName(d.name, type), label: cut(full, w), w };
      });
      return [l, { inputs, stageW: 2 * pitch + inputs.reduce((w, i) => w + i.w + M.port.gap, -M.port.gap) }];
    }));
    const rowW = (row) => row.reduce((w, dock) => w + dock.w + dock.side, 0) + M.port.gap * (row.length - 1);
    const place = (row, x) => {
      for (const dock of row) {
        dock.x = x + dock.side + dock.w / 2;
        x += dock.w + dock.side + M.port.gap;
      }
    };
    const lead = M.textW(`∀ ${floor.name}`, M.zone.titleSize) + 16;
    const raised = (level) => {
      let x = lead;
      return levels.filter((l) => l > level).map((l) => {
        const x0 = x;
        x += labels.get(l).stageW + 2 * pitch;
        return { level: l, x0, x1: x };
      });
    };
    const staggered = (level, width) => {
      const up = raised(level);
      if (!up.length) return [];
      return [{ level, x0: 0, x1: lead }, ...up, { level, x0: up.at(-1).x1, x1: width }];
    };
    const stageGap = 4 * pitch;
    const fullW = levels.reduce((w, l) => w + rowW(rows.get(l)), 0) + stageGap * (levels.length - 1);
    if (levels.length < 2 || fullW + 2 * M.zone.pad <= SIZES.floor.w) {
      const width = Math.max(SIZES.floor.w, fullW + 2 * M.zone.pad, raised(-1).at(-1)?.x1 ?? 0);
      const stages = [];
      let x = (width - fullW) / 2;
      for (const l of levels) {
        stages.push({ level: l, x0: stages.length ? x - stageGap / 2 : 0 });
        place(rows.get(l), x);
        x += rowW(rows.get(l)) + stageGap;
        if (stages.length > 1) stages.at(-2).x1 = stages.at(-1).x0;
      }
      if (stages.length) stages.at(-1).x1 = width;
      return { width, labels, stagesAt: (level) => (stages.length > 1 ? stages : staggered(level, width)) };
    }
    const startAt = (level) => raised(level).at(-1)?.x1 ?? lead;
    const width = Math.max(SIZES.floor.w, startAt(0), ...levels.map((l) => startAt(l) + rowW(rows.get(l)) + 2 * M.zone.pad));
    for (const [level, row] of rows) {
      const start = startAt(level);
      place(row, start + (width - start - rowW(row)) / 2);
    }
    return { width, labels, stagesAt: (level) => staggered(level, width) };
  }

  // Measure containment and the explicit Fit action innermost first. Once
  // the arms are fitted, pack them before measuring their enclosing Match.
  const fitted = new Map();
  const fitSizes = new Map();
  const armTitleH = (n) => n.kind === 'arm' && n.docks.length ? 20 : 0;
  const controlsOn = (n) => n.kind === 'lambda' && !n.locked && (options.lambdaControls?.input || options.lambdaControls?.blueprint);
  const dockInset = (n) => armTitleH(n) + (controlsOn(n) ? 26 : isContainerZone(n) ? 22 : 0);
  // An arm's header is only as tall as its title and its inputs.
  const ARM_TITLE = M.zone.titleSize + 8;
  const armHeader = (n) => (n.docks.length ? ARM_TITLE + M.dock.h + 6 : ARM_TITLE + 4);
  const headerOf = (n) => (n.kind === 'arm' ? armHeader(n) : M.zone.header + dockInset(n));
  // A Match with arms has thin bands: the scrutinee forks to the arms
  // along the dispatch band's centre, and the results join along the
  // collect band's. FORK is the room between a band and the arms.
  const BAND = M.match.band ?? M.match.top;
  const FORK = 2 * pitch;
  const matchTop = (m) => (compactMatch(m) ? M.match.top : BAND);
  const matchBottom = (m) => (compactMatch(m) ? 0 : BAND);
  const walled = (n) => (n.kind === 'lambda' && n.blueprint) || n.kind === 'pi';
  const outerOf = (r) => ({ x: r.x - M.outer.side, y: r.y - M.outer.top, w: r.w + 2 * M.outer.side, h: r.h + M.outer.top + M.outer.bottom });
  const rectOf = (n) => ({ x: n.x, y: n.y, ...(fitted.get(n.id) ?? { w: n.w, h: n.h }) });
  const footprint = (n) => {
    if (layouts.has(n.id)) return layouts.get(n.id).box;
    return walled(n) ? outerOf(rectOf(n)) : rectOf(n);
  };
  const packedDocks = fixedFloor && dockLayout(fixedFloor, 0);
  const packed = fixedFloor && packDocks(packedDocks);
  const resultWidth = fixedFloor && portW(A.sockets[fixedFloor.id]?.result?.label ?? '');
  const playWidth = fixedFloor && Math.max(packed.width, resultWidth + 2 * M.zone.pad);
  let playResultX = playWidth / 2;
  const nesting = (id) => { let d = 0; for (let z = parent(id); z != null; z = parent(z)) d++; return d; };
  const containers = floor.nodes.filter((n) => isZone(n) || n.kind === 'match').sort((a, b) => nesting(b.id) - nesting(a.id));
  const childrenOf = new Map();
  for (const n of floor.nodes) {
    const z = parent(n.id);
    (childrenOf.get(z) ?? childrenOf.set(z, []).get(z)).push(n);
  }
  const armsOf = (id) => childrenOf.get(id) ?? [];
  function slide(n, dx, dy = 0) {
    n.x += dx;
    n.y += dy;
    if (placed.has(n.id)) {
      const p = placed.get(n.id);
      if (p !== n) { p.x += dx; p.y += dy; }
      layouts.set(n.id, blockLayout(p));
    }
    for (const c of childrenOf.get(n.id) ?? []) slide(c, dx, dy);
  }
  const sortedArms = (m) => [...armsOf(m.id)].sort((a, b) => a.x - b.x);
  function packArms(m) {
    let edge = m.x;
    for (const a of sortedArms(m)) {
      const dx = Math.ceil((edge + SIZES.arm.gap - a.x) / pitch) * pitch;
      // Arms hang just below the dispatch band, the fork's height apart.
      const dy = m.y + matchTop(m) + FORK - a.y;
      if (dx > 0 || dy) slide(a, Math.max(dx, 0), dy);
      edge = a.x + fitted.get(a.id).w;
    }
  }
  // Share spare width. Unless the Match was tidied, align the arm results above the collector.
  function stretchArms(m) {
    const arms = sortedArms(m);
    if (!arms.length) return;
    const last = arms.at(-1);
    const { w, h } = fitted.get(m.id);
    const slack = Math.max(0, m.x + w - M.zone.pad - last.x - fitted.get(last.id).w);
    const bottom = m.y + h - matchBottom(m) - FORK;
    let dx = 0;
    for (const [i, a] of arms.entries()) {
      if (dx) slide(a, dx);
      const next = i === arms.length - 1 ? slack : Math.floor(slack * (i + 1) / arms.length / pitch) * pitch;
      const size = fitted.get(a.id);
      fitted.set(a.id, { w: size.w + next - dx, h: m.compactArms ? size.h : Math.max(size.h, bottom - a.y) });
      dx = next;
    }
  }
  function armDocks(z, level) {
    let edge = z.x + M.zone.pad;
    return dockLayout(z, level).sort((a, b) => a.d.x - b.d.x).map((dock) => {
      const cx = Math.max(lane(z.x + dock.d.x), Math.ceil((edge + dock.w / 2) / pitch) * pitch);
      edge = cx + dock.w / 2 + M.port.gap;
      return { ...dock, x: cx - z.x };
    });
  }
  const matchCount = (n) => A.matches[n.id]?.ctors.length;
  const defaultMatchWidth = (n) => n.w === SIZES.match.w;
  const compactMatch = (n) => n.kind === 'match' && !armsOf(n.id).length &&
    (matchCount(n) === 0 || (matchCount(n) === undefined && defaultMatchWidth(n) && n.h === SIZES.match.h));
  function matchPorts(n, info = A.sockets[n.id] ?? {}) {
    const roomy = detailed(n.id) || view.reserved?.has(n.id);
    const ports = Object.keys(info).filter((p) => shown(n.id, p, roomy)).sort(portOrder);
    return { ports, widths: reserve(n.id, ports, roomy, '', detailed(n.id)).widths };
  }
  function baseSize(z) {
    if (z === fixedFloor) return { w: playWidth, h: SIZES.floor.h };
    if (z.kind === 'arm') {
      const w = Math.max(z.w, ...armDocks(z, levelOf(z.id)).map((d) => d.x + d.w / 2 + M.zone.pad));
      return { w, h: z.h };
    }
    if (hasValueGaps(z) || z.kind === 'pi') {
      const w = Math.max(z.w, ...dockLayout(z, levelOf(z.id)).map(({ d, w }) =>
        lane(z.x + d.x) - z.x + w / 2 + M.zone.pad));
      return { w, h: z.h };
    }
    if (z.kind !== 'match') return z;
    const count = matchCount(z);
    const { ports, widths } = matchPorts(z);
    const intake = row(ports, widths, 0, 0).total + pitch;
    const family = A.matches[z.id]?.family ?? '';
    const title = M.textW(family, M.zone.titleSize) + 3 * pitch;
    const outlet = formulaW(A.outlets[z.id]?.out?.label ?? '') + pitch;
    if (compactMatch(z)) return { w: Math.max(intake, title, outlet, 10 * pitch), h: M.match.top };
    if (count === 1 && defaultMatchWidth(z)) {
      return { w: Math.max(intake, title, outlet, SIZES.arm.w + 2 * SIZES.arm.gap), h: z.h };
    }
    return { w: Math.max(intake, outlet, z.w), h: z.h };
  }
  function fitContents(z, { w, h }, lockedOnly = false) {
    const bottom = z.kind === 'match' ? matchBottom(z) + FORK - M.port.h - M.zone.pad : M.zone.bottom;
    for (const c of childrenOf.get(z.id) ?? []) {
      // A block leaving an arm must not push the sibling it is heading into.
      if ((c.id === options.moving && z.kind !== 'floor') || (lockedOnly && !c.locked)) continue;
      const b = footprint(c);
      // Room below for the outlet and its label.
      w = Math.max(w, b.x + b.w + M.zone.pad - z.x);
      h = Math.max(h, b.y + b.h + M.port.h + M.zone.pad + bottom - z.y);
    }
    return { w, h };
  }
  function workSize(z) {
    const min = z.kind === 'match' && matchCount(z) === 1 ? baseSize(z) : SIZES[z.kind];
    const { w, h } = fitContents(z, min);
    let width = w;
    const docks = z.kind === 'arm' ? armDocks(z, levelOf(z.id)) : dockLayout(z, levelOf(z.id));
    for (const { d, x = d.x, w: dockW } of docks) {
      width = Math.max(width, lane(z.x + x) - z.x + dockW / 2 + M.zone.pad);
    }
    return { w: Math.max(baseSize(z).w, width + 3 * pitch), h: Math.max(z.h, h + 4 * pitch) };
  }

  // A block placed where it overlaps its zone's header or a neighbour in the
  // same zone (a block or a zone), counting the room its ports take, is drawn
  // pushed down or right, whichever is less; anywhere else it stays where it
  // was placed. Only what shows on the block's own level counts: a block on
  // another level, or a zone whose frame does not reach it, is no obstacle.
  // The block being dragged gives way to the others. Each zone's blocks are placed before the zone
  // is fitted around them, and after the zones inside it are fitted.
  // scene.shifts holds each push, for the interface to keep on drop.
  const gap = { x: 2 * pitch, y: 2 * pitch + 4 };
  const inside = (p, r) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;
  function spread(zid) {
    const z = zid == null ? null : nodes.get(zid);
    const zones = floor.nodes.filter((n) => (parent(n.id) ?? null) === zid && (isZone(n) || n.kind === 'match') && n.kind !== 'arm')
      .map((n) => ({ box: footprint(n), locked: n.locked, lo: levelOf(n.id), hi: Math.max(levelOf(n.id), contentMax.get(n.id) ?? 0) }));
    const blocks = floor.nodes.filter((n) => (parent(n.id) ?? null) === zid && !isZone(n) && n.kind !== 'match')
      .sort((a, b) => Number(!!b.locked) - Number(!!a.locked) || (a.id === options.dragging) - (b.id === options.dragging) || a.y - b.y || a.x - b.x);
    const placedBoxes = [];
    for (const n of blocks) {
      const L = blockLayout(n);
      let x = n.x, y = n.y;
      // Build's slot on the left takes its wire from the left.
      const room = n.kind === 'built' ? pitch : 0;
      const boxAt = () => ({ x: L.box.x + lane(x) - lane(n.x) - room, y: L.box.y + y - n.y, w: L.box.w + room, h: L.box.h });
      // A block over a zone it is not in is on its way in: that zone does not push it.
      const b0 = boxAt();
      const lv = levelOf(n.id);
      const done = [...zones.filter((zn) => (!n.locked || zn.locked) && zn.lo <= lv && lv <= zn.hi && !inside({ x: b0.x + b0.w / 2, y: b0.y + Math.min(b0.h / 2, 20) }, zn.box)).map((zn) => zn.box),
        ...placedBoxes.filter((pb) => pb.level === lv).map((pb) => pb.box)];
      if (z) {
        const rise = z.kind === 'arm' ? Math.max(0, ...L.ports.filter((p) => shown(n.id, p, L.full))
          .map((p) => (L.recs[p].level ?? lv) - lv)) : 0;
        // The highest chevron on an input link extends above the block's socket.
        // A small block's sockets hang above it, clear of the header's outlets.
        const base = L.small ? 2 * pitch : pitch;
        const clearance = rise ? Math.max(base, M.port.h / 2 + 24 + 7 * (rise - 1) + (L.small ? S.hang : 0)) : base;
        const top = z.y + headerOf(z) + clearance;
        if (boxAt().y < top) y += top - boxAt().y;
        // A drop near an arm's left edge must not leave the block over its sibling.
        const left = z.x + M.zone.pad;
        if (z.kind === 'arm' && n.id !== options.moving && boxAt().x < left) {
          x += Math.ceil((left - boxAt().x) / pitch) * pitch;
        }
      }
      for (let guard = 0; guard < 50; guard++) {
        const b = boxAt();
        const hit = done.find((o) => b.x < o.x + o.w + gap.x && o.x < b.x + b.w + gap.x && b.y < o.y + o.h + gap.y && o.y < b.y + b.h + gap.y);
        if (!hit) break;
        const right = hit.x + hit.w + gap.x - b.x, down = hit.y + hit.h + gap.y - b.y;
        if (right <= down) x += right; else y += down;
      }
      placedBoxes.push({ box: boxAt(), level: lv });
      const at = x === n.x && y === n.y ? n : { ...n, x, y };
      if (at !== n) shifts.set(n.id, { dx: lane(x) - lane(n.x), dy: y - n.y });
      placed.set(n.id, at);
      layouts.set(n.id, at === n ? L : blockLayout(at));
    }
  }
  // The imported model has no theme widths or analysis levels. Fit its
  // disjoint locked type trees to the actual side sockets. Reuse space on
  // different levels, or put a tree on a lower row if two would overlap.
  function fitStatementTypes(n, edge = 0) {
    const into = new Map(), occupied = [];
    for (const { from, to } of floor.wires) {
      if (from.port === 'out') (into.get(to.node) ?? into.set(to.node, []).get(to.node)).push(from.node);
    }
    const resultX = lane(n.x + playResultX) - resultWidth / 2 - 6 - M.port.h;
    const types = packedDocks.map((dock) => ({ dock, port: `type:${dock.d.id}`, x: lane(n.x + dock.x) - dock.w / 2 - M.port.h }));
    types.push({ port: 'resultType', x: resultX });
    const moved = new Set();
    for (const type of types) {
      const { dock, port } = type;
      let { x } = type;
      const from = wireInto.get(`${n.id}|${port}`)?.from;
      const src = nodes.get(from?.node);
      if (from?.port !== 'out' || !src?.locked || src.zone !== n.id) continue;
      const trees = new Set();
      function collect(id) {
        const c = nodes.get(id);
        if (!c?.locked || c.zone !== n.id || trees.has(c)) return;
        trees.add(c);
        for (const input of into.get(id) ?? []) collect(input);
      }
      collect(src.id);
      if ([...trees].some((c) => moved.has(c))) continue;
      const block = (c) => !isZone(c) && c.kind !== 'match';
      const boxes = [...trees].map((c) => block(c) ? blockLayout(c).box : footprint(c));
      const left = Math.min(...boxes.map((b) => b.x)), right = Math.max(...boxes.map((b) => b.x + b.w));
      const top = Math.min(...boxes.map((b) => b.y)), bottom = Math.max(...boxes.map((b) => b.y + b.h));
      const lo = Math.min(...Array.from(trees, (c) => levelOf(c.id)));
      const hi = Math.max(...Array.from(trees, (c) => Math.max(levelOf(c.id), contentMax.get(c.id) ?? 0)));
      const L = block(src) ? blockLayout(src) : null;
      const outletX = L ? L.bpX : walled(src) ? bpOutletX(outerOf(rectOf(src)), lane(src.x + src.resultX)) : lane(src.x + (src.resultX ?? src.w / 2));
      const minDX = Math.ceil((n.x + M.zone.pad + pitch - left) / pitch) * pitch;
      // If even the leftmost spot is tight, use spare room in the current
      // header stage or footer.
      const need = Math.ceil((outletX + minDX + 3 * pitch - x) / pitch) * pitch;
      if (need > 0) {
        const next = dock && packedDocks.find((d) => d.level === dock.level && d.x > dock.x);
        const edge = dock && packed.stagesAt(dock.level).find((st) => st.x0 <= dock.x && dock.x < st.x1)?.x1;
        const limit = dock
          ? Math.min(edge ?? packed.width, next ? next.x - next.w / 2 - next.side : packed.width) - dock.w / 2 - M.port.gap - pitch
          : playWidth - (M.port.beside ? resultWidth : resultWidth / 2) - M.zone.pad - pitch;
        const anchor = dock ? dock.x : playResultX;
        const shift = Math.max(0, Math.min(need, Math.floor((limit - anchor) / pitch) * pitch));
        if (dock) dock.x += shift;
        else playResultX += shift;
        x += shift;
      }
      const rightDX = Math.floor((n.x + playWidth - M.zone.pad - right) / pitch) * pitch;
      const nearDX = Math.max(minDX, Math.floor((x - 3 * pitch - outletX) / pitch) * pitch);
      let maxDX = nearDX;
      if (edge && lo <= 1) maxDX = (edge > 0) === (port === 'resultType') ? Math.max(minDX, rightDX) : minDX;
      const gapX = 2 * pitch, gapY = 4 * pitch, height = bottom - top;
      const peers = occupied.filter((b) => lo <= b.hi && b.lo <= hi);
      const firstY = n.y + M.zone.header + 3 * pitch;
      const baseY = port === 'resultType' ? Math.max(firstY, SIZES.floor.h + n.y - height - gapY - M.zone.bottom) : firstY;
      // Try the spot nearest the socket first, then the left edges of
      // neighboring trees. Prefer fitting on an earlier row to a shorter wire.
      let dx = maxDX, y = Infinity;
      for (const candidate of [maxDX, ...peers.map((b) => Math.floor((b.left - gapX - right) / pitch) * pitch)]) {
        if (candidate < minDX || candidate > maxDX) continue;
        let cy = baseY;
        for (const b of peers.filter((b) => left + candidate < b.right + gapX && b.left < right + candidate + gapX).sort((a, b) => a.top - b.top)) {
          if (cy < b.bottom + gapY && cy + height + gapY > b.top) cy = b.bottom + gapY;
        }
        if (cy < y || (cy === y && candidate > dx)) { dx = candidate; y = cy; }
      }
      // Keep the result in reach on the ground floor. If the preferred
      // position would grow the floor, try other rows and both sides of peers.
      const lastY = n.y + SIZES.floor.h - M.zone.bottom - M.zone.pad - M.port.h - height;
      if (y > lastY) {
        const columns = [dx, minDX, rightDX, ...peers.flatMap((b) => [Math.floor((b.left - gapX - right) / pitch) * pitch,
          Math.ceil((b.right + gapX - left) / pitch) * pitch])];
        for (const cx of columns.filter((c) => minDX <= c && c <= rightDX).sort((a, b) => Math.abs(a - maxDX) - Math.abs(b - maxDX))) {
          const others = peers.filter((b) => left + cx < b.right + gapX && b.left < right + cx + gapX);
          const rows = [firstY, Math.min(baseY, lastY), ...others.flatMap((b) => [b.bottom + gapY, b.top - gapY - height])];
          const cy = rows.filter((r) => r >= firstY && r <= lastY && others.every((b) => r >= b.bottom + gapY || r + height + gapY <= b.top))
            .sort((a, b) => Math.abs(a - baseY) - Math.abs(b - baseY))[0];
          if (cy !== undefined) { dx = cx; y = cy; break; }
        }
      }
      function move(c) {
        c.x += dx;
        c.y += y - top;
        for (const child of childrenOf.get(c.id) ?? []) if (child.locked) move(child);
      }
      for (const c of trees) { move(c); moved.add(c); }
      occupied.push({ left: left + dx, right: right + dx, top: y, bottom: y + height, lo, hi });
    }
  }
  function fit() {
    for (const z of containers) {
      if (z.kind === 'match') packArms(z);
      spread(z.id);
      const base = baseSize(z), held = options.heldSizes?.get(z.id);
      fitted.set(z.id, fitContents(z, held ? { w: Math.max(base.w, held.w), h: Math.max(base.h, held.h) } : base));
      if (!z.locked && !compactMatch(z)) fitSizes.set(z.id, workSize(z));
      if (z.kind === 'match') stretchArms(z);
    }
    spread(null);
  }
  if (fixedFloor) {
    const positions = () => ({ nodes: floor.nodes.map(({ x, y }) => ({ x, y })), docks: packedDocks.map(({ x }) => x), result: playResultX });
    const restore = ({ nodes, docks, result }) => {
      floor.nodes.forEach((n, i) => Object.assign(n, nodes[i]));
      packedDocks.forEach((d, i) => { d.x = docks[i]; });
      playResultX = result;
      for (const map of [layouts, shifts, placed, fitted]) map.clear();
    };
    const original = positions();
    fitStatementTypes(fixedFloor);
    const preferred = positions();
    fit();
    const bounds = { w: playWidth, h: SIZES.floor.h };
    const statementSize = () => fitContents(fixedFloor, bounds, true);
    const { w: width, h: initialHeight } = statementSize();
    let height = initialHeight;
    if (height > bounds.h) {
      // If the trees crowd each other around the sockets, try putting
      // input and result types on opposite sides before growing the floor.
      let best = preferred;
      let kept = false;
      for (const edge of [1, -1]) {
        restore(original);
        fitStatementTypes(fixedFloor, edge);
        const beforeFit = positions();
        fit();
        const { w, h } = statementSize();
        kept = h < height && w <= width;
        if (kept) { height = h; best = beforeFit; }
        if (height <= bounds.h) break;
      }
      if (!kept) { restore(best); fit(); }
    }
  } else fit();
  if (options.measure) {
    const geometry = new Map(floor.nodes.map((n) => [n.id, footprint(n)]));
    const clearance = new Map(floor.nodes.map((n) => {
      const b = geometry.get(n.id);
      const layout = layouts.get(n.id);
      // Keep the port terminals out of the adjacent routing corridor.
      const vertical = layout || n.kind === 'match' || walled(n) ? M.port.h / 2 + (layout?.small ? S.hang : 0) : 0;
      const side = n.kind === 'built' ? pitch : 0;
      return [n.id, { x: b.x - side, w: b.w + side, y: b.y - vertical, h: b.h + 2 * vertical }];
    }));
    const zones = new Map(containers.map((z) => {
      const match = z.kind === 'match';
      const title = match ? M.textW(A.matches[z.id]?.family ?? 'Match', M.zone.titleSize) + 3 * pitch : 0;
      return [z.id, {
        size: fitted.get(z.id),
        width: match ? Math.max(baseSize({ ...z, w: 0, h: 0 }).w, title) : controlsOn(z) ? 168 : 0,
        top: match ? matchTop(z) + FORK : headerOf(z),
        bottom: match ? matchBottom(z) + FORK : M.zone.bottom + M.port.h,
        docks: dockLayout(z, levelOf(z.id)),
        compact: compactMatch(z),
      }];
    }));
    const positions = new Map(floor.nodes.map((n) => [n.id, placed.get(n.id) ?? n]));
    return { geometry, clearance, zones, positions };
  }
  // The floor is the whole board: it fills the board's visible area
  // (view.board, in scene units) and grows past it with its contents.
  // Expanded, every level's frame is the floor's, each shifted, and
  // together they fill the board.
  const root = floor.nodes.find((n) => n.kind === 'floor');
  const spanX = Math.abs(offset(maxLevel).x - offset(0).x), spanY = Math.abs(offset(maxLevel).y - offset(0).y);
  if (root && view.board) {
    const r = rectOf(root);
    fitted.set(root.id, { w: Math.max(r.w, view.board.w - 2 * EDGE - spanX), h: Math.max(r.h, view.board.h - 2 * EDGE - spanY) });
  }

  function frames(n, level, item, stagesAt) {
    const root = n.kind === 'floor';
    const layer = root ? LAYER.floor : LAYER.zone;
    emit(layer, level, stagesAt ? { ...item, stages: stagesAt(level) } : item);
    const top = Math.max(contentMax.get(n.id) ?? level, root ? maxLevel : level);
    for (let l = level + 1; l <= top; l++) {
      // Only nested zones become echoes above their own level. The floor
      // has the same frame on every level, including in the expanded view.
      emit(layer, l, root ? { ...item, stages: stagesAt?.(l), resizable: false }
        : { ...item, echo: true, selectOnly: item.selectOn === l, resizable: false, outer: null, title: '' });
    }
  }

  function zone(n) {
    const level = levelOf(n.id);
    const r = rectOf(n);
    const compact = n === fixedFloor;
    const sockets = A.sockets[n.id] ?? {};
    const docks = compact ? packedDocks : n.kind === 'arm' ? armDocks(n, level) : dockLayout(n, level);
    const resultX = compact ? playResultX : n.resultX;
    // On the focused level, a raised stage's chevrons lead to its level and
    // its inputs are outlets on the stage's lip, so a wire can come down the
    // step from them to this level.
    const raisedInputs = (st) => {
      const { inputs, stageW } = packed.labels.get(st.level);
      let x = n.x + (st.x0 + st.x1 - stageW) / 2;
      const markX = x + pitch;
      x += 2 * pitch;
      return { markX, inputs: inputs.map((i) => {
        const cx = lane(x + i.w / 2);
        x = cx + i.w / 2 + M.port.gap;
        return { ...i, x: cx };
      }) };
    };
    const shownRaised = (l) => compact && !view.expanded && l === view.focus;
    const stagesAt = compact ? (l) => packed.stagesAt(l).map((st) => ({
      level: st.level, x0: n.x + st.x0, x1: n.x + st.x1,
      ...(shownRaised(l) && st.level > l ? { markX: raisedInputs(st).markX } : {}),
    })) : null;
    const outer = walled(n) ? outerOf(r) : null;
    boxes.set(n.id, outer ?? r);
    const role = n.kind === 'lambda' && n.blueprint ? 'blueprint' : n.kind;
    const title = { floor: floor.name, arm: n.ctor, ...CONTAINER_ZONES }[n.kind] ?? '';
    const gaps = [];
    const H = headerOf(n);
    for (const { d, out, name, type, level: dl, nw, tw, w, x = d.x } of docks) {
      const cx = lane(r.x + x);
      const cy = n.kind === 'arm' ? r.y + ARM_TITLE + M.dock.h / 2 + 2 : r.y + dockInset(n) + M.zone.header / 2 + 6;
      const typeLabel = cut(type, tw);
      const dr = { x: cx - w / 2, y: cy - M.dock.h / 2, w, h: M.dock.h };
      if (n.kind === 'arm' && level <= view.focus && dl > view.focus && visibility(dl) === 'hidden') {
        emit(LAYER.port, view.focus, { type: 'armStage', rect: dr, target: dl, rise: dl - view.focus,
          label: name || typeLabel, fullLabel: !name && typeLabel !== type ? type : undefined });
      }
      const slot = { x: dr.x + nw + 12, y: cy - M.port.h / 2, w: tw, h: M.port.h };
      const inferredType = n.kind === 'lambda' && typedDocks(n, d.id) && !wireInto.has(`${n.id}|type:${d.id}`);
      const dockTitle = [inferredType && (typeLabel === '?' ? 'Type not yet inferred' : `Inferred type: ${typeLabel}`),
        canRenameDock(n) && 'Rename input (double-click or F2 after selecting)'].filter(Boolean).join('\n');
      // Ghost outlets remain reachable without mixing their labels into the focused row.
      if (!(compact && visibility(dl) === 'ghost')) emit(LAYER.port, dl, {
        type: 'dock', key: `${n.id}|${d.id}`, rect: dr, slot, name, typeLabel, kind: out.kind,
        title: dockTitle,
        fullLabel: !name || typeLabel !== type ? withName(d.name, type) : undefined,
        selected: selection?.node === n.id && selection.dock === d.id,
      });
      outlet(n.id, `dock:${d.id}`, cx, r.y + H, out, dl, '');
      // A dock's type plugs into its left side, so it enters from where
      // what it depends on is, and runs internally under the name into its
      // type slot, apart from the value leaving below. On the type's own
      // level the slot shows again, so the type stays next to its socket.
      if (typedDocks(n, d.id)) {
        const rec = sockets[`type:${d.id}`];
        const tl = rec?.level ?? dl + 1;
        const sx = dr.x - M.port.h / 2;
        socket(n.id, `type:${d.id}`, sx, cy, rec, dl, { label: '', w: 18, edge: 'left', title: n.kind === 'lambda' ? (name ? `Type of ${name}` : 'Input type') : undefined });
        const under = dr.y + dr.h - 3;
        emit(LAYER.route, tl, { type: 'internal', points: [{ x: dr.x, y: cy }, { x: dr.x + 4, y: cy }, { x: dr.x + 4, y: under }, { x: slot.x + slot.w / 2, y: under }, { x: slot.x + slot.w / 2, y: slot.y + slot.h }] });
        emit(LAYER.port, tl, { type: 'slot', x: slot.x + slot.w / 2, y: cy, w: slot.w, label: typeLabel, kind: 'type' });
      }
      if (hasValueGaps(n) && !abstracted(n, `gap:${d.id}`)) {
        // An argument given in place enters through a gap above its dock.
        const gy = outer ? outer.y : r.y;
        const container = isContainerZone(n);
        const label = container ? 'container' : 'value';
        const width = portW(label);
        if (outer) gaps.push([cx - width / 2, cx + width / 2]);
        const rec = sockets[`gap:${d.id}`];
        socket(n.id, `gap:${d.id}`, cx, gy, rec, level, { label, w: width,
          title: container ? rec?.label || label : name ? `Value for ${name}` : 'Input value' });
        emit(LAYER.route, rec?.level ?? level, { type: 'route', points: [{ x: cx, y: gy + 8 }, { x: cx, y: dr.y }] });
      }
    }
    if (shownRaised(view.focus)) {
      for (const st of packed.stagesAt(view.focus)) {
        if (st.level <= view.focus) continue;
        for (const { d, out, x, w, label, full, description } of raisedInputs(st).inputs) {
          const key = `${n.id}|dock:${d.id}`;
          const y = r.y + headerOf(n);
          // The dock's own outlet is on a hidden level; wires leave from here.
          ports.set(key, { x, y: y + M.port.h / 2, level: st.level, stage: view.focus });
          if (selection?.node === n.id && selection.outlet === `dock:${d.id}`) emit(LAYER.mark, view.focus, { type: 'highlight', x, y, w, h: M.port.h });
          emit(LAYER.port, view.focus, {
            type: 'outlet', key, x, y, w, label, kind: out.kind ?? 'belt', reach: true, above: st.level - view.focus,
            title: `${description}, an input on ${canvasFloorName(st.level)}`,
            fullLabel: label !== full ? full : undefined,
          });
        }
      }
    }
    if (n.kind !== 'arm') {
      frames(n, level, { type: 'zone', id: n.id, role, rect: r, outer, header: H, bottom: M.zone.bottom, title, gaps,
        selected: isSelected(n.id), movable: n.kind !== 'floor', resizable: !compact }, stagesAt);
    }
    if (controlsOn(n) && visibility(level) === 'vivid') {
      const controls = [];
      if (options.lambdaControls.input) controls.push({ action: 'add-input', label: 'Add input' });
      if (options.lambdaControls.blueprint) controls.push({ action: 'blueprint', label: 'Blueprint', pressed: String(!!n.blueprint) });
      emit(LAYER.mark, level, { type: 'machineControls', id: n.id, rect: { x: r.x + 8, y: r.y + 10, w: 155, h: 22 }, controls });
    }
    const rx = lane(r.x + resultX);
    const ry = r.y + r.h - M.zone.result;
    // The result's type stays inside its zone: cut at the zone's edges.
    const room = M.port.beside ? r.x + r.w - rx - 10 : 2 * Math.min(rx - r.x, r.x + r.w - rx) - 12;
    const limit = n.kind === 'arm' ? Math.min(room, formulaWidth) : room;
    const resultLabel = compact ? sockets.result?.label ?? '' : cut(sockets.result?.label ?? '', Math.max(limit, M.port.min));
    const resultW = Math.min(portW(resultLabel), Math.max(room, M.port.min));
    // Inside a blueprint the body ends at a recessed result slot, not
    // another outlet. The same slot accepts and replaces the body wire.
    socket(n.id, 'result', rx, ry, sockets.result, level, { label: resultLabel, w: resultW, seal: !!outer });
    if (n.kind === 'floor') {
      // The output's type plugs into the output's left side, wired
      // internally into it. On the type's own level the output's type shows
      // in a slot where the output is, so the type is linked to it there too.
      const ux = rx, uy = ry;
      const half = Math.max(resultW, 14) / 2;
      const rec = sockets.resultType;
      const tx = ux - half - 6 - M.port.h / 2;
      socket(n.id, 'resultType', tx, uy, rec, level, { label: '', w: 18, edge: 'left' });
      const tl = rec?.level ?? level + 1;
      emit(LAYER.route, tl, { type: 'internal', points: [{ x: ux - half - 6, y: uy }, { x: ux - half, y: uy }] });
      const typeLabel = sockets.result?.label ?? '';
      if (typeLabel) emit(LAYER.port, tl, { type: 'slot', x: ux, y: uy, w: portW(typeLabel), label: typeLabel, kind: 'type' });
    }
    if (hasValueGaps(n) && !n.blueprint) {
      // Used in place: the result passes through its gap.
      emit(LAYER.route, level, { type: 'route', points: [{ x: rx, y: ry + 8 }, { x: rx, y: r.y + r.h - 8 }] });
      outlet(n.id, 'out', rx, r.y + r.h, A.outlets[n.id]?.out, level);
    }
    if (outer) {
      // The whole inner zone is the value; only the function leaves, at a
      // corner of the outer wall away from the inner output.
      const ox = bpOutletX(outer, rx);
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
    frames(a, level, { type: 'zone', id: a.id, role: 'arm', rect: r, header: headerOf(a), bottom: M.zone.bottom, title: a.ctor,
      selected: isSelected(a.id), movable: true, resizable: true });
    const ax = r.x + r.w / 2;
    const { dx, top, cx, bottom } = flow;
    emit(LAYER.route, level, { type: 'route', points: [{ x: dx, y: top }, { x: ax, y: top }, { x: ax, y: r.y }] });
    const rx = lane(r.x + a.resultX);
    emit(LAYER.route, level, { type: 'route', points: [{ x: rx, y: r.y + r.h - M.zone.result + M.port.h / 2 }, { x: rx, y: bottom },
      { x: cx, y: bottom }] });
  }

  function match(m) {
    const level = levelOf(m.id);
    const r = rectOf(m);
    boxes.set(m.id, r);
    const info = A.matches[m.id];
    const empty = compactMatch(m);
    const recs = A.sockets[m.id] ?? {};
    const full = detailed(m.id);
    const { ports, widths: reservedWidths } = matchPorts(m, recs);
    const { xs, widths } = row(ports, reservedWidths, r.x, r.w);
    const socketLevels = [];
    for (const p of ports) if (shown(m.id, p, full)) {
      const label = cut(labelFor(recs[p], full, p), widths.get(p));
      socketLevels.push(socket(m.id, p, xs.get(p), r.y, recs[p], level, { label, w: label ? widths.get(p) : nubW }));
    }
    frames(m, level, { type: 'zone', id: m.id, role: 'match', rect: r, header: matchTop(m), bottom: matchBottom(m),
      title: empty ? info?.family ?? 'Match' : '', thin: !empty, selected: isSelected(m.id), movable: true, resizable: !empty,
      selectOn: selectFromSocket(m, level, socketLevels) ? view.focus : undefined });
    const cx = lane(r.x + r.w / 2);
    const dx = xs.get('scrutinee') ?? cx;
    // The fork and the join run along the bands' centres.
    const top = r.y + (empty ? M.match.top / 2 : BAND / 2);
    const bottom = r.y + r.h - BAND / 2;
    // The tracks themselves feed the bands; no extra socket at either end.
    emit(LAYER.route, level, { type: 'route', points: [{ x: dx, y: r.y + M.port.h / 2 }, { x: dx, y: top }] });
    if (!empty) emit(LAYER.route, level, { type: 'route', points: [{ x: cx, y: bottom }, { x: cx, y: r.y + r.h - M.port.h / 2 }] });
    const out = A.outlets[m.id]?.out;
    outlet(m.id, 'out', cx, r.y + r.h, out, level, cut(out?.label ?? '', formulaWidth));
    if (A.nodeErrors[m.id] && !empty) emit(LAYER.mark, level, { type: 'error', x: r.x + 8, y: bottom - 14, text: A.nodeErrors[m.id], advice: A.nodeAdvice?.has(m.id) });
    for (const a of armsOf(m.id)) arm(a, m, { dx, top, cx, bottom });
  }

  function block(n) {
    const L = levelOf(n.id);
    const role = A.roles[n.id] ?? 'const';
    const { full, small, recs, ports, out, outLabel, deps, lanes, label, labelW, outX, outY, bpX, w, h, xs, widths, r, bp, adjustable, number, flow, controls } = layouts.get(n.id);
    boxes.set(n.id, bp?.box ?? r);
    const labelX = lanes.length || adjustable || small ? r.x + labelW / 2 : r.x + w / 2;
    const plate = {
      type: 'block', id: n.id, role, rect: r, label, labelX, labelY: lanes.length ? n.y + h - 10 : n.y + h / 2 + (small ? 4 : 5),
      selected: isSelected(n.id), bp, small, flow,
    };
    const socketLevels = [];
    for (const p of ports) if (shown(n.id, p, full)) {
      const label = cut(labelFor(recs[p], full, p), widths.get(p));
      socketLevels.push(socket(n.id, p, xs.get(p), small ? n.y - S.hang : n.y, recs[p], L, { label, w: label ? widths.get(p) : small ? S.nub : nubW }));
    }
    // Build's function plugs into a slot on its left side.
    if (n.kind === 'built') socketLevels.push(socket(n.id, 'fn', (bp?.box ?? r).x, n.y + h / 2, recs.fn, L, { label: '', w: M.block.slot, edge: 'left' }));
    // A focused socket gives access to its block, even when the plate is on a lower floor.
    const selectOnly = selectFromSocket(n, L, socketLevels);
    emit(LAYER.block, L, { ...plate, selectOnly });
    if (selectOnly && visibility(L) === 'hidden') emit(LAYER.blockEcho, view.focus, { ...plate, type: 'blockEcho', selectOnly });
    if (small && controls && visibility(L) === 'vivid') {
      const { count, total } = A.applications?.[n.id] ?? {};
      emit(LAYER.mark, L, { type: 'machineControls', id: n.id, rect: controls, small: true, controls: number ? [
        { action: 'number-less', label: 'Count down by one', text: '−', disabled: !canStepNumber(n, -1) },
        { action: 'number-more', label: 'Count up by one', text: '+' },
      ] : [
        { action: 'apply-less', label: 'Apply one fewer input', text: '−', disabled: !canSetBuildArity(floor, n, count - 1, total) },
        { text: `${count}/${total}` },
        { action: 'apply-more', label: 'Apply one more input', text: '+', disabled: !canSetBuildArity(floor, n, count + 1, total) },
      ] });
    } else if (number && visibility(L) === 'vivid') {
      emit(LAYER.mark, L, { type: 'machineControls', id: n.id, rect: { x: r.x + w - 56, y: r.y + h - 30, w: 50, h: 22 }, controls: [
        { action: 'number-less', label: 'Count down by one', text: '−', disabled: !canStepNumber(n, -1) },
        { action: 'number-more', label: 'Count up by one', text: '+' },
      ] });
    } else if (adjustable && visibility(L) === 'vivid') {
      const { count, total } = A.applications[n.id];
      emit(LAYER.mark, L, { type: 'machineControls', id: n.id, rect: { x: r.x + w - 84, y: r.y + h - 30, w: 78, h: 22 }, controls: [
        { action: 'apply-less', label: 'Apply one fewer input', text: '−', disabled: !canSetBuildArity(floor, n, count - 1, total) },
        { text: `${count}/${total}` },
        { action: 'apply-more', label: 'Apply one more input', text: '+', disabled: !canSetBuildArity(floor, n, count + 1, total) },
      ] });
    }
    if (bp) {
      // The block's own output ends at a seal inside the wall; the function
      // leaves through the outlet at the wall's corner.
      emit(LAYER.port, L, { type: 'gate', role: 'seal', id: n.id, x: outX, y: n.y + h + 3 });
      outlet(n.id, 'out', bpX, outY, out, L, outLabel);
    } else outlet(n.id, 'out', outX, outY, out, L, outLabel);
    // In detail, each type that depends on inputs sits in a slot a level
    // above its port, with internal wiring from the inputs it depends on.
    if (full) lanes.forEach((p, i) => {
      const isOut = p === 'out';
      const portLevel = isOut ? L : recs[p]?.level ?? L;
      const slotLevel = portLevel + 1;
      const sx = isOut ? outX : xs.get(p);
      const sy = isOut ? n.y + h - 18 : n.y + M.block.slotRow;
      // A slot names the type only where its port shows something else (a
      // filled-in value); otherwise the label would repeat the port's, just
      // above it, and crowd the level's own sockets.
      const slotLabel = isOut || !recs[p]?.forced ? '' : recs[p].type ?? '';
      const label = cut(slotLabel, formulaWidth);
      emit(LAYER.port, slotLevel, { type: 'slot', x: sx, y: sy, w: formulaW(slotLabel), label, kind: 'type',
        fullLabel: label !== slotLabel ? slotLabel : undefined });
      const portY = isOut ? n.y + h : n.y;
      emit(LAYER.route, slotLevel, { type: 'riser', from: at({ x: sx, y: sy + (isOut ? 8 : -8) }, slotLevel), to: at({ x: sx, y: portY }, portLevel) }, { raw: true });
      const laneY = n.y + M.block.laneTop + i * M.block.lane;
      for (const d of deps[p]) {
        if (!xs.has(d)) continue;
        emit(LAYER.route, slotLevel, { type: 'internal', points: [{ x: xs.get(d), y: n.y + 8 }, { x: xs.get(d), y: laneY }, { x: sx, y: laneY }, { x: sx, y: sy + (isOut ? -8 : 8) }] });
      }
    });
    if (A.nodeErrors[n.id]) emit(LAYER.mark, L, { type: 'error', x: r.x, y: outY + 30, text: A.nodeErrors[n.id] });
  }

  const ordered = [...floor.nodes].sort((a, b) => depth(nodes, a) - depth(nodes, b));
  for (const n of ordered) {
    if (n.kind === 'match') mute(statement(n), () => match(n));
    else if (n.kind === 'arm') continue;
    else if (isZone(n)) mute(statement(n), () => zone(n));
  }
  for (const n of ordered) if (!isZone(n) && n.kind !== 'match') mute(statement(n), () => block(placed.get(n.id)));
  const routes = wires();

  // Every outlet's wires on a shown level form one net, routed as a tree:
  // shared chains end at junctions, and each wire's own chain ends at its
  // socket, with the chains back to its outlet as its hit path. A captured
  // value enters each zone through a gate in its side wall.
  function wires() {
    const nets = new Map();
    for (const w of floor.wires) {
      // A statement wire from a dock to the floor's own type sockets only
      // repeats the socket's label, and would cross the whole floor.
      if (w.locked && w.from.node === w.to.node && nodes.get(w.to.node)?.kind === 'floor') continue;
      const srcKey = `${w.from.node}|${w.from.port}`;
      const a = ports.get(srcKey);
      const b = ports.get(`${w.to.node}|${w.to.port}`);
      if (!a || !b || !nodes.has(w.from.node) || !nodes.has(w.to.node)) continue;
      const level = A.wireLevels[w.id] ?? a.level;
      const kind = A.wireKinds[w.id] ?? A.sockets[w.to.node]?.[w.to.port]?.kind ?? 'belt';
      if (visibility(level) === 'hidden' && fromStage(w) && a.stage !== undefined && visibility(b.level) === 'vivid') {
        // From an input on a raised stage of the focused level: the wire
        // comes down the step to its socket on this level.
        const net = nets.get(srcKey) ?? nets.set(srcKey, { key: srcKey, kind, level: a.stage, vis: 'vivid', src: { x: a.x, y: a.y }, from: w.from, targets: [] }).get(srcKey);
        net.targets.push({ wire: w.id, b: { x: b.x, y: b.y, edge: b.edge }, to: w.to, kind, err: A.wireErrors[w.id], locked: !!w.locked });
        continue;
      }
      if (visibility(level) === 'hidden') {
        // The wire runs on a level that is not shown; mark where it comes down.
        if (visibility(b.level) === 'vivid' && level > b.level) emit(LAYER.wire, b.level, { type: 'link', x: b.x, y: b.y, n: level - b.level, edge: b.edge, kind, target: level, title: `Wired from ${canvasFloorName(level)}` }, { raw: true });
        continue;
      }
      const net = nets.get(srcKey) ?? nets.set(srcKey, { key: srcKey, kind, level, vis: visibility(level), src: { x: a.x, y: a.y }, from: w.from, targets: [] }).get(srcKey);
      net.targets.push({ wire: w.id, b: { x: b.x, y: b.y, edge: b.edge }, to: w.to, kind, err: A.wireErrors[w.id], locked: !!w.locked });
    }
    const sigOf = (net) => JSON.stringify([net.level, net.vis, net.src, net.targets.map((t) => [t.wire, t.b])]);
    const list = [...nets.values()];
    for (const net of list) {
      net.sig = sigOf(net);
      const before = options.previous?.get(net.key);
      if (before?.sig === net.sig) net.fixed = before;
    }
    const routed = route(list, { items, ports }, nodes, { pitch, portH: M.port.h, expanded: view.expanded });
    const routes = new Map();
    for (const net of list) {
      const r = routed.get(net.key);
      routes.set(net.key, { ...r, sig: net.sig, nodes: [net.from.node, ...net.targets.map((t) => t.to.node)] });
      const { level, kind } = net;
      muted = net.targets.every((t) => t.locked);
      r.chains.forEach((c, i) => {
        if (![...r.ends.values()].includes(i)) emit(LAYER.wire, level, { type: 'wire', net: net.key, points: c.points, kind }, { raw: true });
      });
      for (const j of r.junctions) emit(LAYER.wire, level, { type: 'junction', x: j.x, y: j.y, kind }, { raw: true });
      for (const g of r.gates) {
        emit(LAYER.port, level, { type: 'gate', role: 'capture', x: g.x, y: g.y }, { raw: true });
        // Inside a Match arm the value's type is rewritten by the arm's
        // constructor indices (analyze.mjs refinedTypes): show it at the gate.
        const label = net.targets.map((t) => A.refinedTypes?.[t.wire]?.[g.zone]).find(Boolean);
        if (label) emit(LAYER.mark, level, { type: 'refined', x: g.x, y: g.y, side: g.side, label, kind }, { raw: true });
      }
      for (const t of net.targets) {
        const c = r.ends.get(t.wire);
        let points, hit = null;
        if (c === undefined) {
          // Unrouted, which can happen where several levels' frames pack one
          // place: a plain right-angled wire.
          const a = net.src, b = t.b, my = (a.y + b.y) / 2, bx = b.x + (b.edge ? (b.edge === 'left' ? -pitch : pitch) : 0);
          points = [a, { x: a.x, y: my }, { x: bx, y: my }, { x: bx, y: b.y }, ...(b.edge ? [b] : [])];
        } else {
          points = r.chains[c].points;
          const path = [];
          for (let s = r.chains[c].start; s !== 'src';) {
            const up = r.chains.find((ch) => ch.end === s);
            if (!up) break;
            path.unshift(...(path.length ? up.points.slice(0, -1) : up.points));
            s = up.start;
          }
          if (path.length) hit = path;
        }
        const selected = selection?.wire === t.wire;
        mute(t.locked, () => {
          emit(LAYER.wire, level, { type: 'wire', id: t.wire, net: net.key, points, hit, kind: t.kind, err: t.err, selected }, { raw: true });
          if (t.err) emit(LAYER.fault, level, { type: 'wireFault', points, hit, selected }, { raw: true });
        });
      }
    }
    muted = false;
    return routes;
  }

  // What the board shows: the floor's frames on every level, and a thin
  // edge so its walls show whole.
  const fr = root ? rectOf(root) : { x: 0, y: 0, ...SIZES.floor };
  const x0 = Math.min(offset(0).x, offset(maxLevel).x), y0 = Math.min(offset(0).y, offset(maxLevel).y);
  const frame = { x: fr.x + x0 - EDGE, y: fr.y + y0 - EDGE, w: fr.w + spanX + 2 * EDGE, h: fr.h + spanY + 2 * EDGE };
  const layoutShift = (id) => {
    const n = nodes.get(id), s = saved.get(id);
    return n ? { dx: n.x - s.x, dy: n.y - s.y } : { dx: 0, dy: 0 };
  };
  return { items, ports, boxes, routes, shifts, sizes: fitted, fitSizes, layoutShift, offset, maxLevel, frame };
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
  if (out.stages) out.stages = out.stages.map((st) => ({ ...st, x0: st.x0 + o.x, x1: st.x1 + o.x }));
  if (out.bp) out.bp = { box: mv(out.bp.box), gaps: out.bp.gaps.map(([a, b]) => [a + o.x, b + o.x]) };
  if (typeof out.labelX === 'number') out.labelX += o.x;
  if (typeof out.labelY === 'number') out.labelY += o.y;
  return out;
}

// Routing a floor takes up to a few hundred milliseconds, and most redraws
// (a selection, a hover) leave its geometry as it was: the last few routes
// are kept, keyed on everything the router reads.
const recent = new Map();
function route(nets, scene, nodes, opts) {
  if (nets.some((n) => n.fixed)) return routeNets(nets, scene, nodes, opts);
  const frames = scene.items.filter((it) => it.type === 'zone' || it.type === 'block')
    .map((it) => [it.type, it.id, it.level, it.echo, it.rect, it.outer, it.bp?.box, it.header, it.bottom]);
  const key = JSON.stringify([opts, frames, nets.map((n) => [n.key, n.level, n.vis, n.src, n.from, n.targets.map((t) => [t.wire, t.b, t.to])])]);
  if (recent.has(key)) return recent.get(key);
  const routed = routeNets(nets, scene, nodes, opts);
  recent.set(key, routed);
  if (recent.size > 8) recent.delete(recent.keys().next().value);
  return routed;
}

// Where a dropped block should go so that it does not sit on other wires:
// the nearest offset, in whole lanes, at which the block keeps off wires that
// are not its own and off its neighbours, inside its zone below the header.
// Null when it is clear where it is, or when nothing near is.
export function freeSpot(scene, floor, id, M) {
  const pitch = M.lane ?? 12;
  const node = floor.nodes.find((n) => n.id === id);
  const box = scene.boxes.get(id);
  if (!node || !box || isZone(node) || node.kind === 'match') return null;
  const zone = node.zone == null ? null : scene.boxes.get(node.zone);
  const segs = scene.items.filter((it) => it.type === 'wire' && it.vis === 'vivid' && !scene.routes.get(it.net)?.nodes.includes(id))
    .flatMap((it) => it.points.slice(1).map((q, i) => [it.points[i], q]));
  const others = floor.nodes.filter((n) => n.id !== id && n.zone === node.zone && scene.boxes.has(n.id)).map((n) => scene.boxes.get(n.id));
  const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const crosses = ([p, q], r) => Math.max(p.x, q.x) > r.x && Math.min(p.x, q.x) < r.x + r.w && Math.max(p.y, q.y) > r.y && Math.min(p.y, q.y) < r.y + r.h;
  const clear = (dx, dy) => {
    const r = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
    if (zone && (r.x < zone.x || r.x + r.w > zone.x + zone.w || r.y < zone.y + M.zone.header)) return false;
    return !segs.some((s) => crosses(s, r)) && !others.some((o) => meets(o, r));
  };
  if (clear(0, 0)) return null;
  const moves = [];
  for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) if (i || j) moves.push([i * pitch, j * pitch]);
  moves.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  const best = moves.find(([dx, dy]) => clear(dx, dy));
  return best ? { dx: best[0], dy: best[1] } : null;
}
