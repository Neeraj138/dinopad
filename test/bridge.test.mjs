// Edge cases of the bridge between the canvas and agent sessions, using stand-in MCP clients.
// Usage: start a Dinopad server, open a scratch board in the browser, then
//   DINOPAD_PORT=<port> node test/bridge.test.mjs <board id>
// It refuses to run while a real agent session is connected to that server (it would get the test notes),
// so run it against a second server on another port, e.g. DINOPAD_PORT=4570 npm start.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const M = fileURLToPath(new URL('../server/mcp.mjs', import.meta.url));
const BOARD = process.argv[2], API = `http://127.0.0.1:${process.env.DINOPAD_PORT || 4560}`;
{ const a = await (await fetch(`${API}/api/active`)).json(); if (a.agents?.length) { console.error(`Refusing to run: agent session(s) connected to ${API}: ${a.agents.join(', ')}. Use a separate DINOPAD_PORT.`); process.exit(2); } }
const wait = ms => new Promise(r => setTimeout(r, ms));
let n = 0; const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); };
class Agent {
  constructor(name) {
    this.p = spawn('node', [M], { stdio: ['pipe', 'pipe', 'inherit'], env: process.env }); this.seen = []; this.buf = ''; this.id = 0;
    this.p.stdout.on('data', d => { this.buf += d; let i; while ((i = this.buf.indexOf('\n')) >= 0) { const l = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1); this.seen.push(JSON.parse(l)); } });
    this.name = name;
  }
  rpc(method, params) { const id = ++this.id; this.p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); return (async () => { for (let i = 0; i < 1200; i++) { const m = this.seen.find(x => x.id === id); if (m) return m; await wait(50); } throw new Error('timeout ' + method); })(); }
  async init() { return this.rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: this.name, title: this.name } }); }
  call(name, args = {}) { return this.rpc('tools/call', { name, arguments: args }).then(m => m.result?.content?.[0]?.text || JSON.stringify(m)); }
  channels() { return this.seen.filter(m => m.method === 'notifications/claude/channel'); }
  kill() { this.p.kill(); }
}
const turn = text => fetch(`${API}/api/boards/${BOARD}/turn`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'note', noteId: 'n' + (++n), text, digest: '(test)' }) });
const stop = () => fetch(`${API}/api/boards/${BOARD}/stop`, { method: 'POST' });
const status = async () => (await (await fetch(`${API}/api/boards/${BOARD}`)).json());

// 1. offline: the message waits, then reaches the first session that connects
let r = await turn('hello while offline');
check('offline note accepted', r.status === 200);
r = await turn('second note while first waits');
check('second note while waiting is refused', r.status === 409, (await r.json()).error);
const a = new Agent('Claude Code'); await a.init(); await wait(1200);
const ch1 = a.channels();
check('waiting message delivered on connect', ch1.length === 1 && ch1[0].params.content.includes('hello while offline'));
check('first message carries the canvas guide', ch1[0]?.params.content.includes('Dinopad canvas: how it works'));
// 2. answer it without naming the board (currentBoard)
let t = await a.call('draw', { origin: { x: 0, y: 0 }, items: [{ type: 'card', id: 'e1', text: 'drawn with no board param' }] });
check('draw without board param lands on the turn\'s board', t.includes('"placed":["e1"]'), t.slice(0, 80));
t = await a.call('finish_turn', { said: 'done one' });
check('finish_turn closes the turn', t.includes('done') && !(await status()).running);
// 3. second turn: no guide again
await turn('second message'); await wait(800);
const ch2 = a.channels();
check('second message has no guide', ch2.length === 2 && !ch2[1].params.content.includes('Dinopad canvas: how it works'));
// 4. busy: another note while dino works
r = await turn('third while busy');
check('note while dino works is refused', r.status === 409, (await r.json()).error);
// 5. stop: agent gets told
await a.call('status', { label: 'thinking', state: 'thinking' });
await stop(); await wait(600);
const st = a.channels().at(-1);
check('stop reaches the session', st?.params.meta.kind === 'stop');
check('stop frees the board', !(await status()).running);
// 6. session dies mid-turn with a second session alive: resent there
const b = new Agent('Other agent'); await b.init(); await wait(800);
r = await turn('who gets this'); console.log('who-gets', r.status, await r.text()); await wait(800);
const toB = b.channels().some(c => c.params.content.includes('who gets this')), toA = a.channels().some(c => c.params.content.includes('who gets this'));
check('turn goes to the session that last drew on this board', toA && !toB, `A:${toA} B:${toB}`);
a.kill(); await wait(1500);
const resent = b.channels().find(c => c.params.content.includes('who gets this'));
check('closed session: turn resent to the other session', !!resent && resent.params.content.startsWith('(Resent'));
check('the other session also gets the guide (its first message)', !!resent?.params.content.includes('Dinopad canvas: how it works'));
await b.call('finish_turn', { said: 'ok' });
// 7. inbox pull for clients without channels
const c = new Agent('Plain MCP client'); await c.init(); await wait(800);
b.kill(); await wait(800);
const pull = c.call('inbox', { wait_seconds: 20 });
await wait(500); await turn('pull me');
t = await pull;
check('inbox wait returns the next canvas message', t.includes('pull me'), t.slice(0, 60));
await c.call('finish_turn', { said: 'pulled' });
check('finish after inbox closes the turn', !(await status()).running);
// 8. nobody picks it up: hint after 40s
await turn('ignored message');
console.log('waiting 42s for the pickup hint…'); await wait(42000);
await stop();
c.kill();
console.log(results.join('\n'));
process.exit(0);
