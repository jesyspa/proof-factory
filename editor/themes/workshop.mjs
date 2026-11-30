// Workshop, the default theme: a dark green factory floor. Constants are
// riveted plates, constructors capsules, Build a hatched frame; belts carry
// data, pipes proofs, dashed lines types. See svg.mjs for what a theme is.
import { attr, chevrons, cls, corners, dragLine, emptyMessage, esc, flowPath, poly, rect, stageLink, stagesOf, stop, text, title, wireFault } from './svg.mjs';

export const metrics = {
  textW: (s, size = 11) => String(s).length * size * 0.62,
  // beside (optional): a zone's result label is printed right of its socket, not on it.
  port: { h: 16, pad: 14, min: 24, nub: 14, gap: 8 },
  // slot: the length of Build's function slot on its left side.
  // openH: the height of an opened block before its dependency lanes; slotRow
  // and laneTop: where its type slots and the first lane sit below its top.
  block: { slot: 24, h: 38, openH: 70, minW: 72, labelSize: 13, slotRow: 22, laneTop: 36, lane: 6 },
  // result: how far above the bottom edge a zone's result socket sits.
  // pad: the room a zone keeps around its contents when it grows to fit them.
  zone: { header: 40, bottom: 28, result: 14, pad: 14, titleSize: 12 },
  // The extra wall of a blueprint or Π zone; top and bottom walls are thicker.
  outer: { side: 14, top: 30, bottom: 30 },
  bpBlock: { side: 8, top: 12, bottom: 14 },
  // top and bottom: a Match without arms; band: the thin bands of one with arms.
  match: { top: 50, bottom: 44, band: 8 },
  dock: { h: 26, size: 13 },
  // Where each level sits when several are shown at once.
  levels: { dx: 30, dy: -30 },
  // The distance between wire lanes; ports sit on this grid.
  lane: 12,
  // Below `below` on screen a block is small: h tall, at least w wide.
  small: { w: 48, h: 22, labelSize: 11, nub: 10, gap: 2, hang: 4 },
  scales: [0.6, 0.8, 1, 1.25, 1.5],
};

// Routed wires turn on rounded corners.
const curve = (points) => corners(points, 'round', 8);

const autoMark = (x, y) => `<g class="auto" transform="translate(${x} ${y})"><circle r="5.5"/><path d="M-3.2 0H3.2M-1.6 -2.8L1.6 2.8M1.6 -2.8L-1.6 2.8"/></g>`;

function port(it, dataKey) {
  const { x, y, w, label, kind, flags = {} } = it;
  const h = metrics.port.h;
  // A side socket (Build's function slot, a dock's type) is cut into that side.
  const r = it.edge ? { x: x - h / 2, y: y - w / 2, w: h, h: w } : { x: x - w / 2, y: y - h / 2, w, h };
  const c = cls('port', kind, it.slot && 'typesocket', it.seal && 'resultseal', it.above && 'above', flags.missing && 'hole', flags.error && 'bad', flags.capped && 'capped', flags.forced && 'forced');
  let s = rect(r, { class: c, [dataKey]: it.key, 'data-forced': flags.forced && '1', rx: kind === 'pipe' && !it.slot && !it.seal ? 8 : 2 }).replace('/>', `>${title(it.title ?? label)}</rect>`);
  if (it.seal) s += rect({ ...r, y: r.y + h - 2, h: 2 }, { class: 'seal-stop' });
  if (label) s += text(x, y + 4, label, { 'text-anchor': 'middle', class: 'porttext' });
  // A capped input is closed off by a lid on top.
  if (flags.capped) s += rect({ x: r.x - 3, y: r.y - 4, w: w + 6, h: 6 }, { class: 'lid', rx: 2 });
  if (flags.forced) s += autoMark(r.x, r.y);
  return s + stop(it, h);
}

const drawers = {
  zone(it, drawStage = stageLink) {
    const { rect: r, role, outer, header, bottom } = it;
    const sel = it.selected ? 'selected' : '';
    const hit = it.echo ? {} : { 'data-select': it.id, 'data-move': it.movable ? it.id : undefined };
    if (it.echo) {
      const outline = rect(r, { class: cls('zone echo', role), rx: 3 });
      if (!it.selectOnly) return outline;
      const band = rect({ ...r, h: header }, { class: cls('band', role, sel), rx: 3, 'data-select': it.id });
      return outline + `<g class="select-only block-echo">${band}</g>`;
    }
    let s = '';
    if (outer) s += rect(outer, { class: cls('outerwall', role, sel), rx: 6, ...hit });
    s += rect(r, { class: cls('zone', role, !outer && sel), rx: 3, ...hit });
    s += rect({ x: r.x, y: r.y, w: r.w, h: header }, { class: cls('band', role), rx: 3, ...hit });
    if (bottom) s += rect({ x: r.x, y: r.y + r.h - bottom, w: r.w, h: bottom }, { class: cls('band', role), rx: 3, ...hit });
    // A staged header: a stage whose inputs enter on a level above is
    // raised, with a chevron per level; one on a level below is sunk.
    for (const st of stagesOf(it)) {
      const b = { x: st.x0, y: r.y, w: st.x1 - st.x0, h: header };
      if (st.up > 0) {
        const g = rect(b, { class: 'stage above' }) + (drawStage === stageLink
          ? `<path class="stagemark" d="${chevrons(st.markX, r.y + header - 8, st.up)}"/>` : '');
        // A lip with a shadow below makes the stage a step down to this level.
        s += drawStage(st, b, g) + `<path class="stagelip" d="M${st.x0} ${r.y + header} H${st.x1}"/>`;
      } else if (st.up < 0) s += rect(b, { class: 'stage below' });
      if (!st.first) s += `<path class="stagecut" d="M${st.x0} ${r.y + 3} V${r.y + header}"/>`;
    }
    s += text(r.x + 8, r.y + 15, it.title, { class: 'zonetitle' });
    for (const [x0, x1] of it.gaps ?? []) s += rect({ x: x0, y: outer.y - 1, w: x1 - x0, h: metrics.outer.top + 2 }, { class: 'wallgap' });
    const grip = outer ?? r;
    if (it.resizable) s += rect({ x: grip.x + grip.w - 10, y: grip.y + grip.h - (outer ? 22 : 10), w: 10, h: 10 }, { class: 'resize', 'data-resize': it.id });
    return `<g${attr({ 'data-node': it.id })}>${s}</g>`;
  },
  block(it) {
    const { rect: r, role, bp } = it;
    const sel = it.selected ? 'selected' : '';
    const hit = { 'data-select': it.id, 'data-move': it.selectOnly ? undefined : it.id };
    let s = '';
    if (bp) {
      // A blueprinted block sits in a tight box; open inputs pass through gaps in its top wall.
      const b = bp.box;
      let top = `M${b.x} ${b.y}`;
      for (const [g0, g1] of bp.gaps) top += ` H${g0} M${g1} ${b.y}`;
      top += ` H${b.x + b.w}`;
      s += rect(b, { class: 'bpbox', rx: 4, ...hit }) +
        `<path class="bpwall" d="${top} M${b.x} ${b.y} V${b.y + b.h} H${b.x + b.w} V${b.y}"/>`;
    }
    const shape = role === 'ctor' ? { rx: Math.min(r.h / 2, 19) } : role === 'build' ? { rx: 10 } : { rx: 3 };
    s += rect(r, { class: cls('plate', role), ...hit, ...shape });
    if (it.small) s += `<path class="flow" d="${flowPath(it.flow)}"/>`;
    else if (role === 'const' || role === 'type') {
      s += rect({ x: r.x + 5, y: r.y + 5, w: r.w - 10, h: r.h - 10 }, { class: 'inset', rx: 2 });
      for (const [dx, dy] of [[7, 7], [7, r.h - 7], [r.w - 7, 7], [r.w - 7, r.h - 7]]) s += `<circle class="rivet" cx="${r.x + dx}" cy="${r.y + dy}" r="2.2"/>`;
    }
    if (role === 'build') s += `<path class="buildmark" d="${it.small ? `M${r.x + 9} ${r.y + r.h / 2 - 5} l5 5 l-5 5` : `M${r.x + 16} ${r.y + r.h / 2 - 7} l7 7 l-7 7`}"/>`;
    // Self is a miniature of the floor it belongs to: a header band with
    // its docks, a bottom band with its result.
    if (role === 'self' && !it.small) {
      const m = { x: r.x + 6, y: r.y + 4, w: r.w - 12, h: r.h - 8 };
      s += rect(m, { class: 'mini', rx: 2 }) + rect({ ...m, h: 7 }, { class: 'miniband', rx: 2 }) +
        rect({ ...m, y: m.y + m.h - 5, h: 5 }, { class: 'miniband', rx: 2 });
    }
    s += text(it.labelX ?? r.x + r.w / 2, it.labelY ?? r.y + r.h / 2 + 5, it.label, { 'text-anchor': 'middle', class: cls('blocklabel', role, it.small && 'small') });
    return `<g${attr({ class: cls(sel, it.selectOnly && 'select-only', it.type === 'blockEcho' && 'block-echo'), 'data-node': it.id })}>${s}</g>`;
  },
  blockEcho(it) { return drawers.block(it); },
  dock(it) {
    const r = it.rect;
    return `<g>${title(it.title)}${rect(r, { class: cls('dock', it.selected && 'selected'), rx: 3, 'data-dock': it.key })}` +
      (it.name ? text(r.x + 8, r.y + r.h / 2 + 5, `${it.name} :`) : '') +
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
  // A side-wall capture or the seal on a blueprinted block's output.
  gate(it) {
    if (it.role === 'capture') return rect({ x: it.x - 4, y: it.y - 7, w: 8, h: 14 }, { class: 'gate capture', rx: 2, 'data-gate': 'capture' });
    // A blueprinted block's own output, capped inside the wall.
    if (it.role === 'seal') return rect({ x: it.x - 8, y: it.y - 3, w: 16, h: 6 }, { class: 'gate seal', rx: 2, 'data-gate': 'seal' });
    return '';
  },
  // A port whose connection continues on a hidden level above: a stub up
  // from it, capped with a chevron per level.
  link({ x, y, n, kind, target, title: description }, drawStage = stageLink) {
    const mark = `<path class="link" d="M${x} ${y} V${y - 12} ${chevrons(x, y - 15, n)}"/>`;
    const h = 21 + (n - 1) * 5;
    return `<g class="${kind}">${target === undefined ? mark + title(description ?? 'Continues on a level above')
      : drawStage({ level: target }, { x: x - 7, y: y - h, w: 14, h }, mark, description)}</g>`;
  },
  wireFault: wireFault(curve),
  wire(it) {
    const d = curve(it.points);
    let s = `<path class="wire rail" d="${d}"/>`;
    if (it.kind !== 'type') s += `<path class="wire inner" d="${d}"/>`;
    if (it.id) s += `<path class="hit" data-wire="${esc(it.id)}" d="${it.hit ? curve(it.hit) + ' ' : ''}${d}">${title(it.err)}</path>`;
    return `<g class="${cls(it.kind, it.err && 'bad', it.selected && 'selected')}">${s}</g>`;
  },
  junction: (it) => `<g class="${it.kind}"><circle class="junction" cx="${it.x}" cy="${it.y}" r="4"/></g>`,
  error: (it) => text(it.x, it.y, it.text, { class: 'nodeerr' }),
};

const background = (scene) => '<defs><pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse"><path class="gridline" d="M24 0H0V24"/></pattern></defs>' +
  rect(scene.frame, { fill: 'url(#grid)', 'data-background': 1 });

const theme = { id: 'workshop', name: 'Workshop', css: 'themes/workshop.css', metrics, drawers, background, emptyMessage, dragLine };
export default theme;
