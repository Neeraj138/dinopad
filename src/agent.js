// dino's hands: executes the canvas commands dino sends, with a visible cursor.
import { AssetRecordType, Box, b64Vecs, createShapeId, getIndices, toRichText } from 'tldraw';
import { digest, short, userMarks } from './digest.js';
import { presence, ui, pulse } from './store.js';
// Style rules that used to be enforced in code (no connectors to headings or between far-apart shapes). Off while testing a mechanics-only guide.
const STYLE_RULES = false;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const live = () => !document.hidden;
const sid = id => createShapeId(short(id));
const COLORS = new Set(['black', 'grey', 'violet', 'light-violet', 'blue', 'light-blue', 'green', 'light-green', 'yellow', 'orange', 'red', 'light-red', 'white']);
const col = c => (COLORS.has(c) ? c : c === 'purple' ? 'violet' : c === 'pink' ? 'violet' : 'black');
const SIZES = new Set(['s', 'm', 'l', 'xl']);
const FONTS = new Set(['draw', 'sans', 'serif', 'mono']);
const GEOS = new Set(['rectangle', 'ellipse', 'diamond', 'cloud', 'hexagon', 'triangle', 'star', 'oval', 'trapezoid', 'rhombus', 'arrow-right', 'arrow-left', 'arrow-up', 'arrow-down', 'x-box', 'check-box', 'heart', 'octagon', 'pentagon']);

// Estimate an item's footprint before it exists (cards grow to fit their text).
function estimate(it) {
  const w = it.w || (it.type === 'card' ? 360 : it.type === 'caption' ? 280 : it.type === 'code' ? 420 : it.type === 'ask' ? 360 : it.type === 'text' ? Math.min(900, (it.text || '').length * (it.size === 'xl' ? 22 : it.size === 'l' ? 16 : 11)) : 200);
  let h = it.h;
  if (!h) {
    const chars = (it.text || it.question || '').length + (it.title ? 30 : 0);
    const perLine = Math.max(10, w / 8.2);
    if (it.type === 'card') h = 56 + Math.ceil(chars / perLine) * 22 + ((it.text || '').split('\n').length - 1) * 8;
    else if (it.type === 'code') h = 40 + (it.text || '').split('\n').length * 19;
    else if (it.type === 'ask') h = 70 + Math.ceil((it.options || []).length / 2) * 40;
    else if (it.type === 'caption') h = 22 * Math.ceil(chars / (w / 7.5));
    else if (it.type === 'text') h = (it.size === 'xl' ? 56 : it.size === 'l' ? 42 : 30) * (it.text || '').split('\n').length;
    else if (it.points) { const ys = it.points.map(p => p[1]); h = Math.max(...ys) - Math.min(...ys); }
    else h = 120;
  }
  if (it.type === 'diagram') {
    const nodes = (it.nodes || []).map(n => ({ ...n, size: nodeSize(n) }));
    if (!nodes.length) return { x: it.x || 0, y: it.y || 0, w: 10, h: 10 };
    const L = layoutDiagram(nodes, it.edges || [], it.layout);
    return { x: it.x || 0, y: it.y || 0, w: L.w, h: L.h + (it.title ? 56 : 0) };
  }
  let x = it.x || 0, y = it.y || 0;
  if (it.points) { const xs = it.points.map(p => p[0]), ys = it.points.map(p => p[1]); x = Math.min(...xs); y = Math.min(...ys); return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }; }
  if (it.type === 'image' && it.caption) h = (h || (w * 0.66)) + 40;
  return { x, y, w, h };
}

// ---- diagrams: dino says what connects to what; Dinopad measures and lays it out ----
const DGAP = { flow: [96, 44], tree: [56, 84], row: [64, 0], timeline: [72, 0] };
function nodeSize(n) {
  const lines = String(n.label || n.id).split('\n');
  const longest = Math.max(...lines.map(l => l.length));
  const w = n.w || Math.max(150, Math.min(260, longest * 10.5 + 44));
  const per = Math.max(8, Math.floor((w - 32) / 10.5));
  const rows = lines.reduce((k, l) => k + Math.max(1, Math.ceil(l.length / per)), 0);
  return { w, h: n.h || Math.max(72, rows * 26 + 34) };
}
// Layered layout (longest-path layers, a few barycenter sweeps to cut crossings).
export function layoutDiagram(nodes, edges, mode = 'flow') {
  const ids = nodes.map(n => n.id), byId = new Map(nodes.map(n => [n.id, n]));
  const out = new Map(ids.map(i => [i, []])), inn = new Map(ids.map(i => [i, []]));
  // drop back edges (cycles) for layering: DFS order
  const state = new Map(), forward = [];
  const dfs = u => { state.set(u, 1); for (const e of edges.filter(e => e.from === u && byId.has(e.to))) { if (state.get(e.to) === 1) continue; forward.push(e); if (!state.get(e.to)) dfs(e.to); } state.set(u, 2); };
  for (const i of ids) if (!state.get(i)) dfs(i);
  for (const e of forward) { out.get(e.from).push(e.to); inn.get(e.to).push(e.from); }
  const layer = new Map();
  const depth = i => { if (layer.has(i)) return layer.get(i); layer.set(i, 0); const d = inn.get(i).length ? Math.max(...inn.get(i).map(depth)) + 1 : 0; layer.set(i, d); return d; };
  if (mode === 'row' || mode === 'timeline') ids.forEach((i, k) => layer.set(i, k)); else ids.forEach(depth);
  const L = Math.max(...[...layer.values()]) + 1;
  let layers = Array.from({ length: L }, (_, k) => ids.filter(i => layer.get(i) === k));
  const pos = () => { const m = new Map(); layers.forEach(ls => ls.forEach((i, k) => m.set(i, k))); return m; };
  for (let sweep = 0; sweep < 4; sweep++) {
    const p = pos();
    layers = layers.map((ls, k) => {
      const nb = i => (sweep % 2 === 0 ? inn.get(i) : out.get(i)).filter(j => layer.get(j) !== k);
      const bc = i => { const n = nb(i); return n.length ? n.reduce((a, j) => a + p.get(j), 0) / n.length : p.get(i); };
      return [...ls].sort((a, b) => bc(a) - bc(b));
    });
  }
  let [gMain, gCross] = DGAP[mode] || DGAP.flow;
  const vertical = mode === 'tree';
  // labelled links need room for their words between the layers
  const longest = Math.max(0, ...edges.filter(e => e.label).map(e => String(e.label).length));
  if (longest) gMain = vertical ? Math.max(gMain, 140) : Math.max(gMain, Math.min(320, longest * 12 + 90));
  const size = new Map(nodes.map(n => [n.id, n.size]));
  const thick = layers.map(ls => Math.max(...ls.map(i => vertical ? size.get(i).h : size.get(i).w)));
  const spans = layers.map(ls => ls.reduce((a, i) => a + (vertical ? size.get(i).w : size.get(i).h), 0) + gCross * (ls.length - 1));
  const span = Math.max(...spans);
  const at = new Map();
  let main = 0;
  layers.forEach((ls, k) => {
    let cross = (span - spans[k]) / 2;
    for (const i of ls) {
      const sz = size.get(i);
            if (vertical) at.set(i, { x: cross, y: main + (thick[k] - sz.h) / 2 });
      else at.set(i, { x: main + (thick[k] - sz.w) / 2, y: cross });
      cross += (vertical ? sz.w : sz.h) + gCross;
    }
    main += thick[k] + gMain;
  });
  const all = [...at.entries()].map(([i, p]) => ({ ...p, ...size.get(i) }));
  return { at, w: Math.max(...all.map(a => a.x + a.w)), h: Math.max(...all.map(a => a.y + a.h)), layers };
}

// ---- arrow routing: try bends, label positions and elbows; keep the cleanest ----
// Score = shapes the line runs through (worst), label area on top of other things, near-misses, length.
export function arrowCost(editor, id) {
  const ends = new Set(editor.getBindingsFromShape(id, 'arrow').map(b => b.toId));
  const tf = editor.getShapePageTransform(id), g = editor.getShapeGeometry(id);
  const kids = g.children || [g];
  const pts = []; // the line, resampled every 8px so no box can slip between samples
  for (const c of kids.filter(c => !c.isLabel)) {
    const v = c.vertices.map(p => tf.applyToPoint(p));
    for (let i = 0; i < v.length; i++) {
      pts.push(v[i]);
      if (i < v.length - 1) { const d = Math.hypot(v[i + 1].x - v[i].x, v[i + 1].y - v[i].y), n = Math.max(1, Math.ceil(d / 8)); for (let k = 1; k < n; k++) pts.push({ x: v[i].x + (v[i + 1].x - v[i].x) * k / n, y: v[i].y + (v[i + 1].y - v[i].y) * k / n }); }
    }
  }
  const lab = kids.find(c => c.isLabel);
  let lb = null;
  if (lab && lab.bounds.w > 2) { const p = tf.applyToPoint({ x: lab.bounds.x, y: lab.bounds.y }); lb = { minX: p.x - 6, minY: p.y - 4, maxX: p.x + lab.bounds.w + 6, maxY: p.y + lab.bounds.h + 4 }; }
  // ignore the first/last 30px of line: that's where it legitimately meets its own ends
  let run = 0; const mid = pts.filter((p, i) => { if (i) run += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y); return run > 30; });
  let total = 0; for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  const body = [...mid];
  // trim the last 30px too
  let tail = 0; for (let i = body.length - 1; i > 0 && tail < 30; i--) { tail += Math.hypot(body[i].x - body[i - 1].x, body[i].y - body[i - 1].y); body.pop(); }
  let cross = 0, near = 0, label = 0;
  for (const o of editor.getCurrentPageShapes()) {
    if (o.id === id) continue;
    if (o.type === 'arrow') { // other arrows: don't put labels on each other, or this line through their label
      const og = editor.getShapeGeometry(o.id), ol = (og.children || []).find(c => c.isLabel);
      if (!ol || ol.bounds.w < 3) continue;
      const otf = editor.getShapePageTransform(o.id), p0 = otf.applyToPoint({ x: ol.bounds.x, y: ol.bounds.y });
      const r = { minX: p0.x - 4, minY: p0.y - 4, maxX: p0.x + ol.bounds.w + 4, maxY: p0.y + ol.bounds.h + 4 };
      if (body.some(p => p.x > r.minX && p.x < r.maxX && p.y > r.minY && p.y < r.maxY)) near += 2;
      if (lb) { const w = Math.min(lb.maxX, r.maxX) - Math.max(lb.minX, r.minX), h = Math.min(lb.maxY, r.maxY) - Math.max(lb.minY, r.minY); if (w > 0 && h > 0) label += w * h * 2; }
      continue;
    }
    const ob = editor.getShapePageBounds(o.id); if (!ob) continue;
    const mine = ends.has(o.id);
    if (!mine) {
      const inner = ob.clone().expandBy(-3), halo = ob.clone().expandBy(16);
      if (body.some(p => inner.containsPoint(p))) cross++;
      else if (body.some(p => halo.containsPoint(p))) near++;
    }
    if (lb) { const w = Math.min(lb.maxX, ob.maxX) - Math.max(lb.minX, ob.minX), h = Math.min(lb.maxY, ob.maxY) - Math.max(lb.minY, ob.minY); if (w > 0 && h > 0) label += w * h * (mine ? 0.5 : 1); }
  }
  return { cross, near, label: Math.round(label), len: Math.round(total), score: cross * 10000 + label * 1.5 + near * 400 + total * 0.25 };
}
export function routeArrow(editor, id, { connector = false } = {}) {
  const s = editor.getShape(id); if (!s || s.type !== 'arrow') return null;
  const hasLabel = !!(s.props.richText?.content?.[0]?.content?.length);
  const binds = editor.getBindingsFromShape(id, 'arrow');
  const bs = binds.find(x => x.props.terminal === 'start'), be = binds.find(x => x.props.terminal === 'end');
  const A = bs && editor.getShapePageBounds(bs.toId), B = be && editor.getShapePageBounds(be.toId);
  const len = A && B ? Math.hypot(B.center.x - A.center.x, B.center.y - A.center.y) : 300;
  // where on each box the line attaches: centre (tldraw clips to the edge), or a side midpoint
  const SIDES = { c: { x: 0.5, y: 0.5 }, r: { x: 1, y: 0.5 }, l: { x: 0, y: 0.5 }, t: { x: 0.5, y: 0 }, b: { x: 0.5, y: 1 } };
  // connectors (the violet thread) leave from a facing side and stay nearly straight
  const pairs = !bs || !be ? [['keep', 'keep']] : connector ? [['keep', 'keep'], ['b', 't'], ['r', 'l'], ['t', 'b'], ['l', 'r'], ['b', 'l'], ['r', 't']] : [['keep', 'keep'], ['c', 'c'], ['r', 'r'], ['l', 'l'], ['t', 't'], ['b', 'b'], ['r', 'l'], ['l', 'r'], ['b', 't'], ['t', 'b']];
  const fr = connector ? [0, 0.06, -0.06, 0.12, -0.12] : [0, 0.08, -0.08, 0.16, -0.16, 0.28, -0.28, 0.42, -0.42, 0.6, -0.6];
  const lps = hasLabel ? [0.5, 0.33, 0.67, 0.2, 0.8] : [0.5];
  const orig = { start: bs && { ...bs.props }, end: be && { ...be.props } };
  const setAnchors = (sa, ea) => {
    if (!bs || !be) return;
    const pick = (o, k) => (k === 'keep' ? { normalizedAnchor: o.normalizedAnchor, isPrecise: o.isPrecise } : { normalizedAnchor: SIDES[k], isPrecise: k !== 'c' });
    editor.updateBinding({ ...editor.getBinding(bs.id), props: { ...orig.start, ...pick(orig.start, sa) } });
    editor.updateBinding({ ...editor.getBinding(be.id), props: { ...orig.end, ...pick(orig.end, ea) } });
  };
  let best = null;
  editor.run(() => {
    for (const [sa, ea] of pairs) {
      setAnchors(sa, ea);
      const kinds = connector ? ['arc'] : ['arc', 'elbow'];
      let straight = null; // visible length of the straight line for this anchor pair (f = 0 comes first)
      for (const kind of kinds) for (const f of kind === 'arc' ? fr : [0]) for (const lp of lps) for (const mid of kind === 'elbow' ? [0.5, 0.25, 0.75] : [0.5]) {
        const t = { kind, bend: Math.round(f * len), labelPosition: lp, elbowMidPoint: mid };
        // a bend sized from the centre distance turns a short arrow between close boxes into a U: cap it by the visible length
        if (kind === 'arc' && f !== 0 && straight != null && Math.abs(t.bend) > straight * 0.3) continue;
        editor.updateShape({ id, type: 'arrow', props: t });
        const c = arrowCost(editor, id);
        if (kind === 'arc' && f === 0 && straight == null) straight = c.len;
        const score = c.score + Math.abs(f) * 160 + (kind === 'elbow' ? 90 : 0) + (sa === 'keep' ? 0 : connector ? 10 : 50) + (connector ? c.len * 0.6 : 0);
        if (!best || score < best.score) best = { ...t, sa, ea, ...c, score };
        if (best.cross === 0 && best.label === 0 && best.near === 0 && sa === 'keep' && f === 0) break;
      }
    }
    setAnchors(best.sa, best.ea);
    editor.updateShape({ id, type: 'arrow', props: { kind: best.kind, bend: best.bend, labelPosition: best.labelPosition, elbowMidPoint: best.elbowMidPoint } });
  }, { history: 'ignore' });
  return best;
}

export function makeAgent(editor, { onFresh }) {
  const agentMeta = (extra = {}) => ({ by: 'agent', at: Date.now(), ...extra });

  // ---- presence: the cursor glides to where the work happens ----
  async function moveTo(x, y, label) {
    presence.set({ visible: true, x, y, ...(label ? { label } : {}) });
    if (live()) await sleep(170);
  }
  async function reveal(id) {
    const s = editor.getShape(id);
    if (!s) return; // deleted while it was being drawn
    if (!live()) { editor.updateShape({ id, type: s.type, opacity: 1 }); return; }
    if (['card', 'caption', 'code', 'ask', 'you'].includes(s.type)) editor.updateShape({ id, type: s.type, opacity: 1 }); // HTML shapes fade in via CSS
    else editor.animateShapes([{ id, type: s.type, opacity: 1 }], { animation: { duration: 240 } });
    await sleep(105);
    const now = editor.getShape(id); // an animation can be cancelled by a resize; never leave ink invisible
    setTimeout(() => { const z = editor.getShape(id); if (z && z.opacity < 1 && !z.meta?.markFor) editor.updateShape({ id, type: z.type, opacity: 1 }); }, 400);
    void now;
  }
  function overlaps(box, pad = 36) {
    const b = new Box(box.x - pad, box.y - pad, box.w + pad * 2, box.h + pad * 2);
    return editor.getCurrentPageShapes().filter(s => s.type !== 'arrow').map(s => editor.getShapePageBounds(s.id)).filter(sb => sb && sb.collides(b));
  }
  function resolveOrigin(origin, items) {
    const ext = items.filter(i => !['arrow', 'connect'].includes(i.type)).map(estimate);
    const minX = Math.min(0, ...ext.map(e => e.x)), minY = Math.min(0, ...ext.map(e => e.y));
    const W = Math.max(40, ...ext.map(e => e.x + e.w)) - minX, H = Math.max(40, ...ext.map(e => e.y + e.h)) - minY;
    if (origin && Number.isFinite(origin.x) && Number.isFinite(origin.y) && !origin.near) return { x: origin.x, y: origin.y };
    let anchor = origin?.near ? editor.getShapePageBounds(sid(origin.near)) : null;
    let side = origin?.side || 'right';
    if (!anchor) { // default: next to the user's latest note, else below everything
      const notes = editor.getCurrentPageShapes().filter(s => s.type === 'you').sort((a, b) => (b.meta?.at || 0) - (a.meta?.at || 0));
      anchor = notes[0] ? editor.getShapePageBounds(notes[0].id) : null;
      if (!anchor) { const all = editor.getCurrentPageBounds(); if (!all) return { x: 0, y: 0 }; anchor = all; side = 'below'; }
    }
    const gap = origin?.gap ?? 90;
    let x = side === 'right' ? anchor.maxX + gap : side === 'left' ? anchor.minX - gap - W : anchor.minX;
    let y = side === 'below' ? anchor.maxY + gap : side === 'above' ? anchor.minY - gap - H : anchor.minY;
    for (let i = 0; i < 60; i++) {
      const hit = overlaps({ x: x + minX, y: y + minY, w: W, h: H });
      if (!hit.length) break;
      if (side === 'right' || side === 'left') x = Math.max(x, Math.max(...hit.map(h => h.maxX)) + gap * 0.6 - (side === 'left' ? 0 : 0));
      else y = Math.max(...hit.map(h => h.maxY)) + gap * 0.6;
      if (side === 'right' && i > 3) { y = Math.max(...hit.map(h => h.maxY)) + gap * 0.6; x = anchor.maxX + gap; }
    }
    return { x: x - minX, y: y - minY };
  }

  function pointOf(ref, o) {
    if (ref && typeof ref === 'object' && Number.isFinite(ref.x)) return { point: { x: o.x + ref.x, y: o.y + ref.y } };
    const s = editor.getShape(sid(ref));
    if (!s) throw new Error(`no shape "${ref}" to connect to`);
    return { point: editor.getShapePageBounds(s.id).center, shape: s };
  }

  async function makeArrow(it, o, connector) {
    const a = pointOf(it.from, o), b = pointOf(it.to, o);
    const id = sid(it.id || `${connector ? 'link' : 'arrow'}-${short(a.shape?.id || 'p')}-${short(b.shape?.id || 'p')}-${Math.random().toString(36).slice(2, 6)}`);
    if (editor.getShape(id)) throw new Error(`id "${it.id}" is already on the board — choose a new id`);
    const dx = b.point.x - a.point.x, dy = b.point.y - a.point.y;
    const bend = it.bend ?? (connector ? (Math.abs(dy) < 20 || Math.abs(dx) < 20 ? 0 : Math.sign(dx * dy) * Math.min(60, Math.hypot(dx, dy) * 0.12)) : 0);
    editor.createShape({
      id, type: 'arrow', x: a.point.x, y: a.point.y, opacity: 0, meta: agentMeta({ connector: !!connector }),
      props: {
        start: { x: 0, y: 0 }, end: { x: dx, y: dy }, bend,
        color: connector ? 'violet' : col(it.color), dash: connector ? 'solid' : (it.dash || 'draw'), size: connector ? 's' : (it.size || 's'),
        arrowheadStart: 'none', arrowheadEnd: connector ? 'none' : 'arrow', font: FONTS.has(it.font) ? it.font : 'draw',
        richText: toRichText(it.label || ''),
      },
    });
    // Connectors read like a tree: they leave the parent from the facing edge and land on the child's facing edge.
    let sa = { x: 0.5, y: 0.5 }, ea = { x: 0.5, y: 0.5 }, precise = false;
    if (connector && a.shape && b.shape) {
      const A = editor.getShapePageBounds(a.shape.id), B = editor.getShapePageBounds(b.shape.id);
      if (A && B) {
        precise = true;
        if (B.minY >= A.maxY - 10) { sa = { x: Math.min(0.85, Math.max(0.15, (B.center.x - A.minX) / A.w)), y: 1 }; ea = { x: 0.5, y: 0 }; }
        else if (A.minY >= B.maxY - 10) { sa = { x: 0.5, y: 0 }; ea = { x: Math.min(0.85, Math.max(0.15, (A.center.x - B.minX) / B.w)), y: 1 }; }
        else if (B.minX >= A.maxX - 10) { sa = { x: 1, y: Math.min(0.8, Math.max(0.2, (B.center.y - A.minY) / A.h)) }; ea = { x: 0, y: 0.5 }; }
        else if (A.minX >= B.maxX - 10) { sa = { x: 0, y: 0.5 }; ea = { x: 1, y: Math.min(0.8, Math.max(0.2, (A.center.y - B.minY) / B.h)) }; }
        else precise = false;
      }
    }
    if (precise && it.bend === undefined) {
      const s0 = editor.getShape(id);
      const A = editor.getShapePageBounds(a.shape.id), B = editor.getShapePageBounds(b.shape.id);
      const adx = (B.minX + ea.x * B.w) - (A.minX + sa.x * A.w), ady = (B.minY + ea.y * B.h) - (A.minY + sa.y * A.h);
      const flat = Math.abs(ady) < 60 || Math.abs(adx) < 60; // nearly straight already: keep it straight
      editor.updateShape({ id, type: 'arrow', props: { bend: flat ? 0 : Math.sign(s0.props.bend || 1) * Math.min(24, Math.abs(s0.props.bend)) } });
    }
    const binds = [];
    if (a.shape) binds.push({ type: 'arrow', fromId: id, toId: a.shape.id, props: { terminal: 'start', normalizedAnchor: sa, isPrecise: precise, isExact: false, snap: 'none' } });
    if (b.shape) binds.push({ type: 'arrow', fromId: id, toId: b.shape.id, props: { terminal: 'end', normalizedAnchor: ea, isPrecise: precise, isExact: false, snap: 'none' } });
    if (binds.length) editor.createBindings(binds);
    await moveTo(b.point.x, b.point.y);
    await reveal(id);
    return id;
  }

  async function makeImage(it, o, id) {
    let src = it.dataURL;
    if (!src && it.svg) src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(it.svg)));
    if (!src) throw new Error(`image "${it.id}" needs url or svg`);
    const img = await new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
    if (!img) throw new Error(`image "${it.id}" could not be decoded`);
    const nw = img.naturalWidth || 400, nh = img.naturalHeight || 300;
    // Photos sit in rows, so they share one shape: a centred 4:3 crop unless the item gives its own h.
    const w = it.w || Math.min(nw, 420);
    const photo = !it.svg && !it.h;
    const h = it.h || (photo ? Math.round(w * 0.75) : Math.round(w * nh / nw));
    let crop = null;
    if (photo) {
      const want = 0.75, have = nh / nw;
      if (have > want + 0.01) { const k = want / have; crop = { topLeft: { x: 0, y: (1 - k) / 2 }, bottomRight: { x: 1, y: (1 + k) / 2 } }; }
      else if (have < want - 0.01) { const k = have / want; crop = { topLeft: { x: (1 - k) / 2, y: 0 }, bottomRight: { x: (1 + k) / 2, y: 1 } }; }
    }
    const assetId = AssetRecordType.createId();
    const mimeType = (src.match(/^data:([^;,]+)/) || [])[1] || 'image/png';
    editor.createAssets([{ id: assetId, typeName: 'asset', type: 'image', props: { name: it.id || 'image', src, w: nw, h: nh, mimeType, isAnimated: mimeType === 'image/gif' }, meta: {} }]);
    const x = o.x + (it.x || 0), y = o.y + (it.y || 0);
    await moveTo(x + w / 2, y + h / 2);
    editor.createShape({ id, type: 'image', x, y, opacity: 0, meta: agentMeta({ caption: it.caption || '', credit: it.credit || '' }), props: { assetId, w, h, ...(crop ? { crop } : {}) } });
    await reveal(id);
    let below = y + h + 6;
    if (it.credit) { // a small photo credit tucked under the picture
      const crid = sid(short(id) + '-credit');
      editor.createShape({ id: crid, type: 'caption', x, y: below, opacity: 0, meta: agentMeta({ captionFor: short(id), credit: true }), props: { w, h: 16, text: it.credit } });
      await reveal(crid);
      below += 22;
    }
    if (it.caption) {
      const cid = sid(short(id) + '-cap');
      editor.createShape({ id: cid, type: 'caption', x, y: below + 4, opacity: 0, meta: agentMeta({ captionFor: short(id) }), props: { w: Math.max(200, w), h: 24, text: String(it.caption).replace(/^\s*✦\s*/, '') } });
      await reveal(cid);
    }
  }

  async function makeDiagram(it, o) {
    const nodes = (it.nodes || []).filter(n => n && n.id).map(n => ({ ...n, id: String(n.id) }));
    if (!nodes.length) throw new Error(`diagram "${it.id}" has no nodes`);
    const taken = nodes.filter(n => editor.getShape(sid(n.id)));
    if (taken.length) throw new Error(`diagram "${it.id}": node ids already on the board: ${taken.map(n => n.id).join(', ')}`);
    const x0 = o.x + (it.x || 0); let y0 = o.y + (it.y || 0);
    if (it.title) { // an optional heading above the diagram
      const tid = sid(`${it.id}-title`);
      if (!editor.getShape(tid)) {
        await moveTo(x0, y0 + 12);
        editor.createShape({ id: tid, type: 'text', x: x0, y: y0, opacity: 0, meta: agentMeta({ diagram: it.id }), props: { richText: toRichText(String(it.title)), size: 'l', font: 'draw', color: 'black', textAlign: 'start', autoSize: true, w: 8, scale: 1 } });
        await reveal(tid);
      }
      y0 += 56;
    }
    // 1. create every box invisibly so it can grow to fit its label, then measure the real sizes
    for (const n of nodes) {
      const { w, h } = nodeSize(n);
      editor.createShape({ id: sid(n.id), type: 'geo', x: x0, y: y0, opacity: 0, meta: agentMeta({ diagram: it.id }), props: { geo: GEOS.has(n.geo) ? n.geo : 'rectangle', w, h, richText: toRichText(String(n.label ?? n.id)), color: col(n.color || 'black'), labelColor: 'black', fill: ['none', 'semi', 'solid', 'pattern'].includes(n.fill) ? n.fill : 'semi', dash: ['draw', 'solid', 'dashed', 'dotted'].includes(n.dash) ? n.dash : 'draw', size: 's', font: FONTS.has(n.font) ? n.font : (FONTS.has(it.font) ? it.font : 'draw'), align: 'middle', verticalAlign: 'middle' } });
    }
    await sleep(30);
    for (const n of nodes) { const b = editor.getShapePageBounds(sid(n.id)); n.size = { w: b.w, h: b.h }; }
    // 2. lay out with the real sizes
    const L = layoutDiagram(nodes, it.edges || [], it.layout);
    editor.run(() => { for (const n of nodes) { const p = L.at.get(n.id); editor.updateShape({ id: sid(n.id), type: 'geo', x: x0 + p.x, y: y0 + p.y }); } }, { history: 'ignore' });
    // 3. draw it in reading order: layer by layer, the cursor visiting each box
    for (const ls of L.layers) for (const i of ls) {
      const b = editor.getShapePageBounds(sid(i));
      await moveTo(b.center.x, b.center.y);
      await reveal(sid(i));
    }
    // 4. edges, routed around the boxes. A→B plus B→A becomes one two-headed arrow ("read / write"),
    //    and repeats of the same link merge their labels, so arrows never lie on top of each other.
    const made = nodes.map(n => sid(n.id));
    const merged = [];
    for (const e of it.edges || []) {
      if (!nodes.some(n => n.id === e.from) || !nodes.some(n => n.id === e.to) || e.from === e.to) continue;
      const twin = merged.find(m => (m.from === e.from && m.to === e.to) || (m.from === e.to && m.to === e.from));
      if (!twin) { merged.push({ ...e }); continue; }
      if (twin.from !== e.from) twin.both = true;
      if (e.label && e.label !== twin.label) twin.label = twin.label ? `${twin.label} / ${e.label}` : e.label;
    }
    for (const e of merged) {
      const aid = await makeArrow({ id: e.id || `${it.id}-${e.from}-${e.to}`, from: e.from, to: e.to, label: e.label, dash: e.dash, color: e.color }, o, false);
      if (e.both) editor.updateShape({ id: aid, type: 'arrow', props: { arrowheadStart: 'arrow' } });
      const a = editor.getShape(aid);
      editor.updateShape({ id: aid, type: 'arrow', meta: { ...a.meta, diagram: it.id } });
      routeArrow(editor, aid);
      made.push(aid);
    }
    return made;
  }

  async function place(it, o) {
    const type = it.type;
    if (type === 'connect') return makeArrow(it, o, true);
    if (type === 'arrow') return makeArrow(it, o, false);
    if (!it.id) it.id = `${type}-${Math.random().toString(36).slice(2, 7)}`;
    const id = sid(it.id);
    if (type !== 'diagram' && editor.getShape(id)) throw new Error(`id "${it.id}" is already on the board — choose a new id (or use update)`);
    const x = o.x + (it.x || 0), y = o.y + (it.y || 0);
    const base = { id, x, y, opacity: 0, meta: agentMeta() };
    if (type === 'image') { await makeImage(it, o, id); return id; }
    if (type === 'diagram') return makeDiagram(it, o);
    if (type === 'sketch' || type === 'line') {
      const pts = (it.points || []).map(p => (Array.isArray(p) ? { x: p[0], y: p[1] } : p)).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
      if (pts.length < 2) throw new Error(`${type} "${it.id}" needs at least 2 points`);
      const mx = Math.min(...pts.map(p => p.x)), my = Math.min(...pts.map(p => p.y));
      const rel = pts.map(p => ({ x: p.x - mx, y: p.y - my, z: 0.5 }));
      const sx = o.x + mx, sy = o.y + my;
      await moveTo(sx + rel[0].x, sy + rel[0].y);
      if (type === 'line') {
        const idx = getIndices(rel.length);
        const points = Object.fromEntries(rel.map((p, i) => [`p${i}`, { id: `p${i}`, index: idx[i], x: p.x, y: p.y }]));
        editor.createShape({ ...base, x: sx, y: sy, type: 'line', props: { color: col(it.color), dash: it.dash || 'draw', size: SIZES.has(it.size) ? it.size : 's', spline: 'line', points } });
        await reveal(id);
        return id;
      }
      const seg = n => [{ type: 'free', path: b64Vecs.encodePoints(rel.slice(0, n)) }];
      const steps = live() ? Math.min(8, Math.max(2, Math.ceil(rel.length / 10))) : 1;
      editor.createShape({ ...base, x: sx, y: sy, opacity: 1, type: 'draw', props: { color: col(it.color), dash: 'draw', size: SIZES.has(it.size) ? it.size : 's', fill: 'none', segments: seg(Math.min(2, rel.length)), isComplete: false, isClosed: !!it.closed, isPen: false } });
      for (let k = 1; k <= steps; k++) {
        const n = Math.max(2, Math.round(rel.length * k / steps));
        const p = rel[n - 1];
        presence.set({ x: sx + p.x, y: sy + p.y });
        editor.updateShape({ id, type: 'draw', props: { segments: seg(n), isComplete: k === steps } });
        if (live()) await sleep(45);
      }
      return id;
    }
    if (type === 'card') {
      const w = it.w || 360;
      await moveTo(x + 24, y + 24);
      editor.createShape({ ...base, type: 'card', props: { w, h: 80, title: it.title || '', text: it.text || '', tone: ['read', 'note', 'done', 'question'].includes(it.tone) ? it.tone : 'note' } });
    } else if (type === 'caption') {
      await moveTo(x + 10, y + 10);
      editor.createShape({ ...base, type: 'caption', props: { w: it.w || 280, h: 24, text: String(it.text || '').replace(/^\s*✦\s*/, '') } });
    } else if (type === 'code') {
      await moveTo(x + 20, y + 20);
      editor.createShape({ ...base, type: 'code', props: { w: it.w || 420, h: 80, text: it.text || '', lang: it.lang || '' } });
    } else if (type === 'ask') {
      await moveTo(x + 20, y + 20);
      editor.createShape({ ...base, type: 'ask', props: { w: it.w || 360, h: 100, question: it.question || '', options: (it.options || []).map(String).slice(0, 6), picked: -1 } });
    } else if (type === 'text') {
      await moveTo(x, y + 10);
      editor.createShape({ ...base, type: 'text', props: { richText: toRichText(String(it.text || '')), size: SIZES.has(it.size) ? it.size : 'm', font: FONTS.has(it.font) ? it.font : 'draw', color: col(it.color), textAlign: ['start', 'middle', 'end'].includes(it.align) ? it.align : 'start', autoSize: !it.w, w: it.w || 8, scale: 1 } });
    } else if (type === 'box' || type === 'geo') {
      const w = it.w || 180, h = it.h || 100;
      await moveTo(x + w / 2, y + h / 2);
      editor.createShape({ ...base, type: 'geo', props: { geo: GEOS.has(it.geo) ? it.geo : 'rectangle', w, h, richText: toRichText(String(it.label || '')), color: col(it.color), labelColor: 'black', fill: ['none', 'semi', 'solid', 'pattern'].includes(it.fill) ? it.fill : (it.label ? 'semi' : 'none'), dash: ['draw', 'solid', 'dashed', 'dotted'].includes(it.dash) ? it.dash : 'draw', size: SIZES.has(it.size) ? it.size : 's', font: FONTS.has(it.font) ? it.font : 'draw', align: 'middle', verticalAlign: 'middle' } });
    } else throw new Error(`unknown item type "${type}"`);
    await reveal(id);
    return id;
  }

  // A note that grew (a reply landed in it) pushes dino's work below it down. The user's own shapes never move.
  function makeRoomUnder(noteId, before) {
    const nb = editor.getShapePageBounds(noteId); if (!nb || nb.maxY <= before.maxY) return [];
    const col = { minX: nb.minX - 20, maxX: nb.maxX + 20 };
    const below = editor.getCurrentPageShapes().filter(o => {
      if (o.id === noteId || o.type === 'arrow' || o.meta?.by !== 'agent') return false;
      const ob = editor.getShapePageBounds(o.id);
      return ob && ob.minY >= before.maxY - 4 && ob.maxX > col.minX && ob.minX < col.maxX;
    });
    const hit = below.filter(o => editor.getShapePageBounds(o.id).minY < nb.maxY + 24);
    if (!hit.length) return [];
    const top = Math.min(...hit.map(o => editor.getShapePageBounds(o.id).minY));
    const dy = nb.maxY + 32 - top;
    const lowest = Math.min(...below.map(o => editor.getShapePageBounds(o.id).minY));
    // move everything of dino's in that column from the first covered thing down, keeping their spacing
    const group = below.filter(o => editor.getShapePageBounds(o.id).minY >= Math.min(top, lowest));
    const ids = new Set(group.map(o => o.id));
    for (const o of group) for (const k of belongings(o.id).kids) ids.add(k);
    editor.run(() => { for (const id of ids) { const o = editor.getShape(id); if (o && o.meta?.by === 'agent') editor.updateShape({ id, type: o.type, x: o.x, y: o.y + dy }); } });
    return [...ids];
  }
  function belongings(id) {
    const k = short(id);
    const kids = editor.getCurrentPageShapes().filter(x => x.meta?.by === 'agent' && (x.meta?.captionFor === k || x.meta?.markFor === k)).map(x => x.id);
    const links = editor.getBindingsToShape(id, 'arrow').map(b => b.fromId).filter(a => editor.getShape(a)?.meta?.connector);
    return { kids, links };
  }
  const own = id => { const s = editor.getShape(sid(id)); if (!s) throw new Error(`no shape "${id}"`); if (s.meta?.by !== 'agent') throw new Error(`"${id}" is the user's — you can't change it`); return s; };

  function fitView(ids, force = false) {
    if (!ids.length || (!ui.get().follow && !force)) return;
    const boxes = ids.map(i => editor.getShapePageBounds(sid(i))).filter(Boolean);
    if (!boxes.length) return;
    const b = Box.Common(boxes);
    const vp = editor.getViewportPageBounds();
    if (vp.contains(b) && !force) return;
    ui.set({ programmaticUntil: Date.now() + 900 });
    editor.zoomToBounds(b.clone().expandBy(80), { animation: { duration: 650 }, targetZoom: Math.min(1, editor.getZoomLevel()) });
  }

  async function screenshot(ids) {
    let shapes = (ids || []).map(sid).filter(i => editor.getShape(i));
    if (!shapes.length) {
      const marks = userMarks(editor, { unsentOnly: false }).filter(m => editor.getShape(m.id)?.meta?.turn === ui.get().turn);
      const touched = marks.map(m => m.target && sid(m.target)).filter(Boolean);
      shapes = [...marks.flatMap(m => m.ids || [m.id]), ...touched].filter(i => editor.getShape(i));
      if (shapes.length) { // add context around the marks
        const b = Box.Common(shapes.map(i => editor.getShapePageBounds(i)).filter(Boolean)).expandBy(260);
        shapes = editor.getCurrentPageShapes().filter(s => { const sb = editor.getShapePageBounds(s.id); return sb && sb.collides(b); }).map(s => s.id);
      }
    }
    if (!shapes.length) { const vp = editor.getViewportPageBounds(); shapes = editor.getCurrentPageShapes().filter(s => { const sb = editor.getShapePageBounds(s.id); return sb && sb.collides(vp); }).map(s => s.id); }
    if (!shapes.length) return null;
    const b = Box.Common(shapes.map(i => editor.getShapePageBounds(i)).filter(Boolean));
    const scale = Math.max(0.2, Math.min(1.5, 1500 / Math.max(b.w, b.h)));
    const { blob } = await editor.toImage(shapes, { format: 'png', background: true, padding: 24, scale, darkMode: false });
    const buf = await blob.arrayBuffer();
    let s = ''; const u = new Uint8Array(buf);
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  }

  const ops = {
    async look({ screenshot: shot, ids }) {
      presence.set({ state: 'looking', label: 'looking at the board' });
      const turnMarks = userMarks(editor, { unsentOnly: false }).filter(m => editor.getShape(m.id)?.meta?.turn === ui.get().turn);
      pulse(ids?.length ? ids : turnMarks.flatMap(m => [...(m.ids || [m.id]), m.target]), 'look');
      const text = digest(editor, { turnMarks });
      if (!shot) return text;
      const image = await screenshot(ids);
      return image ? { text, image } : text;
    },
    async draw({ origin, items = [] }) {
      if (!Array.isArray(items) || !items.length) throw new Error('items is empty');
      presence.set({ state: 'drawing', label: presence.get().label && presence.get().state === 'drawing' ? presence.get().label : 'drawing' });
      const o = resolveOrigin(origin, items);
      const order = [...items.filter(i => !['arrow', 'connect'].includes(i.type)), ...items.filter(i => ['arrow', 'connect'].includes(i.type))];
      const made = [], errors = [], notes = [];
      for (const it of items) {
      }
      for (const it of order) {
        try { const r = await place(it, o); for (const x of [].concat(r)) made.push(short(x)); } catch (e) { errors.push(`${it.id || it.type}: ${e.message}`); }
      }
      onFresh(made);
      fitView(made);
      if (live()) await sleep(350); // let cards grow to fit their text before measuring
      const overlapsFound = [], overlapsFoundArrows = [];
      // Dinopad routes every new arrow itself (bends, label position, elbows) now that the boxes have settled.
      for (const ar of made.map(i => editor.getShape(sid(i))).filter(x => x && x.type === 'arrow')) {
        const best = items.find(i => sid(i.id || '') === ar.id && i.bend !== undefined) ? arrowCost(editor, ar.id) : routeArrow(editor, ar.id, { connector: !!ar.meta?.connector });
        const endsOf = editor.getBindingsFromShape(ar.id, 'arrow').map(b => editor.getShape(b.toId));
        if (STYLE_RULES && ar.meta?.connector && endsOf.some(x => x?.type === 'text')) { // a heading needs no thread
          editor.deleteShapes([ar.id]);
          overlapsFoundArrows.push(`connect ${short(ar.id)} skipped: headings aren't connected. Connect the card or note a thing grew from instead.`);
          continue;
        }
        if (STYLE_RULES && ar.meta?.connector && best && best.len > 420) { // the violet thread only links neighbours
          editor.deleteShapes([ar.id]);
          overlapsFoundArrows.push(`connect ${short(ar.id)} skipped: its two ends are ${best.len}px apart. Connect only things that sit next to each other, or place the new thing beside what it grows from.`);
          continue;
        }
        if (best && best.cross) overlapsFoundArrows.push(`arrow ${short(ar.id)} still runs through ${best.cross} shape(s) after automatic routing`);
        else if (best && best.label > 400) overlapsFoundArrows.push(`arrow ${short(ar.id)}'s label sits on another shape`);
      }
      const mine = made.map(i => editor.getShape(sid(i))).filter(x => x && x.type !== 'arrow');
      const others = editor.getCurrentPageShapes().filter(x => x.type !== 'arrow' && !x.meta?.markFor && x.meta?.kind !== 'pick' && x.meta?.kind !== 'reject');
      for (const a of mine) {
        const ab = editor.getShapePageBounds(a.id);
        for (const b of others) {
          if (b.id === a.id || (mine.includes(b) && b.id < a.id)) continue;
          if (a.meta?.captionFor === short(b.id) || b.meta?.captionFor === short(a.id)) continue;
          const bb = editor.getShapePageBounds(b.id);
          const w = Math.min(ab.maxX, bb.maxX) - Math.max(ab.minX, bb.minX), h = Math.min(ab.maxY, bb.maxY) - Math.max(ab.minY, bb.minY);
          if (w > 6 && h > 6) overlapsFound.push(`${short(a.id)} overlaps ${short(b.id)} (${Math.round(w)}×${Math.round(h)}px; ${short(a.id)} is now ${Math.round(ab.x)},${Math.round(ab.y)} ${Math.round(ab.w)}×${Math.round(ab.h)})`);
        }
      }
      const boxes = made.map(i => editor.getShapePageBounds(sid(i))).filter(Boolean);
      const b = boxes.length ? Box.Common(boxes) : null;
      const shapes = made.map(i => { const sh = editor.getShape(sid(i)); const bb = sh && sh.type !== 'arrow' && editor.getShapePageBounds(sh.id); return bb && { id: i, x: Math.round(bb.x), y: Math.round(bb.y), w: Math.round(bb.w), h: Math.round(bb.h) }; }).filter(Boolean).slice(0, 60);
      return { placed: made, shapes, origin: { x: Math.round(o.x), y: Math.round(o.y) }, bounds: b && { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) }, ...(errors.length ? { errors } : {}), ...(notes.length ? { notes } : {}), ...(overlapsFound.length + overlapsFoundArrows.length ? { overlaps: [...overlapsFound, ...overlapsFoundArrows].slice(0, 12), fix: 'Move your shapes apart with update {id,x,y} (cards grew to fit their text). Leave 40px+ between things.' } : {}) };
    },
    async update({ items = [] }) {
      const done = [];
      for (const u of items) {
        const s = own(u.id);
        const props = {};
        if (u.text !== undefined) {
          if (['card', 'caption', 'code'].includes(s.type)) props.text = String(u.text);
          else if ('richText' in s.props) props.richText = toRichText(String(u.text));
        }
        if (u.label !== undefined && 'richText' in s.props) props.richText = toRichText(String(u.label));
        if (u.title !== undefined && s.type === 'card') props.title = String(u.title);
        if (u.tone !== undefined && s.type === 'card') props.tone = u.tone;
        if (u.color !== undefined && 'color' in s.props) props.color = col(u.color);
        if (u.w !== undefined && 'w' in s.props) props.w = u.w;
        if (u.h !== undefined && 'h' in s.props && !['card', 'caption', 'code', 'ask'].includes(s.type)) props.h = u.h;
        const patch = { id: s.id, type: s.type, props };
        if (u.x !== undefined) patch.x = u.x;
        if (u.y !== undefined) patch.y = u.y;
        if (u.opacity !== undefined) patch.opacity = Math.max(0.1, Math.min(1, u.opacity));
        const b = editor.getShapePageBounds(s.id);
        await moveTo(b.center.x, b.center.y);
        pulse([s.id], 'touch');
        const ddx = patch.x !== undefined ? patch.x - s.x : 0, ddy = patch.y !== undefined ? patch.y - s.y : 0;
        editor.updateShape(patch);
        if (ddx || ddy) { // its captions, credit and tags move with it
          const moved = new Set(items.map(i => sid(i.id)));
          for (const kid of belongings(s.id).kids) { const k = editor.getShape(kid); if (k && !moved.has(kid)) editor.updateShape({ id: kid, type: k.type, x: k.x + ddx, y: k.y + ddy }); }
        }
        done.push(short(s.id));
      }
      return { updated: done };
    },
    async mark({ id, as }) {
      const s = own(id);
      const b = editor.getShapePageBounds(s.id);
      const old = editor.getCurrentPageShapes().filter(x => x.meta?.markFor === short(s.id) && x.meta?.by === 'agent');
      pulse([s.id], as === 'reject' ? 'reject' : 'touch');
      if (as === 'clear') { editor.deleteShapes(old.map(x => x.id)); editor.updateShape({ id: s.id, type: s.type, opacity: 1 }); return 'cleared'; }
      await moveTo(b.center.x, b.center.y);
      if (as === 'reject') {
        if (editor.getShape(sid(`${short(s.id)}-x1`))) return 'already rejected';
        editor.animateShapes([{ id: s.id, type: s.type, opacity: 0.35 }], { animation: { duration: 260 } });
        const inset = Math.min(b.w, b.h) * 0.18;
        await place({ type: 'line', id: `${short(s.id)}-x1`, points: [[b.minX + inset, b.minY + inset], [b.maxX - inset, b.maxY - inset]], color: 'red', size: 'm' }, { x: 0, y: 0 });
        await place({ type: 'line', id: `${short(s.id)}-x2`, points: [[b.maxX - inset, b.minY + inset], [b.minX + inset, b.maxY - inset]], color: 'red', size: 'm' }, { x: 0, y: 0 });
        for (const k of ['x1', 'x2']) editor.updateShape({ id: sid(`${short(s.id)}-${k}`), type: 'line', meta: agentMeta({ markFor: short(s.id) }) });
        return 'rejected (dimmed, red ✗)';
      }
      if (as === 'locked') {
        const tid = sid(`${short(s.id)}-locked`);
        if (!editor.getShape(tid)) {
          // a small green pill sitting on the top-right corner, clear of connectors (they land top-centre)
          editor.createShape({ id: tid, type: 'caption', x: b.maxX - 78, y: b.minY - 12, opacity: 0, meta: agentMeta({ markFor: short(s.id), tag: 'locked' }), props: { w: 72, h: 22, text: 'locked' } });
          await reveal(tid);
        }
        return 'locked';
      }
      throw new Error('as must be reject | locked | clear');
    },
    async reply({ to, text }) {
      const s = editor.getShape(sid(to));
      if (!s || s.type !== 'you') throw new Error(`"${to}" is not one of the user's notes`);
      const b = editor.getShapePageBounds(s.id);
      await moveTo(b.maxX - 30, b.maxY - 20);
      pulse([s.id], 'reply');
      editor.updateShape({ id: s.id, type: 'you', props: { replies: [...s.props.replies, String(text)] } });
      if (live()) await sleep(300); // the note grows to fit the reply
      const moved = makeRoomUnder(s.id, b);
      return moved.length ? `replied inside the note; it grew, so I moved ${moved.length} of your shapes below it down to make room` : 'replied inside the note';
    },
    async erase({ ids = [] }) {
      const kill = ids.map(i => own(i).id);
      const extra = kill.flatMap(k => { const { kids, links } = belongings(k); return [...kids, ...links]; });
      editor.deleteShapes([...new Set([...kill, ...extra])]);
      return { erased: kill.map(short) };
    },
    async status({ label, state }) {
      presence.set({ label: String(label || '').slice(0, 60), state: state || 'thinking' });
      return 'ok';
    },
    async mediaInfo({ id }) {
      const s = editor.getShape(sid(String(id || '')));
      if (!s || s.type !== 'media') throw new Error(`"${id}" is not a recording or video card`);
      pulse([s.id], 'look');
      const p = s.props;
      return { shape: s.id, kind: p.kind, title: p.title, duration: p.duration, url: p.kind === 'audio' || p.kind === 'video' ? '' : p.src, src: p.kind === 'audio' || p.kind === 'video' ? p.src : '' };
    },
    async show({ ids = [] }) {
      fitView(ids, false);
      return ui.get().follow ? 'shown' : 'the user is exploring on their own; a “new” pill points at your work instead';
    },
  };

  return async function run(op, args) {
    const fn = ops[op];
    if (!fn) throw new Error(`unknown command ${op}`);
    return await fn(args || {});
  };
}
