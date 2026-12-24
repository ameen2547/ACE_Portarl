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
  // 4 since v100: the active legal document version is read once per request.
  assert.ok(warm.propsCall <= 4, 'settings reads on a warm dashboard: ' + warm.propsCall);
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

// ---------- Password changes stay with admins ----------
test('VJs cannot change their own password from the portal', () => {
  const { c } = portal();
  assert.equal(typeof c.changeMyPin, 'undefined');
  assert.ok(!frontendSource.includes('submitAceChangePin'));
  assert.ok(!frontendSource.includes('id="vjPinCurrent"'));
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

test('notification bell and health panel are in the page', () => {
  ['id="aceNotifyWrap"', 'id="aceNotifyBadge"', 'data-systool-tab="health"', 'id="sysToolPanelHealth"'].forEach(marker => {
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

test('profile edits only change email and bio; name, phone, LINE and picture stay as they were', () => {
  const { sim, c, vjToken } = portal();
  sim.addSheet('VJ_Profiles', [c.ACE_PROFILE_HEADERS_.slice(), ['', 'E0005', 'VJ5', 'Echo', 'Nick', 'Full Name', '0811111111', '', 'line.id', 'https://img.example/a.png', '', '']]);
  sim.sheets.VJ_Profiles.rows[1][0] = c.aceProfileKey_('E0005', 'VJ5', sim.sheets['vj mc all'].rows[5][2]);
  nextRequest(sim);
  const res = c.saveMyProfile({ nickname: 'Hacked', phone: '0999999999', avatarUrl: 'https://evil.example/x.png', bio: 'สวัสดี' }, '', vjToken, IP, 'test');
  assert.equal(res.success, true, res.message);
  const row = sim.sheets.VJ_Profiles.rows[1];
  assert.deepEqual([row[4], row[6], row[8], row[9], row[10]], ['Nick', '0811111111', 'line.id', 'https://img.example/a.png', 'สวัสดี']);
  ['vjProfileNickname', 'vjProfileDisplayName', 'vjProfilePhone', 'vjProfileLineId', 'vjProfileAvatarUrl'].forEach(id => assert.ok(!frontendSource.includes('id="' + id + '"'), id));
});

test('shift swap requests are closed; background stats calls go through a quiet queue', () => {
  const { c, vjToken } = portal();
  const res = c.submitLeaveRequest({ type: 'SWAP', startDate: dayKey(3), swapWith: 'VJ6', reason: 'x' }, vjToken, IP, 'test');
  assert.equal(res.success, false);
  assert.match(res.message, /ปิดการขอสลับกะ/);
  assert.ok(!/value="SWAP"/.test(frontendSource), 'no swap radio in the leave form');
  assert.match(frontendSource, /function aceBgCall_\(/);
  assert.match(frontendSource, /aceBgCall_\('recordInterfaceActivity'/);
});

test('ranking list is split into pages of 20 with first, last and nearby page numbers', () => {
  const box = {};
  vm.runInNewContext(frontendSource.match(/function aceRankPageList_\([\s\S]*?\n    }\n/)[0] + ';this.f=aceRankPageList_;', box);
  assert.deepEqual(Array.from(box.f(0, 1)), [0]);
  assert.deepEqual(Array.from(box.f(0, 3)), [0, 1, 2]);
  assert.deepEqual(Array.from(box.f(5, 10)), [0, -1, 4, 5, 6, -1, 9]);
  assert.match(frontendSource, /ACE_RANK_PAGE_SIZE_ = 20/);
});

// ---------- Calendar holidays and reminders ----------
test('admins add holidays and timed reminders; VJs see their team and all-team items in the calendar and bell', () => {
  const { sim, c, adminToken, vjToken } = portal();
  const d1 = dayKey(1), month = d1.slice(0, 7);
  nextRequest(sim);
  assert.equal(c.saveCalendarEvent({ type: 'HOLIDAY', title: 'x', date: d1 }, '', vjToken, IP, 'test').success, false, 'VJs cannot add');
  assert.match(c.saveCalendarEvent({ type: 'EVENT', title: '', date: d1 }, adminToken, IP, 'test').message, /ชื่อรายการ/);
  assert.match(c.saveCalendarEvent({ type: 'HOLIDAY', title: 'x', date: d1, endDate: dayKey(-1) }, adminToken, IP, 'test').message, /วันสิ้นสุด/);
  const h = c.saveCalendarEvent({ type: 'HOLIDAY', title: 'วันหยุดบริษัท', date: d1, time: '09:00' }, adminToken, IP, 'test');
  assert.equal(h.success, true, h.message);
  assert.equal(c.saveCalendarEvent({ type: 'EVENT', title: 'ประชุมทีม', date: d1, time: '14:30', team: 'Foxtrot', detail: 'ห้อง 2' }, adminToken, IP, 'test').success, true);
  assert.equal(c.saveCalendarEvent({ type: 'EVENT', title: 'ของทีมอื่น', date: d1, time: '10:00', team: 'Alpha' }, adminToken, IP, 'test').success, true);
  nextRequest(sim);
  const cal = c.getShiftCalendar(month, vjToken, IP);
  assert.equal(cal.success, true, cal.message);
  assert.deepEqual(Array.from(cal.events.map(e => e.title)), ['วันหยุดบริษัท', 'ประชุมทีม']);
  assert.equal(cal.events[0].time, '', 'holidays are all-day');
  assert.equal(cal.events[1].time, '14:30');
  assert.equal(cal.canManageEvents, false);
  const adminCal = c.getShiftCalendar(month, adminToken, IP);
  assert.equal(adminCal.events.length, 3);
  assert.equal(adminCal.canManageEvents, true);
  const bell = c.getMyNotifications(vjToken, IP);
  const eventItems = bell.items.filter(i => i.id.indexOf('event:') === 0);
  assert.equal(eventItems.length, 2);
  assert.ok(eventItems.some(i => /ประชุมทีม/.test(i.title) && /14:30/.test(i.body) && i.event.time === '14:30'));
  // edit then delete
  const edited = c.saveCalendarEvent({ id: h.id, type: 'HOLIDAY', title: 'หยุดยาว', date: d1, endDate: dayKey(3) }, adminToken, IP, 'test');
  assert.equal(edited.success, true, edited.message);
  nextRequest(sim);
  const after = c.getShiftCalendar(month, vjToken, IP).events.filter(e => e.id === h.id)[0];
  assert.equal(after.title, 'หยุดยาว');
  assert.equal(after.endDate, dayKey(3));
  assert.equal(c.deleteCalendarEvent(h.id, adminToken, IP, 'test').success, true);
  nextRequest(sim);
  assert.equal(c.getShiftCalendar(month, adminToken, IP).events.filter(e => e.id === h.id).length, 0);
  assert.equal(c.deleteCalendarEvent(h.id, adminToken, IP, 'test').success, false);
});

test('calendar page shows holidays in day cells, admin form, and reminder timing', () => {
  const box = { };
  vm.runInNewContext(frontendSource.match(/function aceEventsOnDay\([\s\S]*?\n    }\n/)[0] + frontendSource.match(/function aceEventReminderMs_\([\s\S]*?\n    }\n/)[0] + ';this.on=aceEventsOnDay;this.ms=aceEventReminderMs_;', box);
  const events = [{ date: '2026-12-24', endDate: '2026-12-26', team: '' }, { date: '2026-12-25', endDate: '2026-12-25', team: 'Alpha' }];
  assert.equal(box.on(events, '2026-12-25', '').length, 2);
  assert.equal(box.on(events, '2026-12-25', 'Bravo').length, 1);
  assert.equal(box.on(events, '2026-12-27', '').length, 0);
  const now = Date.UTC(2026, 11, 25, 2, 0); // 09:00 Bangkok
  assert.equal(box.ms({ date: '2026-12-25', time: '09:30' }, now), 30 * 60000);
  assert.equal(box.ms({ date: '2026-12-25', time: '08:00' }, now), -1, 'past reminders do not fire');
  assert.equal(box.ms({ date: '2026-12-25', time: '' }, now), -1);
  assert.match(frontendSource, /เพิ่มวันหยุด \/ การแจ้งเตือน/);
  assert.match(frontendSource, /aceScheduleEventReminders_\(aceNotify_\.items/);
});

// ---------- Management report ----------
test('management report: monthly and daily totals, team share, team filter, file names', () => {
  const src = ['aceMgmtNum_', 'aceMgmtLastDataDay', 'aceMgmtBuildReport', 'aceMgmtFileName', 'aceMgmtEsc_', 'aceMgmtFmt_', 'aceMgmtReportHtml']
    .map(n => frontendSource.match(new RegExp('function ' + n + '\\([\\s\\S]*?\\n    }\\n'))[0]).join('\n');
  const box = {};
  vm.runInNewContext("var ACE_MGMT_LOGO_URL_ = 'logo.png';" + src + ';this.build=aceMgmtBuildReport;this.file=aceMgmtFileName;this.html=aceMgmtReportHtml;', box);
  const day = (vals) => vals.concat(Array(31 - vals.length).fill('-'));
  const list = [
    { vjName: 'A', team: 'T1', tiktokId: '@a', targetDiamond: 1000, currentDiamond: '600', dailyEarnings: day(['100', '-', '500']) },
    { vjName: 'B', team: 'T2', tiktokId: 'b', targetDiamond: 1000, currentDiamond: 300, dailyEarnings: day(['300', '-', '-']) },
    { vjName: 'C<script>', team: 'T1', tiktokId: '', targetDiamond: 0, currentDiamond: 0, dailyEarnings: day(['-', '-', '1,000']) }
  ];
  const m = box.build(list, { month: 'DECEMBER 2026', by: 'Meen', printedAt: 'x' });
  assert.equal(m.total, 1900, 'falls back to daily sum when the month column is empty');
  assert.equal(m.lastDataDay, 3);
  assert.deepEqual(Array.from(m.teams.map(t => [t.team, t.total, t.count])), [['T1', 1600, 2], ['T2', 300, 1]]);
  assert.equal(m.rows[0].name, 'C<script>');
  assert.equal(m.rows[1].liveDays, 2);
  assert.equal(m.rows[1].percent, 60);
  assert.equal(m.cards[1].text, 'T1');
  assert.equal(m.cards[3].value, Math.round(1900 / 3));
  const d = box.build(list, { period: 'daily', day: 3, team: 'T1', month: 'DECEMBER 2026' });
  assert.equal(d.total, 1500);
  assert.deepEqual(Array.from(d.rows.map(r => [r.name, r.amount, r.cumulative])), [['C<script>', 1000, 1000], ['A', 500, 600]]);
  assert.equal(d.teams.length, 1);
  assert.equal(d.cards[1].text, '#1 จาก 2 ทีม');
  assert.equal(box.file(d, 'pdf'), 'ACE_Report_DECEMBER_2026_D03_T1.pdf');
  assert.equal(box.file(m, 'xlsx'), 'ACE_Report_DECEMBER_2026_Monthly_ALL.xlsx');
  const html = box.html(m);
  assert.ok(html.includes('C&lt;script&gt;') && !html.includes('C<script>'), 'names are escaped');
  assert.match(html, /Prepared By/);
  assert.match(frontendSource, /id="admViewMgmtReport"/);
  assert.match(frontendSource, /html2pdf\.js@0\.14\.0/);
  assert.match(frontendSource, /exceljs@4\.4\.0/);
  assert.match(html, /<img src="logo.png"/);
});

test('management report tab only uses page-wide helpers (hideAll is private to the team module)', () => {
  const block = frontendSource.slice(frontendSource.indexOf('รายงานสรุปผู้บริหาร (Official Management Report)'));
  const mine = block.slice(0, block.indexOf('</script>'));
  assert.doesNotMatch(mine, /\bhideAll\(/);
});

// ---------- Account sessions ----------
test('account page lists signed-in devices and signs out other devices; admins can revoke a VJ', () => {
  const { sim, c, adminToken, vjToken } = portal();
  nextRequest(sim);
  const phone = c.verifyAndGetPersonalData('VJ5', '1005', 'DECEMBER 2026', '2.2.2.2', 'iPhone (iOS - Safari) · Device AAAA', '', 'mobile', 'E0005');
  assert.equal(phone.success, true, phone.message);
  nextRequest(sim);
  const mine = c.getMySessions(vjToken, IP);
  assert.equal(mine.success, true, mine.message);
  assert.equal(mine.sessions.length, 2);
  assert.equal(mine.sessions[0].current, true, 'current device first');
  const other = mine.sessions.find(s => !s.current);
  assert.equal(other.device, 'iPhone (iOS - Safari) · Device AAAA');
  assert.equal(other.ip, '2.2.2.2');
  assert.equal(other.deviceType, 'mobile');
  assert.ok(!JSON.stringify(mine).includes(phone.sessionToken), 'raw tokens never leave the server');
  assert.equal(c.signOutMySession(mine.sessions[0].id, vjToken, IP, 'test').success, false, 'cannot kill the current session here');
  const out = c.signOutMySession('OTHERS', vjToken, IP, 'test');
  assert.equal(out.success, true, out.message);
  assert.equal(out.sessions.length, 1);
  assert.equal(c.touchSession(phone.sessionToken, '2.2.2.2', 'mobile').success, false, 'phone was signed out');
  // admin revoke
  nextRequest(sim);
  assert.equal(c.getUserSessionsForAdmin('VJ', 'VJ5', vjToken, IP).success, false, 'VJs cannot use the admin endpoint');
  const list = c.getUserSessionsForAdmin('VJ', 'VJ5', adminToken, IP);
  assert.equal(list.success, true, list.message);
  assert.equal(list.sessions.length, 1);
  const revoked = c.revokeUserSessionsForAdmin('VJ', 'VJ5', 'ALL', adminToken, IP, 'test');
  assert.equal(revoked.success, true, revoked.message);
  assert.equal(revoked.sessions.length, 0);
  assert.equal(c.touchSession(vjToken, IP, 'desktop').success, false);
  assert.match(frontendSource, /id="vjViewMyAccount"/);
  assert.match(frontendSource, /id="admViewMyAccount"/);
});

test('phone layout: compact toolbar and admin summary only on the overview', () => {
  assert.match(frontendSource, /Compact phone toolbar/);
  assert.match(frontendSource, /body\.ace-adm-subview #adminKpiCards/);
  assert.match(frontendSource, /classList\.toggle\('ace-adm-subview'/);
  assert.match(frontendSource, /data-no-mobile-table/);
});

test('desktop install: shortcut files for Windows and Mac point at the portal', () => {
  const box = { navigator: { userAgent: 'Macintosh', platform: 'MacIntel' } };
  vm.runInNewContext("var ACE_MOBILE_APP_URL='https://script.google.com/x/exec?a=1&b=2';" + frontendSource.match(/function aceDesktopOs_\([\s\S]*?\n    }\n/)[0] + frontendSource.match(/function aceDesktopShortcutFile_\([\s\S]*?\n    }\n/)[0] + ';this.os=aceDesktopOs_();this.f=aceDesktopShortcutFile_;', box);
  assert.equal(box.os, 'mac');
  assert.match(box.f('win').body, /^\[InternetShortcut\]\r\nURL=https:\/\/script\.google\.com\/x\/exec\?a=1&b=2\r\n/);
  assert.match(box.f('mac').body, /<string>https:\/\/script\.google\.com\/x\/exec\?a=1&amp;b=2<\/string>/);
  assert.match(frontendSource, /'💻','ติดตั้งบน PC \/ Mac','desktopInstall'/);
});
