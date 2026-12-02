// Reading the plugs the board's elements stand for.
import { addWire } from '../../edit.ts';
import { samePort } from '../../graph.ts';
import type { End, Outlet, Socket } from '../../graph.ts';
import type { Ctx } from '../view.ts';

export type PortKind = 'socket' | 'outlet';
export type Plug = { kind: PortKind; node: string; key: string };
export const plugSelector = '[data-socket], [data-outlet]';
export const otherKind = (p: Plug): PortKind => p.kind === 'outlet' ? 'socket' : 'outlet';
export const plugKey = (p: Plug) => `${p.kind === 'socket' ? 'socket:' : ''}${p.node}|${p.key}`;

export function parseSocket(key: string): Socket | undefined {
  const [kind, rest] = key.split(':');
  switch (kind) {
    case 'arg': case 'index': return { kind, index: Number(rest) };
    case 'type': case 'gap': return { kind, port: rest };
    case 'fn': case 'domain': case 'codomain': case 'scrutinee': case 'motive': case 'result': case 'resultType': return { kind };
    default: return undefined;
  }
}

export function parseOutlet(key: string): Outlet | undefined {
  if (key === 'out') return { kind: 'out' };
  if (key.startsWith('port:')) return { kind: 'port', port: key.slice(5) };
  return undefined;
}

export function pendingPlug(value: string | null): Plug | undefined {
  if (!value) return;
  const socket = value.startsWith('socket:');
  const at = value.indexOf('|');
  return { kind: socket ? 'socket' : 'outlet', node: value.slice(socket ? 7 : 0, at), key: value.slice(at + 1) };
}

export function plugAt(el: Element | null): Plug | undefined {
  const hit = el?.closest(plugSelector);
  const value = hit?.getAttribute('data-outlet');
  if (value) return pendingPlug(value);
  const socket = hit?.getAttribute('data-socket');
  if (socket) return pendingPlug(`socket:${socket}`);
}

// The group's bounds can include a long type tag. Reach extends from the hit area, not the tag.
function hitRects(el: Element) {
  const hits = [...el.querySelectorAll(':scope > rect[fill="transparent"]')];
  return (hits.length ? hits : [el]).map(hit => hit.getBoundingClientRect());
}
export function plugBounds(el: Element) {
  const hits = hitRects(el);
  const x = Math.min(...hits.map(r => r.left)), y = Math.min(...hits.map(r => r.top));
  return new DOMRect(x, y, Math.max(...hits.map(r => r.right)) - x, Math.max(...hits.map(r => r.bottom)) - y);
}
const PORT_REACH = 20;

export function plugNear(svg: SVGSVGElement, { clientX: x, clientY: y }: MouseEvent, want?: PortKind): Plug | undefined {
  const target = document.elementFromPoint(x, y);
  if (!svg.contains(target)) return;
  const direct = plugAt(target);
  if (direct && (!want || direct.kind === want)) return direct;
  const board = svg.getBoundingClientRect();
  let best: Element | undefined, distance = PORT_REACH, centre = Infinity;
  for (const el of svg.querySelectorAll(want ? `[data-${want}]` : plugSelector)) for (const r of hitRects(el)) {
    if (!r.width || !r.height || r.right <= board.left || r.left >= board.right || r.bottom <= board.top || r.top >= board.bottom) continue;
    const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
    const c = Math.hypot(x - r.left - r.width / 2, y - r.top - r.height / 2);
    if (d < distance || (d === distance && c < centre)) { best = el; distance = d; centre = c; }
  }
  return best && plugAt(best);
}

export function wireEnds(a: Plug, b: Plug): [End<Outlet>, End<Socket>] | undefined {
  if (a.kind === b.kind) return;
  const [out, into] = a.kind === 'outlet' ? [a, b] : [b, a];
  const outlet = parseOutlet(out.key), socket = parseSocket(into.key);
  if (outlet && socket) return [{ node: out.node, port: outlet }, { node: into.node, port: socket }];
}

export function wireTargets({ game, view, svg }: Ctx) {
  let machine = game.machine, source = view.wiring;
  const checked = new Map<string, boolean>();
  return () => {
    if (source !== view.wiring || machine !== game.machine) {
      source = view.wiring; machine = game.machine; checked.clear();
    }
    const start = pendingPlug(source);
    if (!start) return;
    for (const el of svg.querySelectorAll(plugSelector)) {
      const plug = plugAt(el)!;
      const key = plugKey(plug);
      if (key === source) { el.classList.add('wire-source'); continue; }
      let fits = checked.get(key);
      if (fits === undefined) {
        const ends = wireEnds(start, plug);
        fits = !!ends && canWire(...ends);
        checked.set(key, fits);
      }
      el.classList.add(fits ? 'wire-fit' : 'wire-miss');
    }
  };

  function canWire(from: End<Outlet>, to: End<Socket>) {
    const trial = { ...machine }; // addWire replaces the wire array without touching the nodes.
    const wire = addWire(trial, from, to);
    if (typeof wire === 'string') return false;
    const { analysis } = game.shift.check(game.i, trial).machines.at(-1)!;
    return analysis.sockets.get(to.node)?.some(s => s.wire === wire.id) === true &&
      analysis.outlets.get(from.node)?.some(o => o.type && samePort(o.outlet, from.port)) === true &&
      !analysis.errors.some(({ at }) => at.kind === 'wire' && at.wire === wire.id);
  }
}
