// A beat's speech bubble: beside the board, with a pointer to each port it
// names. A pointer runs outside the board and enters a tag from above or below,
// so it covers no port. No DOM here.
import type { Beat, Bubble } from '../../../campaign/schema.mjs';
import { textW } from '../canvas/geometry.ts';
import { esc, SANS } from '../canvas/render.ts';
import type { Rect } from '../board.ts';
import type { Palette } from '../canvas/theme.ts';

// How far above and below the board's frame a pointer may run.
export const BUBBLE_LANE = 12;
const EDGE = 8, GAP = 20, SIZE = 15, LINE = 19, PAD = 12, COLUMNS = 14;

const n = (v: number) => +v.toFixed(1);

function layout(text: string) {
  const lines: string[] = [];
  for (const word of text.trim().split(/\s+/)) {
    const longer = `${lines.at(-1)} ${word}`;
    if (lines.length && longer.length <= COLUMNS) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return { lines, w: Math.max(...lines.map((line) => textW(line, SIZE))) + 2 * PAD, h: lines.length * LINE + 2 * PAD };
}

// The width to keep free beside every board of a scene.
export const bubbleRoom = (beats: readonly Beat[]) =>
  Math.max(0, ...beats.map(({ bubble }) => bubble ? GAP + layout(bubble.text).w + EDGE : 0));

export function drawBubble(bubble: Bubble, targets: readonly { name: string; tag: Rect; below: boolean }[], frame: Rect, P: Palette) {
  const { lines, w, h } = layout(bubble.text);
  const x = frame.x + frame.w + GAP, y = frame.y + (frame.h - h) / 2, middle = x + w / 2;
  const pointers = targets.map(({ name, tag, below }) => {
    const lane = below ? frame.y + frame.h + BUBBLE_LANE / 2 : frame.y - BUBBLE_LANE / 2;
    const at = tag.x + tag.w / 2, tip = below ? tag.y + tag.h + 2 : tag.y - 2, back = tip + (below ? 7 : -7);
    return `<g data-points="${esc(name)}"><path d="M${n(middle)} ${n(below ? y + h : y)}L${n(middle)} ${n(lane)}L${n(at)} ${n(lane)}L${n(at)} ${n(back)}" fill="none" stroke="${P.text}" stroke-width="1.5" stroke-linejoin="round"/>` +
      `<path d="M${n(at)} ${n(tip)}L${n(at - 4.5)} ${n(back)}L${n(at + 4.5)} ${n(back)}Z" fill="${P.text}"/></g>`;
  }).join('');
  const words = lines.map((line, i) => `<text x="${n(middle)}" y="${n(y + PAD + (i + .5) * LINE)}" text-anchor="middle" dominant-baseline="central" fill="${P.text}" font-family="${SANS}" font-size="${SIZE}" font-weight="700">${esc(line)}</text>`).join('');
  return `<g class="scene-bubble">${pointers}<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="12" fill="${P.pillFill}" stroke="${P.text}" stroke-width="1.5"/>${words}</g>`;
}
