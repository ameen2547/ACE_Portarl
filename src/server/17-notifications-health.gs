// =====================================================================
// 🔔 ศูนย์แจ้งเตือน · 🔐 เปลี่ยนรหัสผ่านด้วยตัวเอง · 🩺 ตรวจสุขภาพระบบ
// - แจ้งเตือนคำนวณจากข้อมูลที่มีอยู่แล้ว (คำขอลา ประกาศ ปฏิทินกะ สถานะบัญชี)
//   ผ่านแคชของชีต จึงไม่ต้องสร้างชีตใหม่และไม่เขียนอะไรลงชีต
//   หน้าเว็บจำว่า "อ่านแล้ว" ไว้ในเครื่องเอง
// - หน้าตรวจสุขภาพ (Super Admin) บอกว่า trigger / โควตาอีเมล / ขนาดไฟล์ / Error
//   พร้อมใช้งานไหม และติดตั้ง trigger ที่ขาดได้ในปุ่มเดียว
// =====================================================================
var ACE_NOTIFY_MAX_ITEMS_ = 30;
var ACE_NOTIFY_LOOKBACK_DAYS_ = 14;
var ACE_NOTIFY_SHIFT_AHEAD_DAYS_ = 14;
var ACE_HEALTH_CELL_LIMIT_ = 10000000;
var ACE_HEALTH_TRIGGER_CACHE_KEY_ = 'ACE_HEALTH_TRIGGERS_V1';

/** แปลง "yyyy-MM-dd HH:mm:ss" (เวลาไทย) เป็นมิลลิวินาที; 0 ถ้าอ่านไม่ได้ */
function aceBangkokMillis_(text) {
  var m = cleanStr_(text).match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return 0;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0) - 7, Number(m[5] || 0), Number(m[6] || 0));
}

/**
 * แจ้งเตือนของ VJ (แยกออกมาเพื่อทดสอบ: รับข้อมูลที่อ่านแล้ว ไม่เรียกบริการของ Google)
 * input: { me, leaves, announcements, overrides, nearLock, now }
 */
function aceBuildVjNotifications_(input) {
  var now = input.now || new Date();
  var nowMs = now.getTime();
  var todayKey = aceDateKey_(now);
  var since = nowMs - ACE_NOTIFY_LOOKBACK_DAYS_ * 86400000;
  var meName = normalizeMappingVjOwner_(input.me && input.me.stageName);
  var items = [];
  (input.leaves || []).forEach(function(r) {
    var reviewedMs = aceBangkokMillis_(r.reviewedAt);
    var mine = normalizeMappingVjOwner_(r.stageName) === meName;
    var swapPartner = r.type === 'SWAP' && normalizeMappingVjOwner_(r.swapWith) === meName;
    if ((r.status === 'APPROVED' || r.status === 'REJECTED') && mine && reviewedMs >= since) {
      var what = r.type === 'SWAP' ? 'สลับกะกับ ' + r.swapWith : (r.leaveType || 'ลา');
      items.push({
        id: 'leave:' + r.id + ':' + r.status, kind: r.status === 'APPROVED' ? 'success' : 'warning', icon: r.status === 'APPROVED' ? '✅' : '❌',
        title: (r.status === 'APPROVED' ? 'อนุมัติแล้ว: ' : 'ไม่อนุมัติ: ') + what,
        body: r.startDate + (r.endDate && r.endDate !== r.startDate ? ' ถึง ' + r.endDate : '') + (r.reviewNote ? ' · ' + r.reviewNote : ''),
        at: reviewedMs, view: 'leave'
      });
    } else if (swapPartner && r.status === 'APPROVED' && reviewedMs >= since && r.startDate >= todayKey) {
      items.push({ id: 'swap:' + r.id, kind: 'info', icon: '🔁', title: r.stageName + ' สลับกะกับคุณ', body: 'วันที่ ' + r.startDate + ' คุณเข้ากะ ' + (r.ownShift || '-'), at: reviewedMs, view: 'shifts' });
    }
  });
  (input.announcements || []).forEach(function(a) {
    if (a.isRead && (!a.requireAck || a.isAcknowledged)) return;
    var at = aceBangkokMillis_(a.timestamp) || nowMs;
    items.push({
      id: 'ann:' + a.id, kind: a.isImportant ? 'warning' : 'info', icon: a.isImportant ? '📢' : '📣',
      title: (a.requireAck && !a.isAcknowledged ? 'ประกาศที่ต้องกดรับทราบ: ' : 'ประกาศใหม่: ') + a.title,
      body: cleanStr_(a.content).slice(0, 120), at: at, view: 'ann'
    });
  });
  var lastKey = aceAddDays_(todayKey, ACE_NOTIFY_SHIFT_AHEAD_DAYS_);
  (input.overrides || []).forEach(function(o) {
    if (normalizeMappingVjOwner_(o.stageName) !== meName || o.date < todayKey || o.date > lastKey) return;
    var off = aceIsOffShift_(o.shift);
    items.push({
      id: 'shift:' + o.date + ':' + cleanStr_(o.shift), kind: 'info', icon: off ? '🌴' : '🕒',
      title: off ? 'วันหยุด ' + o.date : 'เปลี่ยนกะวันที่ ' + o.date, body: (off ? '' : 'กะ ' + o.shift) + (o.note ? (off ? '' : ' · ') + o.note : ''),
      at: aceBangkokMillis_(o.date) || nowMs, view: 'shifts'
    });
  });
  if (input.nearLock) {
    items.push({
      id: 'lock:' + todayKey, kind: 'danger', icon: '⏳', title: 'บัญชีใกล้ถูกระงับเพราะไม่ได้เข้าใช้งาน',
      body: 'เหลือประมาณ ' + input.nearLock.hoursLeft + ' ชั่วโมง เข้าสู่ระบบเป็นประจำเพื่อไม่ให้บัญชีถูกระงับ', at: nowMs, view: 'perf'
    });
  }
  return items;
}

function aceAdminNotifications_(sessionToken, ipAddress, auth, now) {
  var items = [];
  var nowMs = now.getTime();
  var leaveAuth = requireAdminView_(sessionToken, ipAddress, 'leaveRequests');
  if (leaveAuth.success) {
    var pending = aceReadLeaveRequests_().filter(function(r) {
      return r.status === 'PENDING' && adminTeamAllowed_(leaveAuth.policy, r.team) && adminVjAllowed_(leaveAuth.policy, r.stageName, r.team);
    });
    if (pending.length) {
      var newest = pending.reduce(function(max, r) { return Math.max(max, aceBangkokMillis_(r.createdAt)); }, 0);
      items.push({ id: 'pending:' + pending.length + ':' + newest, kind: 'warning', icon: '📝', title: 'คำขอลา/สลับกะรออนุมัติ ' + pending.length + ' รายการ', body: pending.slice(0, 3).map(function(r) { return r.stageName + ' (' + r.startDate + ')'; }).join(', '), at: newest || nowMs, view: 'leaveRequests' });
    }
  }
  var lockAuth = requireAdminView_(sessionToken, ipAddress, 'accessControl');
  if (lockAuth.success) {
    var policy = getInactiveBlockPolicy_();
    if (policy.enabled || policy.autoBlockEnabled) {
      var near = aceFindAccountsNearLock_(aceReadRoster_(), loginTrackingReadMap_(getOrCreateLoginTrackingSheet_(), true).map, policy, now);
      if (lockAuth.policy && lockAuth.policy.custom) near = near.filter(function(n) { return adminTeamAllowed_(lockAuth.policy, n.account.team); });
      if (near.length) items.push({ id: 'nearlock:' + aceDateKey_(now) + ':' + near.length, kind: 'danger', icon: '⏳', title: 'VJ ใกล้ถูกระงับ ' + near.length + ' คน', body: near.slice(0, 4).map(function(n) { return n.account.stageName; }).join(', '), at: nowMs, view: 'accessControl' });
    }
  }
  if (auth.isSuperAdmin) {
    var health = aceQuickHealth_();
    if (health.missingTriggers.length) items.push({ id: 'triggers:' + health.missingTriggers.join(','), kind: 'danger', icon: '🩺', title: 'Trigger ของระบบยังติดตั้งไม่ครบ', body: 'ขาด: ' + health.missingTriggers.join(', ') + ' · เปิดหน้า "ตรวจสุขภาพระบบ" แล้วกดติดตั้ง', at: nowMs, view: 'systemTools:health' });
    if (health.errors24h > 0) items.push({ id: 'errors:' + aceDateKey_(now) + ':' + health.errors24h, kind: 'warning', icon: '🐞', title: 'มี Error ใหม่ ' + health.errors24h + ' รายการใน 24 ชม.', body: 'ดูรายละเอียดในเครื่องมือระบบ > Error', at: nowMs, view: 'systemTools:errors' });
  }
  return items;
}

/** ข้อมูลทั้งหมดของกระดิ่งแจ้งเตือน */
function getMyNotifications(sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดการแจ้งเตือน', function() {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var now = new Date(), items;
    if (auth.type === 'VJ') {
      var session = auth.session;
      var me = { stageName: session.userName, employeeId: session.employeeId, team: session.team };
      var leaves = aceReadLeaveRequests_().filter(function(r) {
        return aceIsOwnLeave_(r, session) || (r.type === 'SWAP' && normalizeMappingVjOwner_(r.swapWith) === normalizeMappingVjOwner_(session.userName));
      });
      var anns = getActiveAnnouncements_(session.userName, 'VJ');
      var monthNow = Utilities.formatDate(now, 'Asia/Bangkok', 'yyyy-MM');
      var monthNext = aceAddDays_(aceDateKey_(now), ACE_NOTIFY_SHIFT_AHEAD_DAYS_).slice(0, 7);
      var overrides = aceReadShiftOverrides_(monthNow).concat(monthNext !== monthNow ? aceReadShiftOverrides_(monthNext) : []);
      var nearLock = null;
      var policy = getInactiveBlockPolicy_();
      if (policy.enabled || policy.autoBlockEnabled) {
        var mine = aceReadRoster_().filter(function(p) { return normalizeMappingVjOwner_(p.stageName) === normalizeMappingVjOwner_(session.userName); });
        nearLock = aceFindAccountsNearLock_(mine, loginTrackingReadMap_(getOrCreateLoginTrackingSheet_(), true).map, policy, now)[0] || null;
      }
      items = aceBuildVjNotifications_({ me: me, leaves: leaves, announcements: anns && anns.success ? anns.list : [], overrides: overrides, nearLock: nearLock, now: now });
    } else {
      items = aceAdminNotifications_(sessionToken, ipAddress, auth, now);
    }
    items.sort(function(a, b) { return (b.at || 0) - (a.at || 0); });
    return { success: true, items: items.slice(0, ACE_NOTIFY_MAX_ITEMS_), serverTime: now.getTime(), userType: auth.type };
  });
}

// =====================================================================
// 🔐 VJ เปลี่ยนรหัสผ่านเองหลังเข้าสู่ระบบ (ต้องกรอกรหัสปัจจุบัน)
// =====================================================================
function changeMyPin(currentPin, newPin, confirmPin, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('เปลี่ยนรหัสผ่าน', function() {
    var auth = requireSession_(sessionToken, 'VJ', ipAddress);
    if (!auth.success) return auth;
    var pinError = aceValidateNewPin_(newPin, confirmPin);
    if (pinError) return { success: false, message: pinError };
    if (String(newPin) === String(currentPin == null ? '' : currentPin)) return { success: false, message: 'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสเดิม' };
    var limiterKey = (cleanStr_(auth.session.userName) + '|' + cleanStr_(auth.session.employeeId)).toLowerCase();
    if (isLoginRateLimited_('CHANGE_PIN', limiterKey)) return { success: false, message: 'กรอกรหัสเดิมผิดหลายครั้ง กรุณารอ 15 นาทีแล้วลองใหม่' };
    var lock = aceTryScriptLock_(10000);
    if (!lock) return { success: false, code: 'BUSY', message: ACE_BUSY_MESSAGE_ };
    var account;
    try {
      account = aceSessionAccount_(auth.session);
      if (!account || account.passIdx < 0) return { success: false, message: 'ไม่พบบัญชีหรือคอลัมน์รหัสผ่าน กรุณาติดต่อแอดมิน' };
      if (account.passwordIsHash || isStoredPasswordHash_(account.pin, false)) return { success: false, message: 'บัญชีนี้เก็บรหัสผ่านแบบเข้ารหัส ต้องให้แอดมินตั้งใหม่' };
      if (!account.pin || cleanStr_(currentPin) !== account.pin) {
        recordLoginFailure_('CHANGE_PIN', limiterKey);
        return { success: false, code: 'WRONG_PIN', message: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' };
      }
      clearLoginFailures_('CHANGE_PIN', limiterKey);
      var cell = account.sheet.getRange(account.rowNumber, account.passIdx + 1);
      if (cell.setNumberFormat) cell.setNumberFormat('@');
      cell.setValue(String(newPin));
      aceTouchSheet_(account.sheet);
    } finally { lock.releaseLock(); }
    writeLog_('VJ', account.stageName, 'PASSWORD_CHANGED_SELF', 'เปลี่ยนรหัสผ่านด้วยตัวเอง', ipAddress, deviceInfo);
    var email = aceAccountEmail_(account);
    if (email) {
      try {
        aceSendMail_(email, 'ACE Portal: รหัสผ่านถูกเปลี่ยน', aceMailShell_('รหัสผ่านถูกเปลี่ยน', '<p>รหัสผ่านของบัญชี <b>' + aceHtml_(account.stageName) + '</b> ถูกเปลี่ยนเมื่อ ' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm') + ' น.</p><p>ถ้าคุณไม่ได้เป็นคนเปลี่ยน กรุณาแจ้งแอดมินทันที</p>'));
      } catch (mailErr) { aceRecordError_('SERVER', 'changeMyPin.notify', mailErr, account.stageName); }
    }
    return { success: true, message: 'เปลี่ยนรหัสผ่านแล้ว ครั้งหน้าเข้าสู่ระบบด้วยรหัสใหม่' };
  });
}

// =====================================================================
// 🩺 ตรวจสุขภาพระบบ (Super Admin)
// =====================================================================
function aceExpectedTriggers_() {
  var list = [{ handler: 'aceOnSpreadsheetChange', label: 'ล้างแคชเมื่อแทรก/ลบแถวหรือชีต (onChange)' }, { handler: ACE_LOCK_WARNING_TRIGGER_HANDLER_, label: 'อีเมลเตือนก่อนบัญชีถูกระงับ (ทุกวัน 09:00)' }];
  try { if (aceReadBackupSettings_().enabled) list.push({ handler: ACE_BACKUP_TRIGGER_HANDLER_, label: 'สำรองข้อมูลอัตโนมัติ' }); } catch (ignore) {}
  try { if (aceReadReportSettings_().enabled) list.push({ handler: ACE_REPORT_TRIGGER_HANDLER_, label: 'ส่งรายงานทางอีเมล' }); } catch (ignore) {}
  return list;
}

/** รายชื่อ trigger ที่ติดตั้งอยู่ (จำไว้ 10 นาที เพราะ getProjectTriggers ช้า) */
function aceInstalledTriggerHandlers_(fresh) {
  var cache = CacheService.getScriptCache();
  if (!fresh) { try { var hit = cache.get(ACE_HEALTH_TRIGGER_CACHE_KEY_); if (hit) return JSON.parse(hit); } catch (ignore) {} }
  var handlers = [];
  try { handlers = ScriptApp.getProjectTriggers().map(function(t) { return t.getHandlerFunction(); }); } catch (ignore) { return null; }
  try { cache.put(ACE_HEALTH_TRIGGER_CACHE_KEY_, JSON.stringify(handlers), 600); } catch (ignore) {}
  return handlers;
}

function aceErrorsLast24h_() {
  var sheet = aceSheetByName_(SpreadsheetApp.getActiveSpreadsheet(), ACE_ERROR_SHEET_NAME_);
  if (!sheet) return 0;
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;
  var start = Math.max(2, lastRow - 499);
  var dayAgo = Utilities.formatDate(new Date(Date.now() - 86400000), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
  return sheet.getRange(start, 2, lastRow - start + 1, 1).getDisplayValues().filter(function(r) { return r[0] >= dayAgo; }).length;
}

/** ตรวจแบบเร็ว (ใช้ในกระดิ่งแจ้งเตือน): trigger ที่ขาด + จำนวน Error 24 ชม. */
function aceQuickHealth_() {
  var installed = aceInstalledTriggerHandlers_(false);
  var missing = installed ? aceExpectedTriggers_().filter(function(t) { return installed.indexOf(t.handler) < 0; }).map(function(t) { return t.label; }) : [];
  var errors = 0;
  try { errors = aceErrorsLast24h_(); } catch (ignore) {}
  return { missingTriggers: missing, errors24h: errors };
}

function getSystemHealthForAdmin(sessionToken, ipAddress) {
  return aceSafeEndpoint_('ตรวจสุขภาพระบบ', function() {
    var auth = requireSuperAdminSession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var checks = [];
    var add = function(group, label, status, detail) { checks.push({ group: group, label: label, status: status, detail: detail || '' }); };
    // 1) trigger
    var installed = aceInstalledTriggerHandlers_(true);
    if (!installed) add('trigger', 'อ่านรายการ trigger', 'error', 'ยังไม่ได้ให้สิทธิ์ ScriptApp: เจ้าของต้องรัน aceSetupPermissions ในหน้า Apps Script');
    else aceExpectedTriggers_().forEach(function(t) { add('trigger', t.label, installed.indexOf(t.handler) >= 0 ? 'ok' : 'error', installed.indexOf(t.handler) >= 0 ? 'ติดตั้งแล้ว' : 'ยังไม่ได้ติดตั้ง'); });
    // 2) อีเมล
    try {
      var quota = MailApp.getRemainingDailyQuota();
      add('service', 'โควตาอีเมลวันนี้', quota > 20 ? 'ok' : (quota > 0 ? 'warning' : 'error'), 'ส่งได้อีก ' + quota + ' ฉบับ');
    } catch (mailErr) { add('service', 'โควตาอีเมลวันนี้', 'warning', 'ยังไม่ได้ให้สิทธิ์ส่งอีเมล (รัน aceSetupPermissions)'); }
    // 3) แคช
    try {
      var cache = CacheService.getScriptCache(), probe = aceNewGen_();
      cache.put('ACE_HEALTH_PROBE', probe, 60);
      add('service', 'แคชของระบบ (CacheService)', cache.get('ACE_HEALTH_PROBE') === probe ? 'ok' : 'warning', cache.get('ACE_HEALTH_PROBE') === probe ? 'ทำงานปกติ' : 'อ่านค่าที่เพิ่งเขียนไม่ได้');
    } catch (cacheErr) { add('service', 'แคชของระบบ (CacheService)', 'error', aceErrorText_(cacheErr)); }
    // 4) ลิงก์เว็บแอป (ใช้ในอีเมลรีเซ็ตรหัสผ่าน)
    var url = aceWebAppUrl_();
    add('service', 'ลิงก์เว็บแอป', url ? 'ok' : 'warning', url ? 'พร้อมใช้ในอีเมลรีเซ็ตรหัสผ่าน' : 'ยังไม่ได้ Deploy เป็นเว็บแอป ลิงก์รีเซ็ตรหัสผ่านจะใช้ไม่ได้');
    // 5) สำรองข้อมูล
    try {
      var backup = aceReadBackupSettings_();
      if (!backup.enabled) add('data', 'สำรองข้อมูลอัตโนมัติ', 'warning', 'ปิดอยู่ แนะนำให้เปิดในเครื่องมือระบบ');
      else {
        var lastMs = aceBangkokMillis_(backup.lastRunAt);
        var stale = !lastMs || Date.now() - lastMs > 2 * 86400000;
        add('data', 'สำรองข้อมูลอัตโนมัติ', backup.lastStatus === 'FAILED' || backup.lastStatus === 'PARTIAL' || stale ? 'warning' : 'ok', backup.lastRunAt ? 'ล่าสุด ' + backup.lastRunAt + (backup.lastMessage ? ' · ' + backup.lastMessage : '') : 'ยังไม่เคยสำรอง');
      }
    } catch (backupErr) { add('data', 'สำรองข้อมูลอัตโนมัติ', 'warning', aceErrorText_(backupErr)); }
    // 6) ขนาดไฟล์หลัก (Google Sheets รับได้ 10 ล้านเซลล์ต่อไฟล์)
    var sheetsInfo = [];
    try {
      var ss = SpreadsheetApp.getActiveSpreadsheet(), totalCells = 0;
      ss.getSheets().forEach(function(sheet) {
        var rows = sheet.getMaxRows(), cols = sheet.getMaxColumns();
        totalCells += rows * cols;
        sheetsInfo.push({ name: sheet.getName(), rows: sheet.getLastRow(), cells: rows * cols });
      });
      sheetsInfo.sort(function(a, b) { return b.cells - a.cells; });
      var pct = Math.round(totalCells / ACE_HEALTH_CELL_LIMIT_ * 1000) / 10;
      add('data', 'ขนาดไฟล์หลัก', pct >= 90 ? 'error' : (pct >= 70 ? 'warning' : 'ok'), totalCells.toLocaleString() + ' เซลล์ (' + pct + '% ของ 10 ล้าน)' + (pct >= 70 ? ' · ลบแถวว่าง/ล้าง Log เก่าเพื่อลดขนาด' : ''));
    } catch (sizeErr) { add('data', 'ขนาดไฟล์หลัก', 'warning', aceErrorText_(sizeErr)); }
    // 7) Error 24 ชม.
    try {
      var errors = aceErrorsLast24h_();
      add('data', 'Error ใน 24 ชม.', errors === 0 ? 'ok' : (errors < 20 ? 'warning' : 'error'), errors + ' รายการ');
    } catch (errReadErr) { add('data', 'Error ใน 24 ชม.', 'warning', aceErrorText_(errReadErr)); }
    var summary = { ok: 0, warning: 0, error: 0 };
    checks.forEach(function(c) { summary[c.status] = (summary[c.status] || 0) + 1; });
    return { success: true, checks: checks, summary: summary, largestSheets: sheetsInfo.slice(0, 8), checkedAt: Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss') };
  });
}

/** ติดตั้ง trigger ที่ขาด (ใช้สิทธิ์ที่เจ้าของให้ไว้แล้ว ถ้ายังไม่เคยให้ ต้องรัน aceSetupPermissions เอง) */
function repairSystemTriggersForAdmin(sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('ติดตั้ง trigger', function() {
    var auth = requireSuperAdminSession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var done = [];
    try {
      done.push('onChange: ' + aceEnsureChangeTrigger_());
      var installed = aceInstalledTriggerHandlers_(true) || [];
      if (installed.indexOf(ACE_LOCK_WARNING_TRIGGER_HANDLER_) < 0) { aceSyncDailyTrigger_(ACE_LOCK_WARNING_TRIGGER_HANDLER_, true, 9); done.push('เตือนก่อนถูกระงับ: ติดตั้งแล้ว'); }
      var backup = aceReadBackupSettings_();
      if (backup.enabled && installed.indexOf(ACE_BACKUP_TRIGGER_HANDLER_) < 0) { aceSyncDailyTrigger_(ACE_BACKUP_TRIGGER_HANDLER_, true, backup.hour); done.push('สำรองข้อมูล: ติดตั้งแล้ว'); }
      var report = aceReadReportSettings_();
      if (report.enabled && installed.indexOf(ACE_REPORT_TRIGGER_HANDLER_) < 0) { aceSyncDailyTrigger_(ACE_REPORT_TRIGGER_HANDLER_, true, report.hour); done.push('รายงานอีเมล: ติดตั้งแล้ว'); }
    } catch (err) {
      return { success: false, message: 'ติดตั้งไม่ได้: ' + aceErrorText_(err) + ' · ให้เจ้าของสคริปต์รัน aceSetupPermissions ในหน้า Apps Script 1 ครั้ง' };
    }
    try { CacheService.getScriptCache().remove(ACE_HEALTH_TRIGGER_CACHE_KEY_); } catch (ignore) {}
    writeLog_('ADMIN', auth.session.userName, 'SYSTEM_TRIGGERS_REPAIRED', done.join(' · '), ipAddress, deviceInfo);
    var out = getSystemHealthForAdmin(sessionToken, ipAddress);
    out.message = 'ตรวจและติดตั้ง trigger แล้ว: ' + done.join(' · ');
    return out;
  });
}
