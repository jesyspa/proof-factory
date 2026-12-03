// Cold surfaces frame warm value carriers. Open mouths get the strongest
// yellow accent, and floor joints stay close to the tone of each deck.
export type Scheme = 'light' | 'dark';

export interface Palette {
  floor: string[]; grid: string[]; cliff: string[]; out: string; hole: string;
  wall: string[]; mach: string[]; roof: string[]; plate: string[]; tag: string[]; stud: string[];
  pipe: string[]; belt: string[]; type: string;
  build: string; blue: string; blueHi: string; open: string; err: string; ok: string;
  shadow: string; post: string[]; select: string; text: string; textOn: string;
}

export const PALETTES: Record<Scheme, Palette> = {
  light: {
    floor: ['#c0c9ce', '#cbd4d8', '#d5dde0'], grid: ['#b4bfc5', '#bfcbcf', '#c9d3d7'], cliff: ['#a9b4ba', '#9aa7ad'], out: '#191d22', hole: '#101820',
    wall: ['#5d646f', '#98a0ab', '#3a3f48'], mach: ['#7fa3c4', '#cfe2f0', '#43617f'], roof: ['#97b6d2', '#cfe2f0'],
    plate: ['#26384b', '#efede6'], tag: ['#e5edf1', '#191d22', '#98a0ab'], stud: ['#43617f', '#f0eee7'],
    pipe: ['#f2a233', '#ffd081', '#8a4f10'], belt: ['#a8431f', '#bc5930', '#6f2c15'], type: '#90601d',
    build: '#b9b08c', blue: '#3a72c2', blueHi: '#7fa6dd', open: '#ffe23d', err: '#ad1830', ok: '#3f8f4f',
    shadow: 'rgba(16,24,32,.20)', post: ['#697d90', '#98a0ab'], select: '#1f6feb', text: '#191d22', textOn: '#f4f2eb',
  },
  dark: {
    floor: ['#3d4851', '#46525b', '#4f5b65'], grid: ['#333d45', '#3c4750', '#45515a'], cliff: ['#36414a', '#303a43'], out: '#111820', hole: '#090e13',
    wall: ['#4d5f82', '#8d9fbf', '#2f3c58'], mach: ['#356b65', '#72b0a5', '#1d403d'], roof: ['#47847b', '#9accc1'],
    plate: ['#142c2b', '#ebe8df'], tag: ['#252f38', '#dae7ed', '#657992'], stud: ['#1d403d', '#e3e0d6'],
    pipe: ['#e0652f', '#ed8c61', '#7a2c10'], belt: ['#ad4b2b', '#c1623e', '#6e2a1a'], type: '#ffb27a',
    build: '#b9b08c', blue: '#5b93e2', blueHi: '#8fb6ee', open: '#ffe23d', err: '#ff6578', ok: '#62c27a',
    shadow: 'rgba(0,0,0,.32)', post: ['#526580', '#8294ad'], select: '#6aa6ff', text: '#ebe8df', textOn: '#ebe8df',
  },
};
