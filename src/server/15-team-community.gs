
// =====================================================================
// 🏅 อันดับ VJ ประจำเดือน · 📅 ปฏิทินกะงาน · 👤 โปรไฟล์ของฉัน
// 🔑 ขอรีเซ็ตรหัสผ่านทางอีเมล · ⏳ แจ้งเตือนก่อนบัญชีถูกล็อก
// =====================================================================
var ACE_PROFILE_SHEET_NAME_ = 'VJ_Profiles';
var ACE_PROFILE_HEADERS_ = ['Account_Key', 'Employee_ID', 'Stage_Name', 'Team', 'Nickname', 'Display_Name', 'Phone', 'Email', 'Line_ID', 'Avatar_URL', 'Bio', 'Updated_At'];
var ACE_PROFILE_FIELDS_ = { nickname: 4, displayName: 5, phone: 6, email: 7, lineId: 8, avatarUrl: 9, bio: 10 };
// VJ แก้เองได้เฉพาะอีเมล (ใช้รีเซ็ตรหัส/แจ้งเตือน) และแนะนำตัว: ชื่อ/เบอร์/LINE/รูป ไม่ให้แก้แล้ว
// รูปโปรไฟล์ใช้รูปจาก TikTok ID เสมอ
var ACE_PROFILE_EDITABLE_ = ['email', 'bio'];
var ACE_PROFILE_LIMITS_ = { nickname: 40, displayName: 80, phone: 20, email: 120, lineId: 40, avatarUrl: 500, bio: 300 };
var ACE_SHIFT_SHEET_NAME_ = 'Shift_Calendar';
var ACE_SHIFT_HEADERS_ = ['Date', 'Stage_Name', 'Shift', 'Note'];
var ACE_RESET_TOKEN_TTL_SECONDS_ = 30 * 60;
var ACE_RESET_MAX_PER_ACCOUNT_HOUR_ = 3;
var ACE_RESET_MAX_GLOBAL_HOUR_ = 60;
var ACE_LOCK_WARNING_TRIGGER_HANDLER_ = 'runAceLockWarningEmails';
var ACE_LOCK_WARNING_SENT_PROPERTY_ = 'ACE_LOCK_WARNING_SENT_V1';
var ACE_LOCK_WARNING_MAX_PER_RUN_ = 80;

// ---------- ตัวช่วยทั่วไป ----------
function aceSha256Hex_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text)).map(function(b) {
    var v = (b + 256) % 256; return (v < 16 ? '0' : '') + v.toString(16);
  }).join('');
}

function aceWebAppUrl_() {
  try { return ScriptApp.getService().getUrl() || ''; } catch (ignore) { return ''; }
}

/** ใช้ได้ทั้ง VJ และแอดมิน: คืนชนิดผู้ใช้ + นโยบายทีมของแอดมิน */
function aceRequireAnySession_(sessionToken, ipAddress) {
  var auth = requireSession_(sessionToken, null, ipAddress);
  if (!auth.success) return auth;
  var session = auth.session;
  if (session.userType === 'VJ') return { success: true, type: 'VJ', session: session, policy: null, isSuperAdmin: false };
  if (session.userType !== 'ADMIN') return { success: false, message: 'ไม่มีสิทธิ์เข้าถึง' };
  var context = getAdminSecurityContext_(session.userName);
  var isSuper = context.role === 'SUPER_ADMIN';
  return { success: true, type: 'ADMIN', session: session, policy: isSuper ? null : readAdminPermissionPolicy_(session.userName), isSuperAdmin: isSuper };
}

var ACE_VJ_ROSTER_SHEET_MEMO_ = undefined;
function aceVjSheet_() {
  if (ACE_VJ_ROSTER_SHEET_MEMO_ !== undefined) return ACE_VJ_ROSTER_SHEET_MEMO_;
  try {
    var ss = aceOpenSpreadsheet_('vjRoster');
    ACE_VJ_ROSTER_SHEET_MEMO_ = aceSheetByName_(ss, 'vj mc all') || null;
  } catch (err) {
    // Fail closed: the retired bound roster is never a credential fallback.
    aceLog_('VJ roster source inaccessible: ' + err.message);
    ACE_VJ_ROSTER_SHEET_MEMO_ = null;
  }
  return ACE_VJ_ROSTER_SHEET_MEMO_;
}

/** หาแถวบัญชี VJ จาก Stage Name + Employee ID (อ่านสดจากชีต ไม่ใช้แคช เพราะต้องตรวจ/เขียนรหัสผ่าน) */
function aceFindVjAccount_(stageName, employeeId, useCache) {
  var sheet = aceVjSheet_();
  var stageKey = cleanStr_(stageName).toLowerCase(), idKey = cleanStr_(employeeId).toLowerCase();
  if (!sheet || !stageKey) return null;
  var values;
  if (useCache) {
    // แสดงโปรไฟล์อย่างเดียว ไม่ต้องใช้ PIN: อ่านผ่านแคช (pin จะเป็นค่าว่าง)
    values = getCachedSheetValues_(sheet, 'vj_roster_full', 0, 120, true);
  } else {
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) return null;
    values = sheet.getRange(1, 1, lastRow, sheet.getLastColumn()).getDisplayValues();
  }
  if (values.length < 2) return null;
  var headers = values[0] || [];
  var schema = getVJAccountSchema_(headers.map(function(h) { return cleanStr_(h); }));
  var statusIdx = 12, emailIdx = -1, shiftIdx = 5, employeeIdx = schema.employeeId >= 0 ? schema.employeeId : 13;
  headers.forEach(function(cell, c) {
    var h = cleanStr_(cell).toUpperCase().replace(/[\s_-]+/g, '');
    if (h === 'EMPLOYMENTSTATUS' || h === 'สถานะการทำงาน') statusIdx = c;
    if (h === 'EMAIL' || h === 'EMAILADDRESS' || h === 'อีเมล' || h === 'อีเมล์') emailIdx = c;
    if (h === 'SHIFT' || h === 'เวลาทำงาน') shiftIdx = c;
  });
  var found = null, matches = 0;
  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    if (cleanStr_(row[schema.stage]).toLowerCase() !== stageKey) continue;
    var rowId = cleanStr_(row[employeeIdx]);
    if (idKey && rowId.toLowerCase() !== idKey) continue;
    if (isResignedStatus_(row[statusIdx])) continue;
    matches++;
    found = {
      sheet: sheet, rowNumber: i + 1, schema: schema, passIdx: schema.password, passwordIsHash: schema.passwordIsHash,
      stageName: cleanStr_(row[schema.stage]), employeeId: rowId, team: cleanStr_(row[schema.team]) || '-',
      employmentStatus: cleanStr_(row[statusIdx]), role: cleanStr_(row[schema.role]), fullName: cleanStr_(row[schema.name]), shift: cleanStr_(row[shiftIdx]) || '-',
      tiktok: schema.tiktok >= 0 ? cleanStr_(row[schema.tiktok]) : '', rosterEmail: emailIdx >= 0 ? cleanStr_(row[emailIdx]) : '',
      pin: schema.password >= 0 ? cleanStr_(row[schema.password]) : ''
    };
  }
  return matches === 1 ? found : null;
}

function aceSendMail_(to, subject, html) {
  MailApp.sendEmail({ to: to, subject: subject, htmlBody: html, name: 'ACE Content Portal' });
}

function aceMailShell_(title, bodyHtml) {
  return '<div style="font-family:Tahoma,Arial,sans-serif;max-width:560px;margin:auto;color:#0f172a">' +
    '<h2 style="color:#4338ca;margin:0 0 12px">' + aceHtml_(title) + '</h2>' + bodyHtml +
    '<p style="color:#64748b;font-size:12px;margin-top:24px">อีเมลนี้ส่งอัตโนมัติจาก ACE Content Portal กรุณาอย่าตอบกลับ</p></div>';
}

function aceMaskEmail_(email) {
  var m = cleanStr_(email).match(/^([^@]+)@(.+)$/);
  if (!m) return '';
  return m[1].charAt(0) + '***' + (m[1].length > 1 ? m[1].slice(-1) : '') + '@' + m[2];
}

// =====================================================================
// 👤 โปรไฟล์ของฉัน (เก็บในชีต VJ_Profiles แยกจากชีตบัญชีหลัก)
// แก้ได้: อีเมล และแนะนำตัว (รูปโปรไฟล์ใช้รูปจาก TikTok ID)
// แก้ไม่ได้: Stage Name, Employee ID, ทีม, ตำแหน่ง, กะ, TikTok และรหัสผ่าน (แอดมินจัดการ)
// =====================================================================
function aceGetProfileSheet_(createIfMissing) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, ACE_PROFILE_SHEET_NAME_);
  if (!sheet && createIfMissing) {
    sheet = aceInsertSheet_(ss, ACE_PROFILE_SHEET_NAME_);
    sheet.getRange(1, 1, 1, ACE_PROFILE_HEADERS_.length).setValues([ACE_PROFILE_HEADERS_]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function aceProfileKey_(employeeId, stageName, team) { return loginTrackingAccountKey_(employeeId, stageName, team); }

function aceReadProfiles_(fresh) {
  var sheet = aceGetProfileSheet_(false), map = Object.create(null);
  if (!sheet) return map;
  var rows;
  if (fresh) {
    var lastRow = sheet.getLastRow();
    rows = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, ACE_PROFILE_HEADERS_.length).getValues() : [];
  } else {
    rows = getCachedSheetValues_(sheet, 'vj_profiles', ACE_PROFILE_HEADERS_.length, 300).slice(1).map(function(row) {
      while (row.length < ACE_PROFILE_HEADERS_.length) row.push('');
      return row;
    });
  }
  rows.forEach(function(row, i) {
    var key = cleanStr_(row[0]);
    if (key) map[key] = { rowNumber: i + 2, row: row };
  });
  return map;
}

function aceProfileFromRow_(row) {
  var out = {};
  Object.keys(ACE_PROFILE_FIELDS_).forEach(function(field) { out[field] = cleanStr_(row && row[ACE_PROFILE_FIELDS_[field]]); });
  out.updatedAt = row && row[11] instanceof Date ? Utilities.formatDate(row[11], 'Asia/Bangkok', 'yyyy-MM-dd HH:mm') : cleanStr_(row && row[11]);
  return out;
}

function aceAccountEmail_(account, profiles) {
  var entry = (profiles || aceReadProfiles_())[aceProfileKey_(account.employeeId, account.stageName, account.team)];
  var email = entry ? cleanStr_(entry.row[7]) : '';
  if (!aceIsEmail_(email)) email = cleanStr_(account.rosterEmail);
  return aceIsEmail_(email) ? email : '';
}

function aceSessionAccount_(session, useCache) {
  return aceFindVjAccount_(session.userName, session.employeeId, useCache);
}

function getMyProfile(sessionToken, ipAddress) {
  try {
    var auth = requireSession_(sessionToken, 'VJ', ipAddress);
    if (!auth.success) return auth;
    var account = aceSessionAccount_(auth.session, true);
    if (!account) return { success: false, message: 'ไม่พบบัญชีของคุณในชีตรายชื่อ กรุณาติดต่อแอดมิน' };
    var entry = aceReadProfiles_()[aceProfileKey_(account.employeeId, account.stageName, account.team)];
    var profile = aceProfileFromRow_(entry ? entry.row : null);
    if (!profile.email && aceIsEmail_(account.rosterEmail)) profile.email = account.rosterEmail;
    return {
      success: true,
      locked: { stageName: account.stageName, employeeId: account.employeeId, team: account.team, role: account.role || '-', shift: account.shift, fullName: account.fullName, tiktok: account.tiktok },
      profile: profile, limits: ACE_PROFILE_LIMITS_
    };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: 'โหลดโปรไฟล์ไม่สำเร็จ: ' + cleanStr_(err && err.message) };
  }
}

/** ตรวจและทำความสะอาดข้อมูลโปรไฟล์ คืน { values } หรือ { error } */
function aceValidateProfilePayload_(payload) {
  payload = payload || {};
  var values = {};
  var fields = Object.keys(ACE_PROFILE_FIELDS_);
  for (var i = 0; i < fields.length; i++) {
    var field = fields[i];
    var value = cleanStr_(payload[field]).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (field === 'bio') value = cleanStr_(payload[field]).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim();
    if (value.length > ACE_PROFILE_LIMITS_[field]) return { error: 'ข้อมูล "' + field + '" ยาวเกิน ' + ACE_PROFILE_LIMITS_[field] + ' ตัวอักษร' };
    // กันสูตรชีต (=, +, -, @) ถูกตีความเมื่อเขียนลงชีต
    if (/^[=@]/.test(value) || (field !== 'phone' && /^[+-]/.test(value))) return { error: 'ข้อมูลขึ้นต้นด้วยอักขระที่ไม่อนุญาต' };
    values[field] = value;
  }
  if (values.email && !aceIsEmail_(values.email)) return { error: 'รูปแบบอีเมลไม่ถูกต้อง' };
  if (values.phone && !/^\+?[0-9][0-9\s-]{5,18}$/.test(values.phone)) return { error: 'เบอร์โทรใช้ได้เฉพาะตัวเลข เว้นวรรค ขีด และ + นำหน้า' };
  if (values.avatarUrl && !/^https:\/\/[^\s"'<>]+$/i.test(values.avatarUrl)) return { error: 'ลิงก์รูปโปรไฟล์ต้องขึ้นต้นด้วย https://' };
  if (values.lineId && !/^[A-Za-z0-9._@-]+$/.test(values.lineId)) return { error: 'LINE ID ใช้ได้เฉพาะ a-z 0-9 . _ - @' };
  return { values: values };
}

function saveMyProfile(payload, currentPin, sessionToken, ipAddress, deviceInfo) {
  try {
    var auth = requireSession_(sessionToken, 'VJ', ipAddress);
    if (!auth.success) return auth;
    if (payload && (payload.password !== undefined || payload.pin !== undefined)) return { success: false, message: 'เปลี่ยนรหัสผ่านจากหน้านี้ไม่ได้ ใช้เมนู "ลืมรหัสผ่าน" หรือติดต่อแอดมิน' };
    var checked = aceValidateProfilePayload_(payload);
    if (checked.error) return { success: false, message: checked.error };
    var account = aceSessionAccount_(auth.session);
    if (!account) return { success: false, message: 'ไม่พบบัญชีของคุณในชีตรายชื่อ กรุณาติดต่อแอดมิน' };
    var key = aceProfileKey_(account.employeeId, account.stageName, account.team);
    var lock = aceTryScriptLock_(10000);
    if (!lock) return { success: false, code: 'BUSY', message: ACE_BUSY_MESSAGE_ };
    try {
      var sheet = aceGetProfileSheet_(true);
      var entry = aceReadProfiles_(true)[key];
      var oldEmail = entry ? cleanStr_(entry.row[7]) : '';
      var emailChanged = oldEmail.toLowerCase() !== checked.values.email.toLowerCase();
      // อีเมลใช้รีเซ็ตรหัสผ่าน จึงต้องยืนยันด้วยรหัสผ่านปัจจุบันเมื่อเปลี่ยน
      if (emailChanged) {
        var limiterKey = key.toLowerCase();
        if (isLoginRateLimited_('PROFILE_PIN', limiterKey)) return { success: false, message: 'ยืนยันรหัสผ่านผิดหลายครั้ง กรุณารอ 15 นาที' };
        if (!account.pin || cleanStr_(currentPin) !== account.pin) {
          recordLoginFailure_('PROFILE_PIN', limiterKey);
          return { success: false, code: 'PIN_REQUIRED', message: 'การเปลี่ยนอีเมลต้องกรอกรหัสผ่านปัจจุบันให้ถูกต้อง' };
        }
        clearLoginFailures_('PROFILE_PIN', limiterKey);
      }
      var row = entry ? entry.row.slice() : new Array(ACE_PROFILE_HEADERS_.length).fill('');
      row[0] = key; row[1] = account.employeeId; row[2] = account.stageName; row[3] = account.team;
      // เขียนเฉพาะช่องที่แก้ได้ ช่องอื่นคงค่าเดิมในชีต
      ACE_PROFILE_EDITABLE_.forEach(function(field) { row[ACE_PROFILE_FIELDS_[field]] = checked.values[field]; });
      row[11] = new Date();
      var target = sheet.getRange(entry ? entry.rowNumber : sheet.getLastRow() + 1, 1, 1, row.length);
      // เก็บเป็นข้อความล้วน เพื่อให้เบอร์ +66... ไม่ถูกตีความเป็นสูตร/ตัวเลข
      if (target.setNumberFormat) target.setNumberFormat('@');
      target.setValues([row]);
      aceTouchSheet_(sheet);
    } finally { lock.releaseLock(); }
    writeLog_('VJ', account.stageName, 'PROFILE_UPDATE', emailChanged ? 'แก้ไขโปรไฟล์ (เปลี่ยนอีเมล)' : 'แก้ไขโปรไฟล์', ipAddress, deviceInfo);
    if (emailChanged && aceIsEmail_(oldEmail)) {
      try {
        aceSendMail_(oldEmail, 'ACE Portal: อีเมลบัญชีของคุณถูกเปลี่ยน', aceMailShell_('อีเมลบัญชีถูกเปลี่ยน',
          '<p>บัญชี <b>' + aceHtml_(account.stageName) + '</b> เปลี่ยนอีเมลสำหรับรีเซ็ตรหัสผ่านเป็น ' + aceHtml_(aceMaskEmail_(checked.values.email)) + '</p><p>ถ้าคุณไม่ได้เป็นคนเปลี่ยน กรุณาแจ้งแอดมินทันที</p>'));
      } catch (mailErr) { aceRecordError_('SERVER', 'saveMyProfile.notifyOldEmail', mailErr, account.stageName); }
    }
    var out = getMyProfile(sessionToken, ipAddress);
    out.message = 'บันทึกโปรไฟล์แล้ว';
    return out;
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: 'บันทึกโปรไฟล์ไม่สำเร็จ: ' + cleanStr_(err && err.message) };
  }
}

// =====================================================================
// 🏅 อันดับ VJ ประจำเดือน
// VJ เห็นอันดับของทุกคน แต่เห็นยอดเพชรเฉพาะของตัวเอง
// แอดมินเห็นยอดตามสิทธิ์ทีม/VJ ของตัวเอง
// =====================================================================
function aceRankingList_(month, ss, months) {
  var data = getAllMonthData_(month, { spreadsheet: ss, availableMonths: months });
  if (!data || !data.list) return null;
  return getCurrentActiveMonthList_(data.list, getCurrentTeamNameMap_());
}

/** สร้างข้อมูลอันดับ (แยกออกมาเพื่อทดสอบ): ตัดคะแนนของคนอื่นออกเมื่อ showScores=false */
function aceBuildRankingRows_(list, prevList, viewer, showScores) {
  var prevRank = Object.create(null), teamCounter = Object.create(null), teamSize = Object.create(null);
  (prevList || []).forEach(function(item, i) { prevRank[normalizeMappingVjOwner_(item.vjName) + '|' + normalizeMappingVjOwner_(item.team)] = i + 1; });
  list.forEach(function(item) { var t = normalizeMappingVjOwner_(item.team); teamSize[t] = (teamSize[t] || 0) + 1; });
  var viewerName = viewer ? normalizeMappingVjOwner_(viewer.stageName) : '', viewerTeam = viewer ? normalizeMappingVjOwner_(viewer.team) : '';
  var me = null;
  var rows = list.map(function(item, index) {
    var teamKey = normalizeMappingVjOwner_(item.team);
    teamCounter[teamKey] = (teamCounter[teamKey] || 0) + 1;
    var nameKey = normalizeMappingVjOwner_(item.vjName);
    var isMe = !!viewer && nameKey === viewerName && (!viewerTeam || viewerTeam === '-' || teamKey === viewerTeam);
    var prev = prevRank[nameKey + '|' + teamKey] || 0;
    var row = {
      rank: index + 1, teamRank: teamCounter[teamKey], teamSize: teamSize[teamKey], stageName: cleanStr_(item.vjName), team: cleanStr_(item.team) || '-',
      profilePic: cleanStr_(item.profilePic), isMe: isMe, isTeammate: !!viewer && !isMe && teamKey === viewerTeam,
      prevRank: prev, movement: prev ? prev - (index + 1) : null
    };
    if (showScores || isMe) {
      row.currentDiamond = Number(item.currentDiamond) || 0;
      row.targetDiamond = Number(item.targetDiamond) || 0;
      row.progressPercent = Number(item.progressPercent) || 0;
    }
    if (isMe) me = row;
    return row;
  });
  return { rows: rows, me: me };
}

function getMonthlyVjRanking(selectedMonth, sessionToken, ipAddress) {
  try {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var policy = null;
    if (auth.type === 'ADMIN') {
      var adminAuth = requireAdminView_(sessionToken, ipAddress, 'vjRanking');
      if (!adminAuth.success) adminAuth = requireAdminView_(sessionToken, ipAddress, 'overall');
      if (!adminAuth.success) return adminAuth;
      policy = adminAuth.isSuperAdmin ? null : adminAuth.policy;
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var months = getAvailableMonths_(ss);
    var month = months.indexOf(selectedMonth) >= 0 ? selectedMonth : (months[0] || '');
    if (!month) return { success: false, message: 'ยังไม่มีข้อมูลรายเดือน' };
    var list = aceRankingList_(month, ss, months);
    if (!list) return { success: false, message: 'ไม่พบข้อมูลเดือน ' + month };
    var prevMonth = months[months.indexOf(month) + 1] || '';
    var prevList = [];
    if (prevMonth) { try { prevList = aceRankingList_(prevMonth, ss, months) || []; } catch (ignore) { prevList = []; } }
    var viewer = auth.type === 'VJ' ? { stageName: auth.session.userName, team: auth.session.team } : null;
    var built = aceBuildRankingRows_(list, prevList, viewer, auth.type === 'ADMIN');
    var rows = built.rows;
    if (policy && policy.custom) rows = rows.filter(function(r) { return adminTeamAllowed_(policy, r.team) && adminVjAllowed_(policy, r.stageName, r.team); });
    var teams = [];
    rows.forEach(function(r) { if (teams.indexOf(r.team) < 0) teams.push(r.team); });
    return { success: true, month: month, prevMonth: prevMonth, months: months.slice(0, 24), viewerType: auth.type, showScores: auth.type === 'ADMIN', total: list.length, me: built.me, teams: teams, rows: rows };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: 'โหลดอันดับไม่สำเร็จ: ' + cleanStr_(err && err.message) };
  }
}

// =====================================================================
// 📅 ปฏิทินกะงานรายเดือน (ทุกคนที่เข้าสู่ระบบเห็นได้)
// กะปกติมาจากชีตรายชื่อ, แก้รายวันได้ในชีต Shift_Calendar (Date | Stage_Name | Shift | Note)
// และรวมคำขอลา/สลับกะที่อนุมัติแล้วโดยอัตโนมัติ
// =====================================================================
function aceGetShiftSheet_(createIfMissing) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, ACE_SHIFT_SHEET_NAME_);
  if (!sheet && createIfMissing) {
    sheet = aceInsertSheet_(ss, ACE_SHIFT_SHEET_NAME_);
    sheet.getRange(1, 1, 1, ACE_SHIFT_HEADERS_.length).setValues([ACE_SHIFT_HEADERS_]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function aceIsOffShift_(text) { return /^(off|หยุด|วันหยุด|-)$/i.test(cleanStr_(text)); }

/** รวมข้อมูลกะ (แยกออกมาเพื่อทดสอบ) */
function aceBuildShiftCalendar_(monthKey, roster, overrides, approvedRequests, options) {
  options = options || {};
  var m = cleanStr_(monthKey).match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  var year = Number(m[1]), monthIndex = Number(m[2]) - 1;
  var daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  var firstWeekday = new Date(year, monthIndex, 1).getDay();
  var people = Object.create(null), changes = {};
  roster.forEach(function(p) { people[normalizeMappingVjOwner_(p.stageName)] = p; });
  function inMonth(key) { return key && key.slice(0, 7) === monthKey; }
  function add(dateKey, entry) { (changes[dateKey] = changes[dateKey] || []).push(entry); }
  function person(name) { return people[normalizeMappingVjOwner_(name)] || null; }
  (approvedRequests || []).forEach(function(r) {
    var p = person(r.stageName); if (!p) return;
    var cursor = r.startDate, end = r.endDate || r.startDate, guard = 0;
    while (cursor && cursor <= end && guard++ < 62) {
      if (inMonth(cursor)) {
        if (r.type === 'SWAP') {
          var mate = person(r.swapWith);
          add(cursor, { name: p.stageName, team: p.team, kind: 'SWAP', shift: r.swapShift || (mate && mate.shift) || '-', label: 'สลับกะกับ ' + r.swapWith });
          if (mate) add(cursor, { name: mate.stageName, team: mate.team, kind: 'SWAP', shift: r.ownShift || p.shift || '-', label: 'สลับกะกับ ' + p.stageName });
        } else {
          add(cursor, { name: p.stageName, team: p.team, kind: 'LEAVE', shift: '', label: options.showLeaveType && r.leaveType ? r.leaveType : 'ลา' });
        }
      }
      cursor = aceAddDays_(cursor, 1);
    }
  });
  (overrides || []).forEach(function(o) {
    if (!inMonth(o.date)) return;
    var p = person(o.stageName); if (!p) return;
    var list = changes[o.date] || [];
    // แก้รายวันจากแอดมินมีผลเหนือคำขอลา/สลับกะของคนเดียวกันในวันนั้น
    changes[o.date] = list.filter(function(e) { return normalizeMappingVjOwner_(e.name) !== normalizeMappingVjOwner_(p.stageName); });
    add(o.date, { name: p.stageName, team: p.team, kind: aceIsOffShift_(o.shift) ? 'OFF' : 'SHIFT', shift: aceIsOffShift_(o.shift) ? '' : o.shift, label: o.note || (aceIsOffShift_(o.shift) ? 'วันหยุด' : 'เปลี่ยนกะ') });
  });
  var shifts = Object.create(null);
  roster.forEach(function(p) { var s = p.shift || '-'; shifts[s] = (shifts[s] || 0) + 1; });
  return {
    month: monthKey, year: year, monthIndex: monthIndex, daysInMonth: daysInMonth, firstWeekday: firstWeekday,
    people: roster.map(function(p) { return { stageName: p.stageName, team: p.team, shift: p.shift || '-', isMe: !!p.isMe }; }),
    shiftSummary: Object.keys(shifts).sort().map(function(s) { return { shift: s, count: shifts[s] }; }),
    changes: changes
  };
}

function aceReadShiftOverrides_(monthKey) {
  var sheet = aceGetShiftSheet_(false);
  if (!sheet) return [];
  // แอดมินแก้ชีตนี้เอง: onEdit ล้างแคชให้ทันที
  return getCachedSheetValues_(sheet, 'shift_calendar', 4, 300).slice(1).map(function(row) {
    var d = row[0] instanceof Date ? Utilities.formatDate(row[0], 'Asia/Bangkok', 'yyyy-MM-dd') : cleanStr_(row[0]).replace(/^'/, '').slice(0, 10);
    return { date: d, stageName: cleanStr_(row[1]), shift: cleanStr_(row[2]), note: cleanStr_(row[3]).slice(0, 80) };
  }).filter(function(o) { return /^\d{4}-\d{2}-\d{2}$/.test(o.date) && o.date.slice(0, 7) === monthKey && o.stageName; });
}

function getShiftCalendar(monthKey, sessionToken, ipAddress) {
  try {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    monthKey = /^\d{4}-\d{2}$/.test(cleanStr_(monthKey)) ? cleanStr_(monthKey) : Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM');
    var currentTeams = getCurrentTeamNameMap_();
    var roster = aceReadRoster_().filter(function(p) { return isCurrentTeamName_(p.team, currentTeams); });
    if (auth.type === 'ADMIN' && auth.policy && auth.policy.custom) roster = roster.filter(function(p) { return adminTeamAllowed_(auth.policy, p.team); });
    if (auth.type === 'ADMIN') aceGetShiftSheet_(true);
    var meName = auth.type === 'VJ' ? normalizeMappingVjOwner_(auth.session.userName) : '';
    roster = roster.map(function(p) { return { stageName: p.stageName, team: p.team, shift: p.shift, isMe: !!meName && normalizeMappingVjOwner_(p.stageName) === meName }; });
    roster.sort(function(a, b) { return a.team.localeCompare(b.team) || a.shift.localeCompare(b.shift) || a.stageName.localeCompare(b.stageName); });
    var approved = aceReadLeaveRequests_().filter(function(r) { return r.status === 'APPROVED'; });
    var calendar = aceBuildShiftCalendar_(monthKey, roster, aceReadShiftOverrides_(monthKey), approved, { showLeaveType: auth.type === 'ADMIN' });
    if (!calendar) return { success: false, message: 'รูปแบบเดือนไม่ถูกต้อง' };
    calendar.success = true;
    calendar.viewerType = auth.type;
    calendar.overrideSheet = ACE_SHIFT_SHEET_NAME_;
    calendar.events = aceCalendarEventsForMonth_(monthKey, auth);
    calendar.canManageEvents = auth.type === 'ADMIN';
    calendar.eventTeams = auth.type === 'ADMIN' ? Object.keys(roster.reduce(function(m, p) { m[p.team] = 1; return m; }, {})).sort() : [];
    calendar.eventTeamRequired = !!(auth.type === 'ADMIN' && auth.policy && auth.policy.custom && auth.policy.allowedTeams && auth.policy.allowedTeams.length);
    return calendar;
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: 'โหลดปฏิทินกะไม่สำเร็จ: ' + cleanStr_(err && err.message) };
  }
}

// =====================================================================
// 🔑 ขอรีเซ็ตรหัสผ่าน (PIN) ทางอีเมล
// - ส่งลิงก์ใช้ครั้งเดียว หมดอายุ 30 นาที ไม่เคยส่งรหัสเดิมทางอีเมล
// - เก็บเฉพาะ SHA-256 ของโทเคนใน CacheService
// - ตอบข้อความเดียวกันเสมอ เพื่อไม่บอกว่าบัญชี/อีเมลมีอยู่หรือไม่
// =====================================================================
var ACE_RESET_GENERIC_MESSAGE_ = 'ถ้าข้อมูลถูกต้องและบัญชีนี้ตั้งอีเมลไว้ ระบบจะส่งลิงก์ตั้งรหัสผ่านใหม่ไปที่อีเมลภายในไม่กี่นาที (ลิงก์ใช้ได้ 30 นาที ครั้งเดียว) ถ้าไม่ได้รับ ให้ตรวจโฟลเดอร์สแปม หรือติดต่อแอดมินเพื่อเพิ่มอีเมลในโปรไฟล์';

function aceResetCounter_(key, limit) {
  var cache = CacheService.getScriptCache();
  var count = Number(cache.get(key)) || 0;
  if (count >= limit) return false;
  cache.put(key, String(count + 1), 3600);
  return true;
}

function requestPasswordReset(stageName, employeeId, ipAddress, deviceInfo) {
  try {
    var stage = cleanStr_(stageName).slice(0, 80), empId = cleanStr_(employeeId).slice(0, 40);
    if (!stage || !empId) return { success: false, message: 'กรุณาเลือกชื่อ VJ (ต้องมี Employee ID)' };
    var lock = aceTryScriptLock_(10000);
    if (!lock) return { success: false, code: 'BUSY', message: ACE_BUSY_MESSAGE_ };
    var account, email, token = '';
    try {
      if (!aceResetCounter_('ACE_PWRESET_GLOBAL_' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMddHH'), ACE_RESET_MAX_GLOBAL_HOUR_)) return { success: true, message: ACE_RESET_GENERIC_MESSAGE_ };
      var accountHash = aceSha256Hex_('ACCT|' + stage.toLowerCase() + '|' + empId.toLowerCase()).slice(0, 40);
      if (!aceResetCounter_('ACE_PWRESET_RATE_' + accountHash, ACE_RESET_MAX_PER_ACCOUNT_HOUR_)) return { success: true, message: ACE_RESET_GENERIC_MESSAGE_ };
      account = aceFindVjAccount_(stage, empId);
      email = account ? aceAccountEmail_(account) : '';
      if (!account || !email || account.passIdx < 0) {
        writeLog_('VJ', stage, 'PASSWORD_RESET_REQUEST_IGNORED', !account ? 'ไม่พบบัญชี' : (!email ? 'บัญชียังไม่มีอีเมล' : 'ไม่พบคอลัมน์รหัสผ่าน'), ipAddress, deviceInfo);
        return { success: true, message: ACE_RESET_GENERIC_MESSAGE_ };
      }
      var cache = CacheService.getScriptCache();
      var previous = cache.get('ACE_PWRESET_ACC_' + accountHash);
      if (previous) cache.remove('ACE_PWRESET_TOK_' + previous);
      token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toLowerCase();
      var tokenHash = aceSha256Hex_(token);
      cache.put('ACE_PWRESET_TOK_' + tokenHash, JSON.stringify({ stageName: account.stageName, employeeId: account.employeeId, accountHash: accountHash, rosterSource: aceResourceId_('vjRoster'), issuedAt: Date.now() }), ACE_RESET_TOKEN_TTL_SECONDS_);
      cache.put('ACE_PWRESET_ACC_' + accountHash, tokenHash, ACE_RESET_TOKEN_TTL_SECONDS_);
    } finally { lock.releaseLock(); }
    var base = aceWebAppUrl_();
    var link = base ? base + (base.indexOf('?') >= 0 ? '&' : '?') + 'reset=' + token : '';
    aceSendMail_(email, 'ACE Portal: ลิงก์ตั้งรหัสผ่านใหม่', aceMailShell_('ตั้งรหัสผ่านใหม่',
      '<p>มีคำขอตั้งรหัสผ่านใหม่สำหรับบัญชี <b>' + aceHtml_(account.stageName) + '</b></p>' +
      (link ? '<p><a href="' + aceHtml_(link) + '" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 18px;border-radius:10px;text-decoration:none;font-weight:bold">ตั้งรหัสผ่านใหม่</a></p>' : '') +
      '<p>หรือเปิดหน้าเข้าสู่ระบบ กด "ลืมรหัสผ่าน" แล้วกรอกรหัสรีเซ็ตนี้:</p><p style="font-family:monospace;font-size:13px;background:#f1f5f9;padding:8px;border-radius:8px;word-break:break-all">' + token + '</p>' +
      '<p>ลิงก์และรหัสนี้ใช้ได้ครั้งเดียว ภายใน 30 นาที ถ้าคุณไม่ได้ขอ ไม่ต้องทำอะไร รหัสผ่านเดิมยังใช้ได้</p>'));
    writeLog_('VJ', account.stageName, 'PASSWORD_RESET_REQUEST', 'ส่งลิงก์รีเซ็ตไปที่ ' + aceMaskEmail_(email), ipAddress, deviceInfo);
    return { success: true, message: ACE_RESET_GENERIC_MESSAGE_ };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: 'ส่งคำขอไม่สำเร็จ กรุณาลองใหม่ภายหลัง' };
  }
}

function aceValidateNewPin_(pin, confirm) {
  pin = String(pin == null ? '' : pin);
  if (pin !== String(confirm == null ? '' : confirm)) return 'รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน';
  if (pin.length < 4 || pin.length > 32) return 'รหัสผ่านต้องยาว 4–32 ตัวอักษร';
  if (/\s/.test(pin)) return 'รหัสผ่านต้องไม่มีช่องว่าง';
  if (/^[=+@-]/.test(pin)) return 'รหัสผ่านต้องไม่ขึ้นต้นด้วย = + - @';
  return '';
}

function checkPasswordResetToken(token) {
  var clean = cleanStr_(token).toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(clean)) return { success: false, message: 'ลิงก์หรือรหัสรีเซ็ตไม่ถูกต้อง' };
  var raw = CacheService.getScriptCache().get('ACE_PWRESET_TOK_' + aceSha256Hex_(clean));
  if (!raw) return { success: false, message: 'ลิงก์หมดอายุหรือถูกใช้ไปแล้ว กรุณาขอใหม่' };
  try { var data = JSON.parse(raw); if (data.rosterSource !== aceResourceId_('vjRoster')) return { success: false, message: 'แหล่งบัญชีเปลี่ยน กรุณาขอลิงก์ใหม่' }; return { success: true, stageName: data.stageName }; } catch (e) { return { success: false, message: 'ลิงก์ไม่ถูกต้อง' }; }
}

function completePasswordReset(token, newPin, confirmPin, ipAddress, deviceInfo) {
  try {
    var clean = cleanStr_(token).toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(clean)) return { success: false, message: 'ลิงก์หรือรหัสรีเซ็ตไม่ถูกต้อง' };
    var pinError = aceValidateNewPin_(newPin, confirmPin);
    if (pinError) return { success: false, message: pinError };
    var cache = CacheService.getScriptCache();
    var tokenKey = 'ACE_PWRESET_TOK_' + aceSha256Hex_(clean);
    var lock = aceTryScriptLock_(10000);
    if (!lock) return { success: false, code: 'BUSY', message: ACE_BUSY_MESSAGE_ };
    var data, account;
    try {
      var raw = cache.get(tokenKey);
      if (!raw) return { success: false, message: 'ลิงก์หมดอายุหรือถูกใช้ไปแล้ว กรุณาขอใหม่' };
      try { data = JSON.parse(raw); } catch (parseErr) { cache.remove(tokenKey); return { success: false, message: 'ลิงก์ไม่ถูกต้อง กรุณาขอใหม่' }; }
      if (data.rosterSource !== aceResourceId_('vjRoster')) return { success: false, message: 'แหล่งบัญชีเปลี่ยน กรุณาขอลิงก์ใหม่' };
      cache.removeAll([tokenKey, 'ACE_PWRESET_ACC_' + data.accountHash]); // ใช้ได้ครั้งเดียว
      account = aceFindVjAccount_(data.stageName, data.employeeId);
      if (!account || account.passIdx < 0) return { success: false, message: 'ไม่พบบัญชีหรือคอลัมน์รหัสผ่าน กรุณาติดต่อแอดมิน' };
      if (account.passwordIsHash || isStoredPasswordHash_(account.pin, false)) return { success: false, message: 'บัญชีนี้เก็บรหัสผ่านแบบเข้ารหัส ต้องให้แอดมินตั้งใหม่' };
      var cell = account.sheet.getRange(account.rowNumber, account.passIdx + 1);
      cell.setNumberFormat && cell.setNumberFormat('@');
      cell.setValue(String(newPin));
      invalidateCachedSheetValues_(account.sheet, 'vj_roster', 14);
    } finally { lock.releaseLock(); }
    clearLoginFailures_('VJ', account.stageName.toLowerCase());
    writeLog_('VJ', account.stageName, 'PASSWORD_RESET_DONE', 'ตั้งรหัสผ่านใหม่ผ่านลิงก์อีเมล', ipAddress, deviceInfo);
    var email = aceAccountEmail_(account);
    if (email) {
      try { aceSendMail_(email, 'ACE Portal: เปลี่ยนรหัสผ่านเรียบร้อย', aceMailShell_('เปลี่ยนรหัสผ่านเรียบร้อย', '<p>รหัสผ่านของบัญชี <b>' + aceHtml_(account.stageName) + '</b> ถูกเปลี่ยนเมื่อ ' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm') + ' น.</p><p>ถ้าคุณไม่ได้เป็นคนเปลี่ยน กรุณาแจ้งแอดมินทันที</p>')); } catch (mailErr) { aceRecordError_('SERVER', 'completePasswordReset.notify', mailErr, account.stageName); }
    }
    return { success: true, stageName: account.stageName, employeeId: account.employeeId, message: 'ตั้งรหัสผ่านใหม่เรียบร้อย เข้าสู่ระบบด้วยรหัสใหม่ได้เลย' };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: 'ตั้งรหัสผ่านไม่สำเร็จ: ' + cleanStr_(err && err.message) };
  }
}

// =====================================================================
// ⏳ แจ้งเตือนก่อนถูกล็อก
// 1) ตอนกรอกรหัสผิด บอกจำนวนครั้งที่เหลือก่อนถูกพัก 15 นาที
// 2) ส่งอีเมลเตือนรายวันถึง VJ ที่ใกล้ครบกำหนด "ไม่เข้าใช้งาน" (ต้องตั้งอีเมลในโปรไฟล์)
// =====================================================================
function aceLoginFailureCount_(userType, userName) {
  return Number(CacheService.getScriptCache().get(loginFailureCacheKey_(userType, userName))) || 0;
}

function aceLoginFailureMessage_(baseMessage, userType, userName) {
  var used = aceLoginFailureCount_(userType, userName);
  var left = Math.max(0, ACE_LOGIN_MAX_FAILURES - used);
  var minutes = Math.round(ACE_LOGIN_FAILURE_TTL_SECONDS / 60);
  if (left <= 0) return baseMessage + ' · ⛔ ใส่ผิดครบ ' + ACE_LOGIN_MAX_FAILURES + ' ครั้ง ระบบพักการเข้าสู่ระบบ ' + minutes + ' นาที';
  if (left <= 3) return baseMessage + ' · ⚠️ เหลืออีก ' + left + ' ครั้งก่อนถูกล็อก ' + minutes + ' นาที' + (userType === 'VJ' ? ' (ลืมรหัสผ่าน? กด "ลืมรหัสผ่าน" ใต้ปุ่มเข้าสู่ระบบ)' : '');
  return baseMessage + ' · เหลืออีก ' + left + ' ครั้ง';
}

function aceLockedOutMessage_() {
  return '⛔ ใส่รหัสผิดหลายครั้ง บัญชีถูกพักการเข้าสู่ระบบชั่วคราว กรุณารอ ' + Math.round(ACE_LOGIN_FAILURE_TTL_SECONDS / 60) + ' นาทีแล้วลองใหม่';
}

/** VJ ที่ใกล้ถูกล็อกเพราะไม่เข้าใช้งาน (แยกออกมาเพื่อทดสอบ) */
function aceFindAccountsNearLock_(roster, trackingMap, policy, now) {
  if (!(policy.enabled || policy.autoBlockEnabled)) return [];
  var windowMs = Math.max(1, Number(policy.warningDays) || 0) * 86400000;
  var out = [];
  roster.forEach(function(p) {
    var account = { employeeId: p.employeeId, stageName: p.stageName, team: p.team };
    var key = loginTrackingAccountKey_(p.employeeId, p.stageName, p.team);
    var row = trackingMap[key] || new Array(ACE_LOGIN_TRACKING_HEADERS_.length).fill('');
    var state = loginTrackingComputeState_(account, row, policy, now);
    if (state.status !== 'ACTIVE' || !state.nextReset) return;
    var left = state.nextReset.getTime() - now.getTime();
    if (left > 0 && left <= windowMs) out.push({ account: account, key: key, nextReset: state.nextReset, hoursLeft: Math.ceil(left / 3600000) });
  });
  return out;
}

function runAceLockWarningEmails() {
  var policy = getInactiveBlockPolicy_();
  if (!(policy.enabled || policy.autoBlockEnabled)) return 'ปิดการระงับอัตโนมัติอยู่ ไม่ส่งอีเมล';
  var now = new Date();
  var tracking = loginTrackingReadMap_(getOrCreateLoginTrackingSheet_(), true);
  var near = aceFindAccountsNearLock_(aceReadRoster_(), tracking.map, policy, now);
  var props = aceScriptProps_();
  var sent = {};
  try { sent = JSON.parse(props.getProperty(ACE_LOCK_WARNING_SENT_PROPERTY_) || '{}'); } catch (ignore) { sent = {}; }
  sent = aceCompactLockWarningSent_(sent, now);
  var profiles = aceReadProfiles_(), url = aceWebAppUrl_(), count = 0;
  // เผื่อโควตาอีเมลรายวันไว้ให้ลิงก์รีเซ็ตรหัสผ่านและรายงาน (บัญชี Gmail ทั่วไปส่งได้ ~100 ฉบับ/วัน)
  var quotaLeft = ACE_LOCK_WARNING_MAX_PER_RUN_;
  try { quotaLeft = Math.min(quotaLeft, Math.max(0, MailApp.getRemainingDailyQuota() - ACE_MAIL_QUOTA_RESERVE_)); } catch (ignore) {}
  var skippedForQuota = 0;
  near.forEach(function(item) {
    var resetIso = item.nextReset.toISOString();
    var sentKey = aceLockWarningSentKey_(item.key);
    if (sent[sentKey] === resetIso) return;
    if (count >= quotaLeft) { skippedForQuota++; return; }
    var entry = profiles[item.key];
    var email = entry ? cleanStr_(entry.row[7]) : '';
    if (!aceIsEmail_(email)) return;
    try {
      aceSendMail_(email, 'ACE Portal: บัญชีของคุณใกล้ถูกระงับ', aceMailShell_('บัญชีใกล้ถูกระงับ',
        '<p>บัญชี <b>' + aceHtml_(item.account.stageName) + '</b> ไม่ได้เข้าสู่ระบบมาระยะหนึ่ง</p>' +
        '<p>ระบบจะระงับบัญชีอัตโนมัติในอีกประมาณ <b>' + item.hoursLeft + ' ชั่วโมง</b> (' + Utilities.formatDate(item.nextReset, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm') + ' น.)</p>' +
        '<p>เข้าสู่ระบบหนึ่งครั้งก่อนเวลานี้ เพื่อเริ่มนับใหม่' + (url ? ': <a href="' + aceHtml_(url) + '">เปิด ACE Portal</a>' : '') + '</p>'));
      sent[sentKey] = resetIso; count++;
    } catch (mailErr) { aceRecordError_('SERVER', 'runAceLockWarningEmails', mailErr, item.account.stageName); }
  });
  try {
    props.setProperty(ACE_LOCK_WARNING_SENT_PROPERTY_, JSON.stringify(aceCompactLockWarningSent_(sent, now)));
  } catch (propErr) { aceRecordError_('TRIGGER', 'runAceLockWarningEmails.saveSent', propErr, ''); }
  if (skippedForQuota) aceRecordError_('TRIGGER', 'runAceLockWarningEmails', 'โควตาอีเมลวันนี้ใกล้หมด ข้ามการเตือน ' + skippedForQuota + ' บัญชี (จะส่งในรอบถัดไป)', '');
  return 'ส่งอีเมลเตือน ' + count + ' ฉบับ จากบัญชีที่ใกล้ครบกำหนด ' + near.length + ' บัญชี' + (skippedForQuota ? ' (ข้าม ' + skippedForQuota + ' บัญชีเพราะโควตาอีเมล)' : '');
}

var ACE_MAIL_QUOTA_RESERVE_ = 10;
var ACE_LOCK_WARNING_SENT_MAX_ = 100;

/** คีย์สั้นของบัญชี (ค่าใน Script Properties จำกัด 9 KB ต่อรายการ) */
function aceLockWarningSentKey_(accountKey) {
  return aceHash53_(String(accountKey));
}

/**
 * เก็บเฉพาะรายการที่วันระงับยังมาไม่ถึง และไม่เกิน 100 รายการล่าสุด
 * เดิมเก็บ 7 วันด้วยคีย์ยาว ถ้ามีหลายสิบบัญชีจะเกิน 9 KB แล้วบันทึกไม่ได้
 * ทำให้ trigger ล้มและส่งอีเมลเตือนซ้ำทุกวัน
 */
function aceCompactLockWarningSent_(sent, now) {
  var entries = Object.keys(sent || {}).map(function(k) { return [k, sent[k], new Date(sent[k]).getTime()]; })
    .filter(function(e) { return !isNaN(e[2]) && e[2] > now.getTime() - 86400000; })
    .sort(function(a, b) { return b[2] - a[2]; })
    .slice(0, ACE_LOCK_WARNING_SENT_MAX_);
  var out = {};
  entries.forEach(function(e) { out[e[0].length > 16 ? aceLockWarningSentKey_(e[0]) : e[0]] = e[1]; });
  return out;
}

/** สำหรับแอดมิน: ดูว่าใครใกล้ถูกล็อกบ้าง */
function getAccountsNearLockForAdmin(sessionToken, ipAddress) {
  try {
    var auth = requireAdminView_(sessionToken, ipAddress, 'accessControl');
    if (!auth.success) return auth;
    var policy = getInactiveBlockPolicy_();
    var near = aceFindAccountsNearLock_(aceReadRoster_(), loginTrackingReadMap_(getOrCreateLoginTrackingSheet_(), true).map, policy, new Date());
    if (auth.policy && auth.policy.custom) near = near.filter(function(n) { return adminTeamAllowed_(auth.policy, n.account.team); });
    var profiles = aceReadProfiles_();
    return { success: true, enabled: !!(policy.enabled || policy.autoBlockEnabled), warningDays: Math.max(1, Number(policy.warningDays) || 0), list: near.map(function(n) {
      var entry = profiles[n.key];
      return { stageName: n.account.stageName, team: n.account.team, employeeId: n.account.employeeId, hoursLeft: n.hoursLeft, nextReset: loginTrackingFormatDate_(n.nextReset), hasEmail: !!(entry && aceIsEmail_(entry.row[7])) };
    }) };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: 'โหลดรายชื่อไม่สำเร็จ: ' + cleanStr_(err && err.message) };
  }
}
