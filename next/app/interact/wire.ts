// Reading the plugs the board's elements stand for.
import type { Outlet, Socket } from '../../graph.ts';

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

export interface PlugRef { node: string; key: string }
export interface WireStart extends PlugRef { kind: 'socket' | 'outlet' }

// `node|key` on an element, from its closest ancestor with the attribute.
export function plugAt(el: Element | null, attr: 'socket' | 'outlet' | 'bp'): PlugRef | undefined {
  const v = el?.closest(`[data-${attr}]`)?.getAttribute(`data-${attr}`);
  if (!v) return undefined;
  const at = v.indexOf('|');
  return { node: v.slice(0, at), key: v.slice(at + 1) };
}
