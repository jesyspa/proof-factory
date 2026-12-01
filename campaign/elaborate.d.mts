// Types for elaborate.mjs, for the TypeScript code in next/.
import type { Core } from '../core/checker.mjs';
import type { Hole, Term, Var } from '../core/terms.mjs';

export interface DeclaredType {
  name: string; signature: string; constructors?: Record<string, string>; fields?: Record<string, string>;
}
export interface Dock { v: Var; name: string; type: Term }
export interface LevelTerms { name: string; docks: Dock[]; resultType: Term; body: Term }
export interface Level {
  id: string; title: string; kind: 'theorem' | 'def'; statement: string; solution: string;
  allows: { constants: string[]; match?: boolean; self?: boolean; build?: boolean; lambda?: boolean; pi?: boolean; blueprint?: boolean; numerals?: boolean; map?: boolean; bind?: boolean };
  noInfer?: string[];
}
export interface Chapter {
  id: string; title: string; types?: DeclaredType[]; levels: Level[];
  zones?: Partial<Record<'map' | 'bind', Record<string, string>>>;
}

export function hole(): Hole;
export function isHole(t: Term): t is Hole;
export function declareTypes(core: Core, types?: DeclaredType[]): void;
export function elaborateChapter(chapter: Chapter, core: Core): LevelTerms[];
