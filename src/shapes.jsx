// The two voices: the user's pink handwritten notes, and dino's calm ✦ cards.
import { useLayoutEffect, useRef, useState, useEffect } from 'react';
import { BaseBoxShapeUtil, HTMLContainer, T, useEditor, useValue } from 'tldraw';
import { presence, useStore } from './store.js';

export const stop = e => e.stopPropagation();

// Grow a shape's h to fit its content.
export function useFitHeight(shape, ref, min = 40) {
  const editor = useEditor();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const h = Math.max(min, Math.ceil(el.offsetHeight));
      const cur = editor.getShape(shape.id);
      if (cur && Math.abs(h - cur.props.h) > 1) editor.run(() => editor.updateShape({ id: shape.id, type: shape.type, props: { h } }), { history: 'ignore' });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [editor, shape.id, shape.type, min, ref]);
}

// Tiny markdown: **bold**, `code`, "- " bullets, blank-line paragraphs.
function inline(s, key) {
  const out = [];
  const re = /(\*\*[^*]+\*\*|\*(?![\s*])[^*\n]+?(?<![\s*])\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s)]+)/g;
  let last = 0, m, i = 0;
  const link = (href, text) => <a key={key + '-' + i++} className="m-link" href={href} target="_blank" rel="noopener noreferrer" onPointerDown={stop} onPointerUp={stop} title={href}>{text}</a>;
  const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('[')) { const mm = t.match(/^\[([^\]]+)\]\((.+)\)$/); out.push(link(mm[2], mm[1])); }
    else if (t.startsWith('http')) out.push(link(t, host(t)));
    else if (t.startsWith('**')) out.push(<strong key={key + '-' + i++}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith('*')) out.push(<em key={key + '-' + i++}>{t.slice(1, -1)}</em>);
    else out.push(<code key={key + '-' + i++}>{t.slice(1, -1)}</code>);
    last = m.index + t.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}
export function Prose({ text }) {
  const blocks = [];
  let list = null;
  (text || '').split('\n').forEach((raw, i) => {
    const line = raw.trimEnd();
    const b = line.match(/^\s*(?:[-•*]|\d+[.)])\s+(.*)$/);
    if (b) { if (!list) { list = []; blocks.push({ list }); } list.push(b[1]); return; }
    list = null;
    if (!line.trim()) { blocks.push({ gap: true }); return; }
    blocks.push({ p: line, i });
  });
  return blocks.map((b, i) => b.list ? <ul key={i}>{b.list.map((l, j) => <li key={j}>{inline(l, `${i}-${j}`)}</li>)}</ul>
    : b.gap ? <div key={i} className="gap" /> : <p key={i}>{inline(b.p, String(i))}</p>);
}

export function rectPath(shape) { const p = new Path2D(); p.roundRect(0, 0, shape.props.w, shape.props.h, 12); return p; }

// ---------- the user's note ----------
function YouNote({ shape }) {
  const editor = useEditor();
  const ref = useRef(null);
  const ta = useRef(null);
  const editing = useValue('editing', () => editor.getEditingShapeId() === shape.id, [editor, shape.id]);
  const [draft, setDraft] = useState(shape.props.text);
  useFitHeight(shape, ref, 64);
  useEffect(() => { if (!editing) setDraft(shape.props.text); }, [editing, shape.props.text]);
  useEffect(() => {
    if (!editing) return;
    const grab = () => { const el = ta.current; if (el && document.activeElement !== el) { el.focus({ preventScroll: true }); const n = el.value.length; el.setSelectionRange(n, n); } };
    grab(); const r = requestAnimationFrame(grab); const t1 = setTimeout(grab, 60), t2 = setTimeout(grab, 200);
    return () => { cancelAnimationFrame(r); clearTimeout(t1); clearTimeout(t2); };
  }, [editing]);
  const commit = (sendIt) => {
    const text = draft.trim();
    editor.setEditingShape(null);
    editor.selectNone();
    if (!text) { editor.deleteShapes([shape.id]); return; }
    if (sendIt) window.dispatchEvent(new CustomEvent('dinopad:send-note', { detail: { id: shape.id } }));
  };
  const status = shape.meta?.turnState; // sent | seen
  const { running, waiting } = useStore(presence);
  const [openOld, setOpenOld] = useState(false);
  const seenReplies = useRef(shape.props.replies.length); // replies present on load don't animate
  const replies = shape.props.replies;
  const older = replies.length > 1 && !openOld ? replies.length - 1 : 0;
  return (
    <HTMLContainer className="m-you" style={{ width: shape.props.w, height: shape.props.h }}>
      <div ref={ref} className="m-you-inner">
        {editing ? (
          <textarea ref={ta} className="m-you-text" value={draft} rows={Math.max(1, draft.split('\n').length)} placeholder="write anything…"
            onPointerDown={stop} onPointerUp={stop}
            onChange={e => { setDraft(e.target.value); editor.updateShape({ id: shape.id, type: 'you', props: { text: e.target.value } }); }}
            onKeyDown={e => {
              e.stopPropagation();
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commit(true); }
              if (e.key === 'Escape') { e.preventDefault(); commit(false); }
            }} />
        ) : <div className="m-you-text">{shape.props.text}</div>}
        {editing && <div className="m-you-hint">↵ send to dino · ⇧↵ new line · esc keep as a note</div>}
        {!editing && status === 'sent' && (running
          ? waiting ? <div className="m-you-status">waiting for dino to connect…</div>
            : <div className="m-you-status reading">✦ dino is reading<span className="m-dots"><i /><i /><i /></span></div>
          : !replies.length && <div className="m-you-status">sent ✓</div>)}
        {older > 0 && (
          <button className="m-you-older" onPointerDown={stop} onPointerUp={stop} onClick={e => { e.stopPropagation(); setOpenOld(true); }}>
            ✦ {older} earlier repl{older > 1 ? 'ies' : 'y'}
          </button>
        )}
        {replies.map((r, i) => i < older ? null : (
          <div key={i} className={`m-you-reply ${i >= seenReplies.current ? 'arrive' : ''}`}><span className="m-spark">✦ dino</span><Prose text={r} /></div>
        ))}
      </div>
    </HTMLContainer>
  );
}
export class YouShapeUtil extends BaseBoxShapeUtil {
  static type = 'you';
  static props = { w: T.number, h: T.number, text: T.string, replies: T.arrayOf(T.string) };
  getDefaultProps() { return { w: 280, h: 72, text: '', replies: [] }; }
  canEdit() { return true; }
  canResize() { return true; }
  hideResizeHandles() { return false; }
  component(shape) { return <YouNote shape={shape} />; }
  getIndicatorPath(shape) { return rectPath(shape); }
  onEditEnd(shape) {
    const s = this.editor.getShape(shape.id);
    if (s && !s.props.text.trim()) this.editor.deleteShapes([shape.id]);
  }
  onResize(shape, info) { const r = super.onResize(shape, info); return { ...r, props: { ...r.props, h: shape.props.h } }; }
}

// ---------- dino's card ----------
const TONE = { read: 'My read', note: '', done: 'Done', question: 'Question' };
function AgentCard({ shape }) {
  const ref = useRef(null);
  useFitHeight(shape, ref, 48);
  const { title, text, tone } = shape.props;
  const head = title || TONE[tone] || '';
  return (
    <HTMLContainer className={`m-card tone-${tone}`} style={{ width: shape.props.w, height: shape.props.h }}>
      <div ref={ref} className="m-card-inner">
        <span className="m-card-spark">✦</span>
        {head && <div className="m-card-title">{head}</div>}
        <div className="m-card-body"><Prose text={text} /></div>
      </div>
    </HTMLContainer>
  );
}
export class CardShapeUtil extends BaseBoxShapeUtil {
  static type = 'card';
  static props = { w: T.number, h: T.number, title: T.string, text: T.string, tone: T.string };
  getDefaultProps() { return { w: 360, h: 80, title: '', text: '', tone: 'note' }; }
  component(shape) { return <AgentCard shape={shape} />; }
  getIndicatorPath(shape) { return rectPath(shape); }
  onResize(shape, info) { const r = super.onResize(shape, info); return { ...r, props: { ...r.props, h: shape.props.h } }; }
}

// ---------- caption ----------
function Caption({ shape }) {
  const ref = useRef(null);
  useFitHeight(shape, ref, 18);
  return (
    <HTMLContainer className="m-caption" style={{ width: shape.props.w, height: shape.props.h }}>
      {shape.meta?.tag === 'locked'
        ? <div ref={ref} className="m-lock"><svg width="10" height="10" viewBox="0 0 10 10"><path d="M1.8 5.2l2.1 2.1 4.3-4.6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>{shape.props.text}</div>
        : shape.meta?.credit
        ? <div ref={ref} className="m-caption-inner m-credit">{shape.props.text}</div>
        : <div ref={ref} className="m-caption-inner"><span className="m-spark">✦</span> {inline(shape.props.text.replace(/^\s*✦\s*/, ''), 'c')}</div>}
    </HTMLContainer>
  );
}
export class CaptionShapeUtil extends BaseBoxShapeUtil {
  static type = 'caption';
  static props = { w: T.number, h: T.number, text: T.string };
  getDefaultProps() { return { w: 280, h: 24, text: '' }; }
  component(shape) { return <Caption shape={shape} />; }
  getIndicatorPath(shape) { return rectPath(shape); }
  onResize(shape, info) { const r = super.onResize(shape, info); return { ...r, props: { ...r.props, h: shape.props.h } }; }
}

// ---------- code ----------
function Code({ shape }) {
  const ref = useRef(null);
  useFitHeight(shape, ref, 40);
  return (
    <HTMLContainer className="m-code" style={{ width: shape.props.w, height: shape.props.h }}>
      <div ref={ref} className="m-code-inner">
        {shape.props.lang && <div className="m-code-lang">{shape.props.lang}</div>}
        <pre>{shape.props.text}</pre>
      </div>
    </HTMLContainer>
  );
}
export class CodeShapeUtil extends BaseBoxShapeUtil {
  static type = 'code';
  static props = { w: T.number, h: T.number, text: T.string, lang: T.string };
  getDefaultProps() { return { w: 420, h: 80, text: '', lang: '' }; }
  component(shape) { return <Code shape={shape} />; }
  getIndicatorPath(shape) { return rectPath(shape); }
  onResize(shape, info) { const r = super.onResize(shape, info); return { ...r, props: { ...r.props, h: shape.props.h } }; }
}

// ---------- ask: a question you answer with a tap ----------
function Ask({ shape }) {
  const editor = useEditor();
  const ref = useRef(null);
  useFitHeight(shape, ref, 60);
  const { question, options, picked } = shape.props;
  const choose = (i, e) => {
    e.stopPropagation();
    if (picked >= 0) return;
    editor.updateShape({ id: shape.id, type: 'ask', props: { picked: i } });
    window.dispatchEvent(new CustomEvent('dinopad:answer', { detail: { id: shape.id, question, answer: options[i] } }));
  };
  return (
    <HTMLContainer className="m-ask" style={{ width: shape.props.w, height: shape.props.h }}>
      <div ref={ref} className="m-ask-inner">
        <div className="m-ask-q"><span className="m-spark">✦</span> {question.replace(/^\s*✦\s*/, '')}</div>
        <div className="m-ask-opts">
          {options.map((o, i) => (
            <button key={i} className={`m-ask-opt ${picked === i ? 'on' : ''} ${picked >= 0 && picked !== i ? 'off' : ''}`}
              onPointerDown={stop} onPointerUp={stop} onClick={e => choose(i, e)}>{picked === i && <span className="m-ask-check">✓</span>}{o}</button>
          ))}
        </div>
      </div>
    </HTMLContainer>
  );
}
export class AskShapeUtil extends BaseBoxShapeUtil {
  static type = 'ask';
  static props = { w: T.number, h: T.number, question: T.string, options: T.arrayOf(T.string), picked: T.number };
  getDefaultProps() { return { w: 360, h: 100, question: '', options: [], picked: -1 }; }
  component(shape) { return <Ask shape={shape} />; }
  getIndicatorPath(shape) { return rectPath(shape); }
  onResize(shape, info) { const r = super.onResize(shape, info); return { ...r, props: { ...r.props, h: shape.props.h } }; }
}

export const SHAPE_UTILS = [YouShapeUtil, CardShapeUtil, CaptionShapeUtil, CodeShapeUtil, AskShapeUtil];
