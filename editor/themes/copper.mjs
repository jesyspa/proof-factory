// Copper, after concept-art/designs/design-b.html: the floor is a circuit
// board. Blocks are IC packages, Self a miniature board, zones are
// boards and daughterboards, and wires are traces routed at right angles:
// wide gold for proofs, thin mint for data, dashed violet for types. Socket
// types are printed inside the package next to their pin; an outlet's type
// is printed beside its trace. See svg.mjs for what a theme is.
import { attr, chevrons, cls, corners, dragLine, esc, flowPath, poly, rect, stop, stageLink, stagesOf, text, title, wireFault } from './svg.mjs';

export const metrics = {
  textW: (s, size = 10) => String(s).length * size * 0.6,
  // beside: a zone's result label is printed right of its socket.
  port: { h: 16, pad: 12, min: 20, nub: 12, gap: 10, beside: true },
  block: { slot: 26, h: 64, openH: 104, minW: 104, labelSize: 14, slotRow: 40, laneTop: 56, lane: 7 },
  zone: { header: 46, bottom: 38, result: 24, pad: 18, titleSize: 13 },
  outer: { side: 14, top: 28, bottom: 32 },
  bpBlock: { side: 10, top: 14, bottom: 18 },
  // top and bottom: a Match without arms; band: the thin bands of one with arms.
  match: { top: 56, bottom: 50, band: 8 },
  dock: { h: 26, size: 12 },
  levels: { dx: 40, dy: -40 },
  lane: 12,
  detailScale: 1.25,
  // Below `below` on screen a block is small: h tall, at least w wide.
  small: { below: 1.15, w: 48, h: 24, labelSize: 11, nub: 10, gap: 2, hang: 4 },
  scales: [0.6, 0.8, 1, 1.25, 1.5],
};

// Traces run at right angles with corners cut at 45°.
const trace = (points) => corners(points, 'cut', 8);

// A pin: the trace's end, a lead to the package edge, and a pad on the edge.
function pin(it, dataKey) {
  const { x, y, w, label, kind, flags = {} } = it;
  const h = metrics.port.h;
  const into = dataKey === 'data-in';
  const end = into ? y - h / 2 : y + h / 2;
  const c = cls('pin', kind, it.above && 'above', flags.missing && 'hole', flags.error && 'bad', flags.capped && 'capped', flags.forced && 'forced');
  let s = `<g class="${c}">`;
  if (it.slot || it.seal) {
    const r = it.edge ? { x: x - h / 2, y: y - w / 2, w: h, h: w } : { x: x - w / 2, y: y - h / 2, w, h };
    s += rect(r, { class: cls(it.slot ? 'typeslot' : 'resultseal', flags.error && 'bad', flags.missing && 'hole'), rx: 2 });
    if (it.seal) s += rect({ ...r, y: r.y + h - 2, h: 2 }, { class: 'seal-stop' });
    if (label) s += text(x, y + 4, label, { 'text-anchor': 'middle', class: 'silk' });
    s += rect(r, { class: 'pinhit', [dataKey]: it.key, 'data-forced': flags.forced && '1' }).replace('/>', `>${title(it.title ?? label)}</rect>`);
    return s + '</g>';
  }
  if (it.edge) {
    // Build's function slot or a dock's type: an edge connector cut into that side.
    s += rect({ x: x - h / 2, y: y - w / 2, w: h, h: w }, { class: 'edgeslot', rx: 2 });
    s += `<path class="lead" d="M${x + (it.edge === 'left' ? -h : h) / 2} ${y} H${x}"/>`;
    s += rect({ x: x - h / 2, y: y - w / 2, w: h, h: w }, { class: 'pinhit', [dataKey]: it.key }).replace('/>', `>${title(it.title)}</rect>`);
    return s + '</g>';
  }
  s += `<path class="lead" d="M${x} ${end} V${y}"/>`;
  s += flags.missing || flags.forced ? `<circle class="pad" cx="${x}" cy="${y}" r="4"/>` : rect({ x: x - 4, y: y - 3, w: 8, h: 6 }, { class: 'pad' });
  if (flags.capped) s += rect({ x: x - 7, y: end - 2, w: 14, h: 4 }, { class: 'lid' });
  if (label) {
    // Socket types are printed inside the package; outlet types, and a
    // zone's result, which a track leaves downwards, beside the trace.
    const beside = !into || /\|result(Type)?$/.test(it.key);
    s += beside ? text(x + 7, y + (into ? 4 : 14), label, { class: 'silk' }) : text(x, y + 13, label, { 'text-anchor': 'middle', class: 'silk' });
  }
  s += stop(it, h, { gw: 8, ph: 4 });
  s += rect({ x: x - Math.max(w, 14) / 2, y: y - h / 2, w: Math.max(w, 14), h }, { class: 'pinhit', [dataKey]: it.key, 'data-forced': flags.forced && '1' })
    .replace('/>', `>${title(it.title ?? label)}</rect>`);
  return s + '</g>';
}

function packageShape(r, role) {
  const { x, y, w, h } = r;
  if (role === 'ctor') {
    const c = Math.min(10, h / 3);
    return `M${x + c} ${y} H${x + w - c} L${x + w} ${y + c} V${y + h - c} L${x + w - c} ${y + h} H${x + c} L${x} ${y + h - c} V${y + c} Z`;
  }
  if (role === 'build') { const t = Math.min(14, h / 2); return `M${x} ${y} H${x + w - t} L${x + w} ${y + h / 2} L${x + w - t} ${y + h} H${x} Z`; }
  // An IC with its orientation notch on the left.
  const m = y + h / 2, n = Math.min(6, h / 4);
  return `M${x} ${y} H${x + w} V${y + h} H${x} V${m + n} A${n} ${n} 0 0 0 ${x} ${m - n} Z`;
}

const drawers = {
  zone(it) {
    const { rect: r, role, outer, header, bottom } = it;
    if (it.echo) return rect(r, { class: cls('board echo', role), rx: 4 });
    const hit = { 'data-select': it.id, 'data-move': it.movable ? it.id : undefined };
    const sel = it.selected && 'selected';
    let s = '';
    if (outer) s += rect(outer, { class: cls('casing', role, sel), rx: 6, ...hit });
    s += rect(r, { class: cls('board', role, !outer && sel), rx: 4, ...hit });
    s += rect({ x: r.x, y: r.y, w: r.w, h: header }, { class: cls('rail', role), rx: 4, ...hit });
    if (bottom) s += rect({ x: r.x, y: r.y + r.h - bottom, w: r.w, h: bottom }, { class: cls('rail', role), rx: 4, ...hit });
    // A staged header: a stage whose inputs enter on a level above is a
    // raised strip with a chevron per level; one on a level below is sunk.
    for (const st of stagesOf(it)) {
      const b = { x: st.x0, y: r.y, w: st.x1 - st.x0, h: header };
      if (st.up > 0) {
        let g = rect(b, { class: 'stage above' }) + `<path class="stagemark" d="${chevrons(st.markX, r.y + header - 8, st.up)}"/>`;
        // A lip with a shadow below makes the stage a step down to this level.
        s += stageLink(st, b, g) + `<path class="stagelip" d="M${st.x0} ${r.y + header} H${st.x1}"/>`;
      } else if (st.up < 0) s += rect(b, { class: 'stage below' });
      if (!st.first) s += `<path class="stagecut" d="M${st.x0} ${r.y + 2} V${r.y + header}"/>`;
    }
    if (it.title) s += text(r.x + 12, r.y + 19, it.title, { class: 'boardname' });
    for (const [x0, x1] of it.gaps ?? []) s += rect({ x: x0, y: outer.y - 2, w: x1 - x0, h: metrics.outer.top + 4 }, { class: 'slotcut' });
    const grip = outer ?? r;
    const gx = grip.x + grip.w, gy = grip.y + grip.h - (outer ? 12 : 0);
    if (it.resizable) s += `<path class="resize" data-resize="${esc(it.id)}" d="M${gx - 2} ${gy - 14} V${gy - 2} H${gx - 14} Z"/>`;
    return `<g${attr({ 'data-node': it.id })}>${s}</g>`;
  },
  block(it) {
    const { rect: r, role, bp } = it;
    let s = '';
    if (bp) {
      const b = bp.box;
      let top = `M${b.x} ${b.y}`;
      for (const [g0, g1] of bp.gaps) top += ` H${g0} M${g1} ${b.y}`;
      top += ` H${b.x + b.w}`;
      s += rect(b, { class: 'bpcase', rx: 5, 'data-select': it.id, 'data-move': it.id }) +
        `<path class="bpedge" d="${top} M${b.x} ${b.y} V${b.y + b.h} H${b.x + b.w} V${b.y}"/>`;
    }
    s += `<path class="${cls('package', role)}" d="${packageShape(r, role)}"${attr({ 'data-select': it.id, 'data-move': it.id })}/>`;
    if (it.small) s += `<path class="flow" d="${flowPath(it.flow)}"/>`;
    // Self is a miniature of the board it belongs to, rails and all.
    if (role === 'self' && !it.small) {
      const m = { x: r.x + 10, y: r.y + 10, w: r.w - 20, h: r.h - 20 };
      s += rect(m, { class: 'miniboard', rx: 2 }) + rect({ ...m, h: 10 }, { class: 'minirail', rx: 2 }) +
        rect({ ...m, y: m.y + m.h - 8, h: 8 }, { class: 'minirail', rx: 2 });
    }
    const lx = it.labelX ?? r.x + r.w / 2, ly = it.labelY ?? r.y + r.h / 2 + 5;
    if (it.label) s += text(lx, ly, it.label, { 'text-anchor': 'middle', class: cls('partname', role, it.small && 'small') });
    return `<g${attr({ class: it.selected && 'selected', 'data-node': it.id })}>${s}</g>`;
  },
  dock(it) {
    const r = it.rect;
    const fx = it.slot.x - 10;
    let s = rect(r, { class: cls('finger', it.selected && 'selected'), rx: 2, 'data-dock': it.key });
    s += text(r.x + 7, r.y + r.h / 2 + 4, `${it.name} :`, { class: 'dockname' });
    s += rect(it.slot, { class: cls('typeslot', it.kind), rx: 2 });
    s += text(it.slot.x + it.slot.w / 2, it.slot.y + it.slot.h / 2 + 4, it.typeLabel, { 'text-anchor': 'middle', class: 'silk' });
    // Edge-connector fingers where the parameter leaves the dock.
    const cx = r.x + (fx - r.x) / 2;
    for (const dx of [-4, 0, 4]) s += rect({ x: cx + dx - 1.2, y: r.y + r.h - 1, w: 2.4, h: 6 }, { class: 'contact' });
    return `<g>${title(it.title)}${s}</g>`;
  },
  socket: (it) => pin(it, 'data-in'),
  outlet: (it) => pin(it, 'data-out'),
  slot(it) {
    const h = metrics.port.h;
    return rect({ x: it.x - it.w / 2, y: it.y - h / 2, w: it.w, h }, { class: cls('typeslot', it.kind), rx: 2 }) +
      text(it.x, it.y + 4, it.label, { 'text-anchor': 'middle', class: 'silk' });
  },
  route: (it) => `<path class="track" d="${poly(it.points)}"/>`,
  internal: (it) => `<path class="internal" d="${poly(it.points)}"/>`,
  riser: (it) => `<path class="riser" d="${poly([it.from, it.to])}"/><circle class="via" cx="${it.to.x}" cy="${it.to.y}" r="3.5"/>`,
  gate(it) {
    if (it.role === 'capture') return rect({ x: it.x - 6, y: it.y - 6, w: 12, h: 12 }, { class: 'sidepad', rx: 2, 'data-gate': 'capture' });
    // A blueprinted package's own output ends in a terminator inside the casing.
    if (it.role === 'seal') return rect({ x: it.x - 7, y: it.y - 2, w: 14, h: 4 }, { class: 'terminator', 'data-gate': 'seal' });
    return '';
  },
  // A trace that continues on a hidden level above: a stub to a via,
  // with a chevron per level above it.
  link: (it) => `<g class="${it.kind}"><path class="stub" d="M${it.x} ${it.y} V${it.y - 10}"/><circle class="via" cx="${it.x}" cy="${it.y - 13}" r="3.5"/>` +
    `<path class="linkmark" d="${chevrons(it.x, it.y - 17, it.n)}"/>${title(it.title ?? 'Continues on a level above')}</g>`,
  wireFault: wireFault(trace),
  wire(it) {
    const d = trace(it.points);
    let s = `<path class="trace" d="${d}"/>`;
    if (it.id) s += `<path class="hit" data-wire="${esc(it.id)}" d="${it.hit ? trace(it.hit) + ' ' : ''}${d}">${title(it.err)}</path>`;
    return `<g class="${cls(it.kind, it.err && 'bad', it.selected && 'selected')}">${s}</g>`;
  },
  junction: (it) => `<g class="${it.kind}"><circle class="node" cx="${it.x}" cy="${it.y}" r="4"/></g>`,
  error: (it) => text(it.x, it.y, it.text, { class: 'nodeerr' }),
};

const background = (scene) => '<defs><pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle class="dot" cx="10" cy="10" r="1"/></pattern></defs>' +
  rect(scene.frame, { fill: 'url(#dots)', 'data-background': 1 });

const emptyMessage = () => '<text class="silk" x="40" y="60">NO BOARD</text>';

export default { id: 'copper', name: 'Copper', css: 'themes/copper.css', metrics, drawers, background, emptyMessage, dragLine };
