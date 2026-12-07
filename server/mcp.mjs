#!/usr/bin/env node
// Dinopad MCP server (stdio): the agent's pen on the shared board. Any MCP client can use it;
// on the canvas the agent is called dino.
// Every call is relayed to the Dinopad server, which forwards it to the open board.
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

import { PORT, VERSION } from './paths.mjs';
import { ensureServer, openBrowser } from './launch.mjs';
import { buildReport } from './feedback.mjs';

const BOARD = process.env.DINOPAD_BOARD || ''; // the board dino opened for this session's project (or a fixed default)
const PROJECT = process.env.DINOPAD_PROJECT || ''; // the folder the session was started in, shown on the canvas
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(HERE, '..', 'skill', 'SKILL.md');
const TOOLS_FILE = path.join(HERE, 'tools.mjs');
// This file is the thin, stable part: it connects the agent to Dinopad and passes messages through.
// What the agent is told lives elsewhere and is re-read live, so running sessions pick up changes:
//   server/tools.mjs  tool names, descriptions and schemas (clients are told to refresh their tool list)
//   skill/SKILL.md    the canvas guide (a session that saw an older version gets the new one with its next canvas message)
const mtime = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
let toolsMod = null, toolsAt = -1;
async function tools() {
  const at = mtime(TOOLS_FILE);
  if (!toolsMod || at !== toolsAt) {
    try { toolsMod = await import(`./tools.mjs?v=${at}`); toolsAt = at; }
    catch (e) { if (!toolsMod) throw e; process.stderr.write(`dinopad: tools.mjs has an error, keeping the previous tools: ${e.message}\n`); toolsAt = at; }
  }
  return toolsMod;
}
let initialized = false;
fs.watchFile(TOOLS_FILE, { interval: 1000 }, async (cur, prev) => {
  if (cur.mtimeMs === prev.mtimeMs) return;
  try { await tools(); } catch { return; }
  if (initialized) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }) + '\n');
});


// If the Dinopad server isn't running, ensureServer starts it in the background (it keeps running after the session ends).
// Set DINOPAD_AUTOSTART=0 to manage it yourself with npm start.

let bridgeId = '', clientName = '', currentBoard = '';
async function activeBoard() {
  const r = await (await fetch(`http://127.0.0.1:${PORT}/api/active`)).json();
  if (!r.active) throw new Error(`No Dinopad board is open in a browser. Open one at http://127.0.0.1:${PORT}/ (boards: ${r.boards.slice(0, 5).map(b => `${b.name} ${b.url}`).join('; ') || 'none yet'}).`);
  return r.active;
}

async function relay(op, args) {
  const { board: given, ...rest } = args || {};
  const board = given || currentBoard || BOARD || await activeBoard();
  let r;
  try { r = await fetch(`http://127.0.0.1:${PORT}/api/cmd`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-bridge': bridgeId }, body: JSON.stringify({ board, op, args: rest }) }); }
  catch { throw new Error(`Dinopad isn't running (nothing at http://127.0.0.1:${PORT}). It starts by itself when a session connects; if it didn't, run: dino doctor`); }
  const out = await r.json();
  if (!out.ok) throw new Error(out.error);
  for (const q of [...queue]) if (q.board === board) queue.splice(queue.indexOf(q), 1); // being handled
  if (op === 'finish_turn' && board === currentBoard) currentBoard = '';
  return out.result;
}

// ---------- canvas messages ----------
// Claude Code receives them as channel notifications; every client can also pull them with inbox.
const queue = [];
let waiters = [];
let bridgeWs = null, bridgeTries = 0, guideSeen = ''; // hash of the guide version this session has read
function notify(content, meta) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/claude/channel', params: { content, meta } }) + '\n'); }
const guideText = () => { try { return fs.readFileSync(SKILL, 'utf8'); } catch { return ''; } };
const hashOf = t => crypto.createHash('sha1').update(t).digest('hex').slice(0, 12);
// The guide rides along with a canvas message the first time, and again whenever it has changed since.
function withGuide(content) {
  const g = guideText(), h = hashOf(g);
  if (!g || h === guideSeen) return content;
  const head = guideSeen
    ? 'The Dinopad canvas guide was updated since you last read it. This version replaces the earlier one; follow it from now on:'
    : 'Dinopad canvas guide (follow it for every canvas turn):';
  guideSeen = h;
  return `${content}\n\n---\n${head}\n\n${g}`;
}
function connectBridge() {
  if (bridgeWs) return;
  try { bridgeWs = new WebSocket(`ws://127.0.0.1:${PORT}/bridge?client=${encodeURIComponent(clientName)}&board=${encodeURIComponent(BOARD)}&project=${encodeURIComponent(PROJECT)}`); } catch { bridgeWs = null; setTimeout(connectBridge, 3000); return; }
  bridgeWs.onopen = () => { bridgeTries = 0; };
  bridgeWs.onmessage = ev => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.type === 'hello') bridgeId = m.id;
    if (m.type === 'turn') {
      currentBoard = m.board;
      const content = withGuide(m.content);
      const item = { board: m.board, turnId: m.turnId, kind: m.kind, content };
      queue.push(item); if (queue.length > 20) queue.shift();
      const w = waiters; waiters = []; w.forEach(f => f());
      notify(content, { board: m.board, turn_id: m.turnId, kind: m.kind });
    }
    if (m.type === 'stop') {
      for (const q of [...queue]) if (q.turnId === m.turnId) queue.splice(queue.indexOf(q), 1);
      if (currentBoard === m.board) currentBoard = '';
      notify(`The user pressed Stop on the canvas (board ${m.board}). Stop working on that canvas message now; don't call finish_turn.`, { board: m.board, kind: 'stop' });
    }
  };
  bridgeWs.onclose = () => { bridgeWs = null; setTimeout(connectBridge, Math.min(10000, 1000 * ++bridgeTries)); }; // Dinopad restarted: reconnect
  bridgeWs.onerror = () => {};
}

function reply(id, result) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n'); }
function fail(id, code, message) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n'); }
const text = (id, t) => reply(id, { content: [{ type: 'text', text: t }] });



const rl = readline.createInterface({ input: process.stdin });
rl.on('close', () => process.exit(0)); // the client went away
rl.on('line', async line => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;
  if (method === 'initialize') {
    clientName = params?.clientInfo?.title || params?.clientInfo?.name || '';
    (process.env.DINOPAD_AUTOSTART === '0' ? Promise.resolve() : ensureServer({ replaceStale: false })).catch(e => process.stderr.write(`dinopad: ${e.message}\n`)).finally(connectBridge);
    const t = await tools();
    initialized = true;
    return reply(id, {
      protocolVersion: params?.protocolVersion || '2025-06-18',
      capabilities: { tools: { listChanged: true }, experimental: { 'claude/channel': {} } },
      serverInfo: { name: 'dinopad', version: VERSION },
      instructions: t.instructions(PORT),
    });
  }
  if (method === 'ping') return reply(id, {});
  if (method === 'tools/list') return reply(id, { tools: (await tools()).TOOLS });
  if (method === 'tools/call') {
    const { name, arguments: args = {} } = params || {};
    try {
      if (name === 'guide') { const g = guideText(); guideSeen = hashOf(g); return text(id, g); }
      if (name === 'feedback') {
        const r = buildReport({ ...args, includeLog: args.include_log, client: clientName });
        const opened = args.open !== false && openBrowser(r.url);
        return text(id, `${opened ? 'Opened GitHub\'s new-issue page in the browser, pre-filled' : 'Pre-filled issue link'}: ${r.url}\nSaved copy: ${r.file}\nNothing has been sent. The user reviews it on GitHub and presses Submit (they need a GitHub account). Draft:\n\n# ${r.title}\n\n${r.body}`);
      }
      if (name === 'boards') return text(id, JSON.stringify(await (await fetch(`http://127.0.0.1:${PORT}/api/active`)).json(), null, 1));
      if (name === 'inbox') {
        const wait = Math.max(0, Math.min(600, Number(args.wait_seconds) || 0));
        if (!queue.length && wait) await new Promise(r => { const t = setTimeout(r, wait * 1000); waiters.push(() => { clearTimeout(t); r(); }); });
        if (!queue.length) return text(id, wait ? `Nothing from the canvas in ${wait}s.` : 'Nothing waiting from the canvas.');
        const next = queue[0];
        currentBoard = next.board;
        return text(id, `[canvas message, board ${next.board}]\n${next.content}`);
      }
      const result = await relay(name, args);
      const content = [];
      if (result && typeof result === 'object' && result.image) {
        content.push({ type: 'text', text: result.text || '' });
        content.push({ type: 'image', data: result.image, mimeType: 'image/png' });
      } else content.push({ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result) });
      return reply(id, { content });
    } catch (e) {
      return reply(id, { content: [{ type: 'text', text: 'error: ' + e.message }], isError: true });
    }
  }
  if (id !== undefined) fail(id, -32601, 'method not found: ' + method);
});
