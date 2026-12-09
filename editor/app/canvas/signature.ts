import type { Core } from '../../../core/checker.ts';
import { coreHooks, show } from '../../../core/show.ts';
import { alphaEqual } from '../../../core/alpha-equal.ts';
import { occurs } from '../../../core/terms.ts';
import type { Term, Var } from '../../../core/terms.ts';
import { tagBox } from './geometry.ts';
import { CHART_HEIGHT, chartWidth, layoutSignature } from './signature-layout.ts';
import type { Expression } from './signature-layout.ts';
import type { Part } from './scene.ts';

// Read the declaration before substituting the supplied values. A type already
// supplied by a port needs no block; equal expressions share a single source.
export function signatureTypes(type: Term, count: number, print: (term: Term) => string, omit: (term: Term, index: number) => boolean = () => false) {
  const binders: Var[] = [], types: Term[] = [];
  for (let i = 0; i < count; i++) {
    if (type.tag !== 'pi') return;
    binders.push(type.v);
    types.push(type.domain);
    type = type.body;
  }
  types.push(type);
  const direct: [number, number][] = [];
  const groups: { term: Term; expression: Expression }[] = [];
  for (const [i, term] of types.entries()) {
    if (omit(term, i)) continue;
    const from = term.tag === 'var' ? binders.indexOf(term) : -1;
    if (from >= 0) { direct.push([from, i]); continue; }
    const group = groups.find(g => alphaEqual(g.term, term));
    if (group) group.expression.ports.push(i);
    else groups.push({ term, expression: {
      text: print(term), ports: [i], uses: binders.flatMap((v, j) => occurs(v, term) ? [j] : []),
    } });
  }
  return { direct, expressions: groups.map(g => g.expression) };
}

const charts = new WeakMap<Part, ReturnType<typeof makeChart>>();
function makeChart(v: Part, core: Core) {
  if (!v.signature) return;
  // In argument order, as the declaration reads; plugs come in screen order.
  const ports = v.plugs.filter(q => q.socket?.kind === 'arg' && q.pill && q.typeSlot)
    .toSorted((a, b) => (a.socket as { index: number }).index - (b.socket as { index: number }).index);
  const result = v.plugs.find(q => q.outlet?.kind === 'out' && q.pill && q.typeSlot);
  if (!result) return;
  const boundary = [...ports, result];
  const signature = signatureTypes(v.signature, ports.length, t => show(t, { ...coreHooks(core), boardNames: true }),
    (t, i) => t.tag === 'sort' && boundary[i].sort === t.level);
  if (!signature) return;
  const { direct, expressions } = signature;
  const destinations = [...direct.map(([, to]) => to), ...expressions.flatMap(e => e.ports)];
  if (!destinations.length) return;
  const unit = Math.min(v.h / CHART_HEIGHT, v.w / chartWidth(expressions));
  const width = v.w / unit, height = v.h / unit;
  const inputs = ports.map(q => (q.at.x - v.x) / unit);
  const box = tagBox(result.pill!, result.unit);
  const resultY = result.side === 'right' ? (box.y + box.h / 2 - v.y) / unit : undefined;
  const sockets = ports.map(q => {
    const b = tagBox(q.pill!, q.unit);
    return (b.x + b.w / 2 - v.x) / unit;
  });
  sockets.push(resultY === undefined ? (box.x + box.w / 2 - v.x) / unit : width);
  return { unit, layout: () => layoutSignature(expressions, direct, inputs, sockets, width, height, resultY), keys: new Set(destinations.map(i => boundary[i].key)) };
}

function chart(v: Part, core: Core) {
  if (!charts.has(v)) charts.set(v, makeChart(v, core));
  return charts.get(v);
}

export const insetFits = (v: Part, scale: number, core: Core) => {
  const c = chart(v, core);
  return !!c && 12 * c.unit * scale >= 10;
};

const layouts = new WeakMap<Part, ReturnType<typeof layoutSignature>>();
export function signatureInset(v: Part, scale: number, core: Core) {
  const c = chart(v, core);
  if (!c || !insetFits(v, scale, core)) return;
  if (!layouts.has(v)) layouts.set(v, c.layout());
  const diagram = layouts.get(v);
  if (diagram) return { ...diagram, unit: c.unit, keys: c.keys };
}
