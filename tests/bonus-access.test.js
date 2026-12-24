// 🎁 โบนัส: สวิตช์เปิด/ปิดและสิทธิ์ดู บังคับที่เซิร์ฟเวอร์
const assert = require('node:assert/strict');
const test = require('node:test');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');

const IP = '1.1.1.1';
function portal() {
  const sim = createSim();
  seedPortal(sim, { vjCount: 6 });
  const c = sim.context;
  const admin = (n, p) => c.getAdminDashboardData(n, p, 'DECEMBER 2026', IP, 'test', '', 'desktop', true).sessionToken;
  const vj = (n) => c.verifyAndGetPersonalData('VJ' + n, String(1000 + n), 'DECEMBER 2026', IP, 'test', '', 'mobile', 'E000' + n).sessionToken;
  return { sim, c, boss: admin('Boss', '9999'), ops: admin('Ops', '8888'), vj1: vj(1), vj2: vj(2) };
}
// งวดที่มีเงินเดือน + โบนัสของ VJ1 และโบนัสของ VJ2
function seedPeriod({ c, boss }, publish) {
  const period = c.saveHubRecord('payroll', { kind: 'PERIOD', period: '2026-12' }, boss, IP, 't').record;
  const line = (person, kind, amount) => { const r = c.saveHubRecord('payroll', { kind, person, amount, periodId: period.id }, boss, IP, 't'); assert.equal(r.success, true, r.message); return r.record; };
  const lines = { salary: line('VJ1', 'SALARY', '15000'), bonus1: line('VJ1', 'KPI_BONUS', '2000'), bonus2: line('VJ2', 'KPI_BONUS', '3000') };
  if (publish) ['REVIEW', 'APPROVE', 'PUBLISH'].forEach((a) => { const r = c.actHubRecord(period.id, a, {}, boss, IP, 't'); assert.equal(r.success, true, r.message); });
  return Object.assign(lines, { period });
}
const set = (p, enabled, groups, admins) => { const r = p.c.setBonusAccess({ enabled, groups, admins: admins || [] }, p.boss, IP, 't'); assert.equal(r.success, true, r.message); };
const kinds = (res) => Array.from(res.records, (r) => r.kind);
const hasTab = (p, token) => p.c.getHubBootstrap(token, IP).modules.some((m) => m.key === 'bonus');

test('defaults keep the old behaviour: VJ sees own published bonus only, plain admin sees nothing', () => {
  const p = portal(); seedPeriod(p, true);
  const mine = p.c.getBonusOverview('', p.vj1, IP);
  assert.equal(mine.success, true, mine.message);
  assert.deepEqual(Array.from(mine.rows, (r) => r.person), ['VJ1']);
  assert.equal(mine.totalMinor, 200000);
  assert.equal(mine.settings, undefined);
  assert.equal(p.c.getBonusOverview('', p.ops, IP).success, false);
  assert.equal(hasTab(p, p.ops), false);
});

test('unpublished bonus stays hidden from the VJ', () => {
  const p = portal(); seedPeriod(p, false);
  assert.equal(p.c.getBonusOverview('', p.vj1, IP).rows.length, 0);
});

test('switching off hides bonus everywhere except from Super Admin and blocks new entries', () => {
  const p = portal(); const s = seedPeriod(p, true);
  set(p, false, ['HR', 'FINANCE', 'ADMIN', 'VJ'], ['Ops']);
  p.c.setHubRoles('Ops', ['HR', 'FINANCE'], p.boss, IP, 't');
  for (const token of [p.vj1, p.ops]) {
    assert.equal(p.c.getBonusOverview('', token, IP).success, false);
    assert.equal(hasTab(p, token), false);
    const pay = p.c.listHubRecords('payroll', { periodId: s.period.id }, token, IP);
    assert.equal(kinds(pay).includes('KPI_BONUS'), false);
    assert.equal(pay.bonusHidden, true);
    assert.equal(pay.summary.totalIncomeMinor, 1500000, 'total must not reveal the hidden bonus');
    assert.equal(p.c.getHubRecordHistory(s.bonus1.id, token, IP).success, false);
  }
  assert.equal(p.c.getBonusOverview('', p.boss, IP).rows.length, 2);
  const next = p.c.saveHubRecord('payroll', { kind: 'PERIOD', period: '2027-01' }, p.boss, IP, 't').record;
  assert.match(p.c.saveHubRecord('payroll', { kind: 'KPI_BONUS', person: 'VJ1', amount: '1', periodId: next.id }, p.boss, IP, 't').message, /ปิดอยู่/);
  const imp = p.c.importHubPayLines(next.id, 'VJ1,KPI_BONUS,500\nVJ1,SALARY,900', p.boss, IP, 't');
  assert.equal(imp.added, 1);
  assert.match(imp.skipped[0], /ปิดอยู่/);
});

test('groups are independent: removing VJ keeps HR; removing HR hides it inside payroll too', () => {
  const p = portal(); const s = seedPeriod(p, true);
  p.c.setHubRoles('Ops', ['HR'], p.boss, IP, 't');
  set(p, true, ['HR']);
  assert.equal(p.c.getBonusOverview('', p.vj1, IP).success, false);
  assert.equal(kinds(p.c.listHubRecords('payroll', {}, p.vj1, IP)).includes('KPI_BONUS'), false);
  assert.equal(p.c.getBonusOverview('', p.ops, IP).rows.length, 2);
  set(p, true, ['FINANCE', 'VJ']);
  assert.equal(p.c.getBonusOverview('', p.ops, IP).success, false);
  assert.equal(kinds(p.c.listHubRecords('payroll', { periodId: s.period.id }, p.ops, IP)).includes('KPI_BONUS'), false);
  assert.equal(p.c.getBonusOverview('', p.vj2, IP).totalMinor, 300000);
});

test('a named admin without payroll role sees approved periods of their teams, not payroll itself', () => {
  const p = portal(); const s = seedPeriod(p, false);
  set(p, true, [], ['Ops', 'Nobody']);
  assert.equal(p.c.getBonusOverview('', p.ops, IP).rows.length, 0, 'open period is not shown');
  ['REVIEW', 'APPROVE'].forEach((a) => p.c.actHubRecord(s.period.id, a, {}, p.boss, IP, 't'));
  assert.equal(p.c.getBonusOverview('', p.ops, IP).rows.length, 2);
  assert.equal(p.c.listHubRecords('payroll', {}, p.ops, IP).records.length, 0);
  p.c.readAdminPermissionPolicy_ = () => ({ custom: true, teams: ['Bravo'] });
  p.c.adminTeamAllowed_ = (policy, team) => policy.teams.includes(team);
  assert.deepEqual(Array.from(p.c.getBonusOverview('', p.ops, IP).rows, (r) => r.team), ['Bravo']);
});

test('approver who cannot see bonus lines cannot approve that period', () => {
  const p = portal(); const s = seedPeriod(p, false);
  p.c.setHubRoles('Ops', ['FINANCE'], p.boss, IP, 't');
  set(p, true, ['HR']);
  p.c.actHubRecord(s.period.id, 'REVIEW', {}, p.boss, IP, 't');
  assert.match(p.c.actHubRecord(s.period.id, 'APPROVE', {}, p.ops, IP, 't').message, /โบนัส/);
  set(p, true, ['FINANCE']);
  assert.equal(p.c.actHubRecord(s.period.id, 'APPROVE', {}, p.ops, IP, 't').success, true);
});

test('only Super Admin changes settings; bad input is refused; damaged settings fail closed', () => {
  const p = portal(); seedPeriod(p, true);
  const all = { enabled: true, groups: ['ADMIN', 'VJ'], admins: [] };
  assert.equal(p.c.setBonusAccess(all, p.ops, IP, 't').success, false);
  assert.equal(p.c.setBonusAccess(all, p.vj1, IP, 't').success, false);
  assert.equal(p.c.setBonusAccess({ enabled: 'yes', groups: [], admins: [] }, p.boss, IP, 't').success, false);
  set(p, true, ['VJ', 'HACK'], ['Nobody']);
  assert.deepEqual(Array.from(p.c.aceBonusReadConfig_().groups), ['VJ']);
  assert.equal(p.c.aceBonusReadConfig_().admins.length, 0);
  assert.ok(p.sim.sheets.Logs.rows.some((r) => r[3] === 'BONUS_ACCESS'));
  p.sim.props.set('ACE_BONUS_ACCESS_V1', '{broken');
  assert.equal(p.c.getBonusOverview('', p.vj1, IP).success, false);
});

test('payroll line without a note is titled with its category', () => {
  const p = portal();
  const lines = seedPeriod(p, false);
  assert.equal(lines.salary.title, 'SALARY');
});
