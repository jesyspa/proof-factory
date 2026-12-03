import { CLOSED_END, MIN_SCALE, fit } from './camera.ts';
import type { Camera } from './camera.ts';
import type { NodeView, Rect, Row, Scene } from './layout.ts';
import { fittingBox, landingBox } from './ports.ts';

const open = (r: Row) => r.missing && !r.wired && !r.capped;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const result = (v: NodeView) => v.right.find(r => r.key === 'result');

export function wholeCamera(scene: Scene, w: number, h: number): Camera {
  const c = fit(scene.w + 40, scene.h + 40, w, h);
  return { ...c, x: c.x - 20, y: c.y - 20 };
}

export function openingCamera(scene: Scene, w: number, h: number): Camera {
  const [root] = scene.nodes;
  if (!root || !w || !h) return wholeCamera(scene, w, h);

  // An unfinished editable part is more useful than the machine's outer goal,
  // which may already be wired to that part.
  const part = scene.nodes.find(v => !v.locked && (v.rows.some(open) || (v.isZone && v.right.some(open))));
  const sink = part ?? root;
  // When the job is a wire across the outer room, its statement is part of
  // the lesson. Keep that context if the whole room fits near natural size.
  if (sink === root) {
    const whole = wholeCamera(scene, w, h);
    if (whole.scale >= 0.9) return whole;
  }
  const row = sink.isZone ? result(sink) : sink.rows.find(open);
  if (!row || (!part && !open(row))) return wholeCamera(scene, w, h);
  const room = sink.isZone ? sink : ('zone' in sink.node && scene.byId.get(sink.node.zone)) || root;
  const boxes: Rect[] = [];
  if (!sink.isZone) boxes.push(sink);
  if (row.fitting) boxes.push(fittingBox(row.fitting), landingBox(row.fitting));
  else boxes.push({ ...row.at, w: 1, h: 1 });
  if (sink === root) boxes.push({ x: row.at.x, y: root.y + root.h, w: 1, h: 0 }); // Goal plate

  const inputs = room.rows.filter(r => r.valueFitting);
  // In the outer room, prefer inputs that already have the requested type,
  // or show the working floor's inputs rather than the statement above them.
  const matching = row.type && !row.type.includes('…') ? inputs.filter(r => r.type === row.type) : [];
  const bank = room !== root ? inputs : matching.length ? matching : inputs.filter(r => r.deck === room.deck);
  for (const r of bank) {
    const b = fittingBox(r.valueFitting!);
    boxes.push({ ...b, y: b.y - 26, h: b.h + 26 }); // include the input name above the fitting
  }
  if (room !== root) {
    boxes.push({ x: room.x, y: room.y, w: 52, h: 52 }); // the zone's label
    if (sink === room && room.workBay) boxes.push(room.workBay);
  } else if (!part && !bank.length && root.interior) {
    // Leave space to place a block when there is no wire to start from.
    boxes.push({ ...root.interior, h: Math.min(root.interior.h, 180) });
  }

  const l = Math.min(...boxes.map(b => b.x)), r = Math.max(...boxes.map(b => b.x + b.w));
  const t = Math.min(...boxes.map(b => b.y)), b = Math.max(...boxes.map(b => b.y + b.h));
  const scale = Math.max(MIN_SCALE, Math.min(CLOSED_END, (w - 40) / (r - l), (h - 40) / (b - t)));
  const width = w / scale, height = h / scale, pad = 12 / scale;
  // Avoid using half the screen for blank space to the side of the machine.
  const left = root.x - pad, right = root.x + root.w + pad - width;
  const x = clamp(clamp((l + r - width) / 2, Math.min(left, right), Math.max(left, right)), r + pad - width, l - pad);

  // Give spare space to the working area before showing locked statement blocks.
  let above = -Infinity, below = Infinity;
  for (const v of scene.nodes) if (v.locked && !v.isZone && v.x < x + width && v.x + v.w > x) {
    if (v.y + v.h <= t) above = Math.max(above, v.y + v.h + 8);
    if (v.y >= b) below = Math.min(below, v.y - 16);
  }
  const centred = (t + b - height) / 2;
  const uncluttered = clamp(centred, Math.min(above, below - height), Math.max(above, below - height));
  const y = clamp(uncluttered, b + pad - height, t - pad);
  return { x, y, scale };
}
