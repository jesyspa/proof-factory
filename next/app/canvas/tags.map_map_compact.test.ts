import test from 'node:test';
import { checkShard } from './tags.check.ts';

test('long port tags of map_map are compacted and keep their full types', () => checkShard('map_map', 'compact'));
