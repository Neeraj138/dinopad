// Live updates: one connected session; edit server/tools.mjs and skill/SKILL.md; check it picks both up
// without a restart. Both files are restored afterwards.
// Usage: DINOPAD_PORT=<port> node test/live.test.mjs   (same rule as bridge.test.mjs: use a server no real agent is connected to)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, ''), API = `http://127.0.0.1:${process.env.DINOPAD_PORT || 4560}`;
{ const a = await (await fetch(`${API}/api/active`)).json(); if (a.agents?.length) { console.error(`Refusing to run: agent session(s) connected to ${API}: ${a.agents.join(', ')}. Use a separate DINOPAD_PORT.`); process.exit(2); } }
const wait = ms => new Promise(r => setTimeout(r, ms));
const results = []; const check = (n, ok, d = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`); };
const board = (await (await fetch(`${API}/api/boards`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"Live test"}' })).json()).id;
const p = spawn('node', [`${ROOT}/server/mcp.mjs`], { stdio: ['pipe', 'pipe', 'inherit'], env: process.env });
const msgs = []; let buf = '';
p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { msgs.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
let n = 0; const call = async (method, params) => { const id = ++n; p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); for (let k = 0; k < 100; k++) { const m = msgs.find(m => m.id === id); if (m) return m; await wait(50); } };
const channels = () => msgs.filter(m => m.method === 'notifications/claude/channel');
const turn = async t => { await fetch(`${API}/api/boards/${board}/turn`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'note', noteId: 'n' + t, text: t, digest: '(test)' }) }); await wait(700); };
const finish = () => call('tools/call', { name: 'finish_turn', arguments: { board, said: 'ok' } });
const TF = `${ROOT}/server/tools.mjs`, SK = `${ROOT}/skill/SKILL.md`;
const tOrig = fs.readFileSync(TF, 'utf8'), sOrig = fs.readFileSync(SK, 'utf8');
try {
  const init = await call('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'Live test' } });
  check('advertises listChanged', init.result.capabilities.tools.listChanged === true);
  await wait(800);
  // tools
  fs.writeFileSync(TF, tOrig.replace("'A short status line shown in the pill under your cursor.'", "'A short status line shown in the pill under your cursor. LIVE-EDIT'"));
  await wait(2500);
  check('tools edit sends tools/list_changed', msgs.some(m => m.method === 'notifications/tools/list_changed'));
  const l = await call('tools/list');
  check('tools/list returns the new description', JSON.stringify(l.result).includes('LIVE-EDIT'));
  fs.writeFileSync(TF, tOrig.replace('export const TOOLS', 'export const TOOLS = ;//')); await wait(2500);
  const l2 = await call('tools/list');
  check('a broken tools.mjs keeps the last good tools', l2.result?.tools?.length === l.result.tools.length);
  fs.writeFileSync(TF, tOrig); await wait(2000);
  // guide
  await turn('first'); check('first canvas message carries the guide', channels().at(-1)?.params.content.includes('Dinopad canvas guide (follow it'));
  await finish(); await turn('second'); check('unchanged guide is not resent', !channels().at(-1)?.params.content.includes('canvas guide'));
  await finish();
  fs.writeFileSync(SK, sOrig + '\n<!-- live edit marker -->\n');
  await turn('third'); const c3 = channels().at(-1)?.params.content || '';
  check('edited guide is resent, marked as updated', c3.includes('guide was updated') && c3.includes('live edit marker'));
  await finish(); await turn('fourth'); check('then not again', !channels().at(-1)?.params.content.includes('canvas guide'));
  await finish();
  fs.writeFileSync(SK, sOrig);
  const g = await call('tools/call', { name: 'guide', arguments: {} });
  await turn('fifth'); check('calling guide counts as having read it', !channels().at(-1)?.params.content.includes('canvas guide'));
  await finish();
} finally {
  fs.writeFileSync(TF, tOrig); fs.writeFileSync(SK, sOrig);
  p.kill();
  await fetch(`${API}/api/boards/${board}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{"archived":true}' });
  console.log('board', board);
  console.log(`${results.filter(Boolean).length}/${results.length} passed`);
}
