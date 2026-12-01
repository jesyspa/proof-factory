// What every theme shares: SVG string helpers and the frame that draws a
// scene's items in layer order.
//
// A theme is a module whose default export is
//   { id, name, css, metrics, drawers, background?, emptyMessage?, dragLine? }
// css is the theme's stylesheet, relative to editor/. metrics sizes the
// layout (see workshop.mjs for every field scene.mjs reads). drawers has one
// function per scene item type returning an SVG string. The interface and
// the end-to-end scripts rely on these attributes, which drawers must keep:
//   data-select, data-move, data-resize  on zones and blocks
//   data-node                            on the group of a zone or block
//   data-dock, data-in, data-out         on docks, sockets and outlets
//   data-forced                          on a socket the checker filled in
//   data-wire                            on a wire's hit path
//   data-gate                            on a gate (its role)
// A theme may leave out the drawers in shared below.
// drawScene wraps each item in a group with the classes ghost, dim, reach
// and lv0–lv3, which interaction relies on as well.

export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const attr = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== false)
  .map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
export const cls = (...xs) => xs.filter(Boolean).join(' ');
export const rect = (r, a = {}) => `<rect${attr({ x: r.x, y: r.y, width: r.w, height: r.h, ...a })}/>`;
export const text = (x, y, s, a = {}) => `<text${attr({ x, y, ...a })}>${esc(s)}</text>`;
export const title = (s) => (s ? `<title>${esc(s)}</title>` : '');
// n chevrons pointing up, stacked from (x, y) upwards, each w wide and
// h tall, as path data.
export function chevrons(x, y, n) {
  const w = 6, h = 3;
  let d = '';
  for (let i = 0; i < n; i++) {
    const b = y - i * (h + 2);
    d += `M${x - w / 2} ${b} L${x} ${b - h} L${x + w / 2} ${b} `;
  }
  return d.trim();
}
// The parts of a zone's header that its staged docks take, each with how
// far its level is from the frame's level: up > 0 for a stage on a level
// above, whose inputs enter there. On the focused level a raised stage's
// inputs are outlets on its lip (scene.mjs), and markX places its chevrons.
// The last stage reaches the frame's right edge.
export const stagesOf = (it) => (it.stages ?? []).map((st, i, all) => {
  const right = it.rect.x + it.rect.w;
  const x1 = i === all.length - 1 ? right : Math.min(st.x1, right);
  const center = (st.x0 + x1) / 2;
  return { ...st, x1, first: i === 0, up: st.level - (it.level ?? 0),
    markX: st.markX ?? center };
});
// A raised stage as a control: activating it focuses the stage's level
// (see app.mjs). The transparent hit rect lies over the decorations.
export const stageLink = (st, b, inner, label = `Go to ${st.level ? `floor ${st.level}` : 'the ground floor'}`) =>
  `<g class="stagelink" data-stage="${st.level}" role="button" tabindex="0" aria-label="${esc(label)}">${title(label)}${inner}${rect(b, { class: 'stagehit' })}</g>`;
// Where a wire stops at a port (A1, a plug on a seat): a bright seat across
// the port's mouth, and the wire's plug resting on it. An open input shows
// its seat in gold (`open`); an input the checker fills shows a plug in the
// type's colour (`forced`). A wire passing through a wall (a gate) has no
// stop. `gw` is the plug's width across the wire, `ph` its depth.
export function stop(it, h, { gw = 12, ph = 5, bar = 3 } = {}) {
  const f = it.flags ?? {};
  if (it.seal || f.capped || (it.type === 'outlet' && !it.wired)) return '';
  const state = it.wired ? 'wired' : f.forced ? 'forced' : f.missing ? 'open' : null;
  if (!state) return '';
  const dir = it.type === 'outlet' ? 'bottom' : it.edge ?? 'top';
  const g = it.slot ? Math.max(4, gw - 4) : gw;
  // The mouth's centre and the unit vector pointing out along the wire.
  const [mx, my, ux, uy] = { top: [it.x, it.y - h / 2, 0, -1], bottom: [it.x, it.y + h / 2, 0, 1],
    left: [it.x - h / 2, it.y, -1, 0], right: [it.x + h / 2, it.y, 1, 0] }[dir];
  const across = (cx, cy, len, depth) => uy ? { x: cx - len / 2, y: cy - depth / 2, w: len, h: depth } : { x: cx - depth / 2, y: cy - len / 2, w: depth, h: len };
  let s = rect(across(mx, my, g + 4, bar), { class: cls('seat', state === 'open' && 'open') });
  if (state !== 'open') {
    s += rect(across(mx + ux * (bar / 2 + ph / 2), my + uy * (bar / 2 + ph / 2), g, ph), { class: cls('plug', state === 'forced' ? 'forced' : it.kind), rx: 1 });
  }
  return `<g class="stop">${s}</g>`;
}

// A small block's flow: each input runs down from the top edge, the lines
// join, and one line runs on down to the output.
export function flowPath({ xs, outX, y0, y1, joinY }) {
  const ins = xs.map((x) => `M${x} ${y0} V${joinY} H${outX}`).join(' ');
  return `${ins} M${outX} ${xs.length ? joinY : joinY + 2} V${y1}`;
}
export const poly = (points) => points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');

// A routed wire: a right-angled polyline whose corners the theme styles.
// style is 'round' (a quarter curve), 'cut' (a 45° chamfer) or 'step' (two
// stairs); r is the corner's size, shrunk where a segment is too short.
export function corners(points, style, r) {
  let d = `M${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    const k = Math.min(r, Math.hypot(b.x - a.x, b.y - a.y) / 2, Math.hypot(c.x - b.x, c.y - b.y) / 2);
    const u = { x: Math.sign(b.x - a.x), y: Math.sign(b.y - a.y) }, v = { x: Math.sign(c.x - b.x), y: Math.sign(c.y - b.y) };
    const at = (s, t) => `${b.x + u.x * s + v.x * t} ${b.y + u.y * s + v.y * t}`;
    if (!k || (u.x === v.x && u.y === v.y)) d += ` L${b.x} ${b.y}`;
    else if (style === 'round') d += ` L${at(-k, 0)} Q${b.x} ${b.y} ${at(0, k)}`;
    else if (style === 'cut') d += ` L${at(-k, 0)} L${at(0, k)}`;
    else d += ` L${at(-k, 0)} L${at(-k / 2, 0)} L${at(-k / 2, k / 2)} L${at(0, k / 2)} L${at(0, k)}`;
  }
  const z = points.at(-1);
  return `${d} L${z.x} ${z.y}`;
}

// Follow the shared trunk as well as the bad branch without changing the
// appearance of healthy branches or intercepting clicks on the net.
export const wireFault = (path) => (it) => `<path class="wire-fault${it.selected ? ' selected' : ''}" d="${it.hit ? path(it.hit) + ' ' : ''}${path(it.points)}"/>`;

const outputHint = ({ x, y, w }, h) => rect({ x: x - w / 2 - 3, y: y - h / 2 - 3, w: w + 6, h: h + 6 },
  { class: 'output-hint', rx: 5, 'aria-hidden': 'true' });

export function drawScene(scene, theme, { stageLinks = true, selectable = false } = {}) {
  const drawStage = stageLinks ? stageLink : (_stage, _bounds, inner) => inner;
  // Within a layer the focused level comes last, so where a faint port lies
  // under a focused one, the focused one takes the click.
  const vivid = (it) => (it.vis === 'vivid' ? 1 : 0);
  const items = scene.items.map((it, i) => [it, i])
    .sort((a, b) => (a[0].layer - b[0].layer) || (vivid(a[0]) - vivid(b[0])) || (a[1] - b[1]));
  // The ground shows only on the floor: outside its frames there is no board.
  const floors = scene.items.filter((it) => it.type === 'zone' && it.role === 'floor').map((it) => rect(it.rect)).join('');
  let s = !theme.background ? '' : floors ? `<clipPath id="floor-area">${floors}</clipPath><g clip-path="url(#floor-area)">${theme.background(scene)}</g>`
    : theme.background(scene);
  for (const [it] of items) {
    const port = it.type === 'socket' || it.type === 'outlet';
    const c = cls(it.vis !== 'vivid' && it.vis, it.statement && 'statement', it.reach && 'reach', it.advice && 'advice', port && 'wire-port', `lv${Math.min(it.level ?? 0, 3)}`);
    const full = it.vis === 'vivid' && !it.statement ? it.fullLabel : undefined;
    const boardTarget = selectable && !it.statement && (it.vis === 'vivid' || it.reach) && selectionTarget(it);
    const focus = boardTarget ? { tabindex: 0, role: 'button', 'aria-label': boardTarget.label, 'data-board-select': boardTarget.key }
      : full ? { tabindex: 0, role: 'img', 'aria-label': full } : {};
    if (full) focus['data-formula'] = full;
    const hint = it.outputHint ? outputHint(it, theme.metrics.port.h) : '';
    s += `<g${attr({ class: c, ...focus })}>${full ? title(full) : ''}${hint}${(theme.drawers[it.type] ?? shared[it.type])(it, drawStage)}</g>`;
  }
  return s;
}

function selectionTarget(it) {
  if (it.type === 'wire' && it.id) return { key: `wire:${it.id}`, label: 'Wire' };
  if (it.type === 'dock') return { key: `dock:${it.key}`, label: it.fullLabel || it.name || 'Input' };
  if (it.type === 'socket' || it.type === 'outlet') {
    const name = it.type === 'socket' ? 'Socket' : 'Outlet';
    const detail = it.fullLabel || it.label || (it.type === 'outlet' ? it.title : '');
    return { key: `${it.type}:${it.key}`, label: detail ? `${name}: ${detail}` : name };
  }
  if (it.type === 'block' || it.type === 'blockEcho' || (it.type === 'zone' && (!it.echo || it.selectOnly))) {
    return { key: `node:${it.id}`, label: it.label || it.title || ({ built: 'Build', lambda: 'λ zone', pi: 'Π zone', match: 'Match', blueprint: 'Blueprint' })[it.role] || 'Block' };
  }
}

// Drawers every theme shares, styled in editor.css: a ring around the socket
// a problem points at, and the outline of the zone a block will land in.
const shared = {
  machineControls({ id, rect: { x, y, w, h }, controls, small }) {
    const body = controls.map((c) => c.action
      ? `<button${attr({ class: /^[+−]$/.test(c.text ?? '') ? 'square' : undefined, 'data-machine': id, 'data-action': c.action, title: c.label, 'aria-label': c.label, 'aria-pressed': c.pressed, 'aria-disabled': c.disabled ? 'true' : undefined })}>${esc(c.text ?? c.label)}</button>`
      : `<span class="arity">${esc(c.text)}</span>`).join('');
    return `<foreignObject${attr({ x, y, width: w, height: h })}><div xmlns="http://www.w3.org/1999/xhtml" class="machine-controls${small ? ' small' : ''}">${body}</div></foreignObject>`;
  },
  armStage(it, drawStage) {
    const r = it.rect, y = r.y + r.h / 2;
    return drawStage({ level: it.target }, r,
      rect(r, { class: 'arm-stage', rx: 3 }) +
      `<path class="arm-stage-mark" d="${chevrons(r.x + 12, y + 3, it.rise)}"/>` +
      text(r.x + 22, y + 4, it.label, { class: 'arm-stage-name' }), `Show ${it.fullLabel ?? it.label} on floor ${it.target}`);
  },
  // The rewritten type of a value where it enters a Match arm, just inside
  // the arm's wall above the gate.
  refined(it) {
    const w = it.label.length * 6.5 + 10, h = 15;
    const x = it.side === 'left' ? it.x + 6 : it.x - 6 - w;
    return `<g class="refined-type ${it.kind}">${title(`In this arm: ${it.label}`)}` +
      rect({ x, y: it.y - h - 5, w, h }, { rx: 3 }) + text(x + 5, it.y - 9, it.label) + '</g>';
  },
  highlight: (it) => rect({ x: it.x - it.w / 2 - 5, y: it.y - it.h / 2 - 5, w: it.w + 10, h: it.h + 10 }, { class: 'socket-highlight', rx: 6 }),
};
export const landing = (r, id) => rect(r, { class: 'landing', 'data-landing': id, rx: 6 });

export const emptyMessage = () => '<text x="40" y="60">No machines.</text>';
export const dragLine = (a, b) => `<path class="drag" d="M${a.x} ${a.y} L${b.x} ${b.y}"/>`;
