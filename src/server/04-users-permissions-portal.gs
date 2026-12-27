// ------------------------------------------
// 👤 VJ & Admin User Listing
// ------------------------------------------

function getVJListForLogin_(spreadsheet) {
  try {
    // Login roster is the dedicated external VJ / MC source, not the bound workbook.
    var vjSheet = aceVjSheet_();
    var vjList = [];
    if (!vjSheet) return { success: false, message: 'ไม่สามารถเปิดชีต vj mc all จากแหล่งบัญชี VJ ที่กำหนด', vjList: [] };
    // Employee ID is stored in column N in the current roster; keep the read
    // bounded to A:N so same-stage-name accounts remain distinguishable.
    var vjValues = getCachedSheetValues_(vjSheet, 'vj_roster', 14, 120, true);
    if (!vjValues || vjValues.length < 2) return { success: true, vjList: [] };

    // Some workbook copies have a title row before the headers. Find the actual header row.
    var headerRow = -1, bestScore = 0;
    var scanRows = Math.min(vjValues.length, 5);
    for (var r = 0; r < scanRows; r++) {
      var score = 0;
      for (var c = 0; c < vjValues[r].length; c++) {
        var h = cleanStr_(vjValues[r][c]).toUpperCase().replace(/[\s_-]+/g, '');
        if (h === 'STGENAME' || h === 'STAGENAME' || h === 'ชื่อการแสดง') score += 3;
        if (h === 'TEAM' || h === 'ทีม') score += 1;
        if (h === 'ROLE' || h === 'ตำแหน่ง') score += 1;
      }
      if (score > bestScore) { bestScore = score; headerRow = r; }
    }
    if (headerRow < 0) headerRow = Math.min(1, vjValues.length - 1);

    var headers = vjValues[headerRow] || [];
    var stageIdx = 1, teamIdx = 2, roleIdx = 3, statusIdx = 12, employeeIdIdx = 13;
    for (var c = 0; c < headers.length; c++) {
      var hStr = cleanStr_(headers[c]).toUpperCase().replace(/[\s_-]+/g, '');
      if (hStr === 'STGENAME' || hStr === 'STAGENAME' || hStr === 'ชื่อการแสดง') stageIdx = c;
      else if (hStr === 'TEAM' || hStr === 'ทีม') teamIdx = c;
      else if (hStr === 'ROLE' || hStr === 'ตำแหน่ง') roleIdx = c;
      else if (['EMPLOYEEID','EMPID','STAFFID','รหัสพนักงาน','รหัสบุคลากร'].indexOf(hStr) !== -1) employeeIdIdx = c;
      else if (hStr === 'EMPLOYMENTSTATUS' || hStr === 'สถานะการทำงาน') statusIdx = c;
    }

    var seen = Object.create(null);
    for (var i = headerRow + 1; i < vjValues.length; i++) {
      var stageName = cleanStr_(vjValues[i][stageIdx]);
      var team = cleanStr_(vjValues[i][teamIdx]);
      var role = cleanStr_(vjValues[i][roleIdx]);
      var employeeId = cleanStr_(vjValues[i][employeeIdIdx]);
      if (!isActiveVjStatus_(vjValues[i][statusIdx])) continue; // only Active VJs can sign in
      var key = stageName.toLowerCase() + '|' + employeeId.toLowerCase();
      if (stageName && !seen[key]) {
        seen[key] = true;
        vjList.push({ stageName: stageName, employeeId: employeeId, role: role || '-', team: team || '-' });
      }
    }
    return { success: true, vjList: vjList };
  } catch (err) {
    aceLog_('Error loading VJ login list: ' + err.toString());
    aceCaptureServerError_(err); return { success: false, message: 'โหลดรายชื่อ VJ ไม่สำเร็จ: ' + err.toString(), vjList: [] };
  }
}

/** Team-only administration: reads the existing Team Data columns A:B without exposing VJ rows. */
function getTeamProfileManagementData(sessionToken, ipAddress) {
  var auth = requireAdminSubview_(sessionToken, ipAddress, 'team', 'team.profiles');
  if (!auth.success) return { success: false, message: auth.message, teams: [] };
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = aceSheetByName_(ss, 'Team Data') || aceSheetByName_(ss, 'team data');
    if (!sheet || sheet.getLastRow() < 1 || sheet.getLastColumn() < 2) return { success: true, teams: [] };
    var values = getCachedSheetValues_(sheet, 'team_profile_map', 2, 300, true);
    var first = values[0] || [];
    var firstA = cleanStr_(first[0]).toUpperCase().replace(/[\s_-]+/g, '');
    var firstB = cleanStr_(first[1]).toUpperCase().replace(/[\s_-]+/g, '');
    var firstDataRow = (['TEAM','TEAMNAME','ทีม','ชื่อทีม'].indexOf(firstA) !== -1 || ['PROFILE','PROFILEPIC','PROFILEPICTURE','PROFILEIMAGE','PROFILEPHOTO','PROFILEURL','TEAMPROFILE','TEAMPROFILEURL','TEAMIMAGE','TEAMPHOTO','IMAGE','IMAGEURL','PHOTO','PHOTOURL','AVATAR','AVATARURL','รูปทีม','รูปภาพทีม','รูปโปรไฟล์ทีม','โปรไฟล์ทีม','ภาพทีม'].indexOf(firstB) !== -1) ? 1 : 0;
    var teams = [];
    for (var i = firstDataRow; i < values.length; i++) {
      var name = cleanStr_(values[i][0]);
      if (!name) continue;
      if (adminTeamAllowed_(auth.policy,name)) teams.push({ rowNumber: i + 1, teamName: name, profileUrl: cleanStr_(values[i][1]) });
    }
    return { success: true, teams: teams };
  } catch (err) {
    aceLog_('Team profile management list failed.');
    return { success: false, message: 'โหลดข้อมูลทีมไม่สำเร็จ', teams: [] };
  }
}

/** Update only the Team Data profile cell in column B; team names and VJ assignments remain untouched. */
function updateTeamProfileData(payload, sessionToken, ipAddress, deviceInfo) {
  var auth = requireAdminSubview_(sessionToken, ipAddress, 'team', 'team.manage');
  if (!auth.success) return { success: false, message: auth.message };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { success: false, message: 'มีการแก้ไขข้อมูลพร้อมกัน กรุณาลองใหม่' };
  try {
    var input = payload && typeof payload === 'object' ? payload : {};
    var rowNumber = Number(input.rowNumber), teamName = cleanStr_(input.teamName).trim();
    if (!adminTeamAllowed_(auth.policy,teamName)) return { success:false, message:'บัญชีนี้ไม่มีสิทธิ์แก้ไขข้อมูลทีมนี้' };
    var profileUrl = cleanStr_(input.profileUrl).trim();
    if (!rowNumber || Math.floor(rowNumber) !== rowNumber || rowNumber < 1 || !teamName) return { success: false, message: 'ข้อมูลทีมไม่ถูกต้อง กรุณาโหลดรายการใหม่' };
    var allowedImageUrl = /^https:\/\/(?:drive\.google\.com|lh3\.googleusercontent\.com|googleusercontent\.com|i\.postimg\.cc|postimg\.cc)(?:[\/?#][^\s]*)?$/i;
    var allowedTikTokProfileUrl = /^https:\/\/(?:www\.)?tiktok\.com\/@[A-Za-z0-9._]{2,24}\/?$/i;
    var allowedTikTokHandle = /^@?[A-Za-z0-9._]{2,24}$/;
    if (profileUrl.length > 2048 || (profileUrl && !allowedImageUrl.test(profileUrl) && !allowedTikTokProfileUrl.test(profileUrl) && !allowedTikTokHandle.test(profileUrl) && !/^[A-Za-z0-9_-]{20,}$/.test(profileUrl))) return { success: false, message: 'ใส่ TikTok ID/ลิงก์โปรไฟล์ หรือ URL รูปที่รองรับ' };
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = aceSheetByName_(ss, 'Team Data') || aceSheetByName_(ss, 'team data');
    if (!sheet || rowNumber > sheet.getLastRow() || sheet.getLastColumn() < 2) return { success: false, message: 'ไม่พบทีมในชีต Team Data กรุณาโหลดรายการใหม่' };
    var headerPair = sheet.getRange(1, 1, 1, 2).getDisplayValues()[0] || [];
    var headerTeam = cleanStr_(headerPair[0]).toUpperCase().replace(/[\s_-]+/g, '');
    var headerProfile = cleanStr_(headerPair[1]).toUpperCase().replace(/[\s_-]+/g, '');
    var hasHeader = ['TEAM','TEAMNAME','ทีม','ชื่อทีม'].indexOf(headerTeam) !== -1 || ['PROFILE','PROFILEPIC','PROFILEPICTURE','PROFILEIMAGE','PROFILEPHOTO','PROFILEURL','TEAMPROFILE','TEAMPROFILEURL','TEAMIMAGE','TEAMPHOTO','IMAGE','IMAGEURL','PHOTO','PHOTOURL','AVATAR','AVATARURL','รูปทีม','รูปภาพทีม','รูปโปรไฟล์ทีม','โปรไฟล์ทีม','ภาพทีม'].indexOf(headerProfile) !== -1;
    if (rowNumber === 1 && hasHeader) return { success: false, message: 'ไม่อนุญาตให้แก้ไขแถวหัวตาราง' };
    var currentTeam = cleanStr_(sheet.getRange(rowNumber, 1).getDisplayValue());
    if (currentTeam !== teamName) return { success: false, message: 'ข้อมูลทีมเปลี่ยนระหว่างแก้ไข กรุณาโหลดรายการใหม่' };
    sheet.getRange(rowNumber, 2).setValue(profileUrl);
    SpreadsheetApp.flush();
    invalidateCachedSheetValues_(sheet, 'team_profile_map', 2, true);
    writeLog_('ADMIN', cleanStr_(auth.session.userName), 'UPDATE_TEAM_PROFILE', 'อัปเดตรูปโปรไฟล์ทีม ' + teamName, ipAddress, deviceInfo);
    return { success: true, message: 'บันทึกข้อมูลโปรไฟล์ทีมแล้ว' };
  } catch (err) {
    aceLog_('Team profile update failed.');
    return { success: false, message: 'บันทึกโปรไฟล์ทีมไม่สำเร็จ กรุณาลองใหม่' };
  } finally {
    lock.releaseLock();
  }
}

function getAdminNames_(spreadsheet) {
  try {
    var ss = spreadsheet || SpreadsheetApp.getActiveSpreadsheet();
    var adminSheet = aceSheetByName_(ss, 'Admins') || aceSheetByName_(ss, 'admins') || aceSheetByName_(ss, 'ADMINS');
    var adminList = [];
    if (adminSheet) {
      var lastRow = adminSheet.getLastRow();
      var lastColumn = adminSheet.getLastColumn();
      // Cache only the public picker labels (never PINs, hashes, or roles).
      // A short TTL keeps login bootstrap light while allowing admin roster
      // changes to appear quickly without changing the existing sheet schema.
      var cacheKey = ['ACE_ADMIN_PICKER_V1', ss.getId(), lastRow, lastColumn].join('_').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 240);
      var cache = CacheService.getScriptCache();
      var cachedNames = cache.get(cacheKey);
      if (cachedNames) return { success: true, adminList: JSON.parse(cachedNames) };
      var hRow = lastRow ? adminSheet.getRange(1, 1, 1, lastColumn).getValues()[0] : [];
      var nameIdx = 0;
      for (var c = 0; c < hRow.length; c++) {
        var hStr = cleanStr_(hRow[c]).toUpperCase();
        if (hStr === 'NAME' || hStr === 'ADMIN NAME' || hStr === 'ADMIN' || hStr === 'USERNAME' || hStr === 'ชื่อ') {
          nameIdx = c;
          break;
        }
      }
      var rowCount = Math.max(0, lastRow - 1);
      var names = rowCount ? adminSheet.getRange(2, nameIdx + 1, rowCount, 1).getValues() : [];
      for (var i = 0; i < names.length; i++) {
        var aName = cleanStr_(names[i][0]);
        if (aName) adminList.push(aName);
      }
      try { cache.put(cacheKey, JSON.stringify(adminList), 20); } catch (ignoreCacheWrite) {}
    }
    return { success: true, adminList: adminList };
  } catch (err) {
    aceLog_('Error loading admin names: ' + err.toString());
    return { success: false, adminList: [], message: 'โหลดรายชื่อ Admin ไม่สำเร็จ' };
  }
}

/** Resolve Admin privilege from the existing Admins sheet without reading PINs by default. */
function getAdminSecurityContext_(adminName, spreadsheet, includeCurrentPin) {
  var ss = spreadsheet || SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, 'Admins') || aceSheetByName_(ss, 'admins') || aceSheetByName_(ss, 'ADMINS');
  // อ่านทั้งชีตครั้งเดียวผ่านแคช (คอลัมน์ PIN ถูกตัดออกจากแคชแล้ว) แทนการอ่าน 4-5 ช่วงทุกคำขอ
  // ถ้าต้องตรวจ PIN ปัจจุบัน อ่านชีตสดเพื่อให้เลขแถวตรงแน่นอน
  var adminRows = !sheet ? [] : (includeCurrentPin
    ? (sheet.getLastRow() ? sheet.getRange(1, 1, sheet.getLastRow(), Math.max(1, sheet.getLastColumn())).getDisplayValues() : [])
    : getCachedSheetValues_(sheet, 'admins', 0, 300, true));
  if (!sheet || adminRows.length < 2) return { admins: [], nameIdx: 0, pinIdx: 1, roleIdx: -1, role: 'ADMIN' };
  var lastRow = adminRows.length;
  var headers = adminRows[0] || [];
  var nameIdx = 0, pinIdx = 1, roleIdx = -1, employeeIdIdx = -1;
  for (var i = 0; i < headers.length; i++) {
    var key = cleanStr_(headers[i]).toUpperCase().replace(/[\s_-]+/g, '');
    if (['NAME', 'ADMINNAME', 'ADMIN', 'USERNAME', 'ชื่อ'].indexOf(key) !== -1) nameIdx = i;
    if (['PIN', 'PASSWORD', 'PASSCODE', 'รหัสผ่าน'].indexOf(key) !== -1) pinIdx = i;
    if (['ROLE', 'ADMINROLE', 'ACCESSLEVEL', 'PERMISSION', 'สิทธิ์', 'ระดับสิทธิ์'].indexOf(key) !== -1) roleIdx = i;
    if (['EMPLOYEEID','EMPID','STAFFID','รหัสพนักงาน','รหัสบุคลากร'].indexOf(key) !== -1) employeeIdIdx = i;
  }
  var keyName = cleanStr_(adminName).toLowerCase();
  var role = 'ADMIN';
  var matchingAdminCount = 0;
  var matchingAdminRole = '';
  var matchingAdminEmployeeId = '';
  var rowCount = lastRow - 1;
  var column = function(index) { return adminRows.slice(1).map(function(row) { return [index >= 0 && index < row.length ? row[index] : '']; }); };
  var names = column(nameIdx);
  var roles = roleIdx >= 0 ? column(roleIdx) : [];
  var employeeIds = employeeIdIdx >= 0 ? column(employeeIdIdx) : [];
  var admins = [];
  for (var r = 0; r < rowCount; r++) {
    var rowName = cleanStr_(names[r][0]);
    var rowRole = roleIdx >= 0 ? cleanStr_(roles[r][0]) : '';
    var isSuper = isSuperAdminRole_(rowRole);
    if (rowName.toLowerCase() === keyName) {
      matchingAdminCount++;
      matchingAdminRole = rowRole;
      matchingAdminEmployeeId = employeeIdIdx >= 0 ? cleanStr_(employeeIds[r][0]) : '';
    }
    var record = { name: rowName, role: rowRole, rowNumber: r + 2 };
    if (includeCurrentPin && rowName.toLowerCase() === keyName && isSuper) {
      record.pin = cleanStr_(sheet.getRange(r + 2, pinIdx + 1, 1, 1).getDisplayValues()[0][0]);
    }
    admins.push(record);
  }
  // A duplicate admin name makes the session identity ambiguous; fail closed.
  if (matchingAdminCount === 1 && isSuperAdminRole_(matchingAdminRole)) role = 'SUPER_ADMIN';
  else if (matchingAdminCount !== 1) {
    admins.forEach(function(admin) {
      if (admin.name.toLowerCase() === keyName) delete admin.pin;
    });
  }
  var employeeId = matchingAdminCount === 1 ? matchingAdminEmployeeId : '';
  if (!employeeId && matchingAdminCount === 1) employeeId = resolveEmployeeIdForName_(adminName, ss);
  return { admins: admins, nameIdx: nameIdx, pinIdx: pinIdx, roleIdx: roleIdx, role: role, employeeIdIdx: employeeIdIdx, employeeId: employeeId };
}

/** Resolve an employee ID from the existing roster; ambiguous/fuzzy ties fail closed. */
function resolveEmployeeIdForName_(accountName, spreadsheet) {
  var query = normalizeEmployeeMatchText_(accountName);
  if (!query) return '';
  var ss = spreadsheet || SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceVjSheet_();
  if (!sheet || sheet.getLastRow() < 2) return '';
  // Read display values so formatted IDs (including leading zeroes) stay intact.
  var rows = getCachedSheetValues_(sheet, 'vj_roster', 14, 120, true) || [];
  var headerRow = -1, bestScore = 0;
  for (var r = 0; r < Math.min(rows.length, 5); r++) {
    var score = 0;
    (rows[r] || []).forEach(function(cell) {
      var h = cleanStr_(cell).toUpperCase().replace(/[\s_-]+/g, '');
      if (['STAGENAME','STGENAME','ชื่อการแสดง'].indexOf(h) >= 0) score += 3;
      if (['NAME','FULLNAME','ชื่อ','ชื่อจริง'].indexOf(h) >= 0) score += 2;
      if (['EMPLOYEEID','EMPID','STAFFID','รหัสพนักงาน','รหัสบุคลากร'].indexOf(h) >= 0) score += 2;
    });
    if (score > bestScore) { bestScore = score; headerRow = r; }
  }
  if (headerRow < 0) headerRow = Math.min(1, Math.max(0, rows.length - 1));
  var idx = { fullName: 0, stageName: 1, tiktokId: 7, employeeId: 13 };
  (rows[headerRow] || []).forEach(function(cell, col) {
    var h = cleanStr_(cell).toUpperCase().replace(/[\s_-]+/g, '');
    if (['NAME','FULLNAME','ชื่อ','ชื่อจริง'].indexOf(h) >= 0) idx.fullName = col;
    else if (['STAGENAME','STGENAME','ชื่อการแสดง'].indexOf(h) >= 0) idx.stageName = col;
    else if (['IDTIKTOK','TIKTOKID','TIKTOK'].indexOf(h) >= 0) idx.tiktokId = col;
    else if (['EMPLOYEEID','EMPID','STAFFID','รหัสพนักงาน','รหัสบุคลากร'].indexOf(h) >= 0) idx.employeeId = col;
  });
  var candidates = Object.create(null);
  for (var i = headerRow + 1; i < rows.length; i++) {
    var row = rows[i] || [], id = cleanStr_(row[idx.employeeId]);
    if (!id) continue;
    var names = [row[idx.fullName], row[idx.stageName], row[idx.tiktokId]].map(normalizeEmployeeMatchText_).filter(Boolean);
    var score = 0;
    names.forEach(function(name) {
      if (name === query) score = Math.max(score, 1);
      else if (name.length >= 4 && query.length >= 4 && (name.indexOf(query) >= 0 || query.indexOf(name) >= 0)) {
        score = Math.max(score, Math.min(name.length, query.length) / Math.max(name.length, query.length) * 0.92);
      }
    });
    if (score >= 0.78) {
      var candidateIdentity = names.join('|');
      var existing = candidates[id] || (candidates[id] = { id: id, score: 0, identities: Object.create(null) });
      existing.identities[candidateIdentity] = true;
      existing.score = Math.max(existing.score, score);
    }
  }
  var ranked = Object.keys(candidates).map(function(id) { return candidates[id]; }).sort(function(a,b) { return b.score-a.score; });
  if (!ranked.length || Object.keys(ranked[0].identities || {}).length > 1 || (ranked.length > 1 && ranked[0].score - ranked[1].score < 0.12)) return '';
  return ranked[0].id;
}

function normalizeEmployeeMatchText_(value) {
  var text = cleanStr_(value);
  if (text.normalize) text = text.normalize('NFKC');
  return text.toLowerCase().replace(/^@/, '').replace(/[\s._-]+/g, '').trim();
}

function isSuperAdminRole_(value) {
  var role = cleanStr_(value).toUpperCase().replace(/[\s_-]+/g, '');
  return role === 'SUPERADMIN' || role === 'SUPERADMINISTRATOR';
}

function requireSuperAdminSession_(sessionToken, ipAddress) {
  var auth = requireSession_(sessionToken, 'ADMIN', ipAddress);
  if (!auth.success) return auth;
  var context = getAdminSecurityContext_(auth.session.userName);
  if (context.roleIdx < 0 || context.role !== 'SUPER_ADMIN') {
    return { success: false, session: auth.session, adminContext: context, message: 'ไม่มีสิทธิ์ใช้งานส่วนนี้ ต้องเป็น Super Admin ที่กำหนดในคอลัมน์ Role ของชีต Admins' };
  }
  return { success: true, session: auth.session, adminContext: context };
}

// Per-admin module/team permissions live in a separate sheet so existing
// Admins and business data schemas remain unchanged. No permission rows means
// legacy access (all modules/teams); explicit CUSTOM mode is deny-by-default.
var ACE_ADMIN_PERMISSION_HEADERS_ = ['Admin_Username', 'Rule_Type', 'Rule_Key', 'Allowed', 'Updated_By', 'Updated_At'];
var ACE_ADMIN_VIEW_KEYS_ = ['overall','team','teamSummary','individual','kpiCompare','kpiReport','dailyReview','opSummary','staffReport','version','portalContent','accessControl','password','attendance','summary','annCreate','annStats','logs','userMap','assistantSummary','employeeHistory','accountSound','tiktokLive','legacyCompetition','pkSeason','leaveRequests','systemTools','vjRanking','lineOa'];
var ACE_ADMIN_SUBVIEW_KEYS_ = ['userMap.overview','userMap.accounts','userMap.teams','userMap.history','userMap.gifts','userMap.manage','logs.records','attendance.records','attendance.manage','summary.attendance','dailyReview.records','opSummary.teams','kpiReport.summary','staffReport.summary','annCreate.create','annStats.analytics','team.profiles','team.manage','team.summary','overall.kpi','overall.rankings','individual.profiles','accountSound.records','tiktokLive.report'];
var ACE_CUSTOM_ROLES_PROPERTY_ = 'ACE_ADMIN_CUSTOM_ROLES_V1';
var ACE_ADMIN_ROLE_ASSIGNMENTS_PROPERTY_ = 'ACE_ADMIN_ROLE_ASSIGNMENTS_V1';
function getAceCustomRoles_() { try { var v=JSON.parse(PropertiesService.getScriptProperties().getProperty(ACE_CUSTOM_ROLES_PROPERTY_)||'[]'); return Array.isArray(v)?v:[]; } catch(ignore) { return []; } }
function getAceAdminRoleAssignments_() { try { var v=JSON.parse(PropertiesService.getScriptProperties().getProperty(ACE_ADMIN_ROLE_ASSIGNMENTS_PROPERTY_)||'{}'); return v&&typeof v==='object'?v:{}; } catch(ignore) { return {}; } }

function normalizeAdminPermissionKey_(value) {
  return cleanStr_(value).normalize ? cleanStr_(value).normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase() : cleanStr_(value).trim().replace(/\s+/g, ' ').toLowerCase();
}

function getOrCreateAdminPermissionsSheet_(ss) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, 'Admin_Permissions');
  if (!sheet) {
    sheet = aceInsertSheet_(ss, 'Admin_Permissions');
    sheet.getRange(1, 1, 1, ACE_ADMIN_PERMISSION_HEADERS_.length).setValues([ACE_ADMIN_PERMISSION_HEADERS_]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function readAdminPermissionPolicy_(adminName, ss, includeAssignedRole) {
  var normalizedName = normalizeAdminPermissionKey_(adminName);
  var policy = { custom: false, vjScoped: false, allowedViews: ACE_ADMIN_VIEW_KEYS_.slice(), allowedSubViews: ACE_ADMIN_SUBVIEW_KEYS_.slice(), hasSubViewRules:false, allowedTeams: [], allowedVjs: [], viewMap: Object.create(null), subViewMap:Object.create(null), teamMap: Object.create(null), vjMap: Object.create(null) };
  if (!normalizedName) return policy;
  var sheet = aceSheetByName_(ss || SpreadsheetApp.getActiveSpreadsheet(), 'Admin_Permissions');
  if (!sheet || sheet.getLastRow() < 2) return policy;
  var permissionRows = getCachedSheetValues_(sheet, 'admin_permissions_v3', 6, 120, true);
  var rows = permissionRows;
  var header = rows[0].map(function(v){ return cleanStr_(v).toUpperCase().replace(/[\s-]+/g, '_'); });
  function ix(name, fallback) { var i = header.indexOf(name); return i < 0 ? fallback : i; }
  var nameIx=ix('ADMIN_USERNAME',0), typeIx=ix('RULE_TYPE',1), keyIx=ix('RULE_KEY',2), allowedIx=ix('ALLOWED',3);
  var hasRows = false, viewMap = Object.create(null), subViewMap=Object.create(null), teamMap = Object.create(null), vjMap = Object.create(null), custom = false, vjScoped = false;
  for (var i=1;i<rows.length;i++) {
    if (normalizeAdminPermissionKey_(rows[i][nameIx]) !== normalizedName) continue;
    hasRows = true;
    var type=cleanStr_(rows[i][typeIx]).toUpperCase(), key=cleanStr_(rows[i][keyIx]), allowed=/^(TRUE|1|YES|อนุญาต)$/i.test(cleanStr_(rows[i][allowedIx]));
    if (type==='MODE' && key.toUpperCase()==='CUSTOM' && allowed) custom=true;
    else if (type==='VJ_SCOPE' && key.toUpperCase()==='ONLY_SELECTED' && allowed) vjScoped=true;
    else if (type==='VIEW') viewMap[key]=allowed;
    else if (type==='SUBVIEW') subViewMap[key]=allowed;
    else if (type==='TEAM') teamMap[normalizeAdminPermissionKey_(key)]={allowed:allowed,label:key};
    else if (type==='VJ') vjMap[normalizeAdminPermissionKey_(key)]={allowed:allowed,label:key};
  }
  if (hasRows && custom) {
    policy.custom=true; policy.vjScoped=vjScoped; policy.viewMap=viewMap; policy.subViewMap=subViewMap; policy.hasSubViewRules=Object.keys(subViewMap).length>0; policy.teamMap=teamMap; policy.vjMap=vjMap;
    policy.allowedViews=ACE_ADMIN_VIEW_KEYS_.filter(function(key){return viewMap[key]===true;});
    // Legacy custom policies without SUBVIEW rows retain their prior access.
    policy.allowedSubViews=policy.hasSubViewRules?ACE_ADMIN_SUBVIEW_KEYS_.filter(function(key){return subViewMap[key]===true;}):ACE_ADMIN_SUBVIEW_KEYS_.filter(function(key){return policy.allowedViews.indexOf(key.split('.')[0])>=0;});
    policy.allowedSubViews.forEach(function(key){var parent=key.split('.')[0];if(policy.allowedViews.indexOf(parent)<0)policy.allowedViews.push(parent);});
    policy.allowedTeams=Object.keys(teamMap).filter(function(key){return teamMap[key].allowed;}).map(function(key){return teamMap[key].label;});
    policy.allowedVjs=Object.keys(vjMap).filter(function(key){return vjMap[key].allowed;}).map(function(key){return vjMap[key].label;});
    if (policy.allowedTeams.length) {
      var crossTeamViews=['logs','accessControl','password','version','portalContent','annCreate','annStats'];
      policy.allowedViews=policy.allowedViews.filter(function(key){return crossTeamViews.indexOf(key)<0;});
    }
  }
  var assignedId=includeAssignedRole===false?'':getAceAdminRoleAssignments_()[normalizedName];
  var assignedRole=getAceCustomRoles_().filter(function(r){return r.id===assignedId;})[0];
  if(assignedRole){
    policy.custom=true;
    policy.allowedViews=policy.allowedViews.filter(function(k){return assignedRole.views.indexOf(k)>=0;});
    policy.allowedSubViews=(policy.allowedSubViews||[]).filter(function(k){return assignedRole.subViews.indexOf(k)>=0 && policy.allowedViews.indexOf(k.split('.')[0])>=0;});
    policy.hasSubViewRules=true;
    policy.assignedRoleId=assignedRole.id; policy.assignedRoleName=assignedRole.name;
  }
  return policy;
}

function requireAdminView_(sessionToken, ipAddress, viewKey) {
  var auth=requireSession_(sessionToken,'ADMIN',ipAddress);
  if(!auth.success)return auth;
  var context=getAdminSecurityContext_(auth.session.userName);
  if(context.role==='SUPER_ADMIN')return {success:true,session:auth.session,policy:readAdminPermissionPolicy_(auth.session.userName),isSuperAdmin:true};
  if(['password','portalContent','version'].indexOf(viewKey)>=0)return {success:false,message:'ส่วนนี้เปิดได้เฉพาะ Super Admin'};
  var policy=readAdminPermissionPolicy_(auth.session.userName);
  var crossTeamViews=['logs','accessControl','password','version','portalContent','annCreate','annStats','accountSound'];
  if(policy.custom && policy.allowedTeams.length && crossTeamViews.indexOf(viewKey)>=0)return {success:false,message:'ส่วนนี้เป็นข้อมูลภาพรวมข้ามทีม จึงไม่เปิดให้บัญชีที่จำกัดสิทธิ์เฉพาะทีม'};
  var hasChildView=policy.custom&&policy.allowedSubViews.some(function(key){return key.split('.')[0]===viewKey;});
  if(policy.custom && policy.allowedViews.indexOf(viewKey)<0 && !hasChildView)return {success:false,message:'บัญชีนี้ไม่มีสิทธิ์เข้าถึงส่วนนี้'};
  return {success:true,session:auth.session,policy:policy,isSuperAdmin:false};
}

function getAceSessionPermissionStamp_(userType, userName, employeeId, team) {
  var identity={type:cleanStr_(userType).toUpperCase(),user:normalizeAdminPermissionKey_(userName)};
  if(identity.type==='ADMIN'){
    var context=getAdminSecurityContext_(userName), policy=readAdminPermissionPolicy_(userName);
    identity.role=context.role;identity.employeeId=cleanStr_(context.employeeId);
    identity.policy={custom:!!policy.custom,views:policy.allowedViews||[],subViews:policy.allowedSubViews||[],teams:policy.allowedTeams||[],vjScoped:!!policy.vjScoped,vjs:policy.allowedVjs||[]};
  } else { identity.employeeId=cleanStr_(employeeId);identity.team=cleanStr_(team); }
  var digest=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(identity));
  return digest.map(function(byte){var value=(byte+256)%256;return ('0'+value.toString(16)).slice(-2);}).join('');
}

/** Validate a remembered desktop session before showing any local dashboard snapshot. */
function validatePortalSession(sessionToken, userType, ipAddress, deviceType) {
  var type=cleanStr_(userType).toUpperCase();if(type!=='ADMIN'&&type!=='VJ')return {success:false,message:'ไม่รู้จักประเภทบัญชี'};
  var auth=requireSession_(sessionToken,type,ipAddress,deviceType);if(!auth.success)return auth;
  return {success:true,userName:auth.session.userName,userType:auth.session.userType,employeeId:auth.session.employeeId||'',team:auth.session.team||'',permissionStamp:getAceSessionPermissionStamp_(auth.session.userType,auth.session.userName,auth.session.employeeId,auth.session.team)};
}

function requireAdminSubview_(sessionToken, ipAddress, viewKey, subViewKey) {
  var auth=requireAdminView_(sessionToken,ipAddress,viewKey);
  if(!auth.success)return auth;
  if(!subViewKey)return auth;
  if(ACE_ADMIN_SUBVIEW_KEYS_.indexOf(subViewKey)<0 || subViewKey.split('.')[0]!==viewKey)return {success:false,message:'ไม่พบสิทธิ์หน้าย่อยที่ร้องขอ'};
  if(auth.isSuperAdmin || !auth.policy.custom || !auth.policy.hasSubViewRules)return auth;
  if(!adminSubviewAllowed_(auth.policy,subViewKey))return {success:false,message:'บัญชีนี้ไม่มีสิทธิ์เข้าถึงหน้าย่อยนี้'};
  return auth;
}

function adminSubviewAllowed_(policy, subViewKey) {
  if(!policy || !policy.custom || !policy.hasSubViewRules || policy.allowedSubViews.indexOf(subViewKey)>=0)return true;
  // Editing requires the corresponding listing/profile context so an admin
  // can locate the target record before making a change.
  if(subViewKey==='team.profiles'&&policy.allowedSubViews.indexOf('team.manage')>=0)return true;
  if(subViewKey==='userMap.accounts'&&policy.allowedSubViews.indexOf('userMap.manage')>=0)return true;
  if(subViewKey==='attendance.records'&&policy.allowedSubViews.indexOf('attendance.manage')>=0)return true;
  return false;
}

function adminTeamAllowed_(policy, teamName) {
  return !policy || !policy.custom || policy.allowedTeams.indexOf(cleanStr_(teamName))>=0 || policy.allowedTeams.some(function(t){return normalizeAdminPermissionKey_(t)===normalizeAdminPermissionKey_(teamName);});
}

function adminVjAllowed_(policy, vjName, teamName) {
  if (!policy || !policy.custom || !policy.vjScoped) return true;
  var normalized=normalizeAdminPermissionKey_(vjName);
  if (!normalized) return false;
  var composite=normalized+'|||'+normalizeAdminPermissionKey_(teamName);
  return policy.allowedVjs.some(function(key){var value=normalizeAdminPermissionKey_(key);return value===composite || (!teamName && value.indexOf(normalized+'|||')===0);});
}

function getAdminPermissionSettings(sessionToken, ipAddress) {
  var auth=requireSuperAdminSession_(sessionToken,ipAddress); if(!auth.success)return auth;
  try {
    var ss=SpreadsheetApp.getActiveSpreadsheet(), context=getAdminSecurityContext_('',ss,false);
    var admins=context.admins.filter(function(a){return a.name && !isSuperAdminRole_(a.role);}).map(function(a){
      var p=readAdminPermissionPolicy_(a.name,ss,false), assignedId=getAceAdminRoleAssignments_()[normalizeAdminPermissionKey_(a.name)], assignedRole=getAceCustomRoles_().filter(function(r){return r.id===assignedId;})[0]; return {name:a.name,role:a.role||'ADMIN',custom:p.custom,assignedRoleId:assignedId||'',assignedRoleName:assignedRole?assignedRole.name:'',vjScoped:p.vjScoped,allowedViews:p.allowedViews.filter(function(k){return ['password','portalContent','version'].indexOf(k)<0;}),allowedSubViews:p.allowedSubViews,hasSubViewRules:p.hasSubViewRules,allowedTeams:p.allowedTeams,allowedVjs:p.allowedVjs};
    });
    var currentTeams=getCurrentTeamNameMap_(ss);
    var months=getAvailableMonths_(), data=months.length?getAllMonthData_(months[0]):{list:[]}, teamSet=Object.create(null);
    var vjOptionMap=Object.create(null);
    (data&&data.list||[]).forEach(function(v){if(!isCurrentActiveRecord_(v,currentTeams))return;var t=cleanStr_(v.team),name=cleanStr_(v.vjName||v.stageName),role=cleanStr_(v.role)||'-';if(t)teamSet[t]=true;if(name){var key=normalizeAdminPermissionKey_(name)+'|||'+normalizeAdminPermissionKey_(t);if(!vjOptionMap[key])vjOptionMap[key]={key:key,name:name,employeeId:cleanStr_(v.employeeId),team:t||'-',role:role};}});
    var vjOptions=Object.keys(vjOptionMap).map(function(k){return vjOptionMap[k];});
    if(currentTeams)Object.keys(currentTeams).forEach(function(key){teamSet[currentTeams[key]]=true;});
    vjOptions.sort(function(a,b){return a.team.localeCompare(b.team)||a.name.localeCompare(b.name);});
    return {success:true,admins:admins,roles:getAceCustomRoles_(),views:ACE_ADMIN_VIEW_KEYS_.filter(function(k){return ['password','portalContent','version'].indexOf(k)<0;}),subViews:ACE_ADMIN_SUBVIEW_KEYS_,teams:Object.keys(teamSet).sort(),vjs:vjOptions};
  } catch(e) { return {success:false,message:'โหลดการตั้งค่าสิทธิ์ไม่สำเร็จ'}; }
}

/** Create a base Admin account and optionally assign a restrictive custom role. */
function createAdminPortalAccount(payload, sessionToken, ipAddress, deviceInfo) {
  var auth=requireSuperAdminSession_(sessionToken,ipAddress); if(!auth.success)return auth;
  var input=payload&&typeof payload==='object'?payload:{}, name=cleanStr_(input.name).trim(), pin=cleanStr_(input.pin), roleId=cleanStr_(input.roleId).trim();
  if(!name || name.length>80 || /[\r\n\t]/.test(name))return {success:false,message:'กรุณาระบุชื่อบัญชีไม่เกิน 80 ตัวอักษร'};
  if(pin.length<6 || pin.length>128)return {success:false,message:'รหัสผ่านต้องมี 6–128 ตัวอักษร'};
  if(roleId && !getAceCustomRoles_().some(function(role){return role.id===roleId;}))return {success:false,message:'ไม่พบบทบาทที่เลือก'};
  var lock=LockService.getScriptLock(); if(!lock.tryLock(5000))return {success:false,message:'มีการจัดการบัญชีพร้อมกัน กรุณาลองใหม่'};
  try {
    var ss=SpreadsheetApp.getActiveSpreadsheet(), sheet=aceSheetByName_(ss,'Admins')||aceSheetByName_(ss,'admins')||aceSheetByName_(ss,'ADMINS');
    if(!sheet || sheet.getLastRow()<1)return {success:false,message:'ไม่พบชีต Admins หรือหัวตารางบัญชี'};
    var lastColumn=sheet.getLastColumn(), headers=sheet.getRange(1,1,1,lastColumn).getDisplayValues()[0], nameIdx=0,pinIdx=1,roleIdx=-1;
    headers.forEach(function(value,index){var key=cleanStr_(value).toUpperCase().replace(/[\s_-]+/g,'');if(['NAME','ADMINNAME','ADMIN','USERNAME','ชื่อ'].indexOf(key)>=0)nameIdx=index;if(['PIN','PASSWORD','PASSCODE','รหัสผ่าน'].indexOf(key)>=0)pinIdx=index;if(['ROLE','ADMINROLE','ACCESSLEVEL','PERMISSION','สิทธิ์','ระดับสิทธิ์'].indexOf(key)>=0)roleIdx=index;});
    if(nameIdx>=lastColumn || pinIdx>=lastColumn)return {success:false,message:'หัวตารางชีต Admins ต้องมีคอลัมน์ชื่อบัญชีและรหัสผ่าน'};
    var rows=sheet.getLastRow()>1?sheet.getRange(2,1,sheet.getLastRow()-1,lastColumn).getDisplayValues():[];
    if(rows.some(function(row){return normalizeAdminPermissionKey_(row[nameIdx])===normalizeAdminPermissionKey_(name);}))return {success:false,message:'มีชื่อบัญชีนี้แล้ว'};
    var row=new Array(lastColumn).fill('');row[nameIdx]=name;row[pinIdx]=pin;if(roleIdx>=0)row[roleIdx]='ADMIN';
    sheet.getRange(sheet.getLastRow()+1,1,1,lastColumn).setValues([row]);
    if(roleId){var assignments=getAceAdminRoleAssignments_();assignments[normalizeAdminPermissionKey_(name)]=roleId;PropertiesService.getScriptProperties().setProperty(ACE_ADMIN_ROLE_ASSIGNMENTS_PROPERTY_,JSON.stringify(assignments));}
    aceTouchSheet_(sheet);
    writeLog_('ADMIN',auth.session.userName,'ADMIN_ACCOUNT_CREATED','สร้างบัญชี Admin '+name+(roleId?' และกำหนด Custom Role '+(getAceCustomRoles_().filter(function(role){return role.id===roleId;})[0]||{}).name:''),ipAddress,deviceInfo);
    return {success:true,name:name,message:'สร้างบัญชี '+name+' แล้ว'+(roleId?' พร้อมกำหนด Role':'')};
  } catch(err) { aceLog_('Create Admin account failed: '+cleanStr_(err&&err.message));return {success:false,message:'สร้างบัญชีไม่สำเร็จ กรุณาตรวจรูปแบบหัวตาราง Admins'}; }
  finally { lock.releaseLock(); }
}

function saveAdminPermissionSettings(payload, sessionToken, ipAddress, deviceInfo) {
  var auth=requireSuperAdminSession_(sessionToken,ipAddress); if(!auth.success)return auth;
  var input=payload&&typeof payload==='object'?payload:{}, target=cleanStr_(input.adminName).trim(), mode=cleanStr_(input.mode).toUpperCase();
  if(!target || ['ALL','CUSTOM'].indexOf(mode)<0)return {success:false,message:'ข้อมูลบัญชีหรือรูปแบบสิทธิ์ไม่ถูกต้อง'};
  var ss=SpreadsheetApp.getActiveSpreadsheet(), context=getAdminSecurityContext_('',ss,false);
  var matches=context.admins.filter(function(a){return normalizeAdminPermissionKey_(a.name)===normalizeAdminPermissionKey_(target);});
  if(matches.length!==1 || isSuperAdminRole_(matches[0].role))return {success:false,message:'ไม่พบบัญชี Admin เป้าหมาย หรือบัญชีนี้เป็น Super Admin'};
  var roleId=cleanStr_(input.roleId).trim(), assignments=getAceAdminRoleAssignments_();
  if(roleId && !getAceCustomRoles_().some(function(r){return r.id===roleId;}))return {success:false,message:'ไม่พบบทบาทที่เลือก'};
  var views=Array.isArray(input.views)?input.views.map(String):[], teams=Array.isArray(input.teams)?input.teams.map(function(t){return cleanStr_(t).trim();}):[], vjs=Array.isArray(input.vjs)?input.vjs.map(function(v){return cleanStr_(v).trim();}):[], vjScoped=input.vjScoped===true;
  var subViews=Array.isArray(input.subViews)?input.subViews.map(String):[];
  if(views.some(function(v){return ACE_ADMIN_VIEW_KEYS_.indexOf(v)<0;}))return {success:false,message:'พบเมนูที่ไม่รองรับ'};
  if(views.some(function(v){return ['password','portalContent','version'].indexOf(v)>=0;}))return {success:false,message:'เมนูรหัสผ่าน เนื้อหาระบบ และตั้งค่าเวอร์ชัน สงวนไว้สำหรับ Super Admin'};
  if(subViews.some(function(v){return ACE_ADMIN_SUBVIEW_KEYS_.indexOf(v)<0 || views.indexOf(v.split('.')[0])<0;}))return {success:false,message:'พบสิทธิ์หน้าย่อยที่ไม่ถูกต้อง หรือยังไม่ได้เปิดหน้าหลัก'};
  var currentTeams=getCurrentTeamNameMap_(ss);
  var months=getAvailableMonths_(), data=months.length?getAllMonthData_(months[0]):{list:[]}, validTeams=Object.create(null), validVjs=Object.create(null);
  (data&&data.list||[]).forEach(function(v){if(!isCurrentActiveRecord_(v,currentTeams))return;var t=cleanStr_(v.team),name=cleanStr_(v.vjName||v.stageName),role=cleanStr_(v.role)||'-';if(t)validTeams[normalizeAdminPermissionKey_(t)]=t;if(name){var key=normalizeAdminPermissionKey_(name)+'|||'+normalizeAdminPermissionKey_(t);validVjs[key]={name:name,employeeId:cleanStr_(v.employeeId),team:t,role:role,key:key};}});
  if(currentTeams)Object.keys(currentTeams).forEach(function(key){validTeams[key]=currentTeams[key];});
  if(teams.some(function(t){return !validTeams[normalizeAdminPermissionKey_(t)];}))return {success:false,message:'พบทีมที่ไม่มีอยู่ในข้อมูลปัจจุบัน กรุณาโหลดรายการใหม่'};
  if(vjs.some(function(v){return !validVjs[normalizeAdminPermissionKey_(v)];}))return {success:false,message:'พบ VJ ที่ไม่มีอยู่ในข้อมูลปัจจุบัน กรุณาโหลดรายการใหม่'};
  if(vjScoped&&(!vjs.length||!vjs.every(function(v){return teams.some(function(t){return normalizeAdminPermissionKey_(t)===normalizeAdminPermissionKey_(validVjs[normalizeAdminPermissionKey_(v)].team);});})))return {success:false,message:'เมื่อจำกัดรายบุคคล ต้องเลือก VJ อย่างน้อยหนึ่งคนและเลือกทีมของ VJ นั้นด้วย'};
  var lock=LockService.getScriptLock(); if(!lock.tryLock(5000))return {success:false,message:'มีการบันทึกสิทธิ์พร้อมกัน กรุณาลองใหม่'};
  try {
    var sheet=getOrCreateAdminPermissionsSheet_(ss), last=sheet.getLastRow(), old=last>1?sheet.getRange(2,1,last-1,6).getValues():[];
    var kept=old.filter(function(row){return normalizeAdminPermissionKey_(row[0])!==normalizeAdminPermissionKey_(target);});
    var stamp=Utilities.formatDate(new Date(),'Asia/Bangkok','yyyy-MM-dd HH:mm:ss'), by=auth.session.userName;
    if(mode==='CUSTOM') {
      kept.push([matches[0].name,'MODE','CUSTOM',true,by,stamp]);
      views.forEach(function(v){kept.push([matches[0].name,'VIEW',v,true,by,stamp]);});
      // Store explicit allow/deny rules in the existing six-column schema.
      ACE_ADMIN_SUBVIEW_KEYS_.forEach(function(v){kept.push([matches[0].name,'SUBVIEW',v,subViews.indexOf(v)>=0,by,stamp]);});
      teams.forEach(function(t){kept.push([matches[0].name,'TEAM',validTeams[normalizeAdminPermissionKey_(t)],true,by,stamp]);});
      if(vjScoped) {
        kept.push([matches[0].name,'VJ_SCOPE','ONLY_SELECTED',true,by,stamp]);
        vjs.forEach(function(v){var selected=validVjs[normalizeAdminPermissionKey_(v)];kept.push([matches[0].name,'VJ',selected.key,true,by,stamp]);});
      }
    }
    if(last>1)sheet.getRange(2,1,last-1,6).clearContent();
    if(kept.length)sheet.getRange(2,1,kept.length,6).setValues(kept);
    if(roleId)assignments[normalizeAdminPermissionKey_(matches[0].name)]=roleId;else delete assignments[normalizeAdminPermissionKey_(matches[0].name)];
    PropertiesService.getScriptProperties().setProperty(ACE_ADMIN_ROLE_ASSIGNMENTS_PROPERTY_,JSON.stringify(assignments));
    // เดิมลบคีย์แคชรุ่น V2 ซึ่งไม่ตรงกับคีย์ที่ใช้จริง สิทธิ์ใหม่จึงยังไม่มีผลทันที
    aceTouchSheet_(sheet);
    writeLog_('ADMIN',by,'ADMIN_PERMISSION_UPDATED','ปรับสิทธิ์ Admin '+matches[0].name+' เป็น '+mode+' (เมนู '+views.length+', ทีม '+teams.length+')',ipAddress,deviceInfo);
    return {success:true,message:'บันทึกสิทธิ์ของ '+matches[0].name+' แล้ว'};
  } catch(e) { return {success:false,message:'บันทึกสิทธิ์ไม่สำเร็จ'}; }
  finally { lock.releaseLock(); }
}

function saveAceCustomRole(payload, sessionToken, ipAddress, deviceInfo) {
  var auth=requireSuperAdminSession_(sessionToken,ipAddress); if(!auth.success)return auth;
  var input=payload&&typeof payload==='object'?payload:{}, name=cleanStr_(input.name).trim().slice(0,60), id=cleanStr_(input.id).trim();
  if(!name)return {success:false,message:'กรุณาระบุชื่อ Role'};
  var blocked=['password','portalContent','version','loginTracker','systemTools'];
  var views=Array.isArray(input.views)?input.views.map(String):[], subViews=Array.isArray(input.subViews)?input.subViews.map(String):[];
  if(views.some(function(v){return ACE_ADMIN_VIEW_KEYS_.indexOf(v)<0||blocked.indexOf(v)>=0;}))return {success:false,message:'Role นี้มีหน้าที่สงวนไว้สำหรับ Super Admin'};
  if(subViews.some(function(v){return ACE_ADMIN_SUBVIEW_KEYS_.indexOf(v)<0||blocked.indexOf(v.split('.')[0])>=0||views.indexOf(v.split('.')[0])<0;}))return {success:false,message:'รายการหน้าย่อยไม่ถูกต้อง หรือยังไม่ได้เลือกหน้าหลัก'};
  var roles=getAceCustomRoles_();
  if(roles.some(function(r){return r.id!==id&&normalizeAdminPermissionKey_(r.name)===normalizeAdminPermissionKey_(name);}))return {success:false,message:'มีชื่อ Role นี้แล้ว'};
  if(!id)id=Utilities.getUuid();
  var existing=roles.filter(function(r){return r.id===id;})[0];
  var role={id:id,name:name,views:views,subViews:subViews,updatedAt:Utilities.formatDate(new Date(),'Asia/Bangkok','yyyy-MM-dd HH:mm:ss')};
  if(existing)roles=roles.map(function(r){return r.id===id?role:r;});else roles.push(role);
  PropertiesService.getScriptProperties().setProperty(ACE_CUSTOM_ROLES_PROPERTY_,JSON.stringify(roles));
  writeLog_('ADMIN',auth.session.userName,'ADMIN_CUSTOM_ROLE_SAVED','บันทึก Role '+name+' · '+views.length+' หน้า',ipAddress,deviceInfo);
  return {success:true,role:role,message:'บันทึก Role '+name+' แล้ว'};
}

function deleteAceCustomRole(roleId, sessionToken, ipAddress, deviceInfo) {
  var auth=requireSuperAdminSession_(sessionToken,ipAddress); if(!auth.success)return auth;
  var id=cleanStr_(roleId).trim(), roles=getAceCustomRoles_(), role=roles.filter(function(r){return r.id===id;})[0];
  if(!role)return {success:false,message:'ไม่พบ Role'};
  PropertiesService.getScriptProperties().setProperty(ACE_CUSTOM_ROLES_PROPERTY_,JSON.stringify(roles.filter(function(r){return r.id!==id;})));
  var assignments=getAceAdminRoleAssignments_();Object.keys(assignments).forEach(function(k){if(assignments[k]===id)delete assignments[k];});
  PropertiesService.getScriptProperties().setProperty(ACE_ADMIN_ROLE_ASSIGNMENTS_PROPERTY_,JSON.stringify(assignments));
  writeLog_('ADMIN',auth.session.userName,'ADMIN_CUSTOM_ROLE_DELETED','ลบ Role '+role.name,ipAddress,deviceInfo);
  return {success:true,message:'ลบ Role '+role.name+' แล้ว'};
}

var ACE_PORTAL_CONTENT_KEY_ = 'ACE_PORTAL_LOGIN_CONTENT_V1';
var ACE_PORTAL_BACKGROUND_FILE_KEY_ = 'ACE_PORTAL_LOGIN_BACKGROUND_FILE_ID';
var ACE_PORTAL_BACKGROUND_FOLDER_ID_ = '1BaXpBLAVedE3V8DRqPGkLh2fd-vPoEKD';

function getPortalContentDefaults_() {
  return {
    brandTitle: 'ACE Content Portal',
    brandSubtitle: 'ระบบจัดการข้อมูล VJ, MC และทีมงาน ACE',
    welcome: '📣 ยินดีต้อนรับ · ข้อมูลทีมและรายงานสำคัญอยู่ที่นี่',
    badge: 'ศูนย์กลางข้อมูลทีม ACE',
    heading: 'จัดการทีมและติดตามผลงานได้ครบในที่เดียว',
    description: 'เข้าถึงข้อมูล VJ / MC, User Mapping, ของขวัญ และรายงานการทำงานได้สะดวก',
    feature1: 'ดูข้อมูล VJ / MC และสรุปผลงานแยกตามทีม',
    feature2: 'ค้นหา User Mapping และตรวจสอบข้อมูลของขวัญ',
    feature3: 'ติดตาม KPI เวลาเข้าออกงาน และประกาศข่าวสาร',
    footer: 'ACE Content Portal',
    animation: 'fade',
    theme: 'default',
    themeStart: '',
    themeEnd: ''
  };
}

function normalizePortalContent_(input) {
  var defaults = getPortalContentDefaults_();
  var legacyDefaults = {
    brandSubtitle: 'ระบบจัดการข้อมูล VJ / MC และทีมงาน',
    welcome: '📣 ยินดีต้อนรับ · รวมเครื่องมือและข้อมูลทีมไว้ในที่เดียว',
    badge: 'แพลตฟอร์มสำหรับทีม ACE',
    heading: 'จัดการทีมและข้อมูลคอนเทนต์ได้ง่ายขึ้น',
    description: 'ศูนย์กลางสำหรับดูข้อมูล VJ / MC, User Mapping, ประกาศ และรายงานการทำงาน',
    feature1: 'ดูข้อมูล VJ / MC และรายชื่อผู้ใช้ แยกตามทีม',
    feature2: 'ตรวจสอบ User Mapping และข้อมูลของขวัญ',
    feature3: 'ติดตามรายงาน ประกาศ และข้อมูลการทำงาน'
  };
  var allowed = Object.keys(defaults);
  var value = {};
  input = input && typeof input === 'object' ? input : {};
  allowed.forEach(function(key) {
    if (key === 'animation') {
      var animation = cleanStr_(input[key]).toLowerCase();
      value[key] = ['none', 'fade', 'float', 'slide', 'glow', 'pulse', 'shimmer', 'decor', 'zoom'].indexOf(animation) !== -1 ? animation : defaults[key];
      return;
    }
    if (key === 'theme') {
      var theme = cleanStr_(input[key]).toLowerCase();
      value[key] = ['default', 'songkran', 'loykrathong', 'halloween', 'christmas', 'newyear', 'valentine'].indexOf(theme) !== -1 ? theme : defaults[key];
      return;
    }
    if (key === 'themeStart' || key === 'themeEnd') {
      var dateValue = cleanStr_(input[key]);
      value[key] = /^\d{4}-\d{2}-\d{2}$/.test(dateValue) ? dateValue : '';
      return;
    }
    var text = input[key] === undefined || input[key] === null ? defaults[key] : String(input[key]);
    if (legacyDefaults[key] && text === legacyDefaults[key]) text = defaults[key];
    text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
    value[key] = text.substring(0, key === 'description' ? 240 : 120);
  });
  return value;
}

function getActivePortalTheme_(content) {
  var theme = content && content.theme || 'default';
  if (theme === 'default') return 'default';
  var today = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
  if (content.themeStart && today < content.themeStart) return 'default';
  if (content.themeEnd && today > content.themeEnd) return 'default';
  return theme;
}

function getPortalLoginContent() {
  try {
    var raw = aceScriptProps_().getProperty(ACE_PORTAL_CONTENT_KEY_);
    var content = normalizePortalContent_(raw ? JSON.parse(raw) : getPortalContentDefaults_());
    var backgroundFileId = aceScriptProps_().getProperty(ACE_PORTAL_BACKGROUND_FILE_KEY_);
    content.backgroundAvailable = !!backgroundFileId;
    // Opaque version tag so browsers can reuse a cached copy of the background
    // instead of downloading ~400 KB on every visit. A new upload changes it.
    content.backgroundVersion = backgroundFileId ? portalBackgroundVersion_(backgroundFileId) : '';
    content.activeTheme = getActivePortalTheme_(content);
    return content;
  } catch (err) {
    return getPortalContentDefaults_();
  }
}

function portalBackgroundVersion_(fileId) {
  try {
    var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'ace-bg:' + fileId);
    return digest.slice(0, 8).map(function(b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
  } catch (err) {
    return 'v1';
  }
}

function getPortalLoginBackgroundImage() {
  try {
    var fileId = aceScriptProps_().getProperty(ACE_PORTAL_BACKGROUND_FILE_KEY_);
    if (!fileId) return { success: true, dataUrl: '' };
    var file = DriveApp.getFileById(fileId);
    var blob = file.getBlob();
    var mimeType = blob.getContentType();
    if (!/^image\/(png|jpeg|webp)$/i.test(mimeType)) return { success: false, dataUrl: '' };
    var bytes = blob.getBytes();
    if (bytes.length > 400 * 1024) return { success: false, dataUrl: '' };
    return { success: true, dataUrl: 'data:' + mimeType + ';base64,' + Utilities.base64Encode(bytes) };
  } catch (err) {
    return { success: false, dataUrl: '' };
  }
}

function movePortalBackgroundToConfiguredFolder_() {
  try {
    var folder = DriveApp.getFolderById(aceResourceId_('backgroundFolder'));
    var fileId = aceScriptProps_().getProperty(ACE_PORTAL_BACKGROUND_FILE_KEY_);
    if (!fileId) return { success: true, moved: false, message: 'โฟลเดอร์จัดเก็บพร้อมใช้งาน · ยังไม่มีภาพเดิมที่ต้องย้าย' };
    var file = DriveApp.getFileById(fileId);
    var parents = file.getParents();
    while (parents.hasNext()) {
      if (parents.next().getId() === folder.getId()) {
        return { success: true, moved: false, message: 'ภาพพื้นหลังอยู่ในโฟลเดอร์ที่กำหนดแล้ว' };
      }
    }
    file.moveTo(folder);
    return { success: true, moved: true, message: 'ย้ายภาพพื้นหลังเข้าโฟลเดอร์แล้ว' };
  } catch (err) {
    return { success: false, moved: false, message: 'ย้ายภาพไม่ได้ กรุณาตรวจสิทธิ์เข้าถึงโฟลเดอร์ Drive ที่กำหนด' };
  }
}

function moveAnnouncementImagesToConfiguredFolder_() {
  try {
    var targetFolder = DriveApp.getFolderById(aceResourceId_('backgroundFolder'));
    var oldFolders = DriveApp.getFoldersByName('Announcement_Images');
    var moved = 0;
    while (oldFolders.hasNext()) {
      var oldFolder = oldFolders.next();
      if (oldFolder.getId() === targetFolder.getId()) continue;
      var files = oldFolder.getFiles();
      while (files.hasNext()) {
        var file = files.next();
        // Announcement uploads use ANN_<timestamp>.<extension>; leave unrelated files untouched.
        if (!/^ANN_\d+\.(?:jpg|jpeg|png|webp|gif)$/i.test(file.getName())) continue;
        file.moveTo(targetFolder);
        moved++;
      }
    }
    return { success: true, moved: moved, message: moved ? 'ย้ายรูปประกาศเดิม ' + moved + ' ไฟล์เข้าโฟลเดอร์แล้ว' : 'โฟลเดอร์รูปประกาศพร้อมใช้งาน · ไม่มีรูปเดิมที่ต้องย้าย' };
  } catch (err) {
    return { success: false, moved: 0, message: 'ย้ายรูปประกาศไม่ได้ กรุณาตรวจสิทธิ์เข้าถึงโฟลเดอร์ Drive ที่กำหนด' };
  }
}

function savePortalBackgroundImageForAdmin(dataUrl, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return { success: false, message: auth.message || 'ไม่มีสิทธิ์เข้าถึง' };
  var match = String(dataUrl || '').match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/i);
  if (!match) return { success: false, message: 'รูปแบบไฟล์ไม่ถูกต้อง รองรับ PNG, JPG และ WebP' };
  try {
    var mimeType = match[1].toLowerCase();
    var bytes = Utilities.base64Decode(match[2]);
    if (!bytes.length || bytes.length > 400 * 1024) return { success: false, message: 'ไฟล์ภาพหลังบีบอัดต้องมีขนาดไม่เกิน 400 KB' };
    var extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1];
    var blob = Utilities.newBlob(bytes, mimeType, 'ACE-Portal-Login-Background.' + extension);
    var folder = DriveApp.getFolderById(aceResourceId_('backgroundFolder'));
    var file = folder.createFile(blob);
    var properties = aceScriptProps_();
    var oldFileId = properties.getProperty(ACE_PORTAL_BACKGROUND_FILE_KEY_);
    properties.setProperty(ACE_PORTAL_BACKGROUND_FILE_KEY_, file.getId());
    if (oldFileId && oldFileId !== file.getId()) {
      try { DriveApp.getFileById(oldFileId).setTrashed(true); } catch (ignoreOldFile) {}
    }
    writeLog_('ADMIN', auth.session.userName, 'PORTAL_BACKGROUND_UPDATED', 'เปลี่ยนภาพพื้นหลังหน้าเข้าสู่ระบบ', ipAddress, deviceInfo);
    return { success: true, message: 'อัปเดตภาพพื้นหลังแล้ว' };
  } catch (err) {
    return { success: false, message: 'บันทึกภาพไม่สำเร็จ กรุณาตรวจสิทธิ์เข้าถึงโฟลเดอร์ Drive ที่กำหนดและลองใหม่' };
  }
}

function clearPortalBackgroundImageForAdmin(sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return { success: false, message: auth.message || 'ไม่มีสิทธิ์เข้าถึง' };
  try {
    var properties = aceScriptProps_();
    var fileId = properties.getProperty(ACE_PORTAL_BACKGROUND_FILE_KEY_);
    properties.deleteProperty(ACE_PORTAL_BACKGROUND_FILE_KEY_);
    if (fileId) {
      try { DriveApp.getFileById(fileId).setTrashed(true); } catch (ignoreOldFile) {}
    }
    writeLog_('ADMIN', auth.session.userName, 'PORTAL_BACKGROUND_REMOVED', 'คืนค่าพื้นหลังเริ่มต้นหน้าเข้าสู่ระบบ', ipAddress, deviceInfo);
    return { success: true, message: 'คืนค่าพื้นหลังเริ่มต้นแล้ว' };
  } catch (err) {
    return { success: false, message: 'คืนค่าพื้นหลังเริ่มต้นไม่สำเร็จ' };
  }
}

function getPortalContentForAdmin(sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return { success: false, message: auth.message || 'ไม่มีสิทธิ์เข้าถึง' };
  var backgroundMigration = movePortalBackgroundToConfiguredFolder_();
  var announcementMigration = moveAnnouncementImagesToConfiguredFolder_();
  if (backgroundMigration.success && backgroundMigration.moved) {
    writeLog_('ADMIN', auth.session.userName, 'PORTAL_BACKGROUND_MOVED', 'ย้ายภาพพื้นหลังไปยังโฟลเดอร์จัดเก็บที่กำหนด', ipAddress, '-');
  }
  if (announcementMigration.success && announcementMigration.moved) {
    writeLog_('ADMIN', auth.session.userName, 'ANNOUNCEMENT_IMAGES_MOVED', 'ย้ายรูปประกาศเดิมไปยังโฟลเดอร์จัดเก็บที่กำหนด จำนวน ' + announcementMigration.moved + ' ไฟล์', ipAddress, '-');
  }
  return {
    success: true,
    content: getPortalLoginContent(),
    backgroundStorageMessage: backgroundMigration.message,
    announcementStorageMessage: announcementMigration.message
  };
}

function savePortalContentForAdmin(input, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return { success: false, message: auth.message || 'ไม่มีสิทธิ์เข้าถึง' };
  try {
    var content = normalizePortalContent_(input);
    if (content.themeStart && content.themeEnd && content.themeStart > content.themeEnd) {
      return { success: false, message: 'วันที่เริ่มใช้ธีมต้องไม่อยู่หลังวันที่สิ้นสุด' };
    }
    aceScriptProps_().setProperty(ACE_PORTAL_CONTENT_KEY_, JSON.stringify(content));
    writeLog_('ADMIN', auth.session.userName, 'PORTAL_CONTENT_UPDATED', 'อัปเดตข้อความหน้าเข้าสู่ระบบและการเคลื่อนไหว', ipAddress, deviceInfo);
    return { success: true, content: getPortalLoginContent(), message: 'บันทึกการตั้งค่าหน้าเข้าสู่ระบบแล้ว' };
  } catch (err) {
    return { success: false, message: 'บันทึกการตั้งค่าไม่สำเร็จ กรุณาลองใหม่' };
  }
}

// Share links identify a destination inside the portal. The opaque ID is only
// attribution metadata; recipients still need to sign in and pass normal RBAC.
var ACE_PORTAL_SHARE_TTL_SECONDS_ = 21600;
var ACE_PORTAL_SHARE_LABELS_ = {
  overall:'ภาพรวม', team:'รายทีม', teamSummary:'สรุปทีม', individual:'รายบุคคล', kpiCompare:'เปรียบเทียบ KPI', kpiReport:'รายงาน KPI', dailyReview:'ตรวจยอดรายวัน', opSummary:'สรุปงาน OP', staffReport:'รายงาน VJ', attendance:'บันทึกเวลา', summary:'สรุปเข้างาน', annCreate:'สร้างประกาศ', annStats:'สถิติประกาศ', logs:'ประวัติ Log', userMap:'User Mapping', assistantSummary:'สรุปข้อมูลผู้ช่วย', employeeHistory:'ประวัติพนักงาน', accountSound:'Account Sound', tiktokLive:'TikTok LIVE', leaveRequests:'คำขอลา', vjRanking:'อันดับ VJ', perf:'ผลงานส่วนตัว', att:'เวลาเข้างาน', ann:'ประกาศ', ranking:'อันดับ', shifts:'ตารางกะ', profile:'โปรไฟล์', leave:'คำขอลา', myAccount:'บัญชีของฉัน'
};

function aceValidatePortalShareTarget_(sessionToken, session, scope, view, ipAddress) {
  scope = cleanStr_(scope); view = cleanStr_(view);
  if (scope === 'admin' && session.userType === 'ADMIN') {
    var auth = requireAdminView_(sessionToken, ipAddress, view);
    return auth.success ? { success:true, scope:scope, view:view } : { success:false, message:auth.message || 'ไม่มีสิทธิ์เปิดหน้านี้' };
  }
  var vjViews = ['perf','att','ann','userMap','assistantSummary'];
  if (scope === 'vj' && session.userType === 'VJ' && vjViews.indexOf(view) >= 0) return { success:true, scope:scope, view:view };
  return { success:false, message:'ลิงก์นี้ไม่ตรงกับ Role หรือหน้าที่อนุญาต' };
}

function createPortalShareLink(sessionToken, scope, view, ipAddress, deviceInfo) {
  var auth = requireSession_(sessionToken, null, ipAddress);
  if (!auth.success) return auth;
  var target = aceValidatePortalShareTarget_(sessionToken, auth.session, scope, view, ipAddress);
  if (!target.success) return target;
  try {
    var shareId = Utilities.getUuid().replace(/-/g, '');
    var page = ACE_PORTAL_SHARE_LABELS_[target.view] || target.view;
    CacheService.getScriptCache().put('ACE_PORTAL_SHARE_' + shareId, JSON.stringify({ fromType:auth.session.userType, from:auth.session.userName, scope:target.scope, view:target.view, page:page }), ACE_PORTAL_SHARE_TTL_SECONDS_);
    writeLog_(auth.session.userType, auth.session.userName, 'PAGE_LINK_SHARED', 'แชร์จาก ' + auth.session.userName + ' ไปหน้า ' + page, ipAddress, cleanStr_(deviceInfo).slice(0, 120));
    return { success:true, shareId:shareId, from:auth.session.userName, page:page, scope:target.scope, view:target.view, canShorten:!!aceConnectConfig_() };
  } catch (err) {
    aceLog_('Create portal share link failed: ' + err.toString());
    return { success:false, message:'สร้างลิงก์แชร์ไม่สำเร็จ กรุณาลองใหม่' };
  }
}

// Returns the ACE Connect short link of a share link made above, or ''. Only that link is accepted, so nobody can shorten another address.
function shortenPortalShareLink(sessionToken, shareId, url, ipAddress) {
  var auth = requireSession_(sessionToken, null, ipAddress);
  if (!auth.success) return '';
  shareId = cleanStr_(shareId);
  var raw = /^[a-f0-9]{32}$/.test(shareId) ? CacheService.getScriptCache().get('ACE_PORTAL_SHARE_' + shareId) : '';
  if (!raw) return '';
  var record = JSON.parse(raw);
  if (record.from !== auth.session.userName || record.fromType !== auth.session.userType) return '';
  var parts = /^https:\/\/script\.google\.com\/(?:a\/macros\/[\w.-]+|macros)\/s\/[\w-]+\/exec\?aceShare=([a-f0-9]{32})#([\w-]+)\/([\w-]+)$/.exec(String(url || ''));
  if (!parts || parts[1] !== shareId || parts[2] !== record.scope || parts[3] !== record.view) return '';
  return aceConnectShort_(url, { title: 'ACE Portal: ' + record.page, tags: ['ace-portal'], days: 30 });
}

// Limited unauthenticated lookup used only by the desktop handoff screen.
// Opening the destination still requires login and normal role authorization.
function getPortalSharePreview(shareId) {
  shareId = cleanStr_(shareId).replace(/[^a-f0-9]/gi, '').slice(0, 64);
  var raw = shareId ? CacheService.getScriptCache().get('ACE_PORTAL_SHARE_' + shareId) : '';
  if (!raw) return { success:false };
  try {
    var record = JSON.parse(raw);
    return { success:true, from:cleanStr_(record.from), page:cleanStr_(record.page), scope:cleanStr_(record.scope), view:cleanStr_(record.view) };
  } catch (ignore) { return { success:false }; }
}

function recordPortalShareOpen(sessionToken, shareId, scope, view, ipAddress, deviceInfo) {
  var auth = requireSession_(sessionToken, null, ipAddress);
  if (!auth.success) return auth;
  shareId = cleanStr_(shareId).replace(/[^a-f0-9]/gi, '').slice(0, 64);
  var raw = shareId ? CacheService.getScriptCache().get('ACE_PORTAL_SHARE_' + shareId) : '';
  if (!raw) return { success:false, message:'ลิงก์แชร์หมดอายุหรือไม่ถูกต้อง' };
  var record;
  try { record = JSON.parse(raw); } catch (ignore) { return { success:false, message:'ข้อมูลลิงก์แชร์ไม่ถูกต้อง' }; }
  if (record.scope !== cleanStr_(scope) || record.view !== cleanStr_(view)) return { success:false, message:'ลิงก์นี้ชี้ไปคนละหน้ากับที่ร้องขอ' };
  var target = aceValidatePortalShareTarget_(sessionToken, auth.session, record.scope, record.view, ipAddress);
  if (!target.success) return target;
  try {
    var page = ACE_PORTAL_SHARE_LABELS_[record.view] || record.view;
    var activity = recordUserActivity(sessionToken, ipAddress, 'SHARED_PAGE_OPENED', 'แชร์จาก ' + cleanStr_(record.from) + ' → หน้า ' + page, deviceInfo);
    if (!activity.success) return activity;
    return { success:true, from:record.from, page:page };
  } catch (err) {
    aceLog_('Record portal share open failed: ' + err.toString());
    return { success:false, message:'บันทึกการเปิดลิงก์แชร์ไม่สำเร็จ' };
  }
}

/** Load login-screen data in one Apps Script RPC and reuse one spreadsheet handle. */
function getLoginBootstrapData() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return {
    success: true,
    months: getAvailableMonths_(ss),
    vj: getVJListForLogin_(ss),
    admins: getAdminNames_(ss),
    portalContent: getPortalLoginContent()
  };
}

