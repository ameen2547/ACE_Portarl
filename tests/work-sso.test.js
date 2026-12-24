'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');

const SECRET = 'test-secret-'.repeat(4);
let n = 0;
// Same format as signSsoTicket_ in ACE WORK ATTENDANCE (Code.gs).
function ticket(over, secret) {
  const body = Buffer.from(JSON.stringify(Object.assign({ v: 1, iss: 'work', aud: 'portal', sub: 'E:E0001', name: 'VJ1', employeeId: 'E0001', stageName: 'VJ1', exp: Date.now() + 120000, jti: crypto.randomBytes(16).toString('hex') }, over))).toString('base64url');
  return body + '.' + crypto.createHmac('sha256', secret || SECRET).update(body).digest('base64url');
}
function setup() {
  const sim = createSim();
  seedPortal(sim);
  const s = sim.context;
  s.PropertiesService.getScriptProperties().setProperty('ACE_SSO_SECRET', SECRET);
  s.open = t => s.signInWithWorkTicket(t, '1.2.3.' + (++n % 200), 'test phone', 'mobile');
  s.roster = (name, col, value) => { const r = sim.context.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('vj mc all').rows; r.find(x => x[1] === name)[col] = value; };
  s.data = name => s.SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  return s;
}
const admin = over => ticket(Object.assign({ sub: 'A:somchai', name: 'สมชาย', employeeId: '', stageName: '' }, over));

test('a matching employee is signed in with a normal VJ session', () => {
  const s = setup(), res = s.open(ticket());
  assert.equal(res.status, 'SIGNED_IN', res.message);
  assert.deepEqual([res.type, res.username, res.employeeId], ['vj', 'VJ1', 'E0001']);
  const auth = s.requireSession_(res.sessionToken, 'VJ', '1.1.1.1', 'mobile');
  assert.equal(auth.success, true);
  assert.equal(s.requireSession_(res.sessionToken, 'ADMIN', '1.1.1.1', 'mobile').success, false);
});

test('a ticket works once and only when genuine, current and for this system', () => {
  const s = setup(), good = ticket();
  assert.equal(s.open(good).success, true);
  assert.equal(s.open(good).success, false, 'reuse');
  const [body, sig] = ticket().split('.');
  const forged = Buffer.from(JSON.stringify(Object.assign(JSON.parse(Buffer.from(body, 'base64url')), { sub: 'A:boss' }))).toString('base64url');
  const bad = { tampered: forged + '.' + sig, 'other secret': ticket({}, 'x'.repeat(40)), expired: ticket({ exp: Date.now() - 1 }), 'too long': ticket({ exp: Date.now() + 3600000 }),
    'other system': ticket({ aud: 'live' }), 'other issuer': ticket({ iss: 'x' }), 'no id': ticket({ jti: '' }), 'bad subject': ticket({ sub: 'X:1' }), empty: '', garbage: 'a.b', nothing: null };
  Object.keys(bad).forEach(k => assert.equal(s.open(bad[k]).success, false, k));
});

test('without the shared secret nothing is accepted', () => {
  const s = setup();
  s.PropertiesService.getScriptProperties().deleteProperty('ACE_SSO_SECRET');
  assert.equal(s.open(ticket()).success, false);
  assert.equal(s.open(ticket({}, ' ')).success, false);
});

test('employee checks match the normal login', () => {
  const s = setup();
  s.roster('VJ1', 12, 'Resigned');
  assert.equal(s.open(ticket()).success, false);
  s.roster('VJ1', 12, 'Active');
  s.data('Access_Control').rows.push(['ACC_X', 'USER', 'VJ1', 'Alpha', 'LOCKED', 'test', 'Boss', '2026-12-01 10:00:00']);
  const fresh = setup();
  fresh.data('Access_Control').rows.push(['ACC_X', 'USER', 'VJ1', 'Alpha', 'LOCKED', 'test', 'Boss', '2026-12-01 10:00:00']);
  const normal = fresh.checkAccessPermission_('VJ1', '9.9.9.9').allowed;
  assert.equal(fresh.open(ticket()).success, normal, 'locked account is treated like the normal login');
  assert.equal(normal, false, 'the seed row really locks the account');
});

test('ID and Stage Name must both match, otherwise the owner links the account once', () => {
  const s = setup(), other = { employeeId: 'E9999', sub: 'E:E9999', name: 'Mint' };
  const first = s.open(ticket(other));
  assert.equal(first.status, 'LINK');
  assert.equal(first.sessionToken, undefined);
  const vj = s.issueSession_('VJ', 'VJ2', 'mobile', 'E0002', 'Bravo', {}), boss = s.issueSession_('ADMIN', 'Boss', 'mobile', '', '', {});
  assert.equal(s.linkWorkAccount(first.linkToken, boss, '1.1.1.1').success, false, 'an employee cannot be linked to an admin');
  assert.equal(s.linkWorkAccount(first.linkToken, 'f'.repeat(64), '1.1.1.1').success, false);
  assert.equal(s.linkWorkAccount('0'.repeat(64), vj, '1.1.1.1').success, false);
  assert.equal(s.linkWorkAccount(first.linkToken, vj, '1.1.1.1').success, true);
  assert.equal(s.linkWorkAccount(first.linkToken, vj, '1.1.1.1').success, false, 'one use');
  const second = s.open(ticket(other));
  assert.deepEqual([second.status, second.username, second.employeeId], ['SIGNED_IN', 'VJ2', 'E0002']);
});

test('an admin is never matched by name, only by a confirmed link', () => {
  const s = setup();
  assert.equal(s.open(admin({ sub: 'A:Boss', name: 'Boss' })).status, 'LINK');
  const first = s.open(admin());
  const vj = s.issueSession_('VJ', 'VJ2', 'mobile', 'E0002', 'Bravo', {});
  assert.equal(s.linkWorkAccount(first.linkToken, vj, '1.1.1.1').success, false);
  assert.equal(s.linkWorkAccount(first.linkToken, s.issueSession_('ADMIN', 'Ops', 'mobile', '', '', {}), '1.1.1.1').success, true);
  const second = s.open(admin());
  assert.deepEqual([second.status, second.type, second.username], ['SIGNED_IN', 'admin', 'Ops']);
  s.data('SSO_Links').rows.splice(1, 1);
  assert.equal(s.open(admin()).status, 'LINK', 'deleting the row unlinks');
});

test('a linked admin with 2FA still needs the code', () => {
  const s = setup();
  s.linkWorkAccount(s.open(admin()).linkToken, s.issueSession_('ADMIN', 'Ops', 'mobile', '', '', {}), '1.1.1.1');
  s.aceWrite2fa_('Ops', { enabled: true, secret: 'JBSWY3DPEHPK3PXP', lastStep: 0, backup: [s.aceBackupHash_('1234-5678')] });
  const res = s.open(admin());
  assert.equal(res.status, 'OTP');
  assert.equal(res.sessionToken, undefined);
  const finish = code => s.finishWorkSignInOtp(res.otpToken, code, '1.1.1.1', 'phone', 'mobile');
  assert.equal(finish('').success, false);
  assert.equal(finish('0000-0000').success, false);
  const ok = finish('1234-5678');
  assert.equal(ok.status, 'SIGNED_IN', ok.message);
  assert.equal(finish('1234-5678').success, false, 'the step is used up');
});
