// Workshop colors in dark and light schemes.
export type Scheme = 'light' | 'dark';

export interface Palette {
  page: string; floor: string[]; edge: string; text: string; muted: string; band: string;
  plate: string; typePlate: string; ctor: string; ctorEdge: string; build: string; blue: string; self: string; selfEdge: string;
  lambda: string; lambdaEdge: string; pi: string; arm: string; match: string; sheet: string; fold: string;
  pipe: string; belt: string; type: string; pillFill: string; plugFill: string;
  open: string; bad: string; select: string;
  accent: string; // what an action will do
  good: string; // a right result
}

export const PALETTES: Record<Scheme, Palette> = {
  dark: {
    page: '#171e19', floor: ['#1c251f', '#2c3b32', '#3b4e42'], edge: '#a2beab', text: '#e9f1e7', muted: '#9fb3a6', band: '#33493d',
    plate: '#33453b', typePlate: '#2f4552', ctor: '#41403a', ctorEdge: '#cdc6b6', build: '#24394b', blue: '#8cbcf0', self: '#3d3c37', selfEdge: '#bfb8a8',
    lambda: '#36515a', lambdaEdge: '#9fc3cf', pi: '#293b4b', arm: '#b0a999', match: '#c4bdad', sheet: '#183049', fold: '#244a6e',
    pipe: '#c3a8f5', belt: '#a3d9bd', type: '#f2a6cc', pillFill: '#23372c', plugFill: '#23372c',
    open: '#f2cb91', bad: '#ff8f7a', select: '#6aa6ff', accent: '#6aa6ff', good: '#62c27a',
  },
  light: {
    page: '#f4f6f2', floor: ['#e4ebe4', '#d3ddd4', '#c3d0c5'], edge: '#4d6b5a', text: '#18211b', muted: '#5b6f62', band: '#c9d8cd',
    plate: '#f7f9f6', typePlate: '#e6eef3', ctor: '#f2efe8', ctorEdge: '#7a7264', build: '#e3eef9', blue: '#2f6db0', self: '#efede6', selfEdge: '#6f695d',
    lambda: '#d7e8ec', lambdaEdge: '#3f8191', pi: '#dce7f5', arm: '#756d5f', match: '#857d6e', sheet: '#cfe0f6', fold: '#a9c6ec',
    pipe: '#7a4fc9', belt: '#2f8a5c', type: '#c2387a', pillFill: '#ffffff', plugFill: '#ffffff',
    open: '#e8a317', bad: '#c0392b', select: '#1f6feb', accent: '#1f6feb', good: '#2f7d43',
  },
};
