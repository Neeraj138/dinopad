import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Tldraw, DefaultToolbar, SelectToolbarItem, HandToolbarItem, DrawToolbarItem, EraserToolbarItem, ArrowToolbarItem,
  RectangleToolbarItem, TextToolbarItem, AssetToolbarItem, TldrawUiMenuItem, useTools, useIsToolSelected,
  DefaultColorStyle, DefaultFontStyle, getSnapshot, createShapeId, Box, getIndices,
} from 'tldraw';
import { SHAPE_UTILS } from './shapes.jsx';
import { MediaShapeUtil, isMediaFile, isVideoUrl, createMediaFromFile, createMediaFromUrl, requestTranscript, onMediaMessage } from './media.jsx';
import { LassoTool, NoteTool, createNote, makeOverlay } from './overlay.jsx';
import { makeAgent, routeArrow, arrowCost } from './agent.js';
import { digest, userMarks, short } from './digest.js';
import { presence, ui, useStore, toast } from './store.js';
import { DINOPAD_THEME } from './theme.js';

const THEMES = { default: DINOPAD_THEME };
const UTILS = [...SHAPE_UTILS, MediaShapeUtil];
const TAB = Math.random().toString(36).slice(2, 10);
const TOOLS = [NoteTool, LassoTool];

const NoteIcon = <div className="m-tool-icon"><svg viewBox="0 0 20 20" width="18" height="18"><path d="M4 3.5h12a1 1 0 0 1 1 1v8.5l-4 4H4a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M6.5 8h7M6.5 11h4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg></div>;
const LassoIcon = <div className="m-tool-icon"><svg viewBox="0 0 20 20" width="18" height="18"><path d="M10 3.5c4.4 0 7 1.9 7 4.6S14.4 13 10 13 3 11 3 8.1 5.6 3.5 10 3.5z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.6 2.2" /><path d="M7.5 12.6c-.8 1.5-.4 3.4 1.6 3.9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg></div>;

const overrides = {
  tools(editor, tools) {
    // N and L belong to Dinopad's note and lasso (tldraw's sticky note and line tool aren't in this toolbar)
    if (tools.note) tools.note = { ...tools.note, kbd: undefined };
    if (tools.line) tools.line = { ...tools.line, kbd: undefined };
    tools['you-note'] = { id: 'you-note', icon: NoteIcon, label: 'Note to dino', kbd: 'n', onSelect: () => editor.setCurrentTool('you-note') };
    tools.lasso = { id: 'lasso', icon: LassoIcon, label: 'Circle & ask', kbd: 'l', onSelect: () => editor.setCurrentTool('lasso') };
    return tools;
  },
};

function Toolbar() {
  const tools = useTools();
  const note = useIsToolSelected(tools['you-note']);
  const lasso = useIsToolSelected(tools.lasso);
  return (
    <DefaultToolbar>
      <SelectToolbarItem />
      <HandToolbarItem />
      <TldrawUiMenuItem {...tools['you-note']} isSelected={note} />
      <DrawToolbarItem />
      <TldrawUiMenuItem {...tools.lasso} isSelected={lasso} />
      <ArrowToolbarItem />
      <RectangleToolbarItem />
      <TextToolbarItem />
      <AssetToolbarItem />
      <EraserToolbarItem />
    </DefaultToolbar>
  );
}

// Boards made before Dinopad went tldraw-only used two Excalidraw fonts; map them to tldraw's own.
const OLD_FONTS = { excali: 'draw', nunito: 'sans' };
function migrateFonts(doc) {
  const store = doc?.store; if (!store) return doc;
  for (const r of Object.values(store)) {
    if (r?.typeName !== 'shape') continue;
    if (OLD_FONTS[r.props?.font]) r.props.font = OLD_FONTS[r.props.font];
    if (r.meta?.by === 'claude') r.meta.by = 'agent'; // older boards named the agent's shapes after one vendor
  }
  return doc;
}

// How to connect an agent session (shown from the connection chip).
function ConnectHelp({ bridge, onClose }) {
  const copy = t => navigator.clipboard?.writeText(t).then(() => toast('Copied'));
  const Cmd = ({ c }) => <div className="m-conn-cmd"><code>{c}</code><button onClick={() => copy(c)}>Copy</button></div>;
  const sessions = bridge.sessions || [];
  return (
    <div className="m-conn-help" onPointerDown={e => e.stopPropagation()}>
      <div className="m-conn-head">{bridge.connected ? 'dino is connected' : 'Connect dino'}<button onClick={onClose}>✕</button></div>
      {bridge.connected ? (
        <>
          <p>{sessions.length > 1 ? 'Sessions:' : 'Session:'} {sessions.map((x, i) => <span key={i}>{i ? ', ' : ''}<b>{x.client || 'agent'}</b>{x.where ? <> in <b>{x.where}</b></> : null}</span>)}</p>
          <p>Everything you do here (notes, circle and ask, the buttons on recordings and videos) goes to {sessions.length > 1 ? 'the session started for this board, else the newest one' : 'that session'}. It answers with its own model and settings. You can also talk to it in its terminal.</p>
        </>
      ) : (
        <>
          <p>dino is your own Claude Code session. Open a terminal in the folder you're working in and type:</p>
          <Cmd c="dino" />
          <p className="m-conn-note">Each folder gets its own board, and dino opens it for you. Anything you send before it connects waits here and goes over when it does. Not installed yet? See the <a href="https://github.com/Neeraj138/dinopad#install" target="_blank" rel="noreferrer">install steps</a>.</p>
        </>
      )}
      <p className="m-conn-note">Something broken, or an idea? Ask dino to "report this as a Dinopad bug" and it drafts the details, or <a href="https://github.com/Neeraj138/dinopad/issues/new" target="_blank" rel="noreferrer">open an issue</a>.</p>
    </div>
  );
}

function Elapsed({ since }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t); }, []);
  if (!since) return null;
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
  return <span className="m-elapsed">{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span>;
}

export default function Board({ id, theme, setTheme }) {
  const [boot, setBoot] = useState(null);
  const [meta, setMeta] = useState(null);
  const editorRef = useRef(null);
  const wsRef = useRef(null);
  const pr = useStore(presence);
  const u = useStore(ui);
  const [pending, setPending] = useState(0);
  const [bridge, setBridge] = useState({ connected: 0 });
  const mine = bridge.sessions?.findLast(x => x.board === id) || bridge.sessions?.at(-1); // the session started for this board, else the newest
  const [connHelp, setConnHelp] = useState(false);
  const themeRef = useRef(theme);
  themeRef.current = theme;

  useEffect(() => {
    let dead = false;
    presence.set({ visible: false, running: false, state: 'idle', label: '', bubble: null });
    ui.set({ follow: true, veil: null, lasso: null, composer: null, fresh: [], turn: 0, superseded: false });
    fetch(`/api/boards/${id}`).then(r => r.json()).then(d => { if (!dead) { setBoot(d); setMeta(d.meta); setBridge(d.bridge || { connected: 0 }); } });
    return () => { dead = true; };
  }, [id]);

  // ---- save ----
  const saveTimer = useRef(null), lastThumb = useRef(0);
  const save = useCallback(async (force = false) => {
    const editor = editorRef.current; if (!editor || ui.get().superseded) return;
    const { document } = getSnapshot(editor.store);
    let thumb = null;
    if (force || Date.now() - lastThumb.current > 8000) {
      lastThumb.current = Date.now();
      const ids = [...editor.getCurrentPageShapeIds()];
      if (ids.length) {
        try {
          const b = editor.getCurrentPageBounds();
          const { blob } = await editor.toImage(ids, { format: 'webp', background: true, scale: Math.min(0.5, 640 / Math.max(b.w, b.h)), padding: 32 });
          thumb = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
        } catch { /* thumbnails are optional */ }
      }
    }
    try { await fetch(`/api/boards/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doc: document, thumb, owner: TAB }) }); }
    catch { setTimeout(() => editorRef.current && save(), 2000); } // server restarting: try again shortly
  }, [id]);
  const thumbTimer = useRef(null);
  const scheduleSave = useCallback(() => {
    clearTimeout(saveTimer.current); saveTimer.current = setTimeout(() => save(), 700);
    clearTimeout(thumbTimer.current); thumbTimer.current = setTimeout(() => save(true), 2500); // a fresh thumbnail once things settle
  }, [save]);
  useEffect(() => () => { clearTimeout(saveTimer.current); clearTimeout(thumbTimer.current); save(true); }, [save]);

  // ---- turns ----
  const refreshPending = useCallback(() => { const e = editorRef.current; if (e) setPending(userMarks(e).filter(m => { const s = e.getShape(m.id); return s && s.id !== e.getEditingShapeId() && (s.type !== 'you' || s.props.text.trim()); }).length); }, []);
  const sendTurn = useCallback(async (turn, focus) => {
    const editor = editorRef.current;
    if (presence.get().running) { toast(presence.get().waiting ? 'dino isn\'t connected yet, and your last message is still waiting. Stop it, or connect dino first.' : 'dino is still working. Your marks will go with the next turn.'); return false; }
    const editing = editor.getEditingShapeId();
    const marks = userMarks(editor, { exclude: [...(turn.noteId ? [turn.noteId] : []), ...(editing ? [editing] : [])] })
      .filter(m => { const s = editor.getShape(m.id); return s && (s.type !== 'you' || s.props.text.trim()); });
    const turnNo = Date.now(); // unique across reloads (a counter restarted at 1 and matched old marks)
    const from = turn.noteId ? `shape:${turn.noteId}` : turn.mediaId ? `shape:${turn.mediaId}` : null;
    ui.set({ turn: turnNo, roundFrom: from, roundStart: turnNo });
    const stamp = [...marks.flatMap(m => m.ids || [m.id]), ...(turn.noteId ? [turn.noteId] : [])];
    editor.run(() => {
      for (const sId of stamp) { const s = editor.getShape(sId); if (s) editor.updateShape({ id: s.id, type: s.type, meta: { ...s.meta, sent: true, turn: turnNo, turnState: 'sent' } }); }
    }, { history: 'ignore' });
    const body = { ...turn, marks: marks.map(m => ({ kind: m.kind, text: `${short(m.id)}: ${m.text}` })), digest: digest(editor, { turnMarks: [] }) };
    editor.markHistoryStoppingPoint('agent-round'); // one undo takes back dino's whole round
    // "It came over": the cursor arrives before the first token.
    if (focus) presence.set({ visible: true, x: focus.x, y: focus.y });
    presence.set({ running: true, since: Date.now(), state: 'reading', label: turn.kind === 'note' ? 'reading your note' : turn.kind === 'lasso' ? 'looking at that part' : turn.kind === 'answer' ? 'got it' : turn.kind === 'media' ? (turn.media?.kind === 'audio' ? 'listening' : 'watching') : 'reading your marks', bubble: null });
    refreshPending();
    const r = await fetch(`/api/boards/${id}/turn`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      // dino never got them: put the marks back so they go with the next turn.
      editor.run(() => { for (const sId of stamp) { const s = editor.getShape(sId); if (s) { const { turnState, turn: _t, ...m } = s.meta; void turnState; void _t; editor.updateShape({ id: s.id, type: s.type, meta: { ...m, sent: false } }); } } }, { history: 'ignore' });
      presence.set({ running: false, state: 'idle', label: '' });
      ui.set({ roundFrom: null });
      toast(e.error || 'Could not reach dino');
      refreshPending();
      return false;
    }
    return true;
  }, [id, refreshPending]);

  const onAsk = useCallback(c => {
    const editor = editorRef.current;
    if (c.media) { // "Ask…" on a recording/video card
      const s = editor.getShape(c.media); if (!s) return;
      const b = editor.getShapePageBounds(s.id);
      sendTurn({ kind: 'media', action: 'ask', text: c.text, mediaId: short(s.id), media: { kind: s.props.kind, title: s.props.title, duration: s.props.duration } }, { x: b.maxX - 30, y: b.maxY - 20 });
      editor.selectNone();
      return;
    }
    sendTurn({ kind: 'lasso', text: c.text, region: c.region, shapeIds: c.shapeIds.map(short) }, { x: c.region.x + c.region.w / 2, y: c.region.y + c.region.h / 2 })
      .then(ok => { if (!ok) ui.set({ veil: null }); }); // nothing started: don't leave the outline behind
    editor.selectNone();
  }, [sendTurn]);

  const onMark = useCallback((shape, kind) => {
    const editor = editorRef.current;
    const target = short(shape.id);
    const existing = editor.getCurrentPageShapes().filter(x => x.meta?.markFor === target && x.meta?.by === 'you');
    const same = existing.find(x => x.meta.kind === kind);
    editor.deleteShapes(existing.map(x => x.id));
    if (kind === 'reject' || existing.some(x => x.meta.kind === 'reject')) editor.updateShape({ id: shape.id, type: shape.type, opacity: kind === 'reject' && !same ? 0.35 : 1 });
    if (same) { refreshPending(); return; } // toggled off
    const b = editor.getShapePageBounds(shape.id);
    const meta = { by: 'you', at: Date.now(), sent: false, kind, markFor: target };
    if (kind === 'pick') {
      const pad = 18;
      editor.createShape({ id: createShapeId(), type: 'geo', x: b.minX - pad, y: b.minY - pad, rotation: -0.02, meta, props: { geo: 'ellipse', w: b.w + pad * 2, h: b.h + pad * 2, color: 'pink', fill: 'none', dash: 'draw', size: 'm', richText: { type: 'doc', content: [{ type: 'paragraph' }] } } });
    } else {
      const ins = Math.min(b.w, b.h) * 0.12;
      const [i0, i1] = getIndices(2);
      const stroke = (ax, ay, bx, by) => editor.createShape({ id: createShapeId(), type: 'line', x: ax, y: ay, meta, props: { color: 'red', dash: 'draw', size: 'l', spline: 'line', points: { a: { id: 'a', index: i0, x: 0, y: 0 }, b: { id: 'b', index: i1, x: bx - ax, y: by - ay } } } });
      stroke(b.minX + ins, b.minY + ins, b.maxX - ins, b.maxY - ins);
      stroke(b.maxX - ins, b.minY + ins, b.minX + ins, b.maxY - ins);
    }
    editor.selectNone();
    refreshPending();
  }, [refreshPending]);

  const yourTurn = useCallback(() => {
    const editor = editorRef.current;
    const marks = userMarks(editor);
    if (!marks.length) return;
    const boxes = marks.map(m => editor.getShapePageBounds(m.id)).filter(Boolean);
    const c = boxes.length ? Box.Common(boxes).center : null;
    sendTurn({ kind: 'marks' }, c);
  }, [sendTurn]);

  const stop = useCallback(() => fetch(`/api/boards/${id}/stop`, { method: 'POST' }), [id]);

  // ---- mount ----
  const mountImpl = useRef(null);
  mountImpl.current = editor => {
    editorRef.current = editor;
    window.__dinopad = editor;
    editor.user.updateUserPreferences({ colorScheme: themeRef.current, isSnapMode: false });
    editor.setStyleForNextShapes(DefaultColorStyle, 'pink');
    editor.setStyleForNextShapes(DefaultFontStyle, 'draw');
    // Everything the user makes is theirs, and counts as a mark until it's sent.
    editor.sideEffects.registerBeforeCreateHandler('shape', (shape, source) => (source === 'user' && !shape.meta?.by ? { ...shape, meta: { ...shape.meta, by: 'you', at: Date.now(), sent: false } } : shape));
    const agent = makeAgent(editor, {
      onFresh: ids => {
        if (ui.get().follow) return;
        ui.set({ fresh: [...new Set([...ui.get().fresh, ...ids])] });
      },
    });
    // Board <-> server socket: dino's commands arrive here.
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    let ws, closed = false, tries = 0;
    const connect = () => {
      ws = new WebSocket(`${proto}://${location.host}/ws?board=${id}&tab=${TAB}${tries++ ? '&resume=1' : ''}`);
      wsRef.current = ws;
      ws.onmessage = async ev => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'cmd') {
          try { const result = await agent(msg.op, msg.args); ws.send(JSON.stringify({ type: 'result', id: msg.id, ok: true, result })); }
          catch (e) { ws.send(JSON.stringify({ type: 'result', id: msg.id, ok: false, error: e.message })); }
          scheduleSave();
        }
        if (msg.type === 'media') onMediaMessage(editor, msg);
        if (msg.type === 'bridge') { setBridge(msg); if (msg.connected) setConnHelp(false); }
        if (msg.type === 'hint') toast(msg.text, 12000);
        if (msg.type === 'toast') toast(msg.text, 6000);
        if (msg.type === 'meta') setMeta(m => ({ ...m, ...(msg.name ? { name: msg.name } : {}) }));
        if (msg.type === 'superseded') { closed = true; ui.set({ superseded: true }); ws.close(); return; }
        if (msg.type === 'presence') {
          if (msg.state === 'idle') presence.set({ state: 'idle', label: '' });
          else presence.set({ state: msg.state, label: msg.label });
        }
        if (msg.type === 'run') {
          if (msg.running) presence.set({ running: true, waiting: !!msg.waiting, ...(msg.waiting ? { state: 'idle', label: 'waiting for dino to connect' } : {}) });
          else {
            const spoken = t => { // one short spoken line: first paragraph, no markdown, at most two sentences
              const p = String(t || '').split(/\n\s*\n|\n\s*[-*•]\s/)[0].replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
              const sentences = p.match(/[^.!?]+[.!?]+/g) || [p];
              return sentences.slice(0, 2).join(' ').trim();
            };
            const said = msg.error ? (/limit/i.test(msg.error) ? msg.error : `Something went wrong: ${msg.error}`) : spoken(msg.said);
            { // step aside: an idle cursor shouldn't sit on top of the words it just wrote
              const { x, y } = presence.get();
              const under = editor.getCurrentPageShapes().filter(sh => sh.type !== 'arrow' && editor.getShapePageBounds(sh.id)?.clone().expandBy(6).containsPoint({ x, y }));
              if (under.length) {
                const bs = under.map(sh => editor.getShapePageBounds(sh.id));
                presence.set({ x: Math.max(...bs.map(b => b.maxX)) + 14, y: Math.max(...bs.map(b => b.maxY)) + 6 });
              }
            }
            { // the violet thread: link what the user started from to dino's nearest new work, if dino didn't
              const { roundFrom: from, roundStart: since } = ui.get();
              const src = from && editor.getShape(from);
              if (src && !msg.error) {
                const linked = editor.getBindingsToShape(src.id, 'arrow').some(b => editor.getShape(b.fromId)?.meta?.connector);
                const fresh = editor.getCurrentPageShapes().filter(sh => sh.meta?.by === 'agent' && (sh.meta?.at || 0) >= since && !['arrow', 'caption', 'line', 'draw'].includes(sh.type));
                if (!linked && fresh.length) {
                  const c = editor.getShapePageBounds(src.id).center;
                  const rank = sh => { const b = editor.getShapePageBounds(sh.id); return Math.hypot(b.center.x - c.x, b.center.y - c.y) * (sh.type === 'text' ? 1.6 : 1); };
                  const near = fresh.sort((a, b) => rank(a) - rank(b))[0];
                  agent('draw', { items: [{ type: 'connect', from: short(src.id), to: short(near.id) }] }).catch(() => {});
                }
              }
              ui.set({ roundFrom: null });
            }
            editor.markHistoryStoppingPoint('agent-round-end');
            presence.set({ running: false, waiting: false, state: 'idle', label: '', bubble: said ? { text: said.length > 220 ? said.slice(0, 217) + '…' : said, error: !!msg.error } : null });
            ui.set({ veil: null });
            if (said) setTimeout(() => presence.get().bubble?.text?.startsWith(said.slice(0, 20)) && presence.set({ bubble: null }), msg.error ? 12000 : 9000);
            editor.run(() => { for (const s of editor.getCurrentPageShapes()) if (s.meta?.turnState === 'sent') editor.updateShape({ id: s.id, type: s.type, meta: { ...s.meta, turnState: 'seen' } }); }, { history: 'ignore' });
            if (msg.secs) console.log(`[dinopad] turn took ${msg.secs}s`);
          }
        }
      };
      ws.onclose = () => { if (!closed) setTimeout(connect, 1200); };
    };
    connect();

    // Save + pending marks on every document change.
    const unlisten = editor.store.listen(() => { scheduleSave(); refreshPending(); }, { scope: 'document' });
    // Stop following the moment the user moves the camera themselves.
    const unCam = editor.store.listen(({ changes }) => {
      if (Date.now() < (ui.get().programmaticUntil || 0)) return;
      const moved = Object.values(changes.updated).some(([from]) => from.typeName === 'camera');
      if (moved && ui.get().follow && presence.get().running) ui.set({ follow: false });
    }, { scope: 'session' });

    // Click on empty paper (with nothing selected) to start writing.
    const el = editor.getContainer();
    let down = null;
    const onDown = e => {
      if (e.button !== 0) { down = null; return; }
      down = { x: e.clientX, y: e.clientY, empty: editor.getSelectedShapeIds().length === 0 && !editor.getEditingShapeId(), tool: editor.getCurrentToolId(), onCanvas: !!e.target.closest?.('.tl-canvas') };
    };
    const onUp = e => {
      const d = down; down = null;
      if (!d || !d.empty || !d.onCanvas || d.tool !== 'select' || editor.getCurrentToolId() !== 'select') return;
      if (Date.now() - (ui.get().dismissedAt || 0) < 600) return; // that click only closed the circle-and-ask box
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
      const p = editor.screenToPage({ x: e.clientX, y: e.clientY });
      if (editor.getShapeAtPoint(p, { hitInside: true, margin: 6 })) return;
      setTimeout(() => { if (editor.isIn('select.idle') && !editor.getEditingShapeId()) createNote(editor, p); }, 40);
    };
    el.addEventListener('pointerdown', onDown, true);
    el.addEventListener('pointerup', onUp, true);

    // Sending a note (Enter) and answering an ask card.
    const onSend = ev => {
      const s = editor.getShape(ev.detail.id); if (!s) return;
      const b = editor.getShapePageBounds(s.id);
      sendTurn({ kind: 'note', noteId: short(s.id), text: s.props.text }, { x: b.maxX - 20, y: b.maxY - 10 });
    };
    const onAnswer = ev => {
      const s = editor.getShape(ev.detail.id); if (!s) return;
      const b = editor.getShapePageBounds(s.id);
      sendTurn({ kind: 'answer', askId: short(s.id), question: ev.detail.question, text: ev.detail.answer }, { x: b.center.x, y: b.maxY })
        .then(ok => { if (!ok && editor.getShape(s.id)) editor.updateShape({ id: s.id, type: 'ask', props: { picked: -1 } }); });
    };
    window.addEventListener('dinopad:send-note', onSend);
    window.addEventListener('dinopad:answer', onAnswer);

    // Recordings and videos: dropping or pasting one makes a card; nothing runs until the user picks an action.
    const prevFiles = editor.externalContentHandlers?.files, prevUrl = editor.externalContentHandlers?.url;
    const at = info => info.point || editor.getViewportPageBounds().center;
    editor.registerExternalContentHandler('files', async info => {
      const media = info.files.filter(isMediaFile), rest = info.files.filter(f => !isMediaFile(f));
      const p = at(info);
      media.forEach((f, i) => createMediaFromFile(editor, id, f, { x: p.x + i * 40, y: p.y + i * 40 }));
      if (rest.length && prevFiles) await prevFiles({ ...info, files: rest });
    });
    editor.registerExternalContentHandler('url', async info => {
      if (isVideoUrl(info.url)) return createMediaFromUrl(editor, info.url, at(info));
      return prevUrl?.(info);
    });
    const onMedia = async ev => {
      const s = editor.getShape(ev.detail.id); if (!s) return;
      const { action } = ev.detail;
      const b = editor.getShapePageBounds(s.id);
      const mark = () => editor.run(() => { const cur = editor.getShape(s.id); if (cur && !cur.props.used.includes(action)) editor.updateShape({ id: s.id, type: 'media', props: { used: [...cur.props.used, action] } }); }, { history: 'ignore' });
      if (action === 'transcript' || action === 'retry') { // no dino needed: captions or local Whisper
        const open = action === 'retry' ? true : !s.props.open;
        editor.updateShape({ id: s.id, type: 'media', props: { open } });
        if (open) { mark(); requestTranscript(editor, id, editor.getShape(s.id)); }
        return;
      }
      if (action === 'ask') {
        const pts = [{ x: b.minX - 12, y: b.minY - 12 }, { x: b.maxX + 12, y: b.minY - 12 }, { x: b.maxX + 12, y: b.maxY + 12 }, { x: b.minX - 12, y: b.maxY + 12 }];
        ui.set({ composer: { kind: 'lasso', media: s.id, title: s.props.kind === 'audio' ? 'this recording' : 'this video', region: { x: Math.round(b.minX), y: Math.round(b.minY), w: Math.round(b.w), h: Math.round(b.h) }, shapeIds: [s.id], anchor: { x: b.minX, y: b.maxY }, points: pts } });
        return;
      }
      const ok = await sendTurn({ kind: 'media', action, mediaId: short(s.id), media: { kind: s.props.kind, title: s.props.title, duration: s.props.duration } }, { x: b.maxX - 30, y: b.maxY - 20 });
      if (ok) mark();
    };
    const onDur = ev => { const s = editor.getShape(ev.detail.id); if (s && !s.props.duration) editor.run(() => editor.updateShape({ id: s.id, type: 'media', props: { duration: ev.detail.d } }), { history: 'ignore' }); };
    const onFocus = () => { if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'focus' })); };
    window.addEventListener('dinopad:media', onMedia);
    window.addEventListener('dinopad:media-duration', onDur);
    window.addEventListener('focus', onFocus);

    // Tidy dino's older arrows that cross things (drawn before Dinopad routed arrows itself).
    setTimeout(() => {
      for (const a of editor.getCurrentPageShapes()) {
        if (a.type !== 'arrow' || a.meta?.by !== 'agent') continue;
        const c = arrowCost(editor, a.id);
        if (c.cross || c.label > 400) routeArrow(editor, a.id, { connector: !!a.meta?.connector });
      }
    }, 600); // after fonts load and cards settle
    window.__route = id => routeArrow(editor, id);
    if (editor.getCurrentPageShapeIds().size) editor.zoomToFit({ animation: { duration: 0 } });
    if (editor.getZoomLevel() > 1) editor.resetZoom();
    refreshPending();
    return () => {
      closed = true; ws?.close(); unlisten(); unCam();
      el.removeEventListener('pointerdown', onDown, true); el.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('dinopad:send-note', onSend); window.removeEventListener('dinopad:answer', onAnswer);
      window.removeEventListener('dinopad:media', onMedia); window.removeEventListener('dinopad:media-duration', onDur); window.removeEventListener('focus', onFocus);
    };
  };
  const onMount = useCallback(editor => mountImpl.current(editor), []);

  useEffect(() => { editorRef.current?.user.updateUserPreferences({ colorScheme: theme }); }, [theme]);

  const components = useMemo(() => ({
    Toolbar, InFrontOfTheCanvas: makeOverlay({ onAsk, onMark }),
    MainMenu: null, PageMenu: null, HelpMenu: null, DebugMenu: null, DebugPanel: null, SharePanel: null, ActionsMenu: null, QuickActions: null,
  }), [onAsk, onMark]);

  const rename = async name => { setMeta(await (await fetch(`/api/boards/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })).json()); };
  const showFresh = () => {
    const editor = editorRef.current;
    const boxes = u.fresh.map(i => editor.getShapePageBounds(createShapeId(i))).filter(Boolean);
    ui.set({ fresh: [], follow: true, programmaticUntil: Date.now() + 900 });
    if (boxes.length) editor.zoomToBounds(Box.Common(boxes).expandBy(80), { animation: { duration: 650 }, targetZoom: 1 });
  };

  const snapshot = useMemo(() => (boot?.doc ? { document: migrateFonts(boot.doc) } : undefined), [boot]);
  if (!boot) return <div className="boot">Dinopad<span className="m-caret" /></div>;
  return (
    <div className="board">
      <Tldraw
        licenseKey={undefined}
        shapeUtils={UTILS}
        tools={TOOLS}
        overrides={overrides}
        components={components}
        themes={THEMES}
        snapshot={snapshot}
        onMount={onMount}
      />
      <div className="m-top-left">
        <a className="m-home" href="#/" title="All boards">
          <svg width="22" height="22" viewBox="0 0 64 64"><path d="M14 46c8-2 14-12 20-22s10-12 16-10" fill="none" stroke="var(--you)" strokeWidth="5" strokeLinecap="round" /><path d="M44 12l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="var(--agent)" /></svg>
        </a>
        <input className="m-name" defaultValue={meta?.name} key={meta?.name} onBlur={e => e.target.value.trim() && e.target.value !== meta.name && rename(e.target.value.trim())} onKeyDown={e => e.key === 'Enter' && e.target.blur()} />
      </div>
      <div className="m-top-right">
        {pending > 0 && !pr.running && (
          <button className="m-yourturn" onClick={() => { ui.set({ preview: [] }); yourTurn(); }}
            onMouseEnter={() => { const ed = editorRef.current; if (ed) { const ms = userMarks(ed, { exclude: [ed.getEditingShapeId()] }); ui.set({ preview: [...ms.flatMap(m => (m.ids || [m.id]).map(id => ({ id }))), ...ms.filter(m => m.target).map(m => ({ id: `shape:${short(m.target)}`, target: true }))] }); } }}
            onMouseLeave={() => ui.set({ preview: [] })}>
            ✦ Your turn, dino <span key={pending} className="m-count">{pending} mark{pending > 1 ? 's' : ''}</span>
          </button>
        )}
        {pr.running && <button className="m-stop" onClick={stop} title="Stop dino"><i className={`dot ${pr.state}`} />{pr.label || 'working'} <Elapsed since={pr.since} /> <b>■</b></button>}
        {!u.follow && <button className="m-chip" onClick={() => ui.set({ follow: true })}>Follow dino</button>}
        <div className="m-conn-wrap">
          <button className={`m-chip m-conn ${bridge.connected ? 'on' : 'off'}`} onClick={() => setConnHelp(v => !v)}
            title={bridge.connected ? `dino is connected${mine?.client ? ` through ${mine.client}` : ''}${mine?.where ? ` in ${mine.where}` : ''}. It uses that session's model and settings.` : 'No agent session is connected. Click for how to start one.'}>
            <i className="m-conn-dot" />{bridge.connected ? (mine?.where ? `dino · ${mine.where}` : 'dino') : 'dino offline'}
          </button>
          {connHelp && <ConnectHelp bridge={bridge} onClose={() => setConnHelp(false)} />}
        </div>
        <button className="m-chip m-icon" title="Light / dark" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="3" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg> : <svg width="16" height="16" viewBox="0 0 16 16"><path d="M13.5 9.6A5.8 5.8 0 0 1 6.4 2.5a5.8 5.8 0 1 0 7.1 7.1z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>}</button>
      </div>
      {u.fresh.length > 0 && <button className="m-fresh" onClick={showFresh}>↓ {u.fresh.length} new from dino</button>}
      {u.toast && <div className="m-toast">{u.toast.text}</div>}
      {u.superseded && (
        <div className="m-cover">
          <div className="m-cover-card">
            <div className="m-cover-title">This board is open in another tab</div>
            <p>dino draws in one place at a time, so this copy has stepped aside.</p>
            <button onClick={() => location.reload()}>Use it here</button>
          </div>
        </div>
      )}
    </div>
  );
}
