'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');

const KEY = 'ace_test-key', EXEC = 'https://script.google.com/macros/s/AKfy_test-1/exec';
function setup(answer) {
  const calls = [];
  const sim = createSim({ extra: { UrlFetchApp: { fetch(url, o) {
    calls.push({ url, headers: o.headers, body: JSON.parse(o.payload) });
    const [code, body] = answer ? answer(calls.length) : [201, { success: true, data: { short_url: 'https://go.acecn.workers.dev/ab12' } }];
    return { getResponseCode: () => code, getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body)) };
  } } } });
  seedPortal(sim);
  const s = sim.context, props = s.PropertiesService.getScriptProperties();
  const login = (type, name) => s.issueSession_(type, name, 'mobile', '', 'T');
  const share = token => { const r = s.createPortalShareLink(token, 'vj', 'perf', '1.1.1.1', 'test'); assert.equal(r.success, true, r.message); return r; };
  const url = id => EXEC + '?aceShare=' + id + '#vj/perf';
  return { s, props, calls, login, share, url };
}

test('without a key nothing is sent and the page is told not to ask', () => {
  const { s, calls, login, share, url } = setup(), token = login('VJ', 'VJ1');
  const r = share(token);
  assert.equal(r.canShorten, false);
  assert.equal(s.shortenPortalShareLink(token, r.shareId, url(r.shareId), '1.1.1.1'), '');
  assert.equal(calls.length, 0);
});

test('with a key the share link is shortened for 30 days, and the key goes only to ACE Connect', () => {
  const { s, props, calls, login, share, url } = setup(), token = login('VJ', 'VJ1');
  props.setProperty('ACE_CONNECT_API_KEY', KEY);
  const r = share(token);
  assert.equal(r.canShorten, true);
  assert.equal(JSON.stringify(r).includes(KEY), false);
  assert.equal(s.shortenPortalShareLink(token, r.shareId, url(r.shareId), '1.1.1.1'), 'https://go.acecn.workers.dev/ab12');
  assert.equal(calls[0].url, 'https://go.acecn.workers.dev/api/v1/links');
  assert.equal(calls[0].headers.Authorization, 'Bearer ' + KEY);
  assert.equal(calls[0].body.url, url(r.shareId));
  assert.equal(JSON.stringify(calls[0].body).includes('VJ1'), false, 'no person is named in ACE Connect');
  assert.ok(Math.abs(Date.parse(calls[0].body.expires_at) - Date.now() - 30 * 86400000) < 60000);
});

test('only the own, just-made share link is accepted', () => {
  const { s, props, calls, login, share, url } = setup(), token = login('VJ', 'VJ1');
  props.setProperty('ACE_CONNECT_API_KEY', KEY);
  const id = share(token).shareId, other = login('VJ', 'VJ2');
  const bad = [
    [token, id, 'https://evil.example/?aceShare=' + id + '#vj/perf'], [token, id, url(id).replace('vj/perf', 'admin/logs')], [token, id, url(id).replace('?', '?sso=x&')],
    [token, id, url('0'.repeat(32))], [token, '0'.repeat(32), url('0'.repeat(32))], [other, id, url(id)], ['', id, url(id)], [token, null, null]
  ];
  for (const [t, i, u] of bad) assert.equal(s.shortenPortalShareLink(t, i, u, '1.1.1.1'), '', String(u));
  assert.equal(calls.length, 0);
});

test('a failure gives no short link and pauses requests', () => {
  for (const answer of [[403, { success: false, error: { code: 'FORBIDDEN' } }], [502, '<html>'], [201, { data: { short_url: 'javascript:alert(1)' } }]]) {
    const { s, props, calls, login, share, url } = setup(() => answer), token = login('VJ', 'VJ1');
    props.setProperty('ACE_CONNECT_API_KEY', KEY);
    const id = share(token).shareId;
    assert.equal(s.shortenPortalShareLink(token, id, url(id), '1.1.1.1'), '');
    assert.equal(s.shortenPortalShareLink(token, id, url(id), '1.1.1.1'), '');
    assert.equal(calls.length, 1);
  }
});

test('the share button shows the short link, or the normal one when there is none', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const start = html.indexOf('function shareCurrentPortalPage() {'), source = html.slice(start, html.indexOf('// ---------------- A4', start));
  const shown = (canShorten, reply) => {
    const urls = [], asked = [];
    const run = (ok, fail) => ({
      withSuccessHandler: f => run(f, fail), withFailureHandler: f => run(ok, f),
      createPortalShareLink: () => ok({ success: true, shareId: 'a'.repeat(32), from: 'VJ1', page: 'P', canShorten }),
      shortenPortalShareLink: (...a) => { asked.push(a); return reply === undefined ? fail(new Error('offline')) : ok(reply); }
    });
    const google = { script: { run: run() } };
    const c = vm.createContext({ google, window: { google }, URL, currentAdminUser: '', currentSessionVJ: 'VJ1', currentAdminToken: '', currentSessionToken: 't', acePortalLanguage: 'th', clientIpAddress: '', clientDeviceInfo: '',
      aceGetActivePortalView_: () => 'perf', buildPortalShareUrl: (v, h) => EXEC + '#' + h, showCustomAlert: m => { throw new Error(m); }, aceConfirmPortalShare_: d => urls.push(d.url) });
    vm.runInContext(source + '\nshareCurrentPortalPage();', c);
    return { url: urls.join(), asked: asked.length };
  };
  const full = EXEC + '?aceShare=' + 'a'.repeat(32) + '#vj/perf';
  assert.deepEqual(shown(false), { url: full, asked: 0 });
  assert.deepEqual(shown(true, 'https://go.example/x'), { url: 'https://go.example/x', asked: 1 });
  assert.deepEqual(shown(true, ''), { url: full, asked: 1 });
  assert.deepEqual(shown(true, undefined), { url: full, asked: 1 });
});
