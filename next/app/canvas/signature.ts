import type { LevelTerms } from '../../../campaign/elaborate.mjs';
import type { Core } from '../../../core/checker.ts';
import { blockLabel } from '../../../core/notation.ts';
import { bornBefore, constant, substitute } from '../../../core/terms.ts';
import type { Term, Var } from '../../../core/terms.ts';
import { elaborateMachine } from '../../elaborate.ts';
import { isZone, portKey, rootOf } from '../../graph.ts';
import type { Machine } from '../../graph.ts';
import { importMachine } from '../../import.ts';
import { blankPresentation } from '../board.ts';
import type { Pt } from '../board.ts';
import { assignLayers } from '../layers.ts';
import { context, textW } from './geometry.ts';
import { named, readParts } from './parts.ts';
import { signatureLayout } from './signature-layout.ts';
import type { Boundary } from './signature-layout.ts';
import type { Part, Scene } from './scene.ts';
import type { Palette } from './theme.ts';

// Merges blocks that compute the same thing, so each distinct type appears
// once and is wired to every place that uses it.
function shareTypes(machine: Machine) {
  for (let merged = true; merged;) {
    merged = false;
    const seen = new Map<string, string>();
    for (const n of machine.nodes) {
      if (isZone(n) || n.kind === 'match' || ('blueprint' in n && n.blueprint)) continue;
      const { id, locked, ...rest } = n;
      const inputs = machine.wires.filter(w => w.to.node === id)
        .map(w => `${portKey(w.to.port)}<${w.from.node}/${portKey(w.from.port)}`).sort();
      const key = JSON.stringify([rest, inputs]);
      const same = seen.get(key);
      if (same === undefined) { seen.set(key, id); continue; }
      for (const w of machine.wires) if (w.from.node === id) w.from = { ...w.from, node: same };
      machine.wires = machine.wires.filter(w => w.to.node !== id);
      machine.nodes = machine.nodes.filter(m => m !== n);
      merged = true;
      break;
    }
  }
}

// The chart of a function type's first `count` inputs and what remains.
function statement(core: Core, title: string, whole: Term, count = Infinity) {
  const docks: LevelTerms['docks'] = [];
  let type = whole;
  for (; type.tag === 'pi' && docks.length < count; type = type.body) docks.push({ v: type.v, name: type.v.hint, type: type.domain });
  const machine = importMachine({ name: title, docks, resultType: type, body: { tag: 'hole' } }, {
    arity(name) {
      let type = core.declaration(name).type;
      let count = 0;
      for (; type.tag === 'pi'; type = type.body) count++;
      return count;
    },
    locked: true,
  });
  shareTypes(machine);
  const analysis = elaborateMachine(core, machine);
  const parts = readParts(machine, analysis, core, [], assignLayers(machine, analysis, {}));
  const root = rootOf(machine)!;
  const inputs = named(whole).slice(0, docks.length);
  const output = analysis.metas.show(type);
  return {
    ...signatureLayout(context(parts, blankPresentation(), machine.wires), root.id, machine.wires, root.ports.map(p => p.id)),
    root: root.id, inputs, output, images: new Map<Palette, { key: string; source: string }>(),
  };
}

const signatures = new WeakMap<Core, Map<string, ReturnType<typeof statement> | null>>();

// Text the parent board draws at one of the block's ports: an input's name
// beside its port, or the result's type in its tag.
export interface BoundaryTag {
  text: string;
  size: number;
  nameAt?: Pt;
}

// A Build applies a function whose type mentions the board's variables. Each
// becomes a constant of its type in a copy of the core, so the chart can
// draw it as a block named after the variable.
function applied(core: Core, title: string, type: Term, scope: ReadonlyMap<Var, Term>, count: number) {
  const fork = core.fork();
  const values = new Map<Var, Term>();
  const taken = (name: string) => { try { fork.declaration(name); return true; } catch { return false; } };
  for (const v of [...scope.keys()].sort((a, b) => bornBefore(a, b) ? -1 : 1)) {
    let name = v.hint;
    while (taken(name)) name += '′';
    fork.addAxiom({ name, type: substitute(scope.get(v)!, values) });
    values.set(v, constant(name));
  }
  return statement(fork, title, substitute(type, values), count);
}

function signatureOf(v: Part, core: Core) {
  const { node, applies } = v;
  if (node.kind !== 'const' && !applies) return;
  const args = v.sockets.filter(q => q.socket?.kind === 'arg').length;
  if (!signatures.has(core)) signatures.set(core, new Map());
  const cache = signatures.get(core)!;
  const show = (t: Term) => JSON.stringify(t, (k, x) => k === 'v' || x?.tag === 'var' ? x.hint : x);
  const key = node.kind === 'const' ? node.name
    : `${args}|${show(applies!.type)}|${[...applies!.scope].map(([v, t]) => `${v.hint}:${show(t)}`).join(',')}`;
  if (!cache.has(key)) {
    try { cache.set(key, node.kind === 'const' ? statement(core, blockLabel(node.name), core.declaration(node.name).type) : applied(core, v.title, applies!.type, applies!.scope, args)); }
    catch { cache.set(key, null); /* No drawable signature. */ }
  }
  return cache.get(key) ?? undefined;
}

const chartWidth = (v: Part, signature: NonNullable<ReturnType<typeof signatureOf>>) => Math.max(signature.minWidth, signature.minHeight * v.w / v.h);

// Whether a block's inset is large enough to draw at a scale: the smallest
// text in the inset is 12 units.
export function insetFits(v: Part, scale: number, core: Core) {
  const signature = signatureOf(v, core);
  return !!signature && 12 * (v.w / chartWidth(v, signature)) * scale >= 12;
}

export function signatureInset(v: Part, scale: number, core: Core, palette: Palette, draw: (scene: Scene, signatureRoot: string) => string) {
  const signature = signatureOf(v, core);
  if (!signature || !insetFits(v, scale, core)) return;
  const width = chartWidth(v, signature);
  const height = width * v.h / v.w;
  const unit = v.w / width;
  const tags = new Map<string, BoundaryTag>();
  const args = v.plugs.filter(q => q.socket?.kind === 'arg');
  const outlet = v.plugs.find(q => q.outlet?.kind === 'out');
  if (args.length !== signature.inputs.length || !outlet?.pill) return;
  const toChart = (p: Pt) => ({ x: (p.x - v.x) / unit, y: (p.y - v.y) / unit });
  const size = 12 * unit;
  const inputs = args.map((q, i) => {
    const text = signature.inputs[i];
    // The name sits just inside the outline, to the right of its port.
    const name = { x: q.at.x + 7, y: v.y + 3 * unit, w: (textW(text, 12) + 4) * unit, h: 16 * unit };
    tags.set(q.key, { text, size, ...(text ? { nameAt: { x: name.x, y: name.y + name.h / 2 } } : {}) });
    return { x: toChart(q.at).x, name: { ...toChart(name), w: name.w / unit, h: name.h / unit } };
  });
  const side = 'bottom';
  // Where the result tag meets the outline.
  const joint = { x: outlet.at.x, y: v.y + v.h };
  tags.set(outlet.key, { text: signature.output, size });
  const boundary: Boundary = { inputs, output: { at: toChart(joint), side } };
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
