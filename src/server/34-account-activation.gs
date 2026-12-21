// =====================================================================
// 🪪 เปิดใช้งานบัญชีครั้งแรก (VJ)
// VJ ที่ยังไม่เคยเปิดใช้งานจะต้องทำ 3 ขั้นก่อนใช้ระบบ:
//   1) ตรวจข้อมูลตัวเอง (ชื่อจริง ทีม กะ รหัสพนักงาน) ว่าถูกต้อง
//   2) ตั้งรหัสผ่านใหม่แทนรหัสที่แอดมินให้ (เก็บแบบข้อความล้วนตามเดิม แอดมินยังดูได้)
//   3) ยอมรับเงื่อนไขการใช้งาน
//   + ผูก LINE (ไม่บังคับ ถ้าเชื่อม LINE OA แล้ว)
// ตั้งค่าใน Script Property ACE_ACTIVATION_V1 (ปิดไว้ก่อนจนกว่า Super Admin จะเปิด)
// ประวัติการเปิดใช้งานเก็บในชีต ACE_Account_Activation
// =====================================================================
var ACE_ACTIVATION_PROPERTY_ = 'ACE_ACTIVATION_V1';
var ACE_ACTIVATION_SHEET_ = 'ACE_Account_Activation';
var ACE_ACTIVATION_HEADERS_ = ['Account Key', 'Employee ID', 'Stage Name', 'Team', 'Activated At', 'Terms Version', 'IP', 'Device', 'Status'];
var ACE_ACTIVATION_DEFAULT_TERMS_ = [
  'ข้อมูลยอด KPI รายได้ และข้อมูลส่วนตัวในระบบเป็นความลับของบริษัท ห้ามเผยแพร่หรือส่งต่อ',
  'ห้ามบอกรหัสผ่านหรือให้ผู้อื่นใช้บัญชีของคุณ หากสงสัยว่ารหัสรั่วให้แจ้งแอดมินทันที',
  'การเข้าใช้งานถูกบันทึก (เวลา อุปกรณ์) เพื่อความปลอดภัยของบัญชี',
  'บริษัทใช้ข้อมูลของคุณเพื่อการบริหารงานภายในตาม พ.ร.บ.คุ้มครองข้อมูลส่วนบุคคล (PDPA)'
].join('\n');

function aceActivationDefaultSettings_() {
  return { enabled: false, requirePinChange: true, offerLine: true, termsVersion: 1, termsText: ACE_ACTIVATION_DEFAULT_TERMS_ };
}
function aceActivationNormalizeSettings_(s) {
  var d = aceActivationDefaultSettings_();
  s = s || {};
  var terms = String(s.termsText == null ? d.termsText : s.termsText).replace(/\r/g, '').slice(0, 4000).trim();
  var version = Math.floor(Number(s.termsVersion));
  return {
    enabled: s.enabled === true,
    requirePinChange: s.requirePinChange !== false,
    offerLine: s.offerLine !== false,
    termsVersion: version >= 1 && version <= 9999 ? version : 1,
    termsText: terms || d.termsText
  };
}
function aceActivationReadSettings_() {
  // แดชบอร์ด VJ เรียกทุกครั้ง: จำไว้ใน ScriptCache 10 นาที (ล้างเมื่อบันทึกตั้งค่า)
  var cache = CacheService.getScriptCache(), raw = cache.get(ACE_ACTIVATION_PROPERTY_ + '_C');
  if (raw === null || raw === undefined) {
    raw = aceScriptProps_().getProperty(ACE_ACTIVATION_PROPERTY_) || '';
    try { cache.put(ACE_ACTIVATION_PROPERTY_ + '_C', raw || '{}', 600); } catch (ignore) {}
  }
  if (!raw || raw === '{}') return aceActivationDefaultSettings_();
  try { return aceActivationNormalizeSettings_(JSON.parse(raw)); } catch (e) { return aceActivationDefaultSettings_(); }
}
function aceActivationKey_(employeeId, stageName) {
  return (cleanStr_(employeeId) || '-').toLowerCase() + '|' + normalizeMappingVjOwner_(stageName);
}
function aceActivationSheet_(create) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  // ใช้ getSheetByName ตรงๆ เพราะ aceSheetByName_ จำผล "ไม่พบ" ไว้
  var sheet = ss.getSheetByName(ACE_ACTIVATION_SHEET_);
  if (!sheet && create) {
    sheet = ss.insertSheet(ACE_ACTIVATION_SHEET_);
    sheet.getRange(1, 1, 1, ACE_ACTIVATION_HEADERS_.length).setValues([ACE_ACTIVATION_HEADERS_]);
    if (sheet.setFrozenRows) sheet.setFrozenRows(1);
  }
  return sheet;
}
/** { key: {rowNumber, activatedAt, termsVersion, status} } เฉพาะแถวล่าสุดของแต่ละบัญชี */
function aceActivationReadMap_() {
  var sheet = aceActivationSheet_(false), out = Object.create(null);
  if (!sheet) return out;
  // อ่านผ่านแคชชีต (ล้างทุกครั้งที่เขียน) เพราะแดชบอร์ด VJ เรียกทุกครั้งที่เปิด
  var values = getCachedSheetValues_(sheet, 'activation', ACE_ACTIVATION_HEADERS_.length, 120);
  values.slice(1).forEach(function(r, i) {
    var key = cleanStr_(r[0]).toLowerCase();
    if (!key) return;
    out[key] = {
      rowNumber: i + 2,
      activatedAt: r[4] instanceof Date ? Utilities.formatDate(r[4], 'Asia/Bangkok', 'yyyy-MM-dd HH:mm') : cleanStr_(r[4]),
      termsVersion: Number(r[5]) || 0,
      status: cleanStr_(r[8]).toUpperCase() || 'ACTIVATED'
    };
  });
  return out;
}
/** ต้องเปิดใช้งานไหม: ยังไม่เคย, ถูกแอดมินรีเซ็ต, หรือเงื่อนไขเปลี่ยนเวอร์ชัน */
function aceActivationNeeded_(entry, settings) {
  if (!settings.enabled) return false;
  if (!entry || entry.status !== 'ACTIVATED') return true;
  return entry.termsVersion < settings.termsVersion;
}
function aceActivationStatusFor_(profile) {
  try {
    var settings = aceActivationReadSettings_();
    if (!settings.enabled) return { required: false };
    var entry = aceActivationReadMap_()[aceActivationKey_(profile.employeeId, profile.stageName)];
    if (!aceActivationNeeded_(entry, settings)) return { required: false };
    return {
      required: true,
      termsOnly: !!(entry && entry.status === 'ACTIVATED'),
      requirePinChange: settings.requirePinChange && !(entry && entry.status === 'ACTIVATED'),
      offerLine: settings.offerLine && typeof aceLineToken_ === 'function' && !!aceLineToken_(),
      termsVersion: settings.termsVersion,
      termsText: settings.termsText
    };
  } catch (err) {
    aceRecordError_('SERVER', 'aceActivationStatusFor_', err, profile && profile.stageName);
    return { required: false };
  }
}

/** ข้อมูลสำหรับหน้าจอเปิดใช้งานของ VJ ที่ล็อกอินอยู่ */
function getMyActivation(sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดขั้นตอนเปิดใช้งาน', function() {
    var auth = requireSession_(sessionToken, 'VJ', ipAddress);
    if (!auth.success) return auth;
    var account = aceSessionAccount_(auth.session, true);
    if (!account) return { success: false, message: 'ไม่พบบัญชีของคุณในชีตรายชื่อ กรุณาติดต่อแอดมิน' };
    var status = aceActivationStatusFor_(account);
    status.success = true;
    status.profile = { stageName: account.stageName, fullName: account.fullName, team: account.team, shift: account.shift, role: account.role, employeeId: account.employeeId };
    return status;
  });
}

/** payload: { confirmIdentity:true, newPin, confirmPin, acceptTerms:true, termsVersion } */
function completeMyActivation(payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('เปิดใช้งานบัญชี', function() {
    var auth = requireSession_(sessionToken, 'VJ', ipAddress);
    if (!auth.success) return auth;
    payload = payload || {};
    var settings = aceActivationReadSettings_();
    var account = aceSessionAccount_(auth.session, false);
    if (!account) return { success: false, message: 'ไม่พบบัญชีของคุณในชีตรายชื่อ กรุณาติดต่อแอดมิน' };
    var key = aceActivationKey_(account.employeeId, account.stageName);
    var entry = aceActivationReadMap_()[key];
    if (!aceActivationNeeded_(entry, settings)) return { success: true, alreadyDone: true, message: 'บัญชีนี้เปิดใช้งานแล้ว' };
    var termsOnly = !!(entry && entry.status === 'ACTIVATED');
    if (!termsOnly && payload.confirmIdentity !== true) return { success: false, code: 'IDENTITY', message: 'กรุณายืนยันว่าข้อมูลของคุณถูกต้อง' };
    if (payload.acceptTerms !== true || Number(payload.termsVersion) !== settings.termsVersion) return { success: false, code: 'TERMS', message: 'กรุณาอ่านและยอมรับเงื่อนไขการใช้งานฉบับล่าสุด' };
    var pinChanged = false;
    if (!termsOnly && settings.requirePinChange) {
      var pinError = aceValidateNewPin_(payload.newPin, payload.confirmPin);
      if (pinError) return { success: false, code: 'PIN', message: pinError };
      if (account.passIdx < 0) return { success: false, message: 'ไม่พบคอลัมน์รหัสผ่าน กรุณาติดต่อแอดมิน' };
      if (account.passwordIsHash || isStoredPasswordHash_(account.pin, false)) return { success: false, message: 'บัญชีนี้เก็บรหัสผ่านแบบเข้ารหัส ต้องให้แอดมินตั้งใหม่' };
      if (String(payload.newPin) === account.pin) return { success: false, code: 'PIN', message: 'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสเดิมที่แอดมินให้' };
    }
    var lock = aceTryScriptLock_(10000);
    if (!lock) return { success: false, code: 'BUSY', message: ACE_BUSY_MESSAGE_ };
    try {
      if (!termsOnly && settings.requirePinChange) {
        // เก็บเป็นข้อความล้วนตามที่เจ้าของระบบเลือก (แอดมินดูรหัสได้)
        var cell = account.sheet.getRange(account.rowNumber, account.passIdx + 1);
        if (cell.setNumberFormat) cell.setNumberFormat('@');
        cell.setValue(String(payload.newPin));
        invalidateCachedSheetValues_(account.sheet, 'vj_roster', 14);
        pinChanged = true;
      }
      var sheet = aceActivationSheet_(true);
      var row = [key, account.employeeId, account.stageName, account.team, new Date(), settings.termsVersion, cleanStr_(ipAddress).slice(0, 60), cleanStr_(deviceInfo).slice(0, 200), 'ACTIVATED'];
      var target = sheet.getRange(entry ? entry.rowNumber : sheet.getLastRow() + 1, 1, 1, row.length);
      target.setValues([row]);
      invalidateCachedSheetValues_(sheet, 'activation', ACE_ACTIVATION_HEADERS_.length);
      if (typeof aceTouchSheet_ === 'function') aceTouchSheet_(sheet);
    } finally { lock.releaseLock(); }
    writeLog_('VJ', account.stageName, 'ACCOUNT_ACTIVATED', termsOnly ? 'ยอมรับเงื่อนไขฉบับที่ ' + settings.termsVersion : 'เปิดใช้งานบัญชีครั้งแรก' + (pinChanged ? ' · ตั้งรหัสผ่านใหม่' : '') + ' · เงื่อนไขฉบับที่ ' + settings.termsVersion, ipAddress, deviceInfo);
    return { success: true, pinChanged: pinChanged, message: termsOnly ? 'ยอมรับเงื่อนไขแล้ว' : 'เปิดใช้งานบัญชีเรียบร้อย' + (pinChanged ? ' ครั้งหน้าเข้าสู่ระบบด้วยรหัสใหม่' : '') };
  });
}

// ---------- แอดมิน ----------
/** รายชื่อ VJ (Active) พร้อมสถานะเปิดใช้งาน ตามสิทธิ์ทีม/VJ ของแอดมิน */
function getActivationAdminSummary(sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดสถานะเปิดใช้งานบัญชี', function() {
    var auth = requireAdminView_(sessionToken, ipAddress, 'loginTracker');
    if (!auth.success) return auth;
    var policy = auth.isSuperAdmin ? null : (auth.policy || null);
    var settings = aceActivationReadSettings_();
    var map = aceActivationReadMap_();
    var rows = aceReadRoster_().filter(function(p) {
      return isActiveVjStatus_(p.status) && adminTeamAllowed_(policy, p.team) && adminVjAllowed_(policy, p.stageName, p.team);
    }).map(function(p) {
      var entry = map[aceActivationKey_(p.employeeId, p.stageName)];
      var state = !entry || entry.status !== 'ACTIVATED' ? (entry ? 'RESET' : 'PENDING') : (entry.termsVersion < settings.termsVersion ? 'TERMS_OUTDATED' : 'ACTIVATED');
      return { stageName: p.stageName, employeeId: cleanStr_(p.employeeId), team: p.team, state: state, activatedAt: entry ? entry.activatedAt : '', termsVersion: entry ? entry.termsVersion : 0 };
    });
    var counts = { total: rows.length, activated: 0, pending: 0 };
    rows.forEach(function(r) { if (r.state === 'ACTIVATED') counts.activated++; else counts.pending++; });
    return { success: true, isSuperAdmin: !!auth.isSuperAdmin, settings: settings, counts: counts, rows: rows };
  });
}
function saveActivationSettings(payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บันทึกตั้งค่าเปิดใช้งานบัญชี', function() {
    var auth = requireSuperAdminSession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var before = aceActivationReadSettings_();
    var next = aceActivationNormalizeSettings_(Object.assign({}, before, payload || {}));
    // แก้ข้อความเงื่อนไข = ขึ้นเวอร์ชันใหม่ ทุกคนต้องกดยอมรับอีกครั้ง
    if (payload && payload.bumpTerms === true) next.termsVersion = before.termsVersion + 1;
    else next.termsVersion = before.termsVersion;
    aceScriptProps_().setProperty(ACE_ACTIVATION_PROPERTY_, JSON.stringify(next));
    CacheService.getScriptCache().remove(ACE_ACTIVATION_PROPERTY_ + '_C');
    writeLog_('ADMIN', auth.session.userName, 'ACTIVATION_SETTINGS', 'เปิดใช้งานครั้งแรก ' + (next.enabled ? 'เปิด' : 'ปิด') + ' · บังคับตั้งรหัสใหม่ ' + (next.requirePinChange ? 'ใช่' : 'ไม่') + ' · เงื่อนไขฉบับที่ ' + next.termsVersion, ipAddress, deviceInfo);
    var res = getActivationAdminSummary(sessionToken, ipAddress);
    res.message = 'บันทึกแล้ว';
    return res;
  });
}
/** ให้ VJ คนนี้ต้องเปิดใช้งานใหม่ (เช่น ส่งรหัสใหม่ให้แล้ว) */
function resetAccountActivation(employeeId, stageName, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('รีเซ็ตการเปิดใช้งาน', function() {
    var auth = requireAdminView_(sessionToken, ipAddress, 'loginTracker');
    if (!auth.success) return auth;
    var account = aceFindVjAccount_(stageName, employeeId, true);
    if (!account) return { success: false, message: 'ไม่พบบัญชีนี้' };
    var policy = auth.isSuperAdmin ? null : (auth.policy || null);
    if (!adminTeamAllowed_(policy, account.team) || !adminVjAllowed_(policy, account.stageName, account.team)) return { success: false, message: 'คุณไม่มีสิทธิ์จัดการบัญชีนี้' };
    var entry = aceActivationReadMap_()[aceActivationKey_(account.employeeId, account.stageName)];
    if (entry) {
      var sheet = aceActivationSheet_(false);
      sheet.getRange(entry.rowNumber, 9).setValue('RESET');
      invalidateCachedSheetValues_(sheet, 'activation', ACE_ACTIVATION_HEADERS_.length);
    }
    writeLog_('ADMIN', auth.session.userName, 'ACTIVATION_RESET', 'ให้ ' + account.stageName + ' เปิดใช้งานบัญชีใหม่', ipAddress, deviceInfo);
    var res = getActivationAdminSummary(sessionToken, ipAddress);
    res.message = 'รีเซ็ตแล้ว ' + account.stageName + ' ต้องเปิดใช้งานใหม่ตอนเข้าสู่ระบบครั้งถัดไป';
    return res;
  });
}
