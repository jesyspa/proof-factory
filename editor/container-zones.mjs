import { Type, app, constant, pi, variable } from '../core/terms.mjs';
import { alphaEqual } from '../core/unify.mjs';

export const CONTAINER_ZONES = Object.freeze({ map: 'Map zone', bind: 'Bind zone' });
export const isContainerZone = (node) => Object.hasOwn(CONTAINER_ZONES, node.kind);
export const hasValueGaps = (node) => node.kind === 'lambda' || isContainerZone(node);

// Both argument orders are used by ordinary Lean combinators. In either
// order the first two arguments are the source and destination item types.
export function containerFirst(kind, family, type) {
  const A = variable('α'), B = variable('β');
  const F = (item) => app(constant(family), item);
  const arrow = (domain, body) => pi(variable('unused'), domain, body);
  const fn = arrow(A, kind === 'bind' ? F(B) : B);
  const signature = (a, b) => pi(A, Type, pi(B, Type, arrow(a, arrow(b, F(B)))));
  if (alphaEqual(type, signature(F(A), fn))) return true;
  if (alphaEqual(type, signature(fn, F(A)))) return false;
  return undefined;
}

export function containerArgs(containerFirst, container, fn) {
  return containerFirst ? [container, fn] : [fn, container];
}
