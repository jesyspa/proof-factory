import test from 'node:test';
import { checkShard } from './tags.check.ts';

test('every port tag of forall_chain has the job-port shape and lies flush on its edge', () => checkShard('forall_chain'));
