// Recordings and videos on the board. Dropping one never starts dino: the card offers actions
// (summarize, transcript, key moments / action items, ask…) and waits for the user to pick one.
import { useEffect, useRef, useState } from 'react';
import { BaseBoxShapeUtil, HTMLContainer, T, createShapeId } from 'tldraw';
import { createStore, useStore, presence, ui, toast } from './store.js';
import { stop, useFitHeight, rectPath } from './shapes.jsx';

// Transient per-card state (transcription progress, loaded transcripts): not saved in the board.
export const mediaState = createStore({});
const setMS = (id, patch) => mediaState.set(s => ({ [id]: { ...(s[id] || {}), ...patch } }));
const transcripts = new Map(); // key -> transcript

export const clock = s => { s = Math.max(0, Math.round(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
export const isMediaFile = f => /^(audio|video)\//.test(f.type) || /\.(mp3|m4a|aac|wav|ogg|opus|flac|webm|mp4|m4v|mov|mkv)$/i.test(f.name);
export function ytId(url) {
  try {
    const u = new URL(url); const h = u.hostname.replace(/^(www|m|music)\./, '');
    if (h === 'youtu.be') return u.pathname.slice(1, 12) || null;
    if (h === 'youtube.com' || h === 'youtube-nocookie.com') return u.searchParams.get('v')?.slice(0, 11) || u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/)?.[1] || null;
  } catch {}
  return null;
}
export const isVideoUrl = url => !!ytId(url) || /^https?:\/\/(www\.)?(vimeo\.com|loom\.com|dailymotion\.com|twitch\.tv|ted\.com\/talks)/i.test(url) || /^https?:\/\/\S+\.(mp4|webm|mov|m4v)(\?|$)/i.test(url);
const vimeoId = url => url.match(/vimeo\.com\/(?:video\/)?(\d+)/)?.[1];

const ACTIONS = {
  audio: [['summarize', 'Summarize'], ['transcript', 'Transcript'], ['actions', 'Action items'], ['ask', 'Ask…']],
  video: [['summarize', 'Summarize'], ['transcript', 'Transcript'], ['moments', 'Key moments'], ['ask', 'Ask…']],
};
const ICON = {
  summarize: <svg viewBox="0 0 16 16"><path d="M3 4h10M3 8h7M3 12h4" /></svg>,
  transcript: <svg viewBox="0 0 16 16"><path d="M3 3.5h10v7H7l-3 2.5v-2.5H3z" /><path d="M5.5 6h5M5.5 8h3" /></svg>,
  actions: <svg viewBox="0 0 16 16"><path d="M3 4.5l1.2 1.2L6.5 3.4M3 10.5l1.2 1.2 2.3-2.3M9 5h4M9 11h4" /></svg>,
  moments: <svg viewBox="0 0 16 16"><path d="M2 8h12" /><circle cx="4.5" cy="8" r="1.4" /><circle cx="9" cy="8" r="1.4" /><circle cx="12.5" cy="8" r="1.4" /></svg>,
  ask: <svg viewBox="0 0 16 16"><path d="M8 2.5l1.3 3.2 3.2 1.3-3.2 1.3L8 11.5 6.7 8.3 3.5 7l3.2-1.3z" /></svg>,
};

// Ask the server for a transcript. Cached ones come straight back; new ones report progress over the socket.
export async function requestTranscript(editor, boardId, shape) {
  const p = shape.props;
  if (p.tkey && transcripts.has(p.tkey)) return transcripts.get(p.tkey);
  setMS(shape.id, { status: 'working', progress: 0.02, label: p.kind === 'audio' || p.kind === 'video' ? 'transcribing' : 'fetching captions', error: '' });
  const local = p.kind === 'audio' || p.kind === 'video';
  const r = await (await fetch(`/api/boards/${boardId}/transcript`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shape: shape.id, kind: p.kind, ...(local ? { src: p.src } : { url: p.src }) }) })).json();
  if (r.error) { setMS(shape.id, { status: 'error', error: r.error }); return null; }
  if (r.status === 'done') { gotTranscript(editor, shape.id, r.key, r.transcript); return r.transcript; }
  return null; // arrives later via onMediaMessage
}
export function gotTranscript(editor, id, key, t) {
  transcripts.set(key, t);
  setMS(id, { status: 'done', progress: 1, key });
  const s = editor.getShape(id);
  if (s && s.props.tkey !== key) editor.run(() => editor.updateShape({ id, type: 'media', props: { tkey: key } }), { history: 'ignore' });
}
export function onMediaMessage(editor, msg) {
  if (msg.status === 'working') setMS(msg.shape, { status: 'working', progress: msg.progress, label: msg.label || 'transcribing' });
  if (msg.status === 'done') gotTranscript(editor, msg.shape, msg.key, msg.transcript);
  if (msg.status === 'error') setMS(msg.shape, { status: 'error', error: msg.error });
}

// Waveform peaks for a dropped recording (small files only: decoding is all in memory).
export async function peaksOf(file, n = 64) {
  if (file.size > 60e6) return [];
  try {
    const ctx = new OfflineAudioContext(1, 2, 44100);
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const d = buf.getChannelData(0), step = Math.floor(d.length / n), out = [];
    for (let i = 0; i < n; i++) { let m = 0; for (let j = i * step; j < (i + 1) * step; j += 16) m = Math.max(m, Math.abs(d[j])); out.push(m); }
    const top = Math.max(...out, 1e-3);
    return { peaks: out.map(v => Math.round((0.12 + 0.88 * Math.sqrt(v / top)) * 100) / 100), duration: buf.duration };
  } catch { return []; }
}

// Make a media card. Files upload in the background; links fetch title/thumbnail.
export async function createMediaFromFile(editor, boardId, file, point) {
  const video = /^video\//.test(file.type) || /\.(mp4|m4v|mov|mkv)$/i.test(file.name) || (/\.webm$/i.test(file.name) && !/^audio/.test(file.type));
  const id = createShapeId();
  const w = video ? 440 : 400;
  editor.createShape({ id, type: 'media', x: point.x - w / 2, y: point.y - 60, meta: { by: 'you', at: Date.now(), sent: true }, props: { w, h: video ? 360 : 168, kind: video ? 'video' : 'audio', title: file.name.replace(/\.[^.]+$/, ''), author: video ? 'Video' : 'Recording', src: '', thumb: '', duration: 0, peaks: [], tkey: '', open: false, used: [] } });
  editor.select(id);
  setMS(id, { status: 'uploading', progress: 0, label: 'adding to the board' });
  const [up, wave] = await Promise.all([
    fetch(`/api/boards/${boardId}/media`, { method: 'POST', headers: { 'x-name': encodeURIComponent(file.name), 'content-type': file.type || 'application/octet-stream' }, body: file }).then(r => r.json()).catch(e => ({ error: e.message })),
    video ? Promise.resolve({}) : peaksOf(file),
  ]);
  if (!editor.getShape(id)) return;
  if (up.error) { setMS(id, { status: 'error', error: `upload failed: ${up.error}` }); return; }
  editor.updateShape({ id, type: 'media', props: { src: up.src, ...(wave.peaks ? { peaks: wave.peaks, duration: Math.round(wave.duration) } : {}) } });
  setMS(id, { status: '' });
}
export async function createMediaFromUrl(editor, url, point) {
  const yt = ytId(url);
  const direct = /\.(mp4|webm|mov|m4v)(\?|$)/i.test(url);
  const id = createShapeId();
  editor.createShape({ id, type: 'media', x: point.x - 220, y: point.y - 150, meta: { by: 'you', at: Date.now(), sent: true }, props: { w: 440, h: 360, kind: yt ? 'youtube' : direct ? 'video' : 'web', title: '', author: '', src: url, thumb: yt ? `https://i.ytimg.com/vi/${yt}/hqdefault.jpg` : '', duration: 0, peaks: [], tkey: '', open: false, used: [] } });
  editor.select(id);
  if (direct) { editor.updateShape({ id, type: 'media', props: { title: decodeURIComponent(url.split('/').pop().split('?')[0]), author: new URL(url).hostname } }); return; }
  const fill = async full => {
    const v = await (await fetch(`/api/video?url=${encodeURIComponent(url)}${full ? '&full=1' : ''}`)).json();
    if (!editor.getShape(id)) return;
    if (v.error) { if (!editor.getShape(id).props.title) editor.updateShape({ id, type: 'media', props: { title: url, author: new URL(url).hostname } }); return; }
    const cur = editor.getShape(id).props;
    editor.run(() => editor.updateShape({ id, type: 'media', props: { title: v.title || cur.title || url, author: v.author || cur.author, thumb: cur.thumb || v.thumb || '', duration: v.duration || cur.duration } }), { history: 'ignore' });
  };
  await fill(false);
  if (!editor.getShape(id)?.props.duration) fill(true).catch(() => {}); // yt-dlp knows the length (a few seconds)
}

// ---------- the card ----------
function Wave({ peaks, progress, onSeek }) {
  const bars = peaks.length ? peaks : Array.from({ length: 64 }, (_, i) => 0.25 + 0.2 * Math.abs(Math.sin(i * 0.7)) + 0.15 * Math.abs(Math.sin(i * 2.3)));
  return (
    <div className="m-wave" onPointerDown={stop} onPointerUp={stop} onClick={e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); onSeek((e.clientX - r.left) / r.width); }}>
      {bars.map((v, i) => <i key={i} className={i / bars.length < progress ? 'on' : ''} style={{ height: `${Math.round(v * 100)}%` }} />)}
    </div>
  );
}

function Transcript({ shape, st, onSeek, onClose, onRetry }) {
  const body = useRef(null);
  const t = st.key ? transcripts.get(st.key) : shape.props.tkey ? transcripts.get(shape.props.tkey) : null;
  useEffect(() => { // scroll the transcript, not the canvas
    const el = body.current; if (!el) return;
    const f = e => { if (el.scrollHeight > el.clientHeight) e.stopPropagation(); };
    el.addEventListener('wheel', f, { passive: true });
    return () => el.removeEventListener('wheel', f);
  }, [t]);
  const copy = e => { e.stopPropagation(); navigator.clipboard?.writeText(t.segments.map(s => `[${clock(s.start)}] ${s.text}`).join('\n')).then(() => toast('Transcript copied')); };
  return (
    <div className="m-tx" onPointerDown={stop} onPointerUp={stop}>
      <div className="m-tx-head">
        <b>Transcript</b>
        {t && <span>{t.source === 'captions' ? 'from captions' : 'local Whisper'} · {t.words.toLocaleString()} words</span>}
        {t && <button onClick={copy}>Copy</button>}
        <button className="x" onClick={e => { e.stopPropagation(); onClose(); }} title="Close">✕</button>
      </div>
      {st.status === 'working' && !t && <div className="m-tx-wait"><div className="m-tx-bar"><i style={{ width: `${Math.round((st.progress || 0.03) * 100)}%` }} /></div>{st.label || 'working'}… {st.progress > 0.06 ? `${Math.round(st.progress * 100)}%` : ''}</div>}
      {st.status === 'error' && !t && <div className="m-tx-err">{st.error}<button onClick={e => { e.stopPropagation(); onRetry(); }}>Try again</button></div>}
      {t && <div className="m-tx-body" ref={body}>{t.segments.map((s, i) => (
        <div key={i} className="m-tx-row"><button className="m-tx-t" onClick={e => { e.stopPropagation(); onSeek(s.start); }}>{clock(s.start)}</button><span>{s.text}</span></div>
      ))}</div>}
    </div>
  );
}

function Media({ shape }) {
  const p = shape.props;
  const ref = useRef(null), el = useRef(null);
  useFitHeight(shape, ref, 80);
  const st = useStore(mediaState)[shape.id] || {};
  const pr = useStore(presence), u = useStore(ui);
  const busy = pr.running && u.roundFrom === shape.id;
  const [playing, setPlaying] = useState(false);
  const [start, setStart] = useState(0);
  const [pos, setPos] = useState(0);
  const isAudio = p.kind === 'audio';
  const act = (action, e) => { e.stopPropagation(); window.dispatchEvent(new CustomEvent('dinopad:media', { detail: { id: shape.id, action } })); };
  const seek = t => {
    if (p.kind === 'youtube' || p.kind === 'web') { setStart(Math.floor(t)); setPlaying(true); return; }
    const m = el.current; if (!m) return;
    m.currentTime = t; m.play(); setPlaying(true);
  };
  const toggle = e => {
    e?.stopPropagation();
    if (p.kind === 'web') { const v = vimeoId(p.src); if (!v) { window.open(p.src, '_blank', 'noopener'); return; } }
    if (p.kind === 'youtube' || p.kind === 'web') { setPlaying(x => !x); return; }
    const m = el.current; if (!m) return;
    if (m.paused) { m.play(); setPlaying(true); } else { m.pause(); setPlaying(false); }
  };
  const loading = !p.title || st.status === 'uploading';
  const yt = ytId(p.src), vm = vimeoId(p.src || '');
  const actions = ACTIONS[isAudio ? 'audio' : 'video'];
  return (
    <HTMLContainer className={`m-media kind-${p.kind} ${busy ? 'busy' : ''} ${playing ? 'playing' : ''}`} style={{ width: p.w, height: p.h }}>
      <div ref={ref} className="m-media-inner">
        {isAudio ? (
          <div className="m-media-audio">
            <div className="m-media-row">
              <button className="m-media-play" onPointerDown={stop} onPointerUp={stop} onClick={toggle} disabled={!p.src} title={playing ? 'Pause' : 'Play'}>
                {playing ? <svg viewBox="0 0 16 16"><rect x="4" y="3" width="3" height="10" rx="1" /><rect x="9" y="3" width="3" height="10" rx="1" /></svg> : <svg viewBox="0 0 16 16"><path d="M5 3.2v9.6c0 .4.4.6.7.4l7.4-4.8c.3-.2.3-.6 0-.8L5.7 2.8c-.3-.2-.7 0-.7.4z" /></svg>}
              </button>
              <div className="m-media-meta">
                <div className="m-media-title">{p.title || 'Recording'}</div>
                <div className="m-media-sub"><span className="m-media-badge">REC</span>{p.duration ? (pos ? `${clock(pos)} / ${clock(p.duration)}` : clock(p.duration)) : st.status === 'uploading' ? 'adding…' : 'recording'}</div>
              </div>
            </div>
            <Wave peaks={p.peaks || []} progress={p.duration ? pos / p.duration : 0} onSeek={f => p.duration && seek(f * p.duration)} />
            {p.src && <audio ref={el} src={p.src} preload="metadata" onTimeUpdate={e => setPos(e.currentTarget.currentTime)} onEnded={() => setPlaying(false)} onPause={() => setPlaying(false)} onPlay={() => setPlaying(true)} />}
          </div>
        ) : (
          <div className="m-media-frame" onPointerDown={playing ? stop : undefined}>
            {p.kind === 'video' ? (
              p.src ? <video ref={el} src={playing ? p.src : `${p.src}#t=0.5`} preload="metadata" controls={playing} playsInline
                onLoadedMetadata={e => { const d = Math.round(e.currentTarget.duration || 0); if (d && !p.duration) window.dispatchEvent(new CustomEvent('dinopad:media-duration', { detail: { id: shape.id, d } })); }}
                onPointerDown={playing ? stop : undefined} onEnded={() => setPlaying(false)} /> : <div className="m-media-skel" />
            ) : playing && (yt || vm) ? (
              <iframe title={p.title} src={yt ? `https://www.youtube-nocookie.com/embed/${yt}?autoplay=1&start=${start}&rel=0` : `https://player.vimeo.com/video/${vm}?autoplay=1#t=${start}s`} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
            ) : p.thumb ? <img src={p.thumb} alt="" draggable={false} /> : <div className="m-media-skel" />}
            {!playing && (
              <button className={`m-media-big ${p.kind === 'youtube' ? 'yt' : ''}`} onPointerDown={stop} onPointerUp={stop} onClick={toggle} title="Play here">
                <svg viewBox="0 0 24 24"><path d="M9 7.2v9.6c0 .5.5.8.9.5l7.3-4.8c.4-.2.4-.8 0-1L9.9 6.7c-.4-.3-.9 0-.9.5z" /></svg>
              </button>
            )}
            {!playing && p.duration > 0 && <span className="m-media-dur">{clock(p.duration)}</span>}
          </div>
        )}
        {!isAudio && (
          <div className="m-media-info">
            <div className={`m-media-title ${loading ? 'skel' : ''}`}>{p.title || ' '}</div>
            <div className="m-media-sub">{p.kind === 'youtube' && <span className="m-yt-dot" />}{p.author || (p.kind === 'youtube' ? 'YouTube' : p.kind === 'video' ? 'Video' : '')}</div>
          </div>
        )}
        {st.status === 'uploading' && <div className="m-media-up"><i /></div>}
        <div className="m-media-actions">
          {actions.map(([k, label]) => (
            <button key={k} className={`m-media-act ${k} ${(p.used || []).includes(k) ? 'used' : ''} ${k === 'transcript' && p.open ? 'on' : ''}`}
              disabled={!p.src || (busy && k !== 'transcript')} onPointerDown={stop} onPointerUp={stop} onClick={e => act(k, e)}>
              {ICON[k]}{label}{k === 'transcript' && st.status === 'working' && !p.open ? <em>{Math.round((st.progress || 0) * 100)}%</em> : null}
            </button>
          ))}
        </div>
        {busy && <div className="m-media-busy"><span className="m-spark">✦</span> dino is {isAudio ? 'listening' : 'watching'}<span className="m-dots"><i /><i /><i /></span></div>}
        {p.open && <Transcript shape={shape} st={st} onSeek={seek} onClose={() => window.dispatchEvent(new CustomEvent('dinopad:media', { detail: { id: shape.id, action: 'transcript' } }))} onRetry={() => window.dispatchEvent(new CustomEvent('dinopad:media', { detail: { id: shape.id, action: 'retry' } }))} />}
      </div>
    </HTMLContainer>
  );
}

export class MediaShapeUtil extends BaseBoxShapeUtil {
  static type = 'media';
  static props = { w: T.number, h: T.number, kind: T.string, title: T.string, author: T.string, src: T.string, thumb: T.string, duration: T.number, peaks: T.arrayOf(T.number), tkey: T.string, open: T.boolean, used: T.arrayOf(T.string) };
  getDefaultProps() { return { w: 420, h: 360, kind: 'youtube', title: '', author: '', src: '', thumb: '', duration: 0, peaks: [], tkey: '', open: false, used: [] }; }
  canResize() { return true; }
  isAspectRatioLocked() { return false; }
  component(shape) { return <Media shape={shape} />; }
  getIndicatorPath(shape) { return rectPath(shape); }
  onResize(shape, info) { const r = super.onResize(shape, info); return { ...r, props: { ...r.props, w: Math.max(300, r.props.w), h: shape.props.h } }; }
}
