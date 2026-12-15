const test = require('node:test');
const assert = require('node:assert/strict');
const { createSim, seedPortal } = require('./helpers/gas-sim');
const IP = '1.1.1.1';

function portal() {
  const sim = createSim();
  seedPortal(sim);
  const c = sim.context;
  const admin = c.getAdminDashboardData('Boss', '9999', 'DECEMBER 2026', IP, 'test', '', 'desktop', true);
  assert.equal(admin.success, true, admin.message);
  return { c, token: admin.sessionToken };
}

test('client and app reports are aggregated into the admin performance report', () => {
  const { c, token } = portal();
  assert.equal(c.aceReportClientPerf('bad-token', { calls: { x: { n: 1, ms: 5 } } }).success, false);
  const ok = c.aceReportClientPerf(token, {
    platform: 'app',
    calls: { getAdminDashboardData: { n: 2, ms: 5000, max: 4000, err: 1, slow: 1 } },
    page: { load: 1200, heapMB: 80 },
    app: { startupMs: 3000, memoryMB: 400, cpuPercent: 5, version: '1.0.5' }
  });
  assert.equal(ok.success, true);
  c.aceRecordServerPerf_('ทดสอบ', 5000, false);
  const rep = c.getPerformanceReportForAdmin(token, IP);
  assert.equal(rep.success, true, rep.message);
  const call = rep.calls.find(r => r.name === 'getAdminDashboardData');
  assert.equal(call.count, 2);
  assert.equal(call.avgMs, 2500);
  assert.equal(call.errors, 1);
  assert.ok(rep.page.find(r => r.name === 'app:memoryMB'));
  assert.equal(rep.appVersions['1.0.5'], 1);
  assert.ok(rep.server.find(r => r.name === 'ทดสอบ' && r.slow === 1));
  assert.ok(rep.probes.length >= 3);
  assert.equal(c.clearPerformanceStatsForAdmin(token, IP).success, true);
  assert.equal(c.getPerformanceReportForAdmin(token, IP).calls.length, 0);
});
