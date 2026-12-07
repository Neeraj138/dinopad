// Starting and stopping the Dinopad server in the background. Used by the dino command and by the MCP connector.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, HOME, LOG, PORT, API, VERSION } from './paths.mjs';

const wait = ms => new Promise(r => setTimeout(r, ms));

// What's answering on the port: null if nothing, {dinopad:false} if something else.
export async function serverInfo() {
  try {
    const r = await fetch(`${API}/api/active`, { signal: AbortSignal.timeout(1500) });
    const j = await r.json().catch(() => null);
    return j && 'agents' in j ? { dinopad: true, ...j } : { dinopad: false };
  } catch { return null; }
}

export async function stopServer() {
  try { await fetch(`${API}/api/shutdown`, { method: 'POST', signal: AbortSignal.timeout(2000) }); } catch { return false; }
  for (let i = 0; i < 30 && await serverInfo(); i++) await wait(100);
  return true;
}

// Make sure this install's server is running. A server from another install or an older version
// (e.g. after an update) is replaced; agent sessions reconnect by themselves.
export async function ensureServer({ replaceStale = true } = {}) {
  let info = await serverInfo();
  if (info && !info.dinopad) throw new Error(`Port ${PORT} is used by another program. Start Dinopad on another port: DINOPAD_PORT=4600 dino`);
  if (info && replaceStale && (info.root !== ROOT || info.version !== VERSION)) { await stopServer(); info = null; }
  if (info) return { started: false };
  fs.mkdirSync(HOME, { recursive: true });
  const out = fs.openSync(LOG, 'a');
  spawn(process.execPath, [path.join(ROOT, 'server', 'server.mjs')], { cwd: ROOT, detached: true, stdio: ['ignore', out, out], env: { ...process.env, DINOPAD_PORT: String(PORT) }, windowsHide: true }).unref();
  for (let i = 0; i < 150; i++) { await wait(100); if ((await serverInfo())?.dinopad) return { started: true }; }
  throw new Error(`The Dinopad server didn't start. See its log: ${LOG}`);
}

// Open a link in the user's browser (DINOPAD_BROWSER picks a specific one).
export function openBrowser(url) {
  const WIN = process.platform === 'win32', custom = process.env.DINOPAD_BROWSER;
  const [c, a] = custom ? [custom, [url]] : process.platform === 'darwin' ? ['open', [url]] : WIN ? ['cmd', ['/c', 'start', '', url.replace(/&/g, '^&')]] : ['xdg-open', [url]];
  try { spawn(c, a, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); return true; } catch { return false; }
}
