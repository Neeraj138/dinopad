// Where Dinopad lives and keeps things. Everything it creates goes under HOME (default ~/.dinopad),
// so uninstalling is: stop the server, remove HOME, remove the command.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // the installed code
export const HOME = path.resolve(process.env.DINOPAD_HOME || path.join(os.homedir(), '.dinopad'));
export const BOARDS = path.join(HOME, 'boards');
export const LOG = path.join(HOME, 'server.log');
export const VENV = path.join(HOME, 'venv'); // optional faster-whisper environment
export const PROJECTS = path.join(HOME, 'projects.json'); // project folder -> its board
export const STATE = path.join(HOME, 'state.json'); // update-check cache
export const PORT = Number(process.env.DINOPAD_PORT || 4560);
export const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
export const DEV = fs.existsSync(path.join(ROOT, '.git')) || process.env.DINOPAD_DEV === '1'; // a git checkout: serve with Vite and hot reload
export const PY = [path.join(VENV, 'bin', 'python'), path.join(VENV, 'Scripts', 'python.exe'), path.join(ROOT, '.venv', 'bin', 'python')].find(p => fs.existsSync(p)) || 'python3';
export const API = `http://127.0.0.1:${PORT}`;
