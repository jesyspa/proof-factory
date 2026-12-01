export const CONTAINER_ZONES = Object.freeze({ map: 'Map zone', bind: 'Bind zone' });
export const isContainerZone = (node) => Object.hasOwn(CONTAINER_ZONES, node.kind);
export const hasValueGaps = (node) => node.kind === 'lambda' || isContainerZone(node);

export function containerArgs(containerFirst, container, fn) {
  return containerFirst ? [container, fn] : [fn, container];
}
