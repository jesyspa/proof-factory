import test from 'node:test';
import { checkShard } from './tags.check.ts';

test('every port tag of add_assoc has the job-port shape and lies flush on its edge', () => checkShard('add_assoc'));
