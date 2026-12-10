const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const backend = fs.readFileSync(path.join(root, 'code.gs'), 'utf8');
const frontend = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('maintenance functions are not exposed to google.script.run', () => {
  assert.doesNotMatch(backend, /function removeLegacyEulerStreamCredentials\s*\(/);
  assert.match(backend, /function removeLegacyEulerStreamCredentials_\s*\(/);
  // The trigger handler stays public but is throttled and returns nothing.
  const handler = backend.match(/function cleanupSystemLogs\(\) \{([\s\S]*?)\n\}/)[1];
  assert.match(handler, /20 \* 60 \* 60 \* 1000/);
  assert.doesNotMatch(handler, /return \{/);
});

test('anonymous UI translation is capped per hour', () => {
  assert.match(backend, /reservePortalUiTranslationQuota_\(cache\)/);
  assert.match(backend, /ACE_UI_TRANSLATION_HOURLY_LIMIT_ = \d+/);
});

test('third-party browser libraries are pinned to patched versions', () => {
  assert.doesNotMatch(frontend, /xlsx\/0\.18\.5/);
  assert.match(frontend, /cdn\.sheetjs\.com\/xlsx-0\.20\.3\//);
  assert.match(frontend, /npm\/chart\.js@\d+\.\d+\.\d+\//);
});
