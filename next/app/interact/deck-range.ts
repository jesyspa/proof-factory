import { MAX_DECK } from '../decks.ts';
import type { DeckRange } from '../render/height.ts';

export function setupDeckRange(rail: HTMLElement, changed: () => void) {
  const range: DeckRange = { lower: 0, upper: 0 };
  const thumbs = {
    lower: rail.querySelector<HTMLElement>('[data-bound="lower"]')!,
    upper: rail.querySelector<HTMLElement>('[data-bound="upper"]')!,
  };
  const track = rail.querySelector<HTMLElement>('.deck-track')!;
  const position = (deck: number) => `${100 * (1 - deck / MAX_DECK)}%`;
  track.querySelector('.deck-ticks')!.innerHTML = Array.from({ length: MAX_DECK + 1 }, (_, deck) =>
    `<span style="top:${position(deck)}">${deck}</span>`).join('');
  const min = (bound: keyof DeckRange) => bound === 'lower' ? 0 : range.lower;
  const max = (bound: keyof DeckRange) => bound === 'upper' ? MAX_DECK : range.upper;

  function draw() {
    for (const bound of ['lower', 'upper'] as const) {
      const thumb = thumbs[bound];
      thumb.style.top = position(range[bound]);
      thumb.setAttribute('aria-valuemin', String(min(bound)));
      thumb.setAttribute('aria-valuemax', String(max(bound)));
      thumb.setAttribute('aria-valuenow', String(range[bound]));
    }
    track.style.setProperty('--range-top', position(range.upper));
    track.style.setProperty('--range-bottom', position(range.lower));
    rail.querySelector('.deck-readout')!.textContent = range.lower === range.upper ? String(range.lower) : `${range.lower}–${range.upper}`;
  }
  function set(bound: keyof DeckRange, deck: number) {
    const next = Math.max(min(bound), Math.min(max(bound), deck));
    if (range[bound] === next) return;
    range[bound] = next;
    draw();
    changed();
  }

  for (const bound of ['lower', 'upper'] as const) {
    const thumb = thumbs[bound];
    let drag: { id: number; offset: number } | undefined;
    thumb.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || drag) return;
      const box = thumb.getBoundingClientRect();
      drag = { id: event.pointerId, offset: event.clientY - box.top - box.height / 2 };
      thumb.focus({ preventScroll: true });
      thumb.setPointerCapture(event.pointerId);
    });
    thumb.addEventListener('pointermove', (event) => {
      if (drag?.id !== event.pointerId) return;
      const { bottom, height } = track.getBoundingClientRect();
      set(bound, Math.round(MAX_DECK * (bottom + drag.offset - event.clientY) / height));
    });
    thumb.addEventListener('lostpointercapture', (event) => { if (drag?.id === event.pointerId) drag = undefined; });
    thumb.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      let deck: number;
      switch (event.key) {
        case 'ArrowUp': case 'ArrowRight': case 'PageUp': deck = range[bound] + 1; break;
        case 'ArrowDown': case 'ArrowLeft': case 'PageDown': deck = range[bound] - 1; break;
        case 'Home': deck = min(bound); break;
        case 'End': deck = max(bound); break;
        default: return;
      }
      event.preventDefault();
      set(bound, deck);
    });
  }
  draw();
  return {
    range,
    reset() { range.lower = range.upper = 0; draw(); },
  };
}
