import test from 'node:test';
import { checkShard } from './tags.check.ts';

test('every port tag of match_and has the job-port shape and lies flush on its edge', () => checkShard('match_and'));
