// Daily minimum score (red/green) and activities unlocked when a VJ reaches it.
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');
const frontendSource = require('./helpers/frontend-source.js');

const IP = '1.1.1.1';
function portal() {
  const sim = createSim();
  seedPortal(sim);
  const c = sim.context;
  const admin = c.getAdminDashboardData('Boss', '9999', 'DECEMBER 2026', IP, 'test', '', 'desktop', true);
  assert.equal(admin.success, true, admin.message);
  return { c, token: admin.sessionToken };
}

test('admin saves the daily minimum and activities; invalid input is refused', () => {
  const { c, token } = portal();
  assert.equal(c.getDailyTargetSettings(token, IP).minDaily, 0);
  assert.equal(c.saveDailyTargetSettings({ minDaily: -5 }, token, IP, 't').success, false);
  assert.equal(c.saveDailyTargetSettings({ minDaily: 1000, activities: [{ title: '', detail: 'x' }] }, token, IP, 't').success, false);
  const res = c.saveDailyTargetSettings({ minDaily: '1,000', activities: [{ title: 'Bonus', detail: 'Free lunch', target: '' }, { title: 'Big', target: 5000 }, { title: '', detail: '' }] }, token, IP, 't');
  assert.equal(res.success, true, res.message);
  const got = c.getDailyTargetSettings(token, IP);
  assert.equal(got.minDaily, 1000);
  assert.equal(got.activities.length, 2);
  assert.equal(got.activities[1].target, 5000);
  assert.ok(got.activities[0].id);
});

test('without a valid session nothing is returned or saved', () => {
  const { c } = portal();
  assert.equal(c.getDailyTargetSettings('bad', IP).success, false);
  assert.equal(c.saveDailyTargetSettings({ minDaily: 1 }, 'bad', IP, 't').success, false);
});

test('status and summary: below is red, met is green, activities unlock on the latest day', () => {
  const start = frontendSource.indexOf('// ACE_DAILY_TARGET_PURE_START');
  const end = frontendSource.indexOf('// ACE_DAILY_TARGET_PURE_END');
  assert.ok(start > 0 && end > start);
  const ctx = {}; vm.createContext(ctx); vm.runInContext(frontendSource.slice(start, end), ctx);
  assert.equal(ctx.aceDailyTargetStatus(500, 0), 'none');
  assert.equal(ctx.aceDailyTargetStatus('-', 1000), 'none');
  assert.equal(ctx.aceDailyTargetStatus(999, 1000), 'below');
  assert.equal(ctx.aceDailyTargetStatus('1,000', 1000), 'met');
  const s = ctx.aceDailyTargetSummary([1200, '-', 800, 3000], { minDaily: 1000, activities: [{ id: 'a', title: 'A', target: 0 }, { id: 'b', title: 'B', target: 5000 }] });
  assert.equal(s.lastDay, 4);
  assert.equal(s.lastAmount, 3000);
  assert.equal(s.metDays, 2);
  assert.equal(s.belowDays, 2);
  assert.equal(s.todayStatus, 'met');
  assert.equal(s.activities[0].unlocked, true);
  assert.equal(s.activities[1].unlocked, false);
  assert.equal(s.activities[1].remaining, 2000);
});
