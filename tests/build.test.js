const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');

function assemble(dir, ext) {
  const full = path.join(root, dir);
  return fs.readdirSync(full).filter(name => name.endsWith(ext)).sort().map(name => fs.readFileSync(path.join(full, name), 'utf8')).join('');
}

// code.gs and index.html are generated from src/ so Apps Script still gets
// three files. A mismatch means someone edited the output instead of src/,
// or forgot to run `npm run build`.
test('code.gs matches src/server parts', () => {
  assert.ok(assemble('src/server', '.gs') === fs.readFileSync(path.join(root, 'code.gs'), 'utf8'), 'run npm run build (edit src/server/*.gs, not code.gs)');
});

test('index.html matches src/client parts', () => {
  assert.ok(assemble('src/client', '.html') === fs.readFileSync(path.join(root, 'index.html'), 'utf8'), 'run npm run build (edit src/client/*.html, not index.html)');
});

test('only the three runtime files are pushed to Apps Script', () => {
  const ignore = fs.readFileSync(path.join(root, '.claspignore'), 'utf8');
  assert.match(ignore, /^\*\*$/m);
  assert.deepEqual(ignore.match(/^!.+$/gm).sort(), ['!appsscript.json', '!code.gs', '!index.html']);
});
