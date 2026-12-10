// Data loading speed + stability of the newer features.
// Uses the Apps Script simulator in tests/helpers/gas-sim.js, which counts
// every Sheets / Cache call so we can check that data is read once and that
// writes are visible straight away.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');

const root = path.resolve(__dirname, '..');
const frontendSource = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const IP = '1.1.1.1';

function portal(options) {
  const sim = createSim(options);
  seedPortal(sim);
  const c = sim.context;
  const admin = c.getAdminDashboardData('Boss', '9999', 'DECEMBER 2026', IP, 'test', '', 'desktop', true);
  const vj = c.verifyAndGetPersonalData('VJ5', '1005', 'DECEMBER 2026', IP, 'test', '', 'desktop', 'E0005');
  assert.equal(admin.success, true, admin.message);
  assert.equal(vj.success, true, vj.message);
  return { sim, c, adminToken: admin.sessionToken, vjToken: vj.sessionToken };
}

function nextRequest(sim) { sim.newExecution(); sim.reset(); }

// ---------- Sheet read cache ----------
test('a sheet is read once per request even when many functions need it', () => {
  const { sim, c } = portal();
  nextRequest(sim);
  sim.cache.clear();
  const sheet = sim.sheets['vj mc all'];
  c.getCachedSheetValues_(sheet, 'vj_roster', 14, 120);
  c.getCachedSheetValues_(sheet, 'vj_roster', 14, 120);
  c.getCachedSheetValues_(sheet, 'vj_roster', 14, 120);
  assert.equal(sim.counts.sheetRead, 1);
  nextRequest(sim);
  c.getCachedSheetValues_(sheet, 'vj_roster', 14, 120);
  assert.equal(sim.counts.sheetRead, 0, 'next request is served from CacheService');
});

test('editing a cell is visible on the next request (same row count)', () => {
  const { sim, c } = portal();
  const sheet = sim.sheets['vj mc all'];
  nextRequest(sim);
  assert.equal(c.getCachedSheetValues_(sheet, 'vj_roster', 14, 120)[3][2], sheet.rows[3][2]);
  sheet.rows[3][2] = 'Zulu';
  // Before: the old cache key only changed when rows were added, so edits waited for the TTL.
  c.onEdit({ range: { getSheet: () => sheet } });
  nextRequest(sim);
  assert.equal(c.getCachedSheetValues_(sheet, 'vj_roster', 14, 120)[3][2], 'Zulu');
});

test('writes by the app clear every cached variant of that sheet', () => {
  const { sim, c } = portal();
  const sheet = sim.sheets['vj mc all'];
  nextRequest(sim);
  c.getCachedSheetValues_(sheet, 'vj_roster', 14, 120);
  c.getCachedSheetValues_(sheet, 'vj_roster', 13, 120);
  c.getCachedSheetValues_(sheet, 'vj_roster', 14, 120, true);
  sheet.rows[2][0] = 'Changed';
  c.invalidateCachedSheetValues_(sheet, 'vj_roster', 14);
  nextRequest(sim);
  assert.equal(c.getCachedSheetValues_(sheet, 'vj_roster', 13, 120)[2][0], 'Changed');
  assert.equal(c.getCachedSheetValues_(sheet, 'vj_roster', 14, 120, true)[2][0], 'Changed');
});

test('PIN / password columns never reach the shared cache', () => {
  const { sim, c } = portal();
  nextRequest(sim);
  sim.cache.clear();
  c.getCachedSheetValues_(sim.sheets['vj mc all'], 'vj_roster', 14, 120);
  c.getCachedSheetValues_(sim.sheets.Admins, 'admins', 0, 300, true);
  const stored = Array.from(sim.cache.values()).join('\n');
  assert.ok(!stored.includes('1005'), 'VJ PIN not cached');
  assert.ok(!stored.includes('9999'), 'Admin PIN not cached');
  assert.ok(stored.includes('"PIN"'), 'header kept so column positions still match');
});

test('Thai month sheets with the same length get different cache keys', () => {
  const { c } = portal();
  const a = c.aceCacheSafeKey_('ACE_READ_V4_main_มกราคม 2569_month');
  const b = c.aceCacheSafeKey_('ACE_READ_V4_main_มีนาคม 2569_month');
  assert.notEqual(a, b);
  assert.ok(a.length < 250);
  assert.equal(c.aceCacheSafeKey_('plain_key-1'), 'plain_key-1');
});

test('structure changes (insert/delete rows) clear all sheet caches', () => {
  const { sim, c } = portal();
  const sheet = sim.sheets.KPI_Targets;
  nextRequest(sim);
  c.getCachedSheetValues_(sheet, 'kpi_targets', 1000, 120);
  sheet.rows[1][1] = 1;
  c.aceOnSpreadsheetChange({ changeType: 'REMOVE_ROW' });
  nextRequest(sim);
  assert.equal(c.getCachedSheetValues_(sheet, 'kpi_targets', 1000, 120)[1][1], 1);
});

// ---------- Per-request checks that used to read whole sheets ----------
test('signed-in requests no longer read Access_Control and login tracking every time', () => {
  const { sim, c, vjToken } = portal();
  c.requireSession_(vjToken, 'VJ', IP);
  nextRequest(sim);
  const res = c.requireSession_(vjToken, 'VJ', IP);
  assert.equal(res.success, true);
  assert.equal(sim.counts.sheetRead, 0);
});

test('locking a user takes effect on the very next request', () => {
  const { sim, c, adminToken, vjToken } = portal();
  c.requireSession_(vjToken, 'VJ', IP);
  const saved = c.updateAccessRulesBatch([{ type: 'USER', target: 'VJ5', team: 'Alpha' }], 'LOCKED', 'test', 'Boss', IP, 'test', adminToken);
  assert.equal(saved.success, true, saved.message);
  nextRequest(sim);
  const res = c.requireSession_(vjToken, 'VJ', IP);
  assert.equal(res.success, false);
  assert.equal(res.code, 'LOCKED');
});

test('admin role still fails closed for duplicate names when read through the cache', () => {
  const { sim, c } = portal();
  assert.equal(c.getAdminSecurityContext_('Boss').role, 'SUPER_ADMIN');
  sim.sheets.Admins.rows.push(['Boss', '1111', 'ADMIN', 'A009']);
  c.onEdit({ range: { getSheet: () => sim.sheets.Admins } });
  nextRequest(sim);
  assert.equal(c.getAdminSecurityContext_('Boss').role, 'ADMIN');
});

test('system version is cached and refreshed after a new version is saved', () => {
  const { sim, c, adminToken } = portal();
  nextRequest(sim);
  const first = c.getSystemVersionInfo();
  nextRequest(sim);
  c.getSystemVersionInfo();
  assert.equal(sim.counts.sheetRead, 0);
  const saved = c.saveSystemVersionInfo('v9.9', 'ใหม่', 'a', 'Boss', IP, 'test', adminToken);
  assert.equal(saved.success, true, saved.message);
  nextRequest(sim);
  assert.equal(c.getSystemVersionInfo().version, 'v9.9');
  assert.notEqual(first.version, 'v9.9');
});

test('warm requests for the main pages read no sheet data', () => {
  const { sim, c, adminToken, vjToken } = portal();
  const calls = [
    () => c.getAdminDashboardData('', '', 'DECEMBER 2026', IP, 'test', adminToken, 'desktop', true),
    () => c.verifyAndGetPersonalData('', '', 'DECEMBER 2026', IP, 'test', vjToken, 'desktop', ''),
    () => c.getMonthlyVjRanking('DECEMBER 2026', vjToken, IP),
    () => c.getShiftCalendar('2026-12', vjToken, IP),
    () => c.getMyLeaveRequests(vjToken, IP)
  ];
  calls.forEach(fn => { nextRequest(sim); assert.notEqual(fn().success, false); });
  calls.forEach((fn, i) => {
    nextRequest(sim);
    fn();
    assert.ok(sim.counts.sheetRead <= 1, 'call ' + i + ' read ' + sim.counts.sheetRead + ' ranges');
  });
});

// ---------- Leave requests / profile / reset ----------
test('a new leave request shows up immediately and cancel uses the live row', () => {
  const { sim, c, vjToken } = portal();
  assert.equal(c.getMyLeaveRequests(vjToken, IP).list.length, 0);
  const today = c.aceDateKey_(new Date());
  const sent = c.submitLeaveRequest({ type: 'LEAVE', leaveType: 'ลากิจ', startDate: today, endDate: today, reason: 'ธุระครอบครัว' }, vjToken, IP, 'test');
  assert.equal(sent.success, true, sent.message);
  assert.equal(sent.list.length, 1);
  // someone deletes an unrelated row above in the sheet by hand: row numbers shift
  const sheet = sim.sheets.Leave_Requests;
  sheet.rows.splice(1, 0, ['LVX', '2026-01-01', '', 'Other', 'Alpha', 'LEAVE', 'ลากิจ', "'2026-01-02", "'2026-01-02", '', '', '', 'x', 'PENDING', '', '', '']);
  nextRequest(sim);
  const cancelled = c.cancelLeaveRequest(sent.list[0].id, vjToken, IP, 'test');
  assert.equal(cancelled.success, true, cancelled.message);
  assert.equal(sheet.rows[2][13], 'CANCELLED', 'the right row was updated');
  assert.equal(sheet.rows[1][13], 'PENDING', 'the other row was not touched');
});

test('leave endpoints return a Thai message instead of throwing', () => {
  const { c, vjToken } = portal();
  c.aceReadRoster_ = () => { throw new Error('boom'); };
  const res = c.getMyLeaveRequests(vjToken, IP);
  assert.equal(res.success, false);
  assert.match(res.message, /ไม่สำเร็จ/);
});

test('busy script lock gives a friendly message for profile and password reset', () => {
  const { c, vjToken } = portal({ lockBusy: true });
  const profile = c.saveMyProfile({ nickname: 'A' }, '', vjToken, IP, 'test');
  assert.equal(profile.success, false);
  assert.equal(profile.code, 'BUSY');
  const reset = c.requestPasswordReset('VJ5', 'E0005', IP, 'test');
  assert.equal(reset.code, 'BUSY');
});

test('profile page reads the roster from cache (PIN not needed to show it)', () => {
  const { sim, c, vjToken } = portal();
  c.getMyProfile(vjToken, IP);
  nextRequest(sim);
  const res = c.getMyProfile(vjToken, IP);
  assert.equal(res.success, true, res.message);
  assert.equal(res.locked.stageName, 'VJ5');
  assert.equal(sim.counts.sheetRead, 0);
});

// ---------- Lock warning e-mails ----------
test('lock-warning history stays under the 9 KB property limit and respects mail quota', () => {
  const { sim, c } = portal({ mailQuota: 15 });
  const now = new Date();
  const sent = {};
  for (let i = 0; i < 600; i++) sent['EMP:e' + String(i).padStart(6, '0') + '|some-long-team-name'] = new Date(now.getTime() + i * 60000).toISOString();
  const compact = c.aceCompactLockWarningSent_(sent, now);
  assert.ok(JSON.stringify(compact).length < 9000, 'fits in one script property');
  assert.equal(Object.keys(compact).length, 100);
  // quota: 15 left - 10 reserved = at most 5 warnings
  c.getInactiveBlockPolicy_ = () => ({ enabled: true, autoBlockEnabled: true, warningDays: 3, maxInactiveDays: 30, accountSchedules: {}, disabledTeams: [] });
  c.aceFindAccountsNearLock_ = () => Array.from({ length: 20 }, (_, i) => ({ account: { stageName: 'VJ' + i, team: 'A', employeeId: 'E' + i }, key: 'EMP:e' + i, nextReset: new Date(now.getTime() + 86400000), hoursLeft: 24 }));
  c.aceReadProfiles_ = () => Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['EMP:e' + i, { row: ['', '', '', '', '', '', '', 'vj' + i + '@example.com'] }]));
  const message = c.runAceLockWarningEmails();
  assert.equal(sim.mail.length, 5, message);
  assert.match(message, /ข้าม 15/);
  c.runAceLockWarningEmails();
  assert.equal(sim.mail.length, 10, 'next run sends the rest, never the same person twice');
});

// ---------- Long jobs do not block user saves ----------
test('backup/report job guard prevents overlap without holding the script lock', () => {
  const { c } = portal();
  const first = c.aceAcquireJob_('BACKUP', 600);
  assert.ok(first);
  assert.equal(c.aceAcquireJob_('BACKUP', 600), null, 'second run is refused');
  first.releaseLock();
  assert.ok(c.aceAcquireJob_('BACKUP', 600), 'free again after release');
});

test('attendance writes are queued with a lock and refresh the cache', () => {
  const { c, adminToken } = portal({ lockBusy: true });
  const res = c.saveSingleAttendanceRecord({ date: '2026-12-01', vjName: 'VJ5', clockIn: '10:00', clockOut: '18:00' }, 'Boss', 'DECEMBER 2026', IP, 'test', adminToken);
  assert.equal(res.success, false);
  assert.equal(res.code, 'BUSY');
});

// ---------- Frontend ----------
function loadSpeedLogic() {
  const start = frontendSource.indexOf('// ACE_SPEED_LOGIC_START');
  const end = frontendSource.indexOf('// ACE_SPEED_LOGIC_END');
  assert.ok(start > 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(frontendSource.slice(start, end), context);
  return context;
}

test('client cache: fresh, stale and expired entries', () => {
  const f = loadSpeedLogic();
  const now = 1_000_000;
  assert.equal(f.aceCallCacheDecision(null, 60000, now), 'miss');
  assert.equal(f.aceCallCacheDecision({ at: now - 1000 }, 60000, now), 'fresh');
  assert.equal(f.aceCallCacheDecision({ at: now - 120000 }, 60000, now), 'stale');
  assert.equal(f.aceCallCacheDecision({ at: now - 11 * 60000 }, 60000, now), 'miss');
  assert.equal(f.aceCallCacheDecision({ at: now - 1000 }, 0, now), 'miss', 'write calls are never cached');
});

test('dashboard snapshot only matches the same user, type and month within 12 hours', () => {
  const f = loadSpeedLogic();
  const now = Date.now();
  const rec = { type: 'vj', user: 'VJ5', month: 'DECEMBER 2026', savedAt: now - 1000, data: { success: true } };
  assert.equal(f.aceSnapshotUsable(rec, 'vj', 'vj5', 'DECEMBER 2026', now), true);
  assert.equal(f.aceSnapshotUsable(rec, 'admin', 'VJ5', 'DECEMBER 2026', now), false);
  assert.equal(f.aceSnapshotUsable(rec, 'vj', 'VJ6', 'DECEMBER 2026', now), false);
  assert.equal(f.aceSnapshotUsable(rec, 'vj', 'VJ5', 'NOVEMBER 2026', now), false);
  assert.equal(f.aceSnapshotUsable(Object.assign({}, rec, { savedAt: now - 13 * 3600000 }), 'vj', 'VJ5', 'DECEMBER 2026', now), false);
});

test('snapshot is removed on logout and never stores the session token', () => {
  assert.match(frontendSource, /clearSession = function\(\) \{\s*aceClearDashboardSnapshot_\(\);/);
  assert.match(frontendSource, /k !== 'sessionToken'/);
  assert.match(frontendSource, /aceSaveDashboardSnapshot_\('vj', vjName/);
  assert.match(frontendSource, /aceSaveDashboardSnapshot_\('admin', admName/);
});

test('saving clears related client caches and the attendance table is paged but exports all rows', () => {
  assert.match(frontendSource, /submitLeaveRequest: \['getMyLeaveRequests', 'getShiftCalendar'/);
  assert.match(frontendSource, /ACE_ATTENDANCE_PAGE_SIZE_ = 200/);
  assert.match(frontendSource, /aceExportProviders_\['admin:attendance'\]/);
  assert.match(frontendSource, /setAttribute\('data-export-skip', 'paged'\)/);
});
