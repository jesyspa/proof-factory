// @ts-check
import { Type, app, constant, pi, variable } from '../core/terms.ts';
import { alphaEqual } from '../core/alpha-equal.ts';

export const CONTAINER_KINDS = Object.freeze(/** @type {const} */ (['map', 'bind']));
/** @typedef {typeof CONTAINER_KINDS[number]} ContainerKind */
/** @typedef {Partial<Record<ContainerKind, Readonly<Record<string, string>>>>} ZoneConfigurations */
// `first` is true when the container comes before the callback.
/** @typedef {{ family: string; name: string; first: boolean }} Implementation */
/** @typedef {Partial<Record<ContainerKind, Implementation[]>>} ContainerImplementations */
/** @typedef {import('../core/terms.ts').Term} Term */
/** @typedef {Pick<import('./elaborate.mjs').LevelTerms, 'docks' | 'resultType'>} Signature */
/** @typedef {{ id: string; zones?: ZoneConfigurations; levels: readonly { id: string; allows: Partial<Record<ContainerKind, boolean>> }[] }} Chapter */

// The first two arguments are the source and destination item types. The
// container and callback may come in either order; both orders are used by Lean.
/** @param {ContainerKind} kind @param {string} family @param {Term} type */
function containerFirst(kind, family, type) {
  const A = variable('α'), B = variable('β');
  /** @param {Term} item */
  const F = (item) => app(constant(family), item);
  /** @param {Term} domain @param {Term} body */
  const arrow = (domain, body) => pi(variable('unused'), domain, body);
  const fn = arrow(A, kind === 'bind' ? F(B) : B);
  /** @param {Term} a @param {Term} b */
  const signature = (a, b) => pi(A, Type, pi(B, Type, arrow(a, arrow(b, F(B)))));
  if (alphaEqual(type, signature(F(A), fn))) return true;
  if (alphaEqual(type, signature(fn, F(A)))) return false;
  return undefined;
}

/**
 * @param {Chapter} chapter
 * @param {Pick<import('../core/checker.ts').Core, 'declaration'>} core
 * @param {readonly Signature[]} definitions
 * @param {ReadonlyMap<string, number>} index
 * @param {number} i
 * @returns {ContainerImplementations} Implementations available at job i.
 */
export function resolveContainerImplementations(chapter, core, definitions, index, i) {
  const { allows, id } = chapter.levels[i];
  /** @type {ContainerImplementations} */
  const zones = {};
  for (const kind of CONTAINER_KINDS) {
    if (!allows[kind]) continue;
    for (const [family, name] of Object.entries(chapter.zones?.[kind] ?? {})) {
      const j = index.get(name);
      if (j !== undefined && j >= i) continue;
      const at = `${chapter.id}/${id}: ${family} ${kind} zone`;
      /** @type {Term} */
      let type;
      if (j === undefined) {
        try { type = core.declaration(name).type; }
        catch (cause) { throw new Error(`${at} names unknown constant ${name}`, { cause }); }
      } else {
        const { docks, resultType } = definitions[j];
        // A returned function is not another input on the earlier job's machine.
        if (docks.length !== 4) throw new Error(`${at}: ${name} must have four explicit inputs`);
        type = docks.reduceRight((body, d) => pi(d.v, d.type, body), resultType);
      }
      const first = containerFirst(kind, family, type);
      if (first === undefined) throw new Error(`${at}: ${name} has the wrong signature`);
      (zones[kind] ??= []).push({ family, name, first });
    }
  }
  return zones;
}

// The palette's name for each zone, by implementation: it names the family only
// when there are several.
/** @param {ContainerImplementations} zones @returns {Map<string, string>} */
export function zoneLabels(zones) {
  return new Map(CONTAINER_KINDS.flatMap((kind) => (zones[kind] ?? []).map((impl, _, impls) => /** @type {const} */ ([
    impl.name, `${kind === 'map' ? 'Map' : 'Bind'} zone${impls.length > 1 ? ` (${impl.family})` : ''}`,
  ]))));
}
