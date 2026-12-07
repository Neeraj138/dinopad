// Bug reports and feedback for Dinopad's developers, as a pre-filled GitHub issue.
// Nothing is sent from here: the user reviews the issue on GitHub and submits it from their own account.
// A copy is saved in ~/.dinopad/feedback so nothing is lost if the page is closed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOME, LOG, VERSION, DEV } from './paths.mjs';

export const ISSUES = 'https://github.com/Neeraj138/dinopad/issues/new';

// Personal paths and names out of anything that goes into a report.
function scrub(t) {
  let s = String(t || '');
  const home = os.homedir(), user = os.userInfo().username;
  if (home) s = s.split(home).join('~');
  if (user && user.length > 2) s = s.replace(new RegExp(`\\b${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), '<user>');
  return s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<email>');
}
function logTail(n = 30) {
  try { return fs.readFileSync(LOG, 'utf8').trim().split('\n').slice(-n).join('\n'); } catch { return ''; }
}

export function environment(client = '') {
  return [
    `- Dinopad: ${VERSION}${DEV ? ' (git checkout)' : ''}`,
    `- OS: ${os.type()} ${os.release()} (${process.platform}/${process.arch})`,
    `- Node: ${process.versions.node}`,
    client ? `- Agent: ${client}` : '',
  ].filter(Boolean).join('\n');
}

// r: {kind, title, what, steps, expected, actual, errors, notes, client, includeLog}
export function buildReport(r) {
  const kind = ['bug', 'idea', 'feedback'].includes(r.kind) ? r.kind : 'bug';
  const sec = (h, v) => v && String(v).trim() ? `### ${h}\n${String(v).trim()}\n` : '';
  const log = r.includeLog === false ? '' : logTail();
  const body = scrub([
    sec(kind === 'bug' ? 'What happened' : kind === 'idea' ? 'The idea' : 'Feedback', r.what),
    sec('Steps to reproduce', r.steps),
    sec('Expected', r.expected),
    sec('Actually happened', r.actual),
    r.errors ? `### Error messages\n\`\`\`\n${String(r.errors).trim().slice(0, 3000)}\n\`\`\`\n` : '',
    sec('Notes', r.notes),
    `### Environment\n${environment(r.client)}\n`,
    log ? `<details><summary>Recent server log</summary>\n\n\`\`\`\n${log.slice(-3500)}\n\`\`\`\n</details>\n` : '',
    '_Drafted with the Dinopad feedback tool._',
  ].filter(Boolean).join('\n'));
  const title = scrub(`${kind === 'bug' ? '[bug] ' : kind === 'idea' ? '[idea] ' : '[feedback] '}${String(r.title || 'Untitled').trim()}`).slice(0, 120);
  // Browsers and GitHub cope with long URLs, but keep it reasonable: trim the log first.
  let url = `${ISSUES}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
  if (url.length > 7500) url = `${ISSUES}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body.replace(/<details>[\s\S]*?<\/details>\n/, '(Server log left out: too long for the link. It is in the saved copy below; paste it here if useful.)\n'))}`;
  if (url.length > 7500) url = `${ISSUES}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body.slice(0, 5000) + '\n\n(Trimmed: paste the rest from the saved copy.)')}`;
  const dir = path.join(HOME, 'feedback'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${kind}.md`);
  fs.writeFileSync(file, `# ${title}\n\n${body}\n`);
  return { title, body, url, file };
}
