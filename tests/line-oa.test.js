// LINE OA per-person linking: code → webhook → personal messages, admin summary.
const assert = require('node:assert/strict');
const test = require('node:test');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');

const IP = '1.1.1.1';
const TOKEN = 'a'.repeat(172);
const LINE_USER = 'U' + '0123456789abcdef'.repeat(2);

function portal() {
  const fetches = [];
  const sim = createSim({ extra: {
    UrlFetchApp: { fetch: (url, opt) => { fetches.push({ url, opt, body: opt && opt.payload ? JSON.parse(opt.payload) : null });
      const text = url.indexOf('/profile/') >= 0 ? '{"displayName":"Boss LINE"}' : url.endsWith('/consumption') ? '{"totalUsage":3}' : url.endsWith('/quota') ? '{"type":"limited","value":300}' : '{}';
      return { getResponseCode: () => 200, getContentText: () => text }; } },
    ContentService: { createTextOutput: t => ({ text: t }) }
  } });
  seedPortal(sim);
  const c = sim.context;
  const admin = c.getAdminDashboardData('Boss', '9999', 'DECEMBER 2026', IP, 'test', '', 'desktop', true);
  assert.equal(admin.success, true, admin.message);
  return { c, token: admin.sessionToken, fetches };
}
function webhook(c, key, events) {
  return c.doPost({ parameter: { line: key }, postData: { contents: JSON.stringify({ events }) } });
}

test('pure helpers parse commands and build the summary', () => {
  const { c } = portal();
  assert.equal(c.aceLineParseCommand_('ACE-123 456').cmd, 'link');
  assert.equal(c.aceLineParseCommand_('123456').code, '123456');
  assert.equal(c.aceLineParseCommand_('ยอด').cmd, 'score');
  assert.equal(c.aceLineParseCommand_('ยกเลิก').cmd, 'unlink');
  assert.equal(c.aceLineParseCommand_('hi').cmd, 'help');
  const s = c.aceLineBuildSummary_([{ status: 'ACTIVE', userType: 'VJ', name: 'A' }, { status: 'UNLINKED', userType: 'VJ', name: 'B' }],
    [{ stageName: 'A', team: 'T1' }, { stageName: 'B', team: 'T1' }]);
  assert.equal(s.linkedVj, 1);
  assert.equal(s.teams[0].percent, 50);
  assert.equal(JSON.stringify(s.unlinked.map(u => u.name)), '["B"]');
  assert.match(c.aceLineVjScoreText_('A', { team: 'T1', period: 50, diamonds: 100, target: 200, progress: 50 }, 'เมื่อวาน', 100), /ต่ำกว่ายอดขั้นต่ำ/);
});

test('admin links own LINE with a one-time code, gets messages, and sees the summary', () => {
  const { c, token, fetches } = portal();
  assert.equal(c.createMyLineLinkCode(token, IP).success, false, 'no token yet');
  const saved = c.saveLineOaSettings({ token: TOKEN, oaId: '@aceoa', settings: { notifyLeave: true } }, token, IP, 't');
  assert.equal(saved.success, true, JSON.stringify(saved));
  const key = saved.webhookUrl.split('line=')[1];
  assert.ok(key && key.length >= 32);
  assert.equal(webhook(c, 'wrong', [{ type: 'message', source: { userId: LINE_USER }, message: { type: 'text', text: '111111' } }]).text, 'forbidden');

  const code = c.createMyLineLinkCode(token, IP);
  assert.equal(code.success, true, JSON.stringify(code));
  assert.match(code.code, /^\d{6}$/);
  webhook(c, key, [{ type: 'message', replyToken: 'r1', source: { userId: LINE_USER }, message: { type: 'text', text: code.code } }]);
  const reply = fetches.filter(f => f.url.endsWith('/reply')).pop();
  assert.match(reply.body.messages[0].text, /สำเร็จ/);
  const me = c.getMyLineLink(token, IP);
  assert.equal(me.linked, true);
  assert.equal(me.lineName, 'Boss LINE');
  // code is single use
  webhook(c, key, [{ type: 'message', replyToken: 'r2', source: { userId: 'U' + 'f'.repeat(32) }, message: { type: 'text', text: code.code } }]);
  assert.match(fetches.filter(f => f.url.endsWith('/reply')).pop().body.messages[0].text, /หมดอายุ/);

  const sum = c.getLineOaAdminSummary(token, IP);
  assert.equal(sum.success, true, sum.message);
  assert.equal(sum.summary.linkedAdmin, 1);
  assert.equal(sum.quota.used, 3);
  assert.ok(sum.log.length >= 2);
  assert.equal(JSON.stringify(sum).indexOf(TOKEN), -1, 'token never sent to the page');

  const sent = c.sendLineOaMessage({ mode: 'keys', keys: [sum.links[0].key] }, 'hello', token, IP, 't');
  assert.equal(sent.sent, 1, sent.message);
  const push = fetches.filter(f => f.url.endsWith('/push')).pop();
  assert.equal(push.body.to, LINE_USER);

  const un = c.adminUnlinkLine(sum.links[0].key, token, IP, 't');
  assert.equal(un.success, true, un.message);
  assert.equal(c.getMyLineLink(token, IP).linked, false);
});

test('only Super Admin changes LINE settings; non-permitted admins cannot see the summary', () => {
  const { c } = portal();
  const ops = c.getAdminDashboardData('Ops', '8888', 'DECEMBER 2026', IP, 'test', '', 'desktop', true);
  assert.equal(ops.success, true, ops.message);
  assert.equal(c.saveLineOaSettings({ token: TOKEN }, ops.sessionToken, IP, 't').success, false);
});
