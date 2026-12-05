import type { LevelTerms } from '../../../campaign/elaborate.mjs';
import type { Core } from '../../../core/checker.ts';
import { blockLabel } from '../../../core/notation.ts';
import { elaborateMachine } from '../../elaborate.ts';
import { portKey, rootOf } from '../../graph.ts';
import { importMachine } from '../../import.ts';
import { blankPresentation } from '../board.ts';
import type { Rect } from '../board.ts';
import { assignLayers } from '../layers.ts';
import { context } from './geometry.ts';
import { readParts } from './parts.ts';
import { signatureLayout } from './signature-layout.ts';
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
  const parts = readParts(machine, analysis, core, [], assignLayers(machine, analysis, {}));
  const root = rootOf(machine)!.id;
  // A literal sort adds nothing beyond what the dock already says. Keep the
  // wires for expressions that actually compute a type from other inputs.
  const folded = new Set(machine.wires.filter(w => w.to.node === root && parts.byId.get(w.from.node)?.kind === 'sort'));
  for (const w of folded) parts.byId.delete(w.from.node);
  parts.order = parts.order.filter(id => parts.byId.has(id));
  const foldedSockets = new Set([...folded].map(w => portKey(w.to.port)));
  const statement = parts.byId.get(root)!;
  statement.sockets = statement.sockets.filter(q => !foldedSockets.has(q.key));
  const wires = machine.wires.filter(w => !folded.has(w));
  return { ...signatureLayout(context(parts, blankPresentation(), wires), root, wires), root, images: new Map<Palette, { width: number; height: number; source: string }>() };
}

const signatures = new WeakMap<Core, Map<string, ReturnType<typeof statement> | null>>();

export function signatureInset(v: Part, scale: number, core: Core, palette: Palette, draw: (scene: Scene, sealedRoot: string) => string): string {
  if (v.node.kind !== 'const') return '';
  const { name } = v.node;
  if (!signatures.has(core)) signatures.set(core, new Map());
  const cache = signatures.get(core)!;
  if (!cache.has(name)) {
    try { cache.set(name, statement(core, name)); }
    catch { cache.set(name, null); /* No drawable signature. */ }
  }
  const signature = cache.get(name);
  if (!signature) return '';
  const w = v.w - 4, h = v.h - 4;
  const width = Math.max(signature.minWidth, (signature.minHeight + 4) * w / h - 4);
  const height = Math.max(signature.minHeight, (width + 4) * h / w - 4);
  // The smallest text in the inset is the 11-unit layer caption.
  const screenScale = scale * Math.min(w / (width + 4), h / (height + 4));
  if (11 * screenScale < 12) return '';
  let image = signature.images.get(palette);
  if (image?.width !== width || image.height !== height) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${width + 4} ${height + 4}">${draw(signature.scene(width, height), signature.root)}</svg>`;
    image = { width, height, source: `data:image/svg+xml,${encodeURIComponent(svg)}` };
    signature.images.set(palette, image);
  }
  const { source } = image;
  // An SVG image keeps the inner board out of the parent board's hit testing,
  // focus order, and node namespace. Only the outer block is interactive.
  return `<image class="signature-inset" x="${v.x + 2}" y="${v.y + 2}" width="${v.w - 4}" height="${v.h - 4}" href="${source}" pointer-events="none"/>`;
}

export function sealedFloor({ x, y, w, h }: Rect, P: Palette): string {
  const cx = x + w - 24, cy = y + h / 2;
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
