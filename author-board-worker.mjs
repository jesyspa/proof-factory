// Draws one recorded board off the author server's thread, where it can be stopped.
import { parentPort, workerData } from 'node:worker_threads';
import { recordedSvg } from './editor/board-svg.ts';

const { anchor, shift, record, scheme } = workerData;
parentPort.postMessage(recordedSvg(anchor, shift, JSON.parse(record), scheme));
