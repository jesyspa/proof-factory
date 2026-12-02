import { deckVisible } from './decks.ts';
import type { NodeView, Terrace } from './layout.ts';
import { PORT } from './ports.ts';

// The raised floor plan, including steps that host visible lower inputs even
// when the upper deck is hidden. Detached landings only support their block.
export function floorsAbove(v: NodeView, children: readonly NodeView[], focus: number | null = null): Terrace[] {
  const steps = new Map(v.terraces.map((t) => [t.deck, { ...t }]));
  const floors: Terrace[] = [];
  for (const { x, y, w, h, deck } of children) {
    if (deck <= v.deck) continue;
    const step = steps.get(deck);
    if (step && x >= step.x && y >= step.y && y + h + 18 <= step.y + step.h) {
      step.w = Math.max(step.w, x + w + 10 - step.x);
    } else if (deckVisible(deck, focus)) {
      floors.push({ x: x - 6, y: y - 6, w: w + 16, h: h + 24, deck });
    }
  }
  const visibleSteps = [...steps.values()].filter((t) => deckVisible(t.deck, focus) || v.rows.some((r) =>
    r.outAt && r.deck === t.deck - 1 && deckVisible(r.deck, focus) &&
    Math.abs(r.outAt.y - t.y - t.h - PORT.REACH) < 0.01));
  return [...visibleSteps, ...floors].sort((a, b) => a.deck - b.deck);
}
