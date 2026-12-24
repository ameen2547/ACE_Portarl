
/* =====================================================================
 * เข้าระบบต่อจาก ACE WORK ATTENDANCE (docs/WORK_SSO.md)
 * ACE WORK ส่งตั๋วที่เซ็นด้วย Script Property ACE_SSO_SECRET (ค่าเดียวกันทั้งสองโปรเจกต์)
 * ตั๋วใช้ได้ครั้งเดียว อายุ 2 นาที ไม่มีรหัสผ่านอยู่ในตั๋ว
 * พนักงาน: ต้องตรงทั้ง Employee ID และ Stage Name กับทะเบียน ไม่ตรงให้เชื่อมบัญชีเองครั้งเดียว
 * Admin: ต้องเชื่อมบัญชีเองครั้งแรกเสมอ และยังต้องผ่าน 2FA ถ้าเปิดไว้
 * ===================================================================== */
var ACE_SSO_SELF_ = 'portal';
var ACE_SSO_SHEET_ = 'SSO_Links';

function aceSsoBase64_(bytes) { return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, ''); }

/** Returns the ticket's payload, or null. A valid ticket is used up by this call. */
function aceSsoReadTicket_(ticket) {
  var secret = String(PropertiesService.getScriptProperties().getProperty('ACE_SSO_SECRET') || '').trim();
  var parts = String(ticket || '').split('.');
  if (secret.length < 32 || parts.length !== 2 || String(ticket).length > 2000 || !/^[\w-]+$/.test(parts[0]) || !/^[\w-]+$/.test(parts[1])) return null;
  var expected = aceSsoBase64_(Utilities.computeHmacSha256Signature(parts[0], secret, Utilities.Charset.UTF_8));
  if (expected.length !== parts[1].length) return null;
  var diff = 0;
  for (var i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ parts[1].charCodeAt(i);
  if (diff) return null;
  var padded = parts[0] + '==='.slice((parts[0].length + 3) % 4);
  var data = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(padded)).getDataAsString('UTF-8'));
  if (data.v !== 1 || data.iss !== 'work' || data.aud !== ACE_SSO_SELF_ || !/^[AE]:.{1,200}$/.test(data.sub || '') || !/^[a-f0-9]{32}$/i.test(data.jti || '')) return null;
  var left = Number(data.exp) - Date.now();
  if (!(left > 0 && left <= 5 * 60 * 1000)) return null;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return null;
  try {
    var cache = CacheService.getScriptCache(), usedKey = 'ACE_SSO_USED_' + data.jti;
    if (cache.get(usedKey)) return null;
    cache.put(usedKey, '1', 900);
  } finally { lock.releaseLock(); }
  return data;
}

/** Keeps a short-lived step (waiting for a sign-in or a one-time code) on the server; the page only gets a random key. */
function aceSsoHold_(kind, data) {
  var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  CacheService.getScriptCache().put('ACE_SSO_' + kind + '_' + token, JSON.stringify(data), 600);
  return token;
}
function aceSsoHeld_(kind, token) {
  if (!/^[a-f0-9]{64}$/i.test(String(token || ''))) return null;
  return JSON.parse(CacheService.getScriptCache().get('ACE_SSO_' + kind + '_' + token) || 'null');
}
function aceSsoDrop_(kind, token) { CacheService.getScriptCache().remove('ACE_SSO_' + kind + '_' + token); }

/** SSO_Links: which account here belongs to which ACE WORK person. Delete a row to unlink. */
function aceSsoFindLink_(ss, subject) {
  var sheet = ss.getSheetByName(ACE_SSO_SHEET_);
  if (!sheet || sheet.getLastRow() < 2) return null;
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  for (var i = 0; i < rows.length; i++) if (String(rows[i][0]) === subject) return { row: i + 2, type: String(rows[i][1]), account: String(rows[i][2]), employeeId: String(rows[i][3]).replace(/^id:/, '') };
  return null;
}
function aceSsoSaveLink_(ss, subject, type, account, employeeId, workName) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('ระบบกำลังทำงานอยู่ กรุณาลองใหม่');
  try {
    var sheet = ss.getSheetByName(ACE_SSO_SHEET_);
    if (!sheet) {
      sheet = ss.insertSheet(ACE_SSO_SHEET_);
      sheet.getRange(1, 1, 1, 6).setValues([['WorkAccount', 'AccountType', 'Account', 'EmployeeID', 'WorkName', 'LinkedAt']]);
    }
    var old = aceSsoFindLink_(ss, subject);
    var range = sheet.getRange(old ? old.row : sheet.getLastRow() + 1, 1, 1, 6);
    range.setNumberFormat('@');
    range.setValues([[subject, type, account, employeeId ? 'id:' + employeeId : '', String(workName || '').replace(/^[=+@-]+/, ''), new Date().toISOString()]]);
  } finally { lock.releaseLock(); }
}

/** Same checks as verifyAndGetPersonalData for a new login, minus the password. */
function aceSsoVjLogin_(ss, stageName, employeeId, client) {
  var sheet = aceSheetByName_(ss, 'vj mc all') || aceSheetByName_(ss, 'VJ MC ALL') || aceSheetByName_(ss, 'vj_mc_all');
  var rows = sheet && sheet.getLastRow() > 1 ? sheet.getRange(1, 1, sheet.getLastRow(), Math.min(14, Math.max(13, sheet.getLastColumn()))).getValues() : [];
  if (!rows.length || !employeeId) return null;
  var idx = { stage: 1, team: 2, role: 3, status: 12, id: 13 };
  rows[0].forEach(function(header, c) {
    var h = cleanStr_(header).toUpperCase().replace(/[\s_-]+/g, '');
    if (['STGENAME', 'STAGENAME', 'ชื่อการแสดง'].indexOf(h) >= 0) idx.stage = c;
    if (['TEAM', 'ทีม'].indexOf(h) >= 0) idx.team = c;
    if (['ROLE', 'ตำแหน่ง'].indexOf(h) >= 0) idx.role = c;
    if (['EMPLOYMENTSTATUS', 'สถานะการทำงาน'].indexOf(h) >= 0) idx.status = c;
    if (['EMPLOYEEID', 'EMPID', 'STAFFID', 'รหัสพนักงาน', 'รหัสบุคลากร'].indexOf(h) >= 0) idx.id = c;
  });
  var sameStage = rows.slice(1).filter(function(r) { return cleanStr_(r[idx.stage]).toLowerCase() === cleanStr_(stageName).toLowerCase(); });
  var mine = sameStage.filter(function(r) { return cleanStr_(r[idx.id]).toLowerCase() === cleanStr_(employeeId).toLowerCase(); });
  if (mine.length !== 1) return null;
  var user = { stageName: cleanStr_(mine[0][idx.stage]), employeeId: cleanStr_(mine[0][idx.id]), team: cleanStr_(mine[0][idx.team]) || '-', role: cleanStr_(mine[0][idx.role]) };
  var denied = function(message) {
    writeLog_('VJ', user.stageName, 'LOGIN_DENIED_SSO', message, client.ip, client.device);
    return { success: false, message: message };
  };
  var access = checkAccessPermission_(user.stageName, client.ip);
  if (!access.allowed) return denied('⛔ ' + access.reason);
  if (!isActiveVjStatus_(mine[0][idx.status])) return denied('บัญชีนี้ไม่ได้อยู่ในสถานะ Active กรุณาติดต่อแอดมิน');
  if (sameStage.filter(function(r) { return !isResignedStatus_(r[idx.status]); }).length > 1) return denied('Stage Name นี้ซ้ำกับพนักงานคนอื่นใน ACE Portal กรุณาติดต่อแอดมิน');
  var tracking = loginTrackingEvaluate_({ employeeId: user.employeeId, stageName: user.stageName, team: user.team, role: user.role, ipAddress: client.ip, deviceInfo: client.device }, true);
  if (tracking.status !== 'ACTIVE') return denied('บัญชีนี้ถูกระงับการเข้าใช้งาน ACE Portal กรุณาติดต่อแอดมิน');
  recordSuccessfulVjLogin_(user, client.ip, client.device);
  var token = issueSession_('VJ', user.stageName, client.type, user.employeeId, user.team, { device: client.device, ip: client.ip });
  writeLog_('VJ', user.stageName, 'LOGIN_SUCCESS', 'เข้าสู่ระบบจาก ACE WORK ATTENDANCE', client.ip, client.device);
  return { success: true, status: 'SIGNED_IN', type: 'vj', username: user.stageName, employeeId: user.employeeId, sessionToken: token, expiresIn: sessionTtlSeconds_(client.type) };
}

/** otpCode undefined = first step; an admin with 2FA then gets status OTP and a key to finish with. */
function aceSsoAdminLogin_(ss, adminName, client, otpToken, otpCode) {
  var key = cleanStr_(adminName).toLowerCase();
  var matches = getAdminSecurityContext_(adminName, ss).admins.filter(function(a) { return a.name.toLowerCase() === key; });
  if (matches.length !== 1) return null;
  var name = matches[0].name;
  if (isLoginRateLimited_('ADMIN', key)) return { success: false, message: aceLockedOutMessage_() };
  var access = checkAccessPermission_(name, client.ip);
  if (!access.allowed) return { success: false, message: '⛔ ' + access.reason };
  var otp = aceCheckAdminLoginOtp_(name, otpCode);
  if (!otp.ok) {
    if (otp.code === 'OTP_INVALID') {
      recordLoginFailure_('ADMIN', key);
      writeLog_('ADMIN', name, 'LOGIN_FAILED', 'รหัสยืนยัน 2 ชั้นไม่ถูกต้อง (จาก ACE WORK)', client.ip, client.device);
      return { success: false, retry: true, message: otp.message };
    }
    return { success: true, status: 'OTP', otpToken: otpToken || aceSsoHold_('OTP', { admin: name }), message: otp.message };
  }
  if (!otp.enrolled && aceRead2faPolicy_().requireAll) return { success: false, message: 'ACE Portal บังคับใช้ 2FA กรุณาเข้าด้วยรหัสผ่านและตั้งค่า 2FA ก่อน' };
  if (otpToken) { aceSsoDrop_('OTP', otpToken); clearLoginFailures_('ADMIN', key); }
  var token = issueSession_('ADMIN', name, client.type, '', '', { device: client.device, ip: client.ip });
  writeLog_('ADMIN', name, 'LOGIN_SUCCESS', 'เข้าสู่ระบบจาก ACE WORK ATTENDANCE', client.ip, client.device);
  return { success: true, status: 'SIGNED_IN', type: 'admin', username: name, employeeId: '', sessionToken: token, expiresIn: sessionTtlSeconds_(client.type) };
}

function aceSsoClient_(ipAddress, deviceInfo, deviceType) { return { ip: cleanStr_(ipAddress), device: cleanStr_(deviceInfo), type: deviceType === 'mobile' ? 'mobile' : 'desktop' }; }

/** Public: called once when the page is opened with ?sso=… */
function signInWithWorkTicket(ticket, ipAddress, deviceInfo, deviceType) {
  try {
    var who = aceSsoReadTicket_(ticket);
    if (!who) return { success: false, message: 'ลิงก์จาก ACE WORK หมดอายุหรือถูกใช้ไปแล้ว กรุณากดเปิดใหม่ หรือเข้าสู่ระบบตามปกติ' };
    var ss = SpreadsheetApp.getActiveSpreadsheet(), client = aceSsoClient_(ipAddress, deviceInfo, deviceType);
    var isEmployee = who.sub.charAt(0) === 'E', link = aceSsoFindLink_(ss, who.sub), result = null;
    if (isEmployee) {
      result = aceSsoVjLogin_(ss, who.stageName, who.employeeId, client);
      if (!result && link && link.type === 'VJ') result = aceSsoVjLogin_(ss, link.account, link.employeeId, client);
    } else if (link && link.type === 'ADMIN') result = aceSsoAdminLogin_(ss, link.account, client);
    if (result) return result;
    return { success: true, status: 'LINK', type: isEmployee ? 'vj' : 'admin', workName: String(who.name || ''), linkToken: aceSsoHold_('LINK', { sub: who.sub, name: who.name }) };
  } catch (error) {
    aceLog_('Work SSO failed: ' + error);
    return { success: false, message: 'เข้าระบบจาก ACE WORK ไม่สำเร็จ กรุณาเข้าสู่ระบบตามปกติ' };
  }
}

/** Public: second step for an admin who has 2FA turned on. */
function finishWorkSignInOtp(otpToken, code, ipAddress, deviceInfo, deviceType) {
  try {
    var held = aceSsoHeld_('OTP', otpToken);
    if (!held) return { success: false, message: 'หมดเวลา กรุณาเปิดจาก ACE WORK ใหม่' };
    if (!cleanStr_(code)) return { success: false, retry: true, message: 'กรอกรหัสยืนยัน' };
    return aceSsoAdminLogin_(SpreadsheetApp.getActiveSpreadsheet(), held.admin, aceSsoClient_(ipAddress, deviceInfo, deviceType), otpToken, code) || { success: false, message: 'ไม่พบบัญชีนี้แล้ว' };
  } catch (error) {
    aceLog_('Work SSO OTP failed: ' + error);
    return { success: false, message: 'ยืนยันรหัสไม่สำเร็จ กรุณาลองใหม่' };
  }
}

/** Remembers the signed-in Portal account for the ACE WORK person, after they confirm on screen. */
function linkWorkAccount(linkToken, sessionToken, ipAddress) {
  try {
    var held = aceSsoHeld_('LINK', linkToken);
    if (!held) return { success: false, message: 'หมดเวลาเชื่อมบัญชี กรุณาเปิดจาก ACE WORK ใหม่' };
    var type = held.sub.charAt(0) === 'E' ? 'VJ' : 'ADMIN';
    var auth = requireSession_(sessionToken, type, ipAddress);
    if (!auth.success) return { success: false, message: type === 'VJ' ? 'บัญชีพนักงานเชื่อมได้กับบัญชี VJ เท่านั้น' : 'บัญชีผู้ดูแลเชื่อมได้กับบัญชี Admin เท่านั้น' };
    aceSsoSaveLink_(SpreadsheetApp.getActiveSpreadsheet(), held.sub, type, auth.session.userName, auth.session.employeeId, held.name);
    aceSsoDrop_('LINK', linkToken);
    writeLog_(type, auth.session.userName, 'SSO_LINKED', 'เชื่อมกับบัญชี ACE WORK: ' + held.name + ' (' + held.sub + ')', ipAddress, '-');
    return { success: true, message: 'เชื่อมบัญชีแล้ว ครั้งต่อไปเปิดจาก ACE WORK ได้เลย' };
  } catch (error) {
    aceLog_('Work SSO link failed: ' + error);
    return { success: false, message: 'เชื่อมบัญชีไม่สำเร็จ กรุณาลองใหม่' };
  }
}
