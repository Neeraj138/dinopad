#!/usr/bin/env node
// dino: start a Dinopad canvas session from any folder, and look after the install.
//
//   dino [claude options]   start Claude Code here with the canvas attached (e.g. dino -c, dino --model opus)
//   dino codex [options]    the same with Codex (it watches the canvas with the inbox tool)
//   dino open               open this folder's board in the browser
//   dino update             update Dinopad
//   dino doctor             check that everything works
//   dino whisper            install local transcription for dropped audio/video files (optional)
//   dino feedback "…"       report a bug or idea (a pre-filled GitHub issue)
//   dino uninstall          remove Dinopad (asks before touching your boards)
//
// Nothing is registered with Claude Code or Codex: Dinopad is attached to the sessions dino starts,
// so plain claude/codex sessions never see it and there's nothing to clean up in their settings.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT, HOME, BOARDS, LOG, VENV, STATE, PORT, API, VERSION, DEV, PY } from '../server/paths.mjs';
import { ensureServer, stopServer, serverInfo, openBrowser } from '../server/launch.mjs';
import { buildReport } from '../server/feedback.mjs';

const MCP = path.join(ROOT, 'server', 'mcp.mjs');
const WIN = process.platform === 'win32';
const [cmd, ...rest] = process.argv.slice(2);
const say = s => process.stdout.write(s + '\n');
const fail = s => { process.stderr.write(`dino: ${s}\n`); process.exit(1); };
const has = c => spawnSync(WIN ? 'where' : 'which', [c], { stdio: 'ignore' }).status === 0;
const sh = (c, a, o = {}) => spawnSync(c, a, { encoding: 'utf8', shell: WIN, ...o });
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const ask = async q => { if (!process.stdin.isTTY) return ''; const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); const a = await rl.question(q); rl.close(); return a.trim().toLowerCase(); };


// ---------- start a canvas session ----------
async function boardForHere() {
  await ensureServer();
  const r = await fetch(`${API}/api/project-board`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cwd: process.cwd() }) });
  if (!r.ok) fail(`couldn't get this folder's board (${r.status}). See ${LOG}`);
  return r.json();
}
async function showBoard(board, force) {
  if (board.open && !force) return say(`dino: board "${board.name}" is already open in your browser (${board.url})`);
  say(`dino: opening board "${board.name}": ${board.url}`);
  openBrowser(board.url);
}
const sessionEnv = board => ({ DINOPAD_PORT: String(PORT), DINOPAD_BOARD: board.id, DINOPAD_PROJECT: process.cwd(), ...(process.env.DINOPAD_HOME ? { DINOPAD_HOME: HOME } : {}) });

async function startClaude(args) {
  if (!has('claude')) fail('Claude Code (the claude command) is not installed. See https://docs.claude.com/en/docs/claude-code');
  const [board, note] = await Promise.all([boardForHere(), updateNote()]);
  await showBoard(board);
  if (note) say(note);
  const dir = path.join(HOME, 'sessions'); fs.mkdirSync(dir, { recursive: true });
  const cfg = path.join(dir, `${board.id}.json`);
  fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { dinopad: { type: 'stdio', command: process.execPath, args: [MCP], env: sessionEnv(board) } } }, null, 1));
  say('dino: starting Claude Code with the canvas attached. If it shows a "development channels" warning, press Enter to continue.\n');
  // Your options first: the two below take lists, so anything after them would be read as part of the list.
  const child = spawn('claude', [...args, '--mcp-config', cfg, '--dangerously-load-development-channels', 'server:dinopad'], { stdio: 'inherit', shell: WIN });
  child.on('exit', code => process.exit(code ?? 0));
}

async function startCodex(args) {
  if (!has('codex')) fail('Codex (the codex command) is not installed.');
  const board = await boardForHere();
  await showBoard(board);
  const toml = v => JSON.stringify(v); // JSON strings are valid TOML strings
  const env = Object.entries(sessionEnv(board)).map(([k, v]) => `${k}=${toml(v)}`).join(',');
  const cfg = ['-c', `mcp_servers.dinopad.command=${toml(process.execPath)}`, '-c', `mcp_servers.dinopad.args=[${toml(MCP)}]`, '-c', `mcp_servers.dinopad.env={${env}}`];
  const prompt = args.some(a => !a.startsWith('-')) ? [] : ['Watch the Dinopad canvas: call the dinopad inbox tool with wait_seconds 600, handle each canvas message it returns, then call inbox again. Keep doing this until I say stop.'];
  const child = spawn('codex', [...cfg, ...args, ...prompt], { stdio: 'inherit', shell: WIN });
  child.on('exit', code => process.exit(code ?? 0));
}

// ---------- updates ----------
const newer = (a, b) => { const p = v => String(v).replace(/^v/, '').split('.').map(Number); const [x, y] = [p(a), p(b)]; for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
async function latestVersion() {
  try { const r = await fetch('https://registry.npmjs.org/dinopad/latest', { signal: AbortSignal.timeout(2500) }); if (r.ok) return { v: (await r.json()).version }; } catch {}
  return null;
}
async function updateNote() { // at most once a day, never blocks for long
  if (DEV || process.env.DINOPAD_NO_UPDATE_CHECK === '1') return '';
  const st = readJSON(STATE, {});
  if (st.checked && Date.now() - st.checked < 864e5) return st.latest && newer(st.latest, VERSION) ? `dino: Dinopad ${st.latest} is available (you have ${VERSION}). Update with: dino update` : '';
  const l = await latestVersion();
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify({ ...st, checked: Date.now(), latest: l?.v || st.latest }));
  return l && newer(l.v, VERSION) ? `dino: Dinopad ${l.v} is available (you have ${VERSION}). Update with: dino update` : '';
}
async function update() {
  if (DEV) {
    say(`Updating the git checkout in ${ROOT}…`);
    if (sh('git', ['-C', ROOT, 'pull', '--ff-only'], { stdio: 'inherit' }).status !== 0) fail('git pull failed (see above). Local changes? Commit or stash them, then run dino update again.');
    if (sh('npm', ['install'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) fail('npm install failed (see above).');
  } else {
    say('Updating Dinopad (npm install -g dinopad@latest)…');
    if (sh('npm', ['install', '-g', 'dinopad@latest'], { stdio: 'inherit' }).status !== 0) fail('the update failed (see above).');
  }
  const was = await serverInfo();
  if (was?.dinopad) { await stopServer(); say('Stopped the old Dinopad server; the next dino starts the new one. Open sessions reconnect by themselves.'); }
  const st = readJSON(STATE, {}); fs.mkdirSync(HOME, { recursive: true }); fs.writeFileSync(STATE, JSON.stringify({ ...st, checked: 0 }));
  say('Dinopad is up to date. Reload any open board tabs.');
}

// ---------- doctor ----------
async function doctor() {
  let bad = 0;
  const ok = s => say(`  ✓ ${s}`), no = s => { bad++; say(`  ✗ ${s}`); }, opt = s => say(`  · ${s}`);
  say(`Dinopad ${VERSION}${DEV ? ' (git checkout)' : ''}\n  code: ${ROOT}\n  data: ${HOME}\n`);
  Number(process.versions.node.split('.')[0]) >= 22 ? ok(`Node ${process.versions.node}`) : no(`Node ${process.versions.node}: Dinopad needs Node 22 or newer`);
  has('claude') ? ok(`Claude Code ${(sh('claude', ['--version']).stdout || '').trim()}`) : no('Claude Code not found (the claude command)');
  has('codex') ? ok('Codex found (optional: dino codex)') : opt('Codex not found (optional)');
  try { fs.mkdirSync(HOME, { recursive: true }); fs.accessSync(HOME, fs.constants.W_OK); ok(`data folder is writable`); } catch { no(`can't write to ${HOME}`); }
  if (!DEV && !fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) no('the app files are missing (dist/). Reinstall: dino update');
  const info = await serverInfo();
  if (!info) { try { await ensureServer(); ok(`server started on ${API}`); } catch (e) { no(e.message); } }
  else if (!info.dinopad) no(`port ${PORT} is used by another program. Use another port: DINOPAD_PORT=4600 dino`);
  else if (info.root !== ROOT || info.version !== VERSION) opt(`a server from ${info.root === ROOT ? `version ${info.version}` : info.root} is running; the next dino replaces it`);
  else ok(`server running on ${API} (${info.agents.length ? `connected: ${info.agents.join(', ')}` : 'no session connected right now'})`);
  has('yt-dlp') ? ok('yt-dlp found (YouTube and video links)') : opt('yt-dlp not found (optional, for YouTube and video links): https://github.com/yt-dlp/yt-dlp#installation');
  sh(PY, ['-c', 'import faster_whisper']).status === 0 ? ok('faster-whisper found (transcribing dropped audio/video)') : opt('faster-whisper not installed (optional, for dropped audio/video files): dino whisper');
  say(bad ? `\n${bad} problem${bad > 1 ? 's' : ''} to fix (✗ above). Server log: ${LOG}` : '\nAll good. Start a canvas session in any folder with: dino');
  process.exit(bad ? 1 : 0);
}

// ---------- optional: local transcription ----------
async function whisper() {
  const py = ['python3', 'python'].find(has);
  if (!py) fail('Python 3 is needed for local transcription. Install it first.');
  say(`This installs faster-whisper (about 200 MB of Python packages) into ${VENV}.\nThe first transcription also downloads a speech model (~500 MB). Everything stays in ${HOME}, so dino uninstall removes it too.`);
  if (process.stdin.isTTY && !['y', 'yes'].includes(await ask('Install it? [y/N] '))) return say('Not installed.');
  if (!fs.existsSync(VENV) && sh(py, ['-m', 'venv', VENV], { stdio: 'inherit' }).status !== 0) fail('creating the Python environment failed (see above).');
  const pip = WIN ? path.join(VENV, 'Scripts', 'pip.exe') : path.join(VENV, 'bin', 'pip');
  if (sh(pip, ['install', 'faster-whisper'], { stdio: 'inherit', shell: false }).status !== 0) fail('pip install failed (see above).');
  say('Installed. Dropped audio and video files can now be transcribed.');
}

// ---------- uninstall ----------
function toTrash(p) {
  const tries = process.platform === 'darwin' ? [['osascript', ['-e', `tell application "Finder" to delete POSIX file ${JSON.stringify(p)}`]]]
    : WIN ? [['powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${p.replace(/'/g, "''")}','OnlyErrorDialogs','SendToRecycleBin')`]]]
    : [['gio', ['trash', p]], ['kioclient5', ['move', p, 'trash:/']], ['trash-put', [p]]];
  return tries.some(([c, a]) => has(c) && spawnSync(c, a, { stdio: 'ignore' }).status === 0 && !fs.existsSync(p));
}
function dirSize(p) { let n = 0; try { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); n += e.isDirectory() ? dirSize(f) : fs.statSync(f).size; } } catch {} return n; }
async function uninstall(args) {
  const keep = args.includes('--keep-data'), del = args.includes('--delete-data');
  say('Uninstalling Dinopad.\n');
  if ((await serverInfo())?.dinopad) { await stopServer(); say('  ✓ stopped the Dinopad server'); }
  if (fs.existsSync(HOME)) {
    const n = fs.existsSync(BOARDS) ? fs.readdirSync(BOARDS).length : 0, mb = (dirSize(HOME) / 1e6).toFixed(1);
    let remove = del;
    if (!keep && !del) remove = ['d', 'delete'].includes(await ask(`  Your boards and settings are in ${HOME} (${n} board${n === 1 ? '' : 's'}, ${mb} MB).\n  Keep them (in case you reinstall) or delete them? [K]eep / [d]elete: `));
    if (!remove) say(`  · kept your boards in ${HOME}`);
    else if (toTrash(HOME)) say(`  ✓ moved ${HOME} to the trash`);
    else if (['yes'].includes(await ask(`  Couldn't move it to the trash. Delete ${HOME} permanently? Type yes to delete: `))) { fs.rmSync(HOME, { recursive: true, force: true }); say(`  ✓ deleted ${HOME}`); }
    else say(`  · kept ${HOME}`);
  }
  let globalDeps = {}; try { globalDeps = JSON.parse(sh('npm', ['ls', '-g', '--depth=0', '--json']).stdout).dependencies || {}; } catch {}
  if (globalDeps.dinopad) {
    const r = sh('npm', ['rm', '-g', 'dinopad']);
    say(r.status === 0 ? '  ✓ removed the dino command' : `  ✗ couldn't remove the dino command: run npm rm -g dinopad`);
  } else say('  · the dino command was not installed with npm; nothing to remove');
  if (DEV) say(`  · the code itself is the git checkout in ${ROOT}; delete that folder if you don't need it`);
  say('\nDinopad is uninstalled. Claude Code and Codex settings were never changed, so there is nothing else to undo.');
}

// ---------- feedback ----------
async function feedback(args) {
  let text = args.filter(a => !a.startsWith('--')).join(' ').trim();
  if (!text) text = await ask('What happened, or what would you like to tell the Dinopad developers? ');
  if (!text) return say('Nothing to send. Tip: you can also ask dino in your session to "report this as a Dinopad bug"; it fills in the details for you.');
  const kind = args.includes('--idea') ? 'idea' : args.includes('--bug') ? 'bug' : 'feedback';
  const r = buildReport({ kind, title: text.length > 70 ? text.slice(0, 67) + '…' : text, what: text });
  openBrowser(r.url);
  say(`Opened a pre-filled GitHub issue in your browser. Check it, add anything missing, and press Submit.\nIf it didn't open: ${r.url.slice(0, 120)}…\nA copy is saved in ${r.file}`);
}

// ---------- main ----------
const HELP = `dino ${VERSION}: you and your agent on one infinite canvas (Dinopad)

  dino [claude options]   start Claude Code here with the canvas attached (dino -c continues the last chat)
  dino codex [options]    the same with Codex
  dino open               open this folder's board in the browser
  dino update             update Dinopad
  dino doctor             check that everything works
  dino whisper            install local transcription for dropped audio/video (optional)
  dino feedback "…"       report a bug or idea (opens a pre-filled GitHub issue; --bug / --idea)
  dino uninstall          remove Dinopad (asks before deleting your boards)

Each project folder gets its own board. Boards and settings live in ${HOME}.`;

try {
  if (cmd === 'help' || cmd === '--help' || cmd === '-h') say(HELP);
  else if (cmd === '--version' || cmd === '-v' || cmd === 'version') say(VERSION);
  else if (cmd === 'open') await showBoard(await boardForHere(), true);
  else if (cmd === 'update') await update();
  else if (cmd === 'doctor') await doctor();
  else if (cmd === 'whisper') await whisper();
  else if (cmd === 'uninstall') await uninstall(rest);
  else if (cmd === 'feedback') await feedback(rest);
  else if (cmd === 'codex') await startCodex(rest);
  else await startClaude(cmd === undefined ? [] : [cmd, ...rest]);
} catch (e) { fail(e.message); }
