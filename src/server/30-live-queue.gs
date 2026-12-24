// =====================================================================
// 🗓️ ACE OPERATIONS HUB V2.1 · Phase 2 · MC/VJ LIVE Queue
// (Master Prompt หัวข้อ 4 Smart MC Scheduling + หัวข้อ 7 Queue Confirmation)
//
// - เก็บคิวในชีตใหม่ของตัวเอง "ACE_Live_Queue" (สร้างเมื่อบันทึกครั้งแรก, ไม่แตะชีตเดิม)
// - 1 แถว = 1 คนใน 1 คิว · การแทนคิวสร้างแถวใหม่ที่อ้าง Replaces_Queue_ID และ
//   เปลี่ยนแถวเดิมเป็น REPLACED (ไม่ลบประวัติ)
// - ตรวจชนฝั่งเซิร์ฟเวอร์ภายใน LockService ก่อนเขียนทุกครั้ง
//   overlap: startA < endB AND startB < endA · ต่อกันพอดีไม่ชน · คิวข้ามเที่ยงคืนรองรับ
// - อ่าน vj mc all / Leave_Requests / Shift_Calendar / Attendance / ชีตเดือน แบบอ่านอย่างเดียว
// =====================================================================
var ACE_QUEUE_SHEET_NAME_ = 'ACE_Live_Queue';
var ACE_QUEUE_HEADERS_ = ['Queue_ID', 'Business_Date', 'Room', 'Team', 'Start', 'End', 'Person', 'Person_Role', 'Assign_Type', 'Replaces_Queue_ID', 'Status', 'Note', 'Created_By', 'Created_At', 'Updated_By', 'Updated_At', 'KPI_State', 'Scan_State', 'Exception_Reason', 'Confirmed_By', 'Confirmed_At'];
var ACE_QUEUE_STATUS_ = ['DRAFT', 'PUBLISHED', 'WORKED', 'CONFIRMED', 'LOCKED', 'REPLACED', 'CANCELLED'];
var ACE_QUEUE_TYPES_ = ['FIXED', 'SPARE', 'REPLACEMENT'];
var ACE_QUEUE_ACTIVE_ = { DRAFT: 1, PUBLISHED: 1, WORKED: 1, CONFIRMED: 1, LOCKED: 1 };
// การเปลี่ยนสถานะที่อนุญาต (CONFIRMED ทำผ่าน confirmLiveQueue เท่านั้น)
var ACE_QUEUE_TRANSITIONS_ = {
  DRAFT: ['PUBLISHED', 'CANCELLED'],
  PUBLISHED: ['DRAFT', 'WORKED', 'CANCELLED'],
  WORKED: ['PUBLISHED'],
  CONFIRMED: ['WORKED', 'LOCKED'],
  LOCKED: []
};
var ACE_QUEUE_MAX_RANGE_DAYS_ = 62;

function aceQueueSheet_(create) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, ACE_QUEUE_SHEET_NAME_);
  if (!sheet && create) {
    sheet = aceInsertSheet_(ss, ACE_QUEUE_SHEET_NAME_);
    sheet.getRange(1, 1, 1, ACE_QUEUE_HEADERS_.length).setValues([ACE_QUEUE_HEADERS_]).setFontWeight('bold').setBackground('#ede9fe');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function aceQueueTime_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Bangkok', 'HH:mm');
  var m = cleanStr_(v).replace(/^'/, '').match(/^(\d{1,2}):(\d{2})/);
  if (!m || +m[1] > 24 || +m[2] > 59) return '';
  return ('0' + m[1]).slice(-2) + ':' + m[2];
}
function aceQueueDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Bangkok', 'yyyy-MM-dd');
  var s = cleanStr_(v).replace(/^'/, '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}
function aceQueueMin_(t) { var p = String(t).split(':'); return (+p[0]) * 60 + (+p[1]); }

/** ช่วงเวลาเป็นนาทีนับจากเที่ยงคืนของวัน 2000-01-01 (ข้ามเที่ยงคืน: end ≤ start → +24 ชม.) */
function aceQueueSpan_(q) {
  var p = q.date.split('-').map(Number);
  var day = Math.round(Date.UTC(p[0], p[1] - 1, p[2]) / 86400000);
  var s = aceQueueMin_(q.start), e = aceQueueMin_(q.end);
  if (e <= s) e += 1440;
  return { start: day * 1440 + s, end: day * 1440 + e };
}
function aceQueueOverlap_(a, b) {
  var x = aceQueueSpan_(a), y = aceQueueSpan_(b);
  return x.start < y.end && y.start < x.end;
}

function aceQueueRowToObj_(row, rowIndex) {
  return {
    rowIndex: rowIndex, id: cleanStr_(row[0]), date: aceQueueDate_(row[1]), room: cleanStr_(row[2]), team: cleanStr_(row[3]),
    start: aceQueueTime_(row[4]), end: aceQueueTime_(row[5]), person: cleanStr_(row[6]), role: cleanStr_(row[7]).toUpperCase() || 'MC',
    type: cleanStr_(row[8]).toUpperCase() || 'FIXED', replacesId: cleanStr_(row[9]), status: cleanStr_(row[10]).toUpperCase() || 'DRAFT',
    note: cleanStr_(row[11]), createdBy: cleanStr_(row[12]), createdAt: cleanStr_(row[13] instanceof Date ? Utilities.formatDate(row[13], 'Asia/Bangkok', 'yyyy-MM-dd HH:mm') : row[13]),
    updatedBy: cleanStr_(row[14]), updatedAt: cleanStr_(row[15] instanceof Date ? Utilities.formatDate(row[15], 'Asia/Bangkok', 'yyyy-MM-dd HH:mm') : row[15]),
    kpiState: cleanStr_(row[16]), scanState: cleanStr_(row[17]), exceptionReason: cleanStr_(row[18]), confirmedBy: cleanStr_(row[19]),
    confirmedAt: cleanStr_(row[20] instanceof Date ? Utilities.formatDate(row[20], 'Asia/Bangkok', 'yyyy-MM-dd HH:mm') : row[20])
  };
}
function aceQueueObjToRow_(q) {
  return [q.id, "'" + q.date, q.room, q.team, "'" + q.start, "'" + q.end, q.person, q.role, q.type, q.replacesId || '', q.status, q.note || '', q.createdBy || '', q.createdAt || '', q.updatedBy || '', q.updatedAt || '', q.kpiState || '', q.scanState || '', q.exceptionReason || '', q.confirmedBy || '', q.confirmedAt || ''];
}
function aceQueueReadAll_(fresh) {
  var sheet = aceQueueSheet_(false);
  if (!sheet) return [];
  var rows;
  if (fresh) {
    var last = sheet.getLastRow();
    rows = last < 2 ? [] : sheet.getRange(2, 1, last - 1, ACE_QUEUE_HEADERS_.length).getValues();
  } else {
    rows = getCachedSheetValues_(sheet, 'ace_live_queue', ACE_QUEUE_HEADERS_.length, 60).slice(1);
  }
  return rows.map(function(r, i) { return aceQueueRowToObj_(r, i + 2); }).filter(function(q) { return q.id && q.date; });
}
function aceQueueNow_() { return Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm'); }
function aceQueueKey_(name) { return normalizeMappingVjOwner_(name); }

/** บริบทสำหรับตรวจชน: วันลาที่อนุมัติ + วันหยุดจาก Shift_Calendar */
function aceQueueContext_(dates) {
  var leave = {}, off = {};
  try {
    aceReadLeaveRequests_().forEach(function(r) {
      if (r.status !== 'APPROVED' || r.type !== 'LEAVE') return;
      var cursor = r.startDate, guard = 0;
      while (cursor && cursor <= (r.endDate || r.startDate) && guard++ < 62) { leave[aceQueueKey_(r.stageName) + '|' + cursor] = r.leaveType || 'ลา'; cursor = aceAddDays_(cursor, 1); }
    });
  } catch (ignore) {}
  try {
    var months = {};
    (dates || []).forEach(function(d) { months[d.slice(0, 7)] = 1; });
    Object.keys(months).forEach(function(m) {
      aceReadShiftOverrides_(m).forEach(function(o) { if (aceIsOffShift_(o.shift)) off[aceQueueKey_(o.stageName) + '|' + o.date] = o.note || 'วันหยุด'; });
    });
  } catch (ignore2) {}
  return { leave: leave, off: off };
}

/** ห้อง = ชื่อทีม (ค่าจากการจัดอัตโนมัติ) ไม่ใช่ห้องจริง คนในทีมทำงานพร้อมกันได้ */
function aceQueueIsTeamRoom_(q) { return !!q.room && cleanStr_(q.room).toLowerCase() === cleanStr_(q.team).toLowerCase(); }

/** ACE_QUEUE_PURE: หาเหตุชนของคิว candidate เทียบกับคิวที่มีอยู่ (ไม่มี I/O) */
function aceQueueConflicts_(existing, candidate, ctx) {
  ctx = ctx || { leave: {}, off: {} };
  var out = [];
  var pk = aceQueueKey_(candidate.person), dayKey = pk + '|' + candidate.date;
  if (ctx.leave[dayKey]) out.push({ code: 'LEAVE', message: candidate.person + ' ลาวันนี้ (' + ctx.leave[dayKey] + ')' });
  if (ctx.off[dayKey]) out.push({ code: 'DAY_OFF', message: candidate.person + ' เป็นวันหยุดในปฏิทินกะ' });
  existing.forEach(function(q) {
    if (!ACE_QUEUE_ACTIVE_[q.status] || q.id === candidate.id || (candidate.replacesId && q.id === candidate.replacesId)) return;
    if (!aceQueueOverlap_(q, candidate)) return;
    if (aceQueueKey_(q.person) === pk) out.push({ code: 'PERSON_OVERLAP', queueId: q.id, message: candidate.person + ' มีคิวซ้อนที่ห้อง ' + q.room + ' ' + q.date + ' ' + q.start + '–' + q.end });
    else if (q.room && candidate.room && q.room.toLowerCase() === candidate.room.toLowerCase() && q.role === candidate.role && !aceQueueIsTeamRoom_(q)) out.push({ code: 'ROOM_OVERLAP', queueId: q.id, message: 'ห้อง ' + q.room + ' มี ' + q.role + ' (' + q.person + ') อยู่แล้วช่วง ' + q.start + '–' + q.end });
  });
  return out;
}

/** ACE_QUEUE_PURE: เสนอคนแทน/คนลงคิว · hard = ไม่ชน/ไม่ลา/ไม่หยุด · soft = ทีมเดียวกัน + ภาระงานน้อย */
function aceQueueSuggest_(roster, existing, slot, ctx, limit) {
  var weekStart = aceAddDays_(slot.date, -6);
  var load = {};
  existing.forEach(function(q) { if (ACE_QUEUE_ACTIVE_[q.status] && q.date >= weekStart && q.date <= slot.date) { var k = aceQueueKey_(q.person); load[k] = (load[k] || 0) + (aceQueueSpan_(q).end - aceQueueSpan_(q).start); } });
  var role = (slot.role || 'MC').toUpperCase();
  var ok = [], blocked = [];
  roster.forEach(function(p) {
    var r = cleanStr_(p.role).toUpperCase();
    if (r.indexOf(role) < 0) return;
    if (slot.excludePerson && aceQueueKey_(p.stageName) === aceQueueKey_(slot.excludePerson)) return;
    var cand = { id: '__suggest__', date: slot.date, start: slot.start, end: slot.end, room: slot.room, role: role, person: p.stageName, replacesId: slot.replacesId || '' };
    var c = aceQueueConflicts_(existing, cand, ctx).filter(function(x) { return x.code !== 'ROOM_OVERLAP'; });
    if (c.length) { blocked.push({ person: p.stageName, team: p.team, reasons: c.map(function(x) { return x.message; }) }); return; }
    var minutes = load[aceQueueKey_(p.stageName)] || 0;
    var sameTeam = slot.team && cleanStr_(p.team).toLowerCase() === cleanStr_(slot.team).toLowerCase();
    var score = (sameTeam ? 40 : 0) + Math.max(0, 60 - Math.round(minutes / 60) * 3);
    var why = ['ว่างช่วงเวลานี้ ไม่ลา ไม่หยุด'];
    if (sameTeam) why.push('อยู่ทีม ' + p.team);
    why.push('7 วันที่ผ่านมามีคิว ' + Math.round(minutes / 60 * 10) / 10 + ' ชม.');
    ok.push({ person: p.stageName, team: p.team, role: p.role, score: score, weekHours: Math.round(minutes / 60 * 10) / 10, reasons: why });
  });
  ok.sort(function(a, b) { return b.score - a.score || a.weekHours - b.weekHours || a.person.localeCompare(b.person); });
  return { suggestions: ok.slice(0, limit || 8), unavailable: blocked.slice(0, 30) };
}
// ACE_QUEUE_PURE_END

function aceQueueAccess_(sessionToken, ipAddress, needAdmin) {
  var auth = aceRequireAnySession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  if (needAdmin && auth.type !== 'ADMIN') return { success: false, message: 'เฉพาะแอดมินเท่านั้น' };
  return auth;
}
function aceQueueTeamOk_(auth, team) {
  if (auth.type !== 'ADMIN' || auth.isSuperAdmin || !auth.policy) return true;
  return adminTeamAllowed_(auth.policy, team);
}
function aceQueueWithLock_(work) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { success: false, message: 'มีการบันทึกคิวพร้อมกัน กรุณาลองใหม่' };
  try { return work(); } finally { lock.releaseLock(); }
}
function aceQueueWrite_(sheet, q) {
  var row = aceQueueObjToRow_(q);
  if (q.rowIndex) sheet.getRange(q.rowIndex, 1, 1, row.length).setValues([row]);
  else { sheet.appendRow(row); q.rowIndex = sheet.getLastRow(); }
}
function aceQueueClearCache_() { try { aceTouchSheetByName_(ACE_QUEUE_SHEET_NAME_); } catch (ignore) {} }
function aceQueueForClient_(q) { var o = {}; Object.keys(q).forEach(function(k) { if (k !== 'rowIndex') o[k] = q[k]; }); return o; }

function aceQueueValidate_(p) {
  var q = {
    id: cleanStr_(p && p.id), date: aceQueueDate_(p && p.date), room: cleanStr_(p && p.room).slice(0, 60), team: cleanStr_(p && p.team).slice(0, 60),
    start: aceQueueTime_(p && p.start), end: aceQueueTime_(p && p.end), person: cleanStr_(p && p.person).slice(0, 80),
    role: (cleanStr_(p && p.role).toUpperCase() || 'MC').slice(0, 20), type: cleanStr_(p && p.type).toUpperCase() || 'FIXED', note: cleanStr_(p && p.note).slice(0, 200)
  };
  if (!q.date) return { error: 'กรุณาเลือกวันที่' };
  if (!q.start || !q.end) return { error: 'กรุณาระบุเวลาเริ่มและเวลาสิ้นสุด (HH:mm)' };
  if (q.start === q.end) return { error: 'เวลาเริ่มและสิ้นสุดต้องไม่เท่ากัน' };
  if (!q.person) return { error: 'กรุณาเลือกชื่อ' };
  if (!q.room) return { error: 'กรุณาระบุห้อง' };
  if (ACE_QUEUE_TYPES_.indexOf(q.type) < 0) q.type = 'FIXED';
  return { value: q };
}

function aceQueueRosterPeople_() {
  return aceReadRoster_().map(function(p) { return { stageName: p.stageName, team: p.team, role: p.role || '-', shift: p.shift }; });
}

/** RPC: คิวในช่วงวันที่ (แอดมินเห็นตามทีมที่มีสิทธิ์ · VJ/MC เห็นเฉพาะของตัวเอง) */
function getLiveQueue(startDate, endDate, sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดคิว LIVE', function() {
    var auth = aceQueueAccess_(sessionToken, ipAddress, false);
    if (!auth.success) return auth;
    var start = aceQueueDate_(startDate) || Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
    var end = aceQueueDate_(endDate) || aceAddDays_(start, 6);
    if (end < start) { var t = start; start = end; end = t; }
    if (aceAddDays_(start, ACE_QUEUE_MAX_RANGE_DAYS_) < end) end = aceAddDays_(start, ACE_QUEUE_MAX_RANGE_DAYS_);
    var all = aceQueueReadAll_(false);
    var me = auth.type === 'VJ' ? aceQueueKey_(auth.session.userName) : '';
    var list = all.filter(function(q) {
      if (q.date < start || q.date > end) return false;
      if (me) return aceQueueKey_(q.person) === me && q.status !== 'DRAFT';
      return aceQueueTeamOk_(auth, q.team);
    });
    var dates = []; for (var d = start, g = 0; d <= end && g < 70; d = aceAddDays_(d, 1), g++) dates.push(d);
    var ctx = me ? null : aceQueueContext_(dates);
    var out = list.map(function(q) {
      var o = aceQueueForClient_(q);
      if (ctx && ACE_QUEUE_ACTIVE_[q.status]) o.conflicts = aceQueueConflicts_(all, q, ctx);
      return o;
    }).sort(function(a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.start < b.start ? -1 : a.start > b.start ? 1 : a.room.localeCompare(b.room)); });
    var people = me ? [] : aceQueueRosterPeople_().filter(function(p) { return aceQueueTeamOk_(auth, p.team); });
    return { success: true, start: start, end: end, isAdmin: auth.type === 'ADMIN', canLock: !!auth.isSuperAdmin, queues: out, people: people,
      rooms: Object.keys(all.reduce(function(m, q) { if (q.room) m[q.room] = 1; return m; }, {})).sort() };
  });
}

/** RPC: เพิ่ม/แก้คิว (ตรวจชนอีกครั้งใน lock ก่อนเขียน) · force=true ยอมบันทึกคิวที่ชนแบบ ROOM_OVERLAP เท่านั้น */
function saveLiveQueue(payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บันทึกคิว LIVE', function() {
    var auth = aceQueueAccess_(sessionToken, ipAddress, true);
    if (!auth.success) return auth;
    var v = aceQueueValidate_(payload);
    if (v.error) return { success: false, message: v.error };
    var q = v.value;
    var person = aceQueueRosterPeople_().filter(function(p) { return aceQueueKey_(p.stageName) === aceQueueKey_(q.person); })[0];
    if (!person) return { success: false, message: 'ไม่พบชื่อ ' + q.person + ' ใน vj mc all' };
    q.person = person.stageName;
    if (!q.team) q.team = person.team;
    if (!aceQueueTeamOk_(auth, q.team)) return { success: false, message: 'บัญชีนี้จัดคิวทีม ' + q.team + ' ไม่ได้' };
    return aceQueueWithLock_(function() {
      var sheet = aceQueueSheet_(true);
      var all = aceQueueReadAll_(true);
      var existing = q.id ? all.filter(function(x) { return x.id === q.id; })[0] : null;
      if (q.id && !existing) return { success: false, message: 'ไม่พบคิวนี้ (อาจถูกลบหรือเปลี่ยนแล้ว)' };
      if (existing && ['DRAFT', 'PUBLISHED'].indexOf(existing.status) < 0) return { success: false, message: 'คิวสถานะ ' + existing.status + ' แก้ไขไม่ได้ ใช้ “แทนคิว” หรือยกเลิกการยืนยันก่อน' };
      var conflicts = aceQueueConflicts_(all, q, aceQueueContext_([q.date]));
      var hard = conflicts.filter(function(c) { return c.code !== 'ROOM_OVERLAP'; });
      if (hard.length || (conflicts.length && !(payload && payload.force))) return { success: false, conflicts: conflicts, message: 'บันทึกไม่ได้: ' + conflicts.map(function(c) { return c.message; }).join(' · ') };
      var now = aceQueueNow_();
      if (existing) {
        q.rowIndex = existing.rowIndex; q.status = existing.status; q.replacesId = existing.replacesId; q.createdBy = existing.createdBy; q.createdAt = existing.createdAt;
      } else {
        q.id = 'Q' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyMMddHHmmss') + Math.floor(Math.random() * 9000 + 1000);
        q.status = 'DRAFT'; q.createdBy = auth.session.userName; q.createdAt = now;
      }
      q.updatedBy = auth.session.userName; q.updatedAt = now;
      aceQueueWrite_(sheet, q);
      aceQueueClearCache_();
      writeLog_('ADMIN', auth.session.userName, existing ? 'QUEUE_UPDATED' : 'QUEUE_CREATED', q.id + ' ' + q.date + ' ' + q.start + '-' + q.end + ' ห้อง ' + q.room + ' · ' + q.person, ipAddress, deviceInfo);
      return { success: true, queue: aceQueueForClient_(q), warnings: conflicts };
    });
  });
}

/** RPC: แทนคิว (Replacement) · คิวเดิมเป็น REPLACED, คิวใหม่อ้าง replacesId */
function replaceLiveQueue(queueId, newPerson, reason, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('แทนคิว LIVE', function() {
    var auth = aceQueueAccess_(sessionToken, ipAddress, true);
    if (!auth.success) return auth;
    reason = cleanStr_(reason).slice(0, 200);
    if (!reason) return { success: false, message: 'กรุณาระบุเหตุผลที่แทนคิว' };
    var person = aceQueueRosterPeople_().filter(function(p) { return aceQueueKey_(p.stageName) === aceQueueKey_(newPerson); })[0];
    if (!person) return { success: false, message: 'ไม่พบชื่อคนแทนใน vj mc all' };
    return aceQueueWithLock_(function() {
      var sheet = aceQueueSheet_(true);
      var all = aceQueueReadAll_(true);
      var old = all.filter(function(x) { return x.id === cleanStr_(queueId); })[0];
      if (!old) return { success: false, message: 'ไม่พบคิวเดิม' };
      if (!aceQueueTeamOk_(auth, old.team)) return { success: false, message: 'บัญชีนี้จัดคิวทีม ' + old.team + ' ไม่ได้' };
      if (['DRAFT', 'PUBLISHED'].indexOf(old.status) < 0) return { success: false, message: 'แทนได้เฉพาะคิวที่ยังไม่ทำงาน (DRAFT/PUBLISHED)' };
      if (aceQueueKey_(old.person) === aceQueueKey_(person.stageName)) return { success: false, message: 'คนแทนต้องไม่ใช่คนเดิม' };
      var now = aceQueueNow_();
      var q = { id: 'Q' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyMMddHHmmss') + Math.floor(Math.random() * 9000 + 1000), date: old.date, room: old.room, team: old.team, start: old.start, end: old.end,
        person: person.stageName, role: old.role, type: 'REPLACEMENT', replacesId: old.id, status: old.status, note: 'แทน ' + old.person + ': ' + reason,
        createdBy: auth.session.userName, createdAt: now, updatedBy: auth.session.userName, updatedAt: now };
      var conflicts = aceQueueConflicts_(all, q, aceQueueContext_([q.date])).filter(function(c) { return c.code !== 'ROOM_OVERLAP'; });
      if (conflicts.length) return { success: false, conflicts: conflicts, message: 'แทนไม่ได้: ' + conflicts.map(function(c) { return c.message; }).join(' · ') };
      old.status = 'REPLACED'; old.updatedBy = auth.session.userName; old.updatedAt = now; old.note = (old.note ? old.note + ' · ' : '') + 'ถูกแทนโดย ' + person.stageName;
      aceQueueWrite_(sheet, old);
      aceQueueWrite_(sheet, q);
      aceQueueClearCache_();
      if (q.status !== 'DRAFT') { try { aceLineFromQueue_(old, 'REPLACED_OUT', reason); aceLineFromQueue_(q, 'REPLACED_IN', 'แทน ' + old.person); } catch (lineErr) { aceCaptureServerError_(lineErr); } }
      writeLog_('ADMIN', auth.session.userName, 'QUEUE_REPLACED', old.id + ' ' + old.person + ' → ' + q.id + ' ' + q.person + ' · ' + reason, ipAddress, deviceInfo);
      return { success: true, queue: aceQueueForClient_(q), replaced: aceQueueForClient_(old) };
    });
  });
}

/** RPC: เปลี่ยนสถานะหลายคิว (publish / กลับเป็นร่าง / ทำงานแล้ว / ยกเลิก / ยกเลิกยืนยัน / lock) */
function setLiveQueueStatus(queueIds, status, reason, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('เปลี่ยนสถานะคิว', function() {
    var auth = aceQueueAccess_(sessionToken, ipAddress, true);
    if (!auth.success) return auth;
    status = cleanStr_(status).toUpperCase();
    reason = cleanStr_(reason).slice(0, 200);
    if (ACE_QUEUE_STATUS_.indexOf(status) < 0 || status === 'CONFIRMED' || status === 'REPLACED') return { success: false, message: 'สถานะไม่ถูกต้อง' };
    if (status === 'LOCKED' && !auth.isSuperAdmin) return { success: false, message: 'Lock ได้เฉพาะ Super Admin' };
    var ids = (Array.isArray(queueIds) ? queueIds : [queueIds]).map(cleanStr_).filter(String).slice(0, 300);
    if (!ids.length) return { success: false, message: 'ยังไม่ได้เลือกคิว' };
    return aceQueueWithLock_(function() {
      var sheet = aceQueueSheet_(false);
      if (!sheet) return { success: false, message: 'ยังไม่มีคิว' };
      var all = aceQueueReadAll_(true), done = [], skipped = [], now = aceQueueNow_();
      ids.forEach(function(id) {
        var q = all.filter(function(x) { return x.id === id; })[0];
        if (!q) { skipped.push({ id: id, reason: 'ไม่พบคิว' }); return; }
        if (!aceQueueTeamOk_(auth, q.team)) { skipped.push({ id: id, reason: 'ไม่มีสิทธิ์ทีมนี้' }); return; }
        if ((ACE_QUEUE_TRANSITIONS_[q.status] || []).indexOf(status) < 0) { skipped.push({ id: id, reason: q.status + ' → ' + status + ' ไม่ได้' }); return; }
        if (q.status === 'CONFIRMED' && status === 'WORKED' && !reason) { skipped.push({ id: id, reason: 'ยกเลิกการยืนยันต้องระบุเหตุผล' }); return; }
        if (status === 'PUBLISHED' && q.status === 'DRAFT') {
          var c = aceQueueConflicts_(all, q, aceQueueContext_([q.date])).filter(function(x) { return x.code !== 'ROOM_OVERLAP'; });
          if (c.length) { skipped.push({ id: id, reason: c[0].message }); return; }
        }
        var from = q.status;
        q.status = status; q.updatedBy = auth.session.userName; q.updatedAt = now;
        if (from === 'CONFIRMED' && status === 'WORKED') { q.confirmedBy = ''; q.confirmedAt = ''; q.note = (q.note ? q.note + ' · ' : '') + 'ยกเลิกยืนยัน: ' + reason; }
        aceQueueWrite_(sheet, q);
        done.push(id);
        if (status === 'PUBLISHED' || (status === 'CANCELLED' && from !== 'DRAFT')) { try { aceLineFromQueue_(q, status, reason); } catch (lineErr) { aceCaptureServerError_(lineErr); } }
        writeLog_('ADMIN', auth.session.userName, 'QUEUE_STATUS', id + ' ' + from + ' → ' + status + (reason ? ' · ' + reason : ''), ipAddress, deviceInfo);
      });
      aceQueueClearCache_();
      return { success: true, updated: done, skipped: skipped, message: 'เปลี่ยนสถานะ ' + done.length + ' คิว' + (skipped.length ? ' · ข้าม ' + skipped.length : '') };
    });
  });
}

/** ตรวจความครบของข้อมูลก่อนยืนยันคิว: ยอดรายวัน (KPI) + สแกนเข้างาน */
function aceQueueCompleteness_(q, memo) {
  var kpi = 'na', scan = 'missing';
  try {
    var key = q.date.slice(0, 7);
    if (!memo.month[key]) {
      var ss = SpreadsheetApp.getActiveSpreadsheet(), y = +key.slice(0, 4), m = +key.slice(5, 7);
      var sheetName = getAvailableMonths_(ss).filter(function(n) { var k = aceSmartKpiMonthKey_(n); return k && k.year === y && k.month === m; })[0];
      var map = {};
      if (sheetName) ((getAllMonthData_(sheetName, { spreadsheet: ss }) || {}).list || []).forEach(function(it) { map[aceQueueKey_(it.vjName)] = it.dailyEarnings || []; });
      memo.month[key] = map;
    }
    var daily = memo.month[key][aceQueueKey_(q.person)];
    if (daily) kpi = aceSmartKpiParseDay_(daily[+q.date.slice(8, 10) - 1]) === null ? 'missing' : 'ok';
  } catch (ignore) {}
  try {
    var am = attendanceMonthFromDate_(q.date);
    if (!memo.att[am]) {
      var res = getAttendanceRecords_(am, '');
      var set = {};
      ((res && res.records) || []).forEach(function(r) { if (r.clockIn || /ลา|leave/i.test(r.status || '')) set[aceQueueKey_(r.vjName) + '|' + r.date] = r.clockIn ? 'ok' : 'leave'; });
      memo.att[am] = set;
    }
    scan = memo.att[am][aceQueueKey_(q.person) + '|' + q.date] || 'missing';
  } catch (ignore2) {}
  return { kpi: kpi, scan: scan };
}

/** RPC: ตรวจความครบ (preview) ก่อนยืนยัน */
function checkLiveQueueCompleteness(queueIds, sessionToken, ipAddress) {
  return aceSafeEndpoint_('ตรวจความครบของคิว', function() {
    var auth = aceQueueAccess_(sessionToken, ipAddress, true);
    if (!auth.success) return auth;
    var ids = (Array.isArray(queueIds) ? queueIds : [queueIds]).map(cleanStr_).slice(0, 300);
    var memo = { month: {}, att: {} };
    var items = aceQueueReadAll_(false).filter(function(q) { return ids.indexOf(q.id) >= 0 && aceQueueTeamOk_(auth, q.team); }).map(function(q) {
      var c = aceQueueCompleteness_(q, memo);
      return { id: q.id, person: q.person, date: q.date, status: q.status, kpi: c.kpi, scan: c.scan, complete: c.kpi !== 'missing' && c.scan !== 'missing' };
    });
    return { success: true, items: items };
  });
}

/**
 * RPC: ยืนยันคิว (WORKED → CONFIRMED) ทีละคิวหรือเป็นชุด
 * ข้อมูลไม่ครบต้องมี exceptionReason · ถ้าไม่ใส่เหตุผลจะยืนยันเฉพาะรายการที่ครบ
 */
function confirmLiveQueue(queueIds, exceptionReason, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('ยืนยันคิว', function() {
    var auth = aceQueueAccess_(sessionToken, ipAddress, true);
    if (!auth.success) return auth;
    var reason = cleanStr_(exceptionReason).slice(0, 200);
    var ids = (Array.isArray(queueIds) ? queueIds : [queueIds]).map(cleanStr_).filter(String).slice(0, 300);
    if (!ids.length) return { success: false, message: 'ยังไม่ได้เลือกคิว' };
    return aceQueueWithLock_(function() {
      var sheet = aceQueueSheet_(false);
      if (!sheet) return { success: false, message: 'ยังไม่มีคิว' };
      var all = aceQueueReadAll_(true), memo = { month: {}, att: {} }, done = [], skipped = [], now = aceQueueNow_();
      ids.forEach(function(id) {
        var q = all.filter(function(x) { return x.id === id; })[0];
        if (!q) { skipped.push({ id: id, reason: 'ไม่พบคิว' }); return; }
        if (!aceQueueTeamOk_(auth, q.team)) { skipped.push({ id: id, reason: 'ไม่มีสิทธิ์ทีมนี้' }); return; }
        if (q.status !== 'WORKED') { skipped.push({ id: id, reason: 'ต้องเป็นสถานะ WORKED ก่อน (ตอนนี้ ' + q.status + ')' }); return; }
        var c = aceQueueCompleteness_(q, memo);
        var incomplete = c.kpi === 'missing' || c.scan === 'missing';
        if (incomplete && !reason) { skipped.push({ id: id, reason: 'ข้อมูลไม่ครบ (ยอด: ' + c.kpi + ', สแกน: ' + c.scan + ') ต้องระบุเหตุผล' }); return; }
        q.status = 'CONFIRMED'; q.kpiState = c.kpi; q.scanState = c.scan; q.exceptionReason = incomplete ? reason : '';
        q.confirmedBy = auth.session.userName; q.confirmedAt = now; q.updatedBy = auth.session.userName; q.updatedAt = now;
        aceQueueWrite_(sheet, q);
        done.push(id);
        writeLog_('ADMIN', auth.session.userName, 'QUEUE_CONFIRMED', id + ' ' + q.person + ' ' + q.date + (incomplete ? ' · exception: ' + reason : ''), ipAddress, deviceInfo);
      });
      aceQueueClearCache_();
      return { success: true, confirmed: done, skipped: skipped, message: 'ยืนยัน ' + done.length + ' คิว' + (skipped.length ? ' · ข้าม ' + skipped.length : '') };
    });
  });
}

/** RPC: เสนอคนลงคิว / คนแทน พร้อมเหตุผล (แอดมินเป็นคนตัดสินใจ ระบบไม่บันทึกเอง) */
function suggestLiveQueuePeople(slot, sessionToken, ipAddress) {
  return aceSafeEndpoint_('เสนอคนลงคิว', function() {
    var auth = aceQueueAccess_(sessionToken, ipAddress, true);
    if (!auth.success) return auth;
    var s = { date: aceQueueDate_(slot && slot.date), start: aceQueueTime_(slot && slot.start), end: aceQueueTime_(slot && slot.end), room: cleanStr_(slot && slot.room), team: cleanStr_(slot && slot.team), role: cleanStr_(slot && slot.role) || 'MC', excludePerson: cleanStr_(slot && slot.excludePerson), replacesId: cleanStr_(slot && slot.replacesId) };
    if (!s.date || !s.start || !s.end) return { success: false, message: 'กรุณาระบุวันและเวลา' };
    var roster = aceQueueRosterPeople_().filter(function(p) { return aceQueueTeamOk_(auth, p.team); });
    var res = aceQueueSuggest_(roster, aceQueueReadAll_(false), s, aceQueueContext_([s.date]), 8);
    return { success: true, suggestions: res.suggestions, unavailable: res.unavailable };
  });
}
