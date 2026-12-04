import { clearOffset } from '../clearance.ts';
import { portDeck } from '../decks.ts';
import { G, nodeClearance, templateFootprint } from '../layout.ts';
import type { Pt, Rect } from '../layout.ts';
import { LANDING, PLATE, landingBox } from '../ports.ts';
import { rise } from '../project.ts';
import type { Game } from '../state.ts';
import type { View } from '../view.ts';
import { carriedDeck, floorAt, zoneAt } from './zones.ts';

let geometry: { scene: Game['scene']; template: View['placing']; shape: ReturnType<typeof templateFootprint> } | undefined;

// Hover and click use the same geometry. The edit still checks scope, deck
// constraints and any new shapes elaboration reveals after a connection.
export function placementAt(game: Game, view: View, hand: Pt) {
  const { placing, feeding } = view;
  if (!placing) return;
  const { scene } = game;
  if (geometry?.scene !== scene || geometry.template !== placing) {
    const t = placing.kind === 'build-from' ? { kind: 'build' as const } : placing;
    geometry = { scene, template: placing, shape: templateFootprint(game.machine, game.analysis, game.result.core, t) };
  }
  const { body, parts } = geometry.shape;
  const zone = scene.byId.get(zoneAt(scene, hand.x, hand.y) ?? '');
  const floor = zone ? floorAt(scene, zone.id, hand) : 0;
  const requested = carriedDeck(view, floor);
  const own = placing.kind === 'build-from' ? portDeck(scene.decks, placing.from.node, placing.from.port) : requested;
  const deck = feeding ? portDeck(scene.decks, feeding.node, feeding.port)
    : placing.kind === 'build-from' && placing.from.port.kind === 'port' ? Math.min(own, requested) : own;
  const lift = Math.max(0, deck - floor);
  const build = placing.kind === 'build' || placing.kind === 'build-from';
  const at = { ...hand };
  const shift = (r: Rect) => ({ ...r, x: at.x + r.x, y: at.y + r.y });
  let blocked = !zone;

  // Centre Builds on workshop floors that can hold the assembly, keeping
  // the fittings and the run into the result inside the settled room.
  const room = zone?.interior;
  let centered = false;
  if (zone?.kind === 'lambda' && room && floor === zone.deck && build) {
    const left = Math.min(...parts.map(p => p.x));
    const right = Math.max(...parts.map(p => p.x + p.w));
    const top = Math.min(...parts.map(p => p.y));
    const bottom = Math.max(body.h + rise(lift), ...parts.map(p => p.y + p.h));
    const x0 = room.x - left, x1 = room.x + room.w - right - (G.PAD - G.SW);
    const y0 = zone.wallFoot - top, y1 = room.y + room.h - bottom - PLATE - LANDING;
    if (x0 <= x1 && y0 <= y1) {
      centered = true;
      at.x = Math.min(Math.max(hand.x - body.w / 2, x0), x1);
      at.y = Math.min(Math.max(hand.y - body.h / 2, y0), y1);
      const keepOut = [
        ...zone.rows.flatMap(r => [r.fitting, r.valueFitting].flatMap(f => f ? [f.top, f.face ?? landingBox(f)] : [])),
        ...zone.terraces.filter(t => t.deck > deck).map(t => ({ ...t, h: t.h + rise(t.down) })),
        ...scene.nodes.filter(v => 'zone' in v.node && v.node.zone === zone.id).flatMap(nodeClearance),
      ];
      const [casting, ...fittings] = parts;
      blocked = !clearOffset([{ ...casting, h: casting.h + rise(lift) }, ...fittings].map(shift), keepOut, room.x, zone.wallFoot, true);
    }
  }
  return { zone: zone?.id, at, requested, lift, body: shift(body), footprint: parts.map(shift), blocked,
    anchor: centered ? { x: at.x + body.w / 2, y: at.y + body.h / 2 } : at };
}
