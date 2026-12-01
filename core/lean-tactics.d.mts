import type { Core, Definition } from './checker.mjs';
import type { PrintOptions } from './lean.mjs';

export function printTacticDefinition(core: Core, name: string, options?: PrintOptions): string;
export function printTacticDraft(core: Core, draft: Definition, options?: PrintOptions): string;
