// ------------------------------------------
// 🛠️ Helper Functions & Logger
// ------------------------------------------

function cleanStr_(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, '')
    .trim();
}

// Compare VJ ownership labels consistently when cells contain Unicode
// compatibility characters or inconsistent spacing. Keep punctuation intact
// so two distinct stage names are never merged into the same account scope.
function normalizeMappingVjOwner_(value) {
  var text = cleanStr_(value);
  try { if (text.normalize) text = text.normalize('NFKC'); } catch (ignore) {}
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

function isResignedStatus_(value) {
  var status = normalizeMappingVjOwner_(value).replace(/[._-]+/g, ' ').trim();
  if (!status) return false;
  if (/ลาออก|พ้นสภาพ|สิ้นสุดการจ้าง|สิ้นสุดสัญญาจ้าง|ออกจากงาน/.test(status)) return true;
  return /^(resign(?:ed)?|terminated|offboarded|left company|employment ended)(?:\s|$)/.test(status);
}

function getEmploymentState_(value) {
  var status = normalizeMappingVjOwner_(value);
  if (!status) return 'unknown';
  if (isResignedStatus_(status)) return 'resigned';
  if (/ทำงานอยู่|ยังทำงาน|ปฏิบัติงาน|กำลังทำงาน|สถานะปกติ|active|working|employed|current|on duty/.test(status)) return 'working';
  return 'unknown';
}

function isResignedVj_(item) {
  return !!item && isResignedStatus_(item.employmentStatus || item.rosterStatus || '');
}

var ACE_DATA_FILTER_KEYS_ = {
  excludeResigned: 'ACE_FILTER_EXCLUDE_RESIGNED',
  excludeDissolvedTeams: 'ACE_FILTER_EXCLUDE_DISSOLVED_TEAMS',
  updatedAt: 'ACE_DATA_FILTER_UPDATED_AT',
  updatedBy: 'ACE_DATA_FILTER_UPDATED_BY'
};
var ACE_DATA_FILTER_SETTINGS_MEMO_ = null;
// Team_Status in the reporting workbook is the authoritative source for
// dissolved/active team overrides. Team Data remains the current roster/profile
// source and is used as a safe fallback if this status sheet is unavailable.
var ACE_TEAM_STATUS_DATABASE_ID_ = '1V1RN0Vk9j_cSNVjenbidmY22x8V5SyXGSVvylW0yGic';
var ACE_TEAM_STATUS_SHEET_NAME_ = 'Team_Status';

function getCurrentDataFilterSettings_() {
  if (ACE_DATA_FILTER_SETTINGS_MEMO_) return ACE_DATA_FILTER_SETTINGS_MEMO_;
  var properties = PropertiesService.getScriptProperties();
  ACE_DATA_FILTER_SETTINGS_MEMO_ = {
    excludeResigned: properties.getProperty(ACE_DATA_FILTER_KEYS_.excludeResigned) !== 'false',
    excludeDissolvedTeams: properties.getProperty(ACE_DATA_FILTER_KEYS_.excludeDissolvedTeams) !== 'false',
    updatedAt: properties.getProperty(ACE_DATA_FILTER_KEYS_.updatedAt) || '',
    updatedBy: properties.getProperty(ACE_DATA_FILTER_KEYS_.updatedBy) || ''
  };
  return ACE_DATA_FILTER_SETTINGS_MEMO_;
}

function getDataFilterSettingsForAdmin(sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return { success: false, message: auth.message || 'ไม่มีสิทธิ์เข้าถึง' };
  return { success: true, settings: getCurrentDataFilterSettings_() };
}

function saveDataFilterSettingsForAdmin(input, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return { success: false, message: auth.message || 'ไม่มีสิทธิ์เข้าถึง' };
  if (!input || typeof input.excludeResigned !== 'boolean' || typeof input.excludeDissolvedTeams !== 'boolean') {
    return { success: false, message: 'ค่าการกรองไม่ถูกต้อง กรุณาเลือกสถานะทั้งสองรายการ' };
  }
  try {
    var now = new Date();
    var properties = PropertiesService.getScriptProperties();
    var values = {};
    values[ACE_DATA_FILTER_KEYS_.excludeResigned] = String(input.excludeResigned);
    values[ACE_DATA_FILTER_KEYS_.excludeDissolvedTeams] = String(input.excludeDissolvedTeams);
    values[ACE_DATA_FILTER_KEYS_.updatedAt] = Utilities.formatDate(now, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    values[ACE_DATA_FILTER_KEYS_.updatedBy] = cleanStr_(auth.session.userName);
    properties.setProperties(values, false);
    ACE_DATA_FILTER_SETTINGS_MEMO_ = null;
    writeLog_('ADMIN', auth.session.userName, 'DATA_FILTER_SETTINGS_UPDATED',
      'ปรับการกรองข้อมูล: พนักงานที่ลาออก=' + (input.excludeResigned ? 'ไม่นับรวม' : 'นับรวม') +
      ', ทีมที่ยุบ=' + (input.excludeDissolvedTeams ? 'ไม่นับรวม' : 'นับรวม'), ipAddress, deviceInfo);
    return { success: true, settings: getCurrentDataFilterSettings_(), message: 'บันทึกการตั้งค่าการกรองข้อมูลแล้ว' };
  } catch (err) {
    return { success: false, message: 'บันทึกการตั้งค่าไม่สำเร็จ กรุณาลองใหม่' };
  }
}

// Account Sound is a separate source workbook. Password values are deliberately
// never included in list/search responses; they are read only by the targeted,
// Super Admin re-authenticated reveal endpoint below.
var ACE_ACCOUNT_SOUND_DATABASE_ID_ = '1V1RN0Vk9j_cSNVjenbidmY22x8V5SyXGSVvylW0yGic';
var ACE_ACCOUNT_SOUND_SHEET_NAME_ = 'Acount Sound';
function getAccountSoundSheet_() {
  var ss = aceOpenSpreadsheet_('accountSound');
  var sheet = ss.getSheetByName(ACE_ACCOUNT_SOUND_SHEET_NAME_);
  if (!sheet) throw new Error('ไม่พบชีต Acount Sound');
  return sheet;
}
function getAccountSoundColumns_(sheet) {
  var headers = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getDisplayValues()[0] || [];
  var cols = { account: -1, user: -1, password: -1 };
  headers.forEach(function(value, index) {
    var key = cleanStr_(value).toUpperCase().replace(/[\s_-]+/g, '');
    if (key === 'ACCOUNT' || key === 'บัญชี') cols.account = index;
    else if (key === 'USER' || key === 'USERNAME' || key === 'ชื่อผู้ใช้') cols.user = index;
    else if (key === 'PASSWORD' || key === 'PASS' || key === 'รหัสผ่าน') cols.password = index;
  });
  // Existing sheet schema is A=ACCOUNT, B=USER, C=Password.
  if (cols.account < 0) cols.account = 0;
  if (cols.user < 0) cols.user = 1;
  if (cols.password < 0) cols.password = 2;
  return cols;
}
function getAccountSoundAccounts(sessionToken, ipAddress) {
  var auth = requireAdminSubview_(sessionToken, ipAddress, 'accountSound', 'accountSound.records');
  if (!auth.success) return auth;
  try {
    var sheet = getAccountSoundSheet_(), cols = getAccountSoundColumns_(sheet), lastRow = sheet.getLastRow();
    if (lastRow < 2) return { success: true, accounts: [] };
    var width = Math.max(cols.account, cols.user) + 1;
    var rows = sheet.getRange(2, 1, lastRow - 1, width).getDisplayValues();
    var accounts = [];
    rows.forEach(function(row, index) {
      var account = cleanStr_(row[cols.account]), user = cleanStr_(row[cols.user]);
      if (!account && !user) return;
      accounts.push({ rowNumber: index + 2, account: account, user: user });
    });
    writeLog_('ADMIN', auth.session.userName, 'ACCOUNT_SOUND_LIST_VIEW', 'เปิดรายการบัญชีเสียง · ' + accounts.length + ' รายการ', ipAddress);
    return { success: true, accounts: accounts };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: cleanStr_(err && err.message) || 'โหลดรายการบัญชีเสียงไม่สำเร็จ', accounts: [] };
  }
}
function saveAccountSoundAccount(payload, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var input = payload && typeof payload === 'object' ? payload : {};
  var account = cleanStr_(input.account), user = cleanStr_(input.user), password = cleanStr_(input.password);
  var rowNumber = Number(input.rowNumber) || 0;
  if (!account || !user || (!rowNumber && !password)) return { success: false, message: 'กรุณาระบุ Account และ User (รายการใหม่ต้องระบุรหัสผ่านด้วย)' };
  if (account.length > 200 || user.length > 200 || password.length > 500) return { success: false, message: 'ข้อมูลยาวเกินกำหนด' };
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    var sheet = getAccountSoundSheet_(), cols = getAccountSoundColumns_(sheet);
    if (rowNumber) {
      if (rowNumber < 2 || rowNumber > sheet.getLastRow() || Math.floor(rowNumber) !== rowNumber) return { success: false, message: 'ไม่พบรายการที่เลือก กรุณาโหลดข้อมูลใหม่' };
      var existing = sheet.getRange(rowNumber, 1, 1, Math.max(cols.account, cols.user, cols.password) + 1).getDisplayValues()[0];
      if (cleanStr_(existing[cols.account]) !== cleanStr_(input.originalAccount) || cleanStr_(existing[cols.user]) !== cleanStr_(input.originalUser)) return { success: false, message: 'ข้อมูลบัญชีเปลี่ยนไป กรุณาโหลดข้อมูลใหม่' };
      sheet.getRange(rowNumber, cols.account + 1).setValue(account);
      sheet.getRange(rowNumber, cols.user + 1).setValue(user);
      if (password) sheet.getRange(rowNumber, cols.password + 1).setValue(password);
    } else {
      var width = Math.max(sheet.getLastColumn(), cols.account + 1, cols.user + 1, cols.password + 1), newRow = Array(width).fill('');
      newRow[cols.account] = account; newRow[cols.user] = user; newRow[cols.password] = password;
      sheet.appendRow(newRow);
    }
    writeLog_('ADMIN', auth.session.userName, 'ACCOUNT_SOUND_UPDATED', (rowNumber ? 'แก้ไข' : 'เพิ่ม') + 'บัญชีเสียง · ' + account + ' · ' + user, ipAddress, deviceInfo);
    return { success: true, message: 'บันทึกบัญชีเสียงแล้ว' };
  } catch (err) {
    return { success: false, message: 'บันทึกบัญชีเสียงไม่สำเร็จ กรุณาตรวจสิทธิ์ชีตและลองใหม่' };
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}
function revealAccountSoundPassword(rowNumber, accountDescriptor, superAdminPassword, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var adminName = cleanStr_(auth.session.userName), key = adminName.toLowerCase();
  if (isLoginRateLimited_('ACCOUNT_SOUND_REVEAL', key)) return { success: false, message: 'ยืนยันไม่สำเร็จหลายครั้ง กรุณารอสักครู่แล้วลองใหม่' };
  try {
    var security = getAdminSecurityContext_(adminName, null, true), supplied = cleanStr_(superAdminPassword), matches = false;
    if (security.role === 'SUPER_ADMIN' && supplied) security.admins.forEach(function(row) { if (row.name.toLowerCase() === key && isSuperAdminRole_(row.role) && row.pin && row.pin === supplied) matches = true; });
    if (!matches) {
      recordLoginFailure_('ACCOUNT_SOUND_REVEAL', key);
      writeLog_('ADMIN', adminName, 'ACCOUNT_SOUND_REVEAL_DENIED', 'ยืนยันตัวตน Super Admin ไม่สำเร็จ', ipAddress, deviceInfo);
      return { success: false, message: 'ยืนยันตัวตน Super Admin ไม่สำเร็จ กรุณาตรวจสอบรหัสผ่าน' };
    }
    clearLoginFailures_('ACCOUNT_SOUND_REVEAL', key);
    var row = Number(rowNumber), sheet = getAccountSoundSheet_(), cols = getAccountSoundColumns_(sheet), descriptor = accountDescriptor || {};
    if (row < 2 || row > sheet.getLastRow() || Math.floor(row) !== row) return { success: false, message: 'ไม่พบรายการบัญชี กรุณาค้นหาใหม่' };
    var values = sheet.getRange(row, 1, 1, Math.max(cols.account, cols.user, cols.password) + 1).getDisplayValues()[0];
    if (cleanStr_(values[cols.account]) !== cleanStr_(descriptor.account) || cleanStr_(values[cols.user]) !== cleanStr_(descriptor.user)) return { success: false, message: 'ข้อมูลบัญชีเปลี่ยนไป กรุณาค้นหาใหม่' };
    var secret = cleanStr_(values[cols.password]);
    if (!secret) return { success: false, message: 'บัญชีนี้ไม่มีรหัสผ่านที่บันทึกไว้' };
    if (isStoredPasswordHash_(secret, false)) return { success: false, message: 'รหัสเดิมถูกเก็บเป็น hash จึงไม่สามารถถอดกลับมาแสดงได้ ให้ผู้ดูแลดำเนินการรีเซ็ตตามขั้นตอนที่ปลอดภัย' };
    writeLog_('ADMIN', adminName, 'ACCOUNT_SOUND_PASSWORD_VIEW', 'ดูรหัสบัญชีเสียง · ' + cleanStr_(descriptor.account) + ' · ' + cleanStr_(descriptor.user), ipAddress, deviceInfo);
    return { success: true, account: cleanStr_(descriptor.account), user: cleanStr_(descriptor.user), password: secret };
  } catch (err) {
    aceLog_('Account Sound password reveal failed.');
    return { success: false, message: 'ตรวจสอบรหัสผ่านไม่สำเร็จ กรุณาลองอีกครั้ง' };
  }
}

/**
 * Team Data column A is the current-team roster; column B remains the team
 * profile field. Optional status columns are honored when present, without
 * changing the existing sheet schema. A null result means no roster could be
 * read, so callers should avoid hiding data based on an unavailable source.
 */
function getCurrentTeamNameMap_(spreadsheet, forceRead) {
  // Most callers only need the map when dissolved teams are excluded from
  // current views. Archive/report callers can force a read so history remains
  // available even when the active-list filter is switched off.
  if (!forceRead && !getCurrentDataFilterSettings_().excludeDissolvedTeams) return null;
  try {
    var ss = spreadsheet || SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('Team Data') || ss.getSheetByName('team data');
    var values = sheet && sheet.getLastRow() >= 1 ? (getCachedSheetValues_(sheet, 'team_profile_map', 30, 30, true) || []) : [];
    var headerRow = -1, statusIndex = -1;
    for (var r = 0; r < Math.min(values.length, 5); r++) {
      var row = values[r] || [];
      var first = cleanStr_(row[0]).toUpperCase().replace(/[\s_-]+/g, '');
      if (['TEAM','TEAMNAME','ทีม','ชื่อทีม'].indexOf(first) >= 0) {
        headerRow = r;
        row.forEach(function(cell, index) {
          var h = cleanStr_(cell).toUpperCase().replace(/[\s_-]+/g, '');
          if (['STATUS','TEAMSTATUS','ACTIVE','STATE','สถานะ','สถานะทีม','สถานะการใช้งาน'].indexOf(h) >= 0) statusIndex = index;
        });
      }
    }
    var firstDataRow = headerRow >= 0 ? headerRow + 1 : 0;
    var teamMap = Object.create(null);
    var sawTeam = false;
    for (var i = firstDataRow; i < values.length; i++) {
      var rowValues = values[i] || [];
      var team = cleanStr_(rowValues[0]);
      if (!team || /^(TEAM|TEAM NAME|ทีม|ชื่อทีม)$/i.test(team)) continue;
      sawTeam = true;
      var state = statusIndex >= 0 ? normalizeMappingVjOwner_(rowValues[statusIndex]) : '';
      if (/ยุบ|ยกเลิก|ไม่ใช้งาน|inactive|dissolv|closed|archived|terminated|false|^0$/.test(state)) continue;
      teamMap[normalizeAdminPermissionKey_(team)] = team;
    }
    // Explicit Team_Status entries override the roster list. This keeps a
    // dissolved team's historical score available while excluding it from
    // current rankings, even when the team's old row remains in Team Data.
    var statusOverrides = getTeamStatusOverrides_();
    if (statusOverrides) {
      Object.keys(statusOverrides).forEach(function(key) {
        var entry = statusOverrides[key];
        if (isDissolvedTeamStatus_(entry.status)) delete teamMap[key];
        else if (isActiveTeamStatus_(entry.status)) teamMap[key] = entry.teamName;
      });
    }
    return sawTeam || statusOverrides ? teamMap : null;
  } catch (err) {
    aceLog_('Current team roster lookup failed: ' + cleanStr_(err && err.message));
    return null;
  }
}

function getTeamStatusOverrides_() {
  try {
    var ss = aceOpenSpreadsheet_('teamStatus');
    var sheet = ss.getSheetByName(ACE_TEAM_STATUS_SHEET_NAME_);
    if (!sheet || sheet.getLastRow() < 2) return null;
    var rows = getCachedSheetValues_(sheet, 'team_status_overrides', 4, 30, true) || [];
    if (rows.length < 2) return null;
    var header = (rows[0] || []).map(function(value) {
      return cleanStr_(value).toUpperCase().replace(/[\s_-]+/g, '');
    });
    var teamIndex = header.indexOf('TEAM');
    if (teamIndex < 0) teamIndex = header.indexOf('ทีม');
    var statusIndex = header.indexOf('STATUS');
    if (statusIndex < 0) statusIndex = header.indexOf('สถานะ');
    if (teamIndex < 0 || statusIndex < 0) return null;
    var result = Object.create(null);
    for (var i = 1; i < rows.length; i++) {
      var teamName = cleanStr_(rows[i][teamIndex]);
      var key = normalizeAdminPermissionKey_(teamName);
      if (!key) continue;
      result[key] = { teamName: teamName, status: cleanStr_(rows[i][statusIndex]) };
    }
    return Object.keys(result).length ? result : null;
  } catch (err) {
    aceLog_('Team status override lookup failed; using Team Data roster fallback.');
    return null;
  }
}

function isDissolvedTeamStatus_(status) {
  return /ยุบ|ยกเลิก|ไม่ใช้งาน|inactive|dissolv|closed|archived|terminated|false|^0$/i.test(cleanStr_(status));
}

function isActiveTeamStatus_(status) {
  var value = cleanStr_(status);
  if (!value || isDissolvedTeamStatus_(value)) return false;
  return /^(active|ใช้งาน|ปัจจุบัน|กำลังดำเนินการ|เปิดใช้งาน|true|1)$/i.test(value);
}

function isCurrentTeamName_(teamName, currentTeamMap) {
  if (!currentTeamMap) return true;
  var key = normalizeAdminPermissionKey_(teamName);
  return !!key && Object.prototype.hasOwnProperty.call(currentTeamMap, key);
}

function isCurrentActiveRecord_(item, currentTeamMap) {
  var filters = getCurrentDataFilterSettings_();
  return !!item && (!filters.excludeResigned || !isResignedVj_(item)) && isCurrentTeamName_(item.team, currentTeamMap);
}

function shouldExcludeResignedVjName_(name, statusMap) {
  return getCurrentDataFilterSettings_().excludeResigned && isResignedVjName_(name, statusMap);
}

function getCurrentActiveMonthList_(items, currentTeamMap) {
  // Rankings always represent the current roster. The configurable filter is
  // retained for report/query views, but archived people and teams must never
  // take an active ranking slot.
  var list = (Array.isArray(items) ? items : []).filter(function(item) {
    return !!item && !isResignedVj_(item) && isCurrentTeamName_(item.team, currentTeamMap);
  });
  list.sort(function(a, b) { return (Number(b.currentDiamond) || 0) - (Number(a.currentDiamond) || 0); });
  list.forEach(function(item, index) { item.rank = index + 1; });
  return list;
}

/** Current roster identity lookup used to exclude gifts credited to former VJs or dissolved teams. */
function getCurrentVjRosterMap_(spreadsheet, currentTeamMap) {
  var ss = spreadsheet || SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('vj mc all') || ss.getSheetByName('VJ MC ALL') || ss.getSheetByName('vj_mc_all');
  if (!sheet) return null;
  var rows = getCachedSheetValues_(sheet, 'vj_roster', 13, 30);
  if (!rows || rows.length < 2) return null;
  var headerRow = -1, bestScore = 0;
  for (var hr = 0; hr < Math.min(rows.length, 5); hr++) {
    var score = 0;
    (rows[hr] || []).forEach(function(cell) {
      var h = cleanStr_(cell).toUpperCase().replace(/[\s_-]+/g, '');
      if (h === 'STAGENAME' || h === 'STGENAME' || h === 'ชื่อการแสดง') score += 3;
      if (h === 'TEAM' || h === 'ทีม') score += 1;
    });
    if (score > bestScore) { bestScore = score; headerRow = hr; }
  }
  if (headerRow < 0) headerRow = Math.min(1, rows.length - 1);
  var stageIdx = 1, teamIdx = 2, statusIdx = 12;
  (rows[headerRow] || []).forEach(function(cell, index) {
    var h = cleanStr_(cell).toUpperCase().replace(/[\s_-]+/g, '');
    if (h === 'STAGENAME' || h === 'STGENAME' || h === 'ชื่อการแสดง') stageIdx = index;
    else if (h === 'TEAM' || h === 'ทีม') teamIdx = index;
  });
  var result = Object.create(null);
  for (var i = headerRow + 1; i < rows.length; i++) {
    var row = rows[i] || [];
    var key = normalizeMappingVjOwner_(row[stageIdx]);
    if (!key) continue;
    result[key] = {
      name: cleanStr_(row[stageIdx]),
      team: cleanStr_(row[teamIdx]),
      status: cleanStr_(row[statusIdx]),
      current: (!getCurrentDataFilterSettings_().excludeResigned || !isResignedStatus_(row[statusIdx])) && isCurrentTeamName_(row[teamIdx], currentTeamMap)
    };
  }
  return result;
}

function isCurrentRosterVj_(name, rosterMap) {
  var key = normalizeMappingVjOwner_(name);
  if (!key || !rosterMap || !Object.prototype.hasOwnProperty.call(rosterMap, key)) return true;
  return rosterMap[key].current;
}

function getVJEmploymentStatusMap_(spreadsheet) {
  var ss = spreadsheet || SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('vj mc all') || ss.getSheetByName('VJ MC ALL') || ss.getSheetByName('vj_mc_all');
  if (!sheet) return Object.create(null);
  var rows = getCachedSheetValues_(sheet, 'vj_roster', 13, 30);
  if (!rows || rows.length < 2) return Object.create(null);
  var headerRow = -1, bestScore = 0;
  for (var hr = 0; hr < Math.min(rows.length, 5); hr++) {
    var score = 0;
    (rows[hr] || []).forEach(function(cell) {
      var h = cleanStr_(cell).toUpperCase().replace(/[\s_-]+/g, '');
      if (h === 'STAGENAME' || h === 'STGENAME' || h === 'ชื่อการแสดง') score += 3;
      if (h === 'STATUS' || h === 'EMPLOYMENTSTATUS' || h === 'สถานะ' || h === 'สถานะการทำงาน') score += 2;
    });
    if (score > bestScore) { bestScore = score; headerRow = hr; }
  }
  if (headerRow < 0) headerRow = Math.min(1, rows.length - 1);
  var headers = rows[headerRow] || [], stageIdx = 1, statusIdx = 12;
  headers.forEach(function(cell, index) {
    var h = cleanStr_(cell).toUpperCase().replace(/[\s_-]+/g, '');
    if (h === 'STAGENAME' || h === 'STGENAME' || h === 'ชื่อการแสดง') stageIdx = index;
  });
  var result = Object.create(null);
  for (var i = headerRow + 1; i < rows.length; i++) {
    var name = normalizeMappingVjOwner_(rows[i][stageIdx]);
    if (name) result[name] = cleanStr_(rows[i][statusIdx]);
  }
  return result;
}

/** Counts distinct people from the existing VJ/MC roster without changing its schema. */
function getVjRosterCounts_(spreadsheet, permissionPolicy) {
  var ss = spreadsheet || SpreadsheetApp.getActiveSpreadsheet();
  var currentTeams = getCurrentTeamNameMap_(ss);
  var sheet = ss.getSheetByName('vj mc all') || ss.getSheetByName('VJ MC ALL') || ss.getSheetByName('vj_mc_all');
  if (!sheet) return { currentVjCount: 0, allVjCount: 0, employeeCount: 0 };
  var rows = getCachedSheetValues_(sheet, 'vj_roster', 13, 30);
  if (!rows || rows.length < 2) return { currentVjCount: 0, allVjCount: 0, employeeCount: 0 };

  var headerRow = -1, bestScore = 0;
  for (var r = 0; r < Math.min(rows.length, 5); r++) {
    var score = 0;
    (rows[r] || []).forEach(function(cell) {
      var h = cleanStr_(cell).toUpperCase().replace(/[\s_-]+/g, '');
      if (h === 'STAGENAME' || h === 'STGENAME' || h === 'ชื่อการแสดง') score += 3;
      if (h === 'ROLE' || h === 'ตำแหน่ง') score += 2;
      if (h === 'TEAM' || h === 'ทีม') score += 1;
      if (h === 'STATUS' || h === 'EMPLOYMENTSTATUS' || h === 'สถานะ' || h === 'สถานะการทำงาน') score += 1;
    });
    if (score > bestScore) { bestScore = score; headerRow = r; }
  }
  if (headerRow < 0) headerRow = Math.min(1, rows.length - 1);
  var headers = rows[headerRow] || [], stageIdx = 1, roleIdx = 3, teamIdx = 2, statusIdx = 12;
  headers.forEach(function(cell, index) {
    var h = cleanStr_(cell).toUpperCase().replace(/[\s_-]+/g, '');
    if (h === 'STAGENAME' || h === 'STGENAME' || h === 'ชื่อการแสดง') stageIdx = index;
    else if (h === 'ROLE' || h === 'ตำแหน่ง') roleIdx = index;
    else if (h === 'TEAM' || h === 'ทีม') teamIdx = index;
  });

  var people = Object.create(null);
  for (var i = headerRow + 1; i < rows.length; i++) {
    var row = rows[i] || [], name = cleanStr_(row[stageIdx]);
    if (!name) continue;
    var team = cleanStr_(row[teamIdx]) || '-';
    if (!isCurrentTeamName_(team, currentTeams)) continue;
    var role = cleanStr_(row[roleIdx]) || '';
    var key = normalizeMappingVjOwner_(name);
    if (!key) continue;
    if (permissionPolicy && permissionPolicy.custom &&
        (!adminTeamAllowed_(permissionPolicy, team) || !adminVjAllowed_(permissionPolicy, name, team))) continue;
    var state = getEmploymentState_(row[statusIdx]);
    var roleKey = normalizeMappingVjOwner_(role);
    var type = /\bmc\b/i.test(roleKey) ? 'MC' : (/\bvj\b/i.test(roleKey) || !roleKey ? 'VJ' : 'OTHER');
    people[key] = { name: name, role: role || 'ไม่ระบุตำแหน่ง', type: type, state: state };
  }
  var statusCounts = { working: 0, resigned: 0, unknown: 0 };
  var byType = {
    VJ: { working: 0, resigned: 0, unknown: 0, total: 0 },
    MC: { working: 0, resigned: 0, unknown: 0, total: 0 }
  };
  var positionMap = Object.create(null);
  Object.keys(people).forEach(function(key) {
    var person = people[key], state = person.state, roleKey = person.role;
    statusCounts[state]++;
    if (person.type === 'VJ' || person.type === 'MC') {
      byType[person.type][state]++;
      byType[person.type].total++;
    }
    var position = positionMap[roleKey] || (positionMap[roleKey] = { position: roleKey, working: 0, resigned: 0, unknown: 0, total: 0 });
    position[state]++;
    position.total++;
  });
  var byPosition = Object.keys(positionMap).map(function(key) { return positionMap[key]; })
    .sort(function(a, b) { return b.total - a.total || a.position.localeCompare(b.position); });
  return {
    currentVjCount: byType.VJ.working,
    allVjCount: byType.VJ.working + byType.VJ.unknown,
    currentMcCount: byType.MC.working,
    allMcCount: byType.MC.working + byType.MC.unknown,
    employeeCount: Object.keys(people).filter(function(key) { return people[key].state !== 'resigned'; }).length,
    statusCounts: statusCounts,
    byType: byType,
    byPosition: byPosition
  };
}

function isResignedVjName_(name, statusMap) {
  var key = normalizeMappingVjOwner_(name);
  return !!key && isResignedStatus_((statusMap || getVJEmploymentStatusMap_())[key]);
}

// Short-lived cache for read-heavy sheets that contain no credentials. The
// dimensions in the key invalidate appended rows; edits are refreshed by TTL.
function getCachedSheetValues_(sheet, cacheGroup, maxColumns, ttlSeconds, displayValues) {
  if (!sheet) return [];
  var lastRow = sheet.getLastRow();
  var lastColumn = Math.min(sheet.getLastColumn(), Number(maxColumns) || sheet.getLastColumn());
  if (!lastRow || !lastColumn) return [];
  var parent = sheet.getParent ? sheet.getParent() : SpreadsheetApp.getActiveSpreadsheet();
  var key = ['ACE_READ_V3', parent ? parent.getId() : 'active', cacheGroup, displayValues ? 'display' : 'raw', lastRow, lastColumn].join('_').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 240);
  var cache = CacheService.getScriptCache();
  var chunkRows = 60;
  var chunkCount = Math.ceil(lastRow / chunkRows);
  var ttl = Math.min(Math.max(Number(ttlSeconds) || 20, 5), 60);
  var parseCached = function(serialized) {
    return JSON.parse(serialized, function(k, value) {
      return value && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, '__aceDateMillis') ? new Date(value.__aceDateMillis) : value;
    });
  };
  var serializeRows = function(rows) {
    return JSON.stringify(rows.map(function(row) { return row.map(function(value) { return value instanceof Date ? { __aceDateMillis: value.getTime() } : value; }); }));
  };
  try {
    var cached = cache.get(key);
    if (cached) return parseCached(cached);
    // Large sheets exceed a single Apps Script Cache entry. Read cached row
    // chunks in one batch so repeat dashboard/chat requests avoid Sheet reads.
    var chunkKeys = [];
    for (var chunkIndex = 0; chunkIndex < chunkCount; chunkIndex++) chunkKeys.push(key + '_c' + chunkIndex);
    var cachedChunks = cache.getAll(chunkKeys);
    var allChunksFound = chunkKeys.every(function(chunkKey) { return !!cachedChunks[chunkKey]; });
    if (allChunksFound) {
      var combined = [];
      chunkKeys.forEach(function(chunkKey) { combined = combined.concat(parseCached(cachedChunks[chunkKey])); });
      return combined;
    }
  } catch (ignore) {}
  var range = sheet.getRange(1, 1, lastRow, lastColumn);
  var values = displayValues ? range.getDisplayValues() : range.getValues();
  try {
    var cacheValues = values;
    if (cacheGroup === 'vj_roster') {
      // PIN/password columns are needed only during direct authentication reads.
      // Remove them from shared cache entries used by dashboards and pickers.
      cacheValues = values.map(function(row) { return row.slice(); });
      var secretColumns = Object.create(null);
      for (var scanRow = 0; scanRow < Math.min(5, cacheValues.length); scanRow++) {
        cacheValues[scanRow].forEach(function(cell, column) {
          var header = cleanStr_(cell).toUpperCase().replace(/[\s_-]+/g, '');
          if (/^(PASSWORD|PASSCODE|PIN|รหัสผ่าน)$/.test(header)) secretColumns[column] = true;
        });
      }
      Object.keys(secretColumns).forEach(function(column) {
        for (var dataRow = 0; dataRow < cacheValues.length; dataRow++) cacheValues[dataRow][Number(column)] = '';
      });
    }
    var serialized = serializeRows(cacheValues);
    if (serialized && Utilities.newBlob(serialized, 'application/json').getBytes().length < 90000) {
      cache.put(key, serialized, ttl);
    } else {
      var chunkEntries = {};
      for (var rowStart = 0, cacheChunkIndex = 0; rowStart < cacheValues.length; rowStart += chunkRows, cacheChunkIndex++) {
        var chunkText = serializeRows(cacheValues.slice(rowStart, rowStart + chunkRows));
        if (chunkText && Utilities.newBlob(chunkText, 'application/json').getBytes().length < 90000) chunkEntries[key + '_c' + cacheChunkIndex] = chunkText;
      }
      if (Object.keys(chunkEntries).length) cache.putAll(chunkEntries, ttl);
    }
  } catch (ignore) {}
  return values;
}

function invalidateCachedSheetValues_(sheet, cacheGroup, maxColumns, displayValues) {
  if (!sheet) return;
  var lastRow=sheet.getLastRow(), lastColumn=Math.min(sheet.getLastColumn(),Number(maxColumns)||sheet.getLastColumn());
  if(!lastRow||!lastColumn)return;
  var parent=sheet.getParent?sheet.getParent():SpreadsheetApp.getActiveSpreadsheet();
  var key=['ACE_READ_V3',parent?parent.getId():'active',cacheGroup,displayValues?'display':'raw',lastRow,lastColumn].join('_').replace(/[^A-Za-z0-9_-]/g,'_').slice(0,240);
  var keys=[key];for(var i=0;i<Math.ceil(lastRow/60);i++)keys.push(key+'_c'+i);
  try{CacheService.getScriptCache().removeAll(keys);}catch(ignore){}
}

function safeSheetText_(value) {
  var text = cleanStr_(value);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

// Server-side bearer sessions keep PINs out of browser storage. Expiry is an
// inactivity timeout is controlled by the Super Admin session policy below.
var ACE_SESSION_TOUCH_INTERVAL_MS = 60 * 1000;
var ACE_SESSION_POLICY_PROPERTY_ = 'ACE_SESSION_POLICY_V1';
var ACE_SESSION_POLICY_MINUTES_MIN_ = 5;
var ACE_SESSION_POLICY_MINUTES_MAX_ = 360; // Apps Script CacheService supports up to 6 hours.
var ACE_LOGIN_FAILURE_TTL_SECONDS = 900;
var ACE_LOGIN_MAX_FAILURES = 8;
var ACE_LOGIN_TRACKING_SHEET_ = 'User_Login_Tracking';
var ACE_INACTIVE_POLICY_PROPERTY_ = 'ACE_INACTIVE_BLOCK_POLICY_V1';
var ACE_LOGIN_SETTINGS_PROPERTY_ = 'ACE_LOGIN_TRACKING_SETTINGS_V2';
var ACE_LOGIN_TRACKING_CACHE_KEY_ = 'ACE_LOGIN_TRACKING_DASHBOARD_V2';
var ACE_LOGIN_TRACKING_HEADERS_ = ['Account_Key','Employee_ID','Stage_Name','Full_Name','Team','Role','Last_Login_At','Reset_Base_At','Next_Reset_At','Account_Status','Block_Reason','Scheduled_Open_At','Scheduled_Close_At','Updated_By','Updated_At','Last_IP','Last_Device','Created_At','Auto_Blocked_At'];

function normalizeLoginContactChannels_(items) {
  var allowed = ['LINE','WECHAT','WHATSAPP','TELEGRAM','PHONE','EMAIL','URL','OTHER'];
  if (!Array.isArray(items)) return [];
  return items.slice(0, 8).map(function(item) {
    item = item || {};
    var type = cleanStr_(item.type).toUpperCase(), value = cleanStr_(item.value).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 160);
    return allowed.indexOf(type) >= 0 && value ? { type: type, value: value } : null;
  }).filter(function(item) { return !!item; });
}

function getInactiveBlockPolicy_() {
  var policy = { enabled: false, autoBlockEnabled: false, maxInactiveDays: 30, inactivityLimitDays: 30, warningDays: 2, warningHours: 24, startNeverLoggedIn: false, dailyResetTime: '00:00', blockedContactMessage: 'กรุณาติดต่อผู้ดูแลระบบ (Admin) เพื่อขอปลดบล็อก', blockedContactChannels: [], systemScheduleStart: '', systemScheduleEnd: '', disabledTeams: [], accountSchedules: {} };
  try {
    var props = PropertiesService.getScriptProperties(), raw = props.getProperty(ACE_INACTIVE_POLICY_PROPERTY_), extra = props.getProperty(ACE_LOGIN_SETTINGS_PROPERTY_);
    var saved = raw ? JSON.parse(raw) : {}, settings = extra ? JSON.parse(extra) : {};
    policy.enabled = settings.autoBlockEnabled === true || saved.enabled === true;
    policy.autoBlockEnabled = policy.enabled;
    var days = Number(settings.inactivityLimitDays || saved.maxInactiveDays), warning = Number(saved.warningDays);
    if (isFinite(days)) policy.maxInactiveDays = policy.inactivityLimitDays = Math.max(1, Math.min(3650, Math.floor(days)));
    if (isFinite(warning)) policy.warningDays = Math.max(0, Math.min(policy.maxInactiveDays - 1, Math.floor(warning)));
    policy.warningHours = 24;
    policy.startNeverLoggedIn = saved.startNeverLoggedIn === true;
    policy.dailyResetTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(cleanStr_(settings.dailyResetTime)) ? settings.dailyResetTime : '00:00';
    policy.blockedContactMessage = cleanStr_(settings.blockedContactMessage) || policy.blockedContactMessage;
    policy.blockedContactChannels = normalizeLoginContactChannels_(settings.blockedContactChannels);
    policy.systemScheduleStart = cleanStr_(settings.systemScheduleStart);
    policy.systemScheduleEnd = cleanStr_(settings.systemScheduleEnd);
    policy.disabledTeams = Array.isArray(settings.disabledTeams) ? settings.disabledTeams : [];
    policy.accountSchedules = settings.accountSchedules && typeof settings.accountSchedules === 'object' ? settings.accountSchedules : {};
    policy.updatedAt = cleanStr_(settings.updatedAt || saved.updatedAt);
    policy.updatedBy = cleanStr_(settings.updatedBy || saved.updatedBy);
  } catch (ignore) {}
  return policy;
}

function getLoginTrackingSettings_() { return getInactiveBlockPolicy_(); }

function invalidateLoginTrackingCache_() {
  var cache = CacheService.getScriptCache();
  cache.remove(ACE_LOGIN_TRACKING_CACHE_KEY_);
  cache.remove('ACE_LOGIN_ROSTER_V2');
}

function loginTrackingAccountKey_(employeeId, stageName, team) {
  var id = cleanStr_(employeeId).toLowerCase();
  if (id) return 'EMP:' + id;
  return 'VJ:' + normalizeAdminPermissionKey_(stageName) + '|' + normalizeAdminPermissionKey_(team);
}

// Tracking-sheet implementation: all row offsets below follow ACE_LOGIN_TRACKING_HEADERS_.
// Migration is additive; the legacy ACE_Login_Tracking sheet remains untouched.
function getOrCreateLoginTrackingSheet_() {
  var ss=SpreadsheetApp.getActiveSpreadsheet(), sheet=ss.getSheetByName(ACE_LOGIN_TRACKING_SHEET_);
  if(!sheet){
    sheet=ss.insertSheet(ACE_LOGIN_TRACKING_SHEET_);
    sheet.getRange(1,1,1,ACE_LOGIN_TRACKING_HEADERS_.length).setValues([ACE_LOGIN_TRACKING_HEADERS_]).setFontWeight('bold');sheet.setFrozenRows(1);
  }
  if(sheet.getLastRow()===0){sheet.getRange(1,1,1,ACE_LOGIN_TRACKING_HEADERS_.length).setValues([ACE_LOGIN_TRACKING_HEADERS_]).setFontWeight('bold');sheet.setFrozenRows(1);}
  if(sheet.getLastRow()===1){
    var old=ss.getSheetByName('ACE_Login_Tracking');
    if(old&&old.getLastRow()>1){
      var oldRows=old.getRange(2,1,old.getLastRow()-1,Math.min(13,old.getLastColumn())).getValues();
      var migrated=oldRows.map(function(o){var n=new Array(ACE_LOGIN_TRACKING_HEADERS_.length).fill('');n[0]=o[0];n[1]=o[1];n[2]=o[2];n[4]=o[3];n[5]=o[4];n[6]=o[5];n[15]=o[6];n[16]=o[7];n[7]=o[8];n[9]=String(o[9]||'ACTIVE').toUpperCase()==='LOCKED'?'MANUAL_BLOCKED':o[9];n[17]=o[10];n[14]=o[11];n[18]=o[12];return n;});
      if(migrated.length)sheet.getRange(2,1,migrated.length,ACE_LOGIN_TRACKING_HEADERS_.length).setValues(migrated);
    }
  }
  return sheet;
}

function loginTrackingTeamSetting_(policy,team){var k=normalizeAdminPermissionKey_(team);return(policy.disabledTeams||[]).find(function(x){return normalizeAdminPermissionKey_(x.team)===k;})||null;}
function loginTrackingComputeState_(account,row,p,now){
  var result={policy:p,status:'ACTIVE',inactive:null,lastLogin:null,nextReset:null,reason:'',accountKey:''};if(!account)return result;
  var key=loginTrackingAccountKey_(account.employeeId,account.stageName,account.team),inactive=loginTrackingInactive_(row,p,now),last=loginTrackingDate_(row[6]),stored=cleanStr_(row[9]).toUpperCase(),reason=cleanStr_(row[10]),status='ACTIVE',teamRule=loginTrackingTeamSetting_(p,account.team),person=p.accountSchedules[key]||{},start=loginTrackingDate_(person.openAt||row[11]),end=loginTrackingDate_(person.closeAt||row[12]);result.accountKey=key;
  result.lastLogin=last;result.inactive=inactive;result.nextReset=loginTrackingDate_(row[8])||loginTrackingNextReset_(inactive.anchor,p);result.teamDisabled=!!teamRule;result.accountSchedule=person;result.teamRule=teamRule;
  if(stored==='MANUAL_BLOCKED'||person.manualBlocked===true){status='MANUAL_BLOCKED';reason=person.reason||reason||'ระงับโดยผู้ดูแลระบบ';}
  if(status==='ACTIVE'&&teamRule){
    var teamOpen=loginTrackingDate_(teamRule.openAt),teamClose=loginTrackingDate_(teamRule.closeAt);
    // A team rule suspends access until its optional open time, then allows access
    // only until the optional close time. With no dates, the team stays disabled.
    var teamIsDisabled=(!teamOpen||now<teamOpen)||(!!teamClose&&now>=teamClose);
    result.teamDisabled=teamIsDisabled;
    if(teamIsDisabled){status='TEAM_DISABLED';reason=cleanStr_(teamRule.reason)||'ทีมถูกปิดใช้งานชั่วคราว';}
  }
  if(status==='ACTIVE'&&((start&&now<start)||(end&&now>=end))){status='SCHEDULED_OFF';reason=person.reason||'อยู่นอกช่วงเวลาเปิดใช้งานของบัญชี';}
  if(status==='ACTIVE'){var gs=loginTrackingDate_(p.systemScheduleStart),ge=loginTrackingDate_(p.systemScheduleEnd);if((gs&&now<gs)||(ge&&now>=ge)){status='SCHEDULED_OFF';reason='อยู่นอกเวลาที่ระบบเปิดให้บริการ';}}
  var effectiveReset=loginTrackingNextReset_(inactive.anchor,p), expired=(p.enabled||p.autoBlockEnabled)&&effectiveReset&&now.getTime()>=effectiveReset.getTime();
  result.nextReset=effectiveReset;
  if(status==='ACTIVE'&&stored==='AUTO_BLOCKED'&&!p.enabled)status='ACTIVE';else if(status==='ACTIVE'&&(stored==='AUTO_BLOCKED'||expired)){status='AUTO_BLOCKED';reason=reason||'ไม่ได้เข้าสู่ระบบติดต่อกันเกิน '+p.maxInactiveDays+' วัน';}
  result.status=status;result.reason=reason;result.storedStatus=stored;return result;
}

function loginTrackingReadMap_(sheet) {
  var rows = sheet && sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, ACE_LOGIN_TRACKING_HEADERS_.length).getValues() : [];
  var map = Object.create(null), rowNumbers = Object.create(null);
  rows.forEach(function(row, i) { var key=cleanStr_(row[0]); if(key){map[key]=row;rowNumbers[key]=i+2;} });
  return { rows: rows, map: map, rowNumbers: rowNumbers };
}

function loginTrackingFindRow_(sheet, accountKey) { return loginTrackingReadMap_(sheet).rowNumbers[accountKey] || 0; }
function loginTrackingFindIdentityRow_(sheet, employeeId, stageName, team) { return loginTrackingFindRow_(sheet, loginTrackingAccountKey_(employeeId, stageName, team)); }

function loginTrackingDate_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return value;
  if (!value) return null;
  var parsed = new Date(value);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function loginTrackingInactive_(row, policy, now) {
  var lastLogin = loginTrackingDate_(row[6]), resetAt = loginTrackingDate_(row[7]), createdAt = loginTrackingDate_(row[17]);
  var anchor = lastLogin;
  if (resetAt && (!anchor || resetAt.getTime() > anchor.getTime())) anchor = resetAt;
  if (!anchor && policy.startNeverLoggedIn) anchor = createdAt;
  if (!anchor) return { anchor:null, elapsedMs:null, days:null, hours:null, minutes:null, seconds:null };
  var elapsed = Math.max(0, now.getTime() - anchor.getTime());
  return { anchor:anchor, elapsedMs:elapsed, days:Math.floor(elapsed/86400000), hours:Math.floor((elapsed%86400000)/3600000), minutes:Math.floor((elapsed%3600000)/60000), seconds:Math.floor((elapsed%60000)/1000) };
}

function loginTrackingFormatDate_(value) {
  var date = loginTrackingDate_(value);
  return date ? Utilities.formatDate(date, 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm:ssXXX") : '';
}

function loginTrackingNextReset_(anchor, policy) {
  if (!anchor) return null;
  var days = Math.max(1, Number(policy && policy.maxInactiveDays) || 30);
  var threshold = new Date(anchor.getTime() + days * 86400000);
  var targetDay = Utilities.formatDate(threshold, 'Asia/Bangkok', 'yyyy-MM-dd');
  var hhmm = cleanStr_(policy && policy.dailyResetTime || '00:00');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm)) hhmm = '00:00';
  var result = new Date(targetDay + 'T' + hhmm + ':00+07:00');
  // Daily reset is a preferred checkpoint; never let it expire before the full limit.
  if (!isNaN(result.getTime()) && result.getTime() < threshold.getTime()) result = new Date(result.getTime() + 86400000);
  return isNaN(result.getTime()) ? threshold : result;
}

function loginTrackingEvaluate_(account, shouldBlock) {
  var policy=getInactiveBlockPolicy_(),sheet=getOrCreateLoginTrackingSheet_(),all=loginTrackingReadMap_(sheet),key=loginTrackingAccountKey_(account&&account.employeeId,account&&account.stageName,account&&account.team),rn=all.rowNumbers[key],row=rn?all.map[key]:new Array(ACE_LOGIN_TRACKING_HEADERS_.length).fill(''),now=new Date();
  var result=loginTrackingComputeState_(account,row,policy,now);
  if (!rn && shouldBlock && result.status !== 'ACTIVE') {
    row[0]=key;row[1]=cleanStr_(account.employeeId);row[2]=cleanStr_(account.stageName);row[3]=cleanStr_(account.fullName);row[4]=cleanStr_(account.team);row[5]=cleanStr_(account.role);
    row[8]=result.nextReset||'';row[9]=result.status;row[10]=result.reason;row[13]='SYSTEM';row[14]=now;row[15]=cleanStr_(account.ipAddress);row[16]=cleanStr_(account.deviceInfo).slice(0,250);row[17]=now;
    if(result.status==='AUTO_BLOCKED')row[18]=now;
    sheet.getRange(sheet.getLastRow()+1,1,1,row.length).setValues([row]);
    if(result.status==='AUTO_BLOCKED')writeLog_('VJ',cleanStr_(account.stageName),'AUTO_BLOCK','ระงับอัตโนมัติ: ไม่เข้าสู่ระบบเกิน '+policy.maxInactiveDays+' วัน',cleanStr_(account.ipAddress),cleanStr_(account.deviceInfo));
    invalidateLoginTrackingCache_();return result;
  }
  if(rn&&shouldBlock&&result.status!==result.storedStatus){row[9]=result.status;row[10]=result.reason;row[14]=now;if(result.status==='AUTO_BLOCKED')row[18]=now;if(result.status==='ACTIVE')row[18]='';sheet.getRange(rn,1,1,row.length).setValues([row]);if(result.status==='AUTO_BLOCKED'&&result.storedStatus!=='AUTO_BLOCKED')writeLog_('VJ',cleanStr_(account.stageName),'AUTO_BLOCK','ระงับอัตโนมัติ: ไม่เข้าสู่ระบบเกิน '+policy.maxInactiveDays+' วัน',cleanStr_(account.ipAddress),cleanStr_(account.deviceInfo));invalidateLoginTrackingCache_();}
  return result;
}

function recordSuccessfulVjLogin_(account, ipAddress, deviceInfo) {
  var sheet=getOrCreateLoginTrackingSheet_(), now=new Date(), key=loginTrackingAccountKey_(account.employeeId,account.stageName,account.team), all=loginTrackingReadMap_(sheet), rowNumber=all.rowNumbers[key], row=rowNumber?all.map[key]:new Array(ACE_LOGIN_TRACKING_HEADERS_.length).fill('');
  row[0]=key;row[1]=cleanStr_(account.employeeId);row[2]=cleanStr_(account.stageName);row[3]=cleanStr_(account.fullName);row[4]=cleanStr_(account.team);row[5]=cleanStr_(account.role);row[6]=now;row[7]=now;row[8]=loginTrackingNextReset_(now,getInactiveBlockPolicy_());row[9]='ACTIVE';row[10]='';row[13]='SYSTEM';row[14]=now;row[15]=cleanStr_(ipAddress);row[16]=cleanStr_(deviceInfo).slice(0,250);if(!row[17])row[17]=now;row[18]='';
  if(rowNumber)sheet.getRange(rowNumber,1,1,row.length).setValues([row]);else sheet.getRange(sheet.getLastRow()+1,1,1,row.length).setValues([row]);
  invalidateLoginTrackingCache_();
}

function getLoginTrackingPolicyForAdmin(sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  return { success: true, policy: getInactiveBlockPolicy_() };
}

function saveLoginTrackingPolicyForAdmin(enabled, maxInactiveDays, startNeverLoggedIn, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var days = Number(maxInactiveDays);
  if (!isFinite(days) || Math.floor(days) !== days || days < 1 || days > 3650) return { success: false, message: 'กำหนดจำนวนวันได้ตั้งแต่ 1 ถึง 3,650 วัน' };
  var prev=getInactiveBlockPolicy_(), policy = { autoBlockEnabled:enabled===true, inactivityLimitDays:days, dailyResetTime:prev.dailyResetTime, blockedContactMessage:prev.blockedContactMessage, blockedContactChannels:prev.blockedContactChannels, systemScheduleStart:prev.systemScheduleStart, systemScheduleEnd:prev.systemScheduleEnd, disabledTeams:prev.disabledTeams, accountSchedules:prev.accountSchedules, updatedAt:new Date().toISOString(), updatedBy:auth.session.userName };
  PropertiesService.getScriptProperties().setProperty(ACE_LOGIN_SETTINGS_PROPERTY_,JSON.stringify(policy));
  PropertiesService.getScriptProperties().setProperty(ACE_INACTIVE_POLICY_PROPERTY_,JSON.stringify({enabled:policy.autoBlockEnabled,maxInactiveDays:days,warningDays:Math.min(2,days-1),startNeverLoggedIn:startNeverLoggedIn===true,updatedAt:policy.updatedAt,updatedBy:policy.updatedBy}));
  writeLog_('ADMIN', auth.session.userName, 'INACTIVE_BLOCK_POLICY_UPDATED', 'ปรับระบบติดตาม Login: ' + (enabled?'เปิด':'ปิด') + ', เกณฑ์ ' + days + ' วัน', ipAddress, deviceInfo);invalidateLoginTrackingCache_();
  return { success: true, policy: getInactiveBlockPolicy_(), message: 'บันทึกการตั้งค่าการติดตาม Login แล้ว' };
}

function getLoginTrackingForAdmin(sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var cached=CacheService.getScriptCache().get(ACE_LOGIN_TRACKING_CACHE_KEY_);
  if(cached){try{var snap=JSON.parse(cached);if(Date.now()-Number(snap.at)<30000)return{success:true,policy:snap.policy,summary:snap.summary,list:snap.list,alerts:snap.alerts,teams:snap.teams,serverTime:loginTrackingFormatDate_(new Date()),cached:true};}catch(ignore){}}
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var roster = ss.getSheetByName('vj mc all') || ss.getSheetByName('vjmcall') || ss.getSheetByName('VJ MC ALL') || ss.getSheetByName('vj_mc_all');
  if (!roster || roster.getLastRow() < 2) return { success: true, policy: getInactiveBlockPolicy_(), summary: { total: 0, active: 0, warning: 0, blocked: 0, disabled:0, scheduled:0 }, list: [], teams:[], alerts:[],serverTime:loginTrackingFormatDate_(new Date()) };
  var values = roster.getRange(1, 1, roster.getLastRow(), Math.min(14, Math.max(13, roster.getLastColumn()))).getValues();
  var headers = values[0] || [], idx = { name: 1, team: 2, role: 3, status: 12, employee: 13 };
  for (var c = 0; c < headers.length; c++) {
    var h = cleanStr_(headers[c]).toUpperCase().replace(/[\s_-]+/g, '');
    if (h === 'STAGENAME' || h === 'ชื่อการแสดง') idx.name = c;
    if (h === 'TEAM' || h === 'ทีม') idx.team = c;
    if (h === 'ROLE' || h === 'ตำแหน่ง') idx.role = c;
    if (h === 'EMPLOYMENTSTATUS' || h === 'สถานะการทำงาน') idx.status = c;
    if (['EMPLOYEEID','EMPID','STAFFID','รหัสพนักงาน','รหัสบุคลากร'].indexOf(h) >= 0) idx.employee = c;
  }
  var policy = getInactiveBlockPolicy_(), now = new Date(), list = [], seen = Object.create(null);
  var tracking = getOrCreateLoginTrackingSheet_(), trackerRows = tracking.getLastRow() > 1 ? tracking.getRange(2, 1, tracking.getLastRow() - 1, ACE_LOGIN_TRACKING_HEADERS_.length).getValues() : [];
  var trackerMap = Object.create(null),trackerIndex=Object.create(null),newRows=[];
  trackerRows.forEach(function(row,i) { trackerMap[cleanStr_(row[0])] = row;trackerIndex[cleanStr_(row[0])]=i; });
  for (var r = 1; r < values.length; r++) {
    var src = values[r], stage = cleanStr_(src[idx.name]), team = cleanStr_(src[idx.team]) || '-', role = cleanStr_(src[idx.role]) || '-', employeeId = cleanStr_(src[idx.employee]);
    if (!stage || isResignedStatus_(src[idx.status])) continue;
    var roleNorm = role.toUpperCase();
    if (roleNorm && roleNorm.indexOf('VJ') < 0 && roleNorm.indexOf('MC') < 0) continue;
    var key = loginTrackingAccountKey_(employeeId, stage, team);
    if (seen[key]) continue;
    seen[key] = true;
    var tracked = trackerMap[key] || new Array(ACE_LOGIN_TRACKING_HEADERS_.length).fill('');
    if (!trackerMap[key]) { tracked[0]=key;tracked[1]=employeeId;tracked[2]=stage;tracked[3]=cleanStr_(src[0]);tracked[4]=team;tracked[5]=role;tracked[9]='ACTIVE';tracked[17]=now;trackerMap[key]=tracked;trackerIndex[key]=trackerRows.length+newRows.length;newRows.push(tracked); }
  }
  if(newRows.length)tracking.getRange(tracking.getLastRow()+1,1,newRows.length,ACE_LOGIN_TRACKING_HEADERS_.length).setValues(newRows);
  var updates=[],teamsSeen=Object.create(null);
  for (var r = 1; r < values.length; r++) {
    var src=values[r],stage=cleanStr_(src[idx.name]),team=cleanStr_(src[idx.team])||'-',role=cleanStr_(src[idx.role])||'-',employeeId=cleanStr_(src[idx.employee]);
    if(!stage||isResignedStatus_(src[idx.status]))continue;var roleNorm=role.toUpperCase();if(roleNorm&&roleNorm.indexOf('VJ')<0&&roleNorm.indexOf('MC')<0)continue;
    var key=loginTrackingAccountKey_(employeeId,stage,team);if(!seen[key])continue;seen[key]=false;
    var tracked=trackerMap[key],account={employeeId:employeeId,stageName:stage,team:team,role:role},state=loginTrackingComputeState_(account,tracked,policy,now),inactive=state.inactive,lastLogin=loginTrackingDate_(tracked[6]),status=state.status;
    var status = state.status;
    var nextReset=state.nextReset, fullName=cleanStr_(src[0]);
    var warning = policy.enabled && status === 'ACTIVE' && nextReset && nextReset.getTime()>now.getTime() && nextReset.getTime()-now.getTime()<=24*60*60*1000;
    teamsSeen[team]=true;
    if(status!==state.storedStatus){tracked[9]=status;tracked[10]=state.reason;tracked[14]=now;if(status==='AUTO_BLOCKED'){tracked[18]=now;if(state.storedStatus!=='AUTO_BLOCKED')writeLog_('VJ',stage,'AUTO_BLOCK','ระงับอัตโนมัติ: ไม่เข้าสู่ระบบเกิน '+policy.maxInactiveDays+' วัน','', '');}if(status==='ACTIVE')tracked[18]='';updates.push({index:trackerIndex[key],row:tracked});}
    list.push({accountKey:key,employeeId:employeeId||'-',stageName:stage,fullName:fullName,team:team,role:role,lastLogin:lastLogin?Utilities.formatDate(lastLogin,'Asia/Bangkok','yyyy-MM-dd HH:mm:ss'):'',lastLoginIso:loginTrackingFormatDate_(lastLogin),inactiveDays:inactive.days,inactiveHours:inactive.hours,inactiveMinutes:inactive.minutes,nextResetAt:loginTrackingFormatDate_(nextReset),countdownMs:nextReset?Math.max(0,nextReset.getTime()-now.getTime()):null,status:status,warning:warning,reason:state.reason,teamDisabled:state.teamDisabled,ipAddress:cleanStr_(tracked[15]),deviceInfo:cleanStr_(tracked[16]),lastAnchor:inactive.anchor?Utilities.formatDate(inactive.anchor,'Asia/Bangkok','yyyy-MM-dd HH:mm:ss'):'',avatarUrl:getProfilePicUrl_(cleanStr_(src[7]),stage)});
  }
  // Persist status transitions in contiguous batches after all in-memory evaluation.
  updates.sort(function(a,b){return a.index-b.index;});
  for(var ui=0;ui<updates.length;){var start=ui,end=ui+1;while(end<updates.length&&updates[end].index===updates[end-1].index+1)end++;var batch=updates.slice(start,end).map(function(u){return u.row;});tracking.getRange(updates[start].index+2,1,batch.length,ACE_LOGIN_TRACKING_HEADERS_.length).setValues(batch);ui=end;}
  var summary = { total:0,active:0,warning:0,blocked:0,disabled:0,scheduled:0 }, alerts=[];
  list.forEach(function(item){summary.total++;if(item.status==='AUTO_BLOCKED'||item.status==='MANUAL_BLOCKED')summary.blocked++;else if(item.status==='TEAM_DISABLED')summary.disabled++;else if(item.status==='SCHEDULED_OFF')summary.scheduled++;else if(item.warning)summary.warning++;else summary.active++;
    if(item.warning)alerts.push({type:'WARNING',stageName:item.stageName,employeeId:item.employeeId,team:item.team,nextResetAt:item.nextResetAt,message:'ใกล้ครบกำหนดตรวจสอบการไม่เข้าใช้งาน'});
    if(item.status==='AUTO_BLOCKED'||item.status==='MANUAL_BLOCKED')alerts.push({type:'BLOCKED',stageName:item.stageName,employeeId:item.employeeId,team:item.team,message:item.reason|| (item.status==='AUTO_BLOCKED'?'ถูกระงับอัตโนมัติ':'ถูกระงับโดยผู้ดูแล')});
    else if(item.status==='TEAM_DISABLED'||item.status==='SCHEDULED_OFF')alerts.push({type:'DISABLED',stageName:item.stageName,employeeId:item.employeeId,team:item.team,message:item.reason||'ไม่สามารถเข้าใช้ได้ตามสถานะที่กำหนด'});
  });
  list.sort(function(a,b){return (b.status==='AUTO_BLOCKED'?1:0)-(a.status==='AUTO_BLOCKED'?1:0)||(Number(b.inactiveDays)||-1)-(Number(a.inactiveDays)||-1)||a.stageName.localeCompare(b.stageName);});
  var teams=Object.keys(teamsSeen).sort(), cache=CacheService.getScriptCache();cache.put(ACE_LOGIN_TRACKING_CACHE_KEY_,JSON.stringify({at:Date.now(),policy:policy,summary:summary,list:list,alerts:alerts,teams:teams}),45);
  return { success:true,policy:policy,summary:summary,list:list,alerts:alerts,teams:teams,serverTime:loginTrackingFormatDate_(now) };
}

function unblockLoginTrackingAccount(employeeId, stageName, team, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var key = loginTrackingAccountKey_(employeeId, stageName, team), sheet = getOrCreateLoginTrackingSheet_(), rowNumber = loginTrackingFindRow_(sheet, key);
  if (!rowNumber) return { success: false, message: 'ไม่พบประวัติ Login ของบัญชีนี้' };
  var now = new Date();
  var props=PropertiesService.getScriptProperties(),settings=JSON.parse(props.getProperty(ACE_LOGIN_SETTINGS_PROPERTY_)||'{}'),schedules=settings.accountSchedules||{};
  delete schedules[key];settings.accountSchedules=schedules;settings.updatedAt=now.toISOString();settings.updatedBy=auth.session.userName;props.setProperty(ACE_LOGIN_SETTINGS_PROPERTY_,JSON.stringify(settings));
  var row=sheet.getRange(rowNumber,1,1,ACE_LOGIN_TRACKING_HEADERS_.length).getValues()[0];row[7]=now;row[8]=loginTrackingNextReset_(now,getInactiveBlockPolicy_());row[9]='ACTIVE';row[10]='';row[11]='';row[12]='';row[13]=auth.session.userName;row[14]=now;row[18]='';sheet.getRange(rowNumber,1,1,row.length).setValues([row]);
  writeLog_('ADMIN', auth.session.userName, 'INACTIVE_USER_UNBLOCKED', 'ปลดบล็อกและรีเซ็ตตัวนับให้ ' + cleanStr_(stageName) + ' (' + cleanStr_(employeeId) + ') · ' + cleanStr_(team), ipAddress, deviceInfo);
  invalidateLoginTrackingCache_();
  return { success: true, message: 'ปลดบล็อกและเริ่มนับเวลาใหม่แล้ว' };
}

function saveLoginTrackingAdvancedSettings_(payload,sessionToken,ipAddress,deviceInfo){
  var auth=requireSuperAdminSession_(sessionToken,ipAddress);if(!auth.success)return auth;payload=payload||{};var old=getInactiveBlockPolicy_(),days=Number(payload.inactivityLimitDays);
  if(!isFinite(days)||Math.floor(days)!==days||days<1||days>3650)return{success:false,message:'กำหนดจำนวนวันได้ตั้งแต่ 1 ถึง 3,650 วัน'};
  var time=cleanStr_(payload.dailyResetTime||'00:00');if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return{success:false,message:'รูปแบบเวลารีเซ็ตไม่ถูกต้อง'};
  var systemScheduleError=loginTrackingValidateSchedule_(!!(cleanStr_(payload.systemScheduleStart)||cleanStr_(payload.systemScheduleEnd)),payload.systemScheduleStart,payload.systemScheduleEnd,false);if(systemScheduleError)return{success:false,message:systemScheduleError};
  var next={autoBlockEnabled:payload.autoBlockEnabled===true,inactivityLimitDays:days,dailyResetTime:time,blockedContactMessage:cleanStr_(payload.blockedContactMessage).slice(0,500)||old.blockedContactMessage,blockedContactChannels:normalizeLoginContactChannels_(payload.blockedContactChannels),systemScheduleStart:cleanStr_(payload.systemScheduleStart),systemScheduleEnd:cleanStr_(payload.systemScheduleEnd),disabledTeams:old.disabledTeams,accountSchedules:old.accountSchedules,updatedAt:new Date().toISOString(),updatedBy:auth.session.userName};
  PropertiesService.getScriptProperties().setProperty(ACE_LOGIN_SETTINGS_PROPERTY_,JSON.stringify(next));PropertiesService.getScriptProperties().setProperty(ACE_INACTIVE_POLICY_PROPERTY_,JSON.stringify({enabled:next.autoBlockEnabled,maxInactiveDays:days,warningDays:Math.min(2,days-1),startNeverLoggedIn:payload.startNeverLoggedIn===true,updatedAt:next.updatedAt,updatedBy:next.updatedBy}));
  writeLog_('ADMIN',auth.session.userName,'LOGIN_TRACKING_SETTINGS_UPDATED','ปรับกฎติดตาม Login / schedule',ipAddress,deviceInfo);invalidateLoginTrackingCache_();return{success:true,policy:getInactiveBlockPolicy_(),message:'บันทึกการตั้งค่าแล้ว'};
}
// Public google.script.run endpoints. Functions ending in _ are private to GAS RPC.
function saveLoginTrackingSettingsForAdmin(payload,sessionToken,ipAddress,deviceInfo){
  return saveLoginTrackingAdvancedSettings_(payload,sessionToken,ipAddress,deviceInfo);
}
function saveLoginTrackingTeamRule(team,disabled,reason,openAt,closeAt,sessionToken,ipAddress,deviceInfo){
  return saveLoginTrackingTeamRule_(team,disabled,reason,openAt,closeAt,sessionToken,ipAddress,deviceInfo);
}
function setLoginTrackingAccountRule(employeeId,stageName,team,action,reason,openAt,closeAt,sessionToken,ipAddress,deviceInfo){
  return setLoginTrackingAccountRule_(employeeId,stageName,team,action,reason,openAt,closeAt,sessionToken,ipAddress,deviceInfo);
}
function saveLoginTrackingTeamRule_(team,disabled,reason,openAt,closeAt,sessionToken,ipAddress,deviceInfo){
  var auth=requireSuperAdminSession_(sessionToken,ipAddress);if(!auth.success)return auth;team=cleanStr_(team);if(!team)return{success:false,message:'กรุณาเลือกทีม'};var scheduleError=loginTrackingValidateSchedule_(disabled,openAt,closeAt,false);if(scheduleError)return{success:false,message:scheduleError};var p=getInactiveBlockPolicy_(),rules=(p.disabledTeams||[]).filter(function(x){return normalizeAdminPermissionKey_(x.team)!==normalizeAdminPermissionKey_(team);});if(disabled)rules.push({team:team,reason:cleanStr_(reason).slice(0,300),openAt:cleanStr_(openAt),closeAt:cleanStr_(closeAt),updatedAt:new Date().toISOString(),updatedBy:auth.session.userName});
  var raw=JSON.parse(PropertiesService.getScriptProperties().getProperty(ACE_LOGIN_SETTINGS_PROPERTY_)||'{}');raw.disabledTeams=rules;raw.updatedAt=new Date().toISOString();raw.updatedBy=auth.session.userName;PropertiesService.getScriptProperties().setProperty(ACE_LOGIN_SETTINGS_PROPERTY_,JSON.stringify(raw));writeLog_('ADMIN',auth.session.userName,disabled?'TEAM_ACCESS_DISABLED':'TEAM_ACCESS_ENABLED',(disabled?'ปิด':'เปิด')+'การใช้งานทีม '+team,ipAddress,deviceInfo);invalidateLoginTrackingCache_();return{success:true,policy:getInactiveBlockPolicy_(),message:disabled?'ปิดใช้งานทีมแล้ว':'เปิดใช้งานทีมแล้ว'};
}
function setLoginTrackingAccountRule_(employeeId,stageName,team,action,reason,openAt,closeAt,sessionToken,ipAddress,deviceInfo){
  var auth=requireSuperAdminSession_(sessionToken,ipAddress);if(!auth.success)return auth;if(['BLOCK','SCHEDULE','UNBLOCK'].indexOf(action)<0)return{success:false,message:'ไม่รู้จักคำสั่ง'};var scheduleError=loginTrackingValidateSchedule_(action==='SCHEDULE',openAt,closeAt,true);if(scheduleError)return{success:false,message:scheduleError};if(action==='BLOCK'&&!cleanStr_(reason))return{success:false,message:'กรุณาระบุเหตุผลการระงับบัญชี'};var key=loginTrackingAccountKey_(employeeId,stageName,team),p=getInactiveBlockPolicy_(),raw=JSON.parse(PropertiesService.getScriptProperties().getProperty(ACE_LOGIN_SETTINGS_PROPERTY_)||'{}'),s=raw.accountSchedules||{};
  if(action==='BLOCK'){s[key]={manualBlocked:true,reason:cleanStr_(reason).slice(0,300)};}else if(action==='SCHEDULE'){s[key]={manualBlocked:false,reason:cleanStr_(reason).slice(0,300),openAt:cleanStr_(openAt),closeAt:cleanStr_(closeAt)};}else if(action==='UNBLOCK'){delete s[key];}else return{success:false,message:'ไม่รู้จักคำสั่ง'};
  raw.accountSchedules=s;raw.updatedAt=new Date().toISOString();raw.updatedBy=auth.session.userName;PropertiesService.getScriptProperties().setProperty(ACE_LOGIN_SETTINGS_PROPERTY_,JSON.stringify(raw));var sh=getOrCreateLoginTrackingSheet_(),rn=loginTrackingFindRow_(sh,key);
  if(rn){var row=sh.getRange(rn,1,1,ACE_LOGIN_TRACKING_HEADERS_.length).getValues()[0],now=new Date();if(action==='BLOCK'){row[9]='MANUAL_BLOCKED';row[10]=cleanStr_(reason)||'ระงับโดยผู้ดูแลระบบ';}else if(action==='UNBLOCK'){row[7]=now;row[8]=loginTrackingNextReset_(now,p);row[9]='ACTIVE';row[10]='';row[11]='';row[12]='';row[18]='';}else if(action==='SCHEDULE'){row[9]='ACTIVE';row[10]='';row[11]=cleanStr_(openAt);row[12]=cleanStr_(closeAt);row[18]='';}row[13]=auth.session.userName;row[14]=now;sh.getRange(rn,1,1,row.length).setValues([row]);}
  writeLog_('ADMIN',auth.session.userName,'LOGIN_ACCOUNT_'+action,action+' '+stageName+' · '+team,ipAddress,deviceInfo);invalidateLoginTrackingCache_();return{success:true,message:'บันทึกสถานะบัญชีแล้ว'};
}

function loginTrackingValidateSchedule_(enabled,openAt,closeAt,requireBound){
  if(!enabled)return'';
  var open=cleanStr_(openAt),close=cleanStr_(closeAt),openDate=open?loginTrackingDate_(open):null,closeDate=close?loginTrackingDate_(close):null;
  if(open&&!openDate)return'วันเวลาเริ่มต้นไม่ถูกต้อง';
  if(close&&!closeDate)return'วันเวลาสิ้นสุดไม่ถูกต้อง';
  if(requireBound&&!open&&!close)return'กรุณาระบุเวลาเริ่มหรือเวลาสิ้นสุดอย่างน้อยหนึ่งรายการ';
  if(openDate&&closeDate&&openDate.getTime()>=closeDate.getTime())return'เวลาสิ้นสุดต้องอยู่หลังเวลาเริ่มต้น';
  return'';
}

function getSessionPolicy_() {
  var policy = { desktopMinutes: 20, mobileMinutes: 360 };
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(ACE_SESSION_POLICY_PROPERTY_);
    if (!raw) return policy;
    var saved = JSON.parse(raw);
    ['desktopMinutes', 'mobileMinutes'].forEach(function(key) {
      var value = Number(saved[key]);
      if (isFinite(value)) policy[key] = Math.max(ACE_SESSION_POLICY_MINUTES_MIN_, Math.min(ACE_SESSION_POLICY_MINUTES_MAX_, Math.round(value)));
    });
    policy.updatedAt = cleanStr_(saved.updatedAt);
    policy.updatedBy = cleanStr_(saved.updatedBy);
  } catch (ignore) {}
  return policy;
}

function getSessionPolicyForAdmin(sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  return { success: true, policy: getSessionPolicy_() };
}

function saveSessionPolicyForAdmin(desktopMinutes, mobileMinutes, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var desktop = Number(desktopMinutes), mobile = Number(mobileMinutes);
  if (!isFinite(desktop) || !isFinite(mobile) || Math.floor(desktop) !== desktop || Math.floor(mobile) !== mobile ||
      desktop < ACE_SESSION_POLICY_MINUTES_MIN_ || desktop > ACE_SESSION_POLICY_MINUTES_MAX_ ||
      mobile < ACE_SESSION_POLICY_MINUTES_MIN_ || mobile > ACE_SESSION_POLICY_MINUTES_MAX_) {
    return { success: false, message: 'กำหนดเวลาได้ตั้งแต่ 5 ถึง 360 นาที และต้องเป็นจำนวนเต็ม' };
  }
  var policy = { desktopMinutes: desktop, mobileMinutes: mobile, updatedAt: new Date().toISOString(), updatedBy: auth.session.userName };
  PropertiesService.getScriptProperties().setProperty(ACE_SESSION_POLICY_PROPERTY_, JSON.stringify(policy));
  writeLog_('ADMIN', auth.session.userName, 'SESSION_POLICY_UPDATED', 'ปรับเวลา session: คอมพิวเตอร์ ' + desktop + ' นาที, มือถือ ' + mobile + ' นาที', ipAddress, deviceInfo);
  return { success: true, policy: policy, message: 'บันทึกนโยบาย Session แล้ว มีผลกับคำขอถัดไปของ session ที่กำลังใช้งาน' };
}

function sessionDeviceType_(deviceType) {
  var value = cleanStr_(deviceType).toLowerCase();
  return value === 'mobile' ? 'mobile' : 'desktop';
}

function sessionTtlSeconds_(deviceType) {
  var policy = getSessionPolicy_();
  return (sessionDeviceType_(deviceType) === 'mobile' ? policy.mobileMinutes : policy.desktopMinutes) * 60;
}

function issueSession_(userType, userName, deviceType, employeeId, team) {
  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  var now = Date.now();
  var session = {
    userType: cleanStr_(userType).toUpperCase(),
    userName: cleanStr_(userName),
    employeeId: cleanStr_(employeeId),
    team: cleanStr_(team),
    deviceType: sessionDeviceType_(deviceType),
    issuedAt: now,
    lastActivityAt: now
  };
  CacheService.getScriptCache().put('ACE_SESSION_' + token, JSON.stringify(session), sessionTtlSeconds_(session.deviceType));
  return token;
}

function readSession_(token, expectedType, deviceTypeHint) {
  var cleanToken = cleanStr_(token);
  if (!/^[a-f0-9]{64}$/i.test(cleanToken)) return null;
  var raw = CacheService.getScriptCache().get('ACE_SESSION_' + cleanToken);
  if (!raw) return null;
  try {
    var session = JSON.parse(raw);
    if (!session.userName || !session.userType) return null;
    if (expectedType && session.userType !== cleanStr_(expectedType).toUpperCase()) return null;
    var now = Date.now();
    // Existing sessions without a device marker use the current client hint once,
    // then persist it so following requests use the same lifetime policy.
    var needsDeviceMigration = !session.deviceType;
    if (needsDeviceMigration) session.deviceType = sessionDeviceType_(deviceTypeHint);
    else session.deviceType = sessionDeviceType_(session.deviceType);
    var ttlSeconds = sessionTtlSeconds_(session.deviceType);
    var lastActivityAt = Number(session.lastActivityAt || session.refreshedAt || session.issuedAt || session.sessionCreatedAt);
    if (!lastActivityAt || now - lastActivityAt >= ttlSeconds * 1000) {
      CacheService.getScriptCache().remove('ACE_SESSION_' + cleanToken);
      return null;
    }
    if (needsDeviceMigration || now - lastActivityAt >= ACE_SESSION_TOUCH_INTERVAL_MS) {
      session.lastActivityAt = now;
      CacheService.getScriptCache().put('ACE_SESSION_' + cleanToken, JSON.stringify(session), ttlSeconds);
    }
    return session;
  } catch (err) {
    return null;
  }
}

function requireSession_(token, expectedType, ipAddress, deviceTypeHint) {
  var session = readSession_(token, expectedType, deviceTypeHint);
  if (!session) return { success: false, message: 'เซสชันหมดอายุหรือไม่มีสิทธิ์ กรุณาเข้าสู่ระบบใหม่' };
  var permission = checkAccessPermission_(session.userName, ipAddress);
  if (!permission.allowed) return { success: false, code: 'LOCKED', message: '⛔ ' + permission.reason };
  if (session.userType === 'VJ') {
    var trackingState = loginTrackingEvaluate_({ employeeId: session.employeeId, stageName: session.userName, team: session.team || '-' }, true);
    if (trackingState.status !== 'ACTIVE') {
      CacheService.getScriptCache().remove('ACE_SESSION_' + cleanStr_(token));
      var last=trackingState.lastLogin?Utilities.formatDate(trackingState.lastLogin,'Asia/Bangkok','yyyy-MM-dd HH:mm:ss'):'';
      var messages={AUTO_BLOCKED:'ไม่ได้เข้าสู่ระบบติดต่อกันเกิน '+trackingState.policy.maxInactiveDays+' วัน',MANUAL_BLOCKED:trackingState.reason||'ผู้ดูแลระบบระงับบัญชี',TEAM_DISABLED:trackingState.reason||'ทีมถูกปิดใช้งานชั่วคราว',SCHEDULED_OFF:trackingState.reason||'อยู่นอกช่วงเวลาเปิดให้บริการ'};
      var schedule=trackingState.accountSchedule||{},teamRule=trackingState.teamRule||{};
      return { success:false,code:trackingState.status,blockedInfo:{status:trackingState.status,stageName:cleanStr_(session.userName),employeeId:cleanStr_(session.employeeId),team:cleanStr_(session.team),reason:messages[trackingState.status]||trackingState.reason,maxInactiveDays:trackingState.policy.maxInactiveDays,lastLogin:last,nextReset:loginTrackingFormatDate_(trackingState.nextReset),scheduledOpenAt:loginTrackingFormatDate_(loginTrackingDate_(schedule.openAt||teamRule.openAt||trackingState.policy.systemScheduleStart)),scheduledCloseAt:loginTrackingFormatDate_(loginTrackingDate_(schedule.closeAt||teamRule.closeAt||trackingState.policy.systemScheduleEnd)),contactMessage:trackingState.policy.blockedContactMessage,contactChannels:trackingState.policy.blockedContactChannels||[]},message:'บัญชีของคุณถูกระงับการเข้าใช้งานชั่วคราว: '+(messages[trackingState.status]||trackingState.reason||'กรุณาติดต่อผู้ดูแลระบบ') };
    }
  }
  return { success: true, session: session, loginTrackingState: session.userType === 'VJ' ? trackingState : null };
}

function loginFailureCacheKey_(userType, userName) {
  var source = cleanStr_(userType).toUpperCase() + '|' + cleanStr_(userName).toLowerCase();
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, source);
  return 'ACE_LOGIN_FAIL_' + Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, '').substring(0, 32);
}

function isLoginRateLimited_(userType, userName) {
  var count = Number(CacheService.getScriptCache().get(loginFailureCacheKey_(userType, userName))) || 0;
  return count >= ACE_LOGIN_MAX_FAILURES;
}

function recordLoginFailure_(userType, userName) {
  var cache = CacheService.getScriptCache();
  var key = loginFailureCacheKey_(userType, userName);
  var lock = LockService.getScriptLock();
  var acquired = false;
  try {
    acquired = lock.tryLock(1000);
    var count = Number(cache.get(key)) || 0;
    cache.put(key, String(Math.min(count + 1, ACE_LOGIN_MAX_FAILURES)), ACE_LOGIN_FAILURE_TTL_SECONDS);
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function clearLoginFailures_(userType, userName) {
  CacheService.getScriptCache().remove(loginFailureCacheKey_(userType, userName));
}

function endSession(sessionToken) {
  var token = cleanStr_(sessionToken);
  if (/^[a-f0-9]{64}$/i.test(token)) CacheService.getScriptCache().remove('ACE_SESSION_' + token);
  return { success: true };
}

function touchSession(sessionToken, ipAddress, deviceType) {
  var auth = requireSession_(sessionToken, null, ipAddress, deviceType);
  if (!auth.success) return auth;
  var notice = null;
  if (auth.session.userType === 'VJ' && auth.loginTrackingState) {
    var state = auth.loginTrackingState, policy = state.policy || getInactiveBlockPolicy_(), now = new Date(), messages = [];
    var reset = loginTrackingDate_(state.nextReset), untilReset = reset ? reset.getTime() - now.getTime() : null;
    // Warn before the same deadline used by loginTrackingComputeState_. Use the
    // configured warning window when present, with a one-day minimum.
    var warningWindow = Math.max(24 * 60 * 60 * 1000, (Number(policy.warningDays) || 0) * 24 * 60 * 60 * 1000);
    if ((policy.autoBlockEnabled || policy.enabled) && untilReset !== null && untilReset > 0 && untilReset <= warningWindow) {
      messages.push('บัญชีจะครบกำหนดตรวจสอบการไม่เข้าใช้งานในอีก ' + Math.max(1, Math.ceil(untilReset / 3600000)) + ' ชั่วโมง (' + loginTrackingFormatDate_(reset) + ')');
    }
    var scheduleCandidates = [policy.systemScheduleStart, policy.systemScheduleEnd];
    var person = state.accountSchedule || {};
    scheduleCandidates.push(person.openAt, person.closeAt);
    var teamRule = loginTrackingTeamSetting_(policy, auth.session.team || '-');
    if (teamRule) scheduleCandidates.push(teamRule.openAt, teamRule.closeAt);
    scheduleCandidates.forEach(function(value) {
      var at = loginTrackingDate_(value), delta = at ? at.getTime() - now.getTime() : 0;
      if (at && delta > 0 && delta <= 48 * 60 * 60 * 1000) messages.push('มีการเปลี่ยนช่วงเวลาเปิด/ปิดสิทธิ์ที่กำหนดไว้: ' + loginTrackingFormatDate_(at));
    });
    if (messages.length) notice = { message: messages.join(' · '), nextResetAt: loginTrackingFormatDate_(reset), severity: untilReset !== null && untilReset <= 24 * 60 * 60 * 1000 ? 'warning' : 'info' };
  }
  return { success: true, expiresInSeconds: sessionTtlSeconds_(auth.session.deviceType), loginTrackingNotice: notice };
}

// Record which portal module a signed-in user opens. The allowlist keeps
// arbitrary client strings out of the audit sheet; a brief cooldown prevents
// duplicate clicks from flooding Logs while retaining normal repeat visits.
function recordModuleUsage(sessionToken, ipAddress, moduleKey, deviceInfo) {
  var auth = requireSession_(sessionToken, null, ipAddress);
  if (!auth.success) return auth;
  var moduleLabels = {
    leave: 'ลางาน / สลับกะ', leaveRequests: 'คำขอลา / สลับกะ', systemTools: 'เครื่องมือระบบ',
    ranking: 'อันดับ VJ ประจำเดือน', shifts: 'ปฏิทินกะงาน', profile: 'โปรไฟล์ของฉัน', vjRanking: 'อันดับ VJ ประจำเดือน', shiftCalendar: 'ปฏิทินกะงาน',
    perf: 'KPI / ภาพรวมส่วนตัว', userMap: 'User Mapping', att: 'เวลาเข้าออก',
    ann: 'ประกาศข่าวสาร', assistantSummary: 'ผู้ช่วย AI', overall: 'ยอดรวมทั้งหมด',
    team: 'รายทีม', teamSummary: 'สรุปทีม', individual: 'รายบุคคล',
    kpiCompare: 'เปรียบเทียบ KPI', version: 'เวอร์ชันระบบ', portalContent: 'ข้อความและแอนิเมชัน',
    accessControl: 'ล็อก ID / IP', password: 'รหัสผ่านและประวัติ', attendance: 'บันทึกเวลา',
    summary: 'สรุปเข้างาน', dailyReview: 'ตรวจยอดรายวัน', opSummary: 'สรุปงาน OP รายทีม', kpiReport: 'รายงาน KPI', staffReport: 'รายงาน VJ', annCreate: 'สร้างประกาศ', annStats: 'สถิติประกาศ', logs: 'ประวัติ Log'
  };
  var key = cleanStr_(moduleKey);
  if (!Object.prototype.hasOwnProperty.call(moduleLabels, key)) return { success: false, message: 'ไม่รู้จักเมนูที่ต้องการบันทึก' };
  try {
    var identity = auth.session.userType + '|' + auth.session.userName.toLowerCase() + '|' + key;
    var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, identity);
    var cooldownKey = 'ACE_MODULE_VIEW_' + Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, '').substring(0, 32);
    var cache = CacheService.getScriptCache();
    if (cache.get(cooldownKey)) return { success: true, recorded: false };
    cache.put(cooldownKey, '1', 3);
    writeLog_(auth.session.userType, auth.session.userName, 'MODULE_VIEW', moduleLabels[key], ipAddress, cleanStr_(deviceInfo).slice(0, 120));
    return { success: true, recorded: true };
  } catch (err) {
    aceLog_('Module usage log failed: ' + err.toString());
    return { success: false, message: 'บันทึกการเข้าเมนูไม่สำเร็จ' };
  }
}

// Record intentional views inside a page (for example opening a team/VJ
// profile or switching a User Mapping detail tab). Event names are allowlisted;
// the optional target is bounded and never accepts credentials or free-form text.
function recordUserActivity(sessionToken, ipAddress, activityKey, targetLabel, deviceInfo) {
  var auth = requireSession_(sessionToken, null, ipAddress);
  if (!auth.success) return auth;
  var labels = {
    VIEW_VJ_PROFILE: 'เปิดโปรไฟล์ VJ',
    VIEW_TEAM_PROFILE: 'เปิดโปรไฟล์ทีม',
    USER_MAPPING_TAB: 'เปิดแท็บ User Mapping',
    VIEW_VJ_MAPPING_DETAIL: 'เปิดรายละเอียด User Mapping ของ VJ',
    VJ_MAPPING_TAB: 'เปิดแท็บข้อมูล VJ Mapping',
    VIEW_USER_GIFT_PROFILE: 'เปิดประวัติของขวัญ USER',
    USER_GIFT_PERIOD: 'เลือกช่วงประวัติของขวัญ USER'
  };
  var key = cleanStr_(activityKey);
  if (!Object.prototype.hasOwnProperty.call(labels, key)) return { success: false, message: 'ไม่รู้จักกิจกรรมที่ต้องการบันทึก' };
  try {
    var target = cleanStr_(targetLabel).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (/password|passcode|\bpin\b|token|api[ _-]?key/i.test(target)) target = '';
    if (/^[=+@-]/.test(target)) target = "'" + target;
    var detail = labels[key] + (target ? ' · ' + target : '');
    var identity = auth.session.userType + '|' + auth.session.userName.toLowerCase() + '|' + key + '|' + target.toLowerCase();
    var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, identity);
    var cooldownKey = 'ACE_USER_ACTIVITY_' + Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, '').substring(0, 32);
    var cache = CacheService.getScriptCache();
    if (cache.get(cooldownKey)) return { success: true, recorded: false };
    cache.put(cooldownKey, '1', 3);
    writeLog_(auth.session.userType, auth.session.userName, 'USER_ACTIVITY', detail, ipAddress, cleanStr_(deviceInfo).slice(0, 120));
    return { success: true, recorded: true };
  } catch (err) {
    aceLog_('User activity log failed: ' + err.toString());
    return { success: false, message: 'บันทึกกิจกรรมไม่สำเร็จ' };
  }
}

function parseDiamondVal_(valStr) {
  if (valStr === null || valStr === undefined || valStr === '') return 0;
  if (typeof valStr === 'number') return valStr;
  var cleaned = String(valStr)
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, '')
    .replace(/,/g, '')
    .trim();
  var num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
}

function writeLog_(userType, userName, action, details, ipAddress, deviceInfo) {
  try {
    // Keep audit writes on the critical path limited to the append itself.
    // Retention setup/cleanup runs separately so the first login of a day does
    // not need to enumerate triggers or scan the full Logs sheet.
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var logSheet = ss.getSheetByName('Logs') || ss.getSheetByName('LOGS') || ss.getSheetByName('logs');
    if (!logSheet) {
      logSheet = ss.insertSheet('Logs');
      logSheet.appendRow(['Timestamp', 'User Type', 'User Name', 'Action', 'Details', 'IP Address', 'Device Info', 'Month_Year']);
      logSheet.getRange(1, 1, 1, 8).setFontWeight('bold').setBackground('#f3f4f6');
    }
    var now = new Date();
    var nowStr = Utilities.formatDate(now, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    var monthYearStr = Utilities.formatDate(now, 'Asia/Bangkok', 'MMMM yyyy').toUpperCase();
    logSheet.appendRow([nowStr, userType || 'SYSTEM', userName || '-', action || '-', details || '-', ipAddress || '-', deviceInfo || '-', monthYearStr]);
  } catch (err) {
    aceLog_('Error writing log: ' + err.toString());
  }
}

var SYSTEM_LOG_RETENTION_DAYS_ = 60;
var SYSTEM_LOG_CLEANUP_TRIGGER_HANDLER_ = 'cleanupSystemLogs';

/** Install a daily retention job once; failure is harmless because writes also run a daily fallback. */
function ensureSystemLogCleanupTrigger_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var today = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
    if (props.getProperty('ACE_LOG_CLEANUP_TRIGGER_CHECKED') === today) return;
    var triggers = ScriptApp.getProjectTriggers();
    var exists = triggers.some(function(trigger) {
      return trigger.getHandlerFunction() === SYSTEM_LOG_CLEANUP_TRIGGER_HANDLER_;
    });
    if (!exists) {
      ScriptApp.newTrigger(SYSTEM_LOG_CLEANUP_TRIGGER_HANDLER_).timeBased().everyDays(1).atHour(3).create();
    }
    props.setProperty('ACE_LOG_CLEANUP_TRIGGER_CHECKED', today);
  } catch (err) {
    // Keep the web app usable when trigger authorization is unavailable.
    try {
      PropertiesService.getScriptProperties().setProperty('ACE_LOG_CLEANUP_TRIGGER_CHECKED', Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd'));
    } catch (ignore) {}
    aceLog_('System log cleanup trigger setup unavailable: ' + err.toString());
  }
}

/** Opportunistic fallback if a time-driven trigger could not be installed. */
function maybeCleanupSystemLogs_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var lastRun = Number(props.getProperty('ACE_LOG_CLEANUP_LAST_RUN') || 0);
    if (Date.now() - lastRun < 24 * 60 * 60 * 1000) return;
    runSystemLogCleanup_();
  } catch (err) {
    aceLog_('System log retention fallback failed: ' + err.toString());
  }
}

/**
 * Daily time-driven trigger handler. It must stay public for the existing
 * trigger, which also makes it callable through google.script.run, so it runs
 * at most once per 20 hours and returns nothing to callers.
 */
function cleanupSystemLogs() {
  try {
    var lastRun = Number(PropertiesService.getScriptProperties().getProperty('ACE_LOG_CLEANUP_LAST_RUN') || 0);
    if (Date.now() - lastRun < 20 * 60 * 60 * 1000) return;
    runSystemLogCleanup_();
    removeLegacyEulerStreamCredentials_();
  } catch (err) {
    aceLog_('System log cleanup failed: ' + err.toString());
  }
}

/** Delete log rows older than 60 days without changing the existing Logs schema. */
function runSystemLogCleanup_() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { success: false, message: 'มีงานจัดการ Log กำลังทำงานอยู่' };
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('Logs') || ss.getSheetByName('LOGS') || ss.getSheetByName('logs');
    if (!sheet || sheet.getLastRow() < 2) {
      PropertiesService.getScriptProperties().setProperty('ACE_LOG_CLEANUP_LAST_RUN', String(Date.now()));
      return { success: true, deleted: 0 };
    }

    var cutoff = new Date(Date.now() - SYSTEM_LOG_RETENTION_DAYS_ * 24 * 60 * 60 * 1000);
    var timestamps = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
    var runs = [], runStart = 0, runEnd = 0, deleted = 0;
    for (var i = 0; i < timestamps.length; i++) {
      var value = timestamps[i][0], parsed = value instanceof Date ? value : null;
      if (!parsed && value) {
        var text = cleanStr_(value);
        var match = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
        if (match) parsed = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]) - 7, Number(match[5]), Number(match[6])));
        else { var genericDate = new Date(value); if (!isNaN(genericDate.getTime())) parsed = genericDate; }
      }
      var sheetRow = i + 2;
      if (parsed && parsed.getTime() < cutoff.getTime()) {
        if (!runStart) runStart = sheetRow;
        runEnd = sheetRow;
      } else if (runStart) {
        runs.push([runStart, runEnd]); runStart = 0; runEnd = 0;
      }
    }
    if (runStart) runs.push([runStart, runEnd]);
    // Delete bottom-up so row indices for pending ranges remain valid.
    for (var r = runs.length - 1; r >= 0; r--) {
      var count = runs[r][1] - runs[r][0] + 1;
      sheet.deleteRows(runs[r][0], count);
      deleted += count;
    }

    var props = PropertiesService.getScriptProperties();
    props.setProperty('ACE_LOG_CLEANUP_LAST_RUN', String(Date.now()));
    if (deleted) props.setProperty('ACE_LOGS_CACHE_VERSION', String(Date.now()));
    return { success: true, deleted: deleted, retentionDays: SYSTEM_LOG_RETENTION_DAYS_ };
  } finally {
    lock.releaseLock();
  }
}

/** Record a safe UI action label only; never accept input values or credentials from the browser. */
function recordInterfaceActivity(sessionToken, ipAddress, pageLabel, eventType, actionLabel, deviceInfo) {
  var auth = requireSession_(sessionToken, null, ipAddress);
  if (!auth.success) return auth;
  var allowedEvents = { CLICK: true, CHANGE: true, SUBMIT: true, TOGGLE: true };
  var event = cleanStr_(eventType).toUpperCase();
  if (!allowedEvents[event]) return { success: false, message: 'ไม่รองรับกิจกรรมนี้' };
  function cleanLabel_(value, maxLength) {
    var label = cleanStr_(value).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength);
    if (/password|passcode|\bpin\b|token|api[ _-]?key/i.test(label)) return '';
    if (/^[=+@-]/.test(label)) label = "'" + label;
    return label;
  }
  var page = cleanLabel_(pageLabel, 80) || 'ไม่ระบุหน้า';
  var label = cleanLabel_(actionLabel, 100) || 'องค์ประกอบบนหน้า';
  var detail = page + ' · ' + event + ' · ' + label;
  try {
    var identity = auth.session.userType + '|' + auth.session.userName.toLowerCase() + '|' + detail.toLowerCase();
    var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, identity);
    var cooldownKey = 'ACE_UI_ACTIVITY_' + Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, '').substring(0, 32);
    var cache = CacheService.getScriptCache();
    if (cache.get(cooldownKey)) return { success: true, recorded: false };
    cache.put(cooldownKey, '1', 5);
    writeLog_(auth.session.userType, auth.session.userName, 'UI_ACTIVITY', detail, ipAddress, cleanStr_(deviceInfo).slice(0, 120));
    return { success: true, recorded: true };
  } catch (err) {
    aceLog_('UI activity log failed: ' + err.toString());
    return { success: false, message: 'บันทึกกิจกรรมไม่สำเร็จ' };
  }
}

function getLogs_(selectedMonth, startDate, endDate) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var logSheet = ss.getSheetByName('Logs') || ss.getSheetByName('LOGS') || ss.getSheetByName('logs');
    if (!logSheet) return { success: true, logs: [] };

    var rangeStart = cleanStr_(startDate);
    var rangeEnd = cleanStr_(endDate);
    var cacheVersion = PropertiesService.getScriptProperties().getProperty('ACE_LOGS_CACHE_VERSION') || '0';
    var data = getCachedSheetValues_(logSheet, 'logs_' + cacheVersion + '_' + (selectedMonth || 'all') + '_' + (rangeStart || 'from') + '_' + (rangeEnd || 'to'), 8, 20);
    if (data.length <= 1) return { success: true, logs: [] };

    var logs = [];
    var filterMonth = selectedMonth ? cleanStr_(selectedMonth).toUpperCase() : '';

    for (var i = data.length - 1; i >= 1; i--) {
      var row = data[i];
      var timestamp = row[0] ? (row[0] instanceof Date ? Utilities.formatDate(row[0], 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss') : cleanStr_(row[0])) : '-';
      var userType = cleanStr_(row[1]);
      var userName = cleanStr_(row[2]);
      var action = cleanStr_(row[3]);
      var details = cleanStr_(row[4]);
      var ipAddress = cleanStr_(row[5]);
      var deviceInfo = cleanStr_(row[6]);
      var monthYear = cleanStr_(row[7]);

      var logDate = timestamp.match(/^(\d{4}-\d{2}-\d{2})/);
      var logDateKey = logDate ? logDate[1] : '';
      if (!logDateKey && row[0]) {
        var parsedLogDate = row[0] instanceof Date ? row[0] : new Date(row[0]);
        if (!isNaN(parsedLogDate.getTime())) logDateKey = Utilities.formatDate(parsedLogDate, 'Asia/Bangkok', 'yyyy-MM-dd');
      }

      if (rangeStart && (!logDateKey || logDateKey < rangeStart)) continue;
      if (rangeEnd && (!logDateKey || logDateKey > rangeEnd)) continue;

      if (filterMonth && monthYear && monthYear.indexOf(filterMonth) === -1 && filterMonth.indexOf(monthYear) === -1) {
        continue;
      }

      logs.push({
        timestamp: timestamp,
        userType: userType,
        userName: userName,
        action: action,
        details: details,
        ipAddress: ipAddress,
        deviceInfo: deviceInfo,
        monthYear: monthYear
      });
    }

    return { success: true, logs: logs };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: err.toString() };
  }
}

function getSystemLogsForAdmin(sessionToken, ipAddress, selectedMonth, startDate, endDate) {
  var auth = requireAdminSubview_(sessionToken, ipAddress, 'logs', 'logs.records');
  if (!auth.success) return auth;
  var result = getLogs_(selectedMonth, startDate, endDate);
  return result && result.success ? result : { success: false, message: (result && result.message) || 'โหลด Logs ไม่สำเร็จ', logs: [] };
}

