// Dinopad server: serves the app (Vite in dev), stores boards, hands canvas turns to the user's
// connected agent session (dino), and relays its canvas commands to the open board.
import http from 'node:http';
import fs from 'node:fs/promises';
import fss from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { videoInfo, getTranscript, cachedTranscript, transcriptText, clock } from './media.mjs';

import { ROOT, HOME, BOARDS as DATA, PROJECTS, PORT, VERSION, DEV } from './paths.mjs';
// Boards used to live in <repo>/data/boards. Copy them over once (the old folder is left as it was).
const OLD = path.join(ROOT, 'data', 'boards');
if (!fss.existsSync(DATA) && fss.existsSync(OLD) && fss.readdirSync(OLD).length) {
  await fs.cp(OLD, DATA, { recursive: true });
  console.log(`Copied your boards from ${OLD} to ${DATA}. The old folder is unchanged; delete it once you've checked.`);
}
await fs.mkdir(DATA, { recursive: true });

// ---------- boards ----------
const metaPath = id => path.join(DATA, id, 'meta.json');
const docPath = id => path.join(DATA, id, 'doc.json');
const safeId = id => /^[a-z0-9-]{4,40}$/.test(id || '');
async function readJSON(p, fallback) { try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch { return fallback; } }
async function writeJSON(p, v) { await fs.mkdir(path.dirname(p), { recursive: true }); const t = p + '.tmp'; await fs.writeFile(t, JSON.stringify(v)); await fs.rename(t, p); }

async function listBoards() {
  const ids = (await fs.readdir(DATA, { withFileTypes: true })).filter(d => d.isDirectory()).map(d => d.name);
  const metas = (await Promise.all(ids.map(id => readJSON(metaPath(id), null)))).filter(Boolean);
  return metas.filter(m => !m.archived).sort((a, b) => b.updated - a.updated);
}
async function createBoard(name) {
  const id = crypto.randomBytes(5).toString('hex');
  const meta = { id, name: name || 'Untitled board', created: Date.now(), updated: Date.now(), thumb: null };
  await writeJSON(metaPath(id), meta);
  await fs.mkdir(path.join(DATA, id, 'work'), { recursive: true });
  return meta;
}
async function patchMeta(id, patch) {
  const meta = await readJSON(metaPath(id), null);
  if (!meta) throw new Error('no such board');
  Object.assign(meta, patch);
  await writeJSON(metaPath(id), meta);
  return meta;
}

// ---------- live board sockets ----------
const sockets = new Map(); // boardId -> Set<ws>
const pending = new Map(); // cmd id -> {resolve, reject, timer}
function broadcast(board, msg) { for (const ws of sockets.get(board) || []) if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }
function sendCmd(board, op, args, timeoutMs = 120000) {
  const conns = [...(sockets.get(board) || [])].filter(ws => ws.readyState === 1 && !ws.superseded).reverse(); // newest tab owns the board
  if (!conns.length) return Promise.reject(new Error('The board is not open in a browser, so there is nothing to draw on.'));
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`the board did not answer "${op}" within ${timeoutMs / 1000}s`)); }, timeoutMs);
    pending.set(id, { resolve, reject, timer, ws: conns[0] });
    conns[0].send(JSON.stringify({ type: 'cmd', id, op, args }));
  });
}

// Fetch a web image server-side so the browser gets a data URL (no CORS, no hotlinking).
// Wikimedia only renders thumbnails at standard widths; any other width is a 400.
const wikiFix = url => url.replace(/^https:\/\/thumb\.wikimedia\.org\//, 'https://upload.wikimedia.org/').replace(/(\/thumb\/.+\/)\d+px-([^/]+)$/, '$1960px-$2');
async function fetchImage(url) {
  if (images.has(url)) return images.get(url);
  const out = await fetchImageUncached(url);
  if (images.size > 200) images.clear();
  images.set(url, out);
  return out;
}
async function fetchImageUncached(url) {
  if (!/^https?:\/\//.test(url)) throw new Error('image url must be http(s)');
  if (/wikimedia\.org\//.test(url)) url = wikiFix(url);
  let r = await wfetch(url);
  if (!r.ok && /\/thumb\//.test(url)) { // smaller than 960px: take the original file
    const orig = url.replace('/thumb/', '/').replace(/\/[^/]+$/, '');
    r = await wfetch(orig);
  }
  if (!r.ok) throw new Error(`image fetch failed: HTTP ${r.status}`);
  const type = (r.headers.get('content-type') || '').split(';')[0];
  if (!type.startsWith('image/')) throw new Error(`that url is not an image (${type || 'unknown type'})`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 12e6) throw new Error('image is larger than 12 MB');
  return `data:${type};base64,${buf.toString('base64')}`;
}

// Find a freely licensed photo for a subject: the Wikipedia article's lead image first, then a Wikimedia Commons search.
const UA = { 'user-agent': 'Dinopad/0.1 (local canvas app)' };
// Wikimedia rate-limits bursts: retry 429/503 politely, and remember answers.
const wfetch = async (url, tries = 4) => {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: UA, redirect: 'follow' });
    if ((r.status === 429 || r.status === 503) && i < tries) { await new Promise(z => setTimeout(z, 800 * 2 ** i + Math.random() * 300)); continue; }
    return r;
  }
};
const wjson = async url => { const r = await wfetch(url); if (!r.ok) throw new Error(`Wikimedia HTTP ${r.status}`); return r.json(); };
const found = new Map(), images = new Map();
const strip = h => String(h || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
async function findImage(query) {
  const key = query.toLowerCase().trim();
  if (found.has(key)) return found.get(key);
  const hit = await findImageUncached(query);
  found.set(key, hit);
  return hit;
}
async function findImageUncached(query) {
  const q = encodeURIComponent(query);
  try {
    const sr = await wjson(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${q}&srlimit=1&format=json`);
    const title = sr?.query?.search?.[0]?.title;
    if (title) {
      const sum = await wjson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`);
      const src = sum?.thumbnail?.source && sum.thumbnail.source.replace(/\/\d+px-/, '/960px-');
      if (src) return { url: src, credit: `${title}, Wikipedia` };
    }
  } catch {}
  const cs = await wjson(`https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${q}%20filetype:bitmap&gsrnamespace=6&gsrlimit=3&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=960&format=json`);
  const pages = Object.values(cs?.query?.pages || {}).sort((a, b) => a.index - b.index);
  const ii = pages[0]?.imageinfo?.[0];
  if (!ii) throw new Error(`no free photo found for "${query}"`);
  const artist = strip(ii.extmetadata?.Artist?.value).slice(0, 40), lic = strip(ii.extmetadata?.LicenseShortName?.value);
  return { url: ii.thumburl || ii.url, credit: [artist, lic, 'Wikimedia Commons'].filter(Boolean).join(', ') };
}

// ---------- dino: the user's own agent session, connected through MCP ----------
// Dinopad never runs a model itself. Whatever the user does on the canvas (a note, a circle-and-ask,
// an answer, a media action) becomes a turn that is handed to their connected agent session, which
// answers with Dinopad's MCP tools using its own model and settings.
const MCP_PATH = path.join(ROOT, 'server', 'mcp.mjs');
const bridges = []; // {id, ws, client}, newest last
const lastBridgeFor = new Map(); // board -> bridge id that last drew on it
let activeBoard = null; // the board most recently opened or focused in a browser
const liveBridges = () => bridges.filter(b => b.ws.readyState === 1);
const where = b => b.project ? path.basename(b.project) : '';
function bridgeStatus() { const l = liveBridges(), b = l[l.length - 1]; return { type: 'bridge', connected: l.length, client: b?.client || '', where: b ? where(b) : '', sessions: l.map(x => ({ client: x.client, where: where(x), board: x.board })), mcp: MCP_PATH }; }
function broadcastAll(msg) { for (const set of sockets.values()) for (const ws of set) if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }
const announceBridge = () => broadcastAll(bridgeStatus());

const runs = new Map(); // boardId -> {turnId, kind, content, started, last, bridge, waiting, picked}
const owners = new Map(); // boardId -> tab id that may save

function turnPrompt(turn, meta = {}) {
  const lines = [];
  if (!meta.name || meta.name === 'Untitled board') lines.push('(This board has no name yet; rename can name it.)');
  if (turn.kind === 'note') lines.push(`The user wrote a note on the board (id "${turn.noteId}"):\n"${turn.text}"`);
  if (turn.kind === 'lasso') lines.push(`The user circled a region of the board and asked about it:\n"${turn.text}"\nRegion (page coords): ${JSON.stringify(turn.region)}. Shapes inside: ${(turn.shapeIds || []).join(', ') || 'none'}.`);
  if (turn.kind === 'answer') lines.push(`The user answered your question "${turn.question}" (ask card "${turn.askId}"): ${turn.text}`);
  if (turn.kind === 'media') {
    const what = turn.media?.kind === 'audio' ? 'recording' : 'video';
    const tapped = { summarize: 'Summarize', moments: 'Key moments', actions: 'Action items' };
    lines.push(`The user acted on the ${what} "${turn.media?.title || turn.mediaId}" (shape "${turn.mediaId}"${turn.media?.duration ? `, ${clock(turn.media.duration)} long` : ''}).`);
    lines.push(tapped[turn.action] ? `They tapped "${tapped[turn.action]}".` : `Their question about it: "${turn.text}"`);
    lines.push(`The media tool {id:"${turn.mediaId}"} returns its transcript.`);
  }
  if (turn.kind === 'marks') lines.push('The user marked up the board and handed it back to you ("your turn").');
  if (turn.marks?.length) lines.push('Their marks since your last turn:\n' + turn.marks.map(m => '- ' + m.text).join('\n'));
  lines.push('\nBoard digest:\n' + (turn.digest || '(empty board)'));
  return lines.join('\n');
}

function turnFooter(board, meta) {
  return `\n\n(This came from the Dinopad canvas: board "${meta.name}", id ${board}. Pass board:"${board}" to the Dinopad tools. Call finish_turn {board:"${board}", said} when you're done.)`;
}

function pickBridge(board) {
  const l = liveBridges(); if (!l.length) return null;
  // The session started for this board (dino in that project folder) first, then whoever last drew on it, then the newest.
  return l.findLast(b => b.board === board) || l.find(b => b.id === lastBridgeFor.get(board)) || l[l.length - 1];
}
async function startTurn(board, turn) {
  if (runs.has(board)) throw new Error(runs.get(board).waiting ? 'Your last message is still waiting for dino to connect. Stop it, or connect dino first.' : 'dino is still working on your last message here.');
  const meta = await readJSON(metaPath(board), null);
  if (!meta) throw new Error('no such board');
  const run = { turnId: crypto.randomUUID().slice(0, 8), kind: turn.kind, content: turnPrompt(turn, meta) + turnFooter(board, meta), started: Date.now(), last: Date.now(), bridge: null, waiting: false, picked: false };
  runs.set(board, run);
  // no word from dino for 10 minutes after it picked the turn up: free the board
  run.idle = setInterval(() => { if (!run.waiting && Date.now() - run.last > 10 * 60e3) finishTurn(board, { error: 'dino went quiet for 10 minutes; the turn was closed. Ask again if it needs finishing.' }); }, 30e3);
  console.log(`[${board}] turn (${turn.kind})`);
  deliver(board);
}
function deliver(board, note = '') {
  const run = runs.get(board); if (!run) return;
  const br = pickBridge(board);
  clearTimeout(run.pickTimer);
  if (!br) {
    run.waiting = true; run.bridge = null;
    broadcast(board, { type: 'run', running: true, waiting: true });
    console.log(`[${board}] no agent session connected; turn waits`);
    broadcast(board, { type: 'hint', text: 'dino isn\'t connected. Open a terminal in your project folder and type: dino. This message waits and goes over when it connects.' });
    return;
  }
  run.waiting = false; run.bridge = br; run.picked = false; run.last = Date.now();
  br.ws.send(JSON.stringify({ type: 'turn', board, turnId: run.turnId, kind: run.kind, content: note + run.content }));
  broadcast(board, { type: 'run', running: true });
  broadcast(board, { type: 'presence', state: 'reading', label: 'dino has it' });
  console.log(`[${board}] turn ${run.turnId} → ${br.client || 'agent'} (${br.id})`);
  // A session started without canvas messages never sees the turn. Say so if nothing happens.
  run.pickTimer = setTimeout(() => {
    if (runs.get(board) !== run || run.picked) return;
    broadcast(board, { type: 'hint', text: 'dino hasn\'t picked this up yet. If its session is busy, it will get to it after the current task. If it was started with plain claude rather than dino, canvas notes can\'t reach it: restart it with dino, or type "check the canvas" there.' });
    console.log(`[${board}] turn ${run.turnId} not picked up after 40s`);
  }, 40000);
}
function touched(board, bridgeId) { // dino used a tool on this board
  if (bridgeId) lastBridgeFor.set(board, bridgeId);
  const r = runs.get(board); if (!r) return;
  r.last = Date.now();
  if (!r.picked && !r.waiting) { r.picked = true; clearTimeout(r.pickTimer); }
}
function finishTurn(board, { said = '', error = null } = {}) {
  const run = runs.get(board); if (!run) return false;
  clearInterval(run.idle); clearTimeout(run.pickTimer); runs.delete(board);
  const secs = Math.round((Date.now() - run.started) / 1000);
  console.log(`[${board}] turn ${run.turnId} done in ${secs}s${error ? ` (${error})` : ''}`);
  broadcast(board, { type: 'run', running: false, secs, said: String(said).slice(0, 400), error });
  broadcast(board, { type: 'presence', state: 'idle', label: '' });
  return true;
}

// ---------- media jobs ----------
function mediaJob(board, { src, url, kind }) {
  const dir = path.join(DATA, board, 'media');
  if (url) { const k = url.replace(/^https?:\/\//, '').replace(/[^a-z0-9]+/gi, '-').slice(0, 80); return { dir, key: `url-${k}`, url }; }
  const f = String(src || '').match(/\/media\/([\w.-]+)$/)?.[1];
  if (f) return { dir, key: `file-${f.replace(/\.\w+$/, '')}`, file: path.join(dir, f), kind };
  return null;
}
async function runTranscript(board, shape, job) {
  let last = 0;
  const tell = (progress, label) => { if (Date.now() - last < 400 && progress < 1) return; last = Date.now(); broadcast(board, { type: 'media', shape, status: 'working', progress, label }); };
  try {
    const t = await getTranscript(job, tell);
    broadcast(board, { type: 'media', shape, status: 'done', key: job.key, transcript: t });
    return t;
  } catch (e) {
    broadcast(board, { type: 'media', shape, status: 'error', error: e.message });
    throw e;
  }
}

// ---------- http ----------
async function body(req) { let s = ''; for await (const c of req) s += c; return s ? JSON.parse(s) : {}; }
function send(res, code, v) { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); }

const isOpen = id => [...(sockets.get(id) || [])].some(w => w.readyState === 1 && !w.superseded);
async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // api, ...
  const m = req.method;
  if (parts[1] === 'boards' && parts.length === 2) {
    if (m === 'GET') return send(res, 200, await listBoards());
    if (m === 'POST') { const b = await body(req); return send(res, 200, await createBoard(b.name)); }
  }
  if (parts[1] === 'boards' && parts[2]) {
    const id = parts[2];
    if (!safeId(id)) return send(res, 400, { error: 'bad id' });
    const sub = parts[3];
    if (!sub && m === 'GET') {
      const meta = await readJSON(metaPath(id), null);
      if (!meta) return send(res, 404, { error: 'no such board' });
      return send(res, 200, { meta, doc: await readJSON(docPath(id), null), running: runs.has(id), bridge: bridgeStatus() });
    }
    if (!sub && m === 'PUT') { const b = await body(req); if (b.owner && owners.has(id) && b.owner !== owners.get(id)) return send(res, 409, { error: 'superseded' }); await writeJSON(docPath(id), b.doc); await patchMeta(id, { updated: Date.now(), ...(b.thumb ? { thumb: b.thumb } : {}) }); return send(res, 200, { ok: true }); }
    if (!sub && m === 'PATCH') { const b = await body(req); const allowed = {}; for (const k of ['name', 'archived']) if (k in b) allowed[k] = b[k]; return send(res, 200, await patchMeta(id, allowed)); }
    if (sub === 'turn' && m === 'POST') { try { await startTurn(id, await body(req)); return send(res, 200, { ok: true }); } catch (e) { return send(res, 409, { error: e.message }); } }
    if (sub === 'stop' && m === 'POST') {
      const r = runs.get(id);
      if (r && !r.waiting && r.bridge?.ws.readyState === 1) r.bridge.ws.send(JSON.stringify({ type: 'stop', board: id, turnId: r.turnId }));
      if (r) finishTurn(id, { said: r.waiting ? '' : 'Stopped.' });
      return send(res, 200, { ok: true });
    }
    if (sub === 'media' && m === 'POST' && !parts[4]) { // upload a dropped recording/video (raw body)
      const name = decodeURIComponent(String(req.headers['x-name'] || 'recording'));
      const ext = (name.match(/\.([a-z0-9]{1,5})$/i)?.[1] || 'bin').toLowerCase();
      const file = `${crypto.randomBytes(6).toString('hex')}.${ext}`;
      const dir = path.join(DATA, id, 'media'); await fs.mkdir(dir, { recursive: true });
      const { pipeline } = await import('node:stream/promises');
      await pipeline(req, fss.createWriteStream(path.join(dir, file)));
      return send(res, 200, { src: `/api/boards/${id}/media/${file}`, file });
    }
    if (sub === 'media' && m === 'GET' && parts[4]) { // stream it back, with Range for seeking
      const f = path.join(DATA, id, 'media', path.basename(parts[4]));
      let st; try { st = await fs.stat(f); } catch { return send(res, 404, { error: 'no such file' }); }
      const types = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', webm: 'video/webm', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska' };
      const type = types[f.split('.').pop().toLowerCase()] || 'application/octet-stream';
      const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
      if (range) {
        const start = range[1] ? +range[1] : 0, end = range[2] ? Math.min(+range[2], st.size - 1) : st.size - 1;
        res.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${st.size}`, 'content-length': end - start + 1 });
        return fss.createReadStream(f, { start, end }).pipe(res);
      }
      res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': st.size });
      return fss.createReadStream(f).pipe(res);
    }
    if (sub === 'transcript' && m === 'POST') { // start (or fetch) a transcript; progress arrives over the socket
      const b = await body(req);
      const job = mediaJob(id, b);
      if (!job) return send(res, 400, { error: 'nothing to transcribe' });
      const hit = await cachedTranscript(job.dir, job.key);
      if (hit) return send(res, 200, { status: 'done', key: job.key, transcript: hit });
      runTranscript(id, b.shape, job).catch(() => {});
      return send(res, 200, { status: 'working', key: job.key });
    }
  }
  if (parts[1] === 'video' && m === 'GET') {
    try { return send(res, 200, await videoInfo(url.searchParams.get('url'), url.searchParams.get('full') === '1')); }
    catch (e) { return send(res, 200, { error: e.message }); }
  }
  if (parts[1] === 'project-board' && m === 'POST') { // the board for a project folder: dino opens it
    const { cwd } = await body(req);
    if (!cwd || typeof cwd !== 'string') return send(res, 400, { error: 'cwd required' });
    const map = await readJSON(PROJECTS, {});
    let meta = map[cwd] ? await readJSON(metaPath(map[cwd]), null) : null;
    if (!meta || meta.archived) { meta = await createBoard(path.basename(cwd) || 'Untitled board'); map[cwd] = meta.id; await writeJSON(PROJECTS, map); }
    return send(res, 200, { ...meta, url: `http://127.0.0.1:${PORT}/#/b/${meta.id}`, open: isOpen(meta.id) });
  }
  if (parts[1] === 'shutdown' && m === 'POST') { send(res, 200, { ok: true }); console.log('Stopping (asked by dino).'); setTimeout(() => process.exit(0), 100); return; }
  if (parts[1] === 'active' && m === 'GET') {
    const metas = await listBoards();
    return send(res, 200, { version: VERSION, root: ROOT, home: HOME, pid: process.pid, active: activeBoard, agents: liveBridges().map(b => b.client || 'agent'), boards: metas.slice(0, 30).map(b => ({ id: b.id, name: b.name, open: isOpen(b.id), url: `http://127.0.0.1:${PORT}/#/b/${b.id}`, running: runs.has(b.id) })) });
  }
  if (parts[1] === 'cmd' && m === 'POST') {
    const { board, op, args } = await body(req);
    touched(board, req.headers['x-bridge']);
    try {
      let a = args || {};
      if (op === 'rename') {
        const name = String(a.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
        if (!name) throw new Error('name is empty');
        await patchMeta(board, { name });
        broadcast(board, { type: 'meta', name });
        return send(res, 200, { ok: true, result: `board named "${name}"` });
      }
      if (op === 'finish_turn') {
        const ok = finishTurn(board, { said: a.said || '' });
        return send(res, 200, { ok: true, result: ok ? 'The canvas shows you are done.' : 'No canvas turn was open on this board (nothing to finish).' });
      }
      if (op === 'media') { // transcript for a recording/video on the board
        const info = await sendCmd(board, 'mediaInfo', { id: a.id }, 15000);
        const job = mediaJob(board, info);
        if (!job) throw new Error('that shape has no recording or video');
        broadcast(board, { type: 'presence', state: 'researching', label: info.kind === 'audio' ? 'listening to the recording' : 'watching the video' });
        const t = await runTranscript(board, info.shape, job);
        let extra = '';
        if (info.url) { try { const v = await videoInfo(info.url, true); extra = `${v.author ? `Channel: ${v.author}\n` : ''}${v.chapters?.length ? `Chapters:\n${v.chapters.map(c => `[${clock(c.start)}] ${c.title}`).join('\n')}\n` : ''}${v.description ? `Description:\n${v.description}\n` : ''}`; } catch {} }
        const head = `${info.kind} "${info.title}"${info.duration ? ` (${clock(info.duration)})` : ''}. Transcript from ${t.source === 'captions' ? 'the video\'s captions' : 'local Whisper'}${t.lang ? ` (${t.lang})` : ''}, ${t.words} words.`;
        return send(res, 200, { ok: true, result: `${head}\n${extra}\nTranscript:\n${transcriptText(t)}` });
      }
      if (op === 'draw') { // resolve web images on the server first
        const failed = [];
        // photos are fetched in parallel (one at a time made a 4-photo round wait for each in turn)
        await Promise.all((a.items || []).map(async it => {
          if (it.type !== 'image' || it.dataURL || it.svg) return;
          try {
            if (!it.url && it.search) { const f = await findImage(it.search); it.url = f.url; it.credit = `Photo: ${f.credit}`; }
            if (!it.url) throw new Error('needs url, search or svg');
            try { it.dataURL = await fetchImage(it.url); }
            catch (e) { // a hand-found link broke: look the subject up instead
              const subject = it.search || String(it.caption || '').split(/[.(]/)[0].trim();
              if (!subject) throw e;
              const f = await findImage(subject); it.dataURL = await fetchImage(f.url);
              it.credit = `Photo: ${f.credit}`;
            }
          } catch (e) { failed.push(`${it.id}: ${e.message}`); }
        }));
        if (failed.length) a = { ...a, items: a.items.filter(it => !(it.type === 'image' && !it.dataURL && !it.svg)) };
        const result = await sendCmd(board, op, a, 120000);
        if (failed.length && result && typeof result === 'object') result.errors = [...(result.errors || []), ...failed.map(f => `image ${f}`)];
        return send(res, 200, { ok: true, result });
      }
      const result = await sendCmd(board, op, a, op === 'look' ? 30000 : 120000);
      return send(res, 200, { ok: true, result });
    } catch (e) { return send(res, 200, { ok: false, error: e.message }); }
  }
  send(res, 404, { error: 'not found' });
}

// A git checkout serves the source through Vite (hot reload while developing); an installed copy serves the built app.
let frontend;
if (DEV) {
  const { createServer: createVite } = await import('vite');
  const vite = await createVite({ root: ROOT, server: { middlewareMode: true, hmr: { port: PORT + 1 } }, appType: 'spa' });
  frontend = (req, res) => vite.middlewares(req, res);
} else {
  const DIST = path.join(ROOT, 'dist');
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.wasm': 'application/wasm', '.ico': 'image/x-icon' };
  frontend = async (req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let f = path.join(DIST, path.normalize(rel));
    if (!f.startsWith(DIST)) { res.writeHead(403); return res.end(); }
    try { if ((await fs.stat(f)).isDirectory()) f = path.join(f, 'index.html'); } catch { f = path.join(DIST, 'index.html'); } // the app routes with #, so anything else is the app
    try {
      const data = await fs.readFile(f);
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': f.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache' });
      res.end(data);
    } catch { res.writeHead(500); res.end('Dinopad\'s app files are missing. Reinstall Dinopad (dino update).'); }
  };
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) {
    try { return await api(req, res, url); } catch (e) { console.error(e); return send(res, 500, { error: e.message }); }
  }
  frontend(req, res);
});
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, sock, head) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/bridge') return wss.handleUpgrade(req, sock, head, ws => {
    const br = { id: crypto.randomUUID().slice(0, 8), ws, client: (url.searchParams.get('client') || '').slice(0, 40), board: safeId(url.searchParams.get('board')) ? url.searchParams.get('board') : '', project: (url.searchParams.get('project') || '').slice(0, 300) };
    bridges.push(br);
    console.log(`[bridge] ${br.client || 'an agent'} connected (${br.id})`);
    ws.send(JSON.stringify({ type: 'hello', id: br.id, active: activeBoard }));
    announceBridge();
    for (const [b, r] of runs) if (r.waiting) deliver(b); // messages that waited for dino
    ws.on('close', () => {
      bridges.splice(bridges.indexOf(br), 1);
      console.log(`[bridge] ${br.client || 'agent'} disconnected (${br.id})`);
      for (const [b, r] of runs) if (r.bridge === br) deliver(b, '(Resent: the session this was first sent to closed before finishing. Check the board with look before redoing anything.)\n\n');
      announceBridge();
    });
  });
  if (url.pathname !== '/ws') return; // vite hmr uses its own port
  wss.handleUpgrade(req, sock, head, ws => {
    const board = url.searchParams.get('board');
    if (!safeId(board)) return ws.close();
    const tab = url.searchParams.get('tab');
    const resume = url.searchParams.get('resume') === '1';
    if (!sockets.has(board)) sockets.set(board, new Set());
    // One live copy of a board at a time. A fresh open takes the board over;
    // a tab that is merely reconnecting only gets it back if nobody else holds it.
    const holder = owners.get(board);
    const othersLive = [...sockets.get(board)].some(o => o.readyState === 1 && !o.superseded);
    if (resume && holder && holder !== tab && othersLive) { ws.superseded = true; ws.send(JSON.stringify({ type: 'superseded' })); }
    else {
      for (const other of sockets.get(board)) if (other.readyState === 1 && !other.superseded) { other.superseded = true; other.send(JSON.stringify({ type: 'superseded' })); }
      if (tab) owners.set(board, tab);
    }
    sockets.get(board).add(ws);
    if (!ws.superseded) activeBoard = board;
    ws.send(JSON.stringify({ type: 'run', running: runs.has(board) }));
    ws.send(JSON.stringify(bridgeStatus()));
    if (runs.get(board)?.waiting) ws.send(JSON.stringify({ type: 'run', running: true, waiting: true }));
    ws.on('message', raw => {
      let msg; try { msg = JSON.parse(raw); } catch { return; }
      if (msg.type === 'focus' && !ws.superseded) activeBoard = board;
      if (msg.type === 'result') {
        const p = pending.get(msg.id); if (!p) return;
        pending.delete(msg.id); clearTimeout(p.timer);
        msg.ok ? p.resolve(msg.result) : p.reject(new Error(msg.error));
      }
    });
    ws.on('close', () => {
      sockets.get(board)?.delete(ws);
      for (const [cid, p] of pending) if (p.ws === ws) { pending.delete(cid); clearTimeout(p.timer); p.reject(new Error('the board was closed or reloaded mid-command; check with look before redoing it')); }
    });
  });
});
server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use (is Dinopad already running?).` : e.message); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => console.log(`Dinopad ${VERSION} on http://127.0.0.1:${PORT}  (data: ${HOME})
Start a canvas session from any project folder with: dino`));
process.on('SIGTERM', () => process.exit(0));
void fss;
