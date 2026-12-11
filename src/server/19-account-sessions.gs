// =====================================================================
// 🔐 จัดการบัญชี: อุปกรณ์ที่เข้าสู่ระบบอยู่
// - ทุกครั้งที่เข้าสู่ระบบ จดอุปกรณ์ / IP / เวลาเข้าสู่ระบบ ไว้ในรายการของผู้ใช้คนนั้น (CacheService)
// - ผู้ใช้เห็นรายการอุปกรณ์ของตัวเอง เวลาใช้งานล่าสุด และออกจากระบบเครื่องอื่นได้
// - Super Admin / แอดมินที่มีสิทธิ์ "ล็อก ID / IP" ดูและบังคับออกจากระบบของผู้ใช้อื่นได้ (ตามทีมที่ดูแล)
// - ไม่ส่งโทเคนจริงให้หน้าเว็บ: ใช้รหัสอ้างอิง (SHA-256 16 ตัวแรก) แทน
// =====================================================================
var ACE_SESSION_INDEX_PREFIX_ = 'ACE_SESS_IDX_';
var ACE_SESSION_INDEX_MAX_ = 20;
var ACE_SESSION_INDEX_TTL_ = 21600; // สูงสุดที่ CacheService เก็บได้ (6 ชม.) เท่ากับอายุเซสชันสูงสุด

function aceSessionIndexKey_(userType, userName) {
  return ACE_SESSION_INDEX_PREFIX_ + aceSha256Hex_('SESS|' + cleanStr_(userType).toUpperCase() + '|' + cleanStr_(userName).toLowerCase()).slice(0, 40);
}
function aceSessionRef_(token) { return aceSha256Hex_('REF|' + cleanStr_(token)).slice(0, 16); }

function aceReadSessionIndex_(key) {
  try { var raw = CacheService.getScriptCache().get(key); var list = raw ? JSON.parse(raw) : []; return Array.isArray(list) ? list : []; } catch (err) { return []; }
}

/** เพิ่มเซสชันใหม่เข้ารายการของผู้ใช้ และตัดรายการที่หมดอายุแล้วออก */
function aceRegisterSession_(token, session) {
  var key = aceSessionIndexKey_(session.userType, session.userName);
  var lock = LockService.getScriptLock();
  var locked = false;
  try { locked = lock.tryLock(2000); } catch (ignore) {}
  try {
    var list = aceReadSessionIndex_(key).filter(function(t) { return t && t !== token; });
    var alive = list.length ? CacheService.getScriptCache().getAll(list.map(function(t) { return 'ACE_SESSION_' + t; })) : {};
    list = list.filter(function(t) { return alive['ACE_SESSION_' + t]; });
    list.push(token);
    if (list.length > ACE_SESSION_INDEX_MAX_) list = list.slice(list.length - ACE_SESSION_INDEX_MAX_);
    CacheService.getScriptCache().put(key, JSON.stringify(list), ACE_SESSION_INDEX_TTL_);
  } finally { if (locked) lock.releaseLock(); }
}

/** รายการเซสชันที่ยังใช้งานได้ของผู้ใช้ (ใหม่สุดก่อน) */
function aceListSessions_(userType, userName, currentToken) {
  var cache = CacheService.getScriptCache();
  var tokens = aceReadSessionIndex_(aceSessionIndexKey_(userType, userName));
  if (!tokens.length) return [];
  var raw = cache.getAll(tokens.map(function(t) { return 'ACE_SESSION_' + t; }));
  var now = Date.now();
  var out = [];
  tokens.forEach(function(t) {
    var text = raw['ACE_SESSION_' + t];
    if (!text) return;
    var s; try { s = JSON.parse(text); } catch (err) { return; }
    if (!s || cleanStr_(s.userName).toLowerCase() !== cleanStr_(userName).toLowerCase()) return;
    var ttl = sessionTtlSeconds_(s.deviceType) * 1000;
    var last = Number(s.lastActivityAt || s.issuedAt) || 0;
    if (!last || now - last >= ttl) return;
    out.push({
      id: aceSessionRef_(t), current: t === currentToken, device: s.device || (s.deviceType === 'mobile' ? 'มือถือ' : 'คอมพิวเตอร์'),
      deviceType: s.deviceType || 'desktop', ip: s.lastIp || s.ip || '', signInIp: s.ip || '',
      signedInAt: s.issuedAt ? Utilities.formatDate(new Date(s.issuedAt), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm') : '',
      lastActiveAt: Utilities.formatDate(new Date(last), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm'),
      expiresInMinutes: Math.max(1, Math.round((ttl - (now - last)) / 60000)), _t: t
    });
  });
  out.sort(function(a, b) { return (b.current ? 1 : 0) - (a.current ? 1 : 0) || b.lastActiveAt.localeCompare(a.lastActiveAt); });
  return out;
}

function aceStripSessionTokens_(list) {
  return list.map(function(s) { var copy = {}; Object.keys(s).forEach(function(k) { if (k !== '_t') copy[k] = s[k]; }); return copy; });
}

/** ปิดเซสชันตามรหัสอ้างอิง ('ALL' = ทั้งหมด, 'OTHERS' = ทั้งหมดยกเว้น keepToken) คืนจำนวนที่ปิด */
function aceRevokeSessions_(userType, userName, ref, keepToken) {
  var list = aceListSessions_(userType, userName, keepToken);
  var cache = CacheService.getScriptCache();
  var targets = list.filter(function(s) {
    if (ref === 'ALL') return true;
    if (ref === 'OTHERS') return s._t !== keepToken;
    return s.id === ref;
  });
  if (!targets.length) return 0;
  cache.removeAll(targets.map(function(s) { return 'ACE_SESSION_' + s._t; }));
  var key = aceSessionIndexKey_(userType, userName);
  var gone = targets.map(function(s) { return s._t; });
  var lock = LockService.getScriptLock(), locked = false;
  try { locked = lock.tryLock(2000); } catch (ignore) {}
  try { cache.put(key, JSON.stringify(aceReadSessionIndex_(key).filter(function(t) { return gone.indexOf(t) < 0; })), ACE_SESSION_INDEX_TTL_); } finally { if (locked) lock.releaseLock(); }
  return targets.length;
}

// ---------- ผู้ใช้จัดการของตัวเอง ----------
function getMySessions(sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดรายการอุปกรณ์', function() {
    var auth = requireSession_(sessionToken, null, ipAddress);
    if (!auth.success) return auth;
    var s = auth.session;
    return {
      success: true, userType: s.userType, userName: s.userName,
      sessions: aceStripSessionTokens_(aceListSessions_(s.userType, s.userName, cleanStr_(sessionToken))),
      policy: getSessionPolicy_()
    };
  });
}

function signOutMySession(sessionRef, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('ออกจากระบบอุปกรณ์', function() {
    var auth = requireSession_(sessionToken, null, ipAddress);
    if (!auth.success) return auth;
    var ref = cleanStr_(sessionRef);
    if (!/^([a-f0-9]{16}|OTHERS)$/.test(ref)) return { success: false, message: 'ไม่พบอุปกรณ์นี้' };
    var s = auth.session, token = cleanStr_(sessionToken);
    if (ref === aceSessionRef_(token)) return { success: false, message: 'อุปกรณ์นี้คือเครื่องที่ใช้อยู่ ใช้ปุ่มออกจากระบบตามปกติแทน' };
    var count = aceRevokeSessions_(s.userType, s.userName, ref, token);
    writeLog_(s.userType, s.userName, 'SESSION_SIGNED_OUT', (ref === 'OTHERS' ? 'ออกจากระบบอุปกรณ์อื่นทั้งหมด ' : 'ออกจากระบบอุปกรณ์ ') + count + ' เครื่อง', ipAddress, deviceInfo);
    var result = getMySessions(sessionToken, ipAddress);
    result.message = count ? 'ออกจากระบบ ' + count + ' อุปกรณ์แล้ว' : 'อุปกรณ์นั้นออกจากระบบไปแล้ว';
    return result;
  });
}

// ---------- แอดมินจัดการของผู้ใช้อื่น ----------
function aceSessionAdminAuth_(sessionToken, ipAddress, userType, userName) {
  var auth = requireAdminView_(sessionToken, ipAddress, 'accessControl');
  if (!auth.success) return auth;
  var type = cleanStr_(userType).toUpperCase(), name = cleanStr_(userName);
  if (['VJ', 'ADMIN'].indexOf(type) < 0 || !name) return { success: false, message: 'เลือกประเภทบัญชีและชื่อผู้ใช้' };
  if (type === 'ADMIN' && !auth.isSuperAdmin) return { success: false, message: 'ดู/ปิดเซสชันของแอดมินได้เฉพาะ Super Admin' };
  if (type === 'VJ' && auth.policy && auth.policy.custom) {
    var vj = aceReadRoster_().filter(function(p) { return normalizeMappingVjOwner_(p.stageName) === normalizeMappingVjOwner_(name); })[0];
    if (!vj || !adminTeamAllowed_(auth.policy, vj.team)) return { success: false, message: 'บัญชีนี้ไม่ได้อยู่ในทีมที่คุณดูแล' };
  }
  auth.targetType = type; auth.targetName = name;
  return auth;
}

function getUserSessionsForAdmin(userType, userName, sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดเซสชันของผู้ใช้', function() {
    var auth = aceSessionAdminAuth_(sessionToken, ipAddress, userType, userName);
    if (!auth.success) return auth;
    return { success: true, userType: auth.targetType, userName: auth.targetName, sessions: aceStripSessionTokens_(aceListSessions_(auth.targetType, auth.targetName, cleanStr_(sessionToken))) };
  });
}

function revokeUserSessionsForAdmin(userType, userName, sessionRef, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บังคับออกจากระบบ', function() {
    var auth = aceSessionAdminAuth_(sessionToken, ipAddress, userType, userName);
    if (!auth.success) return auth;
    var ref = cleanStr_(sessionRef);
    if (!/^([a-f0-9]{16}|ALL)$/.test(ref)) return { success: false, message: 'ไม่พบเซสชันนี้' };
    var count = aceRevokeSessions_(auth.targetType, auth.targetName, ref, cleanStr_(sessionToken));
    writeLog_('ADMIN', auth.session.userName, 'SESSION_REVOKED', 'บังคับออกจากระบบ ' + auth.targetType + ' ' + auth.targetName + ' จำนวน ' + count + ' อุปกรณ์', ipAddress, deviceInfo);
    var result = getUserSessionsForAdmin(userType, userName, sessionToken, ipAddress);
    result.message = count ? 'บังคับออกจากระบบ ' + count + ' อุปกรณ์แล้ว' : 'ไม่มีอุปกรณ์ที่ต้องปิด';
    return result;
  });
}
