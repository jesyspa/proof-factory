import type { LevelTerms } from '../../../campaign/elaborate.mjs';
import type { Core } from '../../../core/checker.ts';
import { blockLabel } from '../../../core/notation.ts';
import { elaborateMachine } from '../../elaborate.ts';
import { rootOf } from '../../graph.ts';
import { importMachine } from '../../import.ts';
import { blankPresentation } from '../board.ts';
import type { Pt, Rect } from '../board.ts';
import { assignLayers } from '../layers.ts';
import { context } from './geometry.ts';
import { readParts } from './parts.ts';
import { signatureLayout } from './signature-layout.ts';
import type { Boundary } from './signature-layout.ts';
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
  const root = rootOf(machine)!;
  const part = parts.byId.get(root.id)!;
  const inputs = part.outlets.map(q => `${q.label} : ${q.type ?? '…'}`);
  const output = `result : ${analysis.metas.show(type)}`;
  return {
    ...signatureLayout(context(parts, blankPresentation(), machine.wires), root.id, machine.wires, root.ports.map(p => p.id)),
    root: root.id, inputs, output, images: new Map<Palette, { key: string; source: string }>(),
  };
}

const signatures = new WeakMap<Core, Map<string, ReturnType<typeof statement> | null>>();

export interface BoundaryTag {
  text: string;
  typePin: Pt;
  size: number;
  inputBox?: Rect;
}

export function signatureInset(v: Part, scale: number, core: Core, palette: Palette, draw: (scene: Scene, sealedRoot: string) => string) {
  if (v.node.kind !== 'const') return;
  const { name } = v.node;
  if (!signatures.has(core)) signatures.set(core, new Map());
  const cache = signatures.get(core)!;
  if (!cache.has(name)) {
    try { cache.set(name, statement(core, name)); }
    catch { cache.set(name, null); /* No drawable signature. */ }
  }
  const signature = cache.get(name);
  if (!signature) return;
  const width = Math.max(signature.minWidth, signature.minHeight * v.w / v.h);
  const height = width * v.h / v.w;
  const unit = v.w / width;
  // The smallest text in the inset is the 11-unit layer caption.
  if (11 * unit * scale < 12) return;
  const tags = new Map<string, BoundaryTag>();
  const args = v.plugs.filter(q => q.socket?.kind === 'arg');
  const outlet = v.plugs.find(q => q.outlet?.kind === 'out');
  if (args.length !== signature.inputs.length || !outlet?.pill) return;
  const toChart = (p: Pt) => ({ x: (p.x - v.x) / unit, y: (p.y - v.y) / unit });
  const size = 12 * unit;
  const slot = v.w / (args.length + 1);
  const inputs = args.map((q, i) => {
    const text = signature.inputs[i];
    const w = Math.min(slot - 4 * unit, Math.max(34 * unit, (text.length * 7.5 + 24) * unit));
    const box = { x: q.at.x - w / 2, y: v.y - 20 * unit, w, h: 20 * unit };
    const typePin = { x: box.x + 7 * unit, y: v.y };
    tags.set(q.key, { text, typePin, size, inputBox: box });
    return { valueX: toChart(q.at).x, typeX: toChart(typePin).x };
  });
  const side = outlet.side === 'right' ? 'right' : 'bottom';
  const typePin = side === 'right'
    ? { x: v.x + v.w, y: outlet.at.y - outlet.pill.h / 4 }
    : { x: v.x + v.w / 2 - Math.min(8, outlet.pill.w / 4), y: v.y + v.h };
  tags.set(outlet.key, { text: signature.output, typePin, size });
  const boundary: Boundary = { inputs, output: { at: toChart(typePin), side } };
  const key = `${width}|${height}|${side}|${boundary.output.at.x.toFixed(2)}|${boundary.output.at.y.toFixed(2)}`;
  let image = signature.images.get(palette);
  if (image?.key !== key) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${draw(signature.scene(width, height, boundary), signature.root)}</svg>`;
    image = { key, source: `data:image/svg+xml,${encodeURIComponent(svg)}` };
    signature.images.set(palette, image);
  }
  // The image contains only the read-only computation. Its endpoints line up
  // with the tags on the parent board; the parent owns every hit target.
  const markup = `<image class="signature-inset" x="${v.x}" y="${v.y}" width="${v.w}" height="${v.h}" href="${image.source}" pointer-events="none"/>`;
  return { markup, tags };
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
