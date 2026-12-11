const test = require('node:test');
const assert = require('node:assert');
const manifest = require('../appsscript.json');

// Without a "webapp" block, updating the existing /exec deployment drops its
// web-app entry point and the link shows "page not found".
test('manifest keeps the web app settings used by the /exec deployment', () => {
  assert.deepStrictEqual(manifest.webapp, { executeAs: 'USER_DEPLOYING', access: 'ANYONE_ANONYMOUS' });
});