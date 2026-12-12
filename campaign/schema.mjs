// @ts-check
// The authoring format of campaign files: the types of a manifest and a
// chapter, and the parsers that validate them. A parser returns
// the authored value unchanged or throws with the path of the bad field.
// Canvas placement belongs to the source file, not to the proof or to either
// editor's board.
import { CONTAINER_KINDS } from './container-implementations.mjs';
import { controlFeatures, controlIntroductions } from './control-features.mjs';
/** @typedef {import('./control-features.mjs').ControlIntroductions} ControlIntroductions */
import { parseNoInferEntry } from './no-infer.mjs';
import { parseStatement } from './solution.mjs';

/** @typedef {import('./container-implementations.mjs').ContainerKind} ContainerKind */
/** @typedef {import('./container-implementations.mjs').ZoneConfigurations} ZoneConfigurations */

/** @typedef {{ x: number, y: number, level?: number }} StarterPlacement */
/**
 * @typedef {{ id?: never } & ({ kind: 'const', name: string }
 *   | { kind: 'lambda', name?: never, blueprint?: boolean, delivers?: boolean, inputType?: string }
 *   | { kind: 'built' | 'match' | 'self' | ContainerKind, name?: never })} Starter
 */
/**
 * A block with its wiring, as `editor/wired-start.ts` reads it.
 * @typedef {{
 *   kind: 'const' | 'sort' | 'built' | 'match' | 'self' | 'lambda' | 'pi' | 'arrow', id: string, name?: string,
 *   in?: string, universe?: number, ports?: string[], arms?: Record<string, string[]>,
 *   abstract?: Record<string, string>, apply?: number, inputs?: Record<string, string>, delivers?: boolean, blueprint?: never, inputType?: never,
 * }} WiredBlock
 */
/** @typedef {(Starter | WiredBlock) & StarterPlacement} StartingBlock */

const features = /** @type {const} */ (['match', 'self', 'build', 'lambda', 'pi', 'blueprint', 'numerals', ...CONTAINER_KINDS]);
/** @typedef {(typeof features)[number]} Feature */
/** @typedef {{ constants: string[] } & Partial<Record<Feature, boolean>>} Allows */
/**
 * @typedef {{ name: string, signature: string } & (
 *   | { constructors: Record<string, string>, fields?: never }
 *   | { fields: Record<string, string>, constructors?: never })} DeclaredType
 */
/**
 * @typedef {{
 *   id: string, title: string, intro?: string, outro?: string, leanNote?: string, star?: boolean,
 *   kind: 'theorem' | 'def', statement: string, solution: string, layerIntro?: 'upper' | 'lower',
 *   allows: Allows, noInfer?: string[], startingBlocks?: StartingBlock[], start?: string | { detached: string }, values?: Record<string, string>[], showTypeExamples?: boolean, exampleLabels?: string[], toolValues?: string[], highlights?: string[], spelledOut?: boolean, hideBlocks?: boolean, showNames?: string[], nameNote?: boolean,
 * }} Level
 */
const animations = /** @type {const} */ (['deliver', 'run', 'seal']);
/**
 * @typedef {{
 *   statement: string, term: string | { detached: string },
 *   focus?: string[], play?: (typeof animations)[number], spelledOut?: boolean, values?: Record<string, string>, upper?: boolean,
 * }} SceneBoard
 * A beat's id is unique in its scene and stays when beats move: comments name it.
 * A bubble points at ports of the board on the stage: inputs by name, and `output`.
 * @typedef {{ text: string, ports: string[] }} Bubble
 * @typedef {{ id: string, text: string, board?: SceneBoard, bubble?: Bubble }} Beat
 * A full-screen sequence shown before the job `before`, or after the last job
 * when `before` is `end`. Scenes in any shift with the same `introduces` key
 * introduce one thing: the first of them the player plays shows `beats`, and
 * each later one shows `short`. Both fields come together. Beat ids are unique
 * across `beats` and `short`.
 * @typedef {{ id: string, before: string, title?: string, card?: boolean, introduces?: string, beats: Beat[], short?: Beat[] }} Scene
 */
/**
 * @typedef {{
 *   id: string, title: string, intro: string, needs?: string[], track?: Track, levels: Level[], types?: DeclaredType[],
 *   zones?: ZoneConfigurations, scenes?: Scene[], layers?: boolean, library?: LibraryEntry[],
 * }} Chapter
 */
/**
 * A job of the earlier shift `from` that this shift's jobs may use, already
 * built and never played. It is a copy, which the tests compare with the original.
 * @typedef {{ from: string, id: string, title: string, kind: 'theorem' | 'def', statement: string, solution: string }} LibraryEntry
 */
/** @typedef {'programs' | 'proofs'} Track */
/**
 * @typedef {{ id: string, title: string, star?: boolean }} JobOutline
 * @typedef {{ id: string, before: string, title?: string }} SceneOutline
 * @typedef {{ id: string, title: string, needs?: string[], track?: Track, levels: JobOutline[], scenes?: SceneOutline[], controls?: ControlIntroductions }} ChapterOutline
 * @typedef {{ title: string, chapters: string[], outline: ChapterOutline[], stars?: boolean, hint?: boolean }} CampaignManifest
 */

/** @param {string} at @param {string} message @returns {never} */
function invalid(at, message) { throw new Error(`${at}: ${message}`); }
/** @param {unknown} value @param {string} at @returns {Record<string, unknown>} */
function object(value, at) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid(at, 'expected an object');
  return /** @type {Record<string, unknown>} */ (value);
}
/** @param {unknown} value @param {string} at @returns {string} */
function text(value, at) {
  if (typeof value !== 'string' || !value.trim()) invalid(at, 'expected a non-empty string');
  return value;
}
/** @param {unknown} value @param {string} at @returns {boolean} */
function bool(value, at) {
  if (typeof value !== 'boolean') invalid(at, 'expected a boolean');
  return value;
}
/** @param {unknown} value @param {string} at @returns {number} */
function coordinate(value, at) {
  if (typeof value !== 'number' || !Number.isFinite(value)) invalid(at, 'expected a finite number');
  return value;
}
/**
 * @template T
 * @param {unknown} value @param {string} at
 * @param {(value: unknown, at: string) => T} item
 * @returns {T[]}
 */
function list(value, at, item) {
  if (!Array.isArray(value)) invalid(at, 'expected an array');
  return value.map((v, i) => item(v, `${at}[${i}]`));
}
/** @param {unknown} value @param {string} at @returns {Record<string, string>} */
function stringMap(value, at) {
  return Object.fromEntries(Object.entries(object(value, at)).map(([k, v]) => [k, text(v, `${at}.${k}`)]));
}

/** @param {unknown} value @param {string} at @returns {Track} */
function parseTrack(value, at) {
  if (value !== 'programs' && value !== 'proofs') invalid(at, 'expected "programs" or "proofs"');
  return value;
}

/** @param {unknown} value @param {string} at @returns {ChapterOutline} */
function parseChapterOutline(value, at) {
  const { id, title, needs, track, levels, scenes, controls } = object(value, at);
  const jobs = list(levels, `${at}.levels`, (value, at) => {
    const { id, title, star } = object(value, at);
    return { id: text(id, `${at}.id`), title: text(title, `${at}.title`), ...(star === undefined ? {} : { star: bool(star, `${at}.star`) }) };
  });
  if (!jobs.length) invalid(`${at}.levels`, 'expected at least one level');
  /** @type {ControlIntroductions} */
  const introductions = {};
  if (controls !== undefined) {
    const entries = object(controls, `${at}.controls`);
    for (const feature of controlFeatures) {
      const level = entries[feature];
      if (level === undefined) continue;
      if (typeof level !== 'number' || !Number.isInteger(level) || level < 0 || level >= jobs.length) {
        invalid(`${at}.controls.${feature}`, 'expected an index into levels');
      }
      introductions[feature] = level;
    }
  }
  return {
    id: text(id, `${at}.id`), title: text(title, `${at}.title`),
    ...(needs === undefined ? {} : { needs: list(needs, `${at}.needs`, text) }),
    ...(track === undefined ? {} : { track: parseTrack(track, `${at}.track`) }),
    levels: jobs,
    ...(controls === undefined ? {} : { controls: introductions }),
    ...(scenes === undefined ? {} : { scenes: list(scenes, `${at}.scenes`, parseSceneOutline) }),
  };
}

/** @param {unknown} value @param {string} at @returns {SceneOutline} */
function parseSceneOutline(value, at) {
  const { id, before, title } = object(value, at);
  return { id: text(id, `${at}.id`), before: text(before, `${at}.before`), ...(title === undefined ? {} : { title: text(title, `${at}.title`) }) };
}

/** @param {Chapter} chapter @returns {ChapterOutline} */
export const outlineOf = (chapter) => {
  const { id, title, needs, track, levels, scenes } = chapter;
  return {
    id, title, ...(needs === undefined ? {} : { needs }), ...(track === undefined ? {} : { track }),
    levels: levels.map(({ id, title, star }) => ({ id, title, ...(star === undefined ? {} : { star }) })),
    ...(scenes === undefined ? {} : { scenes: scenes.map(({ id, before, title }) => ({ id, before, ...(title === undefined ? {} : { title }) })) }),
    controls: controlIntroductions(chapter),
  };
};

/** How comments name a shift file, given its path under `campaign/`: its folder, `main` at the top, and its name. @param {string} path */
export function anchorPlace(path) {
  const cut = path.lastIndexOf('/');
  return { campaign: cut < 0 ? 'main' : path.slice(0, cut), file: path.slice(cut + 1) };
}

/** @param {unknown} value @returns {CampaignManifest} */
export function parseManifest(value, at = 'campaign.json') {
  const { title, chapters, outline, stars, hint } = object(value, at);
  const files = list(chapters, `${at}.chapters`, (value, path) => {
    const file = text(value, path);
    if (!/^(?:[\w-]+\/)*[\w-]+\.json$/.test(file)) invalid(path, 'expected a relative chapter JSON path');
    return file;
  });
  if (!files.length || new Set(files).size !== files.length) invalid(`${at}.chapters`, 'expected a non-empty list of distinct chapter paths');
  const shifts = list(outline, `${at}.outline`, parseChapterOutline);
  if (shifts.length !== files.length) invalid(`${at}.outline`, 'expected one entry per chapter');
  return {
    title: text(title, `${at}.title`), chapters: files, outline: shifts,
    ...(stars === undefined ? {} : { stars: bool(stars, `${at}.stars`) }),
    ...(hint === undefined ? {} : { hint: bool(hint, `${at}.hint`) }),
  };
}

/** @param {unknown} value @param {string} at @returns {DeclaredType} */
function parseType(value, at) {
  const { name, signature, constructors, fields } = object(value, at);
  const base = { name: text(name, `${at}.name`), signature: text(signature, `${at}.signature`) };
  if (constructors !== undefined && fields === undefined) return { ...base, constructors: stringMap(constructors, `${at}.constructors`) };
  if (fields !== undefined && constructors === undefined) return { ...base, fields: stringMap(fields, `${at}.fields`) };
  return invalid(at, 'expected exactly one of constructors or fields');
}

/** @param {unknown} value @param {string} at @param {Allows} allows @returns {StartingBlock} */
function parseStartingBlock(value, at, allows) {
  const { kind, name, x, y, level, blueprint, delivers, inputType } = object(value, at);
  /** @type {StarterPlacement} */
  const placement = { x: coordinate(x, `${at}.x`), y: coordinate(y, `${at}.y`) };
  if (level !== undefined) {
    if (typeof level !== 'number' || !Number.isSafeInteger(level) || level < 0) invalid(`${at}.level`, 'expected a non-negative integer');
    placement.level = level;
  }
  const raw = object(value, at);
  if (raw.id !== undefined) return parseWiredBlock(raw, at, allows, placement);
  if (kind !== 'lambda') for (const [k, v] of Object.entries({ blueprint, delivers, inputType })) if (v !== undefined) invalid(`${at}.${k}`, 'only a λ zone starter has this option');
  switch (kind) {
    case 'const': {
      const constant = text(name, `${at}.name`);
      if (!allows.constants.includes(constant)) invalid(`${at}.name`, `${constant} is not in the palette`);
      return { kind, name: constant, ...placement };
    }
    case 'lambda':
      if (name !== undefined) invalid(`${at}.name`, 'only a constant starter has a name');
      if (!allows.lambda) invalid(`${at}.kind`, 'lambda is not enabled');
      return {
        kind, ...placement,
        ...(blueprint === undefined ? {} : { blueprint: bool(blueprint, `${at}.blueprint`) }),
        ...(delivers === undefined ? {} : { delivers: bool(delivers, `${at}.delivers`) }),
        ...(inputType === undefined ? {} : { inputType: text(inputType, `${at}.inputType`) }),
      };
    case 'built': case 'match': case 'self': case 'map': case 'bind':
      if (name !== undefined) invalid(`${at}.name`, 'only a constant starter has a name');
      if (!allows[kind === 'built' ? 'build' : kind]) invalid(`${at}.kind`, `${kind} is not enabled`);
      return { kind, ...placement };
    default: return invalid(`${at}.kind`, 'expected const, built, match, self, lambda, map or bind');
  }
}

/** @param {Record<string, unknown>} raw @param {string} at @param {Allows} allows @param {StarterPlacement} placement @returns {StartingBlock} */
function parseWiredBlock(raw, at, allows, placement) {
  const { kind, id, name, universe, ports, arms, abstract, apply, inputs, delivers } = raw;
  const needs = new Map(/** @type {const} */ ([['built', 'build'], ['match', 'match'], ['self', 'self'], ['lambda', 'lambda'], ['pi', 'pi']]));
  const kinds = ['const', 'sort', 'arrow', ...needs.keys()];
  if (typeof kind !== 'string' || !kinds.includes(kind)) invalid(`${at}.kind`, `expected one of ${kinds.join(', ')}`);
  // A map or bind zone's constant is not in the palette's list.
  if (kind === 'const' && !allows.constants.includes(text(name, `${at}.name`)) && !(allows.numerals && /^\d+$/.test(String(name))) && !CONTAINER_KINDS.some((k) => allows[k])) invalid(`${at}.name`, `${name} is not in the palette`);
  const count = /** @param {unknown} v @param {string} path */ (v, path) => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) invalid(path, 'expected a non-negative integer');
  };
  text(id, `${at}.id`);
  if (/[.\/#@]/.test(/** @type {string} */ (id))) invalid(`${at}.id`, 'expected no . / # or @');
  if (raw.in !== undefined) text(raw.in, `${at}.in`);
  if (universe !== undefined) count(universe, `${at}.universe`);
  if (apply !== undefined) count(apply, `${at}.apply`);
  if (ports !== undefined) list(ports, `${at}.ports`, text);
  if (arms !== undefined) for (const [ctor, names] of Object.entries(object(arms, `${at}.arms`))) list(names, `${at}.arms.${ctor}`, text);
  if (abstract !== undefined) stringMap(abstract, `${at}.abstract`);
  if (inputs !== undefined) stringMap(inputs, `${at}.inputs`);
  if (delivers !== undefined) bool(delivers, `${at}.delivers`);
  return /** @type {StartingBlock} */ ({ ...raw, ...placement });
}

/** @param {unknown} value @param {string} at @returns {string} */
function noInferEntry(value, at) {
  const entry = text(value, at);
  try {
    parseNoInferEntry(entry);
  } catch {
    invalid(at, 'expected a block and argument index');
  }
  return entry;
}

// The allows field that puts each highlighted control on a job's screen.
const controls = new Map(/** @type {[string, keyof Allows][]} */ ([
  ['built', 'build'], ['lambda', 'lambda'], ['input', 'lambda'], ['blueprint', 'blueprint'], ['match', 'match'],
  ['self', 'self'], ['pi', 'pi'], ['map', 'map'], ['bind', 'bind'], ['number', 'numerals'],
]));

/** What a job with this palette can highlight. @param {Allows} allows */
export const highlightable = (allows) => [...[...controls].filter(([, key]) => allows[key]).map(([name]) => name), ...allows.constants];

/** @param {unknown} value @param {string} at @param {Allows} allows @returns {string} */
function parseHighlight(value, at, allows) {
  const name = text(value, at);
  const control = controls.get(name);
  if (control ? !allows[control] : !allows.constants.includes(name)) invalid(at, `${name} is not enabled`);
  return name;
}

/** @param {unknown} value @param {string} at @returns {NonNullable<Level['start']>} */
function parseStart(value, at) {
  if (typeof value === 'string') return text(value, at);
  const start = object(value, at);
  if (Object.keys(start).some((key) => key !== 'detached')) invalid(at, 'expected only detached');
  return { detached: text(start.detached, `${at}.detached`) };
}

/** @param {unknown} value @param {string} at @returns {Record<string, string>} */
function parseExample(value, at) {
  return Object.fromEntries(Object.entries(object(value, at)).map(([name, v]) => [name, text(v, `${at}.${name}`)]));
}

/** @param {unknown} value @param {string} at @returns {Level} */
function parseLevel(value, at) {
  const { id, title, intro, outro, leanNote, star, kind, statement, solution, allows, noInfer, startingBlocks, start, highlights, values, showTypeExamples, exampleLabels, toolValues, spelledOut, hideBlocks, showNames, nameNote, layerIntro } = object(value, at);
  if (typeof id === 'string') at = `${at} (${id})`;
  if (layerIntro !== undefined && layerIntro !== 'upper' && layerIntro !== 'lower') invalid(`${at}.layerIntro`, 'expected upper or lower');
  if (kind !== 'theorem' && kind !== 'def') invalid(`${at}.kind`, 'expected theorem or def');
  if (values !== undefined && kind !== 'def') invalid(`${at}.values`, 'only a def job has examples');
  const examples = values === undefined ? undefined : list(values, `${at}.values`, parseExample);
  if (examples && !examples.length) invalid(`${at}.values`, 'expected at least one example');
  if (showTypeExamples !== undefined && !examples) invalid(`${at}.showTypeExamples`, 'only a job with examples can show type inputs in them');
  const labels = exampleLabels === undefined ? undefined : list(exampleLabels, `${at}.exampleLabels`, text);
  if (labels && (!examples || labels.length !== examples.length)) invalid(`${at}.exampleLabels`, 'expected one label per example');
  if (toolValues !== undefined && !examples) invalid(`${at}.toolValues`, 'only a job with examples feeds its function');
  const a = object(allows, `${at}.allows`);
  for (const k of Object.keys(a)) if (k !== 'constants' && !features.some((f) => f === k)) invalid(`${at}.allows.${k}`, 'unknown palette feature');
  /** @type {Allows} */
  const palette = { constants: list(a.constants, `${at}.allows.constants`, text) };
  for (const k of features) if (a[k] !== undefined) palette[k] = bool(a[k], `${at}.allows.${k}`);
  return {
    id: text(id, `${at}.id`), title: text(title, `${at}.title`), 
    ...(intro === undefined ? {} : { intro: text(intro, `${at}.intro`) }),
    ...(outro === undefined ? {} : { outro: text(outro, `${at}.outro`) }),
    ...(leanNote === undefined ? {} : { leanNote: text(leanNote, `${at}.leanNote`) }),
    kind, statement: text(statement, `${at}.statement`), solution: text(solution, `${at}.solution`), allows: palette,
    ...(star === undefined ? {} : { star: bool(star, `${at}.star`) }),
    ...(noInfer === undefined ? {} : { noInfer: list(noInfer, `${at}.noInfer`, noInferEntry) }),
    ...(start === undefined ? {} : { start: parseStart(start, `${at}.start`) }),
    ...(startingBlocks === undefined ? {} : { startingBlocks: list(startingBlocks, `${at}.startingBlocks`, (value, path) => parseStartingBlock(value, path, palette)) }),
    ...(highlights === undefined ? {} : { highlights: list(highlights, `${at}.highlights`, (value, path) => parseHighlight(value, path, palette)) }),
    ...(examples === undefined ? {} : { values: examples }),
    ...(showTypeExamples === undefined ? {} : { showTypeExamples: bool(showTypeExamples, `${at}.showTypeExamples`) }),
    ...(labels === undefined ? {} : { exampleLabels: labels }),
    ...(toolValues === undefined ? {} : { toolValues: list(toolValues, `${at}.toolValues`, text) }),
    ...(spelledOut === undefined ? {} : { spelledOut: bool(spelledOut, `${at}.spelledOut`) }),
    ...(showNames === undefined ? {} : { showNames: list(showNames, `${at}.showNames`, text) }),
    ...(nameNote === undefined ? {} : { nameNote: bool(nameNote, `${at}.nameNote`) }),
    ...(layerIntro === undefined ? {} : { layerIntro }),
    ...(hideBlocks === undefined ? {} : { hideBlocks: bool(hideBlocks, `${at}.hideBlocks`) }),
  };
}

/** @param {unknown} value @param {string} at @returns {LibraryEntry} */
function parseLibraryEntry(value, at) {
  const { from, id, title, kind, statement, solution, ...rest } = object(value, at);
  if (typeof id === 'string') at = `${at} (${id})`;
  for (const k of Object.keys(rest)) invalid(`${at}.${k}`, 'unknown library field');
  if (kind !== 'theorem' && kind !== 'def') invalid(`${at}.kind`, 'expected theorem or def');
  return {
    from: text(from, `${at}.from`), id: text(id, `${at}.id`), title: text(title, `${at}.title`), kind,
    statement: text(statement, `${at}.statement`), solution: text(solution, `${at}.solution`),
  };
}

/** @param {unknown} value @param {string} at @returns {SceneBoard} */
function parseSceneBoard(value, at) {
  const { statement, term, focus, play, spelledOut, values, upper, ...rest } = object(value, at);
  for (const k of Object.keys(rest)) invalid(`${at}.${k}`, 'unknown board field');
  const animation = animations.find((name) => name === play);
  if (play !== undefined && !animation) invalid(`${at}.play`, `expected ${animations.join(', ')}`);
  return {
    statement: text(statement, `${at}.statement`), term: parseStart(term, `${at}.term`),
    ...(focus === undefined ? {} : { focus: list(focus, `${at}.focus`, text) }),
    ...(animation === undefined ? {} : { play: animation }),
    ...(spelledOut === undefined ? {} : { spelledOut: bool(spelledOut, `${at}.spelledOut`) }),
    ...(values === undefined ? {} : { values: parseExample(values, `${at}.values`) }),
    ...(upper === undefined ? {} : { upper: bool(upper, `${at}.upper`) }),
  };
}

const bubbleLength = 48;

/** @param {unknown} value @param {string} at @returns {Bubble} */
function parseBubble(value, at) {
  const { text: caption, ports, ...rest } = object(value, at);
  for (const k of Object.keys(rest)) invalid(`${at}.${k}`, 'unknown bubble field');
  const words = text(caption, `${at}.text`);
  if (!words.trim() || words.length > bubbleLength || words.includes('`')) invalid(`${at}.text`, `expected 1 to ${bubbleLength} characters of plain text`);
  const names = list(ports, `${at}.ports`, text);
  if (!names.length) invalid(`${at}.ports`, 'expected at least one port');
  if (new Set(names).size < names.length) invalid(`${at}.ports`, 'a port appears twice');
  return { text: words, ports: names };
}

// A bubble names ports of its beat's board, or of the one the beat keeps.
/** @param {Beat[]} beats @param {string} at */
function checkBubbles(beats, at) {
  beats.forEach(({ bubble }, i) => {
    if (!bubble) return;
    const board = beats.slice(0, i + 1).findLast((beat) => beat.board)?.board;
    if (!board) invalid(`${at}[${i}].bubble`, 'there is no board to point at');
    const inputs = parseStatement(board.statement).parameters;
    bubble.ports.forEach((name, n) => {
      if (name !== 'output' && !inputs.includes(name)) invalid(`${at}[${i}].bubble.ports[${n}]`, `the board has no input ${name}`);
    });
  });
}

/** @param {unknown} value @param {string} at @returns {Beat} */
function parseBeat(value, at) {
  const { id, text: caption, board, bubble, ...rest } = object(value, at);
  for (const k of Object.keys(rest)) invalid(`${at}.${k}`, 'unknown beat field');
  const prose = text(caption, `${at}.text`);
  if (prose.includes('```')) invalid(`${at}.text`, 'a caption has no code blocks');
  return {
    id: text(id, `${at}.id`), text: prose,
    ...(board === undefined ? {} : { board: parseSceneBoard(board, `${at}.board`) }),
    ...(bubble === undefined ? {} : { bubble: parseBubble(bubble, `${at}.bubble`) }),
  };
}

/** @param {unknown} value @param {string} at @param {Level[]} jobs @returns {Scene[]} */
function parseScenes(value, at, jobs) {
  const ids = new Set(), anchors = new Set();
  return list(value, at, (value, at) => {
    const { id, before, title, card, introduces, beats, short, ...rest } = object(value, at);
    if (typeof id === 'string') at = `${at} (${id})`;
    for (const k of Object.keys(rest)) invalid(`${at}.${k}`, 'unknown scene field');
    const name = text(id, `${at}.id`), anchor = text(before, `${at}.before`);
    if (ids.has(name)) invalid(`${at}.id`, `duplicate scene ${name}`);
    if (anchor !== 'end' && !jobs.some((job) => job.id === anchor)) invalid(`${at}.before`, `expected a job of this shift or end, got ${anchor}`);
    if (anchors.has(anchor)) invalid(`${at}.before`, `a second scene before ${anchor}`);
    ids.add(name);
    anchors.add(anchor);
    const opening = anchor === jobs[0].id;
    if (title === undefined && !opening) invalid(`${at}.title`, 'only the opening scene may omit its title');
    if (card !== undefined && !opening) invalid(`${at}.card`, 'only the opening scene has a title card');
    const frames = list(beats, `${at}.beats`, parseBeat);
    if (!frames.length) invalid(`${at}.beats`, 'expected at least one beat');
    if ((introduces === undefined) !== (short === undefined)) invalid(`${at}.${introduces === undefined ? 'short' : 'introduces'}`, '`introduces` and `short` come together');
    const brief = short === undefined ? undefined : list(short, `${at}.short`, parseBeat);
    if (brief && !brief.length) invalid(`${at}.short`, 'expected at least one beat');
    const every = [...frames, ...brief ?? []];
    const twin = every.findIndex((beat, i) => every.findIndex((other) => other.id === beat.id) !== i);
    if (twin >= 0) invalid(`${at}.${twin < frames.length ? `beats[${twin}]` : `short[${twin - frames.length}]`}.id`, `duplicate beat ${every[twin].id}`);
    if (card && frames[0].board) invalid(`${at}.beats[0].board`, 'a title card has no board');
    if (card && brief?.[0].board) invalid(`${at}.short[0].board`, 'a title card has no board');
    checkBubbles(frames, `${at}.beats`);
    if (brief) checkBubbles(brief, `${at}.short`);
    return {
      id: name, before: anchor,
      ...(title === undefined ? {} : { title: text(title, `${at}.title`) }),
      ...(card === undefined ? {} : { card: bool(card, `${at}.card`) }),
      ...(introduces === undefined ? {} : { introduces: text(introduces, `${at}.introduces`) }),
      beats: frames,
      ...(brief === undefined ? {} : { short: brief }),
    };
  });
}

/** @param {unknown} value @param {string} at @returns {Chapter} */
export function parseChapter(value, at) {
  const { id, title, intro, needs, track, levels, types, zones, scenes, layers, library } = object(value, at);
  if (typeof id === 'string') at = `${at} (${id})`;
  const jobs = list(levels, `${at}.levels`, parseLevel);
  if (!jobs.length) invalid(`${at}.levels`, 'expected at least one level');
  const entries = library === undefined ? undefined : list(library, `${at}.library`, parseLibraryEntry);
  const ids = new Set();
  for (const job of [...entries ?? [], ...jobs]) {
    if (ids.has(job.id)) invalid(`${at}.levels`, `duplicate level ${job.id}`);
    ids.add(job.id);
  }
  /** @type {ZoneConfigurations | undefined} */
  const containerZones = zones === undefined ? undefined : {};
  if (containerZones) {
    const z = object(zones, `${at}.zones`);
    for (const k of CONTAINER_KINDS) if (z[k] !== undefined) containerZones[k] = stringMap(z[k], `${at}.zones.${k}`);
  }
  return {
    id: text(id, `${at}.id`), title: text(title, `${at}.title`), intro: text(intro, `${at}.intro`),
    ...(needs === undefined ? {} : { needs: list(needs, `${at}.needs`, text) }),
    ...(track === undefined ? {} : { track: parseTrack(track, `${at}.track`) }),
    levels: jobs,
    ...(layers === undefined ? {} : { layers: bool(layers, `${at}.layers`) }),
    ...(types === undefined ? {} : { types: list(types, `${at}.types`, parseType) }),
    ...(entries === undefined ? {} : { library: entries }),
    ...(containerZones === undefined ? {} : { zones: containerZones }),
    ...(scenes === undefined ? {} : { scenes: parseScenes(scenes, `${at}.scenes`, jobs) }),
  };
}

/** Every beat of a scene, the short version's included. @param {Scene} scene @returns {Beat[]} */
export const allBeats = (scene) => [...scene.beats, ...scene.short ?? []];
