// Palettes. Colour is scarce: everything is grey except Build (amber),
// blueprints (blue) and errors (red). Higher decks are lighter.
export type Scheme = 'light' | 'dark';

export interface Palette {
  floor: string[]; grid: string[]; out: string; hole: string;
  wall: string[]; mach: string[]; plate: string[]; tag: string[];
  pipe: string[]; belt: string[]; type: string;
  build: string; blue: string; blueHi: string; err: string; ok: string;
  shadow: string; grey: string; select: string; text: string; textOn: string;
}

export const PALETTES: Record<Scheme, Palette> = {
  light: {
    floor: ['#bdbcb4', '#cbcac2', '#d9d8d1'], grid: ['#b4b3ab', '#c2c1b9', '#d0cfc8'], out: '#2b2e30', hole: '#1c1e20',
    wall: ['#8f9396', '#a3a7aa', '#75797c'], mach: ['#a4a8ab', '#b9bdbf', '#7f8387'],
    plate: ['#35393c', '#efede6'], tag: ['#f4f2eb', '#232628', '#8f8d85'],
    pipe: ['#6a7e91', '#8794a0', '#a8b3bc'], belt: ['#4b4f52', '#6e7275', '#383b3e'], type: '#4a4f53',
    build: '#cf8526', blue: '#3a72c2', blueHi: '#7fa6dd', err: '#d22f22', ok: '#3f8f4f',
    shadow: 'rgba(30,32,34,.28)', grey: '#9a9c9e', select: '#1f6feb', text: '#1d2022', textOn: '#f4f2eb',
  },
  dark: {
    floor: ['#2a2e31', '#34393c', '#3f4448'], grid: ['#272a2d', '#303538', '#3a3f43'], out: '#0c0e0f', hole: '#070809',
    wall: ['#4f555a', '#5f666b', '#3a3f43'], mach: ['#596066', '#6a7177', '#40464b'],
    plate: ['#15181a', '#ebe8df'], tag: ['#dcd8cb', '#191b1d', '#77746a'],
    pipe: ['#8aa0b4', '#97a4af', '#5a6772'], belt: ['#9aa1a6', '#3d4245', '#141618'], type: '#b9bec2',
    build: '#e39b3d', blue: '#5b93e2', blueHi: '#8fb6ee', err: '#ff5a48', ok: '#62c27a',
    shadow: 'rgba(0,0,0,.45)', grey: '#4a4e51', select: '#6aa6ff', text: '#ebe8df', textOn: '#ebe8df',
  },
};
