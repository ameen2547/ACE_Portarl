const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const backendSource = fs.readFileSync(path.join(root, 'code.gs'), 'utf8');
const frontendSource = require('./helpers/frontend-source.js');
const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];

// Dates made inside the vm fail `instanceof Date` here, so detect them by shape.
// Formats in the container's local time, matching how the code builds dates.
function formatDate(value, _tz, pattern) {
  if (!value || typeof value.getTime !== 'function') return String(value);
  const d = new Date(value.getTime());
  const pad = n => String(n).padStart(2, '0');
  return String(pattern || '')
    .replace(/MMMM/g, '\u0001')
    .replace(/yyyy/g, String(d.getFullYear()))
    .replace(/yy/g, String(d.getFullYear()).slice(2))
    .replace(/MM/g, pad(d.getMonth() + 1))
    .replace(/dd/g, pad(d.getDate()))
    .replace(/HH/g, pad(d.getHours()))
    .replace(/mm/g, pad(d.getMinutes()))
    .replace(/ss/g, pad(d.getSeconds()))
    .replace(/\u0001/g, MONTHS[d.getMonth()].charAt(0) + MONTHS[d.getMonth()].slice(1).toLowerCase());
}

function makeSheet(rows, name) {
  const sheet = {
    rows,
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow: row => { rows.push(row.slice()); },
    insertSheet: undefined,
    setFrozenRows: () => {},
    deleteRows: (start, count) => { rows.splice(start - 1, count); },
    getParent: () => ({ getId: () => 'main' }),
    getRange(row, col, numRows, numCols) {
      numRows = numRows || 1; numCols = numCols || 1;
      const slice = () => Array.from({ length: numRows }, (_, i) => Array.from({ length: numCols }, (_, j) => (rows[row - 1 + i] || [])[col - 1 + j] ?? ''));
      return {
        getValues: slice,
        getDisplayValues: () => slice().map(r => r.map(v => String(v))),
        getValue: () => (rows[row - 1] || [])[col - 1] ?? '',
        setValue: v => { rows[row - 1] = rows[row - 1] || []; rows[row - 1][col - 1] = v; },
        setValues: values => values.forEach((r, i) => r.forEach((v, j) => { rows[row - 1 + i] = rows[row - 1 + i] || []; rows[row - 1 + i][col - 1 + j] = v; })),
        setFontWeight() { return this; },
        setBackground() { return this; }
      };
    }
  };
  return sheet;
}

function loadBackend(extra) {
  const cache = new Map();
  const props = new Map();
  const sheets = {};
  const spreadsheet = {
    getId: () => 'main',
    getName: () => 'Main',
    getUrl: () => 'https://example.com/main',
    getSheetByName: name => sheets[name] || null,
    insertSheet: name => (sheets[name] = makeSheet([], name)),
    getSheets: () => Object.values(sheets)
  };
  const context = Object.assign({
    console,
    Logger: { log: () => {} },
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet, openById: id => { if (id === 'BAD_ID_AAAAAAAAAAAAAAAAAAAA') throw new Error('no access'); return { getName: () => 'Sheet ' + id, getSheets: () => [1, 2], getSheetByName: name => sheets[name] || null }; } },
    DriveApp: {},
    CacheService: { getScriptCache: () => ({ get: k => cache.has(k) ? cache.get(k) : null, put: (k, v) => cache.set(k, v), remove: k => cache.delete(k), removeAll: keys => keys.forEach(k => cache.delete(k)), getAll: keys => Object.fromEntries(keys.filter(k => cache.has(k)).map(k => [k, cache.get(k)])), putAll: o => Object.entries(o).forEach(([k, v]) => cache.set(k, v)) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props.has(k) ? props.get(k) : null, setProperty: (k, v) => props.set(k, v), deleteProperty: k => props.delete(k), getProperties: () => Object.fromEntries(props) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) },
    Utilities: {
      formatDate,
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (_alg, text) => Array.from(crypto.createHash('sha256').update(String(text)).digest()),
      base64EncodeWebSafe: bytes => Buffer.from(bytes.map(b => (b + 256) % 256)).toString('base64url')
    }
  }, extra || {});
  vm.createContext(context);
  vm.runInContext(backendSource, context, { filename: 'code.gs', timeout: 3000 });
  vm.runInContext('aceLegalMissing_ = function(){ return []; };', context); // legal gate: tests/legal-agreements.test.js
  return { context, sheets, props, cache };
}

function loadFrontendLogic() {
  const start = frontendSource.indexOf('// ACE_PURE_LOGIC_START');
  const end = frontendSource.indexOf('// ACE_PURE_LOGIC_END');
  assert.ok(start > 0 && end > start, 'pure logic markers exist');
  const context = {};
  vm.createContext(context);
  vm.runInContext(frontendSource.slice(start, end), context);
  return context;
}

// ---------- Frontend: KPI forecast, badges, routing, theme ----------
test('KPI forecast projects month-end total from the daily average', () => {
  const f = loadFrontendLogic();
  const now = new Date(2026, 11, 11, 15, 0, 0); // 11 Dec 2026, today has no value yet
  const daily = Array.from({ length: 10 }, () => 1000);
  const result = f.aceKpiForecast({ targetDiamond: 40000, currentDiamond: 10000, dailyEarnings: daily }, 'DECEMBER 2026', now);
  assert.equal(result.daysInMonth, 31);
  assert.equal(result.elapsedDays, 10);
  assert.equal(result.remainingDays, 21);
  assert.equal(result.averagePerDay, 1000);
  assert.equal(result.projected, 31000);
  assert.equal(result.neededPerDay, Math.ceil(30000 / 21));
  assert.equal(result.status, 'behind');
});

test('KPI forecast counts today once today already has earnings', () => {
  const f = loadFrontendLogic();
  const now = new Date(2026, 1, 14, 20, 0, 0);
  const daily = Array.from({ length: 14 }, () => 2000);
  const result = f.aceKpiForecast({ targetDiamond: 50000, currentDiamond: 28000, dailyEarnings: daily }, 'February 2026', now);
  assert.equal(result.daysInMonth, 28);
  assert.equal(result.elapsedDays, 14);
  assert.equal(result.projected, 56000);
  assert.equal(result.status, 'onTrack');
});

test('KPI forecast handles achieved, past months and missing targets', () => {
  const f = loadFrontendLogic();
  const now = new Date(2026, 11, 20);
  assert.equal(f.aceKpiForecast({ targetDiamond: 100, currentDiamond: 150, dailyEarnings: [150] }, 'DECEMBER 2026', now).status, 'achieved');
  const past = f.aceKpiForecast({ targetDiamond: 1000, currentDiamond: 600, dailyEarnings: [] }, 'NOVEMBER 2026', now);
  assert.equal(past.isCurrentMonth, false);
  assert.equal(past.status, 'closedMissed');
  assert.equal(f.aceKpiForecast({ targetDiamond: 0, currentDiamond: 10 }, 'DECEMBER 2026', now).status, 'noTarget');
  assert.equal(f.aceMonthInfo('ธันวาคม 2569', now).year, 2026);
  assert.equal(f.aceMonthInfo('2026-02', now).daysInMonth, 28);
});

test('badges track streaks, milestones and months in a row', () => {
  const f = loadFrontendLogic();
  const now = new Date(2026, 11, 10, 9);
  // days 1-9 with a gap on day 3; today (10) not yet recorded
  const daily = [500, 500, 0, 500, 500, 500, 500, 500, 500, 0];
  const result = f.aceComputeBadges({ targetDiamond: 6000, currentDiamond: 4000, dailyEarnings: daily, rank: 2 }, 'DECEMBER 2026', now,
    [{ month: 'SEPTEMBER 2026', diamonds: 10, target: 5 }, { month: 'OCTOBER 2026', diamonds: 10, target: 5 }, { month: 'NOVEMBER 2026', diamonds: 10, target: 5 }, { month: 'DECEMBER 2026', diamonds: 4000, target: 6000 }]);
  assert.equal(result.currentStreak, 6);
  assert.equal(result.longestStreak, 6);
  assert.equal(result.activeDays, 8);
  assert.equal(result.monthsInRow, 3, 'the running month does not break the streak');
  const earned = Object.fromEntries(result.badges.map(b => [b.id, b.earned]));
  assert.equal(earned.progress50, true);
  assert.equal(earned.progress100, false);
  assert.equal(earned.top3, true);
  assert.equal(earned.months3, true);
});

test('route hashes and theme cycling', () => {
  const f = loadFrontendLogic();
  assert.deepEqual({ ...f.aceParseRouteHash('#admin/systemTools') }, { scope: 'admin', view: 'systemTools' });
  assert.deepEqual({ ...f.aceParseRouteHash('vj/leave') }, { scope: 'vj', view: 'leave' });
  assert.equal(f.aceParseRouteHash('admin/<script>'), null);
  assert.equal(f.aceParseRouteHash(''), null);
  assert.equal(f.aceNextThemeMode('light'), 'dark');
  assert.equal(f.aceNextThemeMode('dark'), 'auto');
  assert.equal(f.aceNextThemeMode('auto'), 'light');
});

test('new admin views are registered on both sides', () => {
  for (const view of ['leaveRequests', 'systemTools']) {
    assert.match(backendSource, new RegExp("ACE_ADMIN_VIEW_KEYS_ = \\[[^\\]]*'" + view + "'"));
    assert.match(frontendSource, new RegExp(view + ":'"), 'permission label for ' + view);
    assert.ok(frontendSource.includes('id="admView' + view.charAt(0).toUpperCase() + view.slice(1) + '"'));
  }
  assert.ok(frontendSource.includes('id="vjViewLeave"'));
});

test('every server function the new screens call exists in code.gs', () => {
  const start = frontendSource.indexOf('// ACE feature extensions');
  const block = frontendSource.slice(start, frontendSource.indexOf('</script>', start));
  const names = new Set();
  for (const m of block.matchAll(/aceCall_\('([A-Za-z0-9_]+)'/g)) names.add(m[1]);
  for (const m of block.matchAll(/\}\)\.(getAssistantHistoricalData|reportClientError)\(/g)) names.add(m[1]);
  assert.ok(names.size >= 15);
  for (const name of names) assert.match(backendSource, new RegExp('^function ' + name + '\\(', 'm'), name);
});

// ---------- Backend: resource settings (A3) ----------
test('spreadsheet IDs come from settings and fall back to defaults', () => {
  const { context, props } = loadBackend();
  const id = 'A'.repeat(44);
  assert.equal(context.aceExtractDriveId_('https://docs.google.com/spreadsheets/d/' + id + '/edit#gid=0'), id);
  assert.equal(context.aceExtractDriveId_('https://drive.google.com/drive/folders/' + id + '?usp=sharing'), id);
  assert.equal(context.aceExtractDriveId_('not an id'), '');
  assert.equal(context.aceResourceId_('userMapping'), context.USER_MAPPING_DATABASE_ID);
  props.set('ACE_RESOURCE_IDS_V1', JSON.stringify({ ids: { userMapping: id } }));
  vm.runInContext('ACE_RESOURCE_OVERRIDES_ = null;', context);
  assert.equal(context.aceResourceId_('userMapping'), id);
  assert.equal(context.aceResourceId_('attendance'), context.ATTENDANCE_SOURCE_SPREADSHEET_ID);
  assert.throws(() => context.aceResourceId_('unknown'));
  assert.doesNotMatch(backendSource, /SpreadsheetApp\.openById\((USER_MAPPING_DATABASE_ID|ATTENDANCE_SOURCE_SPREADSHEET_ID|ACE_[A-Z_]+_ID_)\)/);
});

test('admin settings endpoints reject requests without a Super Admin session', () => {
  const { context } = loadBackend();
  for (const call of ['getSystemResourceSettings', 'getBackupSettingsForAdmin', 'getReportScheduleForAdmin', 'getSystemErrorsForAdmin', 'runBackupNowForAdmin', 'sendReportNowForAdmin']) {
    const args = call === 'getSystemErrorsForAdmin' ? [{}, 'x', '-'] : ['x', '-'];
    const result = context[call].apply(null, args);
    assert.equal(result.success, false, call);
  }
  assert.equal(context.getLeaveRequestsForAdmin({}, 'x', '-').success, false);
  assert.equal(context.submitLeaveRequest({}, 'x', '-').success, false);
});

// ---------- Backend: backup (A1) ----------
test('backup cleanup trashes only old ACE backup files', () => {
  const { context } = loadBackend();
  const now = new Date(2026, 11, 10);
  const files = [
    { name: 'ACE Backup 2026-10-01 0200 · Main', created: new Date(2026, 9, 1) },
    { name: 'ACE Backup 2026-12-09 0200 · Main', created: new Date(2026, 11, 9) },
    { name: 'Someone else file', created: new Date(2020, 0, 1) }
  ].map(f => ({ ...f, trashed: false, getName() { return this.name; }, getDateCreated() { return this.created; }, setTrashed(v) { this.trashed = v; } }));
  let i = 0;
  const folder = { getFiles: () => ({ hasNext: () => i < files.length, next: () => files[i++] }) };
  assert.equal(context.aceCleanupOldBackups_(folder, 30, now), 1);
  assert.deepEqual(files.map(f => f.trashed), [true, false, false]);
});

// ---------- Backend: error log (A4) ----------
test('errors are recorded once and repeated errors increase the count', () => {
  const { context, sheets } = loadBackend();
  context.aceRecordError_('SERVER', 'getUserMappingData', new Error('Timeout 123'), 'boss', 'detail');
  context.aceRecordError_('SERVER', 'getUserMappingData', new Error('Timeout 456'), 'boss', 'detail');
  context.aceRecordError_('CLIENT', 'page:1', 'x is undefined', '', '');
  const rows = sheets.System_Errors.rows;
  assert.equal(rows.length, 3, 'header + 2 distinct errors');
  assert.equal(rows[1][3], 'getUserMappingData');
  assert.equal(rows[1][7], 2);
  assert.equal(context.reportClientError({ kind: 'client', where: '<b>bad</b>', message: '' }, '').success, false);
  assert.equal(context.reportClientError({ kind: 'server-call', where: 'getGiftDetailsData', message: 'Exception: quota' }, 'nope').success, true);
  assert.equal(rows[rows.length - 1][2], 'SERVER');
});

test('catch blocks that return errors to users also record them', () => {
  const unrecorded = backendSource.split('\n').filter(line => /return \{ ?success: ?false, ?message: [^\n]*\berr\.toString\(\)/.test(line) && !/aceCaptureServerError_/.test(line));
  assert.deepEqual(unrecorded, []);
  assert.doesNotMatch(backendSource.replace(/function aceLog_[\s\S]*?\n\}/, '').replace(/function aceRecordError_[\s\S]*?\n\}/, ''), /Logger\.log\(/);
});

// ---------- Backend: email report (B2) ----------
test('report periods and due dates follow the schedule', () => {
  const { context } = loadBackend();
  assert.deepEqual({ ...context.aceReportPeriod_('daily', '2026-12-10') }, { start: '2026-12-09', end: '2026-12-09', label: 'วันที่ 2026-12-09' });
  const weekly = context.aceReportPeriod_('weekly', '2026-12-14');
  assert.equal(weekly.start, '2026-12-07');
  assert.equal(weekly.end, '2026-12-13');
  const monthly = context.aceReportPeriod_('monthly', '2026-03-01');
  assert.equal(monthly.start, '2026-02-01');
  assert.equal(monthly.end, '2026-02-28');
  const base = { enabled: true, recipients: ['a@b.co'], frequency: 'weekly', weekday: 1, dayOfMonth: 1, lastSentKey: '' };
  assert.equal(context.aceReportIsDue_(base, '2026-12-14'), true); // Monday
  assert.equal(context.aceReportIsDue_(base, '2026-12-15'), false);
  assert.equal(context.aceReportIsDue_({ ...base, lastSentKey: '2026-12-14' }, '2026-12-14'), false);
  assert.equal(context.aceReportIsDue_({ ...base, frequency: 'monthly', dayOfMonth: 1 }, '2026-12-01'), true);
  assert.equal(context.aceReportIsDue_({ ...base, recipients: [] }, '2026-12-14'), false);
  assert.equal(context.aceIsEmail_('boss@example.co.th'), true);
  assert.equal(context.aceIsEmail_('bad@'), false);
});

test('report HTML escapes names from the sheets', () => {
  const { context } = loadBackend();
  const html = context.aceRenderReportHtml_({ period: { label: 'x' }, frequency: 'weekly', generatedAt: 'now', gifts: { available: true, totalCoins: 5, count: 1, topVjs: [{ name: '<img src=x onerror=alert(1)>', coins: 5 }], topGifters: [] } });
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img'));
});

// ---------- Backend: leave / shift swap (B5) ----------
test('leave requests are validated', () => {
  const { context } = loadBackend();
  const today = '2026-12-10';
  const ok = { type: 'LEAVE', leaveType: 'ลาป่วย', startDate: '2026-12-11', endDate: '2026-12-12', reason: 'ไม่สบาย' };
  assert.equal(context.aceValidateLeavePayload_(ok, today), '');
  assert.match(context.aceValidateLeavePayload_({ ...ok, endDate: '2026-12-01' }, today), /วันสิ้นสุด/);
  assert.match(context.aceValidateLeavePayload_({ ...ok, startDate: '2026-10-01', endDate: '2026-10-02' }, today), /ย้อนหลัง/);
  assert.match(context.aceValidateLeavePayload_({ ...ok, endDate: '2027-02-01' }, today), /ไม่เกิน 31 วัน/);
  assert.match(context.aceValidateLeavePayload_({ ...ok, leaveType: 'อื่น' }, today), /ประเภทการลา/);
  assert.match(context.aceValidateLeavePayload_({ ...ok, reason: 'x' }, today), /เหตุผล/);
  // ปิดการขอสลับกะแล้ว: คำขอใหม่แบบ SWAP ถูกปฏิเสธเสมอ
  assert.match(context.aceValidateLeavePayload_({ type: 'SWAP', startDate: '2026-12-11', swapWith: 'Ploy', reason: 'ติดธุระ' }, today), /ปิดการขอสลับกะ/);
});

test('approved leave and shift swaps show up in attendance records', () => {
  const { context } = loadBackend();
  const records = {
    '2026-12-02|mint': { date: '2026-12-02', vjName: 'Mint', clockIn: '', clockOut: '', status: 'ขาดงาน', lateMinutes: 0, scheduledShift: '10:00-18:00' },
    '2026-12-05|mint': { date: '2026-12-05', vjName: 'Mint', clockIn: '18:20', clockOut: '02:00', status: 'สาย', lateMinutes: 500, scheduledShift: '10:00-18:00' },
    '2026-12-05|ploy': { date: '2026-12-05', vjName: 'Ploy', clockIn: '09:55', clockOut: '18:00', status: 'ตรงเวลา', lateMinutes: 0, scheduledShift: '18:00-02:00' }
  };
  const approved = [
    { id: 'LV1', status: 'APPROVED', type: 'LEAVE', stageName: 'Mint', team: 'T', leaveType: 'ลาป่วย', startDate: '2026-12-01', endDate: '2026-12-02', reason: 'ป่วย' },
    { id: 'LV2', status: 'APPROVED', type: 'SWAP', stageName: 'Mint', swapWith: 'Ploy', team: 'T', startDate: '2026-12-05', endDate: '2026-12-05', ownShift: '10:00-18:00', swapShift: '18:00-02:00' },
    { id: 'LV3', status: 'PENDING', type: 'LEAVE', stageName: 'Mint', leaveType: 'ลากิจ', startDate: '2026-12-09', endDate: '2026-12-09' }
  ];
  context.aceApplyApprovedRequestsToAttendance_(records, approved, 'DECEMBER 2026', '', {});
  assert.equal(records['2026-12-01|mint'].status, 'ลา · ลาป่วย');
  assert.equal(records['2026-12-01|mint'].source, 'Leave_Request');
  assert.equal(records['2026-12-02|mint'].status, 'ลา · ลาป่วย');
  assert.equal(records['2026-12-05|mint'].scheduledShift, '18:00-02:00');
  assert.equal(records['2026-12-05|mint'].lateMinutes, 20);
  assert.equal(records['2026-12-05|ploy'].scheduledShift, '10:00-18:00');
  assert.equal(records['2026-12-05|ploy'].status, 'ตรงเวลา');
  assert.equal(records['2026-12-09|mint'], undefined, 'pending requests are not applied');
});

// ---------- Existing core logic: login sessions, KPI, attendance ----------
test('sessions expire after the configured idle time', () => {
  const { context } = loadBackend();
  const token = context.issueSession_('VJ', 'Mint', 'desktop', 'E1', 'T');
  assert.match(token, /^[a-f0-9]{64}$/);
  const session = context.readSession_(token, 'VJ');
  assert.equal(session.userName, 'Mint');
  assert.equal(context.readSession_(token, 'ADMIN'), null, 'wrong user type');
  assert.equal(context.readSession_('short', 'VJ'), null);
  // desktop default is 20 minutes; move the vm clock 21 minutes ahead
  vm.runInContext('(function(){ var real = Date.now; Date.now = function(){ return real() + 21 * 60 * 1000; }; })()', context);
  assert.equal(context.readSession_(token, 'VJ'), null);
});

test('failed logins are rate limited and cleared after success', () => {
  const { context } = loadBackend();
  for (let i = 0; i < context.ACE_LOGIN_MAX_FAILURES; i++) context.recordLoginFailure_('VJ', 'mint');
  assert.equal(context.isLoginRateLimited_('VJ', 'mint'), true);
  assert.equal(context.isLoginRateLimited_('VJ', 'ploy'), false);
  context.clearLoginFailures_('VJ', 'mint');
  assert.equal(context.isLoginRateLimited_('VJ', 'mint'), false);
});

test('KPI helpers parse diamonds and month tabs', () => {
  const { context } = loadBackend();
  assert.equal(context.parseDiamondVal_('12,345'), 12345);
  assert.equal(context.parseDiamondVal_(''), 0);
  assert.equal(context.parseDiamondVal_('abc'), 0);
  assert.equal(context.getMonthSheetSortValue_('DECEMBER 2026'), 202612);
  assert.equal(context.getMonthSheetSortValue_('ธันวาคม 2569'), 202612);
  assert.equal(context.getMonthSheetSortValue_('2026-03'), 202603);
  assert.equal(context.isMonthlyDataSheetName_('NOVEMBER 2026'), true);
  assert.equal(context.isMonthlyDataSheetName_('Submission_History'), false);
  assert.equal(context.aceFindMonthSheetForDate_('2026-11-15', ['DECEMBER 2026', 'NOVEMBER 2026']), 'NOVEMBER 2026');
});

test('attendance metrics detect late, on time, absent and overnight shifts', () => {
  const { context } = loadBackend();
  const late = context.calculateAttendanceMetrics_('10:15', '18:00', '10:00-18:00');
  assert.equal(late.status, 'สาย');
  assert.equal(late.lateMinutes, 15);
  assert.equal(late.workHours, 7.75);
  assert.equal(context.calculateAttendanceMetrics_('09:58', '18:00', '10:00-18:00').status, 'ตรงเวลา');
  assert.equal(context.calculateAttendanceMetrics_('', '', '10:00-18:00').status, 'ขาดงาน');
  const overnight = context.calculateAttendanceMetrics_('18:00', '02:00', '18:00-02:00');
  assert.equal(overnight.workHours, 8);
  assert.equal(context.formatDateStandard_('5/3/2026'), '2026-03-05');
  assert.equal(context.attendanceMonthFromDate_('2026-12-31'), 'DECEMBER 2026');
});

test('aceSetupPermissions asks for every service and installs saved triggers', () => {
  const created = [];
  const trigger = { timeBased: () => trigger, everyDays: () => trigger, atHour: () => trigger, inTimezone: () => trigger, create: () => created.push(1) };
  const { context, props } = loadBackend({
    DriveApp: { getRootFolder: () => ({ getName: () => 'My Drive' }), getFolderById: () => ({ getName: () => 'f', getUrl: () => 'u' }), getFoldersByName: () => ({ hasNext: () => false }), createFolder: () => ({ getId: () => 'F'.repeat(30) }) },
    MailApp: { getRemainingDailyQuota: () => 100 },
    UrlFetchApp: { fetch: () => ({}) },
    ScriptApp: { getProjectTriggers: () => [], deleteTrigger: () => {}, getOAuthToken: () => 't', newTrigger: () => trigger }
  });
  props.set('ACE_BACKUP_SETTINGS_V1', JSON.stringify({ enabled: true, hour: 2, sources: ['main'] }));
  props.set('ACE_EMAIL_REPORT_SETTINGS_V1', JSON.stringify({ enabled: true, hour: 8, recipients: ['a@b.co'] }));
  const message = context.aceSetupPermissions();
  assert.match(message, /สำรองข้อมูลอัตโนมัติ: เปิด/);
  assert.match(message, /รายงานอีเมล: เปิด/);
  assert.match(message, /อีเมลเตือนก่อนถูกล็อก: ติดตั้งแล้ว/);
  assert.equal(created.length, 3, 'backup + email report + lock warning');
});

// ---------- Team features: ranking, shift calendar, profile, password reset, lock warnings ----------
function vjRosterSheet() {
  return makeSheet([
    ['Name', 'Stage Name', 'Team', 'Role', 'x', 'Shift', 'x', 'TikTok', 'x', 'x', 'x', 'PIN', 'Employment Status', 'Employee ID'],
    ['Alice A', 'Alice', 'Red', 'VJ', '', '10:00-18:00', '', 'alice', '', '', '', '1234', 'ทำงานอยู่', 'E1'],
    ['Bob B', 'Bob', 'Red', 'VJ', '', '18:00-02:00', '', 'bob', '', '', '', '5678', 'ทำงานอยู่', 'E2'],
    ['Cara C', 'Cara', 'Blue', 'VJ', '', '10:00-18:00', '', 'cara', '', '', '', '9999', 'ทำงานอยู่', 'E3']
  ], 'vj mc all');
}

function loadTeamBackend() {
  const mails = [];
  const env = loadBackend({
    MailApp: { sendEmail: m => mails.push(m), getRemainingDailyQuota: () => 100 },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/X/exec' }) }
  });
  env.sheets['vj mc all'] = vjRosterSheet();
  env.mails = mails;
  return env;
}

test('VJ ranking hides every score except the viewer\'s own', () => {
  const { context } = loadBackend();
  const list = [
    { vjName: 'Cara', team: 'Blue', currentDiamond: 900, targetDiamond: 1000, progressPercent: 90 },
    { vjName: 'Alice', team: 'Red', currentDiamond: 500, targetDiamond: 1000, progressPercent: 50 },
    { vjName: 'Bob', team: 'Red', currentDiamond: 300, targetDiamond: 1000, progressPercent: 30 }
  ];
  const prev = [{ vjName: 'Bob', team: 'Red' }, { vjName: 'Alice', team: 'Red' }];
  const vj = context.aceBuildRankingRows_(list, prev, { stageName: 'Bob', team: 'Red' }, false);
  const byName = Object.fromEntries(vj.rows.map(r => [r.stageName, r]));
  assert.equal(byName.Cara.currentDiamond, undefined);
  assert.equal(byName.Alice.currentDiamond, undefined, 'teammate score hidden');
  assert.equal(byName.Alice.isTeammate, true);
  assert.equal(byName.Alice.teamRank, 1);
  assert.equal(byName.Bob.isMe, true);
  assert.equal(byName.Bob.currentDiamond, 300);
  assert.equal(byName.Bob.teamRank, 2);
  assert.equal(byName.Bob.movement, 1 - 3);
  assert.equal(byName.Cara.movement, null);
  assert.equal(vj.me.rank, 3);
  const admin = context.aceBuildRankingRows_(list, prev, null, true);
  assert.equal(admin.rows[0].currentDiamond, 900);
});

test('shift calendar merges approved leave, swaps and daily overrides', () => {
  const { context } = loadBackend();
  const roster = [
    { stageName: 'Alice', team: 'Red', shift: '10:00-18:00', isMe: true },
    { stageName: 'Bob', team: 'Red', shift: '18:00-02:00' }
  ];
  const requests = [
    { type: 'LEAVE', stageName: 'Alice', leaveType: 'ลาป่วย', startDate: '2026-12-30', endDate: '2027-01-02' },
    { type: 'SWAP', stageName: 'Alice', swapWith: 'Bob', ownShift: '10:00-18:00', swapShift: '18:00-02:00', startDate: '2026-12-05', endDate: '2026-12-05' },
    { type: 'SWAP', stageName: 'Bob', swapWith: 'Alice', startDate: '2026-12-10', endDate: '2026-12-10' }
  ];
  const overrides = [{ date: '2026-12-10', stageName: 'Bob', shift: 'OFF', note: '' }, { date: '2026-12-11', stageName: 'Nobody', shift: 'OFF' }];
  const cal = context.aceBuildShiftCalendar_('2026-12', roster, overrides, requests, {});
  assert.equal(cal.daysInMonth, 31);
  assert.equal(cal.firstWeekday, 2, '1 Dec 2026 is a Tuesday');
  assert.deepEqual(JSON.parse(JSON.stringify(cal.changes['2026-12-30'].map(c => [c.name, c.kind, c.label]))), [['Alice', 'LEAVE', 'ลา']], 'VJs do not see the leave type');
  assert.ok(cal.changes['2026-12-31']);
  assert.equal(cal.changes['2027-01-01'], undefined, 'days outside the month are dropped');
  assert.deepEqual(JSON.parse(JSON.stringify(cal.changes['2026-12-05'].map(c => [c.name, c.shift]))), [['Alice', '18:00-02:00'], ['Bob', '10:00-18:00']]);
  assert.deepEqual(JSON.parse(JSON.stringify(cal.changes['2026-12-10'].map(c => [c.name, c.kind]))), [['Alice', 'SWAP'], ['Bob', 'OFF']], 'override replaces Bob\'s swap that day');
  assert.equal(cal.changes['2026-12-11'], undefined);
  const adminCal = context.aceBuildShiftCalendar_('2026-12', roster, [], requests, { showLeaveType: true });
  assert.equal(adminCal.changes['2026-12-30'][0].label, 'ลาป่วย');
  assert.equal(context.aceBuildShiftCalendar_('bad', roster, [], [], {}), null);

  const start = frontendSource.indexOf('// ACE_TEAM_PURE_START');
  const end = frontendSource.indexOf('// ACE_TEAM_PURE_END');
  const f = {}; vm.createContext(f); vm.runInContext(frontendSource.slice(start, end), f);
  const day = f.aceShiftDayRoster(cal, '2026-12-05', '');
  assert.deepEqual(JSON.parse(JSON.stringify(day.shifts.map(g => [g.shift, g.people.map(p => p.name)]))), [['10:00-18:00', ['Bob']], ['18:00-02:00', ['Alice']]]);
  const leaveDay = f.aceShiftDayRoster(cal, '2026-12-30', 'Red');
  assert.deepEqual([...leaveDay.away.map(p => p.name)], ['Alice']);
  assert.equal(f.aceShiftDayBadges(cal, '2026-12-30', '').leave, 1);
  assert.equal(f.aceShiftDayBadges(cal, '2026-12-30', '').mine, true);
  assert.equal(f.aceShiftDayBadges(cal, '2026-12-30', 'Blue').leave, 0);
  assert.equal(f.aceIsResetToken('a'.repeat(64)), true);
  assert.equal(f.aceIsResetToken('a'.repeat(63)), false);
});

test('password reset emails a single-use link and never the old PIN', () => {
  const env = loadTeamBackend();
  const { context, sheets, mails } = env;
  sheets.VJ_Profiles = makeSheet([context.ACE_PROFILE_HEADERS_.slice(), ['EMP:e2', 'E2', 'Bob', 'Red', '', '', '', 'bob@example.com', '', '', '', '']], 'VJ_Profiles');

  const noEmail = context.requestPasswordReset('Alice', 'E1', '1.1.1.1', 'test');
  const unknown = context.requestPasswordReset('Nobody', 'E9', '1.1.1.1', 'test');
  const ok = context.requestPasswordReset('Bob', 'E2', '1.1.1.1', 'test');
  assert.equal(noEmail.message, ok.message, 'same answer whether or not the account has an email');
  assert.equal(unknown.message, ok.message);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, 'bob@example.com');
  assert.ok(!mails[0].htmlBody.includes('5678'), 'old PIN is never emailed');
  const token = mails[0].htmlBody.match(/reset=([a-f0-9]{64})/)[1];
  assert.equal(context.checkPasswordResetToken(token).stageName, 'Bob');

  assert.match(context.completePasswordReset(token, '4321', '9999', '', '').message, /ไม่ตรงกัน/);
  assert.match(context.completePasswordReset(token, '12', '12', '', '').message, /4–32/);
  const done = context.completePasswordReset(token, '4321', '4321', '', '');
  assert.equal(done.success, true);
  assert.equal(sheets['vj mc all'].rows[2][11], '4321');
  assert.equal(context.completePasswordReset(token, '0000', '0000', '', '').success, false, 'token works once');
  assert.equal(sheets['vj mc all'].rows[2][11], '4321');
  assert.equal(context.completePasswordReset('z'.repeat(64), '0000', '0000', '', '').success, false);

  // a new request replaces the previous token; per-account hourly limit is 3
  context.requestPasswordReset('Bob', 'E2', '', '');
  const first = mails[mails.length - 1].htmlBody.match(/reset=([a-f0-9]{64})/)[1];
  context.requestPasswordReset('Bob', 'E2', '', '');
  const second = mails[mails.length - 1].htmlBody.match(/reset=([a-f0-9]{64})/)[1];
  assert.equal(context.checkPasswordResetToken(first).success, false);
  assert.equal(context.checkPasswordResetToken(second).success, true);
  const before = mails.length;
  context.requestPasswordReset('Bob', 'E2', '', '');
  assert.equal(mails.length, before, 'fourth request in an hour sends nothing');
});

test('profile validation blocks formulas, bad emails and unsafe avatar links', () => {
  const { context } = loadBackend();
  assert.ok(context.aceValidateProfilePayload_({ nickname: 'Bee', email: 'b@x.co', phone: '+66 81-234-5678', avatarUrl: 'https://img.example/a.png', lineId: 'bee.01' }).values);
  assert.match(context.aceValidateProfilePayload_({ nickname: '=IMPORTXML("x")' }).error, /ไม่อนุญาต/);
  assert.match(context.aceValidateProfilePayload_({ email: 'nope' }).error, /อีเมล/);
  assert.match(context.aceValidateProfilePayload_({ avatarUrl: 'javascript:alert(1)' }).error, /https/);
  assert.match(context.aceValidateProfilePayload_({ phone: 'call me' }).error, /เบอร์/);
  assert.match(context.aceValidateProfilePayload_({ bio: 'x'.repeat(301) }).error, /ยาวเกิน/);
  assert.equal(context.aceValidateProfilePayload_({ password: '1' }).values.password, undefined, 'password is not a profile field');
});

test('wrong PIN messages count down the attempts left before lockout', () => {
  const { context } = loadBackend();
  for (let i = 0; i < 5; i++) context.recordLoginFailure_('VJ', 'bob');
  assert.match(context.aceLoginFailureMessage_('ผิด', 'VJ', 'bob'), /เหลืออีก 3 ครั้งก่อนถูกล็อก 15 นาที/);
  for (let i = 0; i < 3; i++) context.recordLoginFailure_('VJ', 'bob');
  assert.match(context.aceLoginFailureMessage_('ผิด', 'VJ', 'bob'), /พักการเข้าสู่ระบบ 15 นาที/);
  assert.match(context.aceLoginFailureMessage_('ผิด', 'VJ', 'alice'), /เหลืออีก 8 ครั้ง$/);
});

test('accounts close to the inactivity block are found for warning emails', () => {
  const { context } = loadBackend();
  const policy = context.getInactiveBlockPolicy_();
  policy.enabled = true; policy.maxInactiveDays = 10; policy.warningDays = 2; policy.dailyResetTime = '00:00';
  const now = new Date('2026-12-10T12:00:00+07:00');
  const row = days => { const r = new Array(context.ACE_LOGIN_TRACKING_HEADERS_.length).fill(''); r[6] = new Date(now.getTime() - days * 86400000); return r; };
  const roster = [{ stageName: 'Near', team: 'Red', employeeId: 'E1' }, { stageName: 'Fresh', team: 'Red', employeeId: 'E2' }, { stageName: 'Gone', team: 'Red', employeeId: 'E3' }];
  const map = { 'EMP:e1': row(9), 'EMP:e2': row(1), 'EMP:e3': row(12) };
  const near = context.aceFindAccountsNearLock_(roster, map, policy, now);
  assert.deepEqual([...near.map(n => n.account.stageName)], ['Near']);
  policy.enabled = false; policy.autoBlockEnabled = false;
  assert.equal(context.aceFindAccountsNearLock_(roster, map, policy, now).length, 0);
});

test('team feature screens are wired and their server functions exist', () => {
  for (const id of ['vjViewRanking', 'vjViewShifts', 'vjViewProfile', 'admViewVjRanking', 'admViewShiftCalendar', 'acePasswordResetModal']) assert.ok(frontendSource.includes('id="' + id + '"'), id);
  assert.match(backendSource, /ACE_ADMIN_VIEW_KEYS_ = \[[^\]]*'vjRanking'/);
  assert.match(frontendSource, /vjRanking:'/);
  const start = frontendSource.indexOf('// ACE team features');
  const block = frontendSource.slice(start, frontendSource.indexOf('</script>', start));
  const names = new Set([...block.matchAll(/aceCall_\('([A-Za-z0-9_]+)'/g)].map(m => m[1]));
  assert.ok(names.size >= 7);
  for (const name of names) assert.match(backendSource, new RegExp('^function ' + name + '\\(', 'm'), name);
  assert.ok(!/saveMyProfile[^\n]*(password|pin\s*:)/i.test(block), 'profile form never sends a password field');
});
