// Text that fits its box. No text is ever drawn under MIN_PX on screen: it
// grows to MIN_PX, and if it still does not fit it is cut, or left out.
export const MIN_PX = 14;
export const FONT = 'system-ui, "Segoe UI", Roboto, "Noto Sans", "DejaVu Sans", sans-serif';

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export const textWidth = (s: string, fs: number) => s.length * fs * 0.56;

export interface TextOpts {
  size: number; // the font size in world units, at least
  scale: number; // the camera's scale
  anchor?: 'start' | 'middle' | 'end';
  bold?: boolean;
  fill: string;
  // Grow to fill the box width, up to this multiple of `size`.
  grow?: number;
  extra?: string;
}

// The font size in world units that renders at least MIN_PX on screen.
export const worldSize = (size: number, scale: number) => Math.max(size, (MIN_PX + 0.3) / scale);

export function fitText(s: string, x: number, y: number, maxW: number, o: TextOpts): string {
  if (!s) return '';
  let fs = worldSize(o.size, o.scale);
  if (o.grow && textWidth(s, fs) < maxW) fs = Math.min(fs * o.grow, Math.max(fs, maxW / (s.length * 0.56)));
  let out = s;
  if (textWidth(s, fs) > maxW) {
    const n = Math.floor(maxW / (fs * 0.56)) - 1;
    if (n < 3) return '';
    out = `${s.slice(0, n)}…`;
  }
  return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${fs.toFixed(2)}" text-anchor="${o.anchor ?? 'start'}" dominant-baseline="central" fill="${o.fill}" font-weight="${o.bold ? 600 : 400}" font-family='${FONT}'${o.extra ?? ''}>${esc(out)}</text>`;
}
