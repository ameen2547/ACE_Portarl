// =====================================================================
// 📜 ประวัติการแก้ไข (Audit log): ใคร แก้อะไร เมื่อไร
// - ทุกการกระทำที่ "เปลี่ยนข้อมูล" ผ่านหน้าเว็บ (จาก writeLog_) ถูกคัดลอกมาเก็บในชีต Audit_Log
//   ซึ่งไม่ถูกลบตามรอบ 60 วันของ Logs (เก็บ 1 ปี / สูงสุด ~50,000 แถว)
// - การแก้ไขเซลล์ตรงในชีต (onEdit) ก็ถูกบันทึกพร้อมค่าเดิม → ค่าใหม่
// - ดูได้ที่ 🧰 เครื่องมือระบบ > 📜 ประวัติการแก้ไข (Super Admin)
// =====================================================================
var ACE_AUDIT_SHEET_NAME_ = 'Audit_Log';
var ACE_AUDIT_HEADERS_ = ['Timestamp', 'Source', 'User_Type', 'User', 'Action', 'Category', 'Target', 'Before', 'After', 'Details', 'IP', 'Device'];
var ACE_AUDIT_MAX_ROWS_ = 50000;
var ACE_AUDIT_TRIM_ROWS_ = 5000;
var ACE_AUDIT_READ_MAX_ = 20000;
// การกระทำที่เปลี่ยนข้อมูล หรือเปิดดูข้อมูลลับ (รหัสผ่าน)
var ACE_AUDIT_ACTION_RE_ = /(UPDATE|SAVE|DELETE|ADDED|CREATE|IMPORT|REMOVED|MOVED|CLEARED|CONFIGURED|DISABLED|ENABLED|UNBLOCK|AUTO_BLOCK|REVOKED|RESET_DONE|REPAIRED|CHANGED|APPROVED|REJECTED|CANCELLED|REVIEWED|^PASSWORD_VIEW$|ACCOUNT_SOUND_PASSWORD_VIEW|2FA|GOAL|DATA_BACKUP|LOGIN_ACCOUNT_)/;
// ชีตที่ไม่ต้องบันทึกเมื่อแก้ในชีตเอง (ชีตบันทึก/ระบบ)
var ACE_AUDIT_SKIP_SHEETS_ = { 'audit_log': 1, 'logs': 1, 'system_errors': 1 };

function aceAuditCategory_(action) {
  var a = String(action || '').toUpperCase();
  var map = [
    [/SHEET_EDIT/, 'แก้ในชีตโดยตรง'], [/2FA/, 'ยืนยันตัวตน 2 ชั้น'], [/PASSWORD|PIN/, 'รหัสผ่าน'], [/PERMISSION|ACCESS|SESSION|BLOCK|LOGIN_/, 'สิทธิ์และการเข้าถึง'],
    [/ATTENDANCE|LEAVE/, 'เข้างาน/ลา'], [/GOAL/, 'เป้าหมาย'], [/ANNOUNCEMENT/, 'ประกาศ'], [/CALENDAR|SHIFT/, 'ปฏิทินกะ'],
    [/MAPPING|TEAM_PROFILE|PROFILE/, 'ข้อมูล VJ/ทีม'], [/REPORT|ALERT|BACKUP|RESOURCE|TRIGGER|ERRORS|VERSION|PORTAL|ASSISTANT|FILTER/, 'ตั้งค่าระบบ']
  ];
  for (var i = 0; i < map.length; i++) if (map[i][0].test(a)) return map[i][1];
  return 'อื่น ๆ';
}

function aceShouldAudit_(action) {
  return ACE_AUDIT_ACTION_RE_.test(String(action || '').toUpperCase()) && !/DENIED|NOT_FOUND|_VIEW_DENIED/.test(String(action || '').toUpperCase());
}

/** แยก "ค่าเดิม → ค่าใหม่" จากข้อความรายละเอียด ถ้ามี (แยกออกมาเพื่อทดสอบ) */
function aceAuditSplitChange_(details) {
  var text = String(details || '');
  var m = text.match(/^(.*?)\s*·?\s*([^·]*?)\s*(?:→|->)\s*([^·]*)$/);
  if (!m) return { target: text.slice(0, 200), before: '', after: '' };
  return { target: m[1].replace(/\s*·\s*$/, '').slice(0, 200), before: m[2].trim().slice(0, 300), after: m[3].trim().slice(0, 300) };
}

function aceGetAuditSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, ACE_AUDIT_SHEET_NAME_);
  if (!sheet) {
    sheet = aceInsertSheet_(ss, ACE_AUDIT_SHEET_NAME_);
    sheet.getRange(1, 1, 1, ACE_AUDIT_HEADERS_.length).setValues([ACE_AUDIT_HEADERS_]).setFontWeight('bold').setBackground('#f3f4f6');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function aceAppendAudit_(row) {
  var sheet = aceGetAuditSheet_();
  sheet.appendRow(row.map(function(v) { return typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v; }));
  // ตัดแถวเก่าเป็นครั้งคราว (ไม่ต้องตรวจทุกครั้ง)
  if (Math.random() < 0.02) {
    var last = sheet.getLastRow();
    if (last > ACE_AUDIT_MAX_ROWS_) sheet.deleteRows(2, ACE_AUDIT_TRIM_ROWS_);
  }
}

/** เรียกจาก writeLog_: บันทึกเฉพาะการกระทำที่เปลี่ยนข้อมูล */
function aceAuditFromLog_(nowStr, userType, userName, action, details, ipAddress, deviceInfo) {
  if (!aceShouldAudit_(action)) return;
  try {
    var change = aceAuditSplitChange_(details);
    aceAppendAudit_([nowStr, 'WEB', userType || 'SYSTEM', userName || '-', action, aceAuditCategory_(action), change.target, change.before, change.after, String(details || '').slice(0, 1000), ipAddress || '-', String(deviceInfo || '-').slice(0, 200)]);
  } catch (err) { aceLog_('Error writing audit: ' + err); }
}

function aceCellText_(value) {
  if (value === undefined || value === null) return '';
  if (value instanceof Date) return Utilities.formatDate(value, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
  return String(value).slice(0, 300);
}

/** เรียกจาก onEdit: บันทึกการแก้เซลล์ในชีตโดยตรง */
function aceAuditSheetEdit_(e) {
  if (!e || !e.range) return;
  var sheet = e.range.getSheet();
  var name = sheet.getName();
  if (ACE_AUDIT_SKIP_SHEETS_[String(name).toLowerCase()]) return;
  var user = '';
  try { user = (e.user && e.user.getEmail && e.user.getEmail()) || Session.getActiveUser().getEmail() || ''; } catch (ignore) {}
  var single = e.range.getNumRows() === 1 && e.range.getNumColumns() === 1;
  var before = single ? aceCellText_(e.oldValue) : '';
  var after = single ? aceCellText_(e.value !== undefined ? e.value : e.range.getValue()) : '(แก้ ' + e.range.getNumRows() + '×' + e.range.getNumColumns() + ' เซลล์)';
  var header = '';
  try { if (e.range.getRow() > 1) header = cleanStr_(sheet.getRange(1, e.range.getColumn()).getDisplayValue()); } catch (ignore) {}
  var target = name + '!' + e.range.getA1Notation() + (header ? ' (' + header + ')' : '');
  aceAppendAudit_([Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss'), 'SHEET', 'SHEET', user || 'ไม่ทราบ (ผู้แก้ไม่ได้อยู่ในโดเมนเดียวกัน)', 'SHEET_EDIT', aceAuditCategory_('SHEET_EDIT'), target, before, after, '', '-', 'Google Sheets']);
}

/** กรองรายการ (แยกออกมาเพื่อทดสอบ) */
function aceFilterAuditRows_(rows, f) {
  f = f || {};
  var q = cleanStr_(f.query).toLowerCase(), user = cleanStr_(f.user).toLowerCase();
  return rows.filter(function(r) {
    var day = String(r.time).slice(0, 10);
    if (f.from && day < f.from) return false;
    if (f.to && day > f.to) return false;
    if (f.category && r.category !== f.category) return false;
    if (f.source && r.source !== f.source) return false;
    if (user && String(r.user).toLowerCase().indexOf(user) < 0) return false;
    if (q && [r.action, r.target, r.before, r.after, r.details, r.user].join(' ').toLowerCase().indexOf(q) < 0) return false;
    return true;
  });
}

function getAuditLogForAdmin(filters, page, sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var sheet = aceSheetByName_(SpreadsheetApp.getActiveSpreadsheet(), ACE_AUDIT_SHEET_NAME_);
  if (!sheet || sheet.getLastRow() < 2) return { success: true, rows: [], total: 0, page: 1, pages: 1, categories: [] };
  var last = sheet.getLastRow(), count = Math.min(ACE_AUDIT_READ_MAX_, last - 1);
  var values = sheet.getRange(last - count + 1, 1, count, ACE_AUDIT_HEADERS_.length).getDisplayValues();
  var rows = [];
  for (var i = values.length - 1; i >= 0; i--) {
    var v = values[i];
    rows.push({ time: v[0], source: v[1], userType: v[2], user: v[3], action: v[4], category: v[5], target: v[6], before: v[7], after: v[8], details: v[9], ip: v[10], device: v[11] });
  }
  var categories = {};
  rows.forEach(function(r) { if (r.category) categories[r.category] = true; });
  var filtered = aceFilterAuditRows_(rows, filters || {});
  var size = 50, pages = Math.max(1, Math.ceil(filtered.length / size));
  var p = Math.max(1, Math.min(pages, Math.floor(Number(page) || 1)));
  return { success: true, rows: filtered.slice((p - 1) * size, p * size), total: filtered.length, page: p, pages: pages, categories: Object.keys(categories).sort(), scanned: rows.length };
}
