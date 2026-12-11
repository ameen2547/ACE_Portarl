// =====================================================================
// 🎲 คลัง user + สุ่มแจก user ประจำวันให้ VJ (วันละ 1 คน/VJ)
// - User_Pool: แอดมินกรอกเอง หรือกดนำเข้าจาก User_Mapping แล้วใส่เพศ (หญิง/ชาย)
// - กติกาเพศ: ทีมที่ชื่อมีตัวเลข = VJ ผู้หญิง ได้ user "หญิง" / ทีมตัวอักษรล้วน = VJ ผู้ชาย ได้ user "ชาย"
// - User_Assignments: ผลสุ่มรายวัน ไม่ให้ user ซ้ำกันในวันเดียว และเลี่ยงคนที่เคยแจกใน 7 วันล่าสุด
// - ไม่มีการดึงข้อมูลจาก TikTok หรือดักข้อมูลจากไลฟ์ ข้อมูลมาจากที่ทีมกรอกเท่านั้น
// =====================================================================
var ACE_POOL_SHEET_ = 'User_Pool';
var ACE_POOL_HEADERS_ = ['TikTok_ID', 'Name', 'Gender', 'Details', 'Source', 'Added_By', 'Added_At'];
var ACE_ASSIGN_SHEET_ = 'User_Assignments';
var ACE_ASSIGN_HEADERS_ = ['Date', 'VJ', 'Team', 'TikTok_ID', 'Name', 'Gender', 'Details'];
var ACE_POOL_GENDERS_ = ['หญิง', 'ชาย'];
var ACE_ASSIGN_AVOID_DAYS_ = 7;

function aceTodayKey_() { return Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd'); }
function aceTeamUserGender_(team) { return /\d/.test(String(team || '')) ? 'หญิง' : 'ชาย'; }
function acePoolId_(v) { return cleanStr_(v).replace(/^@/, '').toLowerCase(); }

function aceReadPool_(fresh) {
  var sheet = aceLcSheet_(ACE_POOL_SHEET_, ACE_POOL_HEADERS_, false);
  if (!sheet) return [];
  var v = fresh ? (sheet.getLastRow() > 0 ? sheet.getRange(1, 1, sheet.getLastRow(), ACE_POOL_HEADERS_.length).getValues() : [])
    : getCachedSheetValues_(sheet, 'userPool', ACE_POOL_HEADERS_.length, 120);
  return v.slice(1).filter(function(r) { return cleanStr_(r[0]); }).map(function(r) {
    return { platformId: cleanStr_(r[0]).replace(/^@/, ''), name: cleanStr_(r[1]), gender: cleanStr_(r[2]), details: cleanStr_(r[3]), source: cleanStr_(r[4]) };
  });
}

function aceReadAssignments_(fresh) {
  var sheet = aceLcSheet_(ACE_ASSIGN_SHEET_, ACE_ASSIGN_HEADERS_, false);
  if (!sheet) return [];
  var v = fresh ? (sheet.getLastRow() > 0 ? sheet.getRange(1, 1, sheet.getLastRow(), ACE_ASSIGN_HEADERS_.length).getValues() : [])
    : getCachedSheetValues_(sheet, 'userAssign', ACE_ASSIGN_HEADERS_.length, 120);
  return v.slice(1).map(function(r) {
    return { date: aceLcDate_(r[0]), vj: cleanStr_(r[1]), team: cleanStr_(r[2]), platformId: cleanStr_(r[3]), name: cleanStr_(r[4]), gender: cleanStr_(r[5]), details: cleanStr_(r[6]) };
  }).filter(function(a) { return a.date && a.vj; });
}

/** สุ่มแจก (pure, ทดสอบได้): คืนรายการ {vj, team, user} สำหรับ VJ ที่ยังไม่ได้ของวันนี้ */
function acePlanAssignments_(vjs, pool, recentIds, fanIdsByVj, rand) {
  rand = rand || Math.random;
  var used = Object.create(null), out = [];
  var byGender = {};
  ACE_POOL_GENDERS_.forEach(function(g) {
    var list = pool.filter(function(u) { return u.gender === g; });
    for (var i = list.length - 1; i > 0; i--) { var j = Math.floor(rand() * (i + 1)); var t = list[i]; list[i] = list[j]; list[j] = t; }
    byGender[g] = list;
  });
  var order = vjs.slice();
  for (var k = order.length - 1; k > 0; k--) { var m = Math.floor(rand() * (k + 1)); var s = order[k]; order[k] = order[m]; order[m] = s; }
  order.forEach(function(v) {
    var list = byGender[aceTeamUserGender_(v.team)] || [];
    var mine = fanIdsByVj[normalizeMappingVjOwner_(v.stageName)] || {};
    var pick = null;
    [true, false].some(function(avoidRecent) {
      pick = list.filter(function(u) { var id = acePoolId_(u.platformId); return !used[id] && !mine[id] && (!avoidRecent || !recentIds[id]); })[0] || null;
      return !!pick;
    });
    if (pick) { used[acePoolId_(pick.platformId)] = true; out.push({ vj: v.stageName, team: v.team, user: pick }); }
  });
  return out;
}

/** สร้างผลสุ่มของวันนี้ถ้ายังไม่มี (force = ลบของวันนี้แล้วสุ่มใหม่) */
function aceEnsureDailyAssignments_(force) {
  var today = aceTodayKey_();
  if (!force && aceReadAssignments_(false).some(function(a) { return a.date === today; })) return;
  var pool = aceReadPool_(false);
  if (!pool.length) return;
  var lock = aceTryScriptLock_(8000);
  if (!lock) return;
  try {
    var sheet = aceLcSheet_(ACE_ASSIGN_SHEET_, ACE_ASSIGN_HEADERS_, true);
    var all = aceReadAssignments_(true);
    if (!force && all.some(function(a) { return a.date === today; })) return;
    if (force) {
      for (var r = sheet.getLastRow(); r >= 2; r--) if (aceLcDate_(sheet.getRange(r, 1).getValue()) === today) sheet.deleteRow(r);
    }
    var since = Utilities.formatDate(new Date(Date.now() - ACE_ASSIGN_AVOID_DAYS_ * 86400000), 'Asia/Bangkok', 'yyyy-MM-dd');
    var recent = Object.create(null);
    all.forEach(function(a) { if (a.date >= since && a.date < today) recent[acePoolId_(a.platformId)] = true; });
    var fans = Object.create(null);
    aceReadFans_(true).forEach(function(f) { var k = normalizeMappingVjOwner_(f.owner); (fans[k] = fans[k] || {})[acePoolId_(f.platformId)] = true; });
    var plan = acePlanAssignments_(aceReadRoster_(), pool, recent, fans);
    if (plan.length) {
      sheet.getRange(sheet.getLastRow() + 1, 1, plan.length, ACE_ASSIGN_HEADERS_.length).setValues(plan.map(function(p) {
        return [today, p.vj, p.team, p.user.platformId, p.user.name, p.user.gender, p.user.details];
      }));
    }
    aceTouchSheet_(sheet);
  } finally { lock.releaseLock(); }
}

/** ข้อมูลหน้า "user ประจำวัน": VJ เห็นของตัวเอง แอดมินเห็นทั้งหมด (ตามทีม) + คลัง */
function getDailyUserAssignments(sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลด user ประจำวัน', function() {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    aceEnsureDailyAssignments_(false);
    var today = aceTodayKey_();
    var list = aceReadAssignments_(false).filter(function(a) { return a.date === today; });
    if (auth.type === 'VJ') list = list.filter(function(a) { return normalizeMappingVjOwner_(a.vj) === normalizeMappingVjOwner_(auth.session.userName); });
    else if (auth.policy) list = list.filter(function(a) { return adminTeamAllowed_(auth.policy, a.team); });
    var out = { success: true, date: today, isAdmin: auth.type === 'ADMIN', assignments: list };
    if (auth.type === 'ADMIN') {
      var pool = aceReadPool_(false);
      out.pool = pool;
      out.poolCounts = { 'หญิง': 0, 'ชาย': 0, none: 0 };
      pool.forEach(function(u) { if (out.poolCounts[u.gender] !== undefined) out.poolCounts[u.gender]++; else out.poolCounts.none++; });
    }
    return out;
  });
}

/** แอดมิน: SAVE (เพิ่ม/แก้ตาม TikTok ID), DELETE, IMPORT_MAPPING, REASSIGN */
function saveUserPool(action, payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บันทึกคลัง user', function() {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (auth.type !== 'ADMIN') return { success: false, message: 'เฉพาะแอดมินเท่านั้น' };
    action = cleanStr_(action).toUpperCase(); payload = payload || {};
    var user = auth.session.userName, now = aceLcNow_();
    if (action === 'REASSIGN') {
      aceEnsureDailyAssignments_(true);
      writeLog_('ADMIN', user, 'USER_POOL_REASSIGN', aceTodayKey_(), ipAddress, deviceInfo);
      return { success: true, message: 'สุ่มแจกใหม่แล้ว' };
    }
    if (['SAVE', 'DELETE', 'IMPORT_MAPPING'].indexOf(action) < 0) return { success: false, message: 'คำสั่งไม่ถูกต้อง' };
    var pid = cleanStr_(payload.platformId).replace(/^@/, '');
    if (action !== 'IMPORT_MAPPING' && !pid) return { success: false, message: 'ใส่ TikTok ID' };
    var gender = cleanStr_(payload.gender);
    if (action === 'SAVE' && gender && ACE_POOL_GENDERS_.indexOf(gender) < 0) return { success: false, message: 'เพศต้องเป็น หญิง หรือ ชาย' };
    var lock = aceTryScriptLock_(8000);
    if (!lock) return { success: false, code: 'BUSY', message: ACE_BUSY_MESSAGE_ };
    var added = 0;
    try {
      var sheet = aceLcSheet_(ACE_POOL_SHEET_, ACE_POOL_HEADERS_, true);
      var rows = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, ACE_POOL_HEADERS_.length).getValues() : [];
      var index = Object.create(null);
      rows.forEach(function(r, i) { index[acePoolId_(r[0])] = i; });
      if (action === 'IMPORT_MAPPING') {
        var map = getCachedSheetValues_(getOrCreateUserMappingSheet_(), 'liveFanSuggest', 10, 300);
        var fresh = [];
        map.slice(1).forEach(function(r) {
          var id = cleanStr_(r[0]).replace(/^@/, '');
          if (!id || index[id.toLowerCase()] !== undefined) return;
          index[id.toLowerCase()] = -1;
          fresh.push([id, cleanStr_(r[1]), '', 'เคยส่งเหรียญให้ ' + cleanStr_(r[3]) + ' · เดือนนี้ ' + cleanStr_(r[6]) + ' เหรียญ', 'User Mapping', user, now]);
        });
        if (fresh.length) sheet.getRange(sheet.getLastRow() + 1, 1, fresh.length, ACE_POOL_HEADERS_.length).setValues(fresh);
        added = fresh.length;
      } else {
        var idx = index[pid.toLowerCase()];
        if (action === 'DELETE') { if (idx === undefined) return { success: false, message: 'ไม่พบ user นี้' }; sheet.deleteRow(idx + 2); }
        else {
          var old = idx !== undefined ? rows[idx] : null;
          var row = [pid, aceLcClip_(payload.name, 80), gender, aceLcClip_(payload.details, 500), old ? cleanStr_(old[4]) : 'กรอกเอง', user, now];
          if (old) sheet.getRange(idx + 2, 1, 1, row.length).setValues([row]); else sheet.appendRow(row);
        }
      }
      aceTouchSheet_(sheet);
    } finally { lock.releaseLock(); }
    writeLog_('ADMIN', user, 'USER_POOL_' + action, pid || (added + ' คน'), ipAddress, deviceInfo);
    return { success: true, message: action === 'IMPORT_MAPPING' ? 'นำเข้า ' + added + ' คน (ใส่เพศก่อน ระบบถึงจะสุ่มแจกได้)' : action === 'DELETE' ? 'ลบแล้ว' : 'บันทึกแล้ว' };
  });
}
