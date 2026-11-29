// Small floors that each show one element of the visual language. The
// specimen page (specimen.html) draws them through the real scene and
// themes, and connections.test.mjs checks their geometry.
//
// A specimen is { id, title, note, view?, workspace }. view overrides the
// default view (focus 0, one level, scale 1).
import { analyzeWorkspace } from './analyze.mjs';
import * as model from './model.mjs';

// A one-floor workspace. setup(f) places nodes through the helpers below and
// may call f.arms() to give each Match its arms.
function floor(name, { w = 360, h = 260, docks = [] } = {}, setup) {
  const ws = model.emptyWorkspace();
  const fl = model.addFloor(ws, name);
  const root = fl.nodes[0];
  Object.assign(root, { w, h, resultX: w / 2 });
  const dock = (zone, dname, x) => model.addDock(fl, zone.id, dname, x);
  for (const [dname, x] of docks) dock(root, dname, x);
  const place = (template, x, y, level = 0) => model.placeNode(fl, typeof template === 'string' ? { kind: 'const', name: template } : template, x, y, level);
  const wire = (from, fromPort, to, toPort) => {
    const w = model.addWire(fl, { node: from.id, port: fromPort }, { node: to.id, port: toPort });
    if (typeof w === 'string') throw new Error(`${name}: ${w}`);
    return w;
  };
  const arms = () => {
    model.syncArms(fl, analyzeWorkspace(ws).floors[0].matches);
    return Object.fromEntries(fl.nodes.filter((n) => n.kind === 'arm').map((a) => [a.ctor.split('.').pop(), a]));
  };
  const d = (zone, i = 0) => `dock:${zone.docks[i].id}`;
  const t = (zone, i = 0) => `type:${zone.docks[i].id}`;
  // A Π type from `from` to `to` (constant names or a sort), at (x, y) on level 1.
  const arrow = (x, y, from, to) => {
    const p = place({ kind: 'pi' }, x, y, 1);
    Object.assign(p, { w: 150, h: 120, resultX: 75 });
    model.addDock(fl, p.id, 'x', 75);
    wire(place(from, x + 400, y, 1), 'out', p, t(p));
    wire(place(to, x + 500, y, 1), 'out', p, 'result');
    return p;
  };
  setup({ fl, root, dock, place, wire, arms, d, t, arrow });
  return ws;
}

export const specimens = [
  {
    id: 'match',
    title: 'Match',
    note: 'The scrutinee feeds the dispatch band, which feeds each arm; each arm\'s result feeds the collect band, which feeds the result.',
    workspace: floor('pred', { w: 560, h: 450, docks: [['n', 280]] }, ({ root, place, wire, arms, d, t }) => {
      wire(place('Nat', 40, 76, 1), 'out', root, t(root));
      wire(place('Nat', 140, 76, 1), 'out', root, 'resultType');
      const m = place({ kind: 'match' }, 40, 160);
      m.w = 500; m.h = 280;
      wire(root, d(root), m, 'scrutinee');
      wire(m, 'out', root, 'result');
      const { zero, succ } = arms();
      wire(place('Nat.zero', zero.x + 70, zero.y + 70), 'out', zero, 'result');
      wire(succ, d(succ), succ, 'result');
    }),
  },
  {
    id: 'blueprint',
    title: 'Blueprint and outlet',
    note: 'A blueprint λ zone is sealed by an extra wall; its value leaves through the outlet in that wall. A blueprinted block sits in a tight box, with its abstracted input capped.',
    workspace: floor('twice', { w: 560, h: 360 }, ({ fl, root, place, wire, d, arrow }) => {
      wire(arrow(60, -200, 'Nat', 'Nat'), 'out', root, 'resultType');
      const bp = place({ kind: 'lambda', blueprint: true }, 60, 130);
      bp.w = 200; bp.h = 150;
      model.addDock(fl, bp.id, 'x', 100);
      const s = place('Nat.succ', bp.x + 40, bp.y + 70);
      wire(bp, d(bp), s, 'arg:0');
      wire(s, 'out', bp, 'result');
      const s2 = place('Nat.succ', 330, 170);
      model.toggleBlueprint(fl, s2.id, analyzeWorkspace({ version: model.VERSION, floors: [fl] }).floors[0].sockets[s2.id]);
      wire(bp, 'out', root, 'result');
    }),
  },
  {
    id: 'build',
    title: 'Build',
    note: 'A function wire plugs into the slot on Build\'s left side; the other sockets come from its type.',
    workspace: floor('apply', { w: 420, h: 260, docks: [['f', 120], ['n', 300]] }, ({ fl, root, place, wire, d, t, arrow }) => {
      wire(arrow(60, -200, 'Nat', 'Nat'), 'out', root, t(root, 0));
      wire(place('Nat', 330, 76, 1), 'out', root, 'resultType');
      wire(place('Nat', 230, 76, 1), 'out', root, t(root, 1));
      const b = model.build(fl, root.id, d(root, 0), 160, 130, 0, root.id);
      wire(root, d(root, 1), b, 'arg:0');
      wire(b, 'out', root, 'result');
    }),
  },
  {
    id: 'scope',
    title: 'Parameters and captured values',
    note: 'The λ zone\'s parameter x enters through its header; the floor\'s n is captured and enters through a gate in the side wall.',
    workspace: floor('isN', { w: 460, h: 350, docks: [['n', 100]] }, ({ fl, root, place, wire, d, t, arrow }) => {
      wire(arrow(60, -200, 'Nat', { kind: 'sort', sort: 0 }), 'out', root, 'resultType');
      wire(place('Nat', 200, 76, 1), 'out', root, t(root));
      const l = place({ kind: 'lambda', blueprint: true }, 160, 130);
      l.w = 240; l.h = 160;
      model.addDock(fl, l.id, 'x', 160);
      const eq = place('Eq', l.x + 50, l.y + 76);
      wire(root, d(root), eq, 'arg:1');
      wire(l, d(l), eq, 'arg:2');
      wire(eq, 'out', l, 'result');
      wire(l, 'out', root, 'result');
    }),
  },
  {
    id: 'self',
    title: 'Self',
    note: 'The recursive call is a miniature of the floor it belongs to.',
    workspace: floor('count', { w: 600, h: 470, docks: [['n', 300]] }, ({ root, place, wire, arms, d, t }) => {
      wire(place('Nat', 40, 76, 1), 'out', root, t(root));
      wire(place('Nat', 140, 76, 1), 'out', root, 'resultType');
      const m = place({ kind: 'match' }, 40, 160);
      m.w = 540; m.h = 300;
      wire(root, d(root), m, 'scrutinee');
      wire(m, 'out', root, 'result');
      const { zero, succ } = arms();
      succ.w = 260;
      wire(place('Nat.zero', zero.x + 70, zero.y + 70), 'out', zero, 'result');
      const self = place({ kind: 'self' }, succ.x + 30, succ.y + 60);
      const s = place('Nat.succ', succ.x + 120, succ.y + 120);
      wire(succ, d(succ), self, 'arg:0');
      wire(self, 'out', s, 'arg:0');
      wire(s, 'out', succ, 'result');
    }),
  },
  ...[1, 1.25].map((scale) => {
    const workspace = floor('refl', { w: 340, h: 240, docks: [['n', 170]] }, ({ root, place, wire, d, t }) => {
      const eq = place('Eq', 60, -120, 1);
      wire(root, d(root), eq, 'arg:1');
      wire(root, d(root), eq, 'arg:2');
      wire(eq, 'out', root, 'resultType');
      wire(place('Nat', 40, 76, 1), 'out', root, t(root));
      const r = place('Eq.refl', 110, 120);
      wire(r, 'out', root, 'result');
    });
    const open = scale > 1;
    const refl = workspace.floors[0].nodes.find((n) => n.name === 'Eq.refl');
    return {
      id: `forced-${scale}`,
      title: open ? 'Forced connections, block opened' : 'Forced connections, block closed',
      note: open ? 'An opened block shows the filled-in inputs and their values.' : 'Inputs the checker fills in are hidden.',
      view: open ? { scale, focus: 1, open: new Set([refl.id]) } : {},
      workspace,
    };
  }),
  {
    id: 'blocks',
    title: 'Kinds of block',
    note: 'A type, a sort, a constructor, a constant, Self and Build each have their own silhouette.',
    workspace: floor('kinds', { w: 700, h: 700, docks: [['f', 240], ['n', 460]] }, ({ fl, root, place, wire, arms, d, t, arrow }) => {
      wire(arrow(60, -200, 'Nat', 'Nat'), 'out', root, t(root, 0));
      const nat = place('Nat', 40, 80, 1);
      wire(nat, 'out', root, t(root, 1));
      wire(nat, 'out', root, 'resultType');
      place('Nat', 60, 590);
      place({ kind: 'sort', sort: 0 }, 160, 590);
      const m = place({ kind: 'match' }, 40, 160);
      m.w = 640; m.h = 300;
      wire(root, d(root, 1), m, 'scrutinee');
      wire(m, 'out', root, 'result');
      const { zero, succ } = arms();
      zero.w = 160;
      succ.x = zero.x + 180; succ.w = 420;
      wire(place('Nat.zero', zero.x + 40, zero.y + 70), 'out', zero, 'result');
      const self = place({ kind: 'self' }, succ.x + 30, succ.y + 60);
      wire(root, d(root, 0), self, 'arg:0');
      wire(succ, d(succ), self, 'arg:1');
      const b = model.build(fl, root.id, d(root, 0), succ.x + 170, succ.y + 70, 0, succ.id);
      wire(self, 'out', b, 'arg:0');
      const s = place('Nat.succ', succ.x + 290, succ.y + 130);
      wire(b, 'out', s, 'arg:0');
      wire(s, 'out', succ, 'result');
    }),
  },
  {
    id: 'wire-data',
    title: 'Data wire',
    note: 'Data runs on belts.',
    workspace: floor('same', { w: 300, h: 220, docks: [['n', 150]] }, ({ root, place, wire, d, t }) => {
      wire(place('Nat', 40, 76, 1), 'out', root, t(root));
      wire(place('Nat', 200, 76, 1), 'out', root, 'resultType');
      const s = place('Nat.succ', 110, 120);
      wire(root, d(root), s, 'arg:0');
      wire(s, 'out', root, 'result');
    }),
  },
  {
    id: 'wire-proof',
    title: 'Proof wire',
    note: 'Proofs run in pipes.',
    workspace: floor('same', { w: 300, h: 220, docks: [['n', 150]] }, ({ root, place, wire, d, t }) => {
      wire(place('Nat', 40, 76, 1), 'out', root, t(root));
      const eq = place('Eq', 60, -120, 1);
      wire(root, d(root), eq, 'arg:1');
      wire(root, d(root), eq, 'arg:2');
      wire(eq, 'out', root, 'resultType');
      const r = place('Eq.refl', 100, 120);
      wire(root, d(root), r, 'arg:1');
      wire(r, 'out', root, 'result');
    }),
  },
  {
    id: 'wire-type',
    title: 'Type wire',
    note: 'Types run on dashed lines, a level above what they type.',
    view: { focus: 1 },
    workspace: floor('same', { w: 300, h: 220, docks: [['n', 150]] }, ({ root, place, wire, d, t }) => {
      const nat = place('Nat', 40, -20, 1);
      wire(nat, 'out', root, t(root));
      wire(nat, 'out', root, 'resultType');
      wire(root, d(root), root, 'result');
    }),
  },
  {
    id: 'stages',
    title: 'Staged header',
    note: 'A statement\'s inputs enter by level, left to right: α on the level above, x on this one. A raised stage with a chevron per level marks inputs that enter above; on this level α is an outlet on its lip.',
    workspace: statement(),
  },
  {
    id: 'stages-up',
    title: 'Types at their ports',
    note: 'One level up, x\'s type plugs into the left of its dock and the output\'s type into the left of the output, each wired into the type it gives.',
    view: { focus: 1 },
    workspace: statement(),
  },
  {
    id: 'level-link',
    title: 'Paths up a level',
    note: 'Eq.refl\'s input is wired on the level above. A stub with a chevron per level marks where it goes up.',
    workspace: floor('same', { w: 300, h: 220, docks: [['n', 150]] }, ({ root, place, wire, d, t }) => {
      wire(place('Nat', 40, 76, 1), 'out', root, t(root));
      const eq = place('Eq', 60, -120, 1);
      wire(root, d(root), eq, 'arg:1');
      wire(root, d(root), eq, 'arg:2');
      wire(eq, 'out', root, 'resultType');
      const r = place('Eq.refl', 100, 120);
      wire(root, d(root), r, 'arg:1');
      wire(r, 'out', root, 'result');
    }),
  },
];

// A level's statement, (α : Type) (x : α) : α, with its floor locked as in
// a campaign level, so its header is staged.
function statement() {
  return floor('pick', { w: 360, h: 220, docks: [['α', 120], ['x', 240]] }, ({ root, place, wire, d, t }) => {
    wire(place({ kind: 'sort', sort: 1 }, 40, -40, 2), 'out', root, t(root, 0));
    wire(root, d(root, 0), root, t(root, 1));
    wire(root, d(root, 0), root, 'resultType');
    wire(root, d(root, 1), root, 'result');
    root.locked = true;
  });
}
