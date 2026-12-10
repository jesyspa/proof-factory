import type { Presentation, Pt, Rect } from '../board.ts';
import type { Camera } from '../camera.ts';
import { GRID, K, hasRoom, holdAreas, inside, layerAt } from '../canvas/geometry.ts';
import { samePort } from '../../graph.ts';
import type { End, NodeId, Socket } from '../../graph.ts';
import { holderAt, local } from '../canvas/scene.ts';
import { layerOf, portLayer } from '../layers.ts';
import { shows } from '../canvas/visible.ts';
import type { Range } from '../canvas/visible.ts';
import type { Aim, Game, Placement } from '../state.ts';
import type { View } from '../view.ts';

const targetLayer = (game: Game, feeds: End<Socket> | undefined, layer: number) => feeds
  ? portLayer(game.layers, feeds.node, feeds.port) : layer;

// The socket a chosen block is to feed: the one picked before it, else an empty
// one the pointer is on, port or tag, that can take it.
const SOCKET_REACH = 12; // on screen
function fedAt(game: Game, view: View, pointer: Pt): End<Socket> | undefined {
  const { placing } = view;
  if (view.feeding || !placing || placing.kind === 'build-from') return view.feeding ?? undefined;
  let nearest: End<Socket> | undefined, distance = SOCKET_REACH / view.camera.scale;
  for (const v of game.scene.nodes) for (const { socket, at, pill, wireable } of v.plugs) {
    const d = pill && inside(pill, pointer) ? 0 : Math.hypot(at.x - pointer.x, at.y - pointer.y);
    if (socket && wireable !== false && d <= distance && shows(game.scene.range, portLayer(game.layers, v.id, socket))) {
      nearest = { node: v.id, port: socket }; distance = d;
    }
  }
  const zone = nearest && holderAt(game.scene, pointer);
  if (!zone || game.machine.wires.some(w => w.to.node === nearest!.node && samePort(w.to.port, nearest!.port))) return;
  return game.placementFits(placing, zone.id, { feeds: nearest }) ? nearest : undefined;
}

export function placementAt(game: Game, view: View, pointer: Pt) {
  const zone = holderAt(game.scene, pointer);
  if (!zone) return { zone: undefined, layer: 0, feeds: undefined };
  const relLayer = layerAt(game.scene.ctx, zone.id, local(zone, pointer));
  const feeds = fedAt(game, view, pointer);
  return { zone: zone.id, layer: targetLayer(game, feeds, layerOf(game.layers, zone.id) + relLayer), feeds };
}

// Why there is no zone to drop into at `pointer`.
export function noZone(game: Game, pointer: Pt) {
  const root = (game.scene.full ?? game.scene).nodes[0];
  return inside(root, pointer) ? 'That layer is hidden' : 'Blocks go on the board';
}

export function sizesOnPlacement(tool: Placement) {
  return tool.kind === 'lambda' || tool.kind === 'pi' || tool.kind === 'match' || tool.kind === 'map' || tool.kind === 'bind';
}

// A part drawn corner to corner: one corner is pinned, and the other follows
// the pointer. `hint` says how to finish, the first time a corner waits.
export type ZoneDraft = {
  tool: Placement;
  presentation: Presentation;
  range: Range;
  press: Pt;
  to?: Pt;
  hint?: boolean;
};

// The draft, dropped once the tool, the board or the layer range has changed.
export function currentDraft(game: Game, view: View) {
  const d = view.zoneDraft;
  if (d && d.tool === view.placing && d.presentation === game.presentation && d.range === game.range) return d;
  view.zoneDraft = undefined;
}

// Pins the first corner of a part that is drawn, where there is a zone to take it.
export function pinCorner(game: Game, view: View, press: Pt): ZoneDraft | undefined {
  const tool = view.placing;
  if (!tool || !sizesOnPlacement(tool) || placementAt(game, view, press).zone === undefined) return;
  return view.zoneDraft = { tool, presentation: game.presentation, range: game.range, press };
}

// How far on screen the pointer goes from the pinned corner before it draws a
// size; nearer than that, the part takes its own.
const DRAWS_FROM = 5;
export function drawTo(draft: ZoneDraft, camera: Camera, to: Pt) {
  draft.to = Math.hypot(to.x - draft.press.x, to.y - draft.press.y) * camera.scale > DRAWS_FROM ? to : undefined;
}

export function placementAim(game: Game, view: View, pointer: Pt) {
  const d = currentDraft(game, view);
  const press = d?.press ?? pointer;
  const target = placementAt(game, view, press);
  const at = d?.to ? { x: Math.min(press.x, d.to.x), y: Math.min(press.y, d.to.y) } : press;
  const size = d?.to && { w: Math.abs(press.x - d.to.x), h: Math.abs(press.y - d.to.y) };
  return { zone: target.zone, at, options: { layer: target.layer, feeds: target.feeds, centerd: !size, size } };
}

// A part lands near the pointer. It settles clear of margins, tags and
// neighbors by up to half its width sideways and a tag row past half its
// height. Where it would have to go further although its layer has room for it,
// it is refused. A layer that must grow for it takes it wherever it is let go,
// but layer 1 stands its parts over the floor and takes none let go beside or
// under.
export const NO_ROOM = 'No room here';
// A Match's own surface, between and around its arms, takes nothing: what is let
// go there would land beside the whole Match.
export const BETWEEN_ARMS = 'Blocks go inside a case';
export function overMatch(game: Game, zone: NodeId, pointer: Pt, moving?: NodeId) {
  return game.scene.nodes.some(v => v.shape === 'match' && v.holder === zone && v.id !== moving && inside(v, pointer));
}
export function movedAside(game: Game, box: Rect, held: Rect, zone: NodeId, pointer: Pt, part: NodeId, shape = game.scene.ctx) {
  const holder = game.scene.byId.get(zone)!;
  if (Math.abs(box.x - held.x) <= box.w / 2 + K.PILL * holder.unit
    && Math.abs(box.y - held.y) <= box.h / 2 + (K.PORTS + K.PILL) * holder.unit) return false;
  const at = local(holder, pointer), r = layerAt(game.scene.ctx, zone, at);
  if (r === 1 && at.y > game.scene.ctx.p.floors[zone].y) return true;
  return hasRoom(game.scene.ctx, zone, r, part, shape);
}

// What placing at `pointer` would do, and the room it asks for there. A part
// dragged out to a size, or made to feed a socket, is not held to the pointer.
export function placementOutcome(game: Game, view: View, pointer: Pt) {
  const aimedAt = placementAim(game, view, pointer), { zone, at, options } = aimedAt;
  let aim: Aim = zone ? game.placementCheck(view.placing!, zone, at, options) : { refusal: noZone(game, at) };
  const { box } = aim;
  const size = box ?? { w: K.BW, h: K.BH };
  const held = { x: at.x - size.w / 2, y: at.y - size.h / 2, w: size.w, h: size.h };
  if (zone && options.centerd && !options.feeds && overMatch(game, zone, at)) aim = { refusal: BETWEEN_ARMS };
  else if (box && options.centerd && !options.feeds) {
    const made = game.placementShape(view.placing!, zone!, options);
    if (made && movedAside(game, box, held, zone!, at, made.id, made.ctx)) aim = { refusal: NO_ROOM };
  }
  // Refusals that stop the click; the edit itself gives any other.
  const blocked = !zone || aim.refusal === NO_ROOM || aim.refusal === BETWEEN_ARMS;
  return { ...aimedAt, aim, held, blocked };
}

// A layer of a zone: its area, whether it accepts what is dragged, and the wash
// over where a drop is taken: `tint` less the `holes`.
export type Area = { box: Rect; tint?: Rect; holes: Rect[]; shown: boolean; fits: boolean };

const touching = (a: Rect, b: Rect) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
const around = (rects: readonly Rect[]): Rect => {
  const x = Math.min(...rects.map(r => r.x)), y = Math.min(...rects.map(r => r.y));
  return { x, y, w: Math.max(...rects.map(r => r.x + r.w)) - x, h: Math.max(...rects.map(r => r.y + r.h)) - y };
};
const NOTCH = 2 * GRID; // a narrower gap in the wash reads as a fault in it

// The wash as plain rectangles: all that spans the spots taking a drop, less one
// rectangle around each stretch inside that takes none.
export function plainWash(spots: readonly Rect[]): Pick<Area, 'tint' | 'holes'> {
  if (!spots.length) return { holes: [] };
  const tint = around(spots);
  const cuts = (edges: number[]) => [...new Set(edges.map(v => Math.round(v * 10) / 10))].sort((a, b) => a - b);
  const xs = cuts(spots.flatMap(r => [r.x, r.x + r.w])), ys = cuts(spots.flatMap(r => [r.y, r.y + r.h]));
  let holes: Rect[] = [];
  for (let i = 1; i < xs.length; i++) for (let j = 1; j < ys.length; j++) {
    const at = { x: (xs[i - 1] + xs[i]) / 2, y: (ys[j - 1] + ys[j]) / 2 };
    if (!spots.some(r => inside(r, at))) holes.push({ x: xs[i - 1], y: ys[j - 1], w: xs[i] - xs[i - 1], h: ys[j] - ys[j - 1] });
  }
  // Join what touches, until the rectangles stand apart.
  for (let joined = true; joined;) {
    joined = false;
    const apart: Rect[] = [];
    for (let hole of holes) {
      for (let k = apart.length - 1; k >= 0; k--) if (touching(apart[k], hole)) {
        hole = around([hole, ...apart.splice(k, 1)]); joined = true;
      }
      apart.push(hole);
    }
    holes = apart;
  }
  return { tint, holes: holes.filter(h => h.w >= NOTCH && h.h >= NOTCH) };
}

const overlap = (a: Rect, b: Rect): Rect[] => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? [{ x, y, w, h }] : [];
};

// Paint in hit-test order: deeper holders win, and within each holder the
// floor wins over islands, then higher islands win over lower ones.
export function placementAreas(game: Game, view: View): Area[] {
  const { placing, feeding } = view, { scene } = game;
  const moving = view.moving?.chain[0];
  if (!placing && !moving) return [];
  const full = scene.full ?? scene;
  const carried = (id: NodeId | undefined): boolean => id !== undefined && (id === moving || carried(full.byId.get(id)?.holder));
  const zones = full.nodes.filter(v => v.shape === 'zone' && !carried(v.id)).sort((a, b) => a.depth - b.depth);
  // A Match's own surface takes nothing, whatever the zone holding it accepts.
  const matches = full.nodes.filter(v => v.shape === 'match' && !carried(v.id));
  const surfaces = matches.map((v): Area => ({ box: v, holes: [], shown: scene.byId.has(v.id), fits: false }));
  const out = zones.flatMap(v => {
    // Where the pointer may let go on a layer, as `placementOutcome` and
    // `moveAim` have it: anywhere for a part that feeds a socket.
    const landing = (relative: number, layer: number): Rect[] => {
      let part = moving, shape = scene.ctx;
      if (moving === undefined) {
        const made = !feeding && game.placementShape(placing!, v.id, { layer });
        if (!made) return [v];
        ({ id: part, ctx: shape } = made);
      }
      const { size, areas } = holdAreas(scene.ctx, v.id, relative, part!, shape);
      if (!areas) return [v];
      // From the corner the part is held by to the pointer.
      const grabbed = view.moving && full.byId.get(moving!)!;
      const off = grabbed ? { x: (view.moving!.pointer.x - grabbed.x - view.moving!.delta.x) / v.unit, y: (view.moving!.pointer.y - grabbed.y - view.moving!.delta.y) / v.unit }
        : { x: size.w / 2, y: size.h / 2 };
      return areas.map(a => ({ x: v.x + (a.x + off.x) * v.unit, y: v.y + (a.y + off.y) * v.unit, w: a.w * v.unit, h: a.h * v.unit }));
    };
    const area = (box: Rect, relative: number): Area => {
      const layer = v.layer + relative;
      // Layer 1 takes nothing let go beside or under the floor.
      const within = v.banded && v.floor && relative === 1 ? { ...box, h: v.floor.y - box.y } : box;
      const shown = scene.byId.has(v.id) && shows(scene.range, layer);
      const fits = shown && (moving !== undefined ? game.dropFits(moving, v.id, relative)
        : game.placementFits(placing!, v.id, { layer: targetLayer(game, feeding ?? undefined, layer), feeds: feeding ?? undefined }));
      return { box, ...plainWash(fits ? landing(relative, layer).flatMap(r => overlap(r, within)) : []), shown, fits };
    };
    const areas = [area(v, v.banded ? 1 : 0)];
    if (v.banded) {
      v.islands.forEach((box, i) => areas.push(area(box, i + 2)));
      if (v.floor) areas.push(area(v.floor, 0));
    }
    return areas.map(a => ({ a, depth: v.depth }));
  });
  const level = new Map(matches.map((v, i) => [surfaces[i], v.depth]));
  return [...out, ...surfaces.map(a => ({ a, depth: level.get(a)! }))]
    .sort((x, y) => x.depth - y.depth).map(({ a }) => a);
}
