// @ts-check
import { CONTAINER_KINDS } from './container-implementations.mjs';

export const controlFeatures = /** @type {const} */ ([
  'pipe', 'blocks', 'parts', 'size-part', 'rename-input', 'add-input', 'build',
  'step-count', 'blueprint', 'layers', 'hint', 'view', 'undo',
]);
/** @typedef {(typeof controlFeatures)[number]} ControlFeature */
/** @typedef {Partial<Record<ControlFeature, number>>} ControlIntroductions */

/** @param {import('./schema.mjs').Level} level @param {boolean} layers @returns {ControlFeature[]} */
function featuresAt({ allows, highlights = [], hideBlocks, start, startingBlocks }, layers) {
  const zone = allows.lambda || allows.pi || CONTAINER_KINDS.some((kind) => allows[kind]);
  const blocks = !hideBlocks && (allows.constants.length || zone || allows.match || allows.self || allows.build || allows.numerals);
  /** @type {ControlFeature[]} */
  const features = ['pipe', 'hint', 'view', 'undo'];
  if (blocks) features.push('blocks');
  if (blocks || start || startingBlocks?.length) features.push('parts');
  if (zone || allows.match || allows.blueprint) features.push('size-part');
  if (zone) features.push('rename-input');
  if (highlights.includes('input') || allows.pi) features.push('add-input');
  if (allows.build) features.push('build');
  if (allows.numerals || allows.build) features.push('step-count');
  if (allows.blueprint || highlights.includes('blueprint')) features.push('blueprint');
  if (layers) features.push('layers');
  return features;
}

/** First use of each feature; Help needs only these milestones, not the prerequisite boards. @param {import('./schema.mjs').Chapter} chapter */
export function controlIntroductions({ levels, layers }) {
  /** @type {ControlIntroductions} */
  const first = {};
  levels.forEach((level, i) => {
    for (const feature of featuresAt(level, layers !== false)) first[feature] ??= i;
  });
  return first;
}
