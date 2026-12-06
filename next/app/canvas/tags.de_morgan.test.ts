import test from 'node:test';
import { checkShard } from './tags.check.ts';

test('every port tag of de_morgan has the job-port shape and lies flush on its edge', () => checkShard('de_morgan'));
