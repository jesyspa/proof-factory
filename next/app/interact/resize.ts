import type { Size } from '../board.ts';
import type { NodeView } from '../layout.ts';
import { esc } from '../render/text.ts';

export const RESIZE_STEP = 16;
const snap = (delta: number) => Math.round(delta / RESIZE_STEP) * RESIZE_STEP;

export function resized(v: NodeView, dx: number, dy: number): Size {
  return { w: Math.max(v.minSize!.w, v.w + snap(dx)), h: Math.max(v.minSize!.h, v.h + snap(dy)) };
}

export function handle(v: NodeView, scale: number): string {
  const id = esc(v.id);
  const label = v.kind === 'machine' ? 'Resize working floor' : 'Resize λ zone';
  return `<g class="resize-grip" data-resize="${id}" data-board-focus="resize:${id}" tabindex="0" role="button" aria-label="${label}"
    aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Enter Space" transform="translate(${v.x + v.w},${v.y + v.h}) scale(${1 / scale})">
    <title>${label}</title><rect x="-16" y="-16" width="24" height="24" rx="3" fill="transparent"/>
    <path d="M-12,-4 L-4,-12 M-7,-3 L-3,-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" pointer-events="none"/>
  </g>`;
}
