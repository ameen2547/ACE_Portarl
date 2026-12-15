import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const html = fs.readFileSync(path.join(root, 'docs/user-guide/index.html'), 'utf8');
const match = html.match(/const GUIDE=(\{[\s\S]*?\n    \};)/);
if (!match) throw new Error('Could not find the language guide data in docs/user-guide/index.html');
const guide = vm.runInNewContext(`(${match[1].replace(/;\s*$/, '')})`);
const dataPath = path.join(root, 'tmp', 'user-guide-data.json');
fs.mkdirSync(path.dirname(dataPath), { recursive: true });
fs.writeFileSync(dataPath, JSON.stringify(guide), 'utf8');

const python = 'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe';
const py = path.join(root, 'scripts', 'render-user-guide-pdfs.py');
const result = spawnSync(python, [py, dataPath, path.join(root, 'docs/user-guide/pdf')], { stdio: 'inherit' });
if (result.status !== 0) process.exit(result.status ?? 1);
