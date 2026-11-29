// Workshop, the default theme: a dark green factory floor. Constants are
// riveted plates, constructors capsules, Build a hatched frame; belts carry
// data, pipes proofs, dashed lines types. See svg.mjs for what a theme is.
import { attr, cls, dragLine, emptyMessage, esc, poly, rect, text, title } from './svg.mjs';

export const metrics = {
  textW: (s, size = 11) => String(s).length * size * 0.62,
  // beside (optional): a zone's result label is printed right of its socket, not on it.
  port: { h: 16, pad: 14, min: 24, nub: 14, gap: 8 },
  // openH: the height of an opened block before its dependency lanes; slotRow
  // and laneTop: where its type slots and the first lane sit below its top.
  block: { h: 38, openH: 70, minW: 72, labelSize: 13, slotRow: 22, laneTop: 36, lane: 6 },
  // result: how far above the bottom edge a zone's result socket sits.
  // pad: the room a zone keeps around its contents when it grows to fit them.
  zone: { header: 40, bottom: 28, result: 14, pad: 14, titleSize: 12 },
  // The extra wall of a blueprint or Π zone; top and bottom walls are thicker.
  outer: { side: 14, top: 30, bottom: 30 },
  bpBlock: { side: 8, top: 12, bottom: 14 },
  match: { top: 50, bottom: 44 },
  dock: { h: 26, size: 13 },
  capture: { first: 20, step: 20 },
  // Where each level sits when several are shown at once.
  levels: { dx: 30, dy: -30 },
  detailScale: 1.25,
  scales: [0.6, 0.8, 1, 1.25, 1.5],
};

// Wires leave outlets downwards, enter sockets from above, and cross side
// gates horizontally.
function curve(points) {
  let d = `M${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const k = Math.max(24, Math.min(80, Math.hypot(b.x - a.x, b.y - a.y) / 2));
    const ta = a.dir === 'h' ? [a.side === 'left' ? k : -k, 0] : [0, k];
    const tb = b.dir === 'h' ? [b.side === 'left' ? -k : k, 0] : [0, -k];
    d += ` C${a.x + ta[0]} ${a.y + ta[1]} ${b.x + tb[0]} ${b.y + tb[1]} ${b.x} ${b.y}`;
  }
  return d;
}

const autoMark = (x, y) => `<g class="auto" transform="translate(${x} ${y})"><circle r="5.5"/><path d="M-3.2 0H3.2M-1.6 -2.8L1.6 2.8M1.6 -2.8L-1.6 2.8"/></g>`;

function port(it, dataKey) {
  const { x, y, w, label, kind, flags = {} } = it;
  const h = metrics.port.h;
  const r = { x: x - w / 2, y: y - h / 2, w, h };
  const c = cls('port', kind, flags.missing && 'hole', flags.error && 'bad', flags.capped && 'capped', flags.forced && 'forced');
  let s = rect(r, { class: c, [dataKey]: it.key, 'data-forced': flags.forced && '1', rx: kind === 'pipe' ? 8 : 2 }).replace('/>', `>${title(it.title ?? label)}</rect>`);
  if (label) s += text(x, y + 4, label, { 'text-anchor': 'middle', class: 'porttext' });
  // A capped input is closed off by a lid on top.
  if (flags.capped) s += rect({ x: r.x - 3, y: r.y - 4, w: w + 6, h: 6 }, { class: 'lid', rx: 2 });
  if (flags.forced) s += autoMark(r.x, r.y);
  return s;
}

const drawers = {
  zone(it) {
    const { rect: r, role, outer, header, bottom } = it;
    const sel = it.selected ? 'selected' : '';
    const hit = it.echo ? {} : { 'data-select': it.id, 'data-move': it.movable ? it.id : undefined };
    if (it.echo) return rect(r, { class: cls('zone echo', role), rx: 3 });
    let s = '';
    if (outer) s += rect(outer, { class: cls('outerwall', role, sel), rx: 6, ...hit });
    s += rect(r, { class: cls('zone', role, !outer && sel), rx: 3, ...hit });
    s += rect({ x: r.x, y: r.y, w: r.w, h: header }, { class: cls('band', role), rx: 3, ...hit });
    if (bottom) s += rect({ x: r.x, y: r.y + r.h - bottom, w: r.w, h: bottom }, { class: cls('band', role), rx: 3, ...hit });
    s += text(r.x + 8, r.y + 15, it.title, { class: 'zonetitle' });
    for (const [x0, x1] of it.gaps ?? []) s += rect({ x: x0, y: outer.y - 1, w: x1 - x0, h: metrics.outer.top + 2 }, { class: 'wallgap' });
    if (it.resizable) s += rect({ x: r.x + r.w - 10, y: r.y + r.h - 10, w: 10, h: 10 }, { class: 'resize', 'data-resize': it.id });
    return `<g${attr({ 'data-node': it.id })}>${s}</g>`;
  },
  block(it) {
    const { rect: r, role, bp } = it;
    const sel = it.selected ? 'selected' : '';
    let s = '';
    if (bp) {
      // A blueprinted block sits in a tight box; open inputs pass through gaps in its top wall.
      const b = bp.box;
      let top = `M${b.x} ${b.y}`;
      for (const [g0, g1] of bp.gaps) top += ` H${g0} M${g1} ${b.y}`;
      top += ` H${b.x + b.w}`;
      s += rect(b, { class: 'bpbox', rx: 4, 'data-select': it.id, 'data-move': it.id }) +
        `<path class="bpwall" d="${top} M${b.x} ${b.y} V${b.y + b.h} H${b.x + b.w} V${b.y}"/>`;
    }
    const shape = role === 'ctor' ? { rx: Math.min(r.h / 2, 19) } : role === 'build' ? { rx: 10 } : { rx: 3 };
    s += rect(r, { class: cls('plate', role), 'data-select': it.id, 'data-move': it.id, ...shape });
    if (role === 'const' || role === 'type') {
      s += rect({ x: r.x + 5, y: r.y + 5, w: r.w - 10, h: r.h - 10 }, { class: 'inset', rx: 2 });
      for (const [dx, dy] of [[7, 7], [7, r.h - 7], [r.w - 7, 7], [r.w - 7, r.h - 7]]) s += `<circle class="rivet" cx="${r.x + dx}" cy="${r.y + dy}" r="2.2"/>`;
    }
    if (role === 'build') s += `<path class="buildmark" d="M${r.x + 10} ${r.y + r.h - 9} l8 -8 l8 8"/>`;
    s += text(it.labelX ?? r.x + r.w / 2, it.labelY ?? r.y + r.h / 2 + 5, it.label, { 'text-anchor': 'middle', class: cls('blocklabel', role) });
    if (it.auto) s += drawers.badge({ id: it.id, ...it.auto });
    return `<g${attr({ class: sel, 'data-node': it.id })}>${s}</g>`;
  },
  // The automation marker with the count of a block's filled-in inputs.
  badge: (it) => `<g data-auto="${esc(it.id)}">${autoMark(it.x, it.y)}${text(it.x + 9, it.y + 4, it.count, { class: 'autocount' })}` +
    `${title(`${it.count} input${it.count > 1 ? 's' : ''} filled in automatically`)}</g>`,
  dock(it) {
    const r = it.rect;
    return `<g>${rect(r, { class: cls('dock', it.selected && 'selected'), rx: 3, 'data-dock': it.key })}` +
      text(r.x + 8, r.y + r.h / 2 + 5, `${it.name} :`) +
      rect(it.slot, { class: cls('slot', it.kind), rx: 2 }) +
      text(it.slot.x + it.slot.w / 2, it.slot.y + it.slot.h / 2 + 4, it.typeLabel, { 'text-anchor': 'middle', class: 'porttext' }) + '</g>';
  },
  socket: (it) => port(it, 'data-in'),
  outlet: (it) => port(it, 'data-out'),
  slot(it) {
    const h = metrics.port.h;
    return rect({ x: it.x - it.w / 2, y: it.y - h / 2, w: it.w, h }, { class: cls('slot', it.kind), rx: 2 }) +
      text(it.x, it.y + 4, it.label, { 'text-anchor': 'middle', class: 'porttext' });
  },
  route: (it) => `<path class="route" d="${poly(it.points)}"/>`,
  internal: (it) => `<path class="internal" d="${poly(it.points)}"/>`,
  riser: (it) => `<path class="riser" d="${poly([it.from, it.to])}"/>`,
  gate(it) {
    if (it.role === 'capture') return rect({ x: it.x - 4, y: it.y - 7, w: 8, h: 14 }, { class: 'gate capture', rx: 2, 'data-gate': 'capture' });
    const w = Math.max(36, metrics.textW(it.label ?? 'λ') + 16);
    return rect({ x: it.x - w / 2, y: it.y - 8, w, h: 16 }, { class: 'gate blueprint', rx: 5, 'data-gate': it.role }) +
      text(it.x, it.y + 4, it.label ?? 'λ', { 'text-anchor': 'middle', class: 'porttext' });
  },
  drop: (it) => `<g class="${it.kind}"><path class="drop" d="M${it.x} ${it.y - 26} V${it.y - 9}"/>${title(it.title)}</g>`,
  wire(it) {
    const d = curve(it.points);
    let s = `<path class="wire rail" d="${d}"/>`;
    if (it.kind !== 'type') s += `<path class="wire inner" d="${d}"/>`;
    if (it.id) s += `<path class="hit" data-wire="${esc(it.id)}" d="${it.hit ? curve(it.hit) + ' ' : ''}${d}">${title(it.err)}</path>`;
    if (it.err) {
      const a = it.points[0], b = it.points.at(-1);
      s += text((a.x + b.x) / 2 + 6, (a.y + b.y) / 2, it.err, { class: 'errtext' });
    }
    return `<g class="${cls(it.kind, it.err && 'bad', it.selected && 'selected')}">${s}</g>`;
  },
  junction: (it) => `<g class="${it.kind}"><circle class="junction" cx="${it.x}" cy="${it.y}" r="4"/></g>`,
  error: (it) => text(it.x, it.y, it.text, { class: 'nodeerr' }),
};

const background = (scene) => '<defs><pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse"><path class="gridline" d="M24 0H0V24"/></pattern></defs>' +
  `<rect width="${scene.size.w}" height="${scene.size.h}" fill="url(#grid)" data-background="1"/>`;

const theme = { id: 'workshop', name: 'Workshop', css: 'themes/workshop.css', metrics, drawers, background, emptyMessage, dragLine };
export default theme;
