const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');

function assemble(dir, ext) {
  const full = path.join(root, dir);
  let source = fs.readdirSync(full).filter(name => name.endsWith(ext)).sort().map(name => fs.readFileSync(path.join(full, name), 'utf8')).join('');
  // Same logo substitution as scripts/build.mjs
  if (dir === 'src/client' && source.includes('__ACE_APP_LOGO_DATA_URI__')) {
    const logo = fs.readFileSync(path.join(root, 'desktop', 'assets', 'app-logo.svg'));
    source = source.split('__ACE_APP_LOGO_DATA_URI__').join('data:image/svg+xml;base64,' + logo.toString('base64'));
  }
  return source;
}

// code.gs and index.html are generated from src/ so Apps Script still gets
// three files. A mismatch means someone edited the output instead of src/,
// or forgot to run `npm run build`.
test('code.gs matches src/server parts', () => {
  assert.ok(assemble('src/server', '.gs') === fs.readFileSync(path.join(root, 'code.gs'), 'utf8'), 'run npm run build (edit src/server/*.gs, not code.gs)');
});

test('index.html is the plain (unminified) build of src/client parts', () => {
  // Apps Script broke the minified page ("Invalid or unexpected token"), so the
  // served page is the parts joined as-is, like the last version that worked.
  assert.ok(assemble('src/client', '.html') === fs.readFileSync(path.join(root, 'index.html'), 'utf8'), 'run npm run build (edit src/client/*.html, not index.html)');
});

test('minifier (opt-in: ACE_MINIFY=1) keeps every top-level function name and parses', () => {
  const source = assemble('src/client', '.html');
  const minified = execFileSync(process.execPath, ['--input-type=module', '-e',
    "import { minifyClient } from './scripts/minify-client.mjs'; import fs from 'node:fs'; process.stdout.write(minifyClient(fs.readFileSync(0, 'utf8')));"],
  { cwd: root, input: source, maxBuffer: 64 * 1024 * 1024 }).toString('utf8');
  const scripts = html => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(m => !/\bsrc=/.test(m[1])).map(m => m[2]);
  assert.equal(scripts(minified).length, scripts(source).length);
  scripts(minified).forEach(code => { new vm.Script(code); });
  const names = new Set();
  scripts(source).forEach(code => { for (const m of code.matchAll(/^function\s+([A-Za-z_$][\w$]*)\s*\(/gm)) names.add(m[1]); });
  const joined = scripts(minified).join('\n');
  const missing = [...names].filter(name => !new RegExp('function ' + name.replace(/\$/g, '\\$') + '\\(').test(joined));
  assert.deepEqual(missing, []);
  assert.ok(minified.length < source.length * 0.9, 'minified output should be clearly smaller');
});

test('only the three runtime files are pushed to Apps Script', () => {
  const ignore = fs.readFileSync(path.join(root, '.claspignore'), 'utf8');
  assert.match(ignore, /^\*\*$/m);
  assert.deepEqual(ignore.match(/^!.+$/gm).sort(), ['!appsscript.json', '!code.gs', '!index.html']);
});
