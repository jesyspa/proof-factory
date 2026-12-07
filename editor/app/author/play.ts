// Play scene: the game's own player on the draft the editor left behind.
import { parseChapter } from '../../../campaign/schema.mjs';
import { Shift } from '../../level.ts';
import { PALETTES } from '../canvas/theme.ts';
import { setupScenes } from '../scenes/player.ts';
import { scheme } from './dom.ts';

const { chapter, scene } = JSON.parse(sessionStorage.getItem('play')!);
const shift = new Shift(parseChapter(chapter, chapter.id));
const play = setupScenes(document.querySelector('dialog')!, () => PALETTES[scheme()]);
await play(shift, 1, shift.chapter.scenes!.find((s) => s.id === scene)!, 'Close');
close();
