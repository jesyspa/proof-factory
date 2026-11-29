// Copper, after concept-art/designs/design-b.html: the floor is a circuit
// board. Blocks are IC packages with a silkscreen designator, zones are
// boards and daughterboards, and wires are traces routed at right angles:
// wide gold for proofs, thin mint for data, dashed violet for types. Socket
// types are printed inside the package next to their pin; an outlet's type
// is printed beside its trace. See svg.mjs for what a theme is.
import { attr, cls, dragLine, esc, poly, rect, text, title } from './svg.mjs';

export const metrics = {
  textW: (s, size = 10) => String(s).length * size * 0.6,
  // beside: a zone's result label is printed right of its socket.
  port: { h: 16, pad: 12, min: 20, nub: 12, gap: 10, beside: true },
  block: { h: 64, openH: 104, minW: 104, labelSize: 14, slotRow: 40, laneTop: 56, lane: 7 },
  zone: { header: 46, bottom: 38, result: 24, pad: 18, titleSize: 13 },
  outer: { side: 14, top: 28, bottom: 32 },
  bpBlock: { side: 10, top: 14, bottom: 18 },
  match: { top: 56, bottom: 50 },
  dock: { h: 26, size: 12 },
  capture: { first: 22, step: 22 },
  levels: { dx: 40, dy: -40 },
  detailScale: 1.25,
  scales: [0.6, 0.8, 1, 1.25, 1.5],
};

// Traces run at right angles with chamfered corners. Each end has a direction
// of travel: down out of an outlet, down into a socket, inwards through a
// side gate.
const heading = (p) => (p.dir === 'h' ? { x: p.side === 'left' ? 1 : -1, y: 0 } : { x: 0, y: 1 });
function route(a, b) {
  const s = 12;
  const da = heading(a), db = heading(b);
  const p = { x: a.x + da.x * s, y: a.y + da.y * s };
  const q = { x: b.x - db.x * s, y: b.y - db.y * s };
  const pts = [a, p];
  if (db.y) {
    if (q.y >= p.y) {
      if (da.y) pts.push({ x: p.x, y: (p.y + q.y) / 2 }, { x: q.x, y: (p.y + q.y) / 2 });
      else pts.push({ x: q.x, y: p.y });
    } else {
      // Back up and over: around the side, then down into the socket.
      const mx = Math.abs(p.x - q.x) > 60 ? (p.x + q.x) / 2 : Math.max(p.x, q.x) + 40;
      pts.push({ x: mx, y: p.y }, { x: mx, y: q.y }, { x: q.x, y: q.y });
    }
  } else if (da.y) {
    pts.push({ x: p.x, y: q.y });
  } else {
    const mx = (p.x + q.x) / 2;
    pts.push({ x: mx, y: p.y }, { x: mx, y: q.y });
  }
  pts.push(q, b);
  return pts;
}
function trace(points) {
  let pts = [points[0]];
  for (let i = 1; i < points.length; i++) pts.push(...route(points[i - 1], points[i]).slice(1));
  pts = pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) > 0.5);
  // Drop points in the middle of a straight run.
  pts = pts.filter((p, i) => i === 0 || i === pts.length - 1 ||
    Math.abs((p.x - pts[i - 1].x) * (pts[i + 1].y - p.y) - (p.y - pts[i - 1].y) * (pts[i + 1].x - p.x)) > 0.5);
  let d = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, p, b] = [pts[i - 1], pts[i], pts[i + 1]];
    const la = Math.hypot(p.x - a.x, p.y - a.y), lb = Math.hypot(b.x - p.x, b.y - p.y);
    const c = Math.min(8, la / 2, lb / 2);
    d += ` L${p.x + (a.x - p.x) * c / la} ${p.y + (a.y - p.y) * c / la} L${p.x + (b.x - p.x) * c / lb} ${p.y + (b.y - p.y) * c / lb}`;
  }
  const z = pts.at(-1);
  return `${d} L${z.x} ${z.y}`;
}

const CAPTION = { const: 'CONSTANT', type: 'TYPE', ctor: 'CONSTRUCTOR', build: 'BUILD', self: 'FEEDBACK' };
const PREFIX = { const: 'U', type: 'T', ctor: 'C', build: 'B', self: 'R' };
const designator = (id, role) => `${PREFIX[role] ?? 'U'}${String(id).replace(/\D/g, '')}`;
// Docks share the header, so only boards without docks there get a caption.
const ZONE_CAPTION = { floor: 'PROOF FLOOR', match: 'DISPATCH' };

// A pin: the trace's end, a lead to the package edge, and a pad on the edge.
function pin(it, dataKey) {
  const { x, y, w, label, kind, flags = {} } = it;
  const h = metrics.port.h;
  const into = dataKey === 'data-in';
  const end = into ? y - h / 2 : y + h / 2;
  const c = cls('pin', kind, flags.missing && 'hole', flags.error && 'bad', flags.capped && 'capped', flags.forced && 'forced');
  let s = `<g class="${c}">`;
  s += `<path class="lead" d="M${x} ${end} V${y}"/>`;
  s += flags.missing || flags.forced ? `<circle class="pad" cx="${x}" cy="${y}" r="4"/>` : rect({ x: x - 4, y: y - 3, w: 8, h: 6 }, { class: 'pad' });
  if (flags.capped) s += rect({ x: x - 7, y: end - 2, w: 14, h: 4 }, { class: 'lid' });
  if (label) {
    // Socket types are printed inside the package; outlet types, and a
    // zone's result, which a track leaves downwards, beside the trace.
    const beside = !into || /\|result(Type)?$/.test(it.key);
    s += beside ? text(x + 7, y + (into ? 4 : 14), label, { class: 'silk' }) : text(x, y + 13, label, { 'text-anchor': 'middle', class: 'silk' });
  }
  s += rect({ x: x - Math.max(w, 14) / 2, y: y - h / 2, w: Math.max(w, 14), h }, { class: 'pinhit', [dataKey]: it.key, 'data-forced': flags.forced && '1' })
    .replace('/>', `>${title(it.title ?? label)}</rect>`);
  return s + '</g>';
}

function packageShape(r, role) {
  const { x, y, w, h } = r;
  if (role === 'ctor') {
    const c = 10;
    return `M${x + c} ${y} H${x + w - c} L${x + w} ${y + c} V${y + h - c} L${x + w - c} ${y + h} H${x + c} L${x} ${y + h - c} V${y + c} Z`;
  }
  if (role === 'build') return `M${x} ${y} H${x + w - 14} L${x + w} ${y + h / 2} L${x + w - 14} ${y + h} H${x} L${x + 10} ${y + h / 2} Z`;
  if (role === 'self') {
    const m = y + h / 2;
    return `M${x} ${y} H${x + w} V${m - 10} H${x + w - 8} V${m + 10} H${x + w} V${y + h} H${x} Z`;
  }
  // An IC with its orientation notch on the left.
  const m = y + h / 2;
  return `M${x} ${y} H${x + w} V${y + h} H${x} V${m + 6} A6 6 0 0 0 ${x} ${m - 6} Z`;
}

const solder = (x, y) => `<path class="bridge" d="M${x - 9} ${y + 3} q3 -8 6 0 q3 -8 6 0"/>`;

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
    const name = role === 'match' ? 'Match' : it.title;
    s += text(r.x + 12, r.y + 19, name, { class: 'boardname' });
    const cap = role === 'match' ? `/ ${ZONE_CAPTION.match}${it.title.includes('·') ? ' · ' + it.title.split('·')[1].trim() : ''}` : ZONE_CAPTION[role];
    if (cap && r.w > 220) s += text(r.x + 22 + metrics.textW(name, 14), r.y + 19, cap, { class: 'caption' });
    if (role === 'match' && bottom) s += text(r.x + 12, r.y + r.h - 12, 'MATCH / COLLECT', { class: 'caption' });
    for (const [x0, x1] of it.gaps ?? []) s += rect({ x: x0, y: outer.y - 2, w: x1 - x0, h: metrics.outer.top + 4 }, { class: 'slotcut' });
    if (it.resizable) s += `<path class="resize" data-resize="${esc(it.id)}" d="M${r.x + r.w - 2} ${r.y + r.h - 14} V${r.y + r.h - 2} H${r.x + r.w - 14} Z"/>`;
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
    const lx = it.labelX ?? r.x + r.w / 2, ly = it.labelY ?? r.y + r.h / 2 + 5;
    // The designator, with the kind of part when it fits on the package.
    const full = `${designator(it.id, role)} / ${CAPTION[role] ?? role.toUpperCase()}`;
    const caption = full.length * 6.8 < r.w - 16 ? full : designator(it.id, role);
    s += text(lx, ly - 17, caption, { 'text-anchor': 'middle', class: 'caption' });
    s += text(lx, ly, it.label, { 'text-anchor': 'middle', class: cls('partname', role) });
    if (it.auto) s += drawers.badge({ id: it.id, ...it.auto });
    return `<g${attr({ class: it.selected && 'selected', 'data-node': it.id })}>${s}</g>`;
  },
  badge: (it) => `<g class="auto" data-auto="${esc(it.id)}">${solder(it.x, it.y)}${text(it.x + 3, it.y + 4, `${it.count}×`, { class: 'autocount' })}` +
    `${title(`${it.count} input${it.count > 1 ? 's' : ''} filled in automatically`)}</g>`,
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
    return `<g>${s}</g>`;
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
    const label = it.label ?? 'λ';
    if (label === 'dispatch' || label === 'collect') return `<circle class="via ring" cx="${it.x}" cy="${it.y}" r="5" data-gate="${esc(it.role)}"/>`;
    let s = '';
    for (const dx of [-6, -2, 2, 6]) s += rect({ x: it.x + dx - 1.4, y: it.y - 7, w: 2.8, h: 12 }, { class: 'contact' });
    return `<g data-gate="${esc(it.role)}">${s}${text(it.x + 14, it.y + 4, label, { class: 'caption' })}</g>`;
  },
  drop: (it) => `<g class="${it.kind}"><path class="stub" d="M${it.x} ${it.y - 22} V${it.y - 8}"/><circle class="via" cx="${it.x}" cy="${it.y - 24}" r="4"/>${title(it.title)}</g>`,
  wire(it) {
    const d = trace(it.points);
    let s = `<path class="trace" d="${d}"/>`;
    if (it.id) s += `<path class="hit" data-wire="${esc(it.id)}" d="${it.hit ? trace(it.hit) + ' ' : ''}${d}">${title(it.err)}</path>`;
    if (it.err) {
      const a = it.points[0], b = it.points.at(-1);
      s += text((a.x + b.x) / 2 + 8, (a.y + b.y) / 2, it.err, { class: 'errtext' });
    }
    return `<g class="${cls(it.kind, it.err && 'bad', it.selected && 'selected')}">${s}</g>`;
  },
  junction: (it) => `<g class="${it.kind}"><circle class="node" cx="${it.x}" cy="${it.y}" r="4"/></g>`,
  error: (it) => text(it.x, it.y, it.text, { class: 'nodeerr' }),
};

const background = (scene) => '<defs><pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle class="dot" cx="10" cy="10" r="1"/></pattern></defs>' +
  `<rect width="${scene.size.w}" height="${scene.size.h}" fill="url(#dots)" data-background="1"/>`;

const emptyMessage = () => '<text class="silk" x="40" y="60">NO BOARD · Type a name and press “New floor”.</text>';

export default { id: 'copper', name: 'Copper', css: 'themes/copper.css', metrics, drawers, background, emptyMessage, dragLine };
