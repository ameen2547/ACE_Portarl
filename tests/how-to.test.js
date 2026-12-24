const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'src/client/43-how-to-shots.js.html'), 'utf8');

test('how-to: every page has TH/EN/ZH with the same number of steps and an existing screenshot', () => {
  const m = src.match(/var PAGES = (\[[\s\S]*?\n      \]);/);
  assert.ok(m, 'PAGES array found');
  const pages = Function('return ' + m[1])();
  assert.ok(pages.length >= 30);
  for (const p of pages) {
    const [key, group, shot, t] = p;
    assert.ok(['s', 'a', 'v', 'b'].includes(group), key);
    for (const l of ['th', 'en', 'zh']) assert.ok(Array.isArray(t[l]) && t[l].length >= 3, key + ' ' + l);
    assert.strictEqual(t.en.length, t.th.length, key + ' en steps');
    assert.strictEqual(t.zh.length, t.th.length, key + ' zh steps');
    assert.ok(fs.existsSync(path.join(root, 'docs/how-to/shots', shot)), shot);
    if (group === 'b') assert.ok(fs.existsSync(path.join(root, 'docs/how-to/shots', shot.replace(/^admin-/, 'vj-'))), 'vj ' + shot);
  }
});

test('how-to: screenshots are pinned to a commit and the module is in index.html', () => {
  assert.match(src, /cdn\.jsdelivr\.net\/gh\/ameen2547\/ACE_Portarl@[0-9a-f]{40}\/docs\/how-to\/shots\//);
  assert.ok(fs.readFileSync(path.join(root, 'index.html'), 'utf8').includes('function openAceHowTo') || fs.readFileSync(path.join(root, 'index.html'), 'utf8').includes('window.openAceHowTo'));
});
