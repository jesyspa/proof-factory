import { rise } from '../project.ts';
import type { Box } from './text.ts';

export interface DeckRange { lower: number; upper: number }
type Tone = 'below' | 'in' | 'above';
const transfer = (input: string, tone: Tone, result: string) => {
  const [slope, intercept] = tone === 'below' ? [.55, .35] : tone === 'above' ? [.54, 0] : [1, 0];
  return `<feComponentTransfer in="${input}" result="${result}">${['R', 'G', 'B'].map(c => `<feFunc${c} type="linear" slope="${slope}" intercept="${intercept}"/>`).join('')}</feComponentTransfer>`;
};

// Paint after compositing the art. The same geometry, alpha and hit targets
// survive even where a face or a descending carrier crosses a range edge.
export class DeckPaint {
  private filters: string[] = [];
  private range: DeckRange;

  constructor(range: DeckRange) { this.range = range; }

  private tone(deck: number): Tone {
    return deck < this.range.lower ? 'below' : deck > this.range.upper ? 'above' : 'in';
  }

  at(deck: number, art: string): string {
    const tone = this.tone(deck);
    return !art || tone === 'in' ? art : `<g class="deck-${tone}">${art}</g>`;
  }

  // `edge` is where the projection leaves the top deck. The front below it
  // occupies successive decks, one rise per deck. A carrier only descends
  // in its final lane, so constrain the cross-axis when painting that lane.
  bands(deck: number, down: number, edge: number, box: Box, art: string,
    lane?: { axis: 'x' | 'y'; cross: number; radius: number }): string {
    const top = this.tone(deck);
    if (!down || top === this.tone(deck - down)) return this.at(deck, art);
    const b = { x: box.x - 20, y: box.y - 20, w: box.w + 40, h: box.h + 40 };
    const axis = lane?.axis ?? 'y';
    const end = axis === 'y' ? b.y + b.h : b.x + b.w;
    const size = ({ x, y, w, h }: Box) => `x="${x}" y="${y}" width="${w}" height="${h}"`;
    let primitives = transfer('SourceGraphic', top, 'top'), previous = 'top';
    for (let d = 1; d <= down;) {
      const tone = this.tone(deck - d), start = edge + rise(d - 1);
      while (d < down && this.tone(deck - d - 1) === tone) d++;
      const stop = d === down ? end : Math.min(end, edge + rise(d));
      if (tone !== top && stop > start) {
        const r = lane?.radius ?? 0, c = lane?.cross ?? 0;
        const region = axis === 'x' ? { x: start, w: stop - start, y: c - r, h: 2 * r }
          : { y: start, h: stop - start, x: lane ? c - r : b.x, w: lane ? 2 * r : b.w };
        primitives += `<feFlood ${size(region)} flood-color="white" result="band"/>`
          + transfer('SourceGraphic', tone, 'tint')
          + '<feComposite in="tint" in2="band" operator="in" result="strip"/>'
          + `<feComposite in="${previous}" in2="band" operator="out" result="rest"/>`
          + '<feMerge result="paint"><feMergeNode in="rest"/><feMergeNode in="strip"/></feMerge>';
        previous = 'paint';
      }
      d++;
    }
    const id = `deck-face-${this.filters.length}`;
    this.filters.push(`<filter id="${id}" ${size(b)} filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">${primitives}</filter>`);
    return `<g filter="url(#${id})">${art}</g>`;
  }

  defs(): string { return this.filters.length ? `<defs>${this.filters.join('')}</defs>` : ''; }
}
