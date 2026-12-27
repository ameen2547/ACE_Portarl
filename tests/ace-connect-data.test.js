'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');

const KEY = 'ace_test-key', pad = n => String(n).padStart(2, '0');
const NAMES = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
const now = new Date(), prev = new Date(now.getFullYear(), now.getMonth() - 1, 1), older = new Date(now.getFullYear(), now.getMonth() - 2, 1);
const sheetOf = d => NAMES[d.getMonth()] + ' ' + d.getFullYear(), dateOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-01';

/** A fake ACE Connect with the limits of PUT /systems/records and /systems/metrics. */
function setup() {
  const env = { calls: [], store: {}, metrics: null, answer: null, triggers: [] };
  let made = 0;
  const sim = createSim({ extra: {
    UrlFetchApp: { fetch(url, o) {
      const body = JSON.parse(o.payload), route = url.replace('https://go.acecn.workers.dev/api/v1/systems/', '');
      env.calls.push({ route, body, raw: o.payload });
      const reply = (code, value) => ({ getResponseCode: () => code, getContentText: () => (typeof value === 'string' ? value : JSON.stringify(value)) });
      const refused = env.answer && env.answer(route, body);
      if (refused) return reply(...refused);
      assert.equal(o.method, 'put');
      assert.equal(o.headers.Authorization, 'Bearer ' + sim.context.PropertiesService.getScriptProperties().getProperty('ACE_CONNECT_API_KEY'));
      if (route === 'records') {
        assert.deepEqual(Object.keys(body).sort(), ['columns', 'dataset', 'date', 'label', 'period', 'records']);
        const keys = body.columns.map(c => c.key);
        assert.ok(keys.every(k => /^[a-z][a-z0-9_]{0,39}$/.test(k)) && body.records.length <= 1000);
        assert.equal(new Set(body.records.map(r => r.person_id)).size, body.records.length);
        for (const r of body.records) for (const [k, v] of Object.entries(r.values)) assert.ok(keys.includes(k) && (v === null || typeof v === 'number' || typeof v === 'string'));
        env.store[body.date] = body.records;
      } else { assert.equal(route, 'metrics'); env.metrics = body.metrics; }
      return reply(200, { success: true, data: {} });
    } },
    ScriptApp: {
      getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/x/exec' }), getProjectTriggers: () => env.triggers.slice(),
      deleteTrigger: t => { env.triggers = env.triggers.filter(x => x !== t); },
      newTrigger: h => ({ timeBased: () => ({ everyHours: n => ({ create: () => { const id = 'T' + (++made); env.triggers.push({ hours: n, getHandlerFunction: () => h, getUniqueId: () => id }); } }) }) })
    }
  } });
  seedPortal(sim, { vjCount: 6 });
  const s = env.s = sim.context;
  const month = s.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('DECEMBER 2026').rows;
  // Months relative to today, so the test does not age.
  for (const d of [now, prev, older]) sim.addSheet(sheetOf(d), month.map(r => r.slice()));
  env.rows = d => s.SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetOf(d)).rows;
  env.props = s.PropertiesService.getScriptProperties();
  env.boss = s.issueSession_('ADMIN', 'Boss', 'web', '', 'T');
  env.ops = s.issueSession_('ADMIN', 'Ops', 'web', '', 'T');
  env.vj = s.issueSession_('VJ', 'VJ1', 'mobile', '', 'T');
  env.set = (action, token) => { env.calls = []; return s.setAceConnectDataForAdmin(action, token || env.boss, '1.1.1.1', 'test'); };
  // The sheets are cached for 90 seconds; a new edit is what the next hour would read.
  env.edit = fn => { fn(); s.getCachedSheetValues_ = (sheet) => sheet.getDataRange().getValues(); };
  env.dates = () => env.calls.filter(c => c.route === 'records').map(c => c.body.date);
  return env;
}

test('only a Super Admin can use it, and without a key nothing is sent', () => {
  const env = setup();
  for (const token of [env.ops, env.vj, '', null]) {
    assert.equal(env.set('on', token || 'x').success, false);
    assert.equal(env.s.getAceConnectDataForAdmin(token, '1.1.1.1').success, false);
  }
  const r = env.set('on');
  assert.equal(r.on, false); assert.equal(r.ready, false); assert.equal(r.ok, false);
  assert.equal(env.set('send').success, false);
  assert.equal(env.set('constructor').success, false);
  assert.equal(env.calls.length, 0);
});

test('a refusal is explained and leaves it off', () => {
  const env = setup();
  env.props.setProperty('ACE_CONNECT_API_KEY', KEY);
  for (const [code, value, text] of [[403, { error: { code: 'FORBIDDEN' } }, /ระบบ ACE/], [404, { error: { code: 'NOT_FOUND' } }, /อัปเดต/], [502, '<html>', /เชื่อมต่อ/]]) {
    env.answer = () => [code, value];
    const r = env.set('on');
    assert.equal(r.on, false); assert.match(r.message, text);
    assert.equal(env.calls.length, 1); assert.equal(env.triggers.length, 0);
  }
});

test('sends this month and the last one, only the listed values', () => {
  const env = setup();
  env.props.setProperty('ACE_CONNECT_API_KEY', KEY);
  const r = env.set('on');
  assert.equal(r.on, true, r.message); assert.equal(r.ok, true);
  assert.equal(env.triggers.length, 1); assert.equal(env.triggers[0].hours, 1);
  assert.deepEqual(env.dates(), [dateOf(now), dateOf(prev)]);
  const one = JSON.parse(JSON.stringify(env.store[dateOf(now)].find(x => x.person_name === 'VJ1')));
  assert.equal(one.person_id, 'e0001'); assert.equal(one.team, 'Bravo');
  assert.deepEqual(Object.keys(one.values), ['diamond', 'target', 'progress', 'work_days', 'leave_days', 'role']);
  assert.equal(one.values.diamond, 1000); assert.equal(one.values.work_days, 20); assert.equal(one.values.role, 'VJ');
  assert.equal(env.metrics.find(m => m.key === 'diamond_month').value, 21000);
  assert.doesNotMatch(env.calls.map(c => c.raw).join(), /08000000|@vj|"100\d"|Full 1/, 'no phone, TikTok ID, PIN or full name');
  assert.doesNotMatch(JSON.stringify(env.s.getAceConnectDataForAdmin(env.boss, '1.1.1.1')), new RegExp(KEY));
});

test('later runs send only what changed, and people who left disappear', () => {
  const env = setup();
  env.props.setProperty('ACE_CONNECT_API_KEY', KEY);
  env.set('on');
  env.set('send'); assert.deepEqual(env.calls.map(c => c.route), ['metrics']);
  env.edit(() => { env.rows(prev)[1][5] = '99999'; });
  env.set('send'); assert.deepEqual(env.dates(), [dateOf(prev)]);
  env.edit(() => { env.rows(now).splice(1, 1); });
  env.set('send'); assert.deepEqual(env.dates(), [dateOf(now)]);
  assert.equal(env.store[dateOf(now)].length, 5);
  env.edit(() => { env.rows(now)[1][5] = '5'; env.rows(prev)[1][5] = '5'; });
  env.answer = (route, body) => (body.date === dateOf(prev) ? [503, { error: { code: 'QUOTA_PROTECTED' } }] : null);
  let r = env.set('send'); assert.equal(r.ok, false); assert.equal(r.on, true, 'a failed run does not turn it off');
  env.answer = null; r = env.set('send'); assert.equal(r.ok, true); assert.deepEqual(env.dates(), [dateOf(prev)]);
  env.props.setProperty('ACE_CONNECT_API_KEY', 'ace_other-key');
  env.set('send'); assert.equal(env.dates().length, 2, 'another key gets everything');
});

test('an employee in two teams stays two rows with different ids', () => {
  const env = setup();
  env.props.setProperty('ACE_CONNECT_API_KEY', KEY);
  env.edit(() => { const copy = env.rows(now)[1].slice(); copy[0] = 'Zulu'; env.rows(now).push(copy, copy.slice()); });
  assert.equal(env.set('on').ok, true);
  assert.equal(new Set(env.store[dateOf(now)].map(r => r.person_id)).size, env.store[dateOf(now)].length);
});

test('the timer works only for the trigger of this project, and off removes it', () => {
  const env = setup();
  env.props.setProperty('ACE_CONNECT_API_KEY', KEY);
  env.set('on'); env.set('on'); assert.equal(env.triggers.length, 1);
  const uid = env.triggers[0].getUniqueId();
  env.calls = [];
  env.s.runAceConnectData(); env.s.runAceConnectData({ triggerUid: 'x' }); assert.equal(env.calls.length, 0);
  env.s.runAceConnectData({ triggerUid: uid }); assert.equal(env.calls.length, 1);
  assert.equal(env.set('off').on, false); assert.equal(env.triggers.length, 0); assert.equal(env.calls.length, 0);
  env.triggers.push({ getHandlerFunction: () => 'runAceConnectData', getUniqueId: () => uid });
  env.s.runAceConnectData({ triggerUid: uid }); assert.equal(env.calls.length, 0);
});

test('the page has the panel and all its texts in three languages', () => {
  const root = path.join(__dirname, '..'), html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /data-systool-tab="connect"/); assert.match(html, /id="sysToolPanelConnect"/);
  const known = new Set(fs.readFileSync(path.join(root, 'scripts/i18n/ui-th-en-zh.tsv'), 'utf8').split(/\r?\n/).map(l => l.split('\t')[0].replace(/^=/, '')));
  const source = fs.readFileSync(path.join(root, 'src/client/39-ace-connect-data.js.html'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  const texts = [...source.matchAll(/'([^'\n]*[\u0E00-\u0E7F][^'\n]*)'/g)].map(m => m[1].replace(/^🔗 /, '').trim());
  assert.ok(texts.length > 8);
  assert.deepEqual(texts.filter(t => !known.has(t) && t !== 'กำลังโหลด...'), [], 'the loading text is in the built-in dictionary');
});
