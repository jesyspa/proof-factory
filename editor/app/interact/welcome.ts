// The picture and words a new player reads before the first level. The board is
// built here, so that it draws before anything of the campaign loads.
import { Shift } from '../../level.ts';
import type { Palette } from '../canvas/theme.ts';
import { drawBoard } from '../scenes/draw.ts';
import { prose } from './dialog.ts';

const statement = '(s : Shape) : Shape', term = 'Shape.turn s';

export function welcomeHTML(palette: Palette) {
  const shift = new Shift({
    id: 'welcome', title: 'Welcome', intro: '', layers: false,
    types: [{ name: 'Shape', signature: ': Type', constructors: { arrow: ': Shape', turn: '(s : Shape) : Shape' } }],
    levels: [{ id: 'turn', title: 'Turn', kind: 'def', intro: '', statement, solution: term, allows: { constants: ['Shape.turn'] } }],
  });
  const { viewBox, markup } = drawBoard(shift, 0, { statement, term, values: { s: 'Shape.arrow' } }, palette, { small: { w: 220, h: 300 } });
  return `<svg class="scene-board" viewBox="${viewBox}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${markup}</svg>
    <div class="welcome-text">${prose('Proving with Pipes is a puzzle game about the ideas behind Lean, a programming language in which you can also write proofs and have them checked.\n\nIn each level, values arrive at the top of the board and one value is wanted at the bottom. You place blocks and connect them with pipes to produce it.\n\nYou start with shapes and colors.')}</div>`;
}
