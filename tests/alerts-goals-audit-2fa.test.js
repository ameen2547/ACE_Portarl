// Daily alerts (email/LINE + VJ reminders), team/VJ goals, audit log and admin 2FA.
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');
const frontendSource = require('./helpers/frontend-source.js');

const IP = '1.1.1.1';
const MONTH = 'DECEMBER 2026';

function portal(options) {
  const sim = createSim(options);
  seedPortal(sim);
  const c = sim.context;
  const admin = c.getAdminDashboardData('Boss', '9999', MONTH, IP, 'test', '', 'desktop', true);
  assert.equal(admin.success, true, admin.message);
  return { sim, c, token: admin.sessionToken };
}
function auditRows(sim) { const s = sim.sheets.get ? sim.sheets.get('Audit_Log') : null; return s ? s : null; }
function sheetValues(sim, name) { return sim.spreadsheet.getSheetByName(name).getDataRange().getValues(); }

// ---------- 2FA ----------
test('TOTP matches the RFC 6238 test vector', () => {
  const { c } = portal();
  const secret = c.aceBase32Encode_(Array.from(Buffer.from('12345678901234567890')));
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(c.aceTotpCode_(secret, 1, c.aceHmacSha1_), '287082');
  assert.equal(c.aceTotpCode_(secret, Math.floor(1111111109 / 30), c.aceHmacSha1_), '081804');
});

test('admin 2FA: setup, login needs the code, replay and wrong codes fail, backup code works once', () => {
  const { c, token } = portal();
  const setup = c.start2faSetup(token, IP);
  assert.equal(setup.success, true);
  const secret = setup.secret.replace(/\s/g, '');
  const step = Math.floor(Date.now() / 30000);
  assert.equal(c.confirm2faSetup('000000', token, IP, 'test').success, false);
  const done = c.confirm2faSetup(c.aceTotpCode_(secret, step, c.aceHmacSha1_), token, IP, 'test');
  assert.equal(done.success, true, done.message);
  assert.equal(done.enabled, true);
  assert.equal(done.backupCodes.length, 8);

  const login = otp => c.getAdminDashboardData('Boss', '9999', MONTH, IP, 'test', '', 'desktop', true, otp);
  assert.equal(login('').code, 'OTP_REQUIRED');
  assert.equal(login('').success, false);
  assert.equal(login('111111').code, 'OTP_INVALID');
  // the code already used for setup cannot be replayed
  assert.equal(login(c.aceTotpCode_(secret, step, c.aceHmacSha1_)).code, 'OTP_INVALID');
  const ok = login(c.aceTotpCode_(secret, step + 1, c.aceHmacSha1_));
  assert.equal(ok.success, true, ok.message);
  assert.ok(ok.sessionToken);

  const backup = done.backupCodes[0];
  assert.equal(login(backup).success, true);
  assert.equal(login(backup).code, 'OTP_INVALID');
  // wrong PIN still fails before 2FA is asked
  assert.equal(c.getAdminDashboardData('Boss', '0000', MONTH, IP, 'test', '', 'desktop', true, '').code, undefined);
});

test('2FA secret is stored outside the sheet; super admin can reset it and require it', () => {
  const { sim, c, token } = portal();
  assert.equal(c.set2faPolicyForAdmin(true, token, IP, 'test').success, false, 'must enable own 2FA first');
  const setup = c.start2faSetup(token, IP);
  const secret = setup.secret.replace(/\s/g, '');
  c.confirm2faSetup(c.aceTotpCode_(secret, Math.floor(Date.now() / 30000), c.aceHmacSha1_), token, IP, 'test');
  assert.ok(!JSON.stringify(sheetValues(sim, 'Admins')).includes(secret));
  const policy = c.set2faPolicyForAdmin(true, token, IP, 'test');
  assert.equal(policy.success, true, policy.message);
  const ops = c.getAdminDashboardData('Ops', '8888', MONTH, IP, 'test', '', 'desktop', true, '');
  assert.equal(ops.success, true);
  assert.equal(ops.must2faSetup, true);
  const overview = c.reset2faForAdmin('Boss', token, IP, 'test');
  assert.equal(overview.success, true);
  assert.equal(overview.admins.find(a => a.name === 'Boss').enabled, false);
});

// ---------- Goals ----------
test('goals: admin sets team and VJ goals, VJ sees only own, 0 removes, changes are audited', () => {
  const { sim, c, token } = portal();
  const save = (p) => c.saveGoal(Object.assign({ month: MONTH }, p), token, IP, 'test');
  assert.equal(save({ type: 'TEAM', name: 'Alpha', target: 500000 }).success, true);
  assert.equal(save({ type: 'VJ', name: 'VJ5', team: 'Alpha', target: 1000 }).success, true);
  assert.equal(save({ type: 'VJ', name: 'VJ5', team: 'Alpha', target: 2000 }).success, true);
  assert.equal(save({ type: 'VJ', name: 'VJ5', team: 'Alpha', target: -1 }).success, false);
  const all = c.getGoals(MONTH, token, IP);
  assert.equal(all.goals.length, 2);
  assert.equal(all.goals.find(g => g.type === 'VJ').target, 2000);
  assert.equal(save({ type: 'VJ', name: 'VJ5', team: 'Alpha', target: 0 }).success, true);
  assert.equal(c.getGoals(MONTH, token, IP).goals.length, 1);
  const audit = sheetValues(sim, 'Audit_Log');
  const changed = audit.find(r => r[4] === 'GOAL_UPDATED' && r[7] === '1000' && r[8] === '2000');
  assert.ok(changed, 'audit keeps before → after: ' + JSON.stringify(audit.slice(-3)));
  assert.equal(changed[3], 'Boss');
});

test('VJ cannot save goals', () => {
  const { c } = portal();
  const vj = c.verifyAndGetPersonalData('VJ5', '1005', MONTH, IP, 'test', '', 'desktop', 'E0005');
  assert.equal(vj.success, true, vj.message);
  assert.equal(c.saveGoal({ month: MONTH, type: 'VJ', name: 'VJ5', target: 5 }, vj.sessionToken, IP, 'test').success, false);
  assert.equal(c.getGoals(MONTH, vj.sessionToken, IP).success, true);
});

test('client goal rows prefer custom goals and fall back to KPI targets', () => {
  const start = frontendSource.indexOf('// ACE_GOALS_PURE_START');
  const end = frontendSource.indexOf('// ACE_GOALS_PURE_END');
  assert.ok(start > 0 && end > start);
  const ctx = {}; vm.createContext(ctx); vm.runInContext(frontendSource.slice(start, end), ctx);
  const rows = ctx.aceBuildGoalRows([{ teamName: 'Alpha', activeDiamonds: 50, totalTarget: 200, resignedTarget: 0, members: [{ vjName: 'A', currentDiamond: 30, targetDiamond: 60 }, { vjName: 'B', currentDiamond: 20, targetDiamond: 0 }] }], [{ type: 'TEAM', name: 'alpha', target: 100 }]);
  assert.equal(rows.teams[0].percent, 50);
  assert.equal(rows.teams[0].custom, true);
  assert.equal(rows.vjs[0].name, 'A');
  assert.equal(rows.vjs[0].percent, 50);
  assert.equal(rows.vjs[1].target, 0);
});

// ---------- Audit log ----------
test('audit log keeps data changes only, splits before/after and records direct sheet edits', () => {
  const { sim, c, token } = portal();
  assert.equal(c.aceShouldAudit_('LOGIN_SUCCESS'), false);
  assert.equal(c.aceShouldAudit_('MODULE_VIEW'), false);
  assert.equal(c.aceShouldAudit_('PASSWORD_VIEW_DENIED'), false);
  assert.equal(c.aceShouldAudit_('USER_MAPPING_SAVE'), true);
  assert.equal(c.aceShouldAudit_('PASSWORD_VIEW'), true);
  const split = c.aceAuditSplitChange_('VJ X · DECEMBER 2026 · 10 → 20');
  assert.equal(split.before, '10'); assert.equal(split.after, '20');
  assert.equal(split.target, 'VJ X · DECEMBER 2026');

  const sheet = sim.spreadsheet.getSheetByName('Admins');
  const range = sheet.getRange(2, 2);
  c.onEdit({ range, oldValue: '9999', value: '1234', user: { getEmail: () => 'boss@example.com' } });
  const res = c.getAuditLogForAdmin({ source: 'SHEET' }, 1, token, IP);
  assert.equal(res.success, true);
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].user, 'boss@example.com');
  assert.match(res.rows[0].target, /^Admins!B2/);
  assert.equal(res.rows[0].before, '9999');
  assert.equal(res.rows[0].after, '1234');
  // edits to the log sheets themselves are not logged again
  c.onEdit({ range: sim.spreadsheet.getSheetByName('Audit_Log').getRange(2, 1), oldValue: 'a', value: 'b' });
  assert.equal(c.getAuditLogForAdmin({ source: 'SHEET' }, 1, token, IP).rows.length, 1);
});

test('audit log is super admin only', () => {
  const { c } = portal();
  const ops = c.getAdminDashboardData('Ops', '8888', MONTH, IP, 'test', '', 'desktop', true);
  assert.equal(c.getAuditLogForAdmin({}, 1, ops.sessionToken, IP).success, false);
});

// ---------- Daily alerts ----------
test('missing VJs exclude anyone with sales or approved leave', () => {
  const { c } = portal();
  const out = c.aceFindMissingVjs_([{ vjName: 'A', team: 'T', period: 0 }, { vjName: 'B', team: 'T', period: 5 }, { vjName: 'C', team: 'T', period: 0 }], { c: true });
  assert.deepEqual(out.map(v => v.vjName), ['A']);
});

test('daily alert settings validate LINE and email, and LINE push is sent with the token', () => {
  const calls = [];
  const UrlFetchApp = { fetch: (url, opts) => { calls.push({ url, opts }); return { getResponseCode: () => 200, getContentText: () => '{}' }; } };
  const trigger = { timeBased: () => trigger, everyDays: () => trigger, atHour: () => trigger, inTimezone: () => trigger, create: () => ({}) };
  const ScriptApp = { getService: () => ({ getUrl: () => '' }), getProjectTriggers: () => [], deleteTrigger: () => {}, newTrigger: () => trigger };
  const { sim, c, token } = portal({ extra: { UrlFetchApp, ScriptApp } });
  const lineId = 'U' + '0123456789abcdef0123456789abcdef';
  const base = { enabled: true, hour: 8, emailEnabled: true, emailRecipients: 'boss@example.com', lineEnabled: true, lineTargets: lineId, remindVjs: true, includeMissingList: true };
  assert.equal(c.saveDailyAlertSettingsForAdmin(Object.assign({}, base, { lineTargets: 'bad' }), token, IP, 'test').success, false);
  assert.equal(c.saveDailyAlertSettingsForAdmin(base, token, IP, 'test').success, false, 'needs token');
  const saved = c.saveDailyAlertSettingsForAdmin(Object.assign({}, base, { lineToken: 'x'.repeat(60) }), token, IP, 'test');
  assert.equal(saved.success, true, saved.message);
  assert.equal(saved.lineTokenSet, true);
  assert.ok(!JSON.stringify(saved).includes('x'.repeat(60)), 'token never sent back');

  const preview = c.previewDailyAlertForAdmin(token, IP);
  assert.equal(preview.success, true, preview.message);
  assert.match(preview.text, /ACE สรุปประจำวัน/);

  const sent = c.sendDailyAlertNowForAdmin(token, IP, 'test');
  assert.equal(sent.success, true, sent.message);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.line.me/v2/bot/message/push');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer ' + 'x'.repeat(60));
  assert.equal(JSON.parse(calls[0].opts.payload).to, lineId);
  assert.ok(sim.mail.some(m => m.to === 'boss@example.com'));

  // the scheduled run sends once per day
  sim.mail.length = 0;
  c.runAceDailyAlerts();
  const after = sim.mail.length;
  c.runAceDailyAlerts();
  assert.equal(sim.mail.length, after);
});
