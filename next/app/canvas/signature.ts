import type { LevelTerms } from '../../../campaign/elaborate.mjs';
import type { Core } from '../../../core/checker.ts';
import { blockLabel } from '../../../core/notation.ts';
import { elaborateMachine } from '../../elaborate.ts';
import { rootOf } from '../../graph.ts';
import { importMachine } from '../../import.ts';
import { blankPresentation } from '../board.ts';
import type { Rect } from '../board.ts';
import { assignDecks } from '../decks.ts';
import { arrange, context } from './geometry.ts';
import { readParts } from './parts.ts';
import { buildScene } from './scene.ts';
import type { Part, Scene } from './scene.ts';
import type { Palette } from './theme.ts';

function statement(core: Core, name: string) {
  const docks: LevelTerms['docks'] = [];
  let type = core.declaration(name).type;
  for (; type.tag === 'pi'; type = type.body) docks.push({ v: type.v, name: type.v.hint, type: type.domain });
  const machine = importMachine({ name: blockLabel(name), docks, resultType: type, body: { tag: 'hole' } }, {
    arity(name) {
      let type = core.declaration(name).type;
      let count = 0;
      for (; type.tag === 'pi'; type = type.body) count++;
      return count;
    },
    locked: true,
  });
  const analysis = elaborateMachine(core, machine);
  const parts = readParts(machine, analysis, core, [], assignDecks(machine, analysis, {}));
  const ctx = context(parts, blankPresentation(), machine.wires);
  const root = rootOf(machine)!.id;
  arrange(ctx, root);
  const scene = buildScene(ctx, machine.wires);
  // The missing body is intentional, not an open task.
  const result = scene.byId.get(root)!.plugs.find(q => q.key === 'result')!;
  result.missing = false;
  return { scene, root };
}

// Include wires routed outside the rim, but not the main board's panning margin.
function viewBox(scene: Scene, rim: Rect): string {
  let x = rim.x, y = rim.y, r = rim.x + rim.w, b = rim.y + rim.h;
  const include = (left: number, top: number, right = left, bottom = top) => {
    x = Math.min(x, left); y = Math.min(y, top);
    r = Math.max(r, right); b = Math.max(b, bottom);
  };
  for (const { path } of scene.wires) for (const p of path) include(p.x, p.y);
  for (const part of scene.nodes) for (const { pill } of part.plugs) {
    if (pill) include(pill.x, pill.y, pill.x + pill.w, pill.y + pill.h);
  }
  return `${x - 3} ${y - 3} ${r - x + 6} ${b - y + 6}`;
}

const images = new WeakMap<Core, Map<Palette, Map<string, string>>>();

export function signatureInset(v: Part, core: Core, palette: Palette, draw: (scene: Scene, sealedRoot: string) => string): string {
  if (v.node.kind !== 'const') return '';
  const { name } = v.node;
  if (!images.has(core)) images.set(core, new Map());
  const themes = images.get(core)!;
  if (!themes.has(palette)) themes.set(palette, new Map());
  const cache = themes.get(palette)!;
  if (!cache.has(name)) {
    let source = '';
    let signature: ReturnType<typeof statement> | undefined;
    try { signature = statement(core, name); } catch { /* No drawable signature. */ }
    if (signature) {
      const { scene, root } = signature;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox(scene, scene.byId.get(root)!)}">${draw(scene, root)}</svg>`;
      source = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    }
    cache.set(name, source);
  }
  const source = cache.get(name);
  if (!source) return '';
  // An SVG image keeps the inner board out of the parent board's hit testing,
  // focus order, and node namespace. Only the outer block is interactive.
  return `<image class="signature-inset" x="${v.x + 2}" y="${v.y + 2}" width="${v.w - 4}" height="${v.h - 4}" href="${source}" pointer-events="none"/>`;
}

export function sealedFloor({ x, y, w, h }: Rect, P: Palette): string {
  const cx = x + w / 2, cy = y + h / 2 - 8;
  return `<defs><pattern id="sealed-hatch" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
    <path d="M0 0v12" stroke="${P.edge}" stroke-width="4" opacity=".28"/>
  </pattern></defs>
  <rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${h - 2}" fill="url(#sealed-hatch)"/>
  <g transform="translate(${cx} ${cy})" stroke="${P.edge}" stroke-width="2.5">
    <rect x="-20" y="-18" width="40" height="36" rx="5" fill="${P.floor[0]}"/>
    <path d="M-5 0v-6a5 5 0 0 1 10 0v6" fill="none"/>
    <rect x="-8" y="0" width="16" height="11" rx="2" fill="${P.edge}"/>
  </g>`;
}
