// Everything that floats over the canvas: dino's cursor, the lasso, the
// pick bar on dino's work, the ask composer, the "new" pill and toasts.
import { useEffect, useRef, useState } from 'react';
import { Box, StateNode, createShapeId, pointInPolygon, useEditor, useValue } from 'tldraw';
import { presence, ui, useStore } from './store.js';

// ---------- tools ----------
export class LassoTool extends StateNode {
  static id = 'lasso';
  onEnter() { this.editor.setCursor({ type: 'cross', rotation: 0 }); this.points = null; }
  onPointerDown() { this.points = [this.editor.inputs.getCurrentPagePoint().clone()]; ui.set({ lasso: this.points.slice(), composer: null }); }
  onPointerMove() {
    if (!this.points) return;
    const p = this.editor.inputs.getCurrentPagePoint().clone();
    const last = this.points[this.points.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) * this.editor.getZoomLevel() > 4) { this.points.push(p); ui.set({ lasso: this.points.slice() }); }
  }
  onPointerUp() {
    const pts = this.points; this.points = null;
    if (!pts || pts.length < 4) { ui.set({ lasso: null }); return; }
    const box = Box.FromPoints(pts);
    const ids = this.editor.getCurrentPageShapes().filter(s => { const b = this.editor.getShapePageBounds(s.id); return b && pointInPolygon(b.center, pts); }).map(s => s.id);
    this.editor.setSelectedShapes(ids);
    ui.set({ lasso: pts, composer: { kind: 'lasso', region: { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) }, shapeIds: ids, anchor: { x: box.maxX, y: box.maxY }, points: pts } });
    this.editor.setCurrentTool('select');
  }
  onCancel() { this.points = null; ui.set({ lasso: null, composer: null }); this.editor.setCurrentTool('select'); }
}

export function createNote(editor, point) {
  const id = createShapeId();
  editor.createShape({ id, type: 'you', x: point.x - 12, y: point.y - 20, meta: { by: 'you', at: Date.now(), sent: false }, props: { w: 280, h: 72, text: '', replies: [] } });
  const shape = editor.getShape(id);
  editor.select(id);
  editor.setEditingShape(shape);
  editor.setCurrentTool('select.editing_shape', { target: 'shape', shape });
  return id;
}
export class NoteTool extends StateNode {
  static id = 'you-note';
  onEnter() { this.editor.setCursor({ type: 'cross', rotation: 0 }); }
  onPointerDown() { createNote(this.editor, this.editor.inputs.getCurrentPagePoint()); }
}

// ---------- dino's cursor ----------
const STATE_TEXT = { reading: 'reading', thinking: 'thinking', researching: 'researching', drawing: 'drawing', looking: 'looking', idle: '' };
function AgentCursor() {
  const editor = useEditor();
  const p = useStore(presence);
  const cam = useValue('cam', () => editor.getCamera(), [editor]);
  const vpScreen = useValue('vp', () => editor.getViewportScreenBounds(), [editor]);
  const [pos, setPos] = useState({ x: p.x, y: p.y });
  const cur = useRef({ x: p.x, y: p.y, vx: 0, vy: 0 });
  useEffect(() => { // critically damped spring toward the target
    let raf;
    const tick = () => {
      const c = cur.current, k = 0.16, d = 0.62;
      c.vx = (c.vx + (p.x - c.x) * k) * d; c.vy = (c.vy + (p.y - c.y) * k) * d;
      c.x += c.vx; c.y += c.vy;
      setPos({ x: c.x, y: c.y });
      if (Math.abs(p.x - c.x) + Math.abs(p.y - c.y) > 0.3) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [p.x, p.y]);
  if (!p.visible) return null;
  void cam;
  const s = editor.pageToViewport(pos);
  const W = vpScreen.w, H = vpScreen.h;
  const off = s.x < 0 || s.y < 0 || s.x > W || s.y > H;
  const busy = p.running && p.state !== 'idle';
  if (off) {
    const cx = Math.min(W - 70, Math.max(70, s.x)), cy = Math.min(H - 90, Math.max(70, s.y));
    const ang = Math.atan2(s.y - H / 2, s.x - W / 2);
    return (
      <button className="m-edge" style={{ left: cx, top: cy }} onPointerDown={e => e.stopPropagation()}
        onClick={() => { ui.set({ follow: true, programmaticUntil: Date.now() + 900 }); editor.centerOnPoint(pos, { animation: { duration: 600 } }); }}>
        <span className="m-edge-arrow" style={{ transform: `rotate(${ang}rad)` }}>➜</span> dino{busy ? ` · ${STATE_TEXT[p.state] || ''}` : ''}
      </button>
    );
  }
  return (
    <div className={`m-cursor ${p.running || p.bubble ? '' : 'idle'}`} style={{ transform: `translate(${s.x}px, ${s.y}px)` }}>
      <svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2l15 8.2-6.6 1.6L8 18.6z" fill="var(--agent)" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" /></svg>
      <div className="m-cursor-tag">
        <span className="m-cursor-name">✦ dino</span>
        {busy && <span className="m-cursor-state"><i className={`dot ${p.state}`} />{p.label || STATE_TEXT[p.state]}</span>}
      </div>
      {p.bubble && <div className={`m-bubble ${p.bubble.error ? 'err' : ''}`}>{p.bubble.text}</div>}
    </div>
  );
}

// ---------- lasso path + region veil ----------
function LassoPath() {
  const editor = useEditor();
  const { lasso, veil } = useStore(ui);
  const running = useStore(presence).running;
  useValue('cam', () => editor.getCamera(), [editor]);
  const toD = pts => pts.map((p, i) => { const s = editor.pageToViewport(p); return `${i ? 'L' : 'M'}${s.x.toFixed(1)},${s.y.toFixed(1)}`; }).join(' ') + ' Z';
  return (
    <svg className="m-lasso">
      {lasso && <path d={toD(lasso)} className="m-lasso-path" />}
      {veil && running && <path d={toD(veil.points)} className="m-lasso-path working" />}
    </svg>
  );
}
function Veil() {
  const editor = useEditor();
  const { veil } = useStore(ui);
  const p = useStore(presence);
  useValue('cam', () => editor.getCamera(), [editor]);
  if (!veil || !p.running) return null;
  const a = editor.pageToViewport({ x: veil.region.x, y: veil.region.y });
  const b = editor.pageToViewport({ x: veil.region.x + veil.region.w, y: veil.region.y + veil.region.h });
  return <div className="m-veil" style={{ left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y }} />;
}

// ---------- composer (lasso / ask about a shape) ----------
function Composer({ onAsk }) {
  const editor = useEditor();
  const { composer } = useStore(ui);
  const [text, setText] = useState('');
  const ref = useRef(null);
  useValue('cam', () => editor.getCamera(), [editor]);
  useEffect(() => { if (composer) { setText(''); setTimeout(() => ref.current?.focus(), 30); } }, [composer]);
  // A circled region you didn't ask about goes away on Esc, on a click elsewhere, or when you switch tools.
  useEffect(() => {
    if (!composer) return;
    const dismiss = () => ui.set({ composer: null, lasso: null, dismissedAt: Date.now() });
    const onKey = e => { if (e.key === 'Escape') dismiss(); };
    const onDown = e => { if (!e.target.closest?.('.m-composer, .m-pickbar')) dismiss(); };
    const t = setTimeout(() => { window.addEventListener('keydown', onKey, true); window.addEventListener('pointerdown', onDown, true); }, 0);
    const unTool = editor.store.listen(() => { const tool = editor.getCurrentToolId(); if (tool !== 'select' && tool !== 'lasso') dismiss(); }, { scope: 'session' });
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey, true); window.removeEventListener('pointerdown', onDown, true); unTool(); };
  }, [composer, editor]);
  if (!composer) return null;
  const s = editor.pageToViewport(composer.anchor);
  const close = () => ui.set({ composer: null, lasso: null });
  const go = () => { if (!text.trim()) return; onAsk({ ...composer, text: text.trim() }); ui.set({ composer: null, lasso: null, veil: composer.points ? { points: composer.points, region: composer.region } : null }); };
  return (
    <div className="m-composer" style={{ left: Math.min(s.x, window.innerWidth - 380), top: Math.min(s.y + 10, window.innerHeight - 140) }} onPointerDown={e => e.stopPropagation()}>
      <div className="m-composer-head"><span className="m-spark">✦</span> Ask about {composer.title ? composer.title : composer.shapeIds?.length ? `these ${composer.shapeIds.length} thing${composer.shapeIds.length > 1 ? 's' : ''}` : 'this area'} — nothing else will move
        <button className="m-composer-x" title="Cancel (Esc)" onClick={close}>✕</button></div>
      <div className="m-composer-row">
        <input ref={ref} value={text} placeholder="e.g. go deeper here, or redraw this as a timeline" onChange={e => setText(e.target.value)}
          onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') go(); if (e.key === 'Escape') close(); }} />
        <button className="m-send" disabled={!text.trim()} onClick={go}>↑</button>
      </div>
    </div>
  );
}

// ---------- pick bar on dino's work ----------
function PickBar({ onMark }) {
  const editor = useEditor();
  const sel = useValue('sel', () => { const ids = editor.getSelectedShapeIds(); if (ids.length !== 1 || editor.getEditingShapeId()) return null; const s = editor.getShape(ids[0]); return s && s.meta?.by === 'agent' && s.type !== 'arrow' ? s : null; }, [editor]);
  const tool = useValue('tool', () => editor.getCurrentToolId(), [editor]);
  useValue('cam', () => editor.getCamera(), [editor]);
  useValue('bounds', () => sel && editor.getShapePageBounds(sel.id), [editor, sel]);
  const dragging = useValue('drag', () => editor.isIn('select.translating') || editor.isIn('select.resizing'), [editor]);
  if (!sel || tool !== 'select' || dragging || sel.type === 'ask') return null;
  const b = editor.getShapePageBounds(sel.id);
  const s = editor.pageToViewport({ x: b.center.x, y: b.minY });
  const marks = editor.getCurrentPageShapes().filter(x => x.meta?.markFor === sel.id.replace('shape:', '') && x.meta?.by === 'you');
  const picked = marks.some(m => m.meta.kind === 'pick'), rejected = marks.some(m => m.meta.kind === 'reject');
  return (
    <div className="m-pickbar" style={{ left: s.x, top: Math.max(8, s.y - 50) }} onPointerDown={e => e.stopPropagation()}>
      <button className={picked ? 'on' : ''} onClick={() => onMark(sel, 'pick')}><svg width="16" height="16" viewBox="0 0 16 16"><ellipse cx="8" cy="8" rx="6.2" ry="5.4" fill="none" stroke="currentColor" strokeWidth="1.8" transform="rotate(-8 8 8)" /></svg>This one</button>
      <button className={rejected ? 'on' : ''} onClick={() => onMark(sel, 'reject')}><span className="x">✕</span>Not this</button>
      <button onClick={() => { const pts = [{ x: b.minX - 16, y: b.minY - 16 }, { x: b.maxX + 16, y: b.minY - 16 }, { x: b.maxX + 16, y: b.maxY + 16 }, { x: b.minX - 16, y: b.maxY + 16 }]; ui.set({ composer: { kind: 'lasso', region: { x: Math.round(b.minX), y: Math.round(b.minY), w: Math.round(b.w), h: Math.round(b.h) }, shapeIds: [sel.id], anchor: { x: b.maxX, y: b.maxY }, points: pts } }); }}><span className="m-spark">✦</span>Ask…</button>
    </div>
  );
}

// ---------- rings around shapes, in screen space ----------
function boxOf(editor, id, pad = 8) {
  if (typeof id !== 'string' || !editor.getShape(id)) return null; // deleted meanwhile
  const b = editor.getShapePageBounds(id); if (!b) return null;
  const a = editor.pageToViewport({ x: b.minX, y: b.minY }), z = editor.pageToViewport({ x: b.maxX, y: b.maxY });
  return { left: a.x - pad, top: a.y - pad, width: z.x - a.x + pad * 2, height: z.y - a.y + pad * 2 };
}

// dino's touch: a brief ring on whatever it is looking at, changing or answering.
function Pulses() {
  const editor = useEditor();
  const { pulses } = useStore(ui);
  useValue('cam', () => editor.getCamera(), [editor]);
  return pulses.map(p => { const st = boxOf(editor, p.id, 10); return st && <div key={p.id + p.t} className={`m-pulse ${p.kind}`} style={st} />; });
}

// Where did this come from? Hovering dino's work traces its branch back to your note.
function parentsOf(editor) {
  const up = new Map();
  for (const s of editor.getCurrentPageShapes()) {
    if (s.type === 'arrow' && s.meta?.connector) {
      const bs = editor.getBindingsFromShape(s.id, 'arrow');
      const a = bs.find(b => b.props.terminal === 'start')?.toId, b = bs.find(b => b.props.terminal === 'end')?.toId;
      if (a && b && !up.has(b)) up.set(b, a);
    }
    if (s.meta?.captionFor && !s.meta?.markFor) up.set(s.id, `shape:${s.meta.captionFor}`);
  }
  return up;
}
function Lineage() {
  const editor = useEditor();
  const hovered = useValue('hov', () => {
    if (editor.getCurrentToolId() !== 'select' || editor.getEditingShapeId() || !editor.isIn('select.idle')) return null;
    const id = editor.getHoveredShapeId(); const s = id && editor.getShape(id);
    return s && s.type !== 'arrow' ? id : null;
  }, [editor]);
  const [shown, setShown] = useState(null);
  useEffect(() => { setShown(null); if (!hovered) return; const t = setTimeout(() => setShown(hovered), 420); return () => clearTimeout(t); }, [hovered]);
  useValue('cam', () => editor.getCamera(), [editor]);
  if (!shown) return null;
  const up = parentsOf(editor);
  const chain = [];
  for (let id = up.get(shown), n = 0; id && n < 12 && !chain.includes(id); id = up.get(id), n++) chain.push(id);
  if (!chain.length) return null;
  return chain.map((id, i) => {
    const st = boxOf(editor, id, 7); if (!st) return null;
    const root = i === chain.length - 1;
    return <div key={id} className={`m-lineage ${root ? 'root' : ''}`} style={{ ...st, animationDelay: `${i * 70}ms`, opacity: Math.max(0.35, 1 - i * 0.18) }}>
      {root && <span className="m-lineage-tag">{editor.getShape(id)?.type === 'you' ? 'started from your note' : 'grew from here'}</span>}
    </div>;
  });
}

// Hovering "Your turn" shows exactly what dino will be handed.
function Preview() {
  const editor = useEditor();
  const { preview } = useStore(ui);
  useValue('cam', () => editor.getCamera(), [editor]);
  return preview.filter(p => p && typeof p === 'object').map(({ id, target }) => { const st = boxOf(editor, id, target ? 5 : 9); return st && <div key={id + (target ? 't' : '')} className={`m-preview ${target ? 'target' : ''}`} style={st} />; });
}

// ---------- empty-board invitation ----------
function Empty() {
  const editor = useEditor();
  const empty = useValue('empty', () => editor.getCurrentPageShapeIds().size === 0, [editor]);
  if (!empty) return null;
  return (
    <div className="m-empty">
      <div className="m-empty-line">Click anywhere and write<span className="m-caret" /></div>
      <div className="m-empty-sub">dino will come over and think it through with you.</div>
    </div>
  );
}

export function makeOverlay({ onAsk, onMark }) {
  return function Overlay() {
    return (
      <>
        <Empty />
        <Lineage />
        <Preview />
        <Pulses />
        <Veil />
        <LassoPath />
        <PickBar onMark={onMark} />
        <AgentCursor />
        <Composer onAsk={onAsk} />
      </>
    );
  };
}
