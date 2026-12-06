import test from 'node:test';
import { checkShard } from './tags.check.ts';

test('every port tag of pred_succ has the job-port shape and lies flush on its edge', () => checkShard('pred_succ'));
