// Recordings and videos on the board: video info (title, thumbnail, duration) and transcripts.
// Transcripts are deterministic (captions or local Whisper), cached on disk, and never summarized
// unless the user asks Claude to.
import fs from 'node:fs/promises';
import fss from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PY = fss.existsSync(path.join(ROOT, '.venv', 'bin', 'python')) ? path.join(ROOT, '.venv', 'bin', 'python') : 'python3';
const WHISPER = process.env.DINOPAD_WHISPER_MODEL || 'small';

export function ytId(url) {
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^(www|m|music)\./, '');
    if (h === 'youtu.be') return u.pathname.slice(1, 12) || null;
    if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
      if (u.searchParams.get('v')) return u.searchParams.get('v').slice(0, 11);
      const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/);
      return m ? m[1] : null;
    }
  } catch {}
  return null;
}
export const isVideoUrl = url => !!ytId(url) || /^https?:\/\/(www\.)?(vimeo\.com|loom\.com|dailymotion\.com|twitch\.tv|ted\.com\/talks|x\.com\/\w+\/status|twitter\.com\/\w+\/status)/i.test(url) || /^https?:\/\/\S+\.(mp4|webm|mov|m4v)(\?|$)/i.test(url);

function run(cmd, args, { timeout = 120000, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', buf = '';
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`${cmd} took too long`)); }, timeout);
    p.stdout.on('data', d => {
      out += d;
      if (onLine) { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) onLine(l); } }
    });
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => { clearTimeout(t); reject(e); });
    p.on('close', code => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

// ---------- video info ----------
const infoCache = new Map();
export async function videoInfo(url, full = false) {
  const key = `${full ? 'full' : 'quick'}:${url}`;
  if (infoCache.has(key)) return infoCache.get(key);
  const id = ytId(url);
  let info = { url, kind: id ? 'youtube' : 'web', videoId: id || '', title: '', author: '', thumb: id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : '', duration: 0 };
  if (!full) {
    const oe = id ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`
      : /vimeo\.com/.test(url) ? `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(url)}` : null;
    if (oe) {
      try {
        const r = await fetch(oe, { signal: AbortSignal.timeout(6000) });
        if (r.ok) { const j = await r.json(); info = { ...info, title: j.title || '', author: j.author_name || '', thumb: info.thumb || j.thumbnail_url || '', duration: j.duration || 0 }; }
      } catch {}
    }
    if (info.title) { infoCache.set(key, info); return info; }
  }
  // yt-dlp knows durations, chapters and most video sites
  const { code, out, err } = await run('yt-dlp', ['-J', '--no-warnings', '--no-playlist', '--skip-download', url], { timeout: 45000 });
  if (code !== 0) { if (info.title) return info; throw new Error((err.trim().split('\n').pop() || 'could not read that video').replace(/^ERROR:\s*/, '')); }
  const j = JSON.parse(out);
  info = {
    ...info,
    title: j.title || info.title, author: j.channel || j.uploader || info.author,
    thumb: info.thumb || j.thumbnail || '', duration: Math.round(j.duration || 0),
    chapters: (j.chapters || []).map(c => ({ start: Math.round(c.start_time), title: c.title })),
    description: String(j.description || '').slice(0, 3000),
  };
  infoCache.set(key, info);
  return info;
}

// ---------- transcripts ----------
const decode = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ');
const secs = (h, m, s) => (+h || 0) * 3600 + (+m) * 60 + parseFloat(s);
export function parseVtt(text) {
  const raw = [];
  for (const block of text.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/);
    const at = lines.findIndex(l => l.includes('-->'));
    if (at < 0) continue;
    const m = lines[at].match(/(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\s*-->/);
    if (!m) continue;
    const start = secs(m[1], m[2], m[3]);
    for (const l of lines.slice(at + 1)) {
      const t = decode(l.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
      if (t) raw.push({ start, text: t });
    }
  }
  // YouTube's auto captions roll: each cue repeats the previous line. Keep each line once.
  const out = [], recent = [];
  for (const r of raw) {
    if (recent.includes(r.text)) continue;
    recent.push(r.text); if (recent.length > 3) recent.shift();
    out.push(r);
  }
  return group(out.map(r => ({ start: r.start, text: r.text })));
}
// Join short caption lines into readable paragraphs of ~20–30 seconds.
function group(lines) {
  const segs = [];
  for (const l of lines) {
    const cur = segs[segs.length - 1];
    if (cur && l.start - cur.start < 24 && cur.text.length < 260) cur.text += ' ' + l.text;
    else segs.push({ start: Math.round(l.start * 10) / 10, text: l.text });
  }
  return segs.map(s => ({ ...s, text: s.text.replace(/\s+/g, ' ').trim() }));
}

async function captions(url, dir, key) {
  const base = path.join(dir, `${key}.cap`);
  for (const langs of ['en,en-orig,en-US,en-GB', 'all,-live_chat']) {
    await run('yt-dlp', ['--skip-download', '--no-warnings', '--no-playlist', '--write-subs', '--write-auto-subs', '--sub-langs', langs, '--sub-format', 'vtt', '-o', base, url], { timeout: 90000 }).catch(() => null);
    const files = (await fs.readdir(dir)).filter(f => f.startsWith(`${key}.cap`) && f.endsWith('.vtt'));
    if (files.length) {
      // prefer human captions (no "-orig"/auto marker is visible in names, so take the shortest name: "en" before "en-orig")
      files.sort((a, b) => a.length - b.length);
      const text = await fs.readFile(path.join(dir, files[0]), 'utf8');
      for (const f of files) fs.unlink(path.join(dir, f)).catch(() => {});
      const segs = parseVtt(text);
      if (segs.length) return { segments: segs, source: 'captions', lang: files[0].split('.').slice(-2, -1)[0] };
    }
  }
  return null;
}

async function whisper(file, onProgress) {
  const segs = [];
  let lang = '', missing = false;
  const { code, err } = await run(PY, [path.join(ROOT, 'server', 'transcribe.py'), file, WHISPER], {
    timeout: 4 * 3600e3,
    onLine: l => {
      let j; try { j = JSON.parse(l); } catch { return; }
      if (j.error === 'missing') missing = true;
      if (j.info) lang = j.info.lang;
      if (j.seg) { segs.push({ start: j.seg[0], text: j.seg[2] }); onProgress?.(j.progress); }
    },
  });
  if (missing) throw new Error('Local transcription needs faster-whisper, which is not installed yet. Run in a terminal: python3 -m venv .venv && .venv/bin/pip install faster-whisper (inside the dinopad folder), then try again.');
  if (code !== 0) throw new Error(`transcription failed: ${err.trim().split('\n').pop() || code}`);
  return { segments: group(segs), source: 'whisper', lang };
}

const jobs = new Map(); // key -> promise
export function transcriptPath(dir, key) { return path.join(dir, `${key}.transcript.json`); }
export async function cachedTranscript(dir, key) { try { return JSON.parse(await fs.readFile(transcriptPath(dir, key), 'utf8')); } catch { return null; } }

// Get (or make) the transcript for a media item. {key, dir, url?, file?}
export function getTranscript({ key, dir, url, file }, onProgress) {
  if (jobs.has(key)) return jobs.get(key);
  const p = (async () => {
    const hit = await cachedTranscript(dir, key);
    if (hit) return hit;
    await fs.mkdir(dir, { recursive: true });
    let t = null;
    if (url) {
      onProgress?.(0.05, 'fetching captions');
      t = await captions(url, dir, key);
      if (!t) { // no captions: fetch the audio and transcribe it locally
        onProgress?.(0.1, 'no captions; downloading the audio');
        const audio = path.join(dir, `${key}.audio.m4a`);
        const r = await run('yt-dlp', ['-f', 'bestaudio[ext=m4a]/bestaudio', '--no-playlist', '--no-warnings', '-o', audio, url], { timeout: 900000 });
        if (r.code !== 0) throw new Error((r.err.trim().split('\n').pop() || 'could not get the audio').replace(/^ERROR:\s*/, ''));
        t = await whisper(audio, p => onProgress?.(0.15 + p * 0.85, 'transcribing'));
      }
    } else if (file) {
      onProgress?.(0.02, 'transcribing');
      t = await whisper(file, p => onProgress?.(p, 'transcribing'));
    } else throw new Error('nothing to transcribe');
    t.words = t.segments.reduce((n, s) => n + s.text.split(/\s+/).length, 0);
    t.made = Date.now();
    await fs.writeFile(transcriptPath(dir, key), JSON.stringify(t));
    return t;
  })();
  jobs.set(key, p);
  p.finally(() => jobs.delete(key)).catch(() => {});
  return p;
}

export const clock = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
export function transcriptText(t, max = 90000) {
  let s = t.segments.map(x => `[${clock(x.start)}] ${x.text}`).join('\n');
  if (s.length > max) s = s.slice(0, max) + `\n… (transcript cut at ${max} characters of ${s.length})`;
  return s;
}
