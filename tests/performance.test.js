const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const frontend = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('heavy libraries do not block first paint', () => {
  assert.doesNotMatch(frontend, /<script[^>]+src="[^"]*(xlsx|chart)[^"]*"[^>]*><\/script>/i);
  assert.match(frontend, /window\.aceLoadLib = function/);
});

test('every function that uses Chart or XLSX waits for its library', () => {
  const wrapped = new Set();
  for (const match of frontend.matchAll(/\[([^\]]+)\]\.forEach\(function\(name\)\{\s*if \(typeof window\[name\] === 'function'\) window\[name\] = aceWithLib/g)) {
    for (const name of match[1].match(/'([A-Za-z0-9_]+)'/g)) wrapped.add(name.slice(1, -1));
  }
  if (/exportAdminEmployeeReport = aceWithLib\('xlsx'/.test(frontend)) wrapped.add('exportAdminEmployeeReport');
  // writeWorkbookForDevice is only called from wrapped exporters.
  wrapped.add('writeWorkbookForDevice');

  const lines = frontend.split('\n');
  const missing = new Set();
  lines.forEach((line, index) => {
    if (!/new Chart\(|\bXLSX\./.test(line)) return;
    for (let back = index; back >= 0; back--) {
      const decl = lines[back].match(/^\s*function ([A-Za-z0-9_$]+)\s*\(/);
      if (decl) { if (!wrapped.has(decl[1])) missing.add(decl[1]); break; }
    }
  });
  assert.deepEqual([...missing], []);
});

test('login background is cached in the browser by version', () => {
  const backend = fs.readFileSync(path.join(root, 'code.gs'), 'utf8');
  assert.match(backend, /content\.backgroundVersion = /);
  assert.match(frontend, /loadPortalLoginBackgroundImage\(content\.backgroundVersion\)/);
});
