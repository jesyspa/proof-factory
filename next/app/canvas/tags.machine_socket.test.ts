import test from 'node:test';
import { checkShard } from './tags.check.ts';

test('every port tag of machine_socket has the job-port shape and lies flush on its edge', () => checkShard('machine_socket'));
