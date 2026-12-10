// A scene board as static SVG, drawn by the game's renderer. No DOM here.
import { zoneLabels } from '../../../campaign/container-implementations.mjs';
import type { Beat, Bubble, SceneBoard } from '../../../campaign/schema.mjs';
import { portKey, rootOf } from '../../graph.ts';
import type { Machine } from '../../graph.ts';
import type { Shift } from '../../level.ts';
import { blankPresentation } from '../board.ts';
import type { Rect } from '../board.ts';
import { visibleFloor } from '../canvas/framing.ts';
import { context, settle } from '../canvas/geometry.ts';
import { readParts } from '../canvas/parts.ts';
import { renderScene } from '../canvas/render.ts';
import { buildScene } from '../canvas/scene.ts';
import type { Part } from '../canvas/scene.ts';
import type { Palette } from '../canvas/theme.ts';
import { assignLayers } from '../layers.ts';
import { exampleInputs, wireValues } from '../../values.ts';
import { overlay, valueRuns } from './animate.ts';
import { BUBBLE_LANE, bubbleRoom, drawBubble } from './bubble.ts';

// A small board keeps the scale of one this size instead of filling the screen.
const LEAST = { w: 480, h: 270 };
const MARGIN = 12;

// `names` says what `focus` calls a drawn element, keyed `kind:id` as its data attribute.
// `animation` goes over `markup` to play the beat; without the editor's styles
// the board stands still as `markup` draws it.
// `bubble` goes over both.
export interface BoardDrawing { viewBox: string; floor: Rect; markup: string; animation: string; bubble: string; names: Map<string, string> }

// The board on the stage at beat i: its own, or else the last one before it,
// standing still. None before the scene's first board.
export function stageBoard(beats: readonly { board?: SceneBoard }[], i: number, card = false): SceneBoard | undefined {
  if (beats[i].board) return beats[i].board;
  const board = beats.slice(0, i).findLast((b) => b.board)?.board;
  if (board) {
    const { play: _, ...still } = board;
    return still;
  }
  // A title card stands over the board the scene opens on, whole and still.
  const first = card && i === 0 ? beats.find((b) => b.board)?.board : undefined;
  if (!first) return;
  const { play: _, focus: __, ...whole } = first;
  return whole;
}

// The size of the stage every beat of a scene shown before job i is drawn on:
// the largest board's, so that the scale stays the same from slide to slide.
export function stageSize(shift: Shift, i: number, beats: readonly Beat[], P: Palette, card = false): { w: number; h: number; floor?: Rect } {
  const room = bubbleRoom(beats);
  const sizes = beats.flatMap((_, b) => {
    const board = stageBoard(beats, b, card);
    if (!board) return [];
    const { viewBox, floor } = drawBoard(shift, i, board, P, { room });
    const [, , w, h] = viewBox.split(' ').map(Number);
    return [{ w, h, floor }];
  });
  return { w: Math.max(0, ...sizes.map((s) => s.w)), h: Math.max(0, ...sizes.map((s) => s.h)), floor: sizes.at(-1)?.floor };
}

// The board as shown before job i. `room` is kept free on each side for the
// scene's bubbles, on every beat alike, so that the board does not move, and
// `stage`, from `stageSize`, keeps the scale of the scene's other beats.
export function drawBoard(shift: Shift, i: number, board: SceneBoard, P: Palette, { bubble, room = 0, small, stage }: { bubble?: Bubble; room?: number; small?: { w: number; h: number }; stage?: { w: number; h: number } } = {}): BoardDrawing {
  const { machine, result } = shift.sceneBoard(i, board);
  const report = result.machines.at(-1)!, { analysis } = report;
  const layers = assignLayers(machine, analysis);
  const ctx = context(readParts(machine, analysis, result.core, [], layers, shift.chapter.layers === false, zoneLabels(shift.zones[i] ?? {}), shift.declaredNames(i)), blankPresentation(), machine.wires, board.upper ? 1 : undefined);
  // A `small` board is a picture: its floor and its frame are no larger than asked.
  ctx.floor = small;
  settle(ctx, rootOf(machine)!.id, undefined, true);
  const scene = buildScene(ctx, machine.wires);
  const root = scene.nodes[0];
  // Show the floor and its tags, as a job's first view does; the statement
  // blocks above them are cut off unless the board is about them. A board
  // with nothing above its floor has one outline, around all of it.
  const floor = visibleFloor(root);
  const shown = board.upper ? [scene.bounds]
    : [floor, ...root.plugs.flatMap((q) => q.pill && q.tag && q.layer === 0 ? [q.pill] : [])];
  const x = Math.min(...shown.map((r) => r.x)) - MARGIN, y = Math.min(...shown.map((r) => r.y)) - MARGIN;
  const w = Math.max(...shown.map((r) => r.x + r.w)) + MARGIN - x, h = Math.max(...shown.map((r) => r.y + r.h)) + MARGIN - y;
  // A wire that would run out of the frame is left out whole.
  const framed = scene.wires.filter((wire) => wire.path.every((p) => p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h));
  // A tag's type socket whose wire is left out would be a mark with nothing on it.
  if (!board.upper) {
    for (const part of scene.nodes) {
      const unfed = part.plugs.filter((q) => (q.socket?.kind === 'type' || q.socket?.kind === 'resultType') && !q.badge
        && !framed.some((wire) => { const end = wire.path.at(-1)!; return Math.abs(end.x - q.at.x) + Math.abs(end.y - q.at.y) < 20; }));
      if (!unfed.length) continue;
      part.plugs = part.plugs.filter((q) => !unfed.includes(q)).map((q) =>
        q.tag?.typeSocket ? { ...q, boxed: q.sort !== undefined, tag: { ...q.tag, typeSocket: false } } : q);
    }
  }
  // A statement block goes whole, or its outlet would peek in at the top.
  const nodes = board.upper ? scene.nodes : scene.nodes.filter((v) => v === root || v.y + v.h > floor.y);
  let markup = renderScene({ ...scene, nodes, wires: board.upper ? scene.wires : framed }, 1, { P, selected: null, core: result.core, canResize: () => false });
  if (board.focus) markup = classed(markup, 'scene-halo', spotlight(machine, board.focus, (name) => shift.blockName(i, name)));
  const idle = new Set<string>();
  const values = board.values && wireValues(machine, report, result.core, exampleInputs(shift, i, board.statement, board.values), [], idle);
  const played = board.play ? overlay(board.play, scene, P, idle) : undefined;
  const shownValues = values && new Map([...values].filter(([key]) => !played?.covered(key)));
  const tags = shownValues ? valueRuns(scene, shownValues, P, idle, !!played) : '';
  if (played?.folded.size) markup = classed(markup, 'scene-fold', (kind, id) => kind === 'wire' && played.folded.has(id));
  // A run brings the values with it; a still board has them all along.
  if (!played) markup += tags;
  markup = `<clipPath id="scene-frame"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath><g clip-path="url(#scene-frame)">${markup}</g>`;
  const width = Math.max(small ? 0 : LEAST.w, stage?.w ?? 0, w + 2 * room), height = Math.max(small ? 0 : LEAST.h, stage?.h ?? 0, h + (room ? 2 * BUBBLE_LANE : 0));
  const said = bubble ? drawBubble(bubble, portTags(machine, scene.nodes[0], bubble.ports), { x, y, w, h }, P) : '';
  return { floor, bubble: said, animation: played ? played.markup + tags : '', viewBox: [x + (w - width) / 2, y + (h - height) / 2, width, height].map((v) => +v.toFixed(1)).join(' '), markup,
    names: elementNames(machine, shift.chapter.levels.slice(0, i).map((job) => job.id), (name) => shift.blockName(i, name)) };
}

// Where the board writes the named inputs and `output`.
function portTags(machine: Machine, view: Part, names: readonly string[]) {
  const root = rootOf(machine)!;
  return names.map((name) => {
    const port = 'ports' in root ? root.ports.find((p) => p.name === name) : undefined;
    const plug = name === 'output' ? view.plugs.find((q) => q.tag?.result)
      : port && view.plugs.find((q) => q.outlet && portKey(q.outlet) === portKey({ kind: 'port', port: port.id }));
    if (!plug?.pill) throw new Error(`the board shows no port ${name} to point at`);
    return { name, tag: plug.pill, below: name === 'output' };
  });
}

function elementNames(machine: Machine, jobs: string[], blockName: (name: string) => string) {
  const root = rootOf(machine)!;
  const names = new Map([[`socket:${root.id}|${portKey({ kind: 'result' })}`, 'output']]);
  for (const n of machine.nodes) {
    // A block of an earlier job is called by the job's id.
    if (n.kind === 'const') names.set(`node:${n.id}`, jobs.find((job) => blockName(job) === n.name) ?? n.name);
    if (!('ports' in n)) continue;
    for (const port of n.ports) {
      const key = portKey({ kind: 'port', port: port.id });
      names.set(`outlet:${n.id}|${key}`, port.name);
      for (const w of machine.wires) if (w.from.node === n.id && portKey(w.from.port) === key) names.set(`wire:${w.id}`, port.name);
    }
  }
  return names;
}

// What takes the halo, keyed as the renderer's data attributes: `output`, or an
// input or binder with its wires and what they reach, or a constant's blocks.
function spotlight(machine: Machine, names: readonly string[], blockName: (name: string) => string) {
  const root = rootOf(machine)!;
  const lit = new Set<string>();
  const whole = new Set<string>();
  for (const name of names) {
    if (name === 'output') {
      const key = portKey({ kind: 'result' });
      lit.add(`socket:${root.id}|${key}`);
      for (const w of machine.wires) if (w.to.node === root.id && portKey(w.to.port) === key) lit.add(`wire:${w.id}`);
      continue;
    }
    for (const n of machine.nodes) {
      if (n.kind === 'const' && (n.name === name || n.name === blockName(name))) whole.add(n.id);
      if (!('ports' in n)) continue;
      for (const port of n.ports) {
        if (port.name !== name) continue;
        const key = portKey({ kind: 'port', port: port.id });
        lit.add(`outlet:${n.id}|${key}`);
        for (const w of machine.wires) {
          if (w.from.node !== n.id || portKey(w.from.port) !== key) continue;
          lit.add(`wire:${w.id}`);
          lit.add(`socket:${w.to.node}|${portKey(w.to.port)}`);
          if (w.to.node !== root.id) whole.add(w.to.node);
        }
      }
    }
  }
  // A whole Match takes no halo: the port that feeds it marks it.
  const matches = new Set(machine.nodes.flatMap((n) => n.kind === 'match' ? [n.id] : []));
  return (kind: string, id: string) => kind === 'node' ? whole.has(id) && !matches.has(id) : lit.has(`${kind}:${id}`);
}

// Adds a class to the picked elements the renderer drew, so nothing moves.
const classed = (markup: string, name: string, picked: (kind: string, id: string) => boolean) => markup.replace(
  /data-(node|socket|outlet|wire)="([^"]*)" class="([^"]*)"/g,
  (all, kind, id, classes) => !picked(kind, id) ? all : `data-${kind}="${id}" class="${classes} ${name}"`);
