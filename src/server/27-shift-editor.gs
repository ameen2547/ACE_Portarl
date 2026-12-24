// =====================================================================
// 🗓️ ตารางงาน VJ: แอดมินจัดกะในหน้าเว็บได้เลย (ไม่ต้องเปิดชีต)
// - เลือก VJ ได้หลายคน + ช่วงวันที่ + วันในสัปดาห์ แล้วตั้งกะ (เช่น 18:00-22:00) หรือ OFF = วันหยุด
// - "ล้าง" = ลบการแก้ไขรายวัน กลับไปใช้กะปกติจากชีตรายชื่อ
// - เขียนลงชีต Shift_Calendar เดิม (Date | Stage_Name | Shift | Note) ทับรายการเดิมของคน+วันเดียวกัน
// - แอดมินที่ดูแลบางทีม แก้ได้เฉพาะ VJ ในทีมของตัวเอง
// =====================================================================
var ACE_SHIFT_EDIT_MAX_DAYS_ = 62;
var ACE_SHIFT_EDIT_MAX_PEOPLE_ = 150;

function aceShiftDateRange_(start, end, weekdays) {
  var out = [], cursor = start, guard = 0;
  var allow = (weekdays && weekdays.length) ? weekdays.map(Number) : null;
  while (cursor && cursor <= end && guard++ < ACE_SHIFT_EDIT_MAX_DAYS_ + 1) {
    var p = cursor.split('-');
    var wd = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])).getDay();
    if (!allow || allow.indexOf(wd) >= 0) out.push(cursor);
    cursor = aceAddDays_(cursor, 1);
  }
  return out;
}

/** ตรวจข้อมูล (แยกออกมาเพื่อทดสอบ) คืนข้อความผิดพลาด หรือ '' */
function aceValidateShiftEdit_(payload) {
  if (!payload || typeof payload !== 'object') return 'ข้อมูลไม่ครบ';
  var mode = cleanStr_(payload.mode).toUpperCase() || 'SET';
  if (mode !== 'SET' && mode !== 'CLEAR') return 'รูปแบบคำสั่งไม่ถูกต้อง';
  var names = Array.isArray(payload.stageNames) ? payload.stageNames.map(cleanStr_).filter(Boolean) : [];
  if (!names.length) return 'เลือก VJ อย่างน้อย 1 คน';
  if (names.length > ACE_SHIFT_EDIT_MAX_PEOPLE_) return 'เลือกได้ครั้งละไม่เกิน ' + ACE_SHIFT_EDIT_MAX_PEOPLE_ + ' คน';
  var start = cleanStr_(payload.startDate), end = cleanStr_(payload.endDate || payload.startDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return 'เลือกวันที่ให้ถูกต้อง';
  if (end < start) return 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม';
  if (aceShiftDateRange_(start, end, null).length > ACE_SHIFT_EDIT_MAX_DAYS_) return 'ตั้งได้ครั้งละไม่เกิน ' + ACE_SHIFT_EDIT_MAX_DAYS_ + ' วัน';
  if (!aceShiftDateRange_(start, end, payload.weekdays).length) return 'ไม่มีวันที่ตรงกับวันในสัปดาห์ที่เลือก';
  if (mode === 'SET') {
    var shift = cleanStr_(payload.shift);
    if (!shift) return 'กรอกกะ (เช่น 18:00-22:00) หรือเลือกวันหยุด';
    if (shift.length > 40) return 'ชื่อกะยาวเกิน 40 ตัวอักษร';
    if (/^[=+@]/.test(shift) || /^[=+@-]/.test(cleanStr_(payload.note))) return 'ห้ามขึ้นต้นด้วย = + - @';
    if (cleanStr_(payload.note).length > 80) return 'หมายเหตุยาวเกิน 80 ตัวอักษร';
  }
  return '';
}

/**
 * รวมการแก้ไขเข้ากับแถวเดิมในชีต (แยกออกมาเพื่อทดสอบ)
 * rows = [[date, name, shift, note], ...] (ไม่มีหัวตาราง) คืนแถวใหม่ทั้งหมด + จำนวนที่เปลี่ยน
 */
function aceApplyShiftEdits_(rows, names, dates, mode, shift, note) {
  var targets = Object.create(null);
  names.forEach(function(n) { dates.forEach(function(d) { targets[d + '|' + normalizeMappingVjOwner_(n)] = 1; }); });
  var removed = 0;
  var kept = (rows || []).filter(function(row) {
    var d = row[0] instanceof Date ? Utilities.formatDate(row[0], 'Asia/Bangkok', 'yyyy-MM-dd') : cleanStr_(row[0]).replace(/^'/, '').slice(0, 10);
    var hit = targets[d + '|' + normalizeMappingVjOwner_(row[1])];
    if (hit) removed++;
    return !hit && cleanStr_(row[1]);
  });
  var added = [];
  if (mode === 'SET') {
    var text = aceIsOffShift_(shift) ? 'OFF' : cleanStr_(shift);
    dates.forEach(function(d) { names.forEach(function(n) { added.push(["'" + d, n, text, cleanStr_(note)]); }); });
  }
  return { rows: kept.concat(added), removed: removed, added: added.length };
}

function saveShiftSchedule(payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บันทึกตารางงาน', function() {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (auth.type !== 'ADMIN') return { success: false, message: 'เฉพาะแอดมินเท่านั้นที่จัดตารางงานได้' };
    var error = aceValidateShiftEdit_(payload);
    if (error) return { success: false, message: error };
    var mode = cleanStr_(payload.mode).toUpperCase() || 'SET';
    var roster = Object.create(null);
    aceReadRoster_().forEach(function(p) { roster[normalizeMappingVjOwner_(p.stageName)] = p; });
    var names = [], seen = Object.create(null);
    for (var i = 0; i < payload.stageNames.length; i++) {
      var key = normalizeMappingVjOwner_(payload.stageNames[i]);
      var p = roster[key];
      if (!p) return { success: false, message: 'ไม่พบ VJ: ' + cleanStr_(payload.stageNames[i]) };
      if (auth.policy && auth.policy.custom && !adminTeamAllowed_(auth.policy, p.team)) return { success: false, message: 'บัญชีนี้ไม่มีสิทธิ์จัดตารางของทีม ' + p.team };
      if (!seen[key]) { seen[key] = 1; names.push(p.stageName); }
    }
    var dates = aceShiftDateRange_(cleanStr_(payload.startDate), cleanStr_(payload.endDate || payload.startDate), payload.weekdays);
    var lock = aceTryScriptLock_(10000);
    if (!lock) return { success: false, code: 'BUSY', message: ACE_BUSY_MESSAGE_ };
    var result;
    try {
      var sheet = aceGetShiftSheet_(true);
      var last = sheet.getLastRow();
      var rows = last > 1 ? sheet.getRange(2, 1, last - 1, 4).getValues() : [];
      result = aceApplyShiftEdits_(rows, names, dates, mode, payload.shift, payload.note);
      if (last > 1) sheet.getRange(2, 1, last - 1, 4).clearContent();
      if (result.rows.length) sheet.getRange(2, 1, result.rows.length, 4).setValues(result.rows);
      aceTouchSheet_(sheet);
    } finally { lock.releaseLock(); }
    try { aceLineFromShiftEdit_(names, dates, mode, payload.shift, payload.note); } catch (lineErr) { aceCaptureServerError_(lineErr); }
    var summary = names.length + ' คน × ' + dates.length + ' วัน (' + dates[0] + (dates.length > 1 ? ' ถึง ' + dates[dates.length - 1] : '') + ')';
    writeLog_('ADMIN', auth.session.userName, mode === 'SET' ? 'SHIFT_SCHEDULE_SET' : 'SHIFT_SCHEDULE_CLEAR',
      (mode === 'SET' ? 'ตั้งกะ ' + cleanStr_(payload.shift) + ' · ' : 'ล้างกะรายวัน · ') + summary + ' · ' + names.slice(0, 10).join(', ') + (names.length > 10 ? ' …' : ''), ipAddress, deviceInfo);
    return { success: true, changed: mode === 'SET' ? result.added : result.removed,
      message: mode === 'SET' ? 'บันทึกตารางงานแล้ว · ' + summary : (result.removed ? 'ล้างแล้ว ' + result.removed + ' รายการ กลับไปใช้กะปกติ' : 'ไม่มีการแก้ไขรายวันในช่วงนี้') };
  });
}
