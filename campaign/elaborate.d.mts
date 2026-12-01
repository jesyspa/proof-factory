// Types for elaborate.mjs, for the TypeScript code in next/.
import type { Core } from '../core/checker.mjs';
import type { Hole, Term, Var } from '../core/terms.mjs';
import type { Chapter, DeclaredType, Level } from '../next/campaign-data.ts';

export interface Dock { v: Var; name: string; type: Term }
export interface LevelTerms { name: string; docks: Dock[]; resultType: Term; body: Term }

export function hole(): Hole;
export function isHole(t: Term): t is Hole;
export function declareTypes(core: Core, types?: DeclaredType[]): void;
export function elaborateChapter(chapter: Pick<Chapter, 'id' | 'types'> & {
  levels: Pick<Level, 'id' | 'statement' | 'solution'>[];
}, core: Core): LevelTerms[];
