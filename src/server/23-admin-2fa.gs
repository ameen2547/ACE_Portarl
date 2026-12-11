// =====================================================================
// 🔐 ยืนยันตัวตน 2 ชั้น (2FA) สำหรับแอดมิน
// - ใช้รหัส 6 หลักจากแอป Authenticator (Google Authenticator, Microsoft Authenticator ฯลฯ) มาตรฐาน TOTP
// - เปิดเองได้ในหน้า "จัดการบัญชี" ของแอดมิน + ได้รหัสสำรอง 8 ชุด (ใช้ได้ครั้งเดียว)
// - เก็บ secret ใน Script Properties (ไม่อยู่ในชีต) / Super Admin รีเซ็ต 2FA ให้แอดมินคนอื่นได้
// - Super Admin บังคับให้แอดมินทุกคนต้องเปิด 2FA ได้ (คนที่ยังไม่เปิดจะถูกพาไปตั้งค่าหลังเข้าสู่ระบบ)
// =====================================================================
var ACE_2FA_PROPERTY_PREFIX_ = 'ACE_2FA_V1_';
var ACE_2FA_POLICY_PROPERTY_ = 'ACE_2FA_POLICY_V1';
var ACE_2FA_ISSUER_ = 'ACE Portal';
var ACE_2FA_STEP_SECONDS_ = 30;
var ACE_2FA_BACKUP_COUNT_ = 8;
var ACE_2FA_SETUP_TTL_ = 600;
var ACE_BASE32_ALPHABET_ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

// ---------- TOTP (RFC 6238) ----------
function aceBase32Encode_(bytes) {
  var out = '', bits = 0, value = 0;
  for (var i = 0; i < bytes.length; i++) {
    value = (value << 8) | (bytes[i] & 255); bits += 8;
    while (bits >= 5) { out += ACE_BASE32_ALPHABET_[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ACE_BASE32_ALPHABET_[(value << (5 - bits)) & 31];
  return out;
}

function aceBase32Decode_(text) {
  var clean = String(text || '').toUpperCase().replace(/[^A-Z2-7]/g, ''), out = [], bits = 0, value = 0;
  for (var i = 0; i < clean.length; i++) {
    value = (value << 5) | ACE_BASE32_ALPHABET_.indexOf(clean[i]); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return out;
}

/** รหัส 6 หลักของช่วงเวลา counter; hmacSha1(msgBytes, keyBytes) คืน byte array (แยกออกมาเพื่อทดสอบ) */
function aceTotpCode_(secretBase32, counter, hmacSha1) {
  var msg = [0, 0, 0, 0, 0, 0, 0, 0], c = counter;
  for (var i = 7; i >= 0; i--) { msg[i] = c % 256; c = Math.floor(c / 256); }
  var h = hmacSha1(msg, aceBase32Decode_(secretBase32)).map(function(b) { return b & 255; });
  var o = h[h.length - 1] & 15;
  var bin = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return ('000000' + (bin % 1000000)).slice(-6);
}

function aceHmacSha1_(msg, key) {
  var toSigned = function(arr) { return arr.map(function(b) { return b > 127 ? b - 256 : b; }); };
  return Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_1, toSigned(msg), toSigned(key));
}

/** ตรวจรหัส (ยอมให้เวลาเครื่องคลาดได้ ±1 ช่วง) คืนเลขช่วงที่ตรง หรือ -1; ห้ามใช้ช่วงที่ <= lastStep ซ้ำ */
function aceVerifyTotp_(secret, code, nowMs, lastStep, hmacSha1) {
  code = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return -1;
  var step = Math.floor(nowMs / 1000 / ACE_2FA_STEP_SECONDS_);
  for (var d = -1; d <= 1; d++) {
    var s = step + d;
    if (lastStep && s <= lastStep) continue;
    if (aceTotpCode_(secret, s, hmacSha1 || aceHmacSha1_) === code) return s;
  }
  return -1;
}

// ---------- ที่เก็บข้อมูล ----------
function ace2faKey_(adminName) { return ACE_2FA_PROPERTY_PREFIX_ + aceSha256Hex_('2FA|' + cleanStr_(adminName).toLowerCase()).slice(0, 32); }

function aceRead2fa_(adminName) {
  try { var v = JSON.parse(aceScriptProps_().getProperty(ace2faKey_(adminName)) || 'null'); return v && v.secret ? v : null; } catch (ignore) { return null; }
}
function aceWrite2fa_(adminName, record) {
  if (record) aceScriptProps_().setProperty(ace2faKey_(adminName), JSON.stringify(record));
  else aceScriptProps_().deleteProperty(ace2faKey_(adminName));
}
function aceRead2faPolicy_() {
  try { var p = JSON.parse(aceScriptProps_().getProperty(ACE_2FA_POLICY_PROPERTY_) || '{}'); return { requireAll: p.requireAll === true }; } catch (ignore) { return { requireAll: false }; }
}

function aceNewSecret_() {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_1, Utilities.getUuid() + '|' + Utilities.getUuid() + '|' + Date.now());
  return aceBase32Encode_(digest.map(function(b) { return b & 255; }));
}

function aceNewBackupCodes_() {
  var codes = [];
  while (codes.length < ACE_2FA_BACKUP_COUNT_) {
    var hex = Utilities.getUuid().replace(/-/g, '');
    var digits = String(parseInt(hex.slice(0, 12), 16)).slice(-8);
    if (digits.length === 8 && codes.indexOf(digits) < 0) codes.push(digits.slice(0, 4) + '-' + digits.slice(4));
  }
  return codes;
}
function aceBackupHash_(code) { return aceSha256Hex_('2FA-BACKUP|' + String(code || '').replace(/[^0-9]/g, '')); }

/**
 * ตรวจรหัสตอนเข้าสู่ระบบ (เรียกจาก getAdminDashboardData หลังตรวจ PIN ผ่าน)
 * คืน { ok:true } หรือ { ok:false, code:'OTP_REQUIRED'|'OTP_INVALID', message }
 */
function aceCheckAdminLoginOtp_(adminName, otpCode) {
  var rec = aceRead2fa_(adminName);
  if (!rec || !rec.enabled) return { ok: true, enrolled: false };
  var code = cleanStr_(otpCode);
  if (!code) return { ok: false, code: 'OTP_REQUIRED', message: 'กรอกรหัส 6 หลักจากแอป Authenticator' };
  var step = aceVerifyTotp_(rec.secret, code, Date.now(), Number(rec.lastStep) || 0);
  if (step > 0) { rec.lastStep = step; aceWrite2fa_(adminName, rec); return { ok: true, enrolled: true }; }
  var hash = aceBackupHash_(code), idx = (rec.backup || []).indexOf(hash);
  if (/^\d{4}-?\d{4}$/.test(code) && idx >= 0) {
    rec.backup.splice(idx, 1); aceWrite2fa_(adminName, rec);
    writeLog_('ADMIN', adminName, '2FA_BACKUP_CODE_USED', 'ใช้รหัสสำรองเข้าสู่ระบบ เหลือ ' + rec.backup.length + ' ชุด', '-', '-');
    return { ok: true, enrolled: true, usedBackup: true };
  }
  return { ok: false, code: 'OTP_INVALID', message: 'รหัสยืนยันไม่ถูกต้องหรือหมดเวลา กรุณาลองใหม่' };
}

function aceAdminAuth2fa_(sessionToken, ipAddress) {
  var auth = requireSession_(sessionToken, 'ADMIN', ipAddress);
  if (!auth.success) return auth;
  return auth;
}

function aceAdmin2faStatus_(adminName) {
  var rec = aceRead2fa_(adminName), policy = aceRead2faPolicy_();
  return { success: true, enabled: !!(rec && rec.enabled), enabledAt: rec ? rec.enabledAt || '' : '', backupLeft: rec && rec.backup ? rec.backup.length : 0, requireAll: policy.requireAll, isSuperAdmin: getAdminSecurityContext_(adminName).role === 'SUPER_ADMIN' };
}

function getMy2faStatus(sessionToken, ipAddress) {
  var auth = aceAdminAuth2fa_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  return aceAdmin2faStatus_(auth.session.userName);
}

/** เริ่มตั้งค่า: สร้าง secret ชั่วคราว (10 นาที) ให้สแกน QR */
function start2faSetup(sessionToken, ipAddress) {
  var auth = aceAdminAuth2fa_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var name = auth.session.userName;
  var secret = aceNewSecret_();
  CacheService.getScriptCache().put(ace2faKey_(name) + '_SETUP', secret, ACE_2FA_SETUP_TTL_);
  var label = encodeURIComponent(ACE_2FA_ISSUER_ + ':' + name);
  var uri = 'otpauth://totp/' + label + '?secret=' + secret + '&issuer=' + encodeURIComponent(ACE_2FA_ISSUER_) + '&algorithm=SHA1&digits=6&period=30';
  return { success: true, secret: secret.replace(/(.{4})/g, '$1 ').trim(), uri: uri, expiresInMinutes: ACE_2FA_SETUP_TTL_ / 60 };
}

function confirm2faSetup(code, sessionToken, ipAddress, deviceInfo) {
  var auth = aceAdminAuth2fa_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var name = auth.session.userName;
  var cache = CacheService.getScriptCache();
  var secret = cache.get(ace2faKey_(name) + '_SETUP');
  if (!secret) return { success: false, message: 'หมดเวลาตั้งค่า กรุณากด "เริ่มตั้งค่า" ใหม่' };
  var step = aceVerifyTotp_(secret, code, Date.now(), 0);
  if (step < 0) return { success: false, message: 'รหัสไม่ถูกต้อง ตรวจว่าเวลาในมือถือตรง แล้วลองรหัสล่าสุดอีกครั้ง' };
  var codes = aceNewBackupCodes_();
  aceWrite2fa_(name, { secret: secret, enabled: true, enabledAt: Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm'), lastStep: step, backup: codes.map(aceBackupHash_) });
  cache.remove(ace2faKey_(name) + '_SETUP');
  writeLog_('ADMIN', name, '2FA_ENABLED', 'เปิดยืนยันตัวตน 2 ชั้น', ipAddress, deviceInfo);
  var res = aceAdmin2faStatus_(name);
  res.backupCodes = codes;
  res.message = 'เปิดยืนยันตัวตน 2 ชั้นแล้ว เก็บรหัสสำรองไว้ในที่ปลอดภัย';
  return res;
}

function aceRequireCurrentOtp_(name, code) {
  var rec = aceRead2fa_(name);
  if (!rec || !rec.enabled) return { ok: false, message: 'ยังไม่ได้เปิด 2FA' };
  var check = aceCheckAdminLoginOtp_(name, code);
  return check.ok ? { ok: true } : { ok: false, message: check.message };
}

function disable2fa(code, sessionToken, ipAddress, deviceInfo) {
  var auth = aceAdminAuth2fa_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var name = auth.session.userName;
  if (aceRead2faPolicy_().requireAll) return { success: false, message: 'ระบบบังคับให้แอดมินทุกคนใช้ 2FA ปิดเองไม่ได้ (ให้ Super Admin ปิดการบังคับก่อน)' };
  var check = aceRequireCurrentOtp_(name, code);
  if (!check.ok) return { success: false, message: check.message };
  aceWrite2fa_(name, null);
  writeLog_('ADMIN', name, '2FA_DISABLED', 'ปิดยืนยันตัวตน 2 ชั้น', ipAddress, deviceInfo);
  var res = aceAdmin2faStatus_(name); res.message = 'ปิด 2FA แล้ว'; return res;
}

function regenerate2faBackupCodes(code, sessionToken, ipAddress, deviceInfo) {
  var auth = aceAdminAuth2fa_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var name = auth.session.userName;
  var check = aceRequireCurrentOtp_(name, code);
  if (!check.ok) return { success: false, message: check.message };
  var rec = aceRead2fa_(name), codes = aceNewBackupCodes_();
  rec.backup = codes.map(aceBackupHash_);
  aceWrite2fa_(name, rec);
  writeLog_('ADMIN', name, '2FA_BACKUP_CODES_CHANGED', 'สร้างรหัสสำรองชุดใหม่', ipAddress, deviceInfo);
  var res = aceAdmin2faStatus_(name); res.backupCodes = codes; res.message = 'สร้างรหัสสำรองชุดใหม่แล้ว (ชุดเดิมใช้ไม่ได้)'; return res;
}

// ---------- Super Admin ----------
function aceAdminNames_() {
  var sheet = aceSheetByName_(SpreadsheetApp.getActiveSpreadsheet(), 'Admins');
  if (!sheet || sheet.getLastRow() < 2) return [];
  var values = sheet.getDataRange().getDisplayValues(), head = values[0].map(function(h) { return cleanStr_(h).toUpperCase(); });
  var idx = 0;
  head.forEach(function(h, i) { if (['NAME', 'ADMIN NAME', 'ADMIN', 'USERNAME', 'ชื่อ'].indexOf(h) >= 0) idx = i; });
  return values.slice(1).map(function(r) { return cleanStr_(r[idx]); }).filter(String);
}

function get2faOverviewForAdmin(sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var list = aceAdminNames_().map(function(n) { var r = aceRead2fa_(n); return { name: n, enabled: !!(r && r.enabled), enabledAt: r ? r.enabledAt || '' : '', backupLeft: r && r.backup ? r.backup.length : 0 }; });
  return { success: true, admins: list, requireAll: aceRead2faPolicy_().requireAll };
}

function reset2faForAdmin(adminName, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var name = cleanStr_(adminName);
  if (!name || aceAdminNames_().map(function(n) { return n.toLowerCase(); }).indexOf(name.toLowerCase()) < 0) return { success: false, message: 'ไม่พบบัญชีแอดมินนี้' };
  aceWrite2fa_(name, null);
  writeLog_('ADMIN', auth.session.userName, '2FA_RESET', 'รีเซ็ต 2FA ของ ' + name, ipAddress, deviceInfo);
  var res = get2faOverviewForAdmin(sessionToken, ipAddress); res.message = 'รีเซ็ต 2FA ของ ' + name + ' แล้ว (ให้เจ้าของบัญชีตั้งค่าใหม่)'; return res;
}

function set2faPolicyForAdmin(requireAll, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  if (requireAll === true) {
    var me = aceRead2fa_(auth.session.userName);
    if (!me || !me.enabled) return { success: false, message: 'เปิด 2FA ของบัญชีตัวเองก่อน แล้วจึงบังคับใช้กับทุกคน' };
  }
  aceScriptProps_().setProperty(ACE_2FA_POLICY_PROPERTY_, JSON.stringify({ requireAll: requireAll === true }));
  writeLog_('ADMIN', auth.session.userName, requireAll === true ? '2FA_POLICY_ENABLED' : '2FA_POLICY_DISABLED', requireAll === true ? 'บังคับแอดมินทุกคนใช้ 2FA' : 'ยกเลิกการบังคับ 2FA', ipAddress, deviceInfo);
  var res = get2faOverviewForAdmin(sessionToken, ipAddress); res.message = requireAll === true ? 'บังคับใช้ 2FA กับแอดมินทุกคนแล้ว' : 'ยกเลิกการบังคับแล้ว'; return res;
}
