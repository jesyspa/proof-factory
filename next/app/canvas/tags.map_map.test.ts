import test from 'node:test';
import { checkShard } from './tags.check.ts';

test('every port tag of map_map has the job-port shape and lies flush on its edge', () => checkShard('map_map'));
