import type { Core, Definition } from '../core/checker.mjs';

export function behaviorVerdict(chapter: string, job: string, core: Core, name: string, reference: Definition | null):
  'not-tested' | 'passed' | 'failed';
