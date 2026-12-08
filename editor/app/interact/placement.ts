import type { Presentation, Pt, Rect } from '../board.ts';
import type { Camera } from '../camera.ts';
import { K, inside, landingRoom, layerAt, standingRoom, takenRoom } from '../canvas/geometry.ts';
import type { NodeId } from '../../graph.ts';
import { holderAt, local } from '../canvas/scene.ts';
import { layerOf, portLayer } from '../layers.ts';
import { shows } from '../canvas/visible.ts';
import type { Range } from '../canvas/visible.ts';
import type { Aim, Game, Placement } from '../state.ts';
import type { View } from '../view.ts';

const targetLayer = (game: Game, view: View, layer: number) => view.feeding
  ? portLayer(game.layers, view.feeding.node, view.feeding.port) : layer;

export function placementAt(game: Game, view: View, pointer: Pt) {
  const zone = holderAt(game.scene, pointer);
  if (!zone) return { zone: undefined, layer: 0 };
  const relLayer = layerAt(game.scene.ctx, zone.id, local(zone, pointer));
  return { zone: zone.id, layer: targetLayer(game, view, layerOf(game.layers, zone.id) + relLayer) };
}

// Why there is no zone to drop into at `pointer`.
export function noZone(game: Game, pointer: Pt) {
  const root = (game.scene.full ?? game.scene).nodes[0];
  return inside(root, pointer) ? 'That layer is hidden' : 'Drop blocks inside your build';
}

export function sizesOnPlacement(tool: Placement) {
  return tool.kind === 'lambda' || tool.kind === 'pi' || tool.kind === 'match' || tool.kind === 'map' || tool.kind === 'bind';
}

export type ZoneDraft = {
  tool: Placement;
  presentation: Presentation;
  range: Range;
  camera: Camera;
  press: Pt;
  to?: Pt;
};

export function currentDraft(game: Game, view: View) {
  const d = view.zoneDraft;
  if (d && d.tool === view.placing && d.presentation === game.presentation && d.range === game.range && d.camera === view.camera) return d;
}

export function placementAim(game: Game, view: View, pointer: Pt) {
  const d = currentDraft(game, view);
  const press = d?.press ?? pointer;
  const target = placementAt(game, view, press);
  const at = d?.to ? { x: Math.min(press.x, d.to.x), y: Math.min(press.y, d.to.y) } : press;
  const size = d?.to && { w: Math.abs(press.x - d.to.x), h: Math.abs(press.y - d.to.y) };
  return { zone: target.zone, at, options: { layer: target.layer, feeds: view.feeding ?? undefined, centred: !size, size } };
}

// A part lands under the pointer, give or take a snap or a small gap. Where it
// would have to move further aside although its layer has room for it, it is
// refused. A layer that must grow for it takes it wherever it is let go.
const GIVE = 20;
export const NO_ROOM = 'No room here';
export function movedAside(game: Game, box: Rect, held: Rect, zone: NodeId, pointer: Pt, part: NodeId, shape = game.scene.ctx) {
  const holder = game.scene.byId.get(zone)!;
  if (Math.hypot(box.x - held.x, box.y - held.y) <= GIVE * holder.unit) return false;
  return !!landingRoom(game.scene.ctx, zone, layerAt(game.scene.ctx, zone, local(holder, pointer)), part, shape);
}

// What placing at `pointer` would do, and the room it asks for there. A part
// dragged out to a size, or made to feed a socket, is not held to the pointer.
export function placementOutcome(game: Game, view: View, pointer: Pt) {
  const aimedAt = placementAim(game, view, pointer), { zone, at, options } = aimedAt;
  let aim: Aim = zone ? game.placementCheck(view.placing!, zone, at, options) : { refusal: noZone(game, at) };
  const { box } = aim;
  const size = box ?? { w: K.BW, h: K.BH };
  const held = { x: at.x - size.w / 2, y: at.y - size.h / 2, w: size.w, h: size.h };
  if (box && options.centred && !options.feeds) {
    const made = game.placementShape(view.placing!, zone!, options);
    if (made && movedAside(game, box, held, zone!, at, made.id, made.ctx)) aim = { refusal: NO_ROOM };
  }
  return { ...aimedAt, aim, held };
}

// A layer of a zone: its area, the room inside its margins, what stands there,
// and whether the layer accepts what is dragged. It is accepted in the free
// room of such a layer.
export type Area = { box: Rect; room: Rect; land: Rect; taken: Rect[]; shown: boolean; fits: boolean };

// Paint in hit-test order: deeper holders win, and within each holder the
// floor wins over islands, then higher islands win over lower ones.
export function placementAreas(game: Game, view: View): Area[] {
  const { placing, feeding } = view, { scene } = game;
  const moving = view.moving?.chain[0];
  if (!placing && !moving) return [];
  const full = scene.full ?? scene;
  const carried = (id: NodeId | undefined): boolean => id !== undefined && (id === moving || carried(full.byId.get(id)?.holder));
  const zones = full.nodes.filter(v => v.shape === 'zone' && !carried(v.id)).sort((a, b) => a.depth - b.depth);
  return zones.flatMap(v => {
    const area = (box: Rect, relative: number): Area => {
      const layer = v.layer + relative;
      const world = (r: Rect) => ({ x: v.x + r.x * v.unit, y: v.y + r.y * v.unit, w: r.w * v.unit, h: r.h * v.unit });
      const room = world(standingRoom(scene.ctx, v.id, relative));
      const shown = scene.byId.has(v.id) && shows(scene.range, layer);
      const fits = shown && (moving !== undefined ? game.dropFits(moving, v.id, relative)
        : game.placementFits(placing!, v.id, { layer: targetLayer(game, view, layer), feeds: feeding ?? undefined }));
      // Light only the points where what is held would land. A layer that has
      // to grow for it takes it anywhere in its room.
      let landing: ReturnType<typeof landingRoom>;
      if (fits && moving !== undefined) {
        const part = full.byId.get(moving)!, { pointer, delta } = view.moving!;
        landing = landingRoom(scene.ctx, v.id, relative, moving, scene.ctx,
          { x: (pointer.x - delta.x - part.x) / v.unit, y: (pointer.y - delta.y - part.y) / v.unit });
      } else if (fits) {
        const made = game.placementShape(placing!, v.id, { layer: targetLayer(game, view, layer), feeds: feeding ?? undefined });
        if (made) landing = landingRoom(scene.ctx, v.id, relative, made.id, made.ctx);
      }
      const land = landing ? world(landing.room) : room;
      const taken = (landing?.taken ?? takenRoom(scene.ctx, v.id, relative, moving)).map(world);
      return { box, room, land, taken, shown, fits };
    };
    const areas = [area(v, v.banded ? 1 : 0)];
    if (v.banded) {
      v.islands.forEach((box, i) => areas.push(area(box, i + 2)));
      if (v.floor) areas.push(area(v.floor, 0));
    }
    return areas;
  });
}
