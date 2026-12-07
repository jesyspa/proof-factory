// Workshop colours in dark and light schemes.
export type Scheme = 'light' | 'dark';

export interface Palette {
  page: string; floor: string[]; edge: string; text: string; muted: string; band: string;
  plate: string; typePlate: string; ctor: string; ctorEdge: string; build: string; blue: string; self: string; selfEdge: string;
  lambda: string; lambdaEdge: string; pi: string; arm: string; match: string; sheet: string; fold: string;
  pipe: string; belt: string; type: string; pillFill: string; plugFill: string;
  open: string; bad: string; select: string;
  accent: string; // what an action will do
}

export const PALETTES: Record<Scheme, Palette> = {
  dark: {
    page: '#171e19', floor: ['#1c251f', '#2c3b32', '#3b4e42'], edge: '#a2beab', text: '#e9f1e7', muted: '#9fb3a6', band: '#33493d',
    plate: '#33453b', typePlate: '#2f4552', ctor: '#4a3f2a', ctorEdge: '#e6c17a', build: '#24394b', blue: '#8cbcf0', self: '#423b2a', selfEdge: '#d9bb82',
    lambda: '#36515a', lambdaEdge: '#9fc3cf', pi: '#293b4b', arm: '#bfaa82', match: '#d9b98c', sheet: '#183049', fold: '#244a6e',
    pipe: '#c3a8f5', belt: '#a3d9bd', type: '#f2a6cc', pillFill: '#23372c', plugFill: '#23372c',
    open: '#f2cb91', bad: '#ff8f7a', select: '#f2cb91', accent: '#6aa6ff',
  },
  light: {
    page: '#f4f6f2', floor: ['#e4ebe4', '#d3ddd4', '#c3d0c5'], edge: '#4d6b5a', text: '#18211b', muted: '#5b6f62', band: '#c9d8cd',
    plate: '#f7f9f6', typePlate: '#e6eef3', ctor: '#fbf1dc', ctorEdge: '#a87a1e', build: '#e3eef9', blue: '#2f6db0', self: '#f7efdc', selfEdge: '#9a7a35',
    lambda: '#d7e8ec', lambdaEdge: '#3f8191', pi: '#dce7f5', arm: '#8a6d3b', match: '#a07a3e', sheet: '#cfe0f6', fold: '#a9c6ec',
    pipe: '#7a4fc9', belt: '#2f8a5c', type: '#c2387a', pillFill: '#ffffff', plugFill: '#ffffff',
    open: '#e8a317', bad: '#c0392b', select: '#c77700', accent: '#1f6feb',
  },
};
