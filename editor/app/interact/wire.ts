// Reading the plugs the board's elements stand for.
import { portKey } from '../../graph.ts';
import type { End, Outlet, Socket } from '../../graph.ts';
import type { Ctx } from '../view.ts';

export type PortKind = 'socket' | 'outlet';
export type Plug = { kind: PortKind; node: string; key: string };
export const plugSelector = '[data-socket], [data-outlet]';
export const socketSelector = (node: string, socket: Socket) => `[data-socket="${CSS.escape(`${node}|${portKey(socket)}`)}"]`;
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
  if (hit?.closest('.layer-obscured')) return;
  const value = hit?.getAttribute('data-outlet');
  if (value) return pendingPlug(value);
  const socket = hit?.getAttribute('data-socket');
  if (socket) return pendingPlug(`socket:${socket}`);
}

const hitAreas = (el: Element) => [...el.querySelectorAll(':scope > [data-plug-hit]')];
export const plugBounds = (el: Element) => (hitAreas(el)[0] ?? el).getBoundingClientRect();
const PORT_REACH = 20;

export function plugNear(svg: SVGSVGElement, { clientX: x, clientY: y }: MouseEvent, want?: PortKind): Plug | undefined {
  const target = document.elementFromPoint(x, y);
  if (!svg.contains(target) || target?.closest('[data-no-plug]')) return;
  const direct = plugAt(target);
  if (direct) return !want || direct.kind === want ? direct : undefined;
  const board = svg.getBoundingClientRect();
  let best: Element | undefined, distance = PORT_REACH, centre = Infinity;
  const active = [...svg.querySelectorAll(want ? `[data-${want}]` : plugSelector)].filter(el => !el.closest('.layer-obscured'));
  for (const el of active) for (const area of hitAreas(el)) {
    const r = area.getBoundingClientRect();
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

// Judging an occupied socket checks the board again, so a large board's marks
// arrive over several frames.
const SLICE_MS = 12;

export function wireTargets({ game, view, svg }: Ctx) {
  let machine: typeof game.machine | undefined, source = view.wiring, later = 0;
  const checked = new Map<string, boolean>();
  const mark = () => {
    if (source !== view.wiring || machine !== game.machine) {
      source = view.wiring; machine = game.machine; checked.clear();
    }
    const start = pendingPlug(source);
    if (!start) return;
    const started = performance.now();
    for (const el of svg.querySelectorAll(plugSelector)) {
      const plug = plugAt(el);
      if (!plug) continue;
      const key = plugKey(plug);
      if (key === source) { el.classList.add('wire-source'); continue; }
      let fits = checked.get(key);
      if (fits === undefined) {
        if (performance.now() - started > SLICE_MS) {
          later ||= window.setTimeout(() => { later = 0; mark(); });
          continue;
        }
        const ends = wireEnds(start, plug);
        fits = !!ends && game.wireFits(...ends);
        checked.set(key, fits);
      }
      el.classList.add(fits ? 'wire-fit' : 'wire-miss');
    }
  };
  return mark;
}
