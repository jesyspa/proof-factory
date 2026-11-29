// Pixel, after concept B (Catwalks) in concept-art/designs/pixel/: a night
// shift factory drawn as pixel art on an 8-pixel grid. One art pixel is two
// canvas units, so at 100 % zoom it is two screen pixels and every edge
// stays sharp. Text is the concept's 5×7 bitmap font (pixelfont.mjs): names
// of blocks, zones and docks at two units per font pixel, the types on
// ports and slots at one, so campaign floors still fit. Wires keep the
// concept's hues: amber belts carry data, cyan pipes proofs, dashed violet
// lines types. Higher levels cast a shadow, as catwalks above the floor.
// See svg.mjs for what a theme is.
import { attr, cls, corners, esc, flowPath, rect, stop, stageLink, stagesOf, title, wireFault } from './svg.mjs';
import { glyphHeight, spritePath, textPath, textWidth } from './pixelfont.mjs';

const U = 2; // canvas units per art pixel
const snap = (v) => Math.round(v / U) * U;
const TH = glyphHeight * U; // the height of a line of text

export const metrics = {
  // All text is one size, so the size argument is ignored.
  textW: (s) => textWidth(s) * U,
  port: { h: 20, pad: 12, min: 20, nub: 12, gap: 10 },
  block: { slot: 24, h: 44, openH: 84, minW: 80, labelSize: 14, slotRow: 28, laneTop: 50, lane: 6 },
  zone: { header: 48, bottom: 32, result: 16, pad: 16, titleSize: 14 },
  outer: { side: 14, top: 32, bottom: 32 },
  bpBlock: { side: 8, top: 14, bottom: 16 },
  // top and bottom: a Match without arms; band: the thin bands of one with arms.
  match: { top: 56, bottom: 48, band: 8 },
  dock: { h: 28, size: 14 },
  levels: { dx: 32, dy: -32 },
  lane: 12,
  detailScale: 1.25,
  // Below `below` on screen a block is small: h tall, at least w wide.
  small: { below: 1.15, w: 48, h: 24, labelSize: 14, nub: 10, gap: 2, hang: 8 },
  // Whole and half multiples keep art pixels on screen pixels.
  scales: [0.5, 0.75, 1, 1.5, 2],
};

// Bitmap text. y is the top of the capitals; anchor is start, middle or end.
function ptext(x, y, s, { scale = U, anchor = 'start', cls: c } = {}) {
  s = String(s ?? '');
  if (!s) return '';
  const w = textWidth(s) * scale;
  const x0 = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
  return `<path${attr({ class: cls('px', c), transform: `translate(${snap(x0)} ${snap(y)})`, d: textPath(s, scale) })}/>`;
}
// Text centred on (x, y).
const ctext = (x, y, s, o = {}) => ptext(x, y - (glyphHeight * (o.scale ?? U)) / 2, s, { anchor: 'middle', ...o });

// Rectangles snapped to the art grid.
const box = (r) => {
  const x = snap(r.x), y = snap(r.y);
  return { x, y, w: Math.max(U, snap(r.x + r.w) - x), h: Math.max(U, snap(r.y + r.h) - y) };
};
const R = (r, c, a = {}) => rect(box(r), { class: c, ...a });
// A raised panel: light on the top and left edges, dark on the others.
function bevel(r, c, a = {}) {
  const b = box(r);
  return rect(b, { class: `${c} dark`, ...a }) +
    rect({ x: b.x, y: b.y, w: b.w - U, h: b.h - U }, { class: `${c} light deco` }) +
    rect({ x: b.x + U, y: b.y + U, w: b.w - 2 * U, h: b.h - 2 * U }, { class: `${c} deco` });
}
// A one-pixel frame drawn as a stroke inside the rectangle.
function frame(r, c, a = {}) {
  const b = box(r);
  return rect({ x: b.x + U / 2, y: b.y + U / 2, w: b.w - U, h: b.h - U }, { class: c, ...a });
}

const SPRITES = {
  gear: ['...#...', '.#####.', '.##.##.', '###.###', '.##.##.', '.#####.', '...#...'],
  stamp: ['.#####.', '.#####.', '...#...', '...#...', '#######', '#.....#', '#######'],
  type: ['#######', '#.....#', '#.###.#', '#..#..#', '#..#..#', '#.....#', '#######'],
  auto: ['..ooooo..', '.ooooooo.', 'oo#o#o#oo', 'ooo###ooo', 'oo#####oo', 'ooo###ooo', 'oo#o#o#oo', '.ooooooo.', '..ooooo..'],
  up: ['..##..', '.#..#.', '#....#'],
  grip: ['....#', '...##', '..#.#', '.#..#', '#####'],
};
const sprite = (name, x, y, c, ch = '#', scale = U) =>
  `<path class="${c}" transform="translate(${snap(x)} ${snap(y)})" d="${spritePath(SPRITES[name], scale, ch)}"/>`;
const ICON = { const: 'gear', type: 'type', ctor: 'stamp' };

function autoMark(x, y, scale) {
  const h = (SPRITES.auto.length * scale) / 2;
  return `<g class="auto">${sprite('auto', x - h, y - h, 'automark', 'o', scale)}${sprite('auto', x - h, y - h, 'autoink', '#', scale)}</g>`;
}

// A port is a plate with its type, framed in the colour of its kind.
function port(it, dataKey) {
  const { x, y, w, label, kind, flags = {} } = it;
  const h = metrics.port.h;
  // A side socket (Build's function slot, a dock's type) is cut into that side.
  const r = box(it.edge ? { x: x - h / 2, y: y - w / 2, w: h, h: w } : { x: x - w / 2, y: y - h / 2, w, h });
  const c = cls('port', kind, it.slot && 'slotback', it.seal && 'resultseal', it.above && 'above', flags.missing && 'hole', flags.error && 'bad', flags.capped && 'capped', flags.forced && 'forced');
  let s = rect(r, { class: c, [dataKey]: it.key, 'data-forced': flags.forced && '1' }).replace('/>', `>${title(it.title ?? label)}</rect>`);
  if (it.seal) s += R({ ...r, y: r.y + r.h - U, h: U }, 'seal-stop deco');
  if (!it.seal || flags.missing || flags.error) {
    s += frame(r, cls('portedge', kind, it.slot && 'typesocket', flags.missing && 'hole', flags.error && 'bad', flags.capped && 'capped', flags.forced && 'forced'));
  }
  if (label) s += ctext(x, r.y + r.h / 2, label, { cls: 'porttext' });
  // A capped input is closed off by a lid on top.
  if (flags.capped) s += R({ x: r.x - U, y: r.y - 3 * U, w: r.w + 2 * U, h: 2 * U }, 'lid deco');
  if (flags.forced) s += autoMark(r.x, r.y, 1);
  return s + stop(it, h, { gw: 10, ph: 4, bar: 2 });
}

// Wires run at right angles and turn in pixel stairs.
const track = (points) => corners(points.map((p) => ({ x: snap(p.x), y: snap(p.y) })), 'step', 8);
const line = (points) => points.map((p, i) => `${i ? 'L' : 'M'}${snap(p.x)} ${snap(p.y)}`).join(' ');

// Text on a dark label so it stays readable over wires.
function tag(x, y, s, c) {
  const w = metrics.textW(s) + 4 * U, h = TH + 4 * U;
  return R({ x, y: y - h / 2, w, h }, 'tagback deco') + ptext(x + 2 * U, y - TH / 2, s, { cls: c });
}

const drawers = {
  zone(it) {
    const { rect: r0, role, outer, header, bottom } = it;
    const r = box(r0);
    if (it.echo) return frame(r, cls('echo', role));
    const hit = { 'data-select': it.id, 'data-move': it.movable ? it.id : undefined };
    const sel = it.selected && 'selected';
    let s = '';
    // A raised level casts a shadow down and to the left, like a catwalk.
    if ((it.level ?? 0) > 0 && role !== 'floor') s += R({ ...(outer ?? r), x: (outer ?? r).x - 3 * U, y: (outer ?? r).y + 3 * U }, 'shadow deco');
    if (outer) {
      const o = box(outer);
      s += rect(o, { class: cls('casing', role), ...hit });
      if (role === 'blueprint') s += rect(o, { class: 'hatched deco' });
      s += frame(o, cls('casingedge', role, sel));
    }
    s += rect(r, { class: cls('ground', role), ...hit }) + rect(r, { class: 'tiles deco' });
    // Side walls, then the header and the bottom band over them.
    s += R({ x: r.x, y: r.y, w: 2 * U, h: r.h }, cls('wall', role, 'deco')) + R({ x: r.x + r.w - 2 * U, y: r.y, w: 2 * U, h: r.h }, cls('wall', role, 'deco'));
    s += bevel({ x: r.x, y: r.y, w: r.w, h: header }, cls('band', role), hit);
    if (bottom) s += bevel({ x: r.x, y: r.y + r.h - bottom, w: r.w, h: bottom }, cls('band', role), hit);
    // Rivets along the bands.
    const rivets = (y) => `<path class="rivets deco" d="M${r.x + 4 * U} ${snap(y) + U / 2}H${r.x + r.w - 3 * U}"/>`;
    s += rivets(r.y + U * 2) + (bottom ? rivets(r.y + r.h - 3 * U) : '');
    if (sel && !outer) s += frame(r, 'selection');
    // A staged header: a stage whose inputs enter on a level above is a
    // raised catwalk with a chevron per level; one on a level below is sunk.
    for (const st of stagesOf(it)) {
      const b = { x: st.x0, y: r.y, w: st.x1 - st.x0, h: header };
      if (st.up > 0) {
        let g = R(b, 'stage above deco');
        for (let i = 0; i < st.up; i++) g += sprite('up', st.markX - 3, r.y + header - 12 - i * 6, 'stagemark deco', '#', 1);
        // A lip with a shadow below makes the stage a step down to this level.
        s += stageLink(st, b, g) + R({ x: st.x0, y: r.y + header, w: st.x1 - st.x0, h: 2 * U }, 'stageshadow deco') + R({ x: st.x0, y: r.y + header - U, w: st.x1 - st.x0, h: U }, 'stagelip deco');
      } else if (st.up < 0) s += R(b, 'stage below deco');
      if (!st.first) s += R({ x: st.x0 - U, y: r.y + 2 * U, w: 2 * U, h: header - 2 * U }, 'stagecut deco');
    }
    const t = it.title;
    if (role === 'arm') {
      const w = metrics.textW(t) + 6 * U;
      s += R({ x: r.x + 2 * U, y: r.y + U, w, h: 11 * U }, 'armtab deco');
      s += ptext(r.x + 5 * U, r.y + 3 * U, t, { cls: 'zonetitle armtitle' });
    } else {
      s += ptext(r.x + 5 * U, r.y + 3 * U, t, { cls: cls('zonetitle', role) });
    }
    for (const [x0, x1] of it.gaps ?? []) s += R({ x: x0, y: outer.y, w: x1 - x0, h: metrics.outer.top }, 'wallgap deco');
    if (it.resizable) {
      const grip = outer ? box(outer) : r;
      const x = grip.x + grip.w, y = grip.y + grip.h - (outer ? 12 : 0);
      s += rect({ x: x - 12, y: y - 12, w: 12, h: 12 }, { class: 'resize', 'data-resize': it.id });
      s += sprite('grip', x - 11 * U / 2 - U, y - 6 * U, 'grip deco', '#', U);
    }
    return `<g${attr({ 'data-node': it.id })}>${s}</g>`;
  },
  block(it) {
    const { role, bp } = it;
    const r = box(it.rect);
    let s = '';
    if (bp) {
      // A blueprinted block sits in a hatched box; open inputs pass through gaps in its top wall.
      const b = box(bp.box);
      s += rect(b, { class: 'bpcase', 'data-select': it.id, 'data-move': it.id }) + rect(b, { class: 'hatched deco' });
      for (const [g0, g1] of bp.gaps) s += R({ x: g0, y: b.y, w: g1 - g0, h: 2 * U }, 'wallgap deco');
      s += R({ x: b.x + 2 * U, y: b.y + 2 * U, w: b.w - 4 * U, h: b.h - 4 * U }, 'bpinner deco');
    }
    const hit = { 'data-select': it.id, 'data-move': it.id };
    if (role === 'ctor') {
      // Stepped corners.
      const { x, y, w, h } = r, k = U;
      const d = `M${x + 2 * k} ${y}H${x + w - 2 * k}V${y + k}H${x + w - k}V${y + 2 * k}H${x + w}V${y + h - 2 * k}H${x + w - k}V${y + h - k}H${x + w - 2 * k}V${y + h}` +
        `H${x + 2 * k}V${y + h - k}H${x + k}V${y + h - 2 * k}H${x}V${y + 2 * k}H${x + k}V${y + k}H${x + 2 * k}Z`;
      s += `<path${attr({ class: 'body ctor', d, ...hit })}/>`;
      s += `<path class="ctoredge deco" d="M${r.x + k} ${r.y + U / 2}H${r.x + r.w - k} M${r.x + U / 2} ${r.y + k}V${r.y + r.h - k} M${r.x + k} ${r.y + r.h - U / 2}H${r.x + r.w - k} M${r.x + r.w - U / 2} ${r.y + k}V${r.y + r.h - k}"/>`;
    } else if (role === 'build') {
      s += rect(r, { class: 'body build', ...hit });
      s += R({ x: r.x + 3 * U, y: r.y + 3 * U, w: r.w - 6 * U, h: r.h - 6 * U }, 'body buildinner deco');
    } else if (role === 'self') {
      // A miniature of the floor it belongs to: tiled ground, bevelled bands.
      s += bevel(r, 'body self', hit);
      const m = box({ x: r.x + 3 * U, y: r.y + 3 * U, w: r.w - 6 * U, h: r.h - 6 * U });
      s += R(m, 'ground deco') + R({ ...m, w: U, x: m.x }, 'wall deco') + R({ ...m, w: U, x: m.x + m.w - U }, 'wall deco');
      s += bevel({ ...m, h: 5 * U }, 'band deco') + bevel({ ...m, y: m.y + m.h - 4 * U, h: 4 * U }, 'band deco');
    } else if (it.small) {
      s += bevel(r, cls('body', role), hit);
    } else {
      s += bevel(r, cls('body', role), hit);
      for (const [dx, dy] of [[2, 2], [-3, 2], [2, -3], [-3, -3]]) {
        s += R({ x: (dx < 0 ? r.x + r.w : r.x) + dx * U, y: (dy < 0 ? r.y + r.h : r.y) + dy * U, w: U, h: U }, 'rivet deco');
      }
    }
    if (it.selected) s += frame(r, 'selection');
    if (it.small) {
      s += `<path class="flow deco" d="${flowPath(it.flow)}"/>`;
      if (it.label) s += ptext(snap(it.labelX - metrics.textW(it.label) / 2), snap(r.y + r.h / 2) - TH / 2, it.label, { cls: cls('blocklabel', role) });
      return `<g${attr({ class: it.selected && 'selected', 'data-node': it.id })}>${s}</g>`;
    }
    // The icon and the name, centred where the layout puts the label.
    const cx = it.labelX ?? r.x + r.w / 2, cy = (it.labelY ?? r.y + r.h / 2 + 5) - 5;
    const lw = metrics.textW(it.label), iw = 7 * U, gap = 3 * U;
    const x0 = cx - (lw + iw + gap) / 2;
    if (ICON[role] && it.label) s += sprite(ICON[role], x0, cy - 7, cls('icon', role));
    s += ptext(x0 + iw + gap, cy - 7, it.label, { cls: cls('blocklabel', role) });
    return `<g${attr({ class: it.selected && 'selected', 'data-node': it.id })}>${s}</g>`;
  },
  dock(it) {
    const r = box(it.rect), sl = box(it.slot);
    let s = rect(r, { class: cls('dock', it.selected && 'selected'), 'data-dock': it.key });
    s += frame(r, cls('dockedge', it.selected && 'selection'));
    s += ptext(r.x + 3 * U, r.y + r.h / 2 - TH / 2, `${it.name} :`, { cls: 'dockname' });
    s += R(sl, 'slotback deco') + frame(sl, cls('slotedge', it.kind));
    s += ctext(sl.x + sl.w / 2, sl.y + sl.h / 2, it.typeLabel, { cls: 'porttext' });
    return `<g>${title(it.title)}${s}</g>`;
  },
  socket: (it) => port(it, 'data-in'),
  outlet: (it) => port(it, 'data-out'),
  slot(it) {
    const r = box({ x: it.x - it.w / 2, y: it.y - metrics.port.h / 2, w: it.w, h: metrics.port.h });
    return R(r, 'slotback deco') + frame(r, cls('slotedge type')) + ctext(it.x, r.y + r.h / 2, it.label, { cls: 'porttext slottext' });
  },
  route: (it) => `<path class="route" d="${line(it.points)}"/>`,
  internal: (it) => `<path class="internal" d="${line(it.points)}"/>`,
  riser: (it) => `<path class="riser" d="${line([it.from, it.to])}"/>`,
  gate(it) {
    if (it.role === 'capture') return R({ x: it.x - 3 * U, y: it.y - 4 * U, w: 6 * U, h: 8 * U }, 'gate capture', { 'data-gate': 'capture' });
    // A blueprinted block's own output, capped inside the wall.
    if (it.role === 'seal') return R({ x: it.x - 4 * U, y: it.y - U, w: 8 * U, h: 3 * U }, 'gate seal', { 'data-gate': 'seal' });
    return '';
  },
  // A port whose connection continues on a hidden level above: a stub up
  // from it, capped with a chevron per level.
  link(it) {
    let s = `<path class="link" d="M${snap(it.x)} ${snap(it.y)}V${snap(it.y - 12)}"/>`;
    for (let i = 0; i < it.n; i++) s += sprite('up', it.x - 3, it.y - 16 - i * 6, 'linkmark', '#', 1);
    return `<g class="${it.kind}">${s}${title(it.title ?? 'Continues on a level above')}</g>`;
  },
  wireFault: wireFault(track),
  wire(it) {
    const d = track(it.points);
    let s = `<path class="wire under" d="${d}"/><path class="wire over" d="${d}"/>`;
    if (it.kind !== 'type') s += `<path class="wire marks" d="${d}"/>`;
    if (it.id) s += `<path class="hit" data-wire="${esc(it.id)}" d="${it.hit ? track(it.hit) + ' ' : ''}${d}">${title(it.err)}</path>`;
    return `<g class="${cls(it.kind, it.err && 'bad', it.selected && 'selected')}">${s}</g>`;
  },
  junction: (it) => `<g class="${it.kind}">${R({ x: it.x - 4, y: it.y - 4, w: 8, h: 8 }, 'junction')}${R({ x: it.x - U / 2 - 0.5, y: it.y - 1, w: 2, h: 2 }, 'junctioncore')}</g>`,
  error: (it) => tag(it.x, it.y - 3, it.text, 'nodeerr'),
};

// The floor tile: a seam on two sides and a speck.
const background = (scene) => '<defs><pattern id="px-tile" width="16" height="16" patternUnits="userSpaceOnUse">' +
  '<rect class="seam" x="14" width="2" height="16"/><rect class="seam" y="14" width="16" height="2"/>' +
  '<rect class="speck" x="6" y="4" width="2" height="2"/></pattern>' +
  '<pattern id="px-hatch" width="12" height="12" patternUnits="userSpaceOnUse"><rect class="hatchbase" width="12" height="12"/>' +
  [0, 1, 2, 3, 4, 5].map((i) => `<rect class="hatch" x="${((i * 2) % 12)}" y="${i * 2}" width="6" height="2"/><rect class="hatch" x="${((i * 2) % 12) - 12}" y="${i * 2}" width="6" height="2"/>`).join('') +
  '</pattern>' +
  '<pattern id="px-hazard" width="16" height="16" patternUnits="userSpaceOnUse"><rect class="hazardbase" width="16" height="16"/>' +
  Array.from({ length: 8 }, (_, i) => `<rect class="hazard" x="${i * 2}" y="${i * 2}" width="8" height="2"/><rect class="hazard" x="${i * 2 - 16}" y="${i * 2}" width="8" height="2"/>`).join('') +
  '</pattern></defs>' +
  rect(scene.frame, { class: 'backdrop', 'data-background': 1 }) +
  rect(scene.frame, { class: 'tiles deco' });

const emptyMessage = () => ptext(40, 50, 'EMPTY WORKSPACE.', { cls: 'zonetitle' });
const dragLine = (a, b) => `<path class="drag" d="M${snap(a.x)} ${snap(a.y)} L${snap(b.x)} ${snap(b.y)}"/>`;

export default { id: 'pixel', name: 'Pixel', css: 'themes/pixel.css', metrics, drawers, background, emptyMessage, dragLine };
