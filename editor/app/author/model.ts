// The author tool's edits to a shift file as authored: the tree's rows in play
// order, moving a row, and setting a job's field.
import type { Chapter, Level, Scene } from '../../../campaign/schema.mjs';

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

const order = ['id', 'title', 'star', 'intro', 'kind', 'statement', 'allows', 'noInfer', 'highlights', 'startingBlocks', 'start', 'solution', 'outro', 'leanNote'];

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
