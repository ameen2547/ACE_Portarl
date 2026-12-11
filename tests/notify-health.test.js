// Round 2 of speed work + the notification bell, self PIN change and the
// system health page. Uses the Apps Script simulator (tests/helpers/gas-sim.js).
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');
const frontendSource = require('./helpers/frontend-source.js');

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
function dayKey(offset) { const d = new Date(Date.now() + offset * 86400000); return d.toISOString().slice(0, 10); }

// ---------- Speed ----------
test('warm dashboard reuses sheet objects, sizes and settings within a request', () => {
  const { sim, c, vjToken } = portal();
  const open = () => c.verifyAndGetPersonalData('', '', 'DECEMBER 2026', IP, 'test', vjToken, 'desktop', '');
  nextRequest(sim); open();
  nextRequest(sim); open();
  const warm = sim.snapshot();
  assert.equal(warm.sheetRead, 0);
  assert.ok(warm.sheetMeta <= 14, 'sheet lookups on a warm dashboard: ' + warm.sheetMeta);
  assert.ok(warm.propsCall <= 3, 'settings reads on a warm dashboard: ' + warm.propsCall);
});

test('a missing sheet is remembered, and creating it is seen straight away', () => {
  const { sim, c } = portal();
  nextRequest(sim);
  const ss = sim.spreadsheet;
  assert.equal(c.aceSheetByName_(ss, 'Brand_New'), null);
  nextRequest(sim);
  assert.equal(c.aceSheetByName_(ss, 'Brand_New'), null);
  assert.equal(sim.counts.sheetMeta, 0, 'remembered "not found" across requests');
  const created = c.aceInsertSheet_(ss, 'Brand_New');
  assert.equal(c.aceSheetByName_(ss, 'Brand_New'), created);
  nextRequest(sim);
  assert.ok(c.aceSheetByName_(ss, 'Brand_New'));
});

test('added rows are visible after a system write or a manual edit', () => {
  const { sim, c } = portal();
  const sheet = sim.sheets['vj mc all'];
  nextRequest(sim);
  const before = c.getCachedSheetValues_(sheet, 'vj_roster', 14, 120).length;
  sheet.rows.push(['Full X', 'VJX', 'Alpha', 'VJ', '', '10:00-18:00', '', '', '', '1', '', '', 'ทำงานอยู่', 'E9999']);
  c.onEdit({ range: { getSheet: () => sheet } });
  nextRequest(sim);
  assert.equal(c.getCachedSheetValues_(sheet, 'vj_roster', 14, 120).length, before + 1);
  sheet.rows.push(['Full Y', 'VJY', 'Alpha', 'VJ', '', '10:00-18:00', '', '', '', '1', '', '', 'ทำงานอยู่', 'E9998']);
  c.aceTouchSheet_(sheet);
  nextRequest(sim);
  assert.equal(c.getCachedSheetValues_(sheet, 'vj_roster', 14, 120).length, before + 2);
});

test('saved settings are read back in the same request', () => {
  const { sim, c, adminToken } = portal();
  nextRequest(sim);
  assert.equal(c.getSessionPolicy_().desktopMinutes, 20);
  const saved = c.saveSessionPolicyForAdmin(45, 360, adminToken, IP, 'test');
  assert.equal(saved.success, true, saved.message);
  assert.equal(c.getSessionPolicy_().desktopMinutes, 45);
});

// ---------- Notifications ----------
test('VJ and admin notifications follow a leave request from pending to approved', () => {
  const { sim, c, adminToken, vjToken } = portal();
  nextRequest(sim);
  const sent = c.submitLeaveRequest({ type: 'LEAVE', leaveType: 'ลากิจ', startDate: dayKey(3), endDate: dayKey(3), reason: 'ธุระที่บ้าน' }, vjToken, IP, 'test');
  assert.equal(sent.success, true, sent.message);
  nextRequest(sim);
  const adminBell = c.getMyNotifications(adminToken, IP);
  assert.equal(adminBell.success, true, adminBell.message);
  const pending = adminBell.items.find(i => i.id.indexOf('pending:') === 0);
  assert.ok(pending, JSON.stringify(adminBell.items));
  assert.equal(pending.view, 'leaveRequests');
  assert.ok(adminBell.items.some(i => i.view === 'systemTools:health'), 'super admin sees missing triggers');
  const requestId = c.getMyLeaveRequests(vjToken, IP).list[0].id;
  nextRequest(sim);
  assert.equal(c.reviewLeaveRequest(requestId, 'APPROVE', '', adminToken, IP, 'test').success, true);
  nextRequest(sim);
  const vjBell = c.getMyNotifications(vjToken, IP);
  assert.equal(vjBell.success, true, vjBell.message);
  const approved = vjBell.items.find(i => i.id === 'leave:' + requestId + ':APPROVED');
  assert.ok(approved, JSON.stringify(vjBell.items));
  assert.equal(approved.view, 'leave');
  nextRequest(sim);
  assert.equal(c.getMyNotifications(adminToken, IP).items.some(i => i.id.indexOf('pending:') === 0), false);
});

test('VJ notification builder: shift changes ahead, unread announcements and lock warning', () => {
  const { c } = portal();
  const now = new Date('2026-12-10T03:00:00Z');
  const items = c.aceBuildVjNotifications_({
    me: { stageName: 'VJ5' },
    leaves: [{ id: 'LV1', stageName: 'VJ9', type: 'SWAP', swapWith: 'VJ5', status: 'APPROVED', reviewedAt: '2026-12-09 10:00:00', startDate: '2026-12-12', ownShift: '18:00-02:00' }],
    announcements: [{ id: 'A1', title: 'ประชุม', content: 'บ่ายนี้', timestamp: '2026-12-09 09:00:00', isRead: false }, { id: 'A2', title: 'เก่า', isRead: true }],
    overrides: [{ date: '2026-12-11', stageName: 'VJ5', shift: 'OFF', note: '' }, { date: '2027-02-01', stageName: 'VJ5', shift: '10:00', note: '' }, { date: '2026-12-11', stageName: 'VJ7', shift: 'OFF' }],
    nearLock: { hoursLeft: 20 },
    now
  });
  const ids = Array.from(items, i => i.id).sort();
  assert.deepEqual(ids, ['ann:A1', 'lock:2026-12-10', 'shift:2026-12-11:OFF', 'swap:LV1']);
});

// ---------- Self PIN change ----------
test('VJ can change their own PIN with the current one, and only then', () => {
  const { sim, c, vjToken } = portal();
  nextRequest(sim);
  const wrong = c.changeMyPin('0000', 'abcd12', 'abcd12', vjToken, IP, 'test');
  assert.equal(wrong.success, false);
  assert.equal(wrong.code, 'WRONG_PIN');
  assert.equal(c.changeMyPin('1005', 'ab', 'ab', vjToken, IP, 'test').success, false, 'too short');
  assert.equal(c.changeMyPin('1005', 'abcd12', 'abcd13', vjToken, IP, 'test').success, false, 'confirm mismatch');
  assert.equal(c.changeMyPin('1005', '1005', '1005', vjToken, IP, 'test').success, false, 'same as old');
  nextRequest(sim);
  const ok = c.changeMyPin('1005', 'abcd12', 'abcd12', vjToken, IP, 'test');
  assert.equal(ok.success, true, ok.message);
  assert.equal(sim.sheets['vj mc all'].rows[5][9], 'abcd12');
  nextRequest(sim);
  assert.equal(c.verifyAndGetPersonalData('VJ5', '1005', 'DECEMBER 2026', IP, 'test', '', 'desktop', 'E0005').success, false, 'old PIN no longer works');
  nextRequest(sim);
  assert.equal(c.verifyAndGetPersonalData('VJ5', 'abcd12', 'DECEMBER 2026', IP, 'test', '', 'desktop', 'E0005').success, true, 'new PIN works');
});

test('PIN change needs a VJ session', () => {
  const { c, adminToken } = portal();
  assert.equal(c.changeMyPin('9999', 'abcd12', 'abcd12', adminToken, IP, 'test').success, false);
  assert.equal(c.changeMyPin('1005', 'abcd12', 'abcd12', 'bad-token', IP, 'test').success, false);
});

// ---------- System health ----------
test('system health is Super Admin only and lists missing triggers', () => {
  const { sim, c, adminToken } = portal();
  const ops = c.getAdminDashboardData('Ops', '8888', 'DECEMBER 2026', IP, 'test', '', 'desktop', true);
  assert.equal(ops.success, true, ops.message);
  assert.equal(c.getSystemHealthForAdmin(ops.sessionToken, IP).success, false);
  nextRequest(sim);
  const health = c.getSystemHealthForAdmin(adminToken, IP);
  assert.equal(health.success, true, health.message);
  const onChange = health.checks.find(x => x.label.indexOf('onChange') >= 0);
  assert.equal(onChange.status, 'error');
  assert.ok(health.largestSheets.length > 0);
  assert.ok(health.summary.ok > 0);
});

// ---------- Frontend pure logic ----------
function loadNotifyLogic() {
  const start = frontendSource.indexOf('// ACE_NOTIFY_PURE_START');
  const end = frontendSource.indexOf('// ACE_NOTIFY_PURE_END');
  assert.ok(start > 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(frontendSource.slice(start, end), context);
  return context;
}

test('client: only read-only calls retry, and only on temporary errors', () => {
  const f = loadNotifyLogic();
  assert.equal(f.aceCallIsReadOnly('getMyProfile'), true);
  assert.equal(f.aceCallIsReadOnly('checkPasswordResetToken'), true);
  assert.equal(f.aceCallIsReadOnly('saveMyProfile'), false);
  assert.equal(f.aceCallIsReadOnly('changeMyPin'), false);
  assert.equal(f.aceIsTransientError('Exception: reading from storage DEADLINE_EXCEEDED'), true);
  assert.equal(f.aceIsTransientError('NetworkError: Connection failure due to HTTP 0'), true);
  assert.equal(f.aceIsTransientError('ไม่มีสิทธิ์เข้าถึง'), false);
});

test('client: unread notifications and the remembered read list', () => {
  const f = loadNotifyLogic();
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(f.aceUnreadNotifications(items, ['b']).map(i => i.id), ['a', 'c']);
  const merged = f.aceMergeSeenIds(['x', 'y'], ['y', 'z']);
  assert.deepEqual(Array.from(merged), ['y', 'z', 'x']);
  const many = f.aceMergeSeenIds(Array.from({ length: 400 }, (_, i) => 'old' + i), ['new']);
  assert.equal(many.length, 300);
  assert.equal(many[0], 'new');
});

test('client: new PIN check matches the server rules', () => {
  const f = loadNotifyLogic();
  const { c } = portal();
  ['abc', 'abcd', 'ab cd', '=1234', 'x'.repeat(33), 'good1234'].forEach(pin => {
    assert.equal(f.aceCheckNewPin(pin, pin) === '', c.aceValidateNewPin_(pin, pin) === '', pin);
  });
  assert.notEqual(f.aceCheckNewPin('abcd', 'abce'), '');
});

test('notification bell, PIN form and health panel are in the page', () => {
  ['id="aceNotifyWrap"', 'id="aceNotifyBadge"', 'id="vjPinCurrent"', 'onsubmit="event.preventDefault(); submitAceChangePin();"', 'data-systool-tab="health"', 'id="sysToolPanelHealth"'].forEach(marker => {
    assert.ok(frontendSource.includes(marker), marker);
  });
});

// ---------- Round 3: first load ----------
test('reference sheets are read once per request whatever columns each caller asks for', () => {
  const { sim, c } = portal();
  sim.cache.clear(); nextRequest(sim);
  const sheet = sim.sheets['vj mc all'];
  const a = c.getCachedSheetValues_(sheet, 'vj_roster', 14, 120);
  const b = c.getCachedSheetValues_(sheet, 'vj_roster', 13, 120);
  const full = c.getCachedSheetValues_(sheet, 'vj_roster_full', 0, 120);
  assert.equal(sim.counts.sheetRead, 1);
  assert.equal(sim.counts.sheetMeta, 0, 'size comes with the data range read');
  assert.equal(a[1].length, 14);
  assert.equal(b[1].length, 13);
  assert.equal(full[1].length, 14);
  assert.equal(b[1][9], '', 'PIN column is never served from the cache');
  b[1][0] = 'changed by caller';
  assert.notEqual(c.getCachedSheetValues_(sheet, 'vj_roster', 14, 120)[1][0], 'changed by caller', 'callers get their own copy');
});

test('an empty reference sheet gives no rows', () => {
  const { sim, c } = portal();
  const empty = sim.addSheet('Shift_Calendar', []);
  nextRequest(sim);
  assert.deepEqual(Array.from(c.getCachedSheetValues_(empty, 'shift_calendar', 4, 300)), []);
});

test('login page warm-up fills the cache so the first login skips most sheet reads', () => {
  const { sim, c } = portal();
  sim.cache.forEach((v, k) => { if (k.indexOf('ACE_SESSION_') !== 0) sim.cache.delete(k); });
  nextRequest(sim);
  assert.equal(c.warmPortalCache('DECEMBER 2026'), undefined, 'returns nothing to the browser');
  nextRequest(sim);
  c.warmPortalCache('DECEMBER 2026');
  assert.equal(sim.counts.sheetRead, 0, 'second warm-up within a minute does nothing');
  nextRequest(sim);
  const login = c.verifyAndGetPersonalData('VJ5', '1005', 'DECEMBER 2026', IP, 'test', '', 'desktop', 'E0005');
  assert.equal(login.success, true, login.message);
  assert.ok(sim.counts.sheetRead <= 3, 'reads after warm-up: ' + sim.counts.sheetRead);
  nextRequest(sim);
  c.warmPortalCache('=IMPORTRANGE("x")');
});
