// Reading the board for dino: shapes, who made them, and what the user's marks mean.
import { renderPlaintextFromRichText } from 'tldraw';

export const short = id => String(id).replace(/^shape:/, '');
const r = n => Math.round(n);
const byOf = s => s.meta?.by === 'agent' ? 'dino' : 'you';

export function shapeText(editor, s) {
  const p = s.props || {};
  if (s.type === 'you') return p.text;
  if (s.type === 'card') return [p.title, p.text].filter(Boolean).join(' — ');
  if (s.type === 'caption' || s.type === 'code') return p.text;
  if (s.type === 'ask') return `${p.question} [${p.options.map((o, i) => (i === p.picked ? `✓${o}` : o)).join(' | ')}]`;
  if (p.richText) { try { return renderPlaintextFromRichText(editor, p.richText); } catch { return ''; } }
  if (s.type === 'image') return s.meta?.caption || 'image';
  if (s.type === 'media') return `${p.title}${p.author ? ` (${p.author})` : ''}${p.duration ? ` · ${Math.floor(p.duration / 60)}:${String(Math.round(p.duration % 60)).padStart(2, '0')}` : ''}${p.tkey ? ' · transcript ready (media tool)' : ''}`;
  return '';
}

export function kindOf(s) {
  if (s.type === 'geo') return s.props.geo;
  if (s.type === 'card') return `card(${s.props.tone})`;
  if (s.type === 'media') return s.props.kind === 'audio' ? 'recording' : s.props.kind === 'youtube' ? 'YouTube video' : 'video';
  if (s.type === 'you') return 'note';
  if (s.type === 'draw') return 'pen stroke';
  return s.type;
}

const area = b => Math.max(1, b.w * b.h);
function inter(a, b) {
  const w = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const h = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  return w > 0 && h > 0 ? w * h : 0;
}
const label = (editor, s) => {
  const t = (shapeText(editor, s) || '').replace(/\s+/g, ' ').slice(0, 60);
  return `${short(s.id)}${t ? ` (“${t}”)` : ''}`;
};

// What does a user mark touch?
export function readMark(editor, s, agentShapes) {
  const b = editor.getShapePageBounds(s.id);
  if (!b) return null;
  if (s.meta?.kind === 'pick') return { kind: 'pick', target: s.meta.markFor, text: `picked ${label(editor, editor.getShape(s.meta.markFor) || { id: s.meta.markFor, props: {} })}` };
  if (s.meta?.kind === 'reject') return { kind: 'reject', target: s.meta.markFor, text: `rejected ✗ ${label(editor, editor.getShape(s.meta.markFor) || { id: s.meta.markFor, props: {} })}` };
  if (s.type === 'you') {
    const near = nearest(editor, b, agentShapes);
    return { kind: 'note', text: `wrote a note ${short(s.id)}: “${s.props.text}”${near ? ` next to ${label(editor, near)}` : ''}` };
  }
  if (s.type === 'arrow') {
    const bs = editor.getBindingsFromShape(s.id, 'arrow');
    const from = bs.find(x => x.props.terminal === 'start'), to = bs.find(x => x.props.terminal === 'end');
    const fs = from && editor.getShape(from.toId), ts = to && editor.getShape(to.toId);
    return { kind: 'arrow', text: `drew an arrow${fs ? ` from ${label(editor, fs)}` : ''}${ts ? ` to ${label(editor, ts)}` : ''}${shapeText(editor, s) ? ` labelled “${shapeText(editor, s)}”` : ''}` };
  }
  if (s.type === 'text') {
    const near = nearest(editor, b, agentShapes);
    return { kind: 'note', text: `wrote “${shapeText(editor, s)}”${near ? ` next to ${label(editor, near)}` : ''}` };
  }
  // pen strokes and shapes: rings, crossings, underlines
  const enclosed = agentShapes.filter(c => { const cb = editor.getShapePageBounds(c.id); return cb && b.containsPoint(cb.center) && area(b) < area(cb) * 6; });
  let closed = s.type === 'geo';
  if (s.type === 'draw') closed = s.props.isClosed || looksClosed(editor, s);
  if (closed && enclosed.length) return { kind: 'ring', target: short(enclosed[0].id), text: `circled ${enclosed.map(c => label(editor, c)).join(', ')} (a ring usually means “this one”)` };
  // open strokes lying over a shape: strikes, ✗ halves, underlines
  const over = agentShapes.map(c => ({ c, cb: editor.getShapePageBounds(c.id) })).filter(({ cb }) => cb && inter(b, cb) / Math.min(area(cb), area(b)) > 0.5).sort((x, y) => area(x.cb) - area(y.cb));
  if (over.length) {
    const { c, cb } = over[0];
    const flat = b.h < cb.h * 0.25 && b.minY > cb.center.y; // a low, flat line = underline
    return { kind: flat ? 'underline' : 'cross', target: short(c.id), text: flat ? `underlined ${label(editor, c)} (emphasis)` : `struck through ${label(editor, c)}` };
  }
  const near = nearest(editor, b, agentShapes);
  return { kind: 'stroke', text: `drew a ${kindOf(s)} at (${r(b.x)},${r(b.y)} ${r(b.w)}×${r(b.h)})${near ? ` near ${label(editor, near)}` : ''} — look at the screenshot` };
}

function looksClosed(editor, s) {
  try {
    const g = editor.getShapeGeometry(s.id);
    const v = g.vertices; if (!v || v.length < 6) return false;
    const a = v[0], z = v[v.length - 1];
    const b = g.bounds; const diag = Math.hypot(b.w, b.h);
    return Math.hypot(a.x - z.x, a.y - z.y) < diag * 0.3;
  } catch { return false; }
}
function nearest(editor, b, shapes) {
  let best = null, bd = Infinity;
  for (const s of shapes) {
    const cb = editor.getShapePageBounds(s.id); if (!cb) continue;
    const d = Math.hypot(cb.center.x - b.center.x, cb.center.y - b.center.y);
    if (d < bd) { bd = d; best = s; }
  }
  return bd < 900 ? best : null;
}

export function userMarks(editor, { unsentOnly = true, exclude = [] } = {}) {
  const all = editor.getCurrentPageShapes();
  const mine = all.filter(s => byOf(s) === 'dino' && s.type !== 'arrow');
  return all
    .filter(s => byOf(s) === 'you' && !exclude.includes(s.id) && (!unsentOnly || !s.meta?.sent))
    .map(s => ({ id: s.id, ...readMark(editor, s, mine) }))
    .filter(m => m.text)
    .reduce((out, m) => { // two strokes over the same thing = one ✗
      const twin = m.kind === 'cross' && out.find(o => o.kind === 'cross' && o.target === m.target);
      if (twin) { twin.text = twin.text.replace(/^struck through/, 'crossed out (✗)') + ' (a ✗ usually means “not this”)'; twin.ids = [...(twin.ids || [twin.id]), m.id]; return out; }
      return [...out, m];
    }, []);
}

export function digest(editor, { turnMarks = [] } = {}) {
  const shapes = editor.getCurrentPageShapesSorted();
  if (!shapes.length) return '(the board is empty)';
  const vp = editor.getViewportPageBounds();
  const all = editor.getCurrentPageBounds();
  const lines = [];
  lines.push(`Viewport (what the user sees): x ${r(vp.x)}…${r(vp.maxX)}, y ${r(vp.y)}…${r(vp.maxY)}.`);
  if (all) lines.push(`Everything spans x ${r(all.x)}…${r(all.maxX)}, y ${r(all.y)}…${r(all.maxY)}. Open space: right of x ${r(all.maxX + 120)}, or below y ${r(all.maxY + 120)}.`);
  lines.push('Shapes (id · by · kind · x,y w×h · text):');
  for (const s of shapes) {
    if (s.meta?.markFor && byOf(s) === 'dino') continue;
    const b = editor.getShapePageBounds(s.id); if (!b) continue;
    const t = (shapeText(editor, s) || '').replace(/\s+/g, ' ');
    const extra = [];
    if (s.opacity < 0.6) extra.push('dimmed/rejected');
    if (s.type === 'you' && s.props.replies.length) extra.push(`${s.props.replies.length} repl${s.props.replies.length > 1 ? 'ies' : 'y'} from you inside`);
    if (s.type === 'arrow') {
      const bs = editor.getBindingsFromShape(s.id, 'arrow');
      const f = bs.find(x => x.props.terminal === 'start'), e = bs.find(x => x.props.terminal === 'end');
      if (f || e) extra.push(`${f ? short(f.toId) : '·'} → ${e ? short(e.toId) : '·'}`);
    }
    lines.push(`- ${short(s.id)} · ${byOf(s)} · ${kindOf(s)} · ${r(b.x)},${r(b.y)} ${r(b.w)}×${r(b.h)}${t ? ` · “${t.slice(0, 160)}${t.length > 160 ? '…' : ''}”` : ''}${extra.length ? ` · ${extra.join(', ')}` : ''}`);
  }
  const marks = turnMarks.length ? turnMarks : userMarks(editor);
  if (marks.length) {
    lines.push('\nThe user\'s marks this turn:');
    for (const m of marks) lines.push(`- ${short(m.id)}: ${m.text}`);
  }
  return lines.join('\n');
}
