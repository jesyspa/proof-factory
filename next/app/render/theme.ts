// Palettes of art kit A2. Colour is scarce: everything is grey except Build
// (amber), blueprints (blue) and errors (red). Higher decks are lighter, and
// pipes (proofs) are a little cooler than belts (data).
export type Scheme = 'light' | 'dark';

export interface Palette {
  floor: string[]; grid: string[]; cliff: string[]; out: string; hole: string;
  wall: string[]; mach: string[]; roof: string[]; plate: string[]; tag: string[]; stud: string[];
  pipe: string[]; belt: string[]; type: string;
  build: string; blue: string; blueHi: string; err: string; ok: string;
  shadow: string; grey: string; greyEdge: string; select: string; text: string; textOn: string;
}

export const PALETTES: Record<Scheme, Palette> = {
  light: {
    floor: ['#d3cfc5', '#dfdbd1', '#e9e5db'], grid: ['#c5c2b9', '#d1cec6', '#dcd8ce'], cliff: ['#96938a', '#817f77'], out: '#2b2e30', hole: '#1c1e20',
    wall: ['#717a80', '#869096', '#586168'], mach: ['#a0adb5', '#c0cad1', '#77858e'], roof: ['#b5c0c7', '#c7d0d5'],
    plate: ['#35393c', '#efede6'], tag: ['#f4f2eb', '#232628', '#8f8d85'], stud: ['#8b8f93', '#f0eee7'],
    pipe: ['#8794a0', '#a8b3bc', '#6a7681'], belt: ['#4b4f52', '#6e7275', '#383b3e'], type: '#dbd6c6',
    build: '#cf8526', blue: '#547396', blueHi: '#7490ad', err: '#d22f22', ok: '#3f8f4f',
    shadow: 'rgba(30,32,34,.22)', grey: '#9a9c9e', greyEdge: '#7c7e80', select: '#34393e', text: '#1d2022', textOn: '#f4f2eb',
  },
  dark: {
    floor: ['#484743', '#514f49', '#5a5850'], grid: ['#403f3b', '#494742', '#514f49'], cliff: ['#383733', '#2c2b28'], out: '#0c0e0f', hole: '#070809',
    wall: ['#292f34', '#434c53', '#1f2529'], mach: ['#3b454d', '#596872', '#292f35'], roof: ['#444c53', '#68737c'],
    plate: ['#15181a', '#ebe8df'], tag: ['#dcd8cb', '#191b1d', '#77746a'], stud: ['#3f454a', '#e3e0d6'],
    pipe: ['#7a8894', '#97a4af', '#5a6772'], belt: ['#1d2022', '#3d4245', '#141618'], type: '#ded8c6',
    build: '#e39b3d', blue: '#314b69', blueHi: '#486688', err: '#ff5a48', ok: '#62c27a',
    shadow: 'rgba(0,0,0,.38)', grey: '#45494c', greyEdge: '#5a5e61', select: '#d9d8d2', text: '#ebe8df', textOn: '#ebe8df',
  },
};
