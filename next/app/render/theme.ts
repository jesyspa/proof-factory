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
    floor: ['#bdbcb4', '#cbcac2', '#d9d8d1'], grid: ['#b4b3ab', '#c2c1b9', '#d0cfc8'], cliff: ['#a19f96', '#8e8c83'], out: '#2b2e30', hole: '#1c1e20',
    wall: ['#8f9396', '#a3a7aa', '#75797c'], mach: ['#a4a8ab', '#b9bdbf', '#7f8387'], roof: ['#bfc3c5', '#d2d5d7'],
    plate: ['#35393c', '#efede6'], tag: ['#f4f2eb', '#232628', '#8f8d85'], stud: ['#8b8f93', '#f0eee7'],
    pipe: ['#8794a0', '#a8b3bc', '#6a7681'], belt: ['#4b4f52', '#6e7275', '#383b3e'], type: '#dbd6c6',
    build: '#cf8526', blue: '#3a72c2', blueHi: '#7fa6dd', err: '#d22f22', ok: '#3f8f4f',
    shadow: 'rgba(30,32,34,.22)', grey: '#9a9c9e', greyEdge: '#7c7e80', select: '#1f6feb', text: '#1d2022', textOn: '#f4f2eb',
  },
  dark: {
    floor: ['#2a2e31', '#34393c', '#3f4448'], grid: ['#272a2d', '#303538', '#3a3f43'], cliff: ['#23272a', '#1b1e21'], out: '#0c0e0f', hole: '#070809',
    wall: ['#4f555a', '#5f666b', '#3a3f43'], mach: ['#596066', '#6a7177', '#40464b'], roof: ['#6e757b', '#80878c'],
    plate: ['#15181a', '#ebe8df'], tag: ['#dcd8cb', '#191b1d', '#77746a'], stud: ['#3f454a', '#e3e0d6'],
    pipe: ['#7a8894', '#97a4af', '#5a6772'], belt: ['#1d2022', '#3d4245', '#141618'], type: '#ded8c6',
    build: '#e39b3d', blue: '#5b93e2', blueHi: '#8fb6ee', err: '#ff5a48', ok: '#62c27a',
    shadow: 'rgba(0,0,0,.38)', grey: '#45494c', greyEdge: '#5a5e61', select: '#6aa6ff', text: '#ebe8df', textOn: '#ebe8df',
  },
};
