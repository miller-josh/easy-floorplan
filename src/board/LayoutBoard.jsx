import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./board.css";
import { buildDXF } from "./lib/dxf";
import { fmtFtIn, normalize, sizeOf, worldBox, unite, makeXf } from "./lib/transform";
import { AMP_CHOICES, bakeItem, buildIndex, canReshape, computeGaps, dname, exportView, finishSurface, getItem, itemsAll, movesJSON, outletLabel, setPts, setT, tOf, wallPts, withWorldSize } from "./model";
import { ItemView } from "./Prims";
import { HistoryPanel, LayersPanel, SharePanel } from "./Panels";
import { useBoardSync } from "./useBoardSync";

const fmt = fmtFtIn;
const fmtDate = (iso) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const download = (name, text, type) => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

export default function LayoutBoard({ api, planId, onBack }) {
  const [toastMsg, setToastMsg] = useState(null);
  const toastT = useRef();
  const toast = useCallback((m) => { setToastMsg(m); clearTimeout(toastT.current); toastT.current = setTimeout(() => setToastMsg(null), 2800); }, []);
  const sync = useBoardSync(api, planId, toast);
  const { boot } = sync;

  return (
    <div className="lb">
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&display=swap" />
      {boot.status === "loading" && <div className="center">Loading layout…</div>}
      {boot.status === "error" && (
        <div className="center">
          <strong>{boot.code === "not_found" ? "You don’t have access to this plan." : boot.code === "not_configured" ? "The Layout Board database isn’t set up yet." : "Couldn’t load the plan."}</strong>
          <div className="note">{boot.code === "not_found" ? "Ask the owner for an invite link." : "Try again in a moment."}</div>
          <button onClick={onBack}>Back</button>
        </div>
      )}
      {boot.status === "ready" && <Editor key={planId} {...{ api, planId, onBack, sync, toast }} />}
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </div>
  );
}

function Editor({ api, planId, onBack, sync, toast }) {
  const { plan, shared, state, role, conflict, saving, dirty, readOnly } = sync;
  const index = useMemo(() => buildIndex(plan.base), [plan]);

  const [preview, setPreview] = useState(null);       // {rev,state,by,at}
  const [panel, setPanel] = useState(null);           // 'history' | 'share'
  const [selected, setSelected] = useState(() => new Set());
  const [snap, setSnap] = useState(1);
  const [show, setShow] = useState({ zones: true, tags: true, dims: true });
  const [view, setView] = useState({ x: 0, y: 0, w: 100, h: 100 });
  const [size, setSize] = useState({ w: 1, h: 1 });
  const [dragId, setDragId] = useState(null);
  const [filter, setFilter] = useState("");
  const [drawMode, setDrawMode] = useState(false);
  const [thick, setThick] = useState(4.3);
  const [draw, setDraw] = useState(null);             // wall being drawn: {a,b}
  const [areaMode, setAreaMode] = useState(null);     // "floor" | "ceiling" while drawing an area
  const [drawArea, setDrawArea] = useState(null);     // area rectangle being drawn: {a,b}
  const [outletMode, setOutletMode] = useState(false);// click the plan to place outlets
  const [outAmps, setOutAmps] = useState(20);
  const [outVolts, setOutVolts] = useState(120);
  const [activeLayer, setActiveLayer] = useState(""); // new walls, areas and outlets go on this layer
  const [hiddenLayers, setHiddenLayers] = useState(() => new Set());
  const [confirmReset, setConfirmReset] = useState(false);
  const svgRef = useRef(), rootRef = useRef(), fileRef = useRef();
  const userZoomed = useRef(false);
  const g = useRef({}); // gesture state: pointers, drag, pan, pinch, rsz

  const cur = preview ? preview.state : state;
  const locked = !!preview;
  const items = useMemo(() => itemsAll(index, cur), [index, cur.dups, cur.walls, cur.geo, cur.txt, cur.names, cur.tags, cur.areas, cur.outlets, cur.layers, cur.lyr, cur.finishes, cur.fin]);
  const toolOn = drawMode || !!areaMode || outletMode;
  const L = useRef({}); L.current = { cur, selected, snap, view, locked, index, sync, drawMode: toolOn, thick };
  const layers = cur.layers || [];
  const layerId = activeLayer && layers.some((l) => l.id === activeLayer) ? activeLayer : "";
  /** Put a newly created item on the working layer. */
  const onLayer = (s, id) => (layerId ? { ...s, lyr: { ...(s.lyr || {}), [id]: layerId } } : s);
  const setTool = (kind, v) => { setDrawMode(kind === "wall" ? v : false); setAreaMode(kind === "floor" || kind === "ceiling" ? (v ? kind : null) : null); setOutletMode(kind === "outlet" ? v : false); setDraw(null); setDrawArea(null); g.current.wall = null; g.current.area = null; };

  /* ----- view ----- */
  const fit = useCallback(() => {
    const r = svgRef.current.getBoundingClientRect(); const m = 18; const B = index.allB;
    const bw = B[2] - B[0] + 2 * m, bh = B[3] - B[1] + 2 * m; const ar = r.width / Math.max(r.height, 1);
    let w = bw, h = bh; if (w / h < ar) w = h * ar; else h = w / ar;
    setView({ x: (B[0] + B[2]) / 2 - w / 2, y: -(B[1] + B[3]) / 2 - h / 2, w, h });
  }, [index]);
  const zoomAt = useCallback((f, cx, cy) => {
    userZoomed.current = true;
    const r = svgRef.current.getBoundingClientRect(); const px = (cx - r.left) / r.width, py = (cy - r.top) / r.height;
    setView((v) => { const nw = Math.min(Math.max(v.w * f, 40), 3000), nh = nw * v.h / v.w; return { x: v.x + (v.w - nw) * px, y: v.y + (v.h - nh) * py, w: nw, h: nh }; });
  }, []);
  useEffect(() => {
    const el = svgRef.current;
    const onResize = () => {
      const G = g.current;
      // A refit in the middle of a drag would shift the pointer's model coordinates; apply it when the gesture ends.
      if (G.drag || G.rsz || G.pan || G.pinch) { G.pendingResize = true; return; }
      G.pendingResize = false;
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
      setSize({ w: r.width, h: r.height });
      if (!userZoomed.current) fit(); else setView((v) => ({ ...v, h: v.w / (r.width / r.height) }));
    };
    g.current.onResize = onResize;
    const ro = new ResizeObserver(onResize);
    ro.observe(el);
    const wheel = (e) => { e.preventDefault(); zoomAt(Math.exp(e.deltaY * 0.0015), e.clientX, e.clientY); };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener("wheel", wheel); };
  }, [fit, zoomAt]);
  const zoomBtn = (f) => { const r = svgRef.current.getBoundingClientRect(); zoomAt(f, r.left + r.width / 2, r.top + r.height / 2); };

  const toModel = (e) => {
    const svg = svgRef.current; const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const q = pt.matrixTransform(rootRef.current.getScreenCTM().inverse()); return [q.x, q.y];
  };

  /* ----- selection helpers ----- */
  const selIds = useMemo(() => [...selected].filter((id) => getItem(index, cur, id)), [selected, index, cur]);
  const canResize = (id) => { const t = tOf(cur, id); return selIds.length === 1 && !t.hidden && getItem(index, cur, id)?.userKind !== "outlet" && (((t.rot % 90) + 90) % 90) === 0; };

  /* ----- pointer gestures (port of the reference) ----- */
  const startPinch = () => {
    const p = [...g.current.pointers.values()]; if (p.length < 2) return;
    g.current.pan = null; g.current.drag = null;
    g.current.pinch = { d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y), w: L.current.view.w };
  };
  g.current.pointers ||= new Map();
  const onItemDown = useCallback((e) => {
    const { locked, selected, cur, sync } = L.current;
    if (e.button > 0) return;
    if (locked || L.current.drawMode) return;
    const id = e.currentTarget.dataset.id;
    e.stopPropagation();
    g.current.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.current.pointers.size > 1) { startPinch(); return; }
    let next = new Set(selected);
    if (e.shiftKey || e.metaKey || e.ctrlKey) { next.has(id) ? next.delete(id) : next.add(id); }
    else if (!next.has(id)) next = new Set([id]);
    setSelected(next);
    g.current.drag = { start: toModel(e), orig: [...next].map((i) => ({ id: i, dx: tOf(cur, i).dx, dy: tOf(cur, i).dy })), moved: false, before: sync.gestureStart() };
    svgRef.current.setPointerCapture(e.pointerId);
    setDragId(id);
  }, []);
  const onSvgDown = (e) => {
    if (e.button > 0) return;
    g.current.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.current.pointers.size > 1) { g.current.drag = null; startPinch(); return; }
    if (outletMode && !locked) { addOutlet(toModel(e)); return; }
    if (areaMode && !locked) {
      const a = drawPoint(toModel(e), null, vertexPoints());
      g.current.area = { a, snapPts: vertexPoints() };
      setDrawArea({ a, b: a }); svgRef.current.setPointerCapture(e.pointerId); return;
    }
    if (drawMode && !locked) {
      const a = drawPoint(toModel(e), null);
      g.current.wall = { a, snapPts: vertexPoints() };
      setDraw({ a, b: a }); svgRef.current.setPointerCapture(e.pointerId); return;
    }
    g.current.pan = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
    svgRef.current.setPointerCapture(e.pointerId);
  };
  /* wall drawing: snap to the grid, to nearby corners, and to straight lines (Shift forces straight) */
  const vertexPoints = () => {
    const out = [];
    for (const it of itemsAll(index, cur)) {
      const t = tOf(cur, it.id); if (t.hidden || it.prims[0].t === "x" || it.prims[0].t === "c" || it.kind === "zone" || it.overhead) continue;
      if (!(it.static || it.user)) continue;
      const f = makeXf(it, t), pts = it.prims[0].pts;
      for (let i = 0; i < pts.length; i += 2) out.push(f(pts[i], pts[i + 1]));
    }
    return out;
  };
  const drawPoint = (m, from, pts = [], shift = false) => {
    let [x, y] = m;
    if (from) {
      const dx = x - from[0], dy = y - from[1];
      const ang = Math.atan2(Math.abs(dy), Math.abs(dx)) * 180 / Math.PI;   // 0 = horizontal, 90 = vertical
      if (ang < 4 || (shift && ang < 45)) y = from[1];
      else if (ang > 86 || shift) x = from[0];
    }
    if (snap) { x = Math.round(x / snap) * snap; y = Math.round(y / snap) * snap; }
    let best = 9 * pxIn;
    for (const q of pts) { const d = Math.hypot(q[0] - m[0], q[1] - m[1]); if (d < best) { best = d; x = q[0]; y = q[1]; } }
    return [x, y];
  };
  const onHandleDown = (e) => {
    if (e.button > 0 || locked) return; e.stopPropagation();
    const { id, h } = e.currentTarget.dataset;
    g.current.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    g.current.rsz = { id, k: h, start: toModel(e), b0: worldBox(getItem(index, cur, id), tOf(cur, id)), before: sync.gestureStart(), moved: false };
    svgRef.current.setPointerCapture(e.pointerId);
  };
  const onVertexDown = (e) => {
    if (e.button > 0 || locked) return; e.stopPropagation();
    const { id, i } = e.currentTarget.dataset;
    const now = Date.now(), key = id + ":" + i;
    if (lastVtx.current.k === key && now - lastVtx.current.at < 400) { lastVtx.current = { k: "", at: 0 }; deletePoint(id, +i); return; }
    lastVtx.current = { k: key, at: now };
    g.current.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    g.current.vtx = { id, i: +i, before: sync.gestureStart(), moved: false };
    svgRef.current.setPointerCapture(e.pointerId);
  };
  const lastVtx = useRef({ k: "", at: 0 });
  const closedOf = (it) => it.prims[0].t === "f" || !!it.prims[0].c;
  const deletePoint = (id, i) => {
    const it0 = getItem(index, cur, id); if (!it0) return;
    if (it0.prims[0].pts.length / 2 <= (closedOf(it0) ? 3 : 2)) { toast("A shape needs at least " + (closedOf(it0) ? "3 points" : "2 points") + "."); return; }
    sync.edit((s) => {
      const b = bakeItem(index, s, id), it = getItem(index, b, id), pts = it.prims[0].pts.slice();
      pts.splice(2 * i, 2); return setPts(b, id, pts);
    });
    toast("Point deleted");
  };
  const onMidDown = (e) => {   // drag a midpoint dot to add a corner there
    if (e.button > 0 || locked) return; e.stopPropagation();
    const { id, e: ei } = e.currentTarget.dataset; const k = +ei;
    g.current.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const before = sync.gestureStart();
    sync.live((s) => {
      const b = bakeItem(index, s, id), pts = getItem(index, b, id).prims[0].pts.slice(), n = pts.length / 2, j = (k + 1) % n;
      pts.splice(2 * (k + 1), 0, +((pts[2 * k] + pts[2 * j]) / 2).toFixed(3), +((pts[2 * k + 1] + pts[2 * j + 1]) / 2).toFixed(3));
      return setPts(b, id, pts);
    });
    g.current.vtx = { id, i: k + 1, before, moved: true };
    svgRef.current.setPointerCapture(e.pointerId);
  };
  const rid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const addOutlet = (m) => {
    const id = rid("o"); let [x, y] = m;
    if (snap) { x = Math.round(x / snap) * snap; y = Math.round(y / snap) * snap; }
    sync.edit((s) => onLayer({ ...s, outlets: [...(s.outlets || []), { id, x: +x.toFixed(2), y: +y.toFixed(2), amps: outAmps, volts: outVolts }] }, id));
    setSelected(new Set([id]));
    toast(`${outAmps}A outlet added. Click to add more, or press Esc to finish.`);
  };
  const addArea = (a, b) => {
    const id = rid("a"), x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
    sync.edit((s) => onLayer({ ...s, areas: [...(s.areas || []), { id, surface: areaMode, pts: [x0, y0, x1, y0, x1, y1, x0, y1].map((v) => +v.toFixed(3)) }] }, id));
    setSelected(new Set([id]));
    toast(`${areaMode === "ceiling" ? "Ceiling" : "Floor"} area added. Pick a finish for it in the inspector.`);
  };
  const addWall = (a, b) => {
    const id = "w" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    sync.edit((s) => onLayer({ ...s, walls: [...(s.walls || []), { id, pts: wallPts(a, b, Math.max(0.5, thick)) }] }, id));
    toast("Wall added. Draw another, or press Esc to finish.");
  };
  const onMove = (e) => {
    const G = g.current;
    if (G.pointers.has(e.pointerId)) G.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (G.pinch && G.pointers.size >= 2) {
      const p = [...G.pointers.values()]; const d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
      zoomAt((G.pinch.d / d) * G.pinch.w / view.w, (p[0].x + p[1].x) / 2, (p[0].y + p[1].y) / 2); return;
    }
    if (G.area) { const w = G.area; setDrawArea({ a: w.a, b: drawPoint(toModel(e), null, w.snapPts) }); return; }
    if (G.wall) { const w = G.wall; setDraw({ a: w.a, b: drawPoint(toModel(e), w.a, w.snapPts, e.shiftKey) }); return; }
    if (G.vtx) {
      const v = G.vtx; let [x, y] = toModel(e);
      if (snap) { x = Math.round(x / snap) * snap; y = Math.round(y / snap) * snap; }
      if (!v.moved) { v.moved = true; sync.live((s) => bakeItem(index, s, v.id)); }
      sync.live((s) => { const it = getItem(index, s, v.id); if (!it) return s; const pts = it.prims[0].pts.slice(); pts[2 * v.i] = +x.toFixed(3); pts[2 * v.i + 1] = +y.toFixed(3); return setPts(s, v.id, pts); });
      return;
    }
    if (G.rsz) {
      const r = G.rsz; const m = toModel(e); let ddx = m[0] - r.start[0], ddy = m[1] - r.start[1];
      if (snap) { ddx = Math.round(ddx / snap) * snap; ddy = Math.round(ddy / snap) * snap; }
      const b = r.b0; let x0 = b[0], x1 = b[2], y0 = b[1], y1 = b[3];
      if (r.k.includes("e")) x1 = Math.max(b[2] + ddx, x0 + 2);
      if (r.k.includes("w")) x0 = Math.min(b[0] + ddx, x1 - 2);
      if (r.k.includes("n")) y1 = Math.max(b[3] + ddy, y0 + 2);
      if (r.k.includes("s")) y0 = Math.min(b[1] + ddy, y1 - 2);
      if (ddx || ddy) r.moved = true;
      sync.live((s) => withWorldSize(index, s, r.id, x1 - x0, y1 - y0, (x0 + x1) / 2, (y0 + y1) / 2));
      return;
    }
    if (G.drag) {
      const d = G.drag; const m = toModel(e); let dx = m[0] - d.start[0], dy = m[1] - d.start[1];
      if (snap) { dx = Math.round(dx / snap) * snap; dy = Math.round(dy / snap) * snap; }
      if (dx || dy) d.moved = true;
      sync.live((s) => { let n = s; for (const o of d.orig) n = setT(n, o.id, { dx: o.dx + dx, dy: o.dy + dy }); return n; });
    } else if (G.pan) {
      const r = svgRef.current.getBoundingClientRect(); const s = view.w / r.width; const p = G.pan;
      const dx = (e.clientX - p.x) * s, dy = (e.clientY - p.y) * s;
      if (Math.abs(dx) + Math.abs(dy) > 0.5) { p.moved = true; userZoomed.current = true; }
      setView((v) => ({ ...v, x: p.vx - dx, y: p.vy - dy }));
    }
  };
  const onUp = (e) => {
    const G = g.current; G.pointers.delete(e.pointerId);
    if (G.pinch && G.pointers.size < 2) G.pinch = null;
    if (G.area) {
      const w = G.area; G.area = null; const b = drawArea ? drawArea.b : w.a; setDrawArea(null);
      if (Math.abs(b[0] - w.a[0]) >= 2 && Math.abs(b[1] - w.a[1]) >= 2) addArea(w.a, b);
      return;
    }
    if (G.wall) {
      const w = G.wall; G.wall = null; const b = draw ? draw.b : w.a; setDraw(null);
      if (Math.hypot(b[0] - w.a[0], b[1] - w.a[1]) >= 2) addWall(w.a, b);
      return;
    }
    if (G.vtx) { if (G.vtx.moved) sync.gestureEnd(G.vtx.before); G.vtx = null; return; }
    if (G.rsz) { if (G.rsz.moved) sync.gestureEnd(G.rsz.before); G.rsz = null; return; }
    if (G.drag) { if (G.drag.moved) sync.gestureEnd(G.drag.before); G.drag = null; setDragId(null); }
    else if (G.pan) { if (!G.pan.moved) setSelected(new Set()); G.pan = null; }
    if (G.pendingResize && !G.drag && !G.rsz && !G.pan && !G.pinch) G.onResize();
  };

  /* ----- actions ----- */
  const edit = (fn) => { if (!locked && selIds.length) sync.edit(fn); };
  const rotateSel = (deg) => edit((s) => {
    if (selIds.length === 1) return setT(s, selIds[0], { rot: (tOf(s, selIds[0]).rot + deg + 360) % 360 });
    const u = unite(selIds.map((id) => worldBox(getItem(index, s, id), tOf(s, id)))); const gx = (u[0] + u[2]) / 2, gy = (u[1] + u[3]) / 2;
    const a = deg * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a); let n = s;
    for (const id of selIds) {
      const it = getItem(index, s, id), t = tOf(s, id); const ux = it.cx + t.dx - gx, uy = it.cy + t.dy - gy;
      n = setT(n, id, { dx: gx + ux * c - uy * sn - it.cx, dy: gy + ux * sn + uy * c - it.cy, rot: (t.rot + deg + 360) % 360 });
    }
    return n;
  });
  const nudge = (dx, dy) => edit((s) => selIds.reduce((n, id) => setT(n, id, { dx: tOf(s, id).dx + dx, dy: tOf(s, id).dy + dy }), s));
  const dupSel = () => {
    if (locked || !selIds.length) return;
    const fresh = []; 
    sync.edit((s) => {
      let n = { ...s, dups: [...s.dups], t: { ...s.t } };
      for (const id of selIds) {
        const it = getItem(index, s, id); const nid = "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const t0 = tOf(s, id);
        if (it.userKind === "outlet") {   // an outlet: copy it as another outlet, 1' down and right
          const b = worldBox(it, t0), o = (s.outlets || []).find((x) => x.id === it.id) || { amps: it.amps, volts: it.volts };
          const oid = "o" + nid;
          n.outlets = [...(n.outlets || []), { id: oid, x: +((b[0] + b[2]) / 2 + 12).toFixed(2), y: +((b[1] + b[3]) / 2 - 12).toFixed(2), amps: o.amps, volts: o.volts, ...(o.label ? { label: o.label } : {}) }];
          const ly = s.lyr && s.lyr[it.id]; if (ly) n.lyr = { ...(n.lyr || s.lyr), [oid]: ly };
          fresh.push(oid); continue;
        }
        if (it.user) {   // a drawn wall or area: copy it as another drawn one
          const f = makeXf(it, t0), src = it.prims[0].pts, pts = [];
          for (let i = 0; i < src.length; i += 2) { const q = f(src[i], src[i + 1]); pts.push(+(q[0] + 12).toFixed(3), +(q[1] - 12).toFixed(3)); }
          const ly = s.lyr && s.lyr[it.id], fi = s.fin && s.fin[it.id], cid = (it.userKind === "area" ? "a" : "w") + nid;
          if (it.userKind === "area") n.areas = [...(n.areas || []), { id: cid, pts, surface: it.surface, ...(s.names && s.names[it.id] ? { name: s.names[it.id] } : {}) }];
          else n.walls = [...(n.walls || []), { id: cid, pts }];
          if (ly) n.lyr = { ...(n.lyr || s.lyr), [cid]: ly };
          if (fi) n.fin = { ...(n.fin || s.fin), [cid]: fi };
          fresh.push(cid); continue;
        }
        const srcId = it.dupOf ?? it.id;
        n.dups.push({ id: nid, src: /^\d+$/.test(srcId) ? Number(srcId) : srcId });
        n.t[nid] = { dx: t0.dx + 12, dy: t0.dy - 12, rot: t0.rot, hidden: false, sx: t0.sx, sy: t0.sy };
        fresh.push(nid);
      }
      return n;
    });
    setSelected(new Set(fresh)); toast("Copy placed 1′ down and right");
  };
  const resetSel = () => edit((s) => selIds.reduce((n, id) => setT(n, id, { dx: 0, dy: 0, rot: 0, sx: 1, sy: 1 }), s));
  const removeSel = () => { if (!locked && selIds.length) { edit((s) => selIds.reduce((n, id) => setT(n, id, { hidden: true }), s)); setSelected(new Set()); toast("Removed. Undo or “Bring back” in the list restores it."); } };
  const setSize1 = (id, key, v) => edit((s) => {
    const it = getItem(index, s, id), t = tOf(s, id); const cur = sizeOf(it, t), wb = worldBox(it, t);
    return withWorldSize(index, s, id, key === "w" ? v : cur[0], key === "d" ? v : cur[1], (wb[0] + wb[2]) / 2, (wb[1] + wb[3]) / 2);
  });
  const originalSize = (id) => edit((s) => {
    const it = getItem(index, s, id), wb = worldBox(it, tOf(s, id));
    return setT(s, id, { sx: 1, sy: 1, dx: (wb[0] + wb[2]) / 2 - it.cx, dy: (wb[1] + wb[3]) / 2 - it.cy });
  });

  useEffect(() => {
    const onKey = (e) => {
      if (e.target.matches("input,select,textarea") || locked || panel) return;
      const k = e.key; const big = e.shiftKey ? 12 : 1;
      if (k === "Escape" && L.current.drawMode) { setTool(null, false); return; }
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? sync.redo() : sync.undo(); return; }
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "d") { e.preventDefault(); dupSel(); return; }
      if (!selIds.length) return;
      if (k === "ArrowLeft") { e.preventDefault(); nudge(-big, 0); } else if (k === "ArrowRight") { e.preventDefault(); nudge(big, 0); }
      else if (k === "ArrowUp") { e.preventDefault(); nudge(0, big); } else if (k === "ArrowDown") { e.preventDefault(); nudge(0, -big); }
      else if (k === "r" || k === "R") { e.preventDefault(); rotateSel(e.shiftKey ? -90 : 90); }
      else if (k === "Delete" || k === "Backspace") { e.preventDefault(); removeSel(); }
      else if (k === "Escape") setSelected(new Set());
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  /* ----- derived views ----- */
  const pxIn = view.w / Math.max(size.w, 1);
  const gaps = useMemo(() => (show.dims && selIds.length === 1 ? computeGaps(index, cur, selIds[0]) : []), [show.dims, selIds, index, cur]);
  const groups = useMemo(() => {
    const zones = [], areas = [], walls = [], mid = [], over = [], outlets = [];
    for (const it of items) (it.kind === "zone" ? zones : it.kind === "area" ? areas : it.kind === "outlet" ? outlets : it.kind === "wall" ? walls : it.overhead ? over : mid).push(it);
    return { zones, areas, walls, mid, over, outlets };
  }, [items]);
  const renderItems = (arr) => arr.filter((it) => !(it.layer && hiddenLayers.has(it.layer))).map((it) => <ItemView key={it.id} it={it} t={tOf(cur, it.id)} showTags={show.tags} dragging={dragId === it.id} onDown={onItemDown} />);

  const removed = items.filter((i) => tOf(cur, i.id).hidden);
  const listItems = useMemo(() => {
    const q = filter.trim().toLowerCase(); const rank = (i) => (i.tag ? 0 : i.kind === "wall" ? 2 : 1);
    return items.filter((i) => !tOf(cur, i.id).hidden && !(i.layer && hiddenLayers.has(i.layer)))
      .sort((a, b) => (rank(a) - rank(b)) || (a.tag || "").localeCompare(b.tag || "") || a.name.localeCompare(b.name))
      .filter((i) => !q || dname(i, tOf(cur, i.id)).toLowerCase().includes(q) || (i.tag || "").toLowerCase() === q);
  }, [items, cur, filter, hiddenLayers]);

  /* ----- save state text ----- */
  let stateText, stateCls = "";
  if (readOnly) stateText = "View only · you can try ideas, but only editors can save for everyone";
  else if (saving) stateText = "Saving…";
  else if (conflict) stateText = "A newer layout was saved · choose below";
  else if (dirty) { stateText = "Unsaved · only you see these changes"; stateCls = "dirty"; }
  else { stateText = shared.updated_at ? `Saved for everyone, ${fmtDate(shared.updated_at)}${shared.updated_by_name ? " by " + shared.updated_by_name : ""}` : "Everyone sees this layout"; stateCls = "ok"; }

  /* ----- output ----- */
  const exportDxf = () => { try { download((plan.name.replace(/[^\w]+/g, "_") || "floor_plan") + "_layout.dxf", (() => { const v = exportView(index, normalize(cur)); return buildDXF(v.base, v.state); })(), "application/dxf"); toast("Saved. Open the .dxf in QCAD."); } catch { toast("Couldn’t export the file."); } };
  const copyMoves = async () => {
    const txt = "Layout Board moves:\n" + JSON.stringify(movesJSON(index, cur, plan.name), null, 1);
    try { await navigator.clipboard.writeText(txt); toast("Copied. Paste it into the chat with Claude."); }
    catch { const ta = document.createElement("textarea"); ta.value = txt; ta.style.cssText = "position:fixed;opacity:0"; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); toast("Copied. Paste it into the chat with Claude."); } catch { toast("Copy is blocked here."); } ta.remove(); }
  };
  const openFile = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const o = JSON.parse(await f.text()); if (!o || !o.t || !Array.isArray(o.dups)) throw 0; sync.replace(o); setSelected(new Set()); toast("Layout opened."); } catch { toast("That file isn’t a Layout Board file."); }
    e.target.value = "";
  };
  const restore = async () => {
    const p = preview; setPreview(null);
    sync.replace(p.state);
    await sync.save(p.state, `Restored from rev ${p.rev}`);
  };

  /** Rename an item or change its plan letter. Blank name goes back to the original; blank letter hides the tag. */
  const setMeta = (field, id, v, was) => {
    if (v === was) return;
    sync.edit((s) => {
      const m = { ...(s[field] || {}) };
      if (field === "names" && !v) delete m[id]; else m[id] = v;
      const n = { ...s, [field]: m }; if (!Object.keys(m).length) delete n[field]; return n;
    });
  };
  const single = selIds.length === 1 ? getItem(index, cur, selIds[0]) : null;
  const st1 = single ? tOf(cur, single.id) : null;

  return (
    <div className="app">
      <header>
        <a className="back" href="#" onClick={(e) => { e.preventDefault(); window.location.hash = ""; }}>← All plans</a>
        <a className="back" href="#simple">Simple version</a>
        <h1>{plan.name} <small>inches</small> <span className="role">{role}</span></h1>
        <div className="tools">
          <button onClick={sync.undo} disabled={!sync.canUndo || locked} title="Undo (Ctrl+Z)">Undo</button>
          <button onClick={sync.redo} disabled={!sync.canRedo || locked} title="Redo (Ctrl+Shift+Z)">Redo</button>
          <span className="seg" role="group" aria-label="Snap">
            {[[0, "Free"], [1, "1″"], [6, "6″"], [12, "1′"]].map(([v, l]) => <button key={v} aria-pressed={snap === v} onClick={() => setSnap(v)}>{l}</button>)}
          </span>
          <button aria-pressed={drawMode} className={drawMode ? "primary" : undefined} disabled={locked} onClick={() => setTool("wall", !drawMode)} title="Click and drag on the plan to draw a wall. Shift keeps it straight. Esc finishes.">{drawMode ? "Drawing walls…" : "Add wall"}</button>
          {drawMode && <label className="thk">Thickness <input type="number" min="0.5" step="0.5" value={thick} onChange={(e) => setThick(parseFloat(e.target.value) || 4.3)} aria-label="Wall thickness in inches" />in</label>}
          {[["floor", "Add floor"], ["ceiling", "Add ceiling"]].map(([k, l]) => (
            <button key={k} aria-pressed={areaMode === k} className={areaMode === k ? "primary" : undefined} disabled={locked} onClick={() => setTool(k, areaMode !== k)}
              title={`Drag a rectangle on the plan to mark a ${k} area you can name and give a finish. Esc finishes.`}>{areaMode === k ? `Drawing ${k}…` : l}</button>
          ))}
          <button aria-pressed={outletMode} className={outletMode ? "primary" : undefined} disabled={locked} onClick={() => setTool("outlet", !outletMode)} title="Click the plan to place electrical outlets. Esc finishes.">{outletMode ? "Placing outlets…" : "Add outlet"}</button>
          <select aria-label="Outlet amps" title="Amp rating for new outlets" value={outAmps} onChange={(e) => setOutAmps(+e.target.value)}>{AMP_CHOICES.map((a) => <option key={a} value={a}>{a}A</option>)}</select>
          <select aria-label="Outlet volts" title="Voltage for new outlets" value={outVolts} onChange={(e) => setOutVolts(+e.target.value)}><option value={120}>120V</option><option value={240}>240V</option></select>
          <button onClick={() => setPanel("layers")} title="Name layers and finishes">Layers and finishes</button>
          {[["zones", "Zones"], ["tags", "Tags"], ["dims", "Gaps"]].map(([k, l]) => (
            <label key={k} className="chk"><input type="checkbox" checked={show[k]} onChange={(e) => setShow({ ...show, [k]: e.target.checked })} /> {l}</label>
          ))}
          <button className="primary" disabled={readOnly || saving || !dirty || !!conflict || locked} onClick={() => sync.save()}>{readOnly ? "View only" : "Save for everyone"}</button>
          <button onClick={() => setPanel("history")}>History</button>
          {role === "owner" && <button onClick={() => setPanel("share")}>Share</button>}
          <button onClick={exportDxf}>Export DXF</button>
          <button onClick={copyMoves} title="Copies a short list of your moves to paste into chat">Copy moves for Claude</button>
          <span className={"savestate " + stateCls} aria-live="polite">{stateText}</span>
        </div>
      </header>

      {layers.length > 0 && (
        <div className="layerbar" aria-label="Layers">
          <span>Layers</span>
          {layers.map((l) => (
            <button key={l.id} className="chip" aria-pressed={!hiddenLayers.has(l.id)} title="Show or hide this layer"
              onClick={() => setHiddenLayers((h) => { const n = new Set(h); n.has(l.id) ? n.delete(l.id) : n.add(l.id); return n; })}>{l.name}</button>
          ))}
          <span>· New items go on</span>
          <select aria-label="Working layer" value={layerId} onChange={(e) => setActiveLayer(e.target.value)}>
            <option value="">No layer</option>{layers.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
      )}

      {conflict ? (
        <div className="notice" role="alert">
          <span>{conflict.late ? "Someone saved a new layout after your last changes. You’re seeing theirs now." : `${conflict.theirs.updated_by_name || "Someone"} saved a new layout.`}</span>
          <button onClick={sync.keepMine} title="Puts your changes on top of their layout">Keep mine</button><button onClick={sync.useTheirs} title="Drops your unsaved changes">Use theirs</button>
        </div>
      ) : preview ? (
        <div className="notice preview">
          <span>Previewing rev {preview.rev}{preview.by ? ` by ${preview.by}` : ""}, {fmtDate(preview.at)}. Nothing is changed until you restore.</span>
          {!readOnly && <button className="primary" onClick={restore}>Restore</button>}
          <button onClick={() => setPreview(null)}>Close preview</button>
        </div>
      ) : <div className="notice" hidden />}

      <div className="main">
        <div className="sheet">
          <svg id="plan" ref={svgRef} className={toolOn ? "drawing" : undefined} aria-label="Floor plan, drag items to move them" viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
            onPointerDown={onSvgDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
            <defs><pattern id="grid12" width="12" height="12" patternUnits="userSpaceOnUse"><path d="M12 0H0V12" fill="none" stroke="#e3e6eb" strokeWidth="0.35" /></pattern></defs>
            <g ref={rootRef} transform="scale(1,-1)">
              <rect x={index.allB[0] - 600} y={index.allB[1] - 600} width={index.allB[2] - index.allB[0] + 1200} height={index.allB[3] - index.allB[1] + 1200} fill="url(#grid12)" />
              <g data-layer="zones" style={show.zones ? undefined : { display: "none" }}>{renderItems(groups.zones)}</g>
              <g data-layer="areas">{renderItems(groups.areas)}</g>
              <g data-layer="walls">{renderItems(groups.walls)}</g>
              <g data-layer="items">{renderItems(groups.mid)}</g>
              <g data-layer="overhead">{renderItems(groups.over)}</g>
              <g data-layer="outlets">{renderItems(groups.outlets)}</g>
              <g data-layer="selection">
                {selIds.map((id) => {
                  const it = getItem(index, cur, id); const t = tOf(cur, id); if (!it || t.hidden) return null;
                  const b = worldBox(it, t); const hs = Math.max(9, 14 * (matchMedia("(pointer:coarse)").matches ? 1.6 : 1)) * pxIn;
                  const mx = (b[0] + b[2]) / 2, my = (b[1] + b[3]) / 2;
                  const H = { w: [b[0], my], e: [b[2], my], s: [mx, b[1]], n: [mx, b[3]], sw: [b[0], b[1]], se: [b[2], b[1]], nw: [b[0], b[3]], ne: [b[2], b[3]] };
                  return (
                    <g key={id}>
                      <rect className="selbox" x={b[0] - 1.5} y={b[1] - 1.5} width={b[2] - b[0] + 3} height={b[3] - b[1] + 3} />
                      {selIds.length === 1 && canReshape(it) && !locked && !toolOn && (() => {
                        const f = makeXf(it, t), pts = it.prims[0].pts, r = [];
                        const n = pts.length / 2, edges = closedOf(it) ? n : n - 1;
                        for (let k = 0; k < edges; k++) {
                          const j = (k + 1) % n, a = f(pts[2 * k], pts[2 * k + 1]), c = f(pts[2 * j], pts[2 * j + 1]);
                          if (Math.hypot(a[0] - c[0], a[1] - c[1]) < 1) continue;
                          r.push(<circle key={"m" + k} className="mh" data-id={id} data-e={k} cx={(a[0] + c[0]) / 2} cy={(a[1] + c[1]) / 2} r={hs * 0.32} onPointerDown={onMidDown} />);
                        }
                        for (let i = 0; i < pts.length; i += 2) { const q = f(pts[i], pts[i + 1]); r.push(<rect key={"v" + i} className="vh" data-id={id} data-i={i / 2} x={q[0] - hs * 0.4} y={q[1] - hs * 0.4} width={hs * 0.8} height={hs * 0.8} onPointerDown={onVertexDown} />); }
                        return r;
                      })()}
                      {canResize(id) && !locked && !toolOn && selIds.length === 1 && !canReshape(it) && Object.entries(H).map(([k, [x, y]]) => (
                        <rect key={k} className={"handle h-" + k} data-h={k} data-id={id} x={x - hs / 2} y={y - hs / 2} width={hs} height={hs} onPointerDown={onHandleDown} />
                      ))}
                    </g>
                  );
                })}
              </g>
              {drawArea && <polygon className="wallprev" points={(() => { const { a, b } = drawArea; return `${a[0]},${a[1]} ${b[0]},${a[1]} ${b[0]},${b[1]} ${a[0]},${b[1]}`; })()} />}
              {draw && <polygon className="wallprev" points={(() => { const q = wallPts(draw.a, draw.b, Math.max(0.5, thick)); return `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[4]},${q[5]} ${q[6]},${q[7]}`; })()} />}
              <g className="dim">
                {gaps.map((q) => {
                  const horiz = q.dir === "L" || q.dir === "R"; const cap = 3 * pxIn;
                  return (
                    <g key={q.dir}>
                      <line x1={q.x} y1={q.y} x2={q.x2} y2={q.y2} />
                      {horiz ? <line className="cap" x1={q.x2} y1={q.y - cap} x2={q.x2} y2={q.y + cap} /> : <line className="cap" x1={q.x - cap} y1={q.y2} x2={q.x + cap} y2={q.y2} />}
                      <g transform={`translate(${(q.x + q.x2) / 2} ${(q.y + q.y2) / 2}) scale(${pxIn} ${-pxIn})`}>
                        <text x={horiz ? 0 : 6} y={horiz ? -6 : 4} textAnchor={horiz ? "middle" : "start"}>{fmt(q.d)}</text>
                      </g>
                    </g>
                  );
                })}
              </g>
            </g>
          </svg>
          <div className="zoomctl">
            <button aria-label="Zoom in" onClick={() => zoomBtn(0.75)}>+</button>
            <button aria-label="Zoom out" onClick={() => zoomBtn(1.33)}>−</button>
            <button aria-label="Fit to sheet" onClick={() => { fit(); userZoomed.current = false; }}>⤢</button>
          </div>
          <div className="hint">{outletMode ? `Click to place ${outAmps}A outlets · Esc to finish` : areaMode ? `Drag a rectangle for a ${areaMode} area · snaps to corners · Esc to finish` : drawMode ? "Click and drag to draw a wall · Shift keeps it straight · snaps to corners · Esc to finish" : "Drag to move · drag a corner or edge square to resize · R rotate · arrows nudge 1″ · drag empty space to pan"}</div>
        </div>

        <aside>
          <div className="insp" aria-label="Inspector">
            {!selIds.length && (
              <div className="empty"><strong>Nothing selected.</strong><br />Click or tap an item on the plan, or pick one from the list. Shift-click adds more items so they move together. Every wall, line and label can be selected, moved, rotated or removed. Use “Add wall” to draw new walls. Drag the small squares on a selected item to resize it, or the corner dots on a wall or line to reshape it. Drag a small round dot between corners to add a corner; double-click a corner to delete it. The pink lines show the open space from the selected item to the nearest wall or item.</div>
            )}
            {selIds.length > 0 && (<>
              <h2>
                {single?.tag && <span className="badge">{single.tag}</span>}
                {single ? dname(single, st1) + (single.dupOf ? " (copy)" : "") : `${selIds.length} items selected`}
              </h2>
              {single && (
                <div className="row idf">
                  <label className="szf"><span>Letter</span>
                    <input key={"il" + single.id + (single.tag || "")} className="ltag" maxLength={3} disabled={locked} aria-label="Letter" defaultValue={single.tag || ""}
                      onBlur={(e) => setMeta("tags", single.id, e.target.value.trim().toUpperCase(), single.tag || "")} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></label>
                  <label className="szf" style={{ flex: 1 }}><span>Name</span>
                    <input key={"in" + single.id + dname(single, st1)} className="lname" style={{ width: "100%" }} maxLength={120} disabled={locked} aria-label="Name" defaultValue={dname(single, st1)}
                      onBlur={(e) => setMeta("names", single.id, e.target.value.trim(), dname(single, st1))} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></label>
                </div>)}
              {(() => {
                const its = selIds.map((id) => getItem(index, cur, id)).filter(Boolean);
                const surfs = new Set(its.map(finishSurface).filter(Boolean));
                const opts = (cur.finishes || []).filter((f) => surfs.has(f.surface));
                const curFin = (id) => (cur.fin && cur.fin[id]) || "";
                const finVal = new Set(its.filter(finishSurface).map((i) => curFin(i.id))).size === 1 ? curFin(its.find(finishSurface).id) : "";
                const lyVal = new Set(its.map((i) => (cur.lyr && cur.lyr[i.id]) || "")).size === 1 ? (cur.lyr && cur.lyr[its[0].id]) || "" : "";
                const assign = (map, v, ok) => edit((s) => {
                  const m = { ...(s[map] || {}) };
                  for (const i of its) if (ok(i)) { if (v) m[i.id] = v; else delete m[i.id]; }
                  const n = { ...s, [map]: m }; if (!Object.keys(m).length) delete n[map]; return n;
                });
                return (<>
                  <div className="row idf">
                    <label className="szf"><span>Layer</span>
                      <select aria-label="Layer" value={layers.some((l) => l.id === lyVal) ? lyVal : ""} disabled={locked} onChange={(e) => assign("lyr", e.target.value, () => true)}>
                        <option value="">None</option>{layers.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
                    {surfs.size > 0 && (
                      <label className="szf"><span>Finish</span>
                        <select aria-label="Finish" value={opts.some((f) => f.id === finVal) ? finVal : ""} disabled={locked} onChange={(e) => assign("fin", e.target.value, (i) => finishSurface(i) && (!e.target.value || opts.find((f) => f.id === e.target.value)?.surface === finishSurface(i)))}>
                          <option value="">None</option>{opts.map((f) => <option key={f.id} value={f.id}>{f.name}{surfs.size > 1 ? ` (${f.surface})` : ""}</option>)}</select></label>)}
                  </div>
                  {surfs.size > 0 && !opts.length && <div className="note">No {[...surfs].join(" or ")} finishes yet. <button onClick={() => setPanel("layers")}>Add one</button></div>}
                </>);
              })()}
              {single?.userKind === "outlet" && (
                <div className="row idf">
                  <label className="szf"><span>Amps</span>
                    <input key={"oa" + single.id + single.amps} type="number" min="1" max="400" step="1" list="amp-choices" aria-label="Amps" defaultValue={single.amps} disabled={locked}
                      onBlur={(e) => { const v = Math.round(parseFloat(e.target.value)); if (v > 0 && v !== single.amps) sync.edit((s) => ({ ...s, outlets: s.outlets.map((o) => (o.id === single.id ? { ...o, amps: v } : o)) })); else e.target.value = single.amps; }}
                      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /><em>A</em></label>
                  <datalist id="amp-choices">{AMP_CHOICES.map((a) => <option key={a} value={a} />)}</datalist>
                  <label className="szf"><span>Volts</span>
                    <select aria-label="Volts" value={single.volts} disabled={locked} onChange={(e) => sync.edit((s) => ({ ...s, outlets: s.outlets.map((o) => (o.id === single.id ? { ...o, volts: +e.target.value } : o)) }))}>
                      <option value={120}>120V</option><option value={240}>240V</option></select></label>
                </div>)}
              {single && single.userKind !== "outlet" && (() => {
                const [w, d] = sizeOf(single, st1); const mv = [];
                if (Math.abs(st1.dx) >= 0.25) mv.push(`${fmt(Math.abs(st1.dx))} ${st1.dx > 0 ? "right" : "left"}`);
                if (Math.abs(st1.dy) >= 0.25) mv.push(`${fmt(Math.abs(st1.dy))} ${st1.dy > 0 ? "up" : "down"}`);
                const field = (lab, val, key) => (
                  <label className="szf"><span>{lab}</span>
                    <input key={key + val.toFixed(1)} type="number" min="1" step="0.5" inputMode="decimal" aria-label={lab} defaultValue={+val.toFixed(1)} disabled={locked}
                      onBlur={(e) => { const v = parseFloat(e.target.value); if (v > 0 && Math.abs(v - val) > 0.04) setSize1(single.id, key, v); }}
                      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /><em>in</em></label>);
                return (<>
                  <dl className="kv"><dt>Size</dt><dd>{fmt(w)} × {fmt(d)}</dd><dt>Moved</dt><dd>{mv.length ? mv.join(", ") : "Not moved"}</dd><dt>Rotation</dt><dd>{((st1.rot % 360) + 360) % 360}°</dd></dl>
                  <div className="sizer">{field("Width", w, "w")}{field("Depth", d, "d")}
                    {(Math.abs(st1.sx - 1) > 1e-6 || Math.abs(st1.sy - 1) > 1e-6) && <button onClick={() => originalSize(single.id)} disabled={locked}>Original size</button>}</div>
                  {single.static && single.prims[0].t === "x" && !single.dupOf && (
                    <label className="szf" style={{ display: "block" }}><span>Label text</span>
                      <textarea key={single.prims[0].s} rows={2} style={{ width: "100%", font: "13px inherit", marginTop: 4 }} defaultValue={single.prims[0].s} disabled={locked}
                        onBlur={(e) => { const v = e.target.value; if (v !== single.prims[0].s) sync.edit((s) => ({ ...s, txt: { ...(s.txt || {}), [single.id]: v } })); }} /></label>)}
                  {!canResize(single.id) && <div className="empty">Resize handles show when the item is turned to a multiple of 90°. You can still type a size above.</div>}
                </>);
              })()}
              <div className="row">
                <button disabled={locked} onClick={() => rotateSel(90)} title="Rotate counterclockwise (R)">⟲ 90°</button>
                <button disabled={locked} onClick={() => rotateSel(-90)} title="Rotate clockwise (Shift+R)">⟳ 90°</button>
                <button disabled={locked} onClick={() => rotateSel(15)}>⟲ 15°</button>
                <button disabled={locked} onClick={() => rotateSel(-15)}>⟳ 15°</button>
              </div>
              <div className="row">
                <button disabled={locked} onClick={dupSel} title="Ctrl+D">Duplicate</button>
                <button disabled={locked} onClick={resetSel} title="Return to its original spot">Put back</button>
                <button disabled={locked} onClick={removeSel} title="Delete key">Remove</button>
              </div>
            </>)}
          </div>
          <div className="list">
            <input type="search" placeholder="Find an item…" aria-label="Find an item" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <ul>
              {listItems.map((it) => {
                const t = tOf(cur, it.id); const moved = t.dx || t.dy || t.rot || t.sx !== 1 || t.sy !== 1 || it.dupOf;
                return (
                  <li key={it.id} className="lrow" aria-current={selected.has(it.id) ? "true" : "false"}>
                    <input className="ltag" aria-label={`Letter for ${dname(it, t)}`} title="Letter shown on the plan" placeholder="·" maxLength={3} disabled={locked}
                      key={"g" + it.id + (it.tag || "")} defaultValue={it.tag || ""}
                      onFocus={() => setSelected(new Set([it.id]))}
                      onBlur={(e) => setMeta("tags", it.id, e.target.value.trim().toUpperCase(), it.tag || "")}
                      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = it.tag || ""; e.currentTarget.blur(); } }} />
                    <input className="lname" aria-label={`Name of ${dname(it, t)}`} title="Click to rename" maxLength={120} disabled={locked}
                      key={"n" + it.id + dname(it, t)} defaultValue={dname(it, t)}
                      onFocus={() => setSelected(new Set([it.id]))}
                      onBlur={(e) => setMeta("names", it.id, e.target.value.trim(), dname(it, t))}
                      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = dname(it, t); e.currentTarget.blur(); } }} />
                    {it.dupOf && <span className="copy">copy</span>}
                    {moved && <span className="moved">{it.dupOf ? "added" : "moved"}</span>}
                    <button className="lsel" aria-label={`Select ${dname(it, t)}`} title="Select (Shift adds to selection)" onClick={(e) => setSelected(e.shiftKey ? (() => { const n = new Set(selected); n.has(it.id) ? n.delete(it.id) : n.add(it.id); return n; })() : new Set([it.id]))}>◎</button>
                  </li>
                );
              })}
              {removed.length > 0 && !locked && <li><button onClick={() => sync.edit((s) => removed.reduce((n, i) => setT(n, i.id, { hidden: false }), s))}>Bring back {removed.length} removed item{removed.length > 1 ? "s" : ""}</button></li>}
            </ul>
          </div>
          <div className="foot">
            <div className="row">
              <button onClick={() => download("layout.json", JSON.stringify(cur), "application/json")}>Save layout file</button>
              <button onClick={() => fileRef.current.click()} disabled={locked}>Open layout file</button>
              <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={openFile} />
            </div>
            <div className="row">
              {confirmReset ? (
                <span className="confirm">Drop your unsaved changes?
                  <button onClick={() => { sync.replace(shared.state); setSelected(new Set()); setConfirmReset(false); toast("Back to the layout saved for everyone. Undo brings your changes back."); }}>Yes, reset</button>
                  <button onClick={() => setConfirmReset(false)}>Cancel</button></span>
              ) : <button onClick={() => setConfirmReset(true)} disabled={!dirty || locked}>Discard my changes</button>}
            </div>
            <div>Your changes are kept in this browser as you work. “Save for everyone” makes them the layout everyone with access sees.</div>
          </div>
        </aside>
      </div>

      {panel === "history" && <HistoryPanel api={api} planId={planId} canRestore={!readOnly} currentRev={shared.rev}
        onPreview={(p) => { setPreview(p); setSelected(new Set()); setPanel(null); }} onClose={() => setPanel(null)} />}
      {panel === "layers" && <LayersPanel cur={cur} edit={sync.edit} canEdit={!readOnly && !locked} onClose={() => setPanel(null)} />}
      {panel === "share" && <SharePanel api={api} planId={planId} onClose={() => setPanel(null)} />}
    </div>
  );
}
