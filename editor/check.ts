// Whether a shift file is one the tests accept: what the campaign editor shows
// while a job is edited and what the author server checks before it writes.
import { paletteShapeProblems, paletteUseProblems, writingProblems } from '../campaign/lints.mjs';
import type { Problem } from '../campaign/lints.mjs';
import { parseChapter } from '../campaign/schema.mjs';
import { Shift } from './level.ts';

// Why the reference solution does not complete job i, or null when it does.
function solutionError(shift: Shift, i: number): string | null {
  const result = shift.check(i, shift.machine(i, { solution: true }));
  if (shift.solved(i, result)) return null;
  const { analysis, verdict } = result.machines.at(-1)!;
  return analysis.errors[0]?.message ?? (verdict.errors.length ? 'the solution has errors' : 'the solution does not complete the level');
}

// Throws, naming the field, when the shift does not load. Otherwise returns what
// the tests would reject. `job` limits the type-checking to one job.
export function checkShift(value: unknown, name: string, { vocabulary = true, job }: { vocabulary?: boolean; job?: string } = {}): Problem[] {
  const chapter = parseChapter(value, name);
  const shift = new Shift(chapter);
  shift.validate();
  const solutions = chapter.levels.flatMap(({ id }, i) => {
    if (job !== undefined && id !== job) return [];
    let message: string | null;
    try { message = solutionError(shift, i); } catch (error) { message = (error as Error).message; }
    return message === null ? [] : [{ job: id, field: 'solution', code: 'solution', message }];
  });
  return [
    ...solutions, ...writingProblems(chapter, { vocabulary, names: vocabulary && name.startsWith('draft/') }),
    ...chapter.levels.flatMap(paletteShapeProblems), ...paletteUseProblems(chapter, chapter.zones && shift.zones),
  ];
}
