// Pictures for values of the types Shape, Colour and Part. A value arrives as
// the text the board writes for it, such as `Part.paint Colour.red (Shape.turn Shape.arrow)`;
// this reads that text back and draws it. No DOM here.
// The constructor names are reserved: no other shift declares a type with them.

export type Base = 'triangle' | 'square' | 'arrow';
export type PaintName = 'red' | 'blue' | 'yellow';
export interface Shape { type: 'shape'; base: Base; turns: number }
export interface Colour { type: 'colour'; paint: PaintName }
export type Part = { type: 'paint'; paint: PaintName; shape: Shape } | { type: 'stack'; top: Part; bottom: Part };
export type Picture = Shape | Colour | Part;

// The constructors each reserved type has.
export const RESERVED_TYPES: Record<string, string[]> = {
  Shape: ['triangle', 'square', 'arrow', 'turn'],
  Colour: ['red', 'blue', 'yellow'],
  Part: ['paint', 'stack'],
};

const BASES = ['triangle', 'square', 'arrow'], PAINTS = ['red', 'blue', 'yellow'];

// The board writes a value with its machines' words (`paint red arrow`); the words stand for the constructors.
const WORDS: Record<string, string> = Object.fromEntries(Object.entries(RESERVED_TYPES).flatMap(([type, names]) => names.map((n) => [n, `${type}.${n}`])));

// The picture a piece of board text stands for; undefined when the whole text is anything else.
export function parsePicture(text: string): Picture | undefined {
  const tokens = text.match(/[()]|[^\s()]+/g)?.map((token) => WORDS[token] ?? token);
  if (!tokens || !/^(Shape|Colour|Part)\./.test(tokens[0])) return undefined;
  let at = 0;
  const bad = Symbol();
  const atom = (): Picture | typeof bad => {
    const token = tokens[at++];
    if (token === '(') {
      const inner = term();
      return tokens[at++] === ')' ? inner : bad;
    }
    return token === undefined || token === ')' ? bad : constructed(token, []);
  };
  function constructed(name: string, args: Picture[]): Picture | typeof bad {
    const [type, ctor] = name.split('.');
    const [a, b] = args;
    if (type === 'Shape' && BASES.includes(ctor) && !args.length) return { type: 'shape', base: ctor as Base, turns: 0 };
    if (type === 'Colour' && PAINTS.includes(ctor) && !args.length) return { type: 'colour', paint: ctor as PaintName };
    if (name === 'Shape.turn' && args.length === 1 && a?.type === 'shape') return { ...a, turns: (a.turns + 1) % 4 };
    if (name === 'Part.paint' && args.length === 2 && a?.type === 'colour' && b?.type === 'shape') return { type: 'paint', paint: a.paint, shape: b };
    if (name === 'Part.stack' && args.length === 2 && a && b && isPart(a) && isPart(b)) return { type: 'stack', top: a, bottom: b };
    return bad;
  }
  function term(): Picture | typeof bad {
    const head = tokens![at++];
    if (head === undefined || head === '(' || head === ')') return bad;
    const arity = head === 'Shape.turn' ? 1 : head === 'Part.paint' || head === 'Part.stack' ? 2 : 0;
    const args: Picture[] = [];
    for (let k = 0; k < arity; k++) {
      const a = atom();
      if (a === bad) return bad;
      args.push(a);
    }
    return constructed(head, args);
  }
  const result = term();
  return result === bad || at !== tokens.length ? undefined : result;
}

const isPart = (p: Picture): p is Part => p.type === 'paint' || p.type === 'stack';

// The picture in the words of the board: `paint blue (turn arrow)`.
export function pictureWords(p: Picture, nested = false): string {
  let words: string;
  switch (p.type) {
    case 'colour': return p.paint;
    case 'shape': {
      words = p.base;
      for (let k = 0; k < p.turns; k++) words = `turn ${words}`;
      return p.turns && nested ? `(${words})` : words;
    }
    case 'paint': words = `paint ${p.paint} ${pictureWords(p.shape, true)}`; break;
    case 'stack': words = `stack ${pictureWords(p.top, true)} ${pictureWords(p.bottom, true)}`; break;
  }
  return nested ? `(${words})` : words;
}

// What colours a picture is drawn in. The outline is the text colour of the
// place it stands in, so a yellow fill always has a dark edge.
export interface Ink { outline: string; metal: string; red: string; blue: string; yellow: string }

// Light enough to differ in lightness as well as hue: yellow light, red mid, blue dark.
export const INKS: Record<'light' | 'dark', Omit<Ink, 'outline'>> = {
  light: { metal: '#a9b0ad', red: '#d64a3a', blue: '#2a4f9e', yellow: '#f2d33a' },
  dark: { metal: '#8e9893', red: '#e5604f', blue: '#3f66c4', yellow: '#f5dc5c' },
};

const GLYPH = 16, CELL = 18, GAP = 2, FRAME = 2;

export interface Drawn { w: number; h: number; svg: string }

const glyphBody = (base: Base) => base === 'triangle' ? '<polygon points="8,1.6 14.8,13.8 1.2,13.8"'
  : base === 'square' ? '<rect x="2" y="2" width="12" height="12"'
  : '<polygon points="8,1 14.5,8 10,8 10,15 6,15 6,8 1.5,8"';

const STROKE = 'stroke-width="1.5" stroke-linejoin="round"';

function glyph(shape: Shape, fill: string, ink: Ink): string {
  // A square looks the same however it is turned.
  const rotate = shape.turns && shape.base !== 'square' ? ` transform="rotate(${90 * shape.turns} 8 8)"` : '';
  return `${glyphBody(shape.base)} fill="${fill}" stroke="${ink.outline}" ${STROKE}${rotate}/>`;
}

const drop = (fill: string, ink: Ink) =>
  `<path d="M8 1 C8 1 3 7 3 10.2 A5 5 0 0 0 13 10.2 C13 7 8 1 8 1Z" fill="${fill}" stroke="${ink.outline}" ${STROKE} stroke-linejoin="round"/>`;

const place = (d: Drawn, x: number, y: number) => `<g transform="translate(${x} ${y})">${d.svg}</g>`;

// The picture in its own coordinates, at the size of the value tag's text.
// A stack that is a part of another stack is drawn in a frame, so that (a over b) over c differs from a over (b over c).
export function drawPicture(p: Picture, ink: Ink, framed = false): Drawn {
  switch (p.type) {
    case 'shape': return { w: CELL, h: CELL, svg: `<g transform="translate(1 1)">${glyph(p, ink.metal, ink)}</g>` };
    case 'colour': return { w: CELL, h: CELL, svg: `<g transform="translate(1 1)">${drop(ink[p.paint], ink)}</g>` };
    case 'paint': return { w: CELL, h: CELL, svg: `<g transform="translate(1 1)">${glyph(p.shape, ink[p.paint], ink)}</g>` };
    case 'stack': {
      const top = drawPicture(p.top, ink, true), bottom = drawPicture(p.bottom, ink, true);
      const w = Math.max(top.w, bottom.w), h = top.h + GAP + bottom.h, mid = w / 2;
      const bar = `<line x1="${mid}" y1="${top.h - 1}" x2="${mid}" y2="${top.h + GAP + 1}" stroke="${ink.outline}" stroke-width="1.5"/>`;
      const inner = place(top, (w - top.w) / 2, 0) + bar + place(bottom, (w - bottom.w) / 2, top.h + GAP);
      if (!framed) return { w, h, svg: inner };
      return { w: w + 2 * FRAME, h: h + 2 * FRAME, svg: `<rect x="0.75" y="0.75" width="${w + 2 * FRAME - 1.5}" height="${h + 2 * FRAME - 1.5}" rx="4" fill="none" stroke="${ink.outline}" stroke-width="1.5" opacity="0.7"/>`
        + `<g transform="translate(${FRAME} ${FRAME})">${inner}</g>` };
    }
  }
}

// What a value tag holds: pictures and the text that joins them. Undefined where the
// text holds no picture, and so is drawn as text.
export type Piece = { text: string } | { picture: Picture };

export function pieces(value: string): Piece[] | undefined {
  // A function keeps its constants as words.
  if (value.includes('↦')) return undefined;
  const tokens = value.match(/[()]|,|→|[^\s(),→]+|\s+/g) ?? [];
  const out: Piece[] = [];
  const text = (s: string) => {
    const last = out[out.length - 1];
    if (last && 'text' in last) last.text += s; else out.push({ text: s });
  };
  for (let at = 0; at < tokens.length;) {
    let found: { end: number; picture: Picture } | undefined;
    if (/^[^\s(),→]/.test(tokens[at])) {
      for (let end = tokens.length; end > at && !found; end--) {
        const picture = /^[^\s(),→]/.test(tokens[end - 1]) || tokens[end - 1] === ')' ? parsePicture(tokens.slice(at, end).join('')) : undefined;
        if (picture) found = { end, picture };
      }
    }
    if (found) { out.push({ picture: found.picture }); at = found.end; } else text(tokens[at++]);
  }
  return out.some((o) => 'picture' in o) ? out : undefined;
}

// The words of a whole value, which tells a reader what a picture shows.
export const valueWords = (ps: readonly Piece[]) => ps.map((o) => 'picture' in o ? pictureWords(o.picture) : o.text).join('');

// Two pictures that look alike but are different values, as `turn` four times is none.
export const sameDrawing = (a: Picture, b: Picture, ink: Ink) => drawPicture(a, ink).svg === drawPicture(b, ink).svg;

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

// The theme's colours for pictures in the page's own markup, which the style sheet sets.
export const PAGE_INK: Ink = { outline: 'var(--ink)', metal: 'var(--paint-metal)', red: 'var(--paint-red)', blue: 'var(--paint-blue)', yellow: 'var(--paint-yellow)' };

// Page text with its pictures in place: each item of a list, such as `c = Colour.red, s = Shape.arrow`,
// that is a picture becomes one, and anything else is text.
export function inlinePictures(text: string): string {
  return text.split(/(, | → | = |\n)/).map((part, k) => {
    const picture = k % 2 === 0 ? parsePicture(part) : undefined;
    if (!picture) return escape(part);
    const { w, h, svg } = drawPicture(picture, PAGE_INK), said = escape(pictureWords(picture));
    return `<svg class="picture" role="img" aria-label="${said}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><title>${said}</title>${svg}</svg>`;
  }).join('');
}
