// The author tool's edits to a shift file as authored: the tree's rows in play
// order; moving, adding, deleting and renaming; and setting a job's field.
import { namedInCode } from '../../../campaign/behavior.mjs';
import type { Chapter, Level, Scene, SceneBoard } from '../../../campaign/schema.mjs';

export type Row = { kind: 'job' | 'scene'; id: string; title: string; number?: number } | { kind: 'end' };

export function rows({ levels, scenes = [] }: Chapter): Row[] {
  const before = (anchor: string): Row[] => scenes.filter((s) => s.before === anchor)
    .map((s) => ({ kind: 'scene', id: s.id, title: s.title ?? 'opening' }));
  const end = before('end');
  return [
    ...levels.flatMap((job, i): Row[] => [...before(job.id), { kind: 'job', id: job.id, title: job.title, number: i + 1 }]),
    ...(end.length || !scenes.length ? end : [{ kind: 'end' } as const]),
  ];
}

// Moves a job or scene onto another row of its shift, in place. A job takes the
// target job's position and keeps the scene before it; a scene moves to before
// the target job. Returns why not, or null.
export function move(chapter: Chapter, from: Row, to: Row): string | null {
  if (from.kind === 'end') return 'Nothing to move';
  const anchorOf = (row: Row) => row.kind === 'end' ? 'end'
    : row.kind === 'job' ? row.id : chapter.scenes!.find((s) => s.id === row.id)!.before;
  const target = anchorOf(to);
  if (from.kind === 'scene') {
    const scene = chapter.scenes!.find((s) => s.id === from.id)!;
    if (scene.before !== target && chapter.scenes!.some((s: Scene) => s.before === target)) return 'That job already has a scene before it';
    scene.before = target;
    return null;
  }
  const { levels } = chapter;
  const i = levels.findIndex((l) => l.id === from.id);
  const j = target === 'end' ? levels.length - 1 : levels.findIndex((l) => l.id === target);
  levels.splice(j, 0, ...levels.splice(i, 1));
  return null;
}

const order = ['id', 'formerIds', 'title', 'star', 'intro', 'kind', 'statement', 'allows', 'noInfer', 'highlights', 'startingBlocks', 'start', 'solution', 'outro', 'leanNote'];

// A list with `name` added, or removed if it has it; undefined when left empty.
export function toggled(names: string[] = [], name: string) {
  const next = names.includes(name) ? names.filter((n) => n !== name) : [...names, name];
  return next.length ? next : undefined;
}

// Sets or, with undefined, removes a field. A new field goes where the files
// usually have it, so the diff stays at that line.
export const setField = (job: Level, key: keyof Level, value: unknown) => setKey(job, key, value, order);

export function setKey(target: object, key: string, value: unknown, order: string[]) {
  const record = target as Record<string, unknown>;
  if (value === undefined) { delete record[key]; return; }
  if (key in record) { record[key] = value; return; }
  const entries = Object.entries(record);
  const at = entries.findIndex(([k]) => order.indexOf(k) > order.indexOf(key));
  entries.splice(at < 0 ? entries.length : at, 0, [key, value]);
  for (const k of Object.keys(record)) delete record[k];
  Object.assign(record, Object.fromEntries(entries));
}

const unused = (taken: { id: string; formerIds?: string[] }[], stem: string) => {
  let id = stem;
  for (let n = 2; taken.some((item) => item.id === id || item.formerIds?.includes(id)); n++) id = `${stem}_${n}`;
  return id;
};

// A solvable job after job `after`, or at the end.
export function addJob(chapter: Chapter, after?: string): Level {
  const job: Level = {
    id: unused(chapter.levels, 'new_job'), title: 'New job', kind: 'theorem', statement: '(p : Prop) (hp : p) : p',
    allows: { constants: [], match: false, self: false, blueprint: false, build: false, lambda: false }, solution: 'hp',
  };
  const i = chapter.levels.findIndex((l) => l.id === after);
  chapter.levels.splice(i < 0 ? chapter.levels.length : i + 1, 0, job);
  return job;
}

export function addScene(chapter: Chapter, before: string): Scene | string {
  const scenes = chapter.scenes ??= [];
  if (scenes.some((s) => s.before === before)) return 'That job already has a scene before it';
  const scene: Scene = { id: unused(scenes, 'new_scene'), before, title: 'New scene', beats: [{ id: 'b1', text: 'New beat.' }] };
  const position = (anchor: string) => anchor === 'end' ? chapter.levels.length : chapter.levels.findIndex((l) => l.id === anchor);
  const i = scenes.findIndex((s) => position(s.before) > position(before));
  scenes.splice(i < 0 ? scenes.length : i, 0, scene);
  return scene;
}

const coded = (chapter: Chapter, id: string) => namedInCode(chapter.id, id) ? 'campaign/behavior.mjs names this job; change the code first' : null;

// The scene before a deleted job moves to the next one. Jobs that use the
// deleted one are left for the checks to report. Returns why not, or null.
export function deleteJob(chapter: Chapter, id: string): string | null {
  const { levels, scenes = [] } = chapter;
  if (levels.length === 1) return 'A shift needs a job';
  const i = levels.findIndex((l) => l.id === id);
  const scene = scenes.find((s) => s.before === id);
  const next = levels[i + 1]?.id ?? 'end';
  if (scene && scenes.some((s) => s.before === next)) return 'Move or delete the scene before it first';
  const refusal = coded(chapter, id);
  if (refusal) return refusal;
  if (scene) scene.before = next;
  levels.splice(i, 1);
  return null;
}

export function deleteScene(chapter: Chapter, id: string) {
  const scenes = chapter.scenes!.filter((s) => s.id !== id);
  if (scenes.length) chapter.scenes = scenes;
  else delete chapter.scenes;
}

// Records the id a job or scene gives up, under which players have progress.
// The editor's placeholder ids are not worth keeping.
function rename(target: Level | Scene, to: string, order: string[]) {
  const former = [...target.formerIds ?? [], target.id].filter((id) => id !== to && !/^new_(job|scene)(_\d+)?$/.test(id));
  target.id = to;
  setKey(target, 'formerIds', former.length ? former : undefined, order);
}
const reserved = (items: { id: string; formerIds?: string[] }[], from: string, to: string) =>
  items.some((item) => item.id !== from && item.formerIds?.includes(to));

export function renameScene(chapter: Chapter, from: string, to: string): string | null {
  if (!/^[\w-]+$/.test(to)) return 'An id has letters, digits, _ and -';
  if (chapter.scenes!.some((s) => s.id === to)) return `There is already a scene ${to}`;
  if (reserved(chapter.scenes!, from, to)) return `${to} is a former id of another scene`;
  rename(chapter.scenes!.find((s) => s.id === from)!, to, ['id', 'formerIds', 'before', 'title', 'card', 'beats']);
  return null;
}

type Texts = [object, string][];
const jobTexts = (job: Level): Texts => [
  [job, 'statement'], [job, 'solution'], typeof job.start === 'object' ? [job.start, 'detached'] : [job, 'start'],
];
const boardTexts = (board: SceneBoard): Texts => [
  [board, 'statement'], typeof board.term === 'object' ? [board.term, 'detached'] : [board, 'term'],
];

// Renames a job and what refers to it: scene anchors, container zones, and in
// the job itself and everything after it, palettes, terms and `quoted` names in
// prose. Returns why not, or null.
export function renameJob(chapter: Chapter, from: string, to: string): string | null {
  if (!/^[A-Za-z_][\w']*$/.test(to)) return 'A job id is a name: letters, digits and _';
  const { levels, scenes = [] } = chapter;
  if (levels.some((l) => l.id === to)) return `There is already a job ${to}`;
  if (reserved(levels, from, to)) return `${to} is a former id of another job`;
  const refusal = coded(chapter, from);
  if (refusal) return refusal;
  const i = levels.findIndex((l) => l.id === from);
  const later = levels.slice(i);
  const after = scenes.filter((s) => s.before === 'end' || levels.findIndex((l) => l.id === s.before) > i);
  const boards = after.flatMap((s) => s.beats.flatMap((b) => b.board ? [b.board] : []));
  const terms = [...later.flatMap(jobTexts), ...boards.flatMap(boardTexts)];
  const word = (name: string) => new RegExp(String.raw`(?<![\p{L}\p{N}_'.])${name}(?![\p{L}\p{N}_'])`, 'gu');
  const read = ([target, key]: Texts[number]) => (target as Record<string, string | undefined>)[key];
  // Rewriting into a name the terms already use would capture it.
  if (terms.some((t) => word(to).test(read(t) ?? ''))) return `The shift's terms already use the name ${to}`;
  const rewrite = (list: Texts, change: (text: string) => string) => {
    for (const [target, key] of list) {
      const text = read([target, key]);
      if (text !== undefined) (target as Record<string, string>)[key] = change(text);
    }
  };
  const names = (list: string[] | undefined) => list?.forEach((name, k) => { if (name === from) list[k] = to; });
  rewrite(terms, (text) => text.replace(word(from), to));
  rewrite([
    ...later.flatMap((job): Texts => [[job, 'intro'], [job, 'outro'], [job, 'leanNote']]),
    ...after.flatMap((s) => s.beats.map((b): Texts[number] => [b, 'text'])),
  ], (text) => text.replace(/`[^`]*`/g, (quoted) => quoted.replace(word(from), to)));
  for (const job of later) {
    names(job.allows.constants);
    names(job.highlights);
    job.noInfer?.forEach((entry, k) => { if (entry.startsWith(`${from} `)) job.noInfer![k] = `${to}${entry.slice(from.length)}`; });
    for (const block of job.startingBlocks ?? []) if (block.kind === 'const' && block.name === from) block.name = to;
  }
  for (const board of boards) { names(board.focus); names(board.open); }
  for (const zone of Object.values(chapter.zones ?? {})) {
    const entries = zone as Record<string, string>;
    for (const [family, name] of Object.entries(entries)) if (name === from) entries[family] = to;
  }
  for (const scene of scenes) if (scene.before === from) scene.before = to;
  rename(levels[i], to, order);
  return null;
}

// Remembers which job and scene has which id, to tell the server at the next
// save what was renamed and what deleted.
export function identities(chapter: Chapter) {
  const jobs = chapter.levels.map((job) => [job, job.id] as const);
  const scenes = (chapter.scenes ?? []).map((scene) => [scene, scene.id] as const);
  const was = <T extends { id: string }>(known: (readonly [T, string])[], now: T[]) =>
    Object.fromEntries(known.map(([item, id]) => [id, now.includes(item) ? item.id : null]));
  return () => ({ job: was(jobs, chapter.levels), scene: was(scenes, chapter.scenes ?? []) });
}
