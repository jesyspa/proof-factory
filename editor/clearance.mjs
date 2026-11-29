// Measures how well a scene's wires keep clear (design-notes.md § Showing
// the information): each wire leaves and enters its ports straight for at
// least `lead`, keeps `gap` from ports and blocks it does not connect to,
// and runs at least `apart` from parallel wires of other outlets. Only the
// focused level counts. Returns the offending places by kind.
export function wireClearance(scene, floor, { lead = 22, gap = 8, apart = 18 } = {}) {
  const own = new Map(); // net key → port keys it connects
  for (const w of floor.wires) {
    const key = `${w.from.node}|${w.from.port}`;
    (own.get(key) ?? own.set(key, new Set([key])).get(key)).add(`${w.to.node}|${w.to.port}`);
  }
  const vivid = scene.items.filter((it) => it.vis === 'vivid' && !it.statement);
  const wires = vivid.filter((it) => it.type === 'wire' && it.points?.length > 1);
  const ports = vivid.flatMap((it) => {
    if (it.type === 'socket' || it.type === 'outlet') return [{ key: it.key, r: { x: it.x - it.w / 2, y: it.y - 8, w: it.w, h: 16 } }];
    if (it.type === 'dock') return [{ key: it.key.replace('|', '|dock:'), r: it.rect }];
    return [];
  });
  const blocks = vivid.filter((it) => it.type === 'block').map((it) => ({ id: it.id, r: it.bp?.box ?? it.rect }));
  const out = { lead: [], port: [], beside: [], block: [], parallel: [], zigzag: [] };
  const near = (a, b, r, g) => Math.max(a.x, b.x) > r.x - g && Math.min(a.x, b.x) < r.x + r.w + g && Math.max(a.y, b.y) > r.y - g && Math.min(a.y, b.y) < r.y + r.h + g;
  const len = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  const at = (p, q) => q && Math.abs(p.x - q.x) < 1 && Math.abs(p.y - q.y) < 1;
  const segs = [];
  for (const w of wires) {
    const keys = own.get(w.net) ?? new Set();
    const nodes = new Set([...keys].map((k) => k.split('|')[0]));
    const P = w.points;
    if (P.length > 2 && at(P[0], scene.ports.get(w.net)) && len(P[0], P[1]) < lead - 0.5) out.lead.push({ net: w.net, at: P[0], len: len(P[0], P[1]) });
    if (w.id && P.length > 2 && len(P.at(-2), P.at(-1)) < lead - 0.5) out.lead.push({ wire: w.id, at: P.at(-1), len: len(P.at(-2), P.at(-1)) });
    // A jog: two turns the same way round within a lane, so the wire
    // doubles back on itself.
    for (let i = 3; i < P.length; i++) {
      const [p0, p1, p2, p3] = P.slice(i - 3, i + 1);
      const d1 = { x: Math.sign(p1.x - p0.x), y: Math.sign(p1.y - p0.y) }, d3 = { x: Math.sign(p3.x - p2.x), y: Math.sign(p3.y - p2.y) };
      if (d1.x === -d3.x && d1.y === -d3.y && len(p1, p2) <= 12.5) out.zigzag.push({ net: w.net, at: p1 });
    }
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], b = P[i];
      segs.push({ net: w.net, a, b });
      for (const p of ports) {
        if (keys.has(p.key) || !near(a, b, p.r, gap)) continue;
        // A port of a block the wire connects to, beside the port it enters:
        // the ports themselves sit closer than the gap.
        const beside = nodes.has(p.key.split('|')[0]) && [P[0], P.at(-1)].some((e) => (e === a || e === b) && Math.abs(e.x - (p.r.x + p.r.w / 2)) < p.r.w / 2 + gap + 3);
        (beside ? out.beside : out.port).push({ net: w.net, port: p.key, a, b });
      }
      for (const bl of blocks) if (!nodes.has(bl.id) && near(a, b, bl.r, gap)) out.block.push({ net: w.net, block: bl.id, a, b });
    }
  }
  const seen = new Set();
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s = segs[i], t = segs[j];
    if (s.net === t.net) continue;
    const h = (x) => Math.abs(x.a.y - x.b.y) < 0.5, v = (x) => Math.abs(x.a.x - x.b.x) < 0.5;
    let d, lo, hi;
    if (h(s) && h(t) && !v(s) && !v(t)) {
      d = Math.abs(s.a.y - t.a.y);
      lo = Math.max(Math.min(s.a.x, s.b.x), Math.min(t.a.x, t.b.x)); hi = Math.min(Math.max(s.a.x, s.b.x), Math.max(t.a.x, t.b.x));
    } else if (v(s) && v(t) && !h(s) && !h(t)) {
      d = Math.abs(s.a.x - t.a.x);
      lo = Math.max(Math.min(s.a.y, s.b.y), Math.min(t.a.y, t.b.y)); hi = Math.min(Math.max(s.a.y, s.b.y), Math.max(t.a.y, t.b.y));
    } else continue;
    if (d >= apart || hi - lo <= 0) continue;
    const key = [s.net, t.net].sort().join(' ');
    if (seen.has(key)) continue;
    seen.add(key);
    out.parallel.push({ nets: key, d, from: lo, to: hi });
  }
  return out;
}
