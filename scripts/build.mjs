#!/usr/bin/env node
// Builds the three files Apps Script runs from the smaller source parts:
//   src/server/*.gs    -> code.gs     (joined in file-name order)
//   src/client/*.html  -> index.html  (joined in file-name order; NOT minified.
//                                      The minified page parsed fine locally but
//                                      threw "Invalid or unexpected token" once
//                                      served by Apps Script, so the web app never
//                                      loaded its data. Set ACE_MINIFY=1 to try
//                                      scripts/minify-client.mjs again.)
// Apps Script still receives one code.gs and one index.html, so copy-paste
// deploys and the clasp workflow stay the same. Edit the parts, then run:
//   npm run build            regenerate code.gs and index.html
//   npm run build -- --check exit 1 if code.gs or index.html is out of date
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { minifyClient } from './minify-client.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');

export const TARGETS = [
  { dir: 'src/server', ext: '.gs', out: 'code.gs' },
  { dir: 'src/client', ext: '.html', out: 'index.html', minify: process.env.ACE_MINIFY === '1' }
];

export async function assemble(target) {
  const dir = path.join(projectRoot, target.dir);
  const names = (await readdir(dir)).filter(name => name.endsWith(target.ext)).sort();
  if (!names.length) throw new Error('No ' + target.ext + ' files in ' + target.dir);
  const parts = await Promise.all(names.map(name => readFile(path.join(dir, name), 'utf8')));
  let source = parts.join('');
  if (target.dir === 'src/client' && source.includes('__ACE_APP_LOGO_DATA_URI__')) {
    const logo = await readFile(path.join(projectRoot, 'desktop', 'assets', 'app-logo.svg'));
    source = source.replaceAll('__ACE_APP_LOGO_DATA_URI__', 'data:image/svg+xml;base64,' + logo.toString('base64'));
  }
  return { names, source, content: target.minify ? minifyClient(source) : source };
}

async function main() {
  let stale = [];
  for (const target of TARGETS) {
    const { names, content } = await assemble(target);
    const outPath = path.join(projectRoot, target.out);
    const current = await readFile(outPath, 'utf8').catch(() => '');
    if (current === content) {
      console.log(target.out + ' is up to date (' + names.length + ' parts).');
      continue;
    }
    if (checkOnly) { stale.push(target.out); continue; }
    await writeFile(outPath, content);
    console.log('Built ' + target.out + ' from ' + names.length + ' parts.');
  }
  if (stale.length) {
    console.error(stale.join(', ') + ' out of date. Edit files in src/ and run: npm run build');
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
