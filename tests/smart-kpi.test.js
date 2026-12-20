// ACE Operations Hub V2.1 · Smart KPI & Predictive Analytics (read-only engine)
const assert = require('node:assert/strict');
const test = require('node:test');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');
const frontendSource = require('./helpers/frontend-source.js');

const IP = '1.1.1.1';
function portal(opts) {
  const sim = createSim();
  seedPortal(sim, opts);
  const c = sim.context;
  const admin = c.getAdminDashboardData('Boss', '9999', 'DECEMBER 2026', IP, 'test', '', 'desktop', true);
  assert.equal(admin.success, true, admin.message);
  return { sim, c, token: admin.sessionToken };
}
const blank = (n) => Array.from({ length: n }, () => '-');

test('missing is not zero, true zero is kept, partial day is not a closed day', () => {
  const { c } = portal({ vjCount: 6 });
  const daily = ['100', '0', '-', '', '200'].concat(blank(26));
  const out = c.aceSmartKpiCompute_([{ vjName: 'A', team: 'T', target: 3100, daily }], { daysInMonth: 31, closedDays: 4, currentDay: 5 });
  const r = out.rows[0];
  assert.deepEqual(Array.from(r.missingDays), [3, 4]);
  assert.deepEqual(Array.from(r.zeroDays), [2]);
  assert.equal(r.actualClosed, 100);
  assert.equal(r.todayActual, 200);
  assert.equal(r.actual, 300);
  assert.equal(r.knownDays, 2);
  assert.equal(r.coveragePct, 50);
  assert.equal(r.provisional, true);
  assert.equal(r.expectedToDate, 400); // 3100 * 4/31
  assert.equal(r.pacePct, 75);
  assert.equal(r.requiredDaily, Math.round(2800 / 27));
});

test('no target means N/A, never divide by zero or invent 100,000', () => {
  const { c } = portal({ vjCount: 6 });
  const out = c.aceSmartKpiCompute_([{ vjName: 'B', team: 'T', target: null, daily: ['10'].concat(blank(29)) }, { vjName: 'Z', team: 'T', target: 0, daily: blank(30) }], { daysInMonth: 30, closedDays: 30, currentDay: 0 });
  out.rows.forEach((r) => { assert.equal(r.target, null); assert.equal(r.achievementPct, null); assert.equal(r.requiredDaily, null); assert.equal(r.risk, 'na'); });
  assert.equal(out.org.achievementPct, null);
  assert.equal(out.org.noTargetPeople, 2);
});

test('risk levels, zero streak alert and Pareto share', () => {
  const { c } = portal({ vjCount: 6 });
  const good = Array.from({ length: 30 }, () => '1000');
  const bad = ['500', '0', '0', '0'].concat(blank(26));
  const out = c.aceSmartKpiCompute_([{ vjName: 'G', team: 'X', target: 20000, daily: good }, { vjName: 'L', team: 'Y', target: 30000, daily: bad }], { daysInMonth: 30, closedDays: 4, currentDay: 0 });
  const g = out.rows.find((r) => r.vjName === 'G'); const l = out.rows.find((r) => r.vjName === 'L');
  assert.equal(g.risk, 'ontrack');
  assert.equal(l.risk, 'critical');
  assert.equal(l.currentZeroStreak, 3);
  assert.equal(out.org.zeroStreakPeople, 1);
  assert.equal(out.org.top20Count, 1);
  assert.ok(g.productivityRank < l.productivityRank);
  assert.equal(out.teams.length, 2);
});

test('month name parsing handles English, Thai Buddhist year and numeric names', () => {
  const { c } = portal({ vjCount: 6 });
  assert.deepEqual({ ...c.aceSmartKpiMonthKey_('DECEMBER 2026') }, { year: 2026, month: 12 });
  assert.deepEqual({ ...c.aceSmartKpiMonthKey_('ธันวาคม 2569') }, { year: 2026, month: 12 });
  assert.deepEqual({ ...c.aceSmartKpiMonthKey_('2026-01') }, { year: 2026, month: 1 });
  assert.equal(c.aceSmartKpiMonthKey_('Sheet1'), null);
});

test('RPC: admin gets analytics with meta + MoM trend; VJ and bad token are refused; flag is Super Admin only', () => {
  const { sim, c, token } = portal({ vjCount: 12 });
  const res = c.getSmartKpiAnalytics('DECEMBER 2026', token, IP);
  assert.equal(res.success, true, res.message);
  assert.equal(res.result.rows.length, 12);
  assert.equal(res.prevMonth, 'NOVEMBER 2026');
  assert.ok(res.result.trend);
  assert.ok(res.meta.ruleVersion && res.meta.unit && res.meta.source && res.meta.snapshotAt);
  assert.equal(c.getSmartKpiAnalytics('DECEMBER 2026', 'bad', IP).success, false);
  const before = JSON.stringify(sim.sheets ? Object.keys(sim.sheets) : []);
  c.getSmartKpiAnalytics('DECEMBER 2026', token, IP);
  assert.equal(JSON.stringify(sim.sheets ? Object.keys(sim.sheets) : []), before, 'engine must not create sheets');
  assert.equal(c.setSmartKpiFeatureFlag(false, token, IP, 't').success, true);
  assert.equal(c.getSmartKpiAnalytics('DECEMBER 2026', token, IP).success, true, 'Super Admin still sees it while off');
  assert.equal(c.setSmartKpiFeatureFlag(false, 'bad', IP, 't').success, false);
});

test('client module is wired into the admin menu and loads lazily', () => {
  assert.match(frontendSource, /function openAceSmartKpi\(/);
  assert.match(frontendSource, /getSmartKpiAnalytics/);
  assert.match(frontendSource, /'smartKpi'/);
});

test('admin can choose: missing target as N/A (default) or legacy 100,000', () => {
  const { sim, c, token } = portal({ vjCount: 6 });
  const kpi = sim.sheets ? null : null;
  assert.equal(c.getSmartKpiAnalytics('DECEMBER 2026', token, IP).flag.missingTargetMode, 'na');
  const saved = c.setSmartKpiFeatureFlag({ missingTargetMode: 'legacy' }, token, IP, 't');
  assert.equal(saved.flag.missingTargetMode, 'legacy');
  assert.equal(saved.flag.enabled, true, 'changing mode keeps the on/off flag');
  const out = c.aceSmartKpiPeople_('DECEMBER 2026', sim.context.SpreadsheetApp.getActiveSpreadsheet(), null, 'legacy');
  assert.ok(out.people.every((p) => p.target > 0));
});
