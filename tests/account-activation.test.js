// First-time account activation: identity check, new plaintext PIN, terms, admin reset.
const assert = require('node:assert/strict');
const test = require('node:test');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');

const IP = '1.1.1.1';
const M = 'DECEMBER 2026';
function portal() {
  const sim = createSim();
  seedPortal(sim);
  const c = sim.context;
  const admin = c.getAdminDashboardData('Boss', '9999', M, IP, 'test', '', 'desktop', true);
  assert.equal(admin.success, true, admin.message);
  return { sim, c, admin: admin.sessionToken };
}
const login = (c, pin) => c.verifyAndGetPersonalData('VJ5', pin, M, IP, 'test', '', 'desktop', 'E0005');

test('off by default: login carries activation.required = false', () => {
  const { c } = portal();
  const r = login(c, '1005');
  assert.equal(r.success, true, r.message);
  assert.equal(r.activation.required, false);
});

test('enabled: VJ must confirm identity, set a new PIN (stored as plaintext) and accept terms', () => {
  const { sim, c, admin } = portal();
  const saved = c.saveActivationSettings({ enabled: true }, admin, IP, 'test');
  assert.equal(saved.success, true, saved.message);
  assert.equal(saved.counts.activated, 0);
  const r = login(c, '1005');
  assert.equal(r.success, true, r.message);
  assert.equal(r.activation.required, true);
  assert.equal(r.activation.requirePinChange, true);
  const tok = r.sessionToken;
  const v = r.activation.termsVersion;
  assert.equal(c.completeMyActivation({ confirmIdentity: true, newPin: '5555', confirmPin: '5555', acceptTerms: false, termsVersion: v }, tok, IP, 't').code, 'TERMS');
  assert.equal(c.completeMyActivation({ confirmIdentity: false, newPin: '5555', confirmPin: '5555', acceptTerms: true, termsVersion: v }, tok, IP, 't').code, 'IDENTITY');
  assert.equal(c.completeMyActivation({ confirmIdentity: true, newPin: '1005', confirmPin: '1005', acceptTerms: true, termsVersion: v }, tok, IP, 't').code, 'PIN');
  assert.equal(c.completeMyActivation({ confirmIdentity: true, newPin: '5555', confirmPin: '5556', acceptTerms: true, termsVersion: v }, tok, IP, 't').code, 'PIN');
  const done = c.completeMyActivation({ confirmIdentity: true, newPin: '5555', confirmPin: '5555', acceptTerms: true, termsVersion: v }, tok, IP, 't');
  assert.equal(done.success, true, done.message);
  assert.equal(done.pinChanged, true);
  // PIN is kept as plaintext in the roster sheet
  const roster = sim.spreadsheet.getSheetByName('vj mc all').getDataRange().getValues();
  assert.equal(String(roster.find(row => row[1] === 'VJ5')[9]), '5555');
  assert.equal(login(c, '1005').success, false);
  const again = login(c, '5555');
  assert.equal(again.success, true, again.message);
  assert.equal(again.activation.required, false);
  assert.equal(c.getActivationAdminSummary(admin, IP).counts.activated, 1);
});

test('new terms version asks for terms only; admin reset asks for full activation again', () => {
  const { c, admin } = portal();
  c.saveActivationSettings({ enabled: true }, admin, IP, 'test');
  let r = login(c, '1005');
  c.completeMyActivation({ confirmIdentity: true, newPin: '5555', confirmPin: '5555', acceptTerms: true, termsVersion: 1 }, r.sessionToken, IP, 't');
  const bumped = c.saveActivationSettings({ termsText: 'ข้อใหม่', bumpTerms: true }, admin, IP, 'test');
  assert.equal(bumped.settings.termsVersion, 2);
  r = login(c, '5555');
  assert.equal(r.activation.required, true);
  assert.equal(r.activation.termsOnly, true);
  assert.equal(r.activation.requirePinChange, false);
  const ok = c.completeMyActivation({ acceptTerms: true, termsVersion: 2 }, r.sessionToken, IP, 't');
  assert.equal(ok.success, true, ok.message);
  assert.equal(ok.pinChanged, false);
  const reset = c.resetAccountActivation('E0005', 'VJ5', admin, IP, 'test');
  assert.equal(reset.success, true, reset.message);
  r = login(c, '5555');
  assert.equal(r.activation.required, true);
  assert.equal(r.activation.termsOnly, false);
});

test('only Super Admin can change settings; VJ tokens cannot use admin endpoints', () => {
  const { c } = portal();
  const ops = c.getAdminDashboardData('Ops', '8888', M, IP, 'test', '', 'desktop', true);
  assert.equal(c.saveActivationSettings({ enabled: true }, ops.sessionToken, IP, 'test').success, false);
  const vj = login(c, '1005');
  assert.equal(c.getActivationAdminSummary(vj.sessionToken, IP).success, false);
  assert.equal(c.resetAccountActivation('E0005', 'VJ5', vj.sessionToken, IP, 't').success, false);
});

test('activation link: admin creates one-time link, VJ sets own PIN without logging in', () => {
  const { sim, c, admin } = portal();
  const inv = c.createActivationInvite('E0005', 'VJ5', admin, IP, 'test');
  assert.equal(inv.success, true, inv.message);
  assert.match(inv.token, /^[a-f0-9]{64}$/);
  // only the hash is stored
  assert.ok(!JSON.stringify([...sim.props.entries ? sim.props.entries() : []]).includes(inv.token));
  const sum = c.getActivationAdminSummary(admin, IP);
  assert.ok(sum.rows.find(r => r.stageName === 'VJ5').inviteExpiresAt);
  const chk = c.checkActivationInvite(inv.token);
  assert.equal(chk.success, true, chk.message);
  assert.equal(chk.profile.stageName, 'VJ5');
  assert.equal(c.checkActivationInvite('f'.repeat(64)).success, false);
  const v = chk.termsVersion;
  assert.equal(c.completeActivationInvite(inv.token, { confirmIdentity: true, newPin: '77', confirmPin: '77', acceptTerms: true, termsVersion: v }, IP, 't').code, 'PIN');
  const done = c.completeActivationInvite(inv.token, { confirmIdentity: true, newPin: '7777', confirmPin: '7777', acceptTerms: true, termsVersion: v }, IP, 't');
  assert.equal(done.success, true, done.message);
  assert.equal(c.checkActivationInvite(inv.token).success, false, 'one-time');
  assert.equal(c.completeActivationInvite(inv.token, { confirmIdentity: true, newPin: '8888', confirmPin: '8888', acceptTerms: true, termsVersion: v }, IP, 't').success, false);
  c.saveActivationSettings({ enabled: true }, admin, IP, 'test');
  const r = login(c, '7777');
  assert.equal(r.success, true, r.message);
  assert.equal(r.activation.required, false, 'already activated via link');
});

test('a new link replaces the old one; VJ cannot create links', () => {
  const { c, admin } = portal();
  const a = c.createActivationInvite('E0005', 'VJ5', admin, IP, 'test');
  const b = c.createActivationInvite('E0005', 'VJ5', admin, IP, 'test');
  assert.equal(c.checkActivationInvite(a.token).success, false);
  assert.equal(c.checkActivationInvite(b.token).success, true);
  const vj = login(c, '1005');
  assert.equal(c.createActivationInvite('E0005', 'VJ5', vj.sessionToken, IP, 't').success, false);
});
