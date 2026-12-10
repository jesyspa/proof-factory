// A job's or a scene beat's board as a standalone SVG, drawn by the editor's
// renderer without a browser.
import { zoneLabels } from '../campaign/container-implementations.mjs';
import type { Anchor } from '../campaign/comments.mjs';
import { allBeats, parseChapter } from '../campaign/schema.mjs';
import type { Core } from '../core/checker.ts';
import { context, settle } from './app/canvas/geometry.ts';
import { readParts } from './app/canvas/parts.ts';
import { renderScene } from './app/canvas/render.ts';
import { buildScene } from './app/canvas/scene.ts';
import type { Scene } from './app/canvas/scene.ts';
import { PALETTES } from './app/canvas/theme.ts';
import type { Scheme } from './app/canvas/theme.ts';
import { assignLayers } from './app/layers.ts';
import { makeBoard } from './app/board.ts';
import { decodeBoard, LAYOUT_VERSION } from './app/persistence.ts';
import { Game } from './app/state.ts';
import { rootOf } from './graph.ts';
import { Shift } from './level.ts';

// The parts of the editor's stylesheet that change what a still board shows.
const style = '.context{opacity:.82}.statement-region{opacity:.38}.layer-above{opacity:.12}.layer-below{opacity:.32}.flow{display:none}.resize-edge{fill:none;stroke:none}.resize-grip{display:none}';

function svgOf(scene: Scene, core: Core, colors: Scheme) {
  const palette = PALETTES[colors];
  const parts = (scene.full ?? scene).nodes;
  const margin = 40;
  const x = Math.min(...parts.map((p) => p.x)) - margin, y = Math.min(...parts.map((p) => p.y)) - margin;
  const w = Math.max(...parts.map((p) => p.x + p.w)) + margin - x, h = Math.max(...parts.map((p) => p.y + p.h)) + margin - y;
  const scale = Math.min(2, 1600 / w, 1200 / h);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${Math.round(w * scale)}" height="${Math.round(h * scale)}">` +
    `<style>${style}</style><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${palette.page}"/>` +
    `${renderScene(scene, scale, { P: palette, selected: null, core })}</svg>`;
}

// The job's board as a player first sees it.
function jobSvg(shift: Shift, i: number, colors: Scheme) {
  const game = new Game([shift]);
  game.open(0, i, true);
  return svgOf(game.scene, game.result.core, colors);
}

function beatSvg(shift: Shift, before: string, board: Parameters<Shift['sceneBoard']>[1], colors: Scheme) {
  const { machine, result } = shift.sceneBoard(shift.anchor(before), board);
  const { analysis, problems } = result.machines.at(-1)!;
  const { presentation } = makeBoard(machine);
  const layers = assignLayers(machine, analysis, presentation.layers);
  const ctx = context(readParts(machine, analysis, result.core, problems, layers, shift.chapter.layers === false, zoneLabels(shift.zones[shift.anchor(before)] ?? {})), presentation, machine.wires);
  settle(ctx, rootOf(machine)!.id, undefined, true);
  return svgOf(buildScene(ctx, machine.wires), result.core, colors);
}

// The anchored board, or null when the anchor names none. A scene anchored
// without a beat shows its first board.
export function anchorSvg({ file, job, scene, beat }: Anchor, chapter: unknown, colors: Scheme = 'light'): string | null {
  const shift = new Shift(parseChapter(chapter, file));
  if (job !== undefined) {
    const i = shift.index.get(job);
    return i === undefined ? null : jobSvg(shift, i, colors);
  }
  const found = shift.chapter.scenes?.find((s) => s.id === scene);
  const frame = beat === undefined ? found?.beats.find((b) => b.board) : found && allBeats(found).find((b) => b.id === beat);
  return found && frame?.board ? beatSvg(shift, found.before, frame.board, colors) : null;
}

// A job's board as a playtest record holds it, or null when it can't be read.
// The record is untrusted; only what the editor accepts of a saved board is drawn.
export function recordedSvg({ file, job }: Anchor, chapter: unknown, floor: unknown, colors: Scheme = 'light'): string | null {
  const shift = new Shift(parseChapter(chapter, file));
  const i = job === undefined ? undefined : shift.index.get(job);
  // The job may have been renamed since the record was made.
  const name = (floor as { machine?: { name?: unknown } } | null)?.machine?.name;
  if (i === undefined || typeof name !== 'string') return null;
  // Records hold the layers as `decks`.
  const { machine, presentation } = floor as { machine: unknown; presentation?: { decks?: unknown } };
  const board = decodeBoard({ machine, presentation: { ...presentation, layers: presentation?.decks }, layoutVersion: LAYOUT_VERSION }, name);
  if (!board) return null;
  board.machine.name = job!;
  const game = new Game([shift]);
  game.view(i, board);
  return svgOf(game.scene, game.result.core, colors);
}
