// Names are sans-serif, types monospace. Text fits its box in world units,
// so it scales with the plate. At low zoom, cut text rather than drawing it
// below MIN_PX; if even the cut text will not fit, show a greyed line.
export const MIN_PX = 14;
export const FONT = 'system-ui, "Segoe UI", Roboto, "Noto Sans", "DejaVu Sans", sans-serif';
export const MONO = 'ui-monospace, "DejaVu Sans Mono", Menlo, Consolas, monospace';

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

// Average advance per character, in ems.
const EM = { sans: 0.58, bold: 0.62, mono: 0.61 };
export const textWidth = (s: string, fs: number, face: keyof typeof EM = 'sans') => [...s].length * fs * EM[face];

// Routing uses the conservative advance above. Fit the inscription itself to
// the actual glyphs: a row of ∀ or W is wider than a row of i or 1.
const canvas = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
const widths = new Map<string, number>();
function emWidth(s: string, face: keyof typeof EM): number {
  const key = `${face}:${s}`;
  if (!canvas) return textWidth(s, 1, face);
  let width = widths.get(key);
  if (width === undefined) {
    canvas.font = `${face === 'bold' ? 600 : 400} 100px ${face === 'mono' ? MONO : FONT}`;
    width = canvas.measureText(s).width / 100;
    if (widths.size >= 4096) widths.clear();
    widths.set(key, width);
  }
  return width;
}

// The font size in world units that renders at least MIN_PX on screen.
export const worldSize = (size: number, scale: number) => Math.max(size, (MIN_PX + 0.3) / scale);

export interface Box { x: number; y: number; w: number; h: number }
export interface TextOpts {
  scale: number;
  fill: string;
  face?: keyof typeof EM;
  anchor?: 'start' | 'middle' | 'end';
  maxSize?: number; // the largest size in world units
  fillH?: number; // the share of the box height the letters may take
  extra?: string;
  compact?: boolean; // retain the leading type symbol on the narrowest plate
  breakAfter?: string; // preferred separator to retain at a line break
  lineHeight?: number; // spacing in ems for wrapped lines
}

// Text in a box, left, centre or right aligned, vertically centred.
export function fitBox(s: string, b: Box, o: TextOpts): string {
  if (!s || b.w <= 0) return '';
  const face = o.face ?? 'sans';
  const lo = worldSize(0, o.scale);
  let fs = Math.min(o.maxSize ?? Infinity, b.h * (o.fillH ?? 0.62), b.w / emWidth(s, face));
  let out = s, squeeze = false;
  if (fs < lo) {
    fs = lo;
    if (fs > b.h * 1.05) return greyLine(b, o);
    if (emWidth(s, face) * fs > b.w) {
      const letters = [...s];
      let left = 0, right = letters.length;
      while (left < right) {
        const mid = Math.ceil((left + right) / 2);
        if (emWidth(letters.slice(0, mid).join('') + '…', face) * fs <= b.w) left = mid;
        else right = mid - 1;
      }
      if (left < 2 && !o.compact) return greyLine(b, o);
      out = letters.slice(0, Math.max(left, 1)).join('') + '…';
      squeeze = left === 0;
    }
  }
  const anchor = o.anchor ?? 'start';
  const x = anchor === 'start' ? b.x : anchor === 'middle' ? b.x + b.w / 2 : b.x + b.w;
  const family = face === 'mono' ? MONO : FONT;
  return `<text${squeeze ? ` textLength="${b.w.toFixed(1)}" lengthAdjust="spacingAndGlyphs"` : ''} x="${x.toFixed(1)}" y="${(b.y + b.h / 2).toFixed(1)}" font-size="${fs.toFixed(2)}" text-anchor="${anchor}" dominant-baseline="central" fill="${o.fill}" font-weight="${face === 'bold' ? 600 : 400}" font-family='${family}' pointer-events="none"${o.extra ?? ''}>${esc(out)}</text>`;
}

// At inspection scale a long type can use the depth of its chamber as well
// as its width. Prefer whole words, but allow a long identifier to wrap.
export function fitLines(s: string, b: Box, o: TextOpts): string {
  const face = o.face ?? 'mono';
  const fs = Math.min(o.maxSize ?? Infinity, b.h * (o.fillH ?? 0.62));
  if (textWidth(s, fs, face) <= b.w) return fitBox(s, b, o);
  for (let rows = 2; rows <= Math.floor(b.h * o.scale / (MIN_PX + 0.3)); rows++) {
    const size = Math.min(fs, b.h / (rows * (o.lineHeight ?? 1.18)));
    if (size * o.scale < MIN_PX + 0.3) break;
    const cols = Math.floor(b.w / (size * EM[face]));
    if (cols < 2) continue;
    const chars = [...s], lines: string[] = [];
    for (let i = 0; i < chars.length && lines.length <= rows;) {
      let end = Math.min(chars.length, i + cols);
      if (end < chars.length) {
        const space = chars.slice(i, end + 1).lastIndexOf(' ');
        const separator = o.breakAfter ? chars.slice(i, end).lastIndexOf(o.breakAfter) + 1 : 0;
        if (space > 0 || separator > 0) end = i + Math.max(space, separator);
      }
      lines.push(chars.slice(i, end).join(''));
      i = end;
      while (chars[i] === ' ') i++;
    }
    if (lines.length <= rows) return lines.map((line, i) => fitBox(line, { ...b, h: b.h / rows, y: b.y + (i + (rows - lines.length) / 2) * b.h / rows }, { ...o, maxSize: size, fillH: 1 })).join('');
  }
  return fitBox(s, b, o);
}

// Where text would be but cannot be read: a short greyed line.
function greyLine(b: Box, o: TextOpts): string {
  const h = Math.min(b.h * 0.3, 4 / o.scale), w = Math.min(b.w, b.w * 0.8);
  return `<rect x="${b.x.toFixed(1)}" y="${(b.y + b.h / 2 - h / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="${o.fill}" opacity=".45" pointer-events="none"/>`;
}

// Text that keeps a size in world units, at least MIN_PX on screen; cut to maxW.
export function fitText(s: string, x: number, y: number, maxW: number, o: TextOpts & { size: number }): string {
  const fs = worldSize(o.size, o.scale);
  return fitBox(s, { x: o.anchor === 'end' ? x - maxW : o.anchor === 'middle' ? x - maxW / 2 : x, y: y - fs, w: maxW, h: fs * 2 }, { ...o, maxSize: fs, fillH: 0.5 });
}
