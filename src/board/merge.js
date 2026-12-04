// Three-way merge of layout states, used by "Keep mine" when someone else saved first.
// base = the shared layout my draft started from, mine = my draft, theirs = the newly saved layout.
// Anything I changed relative to base is applied on top of theirs (mine wins on the same item);
// everything else comes from theirs, so neither person's moves are lost.
const DEFAULT = { dx: 0, dy: 0, rot: 0, hidden: false, sx: 1, sy: 1 };
const eq = (a, b) => JSON.stringify({ ...DEFAULT, ...a }) === JSON.stringify({ ...DEFAULT, ...b });

export function mergeStates(base, mine, theirs) {
  const t = { ...theirs.t };
  for (const k of new Set([...Object.keys(base.t), ...Object.keys(mine.t)])) {
    if (!eq(base.t[k], mine.t[k])) t[k] = { ...DEFAULT, ...(mine.t[k] || {}) };
  }
  const have = new Set(theirs.dups.map((d) => d.id));
  const baseIds = new Set(base.dups.map((d) => d.id));
  const dups = [...theirs.dups, ...mine.dups.filter((d) => !baseIds.has(d.id) && !have.has(d.id))];
  const out = { t, dups };
  // Walls drawn by either person are kept; reshaped lines follow whoever changed them (mine wins on a tie).
  const wl = (x) => x.walls || [];
  const wHave = new Set(wl(theirs).map((w) => w.id)), wBase = new Map(wl(base).map((w) => [w.id, JSON.stringify(w)]));
  const walls = wl(theirs).map((w) => { const m = wl(mine).find((x) => x.id === w.id); return m && wBase.get(w.id) !== JSON.stringify(m) ? m : w; });
  for (const w of wl(mine)) if (!wHave.has(w.id) && !wBase.has(w.id)) walls.push(w);
  if (walls.length) out.walls = walls;
  const geo = { ...(theirs.geo || {}) }, bg = base.geo || {}, mg = mine.geo || {};
  for (const k of new Set([...Object.keys(bg), ...Object.keys(mg)])) if (JSON.stringify(bg[k]) !== JSON.stringify(mg[k])) { if (mg[k]) geo[k] = mg[k]; else delete geo[k]; }
  if (Object.keys(geo).length) out.geo = geo;
  const txt = { ...(theirs.txt || {}) }, bt = base.txt || {}, mt = mine.txt || {};
  for (const k of new Set([...Object.keys(bt), ...Object.keys(mt)])) if (bt[k] !== mt[k]) { if (mt[k] !== undefined) txt[k] = mt[k]; else delete txt[k]; }
  if (Object.keys(txt).length) out.txt = txt;
  // Areas, outlets, layers and finishes: keep everything either person added; edits follow whoever changed them (mine wins).
  for (const f of ["areas", "outlets", "layers", "finishes"]) {
    const L = (x) => x[f] || [];
    const have = new Set(L(theirs).map((w) => w.id)), baseJ = new Map(L(base).map((w) => [w.id, JSON.stringify(w)])), baseIds = new Set(L(base).map((w) => w.id));
    const mineIds = new Set(L(mine).map((w) => w.id));
    // an item I deleted (in base, not in mine) stays deleted
    const list = L(theirs).filter((w) => !(baseIds.has(w.id) && !mineIds.has(w.id)))
      .map((w) => { const m = L(mine).find((x) => x.id === w.id); return m && baseJ.get(w.id) !== JSON.stringify(m) ? m : w; });
    for (const w of L(mine)) if (!have.has(w.id) && !baseJ.has(w.id)) list.push(w);
    if (list.length) out[f] = list;
  }
  for (const f of ["lyr", "fin"]) {
    const m = { ...(theirs[f] || {}) }, b0 = base[f] || {}, m0 = mine[f] || {};
    for (const k of new Set([...Object.keys(b0), ...Object.keys(m0)])) if (b0[k] !== m0[k]) { if (m0[k] !== undefined) m[k] = m0[k]; else delete m[k]; }
    if (Object.keys(m).length) out[f] = m;
  }
  for (const f of ["names", "tags"]) {
    const m = { ...(theirs[f] || {}) }, b0 = base[f] || {}, m0 = mine[f] || {};
    for (const k of new Set([...Object.keys(b0), ...Object.keys(m0)])) if (b0[k] !== m0[k]) { if (m0[k] !== undefined) m[k] = m0[k]; else delete m[k]; }
    if (Object.keys(m).length) out[f] = m;
  }
  return out;
}
