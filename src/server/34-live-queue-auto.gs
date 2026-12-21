
// =====================================================================
// 🤖 คิว LIVE อัตโนมัติ: จัดคิวตามทีมที่ประจำ + วันทำงาน
// - วันทำงาน = ทุกวันในช่วงที่เลือก (กรองวันในสัปดาห์ได้) ยกเว้นวันหยุดใน Shift_Calendar และวันลาที่อนุมัติ
// - เวลา = กะรายวันจาก Shift_Calendar ถ้ามี ไม่งั้นใช้กะประจำจาก vj mc all (เช่น 18:00-22:00)
// - ห้อง = ชื่อทีม · สร้างเป็น "ร่าง" (หรือประกาศทันทีถ้าเลือก) · ไม่ทับคิวที่มีอยู่แล้วของคนนั้นในวันนั้น
// - คนลาหลังจัดคิวแล้ว: คิวเดิมขึ้นเตือน "ลา" และกด "แทนคิวคนลา" ให้ระบบเสนอคนทีมเดียวกันที่ว่างได้
// =====================================================================
var ACE_QUEUE_AUTO_TAG_ = 'AUTO';

/** "18:00-22:00", "18.00 – 22.00", "18:00 ถึง 22:00" → {start,end} หรือ null */
function aceQueueParseShift_(text) {
  var m = cleanStr_(text).match(/(\d{1,2})[:.](\d{2})\s*(?:-|–|—|~|ถึง|to)\s*(\d{1,2})[:.](\d{2})/i);
  if (!m) return null;
  var start = aceQueueTime_(m[1] + ':' + m[2]), end = aceQueueTime_(m[3] + ':' + m[4]);
  if (!start || !end || start === end) return null;
  return { start: start === '24:00' ? '00:00' : start, end: end === '24:00' ? '00:00' : end };
}

function aceQueueRoleOf_(role) { return /MC/i.test(cleanStr_(role)) ? 'MC' : 'VJ'; }

/**
 * ACE_QUEUE_PURE: วางแผนคิวอัตโนมัติ (ไม่มี I/O)
 * roster [{stageName, team, role, shift}], existing = คิวทั้งหมด, dates = ['yyyy-MM-dd'],
 * ctx = {leave, off, shift: {key|date: 'HH:mm-HH:mm'}}
 */
function aceQueueAutoPlan_(roster, existing, dates, ctx) {
  ctx = ctx || {};
  var leave = ctx.leave || {}, off = ctx.off || {}, shiftOv = ctx.shift || {};
  var busy = {};
  existing.forEach(function(q) { if (ACE_QUEUE_ACTIVE_[q.status]) busy[aceQueueKey_(q.person) + '|' + q.date] = 1; });
  var create = [], skipped = [];
  roster.forEach(function(p) {
    var key = aceQueueKey_(p.stageName);
    dates.forEach(function(d) {
      var k = key + '|' + d;
      if (leave[k]) { skipped.push({ person: p.stageName, team: p.team, date: d, reason: 'ลา (' + leave[k] + ')' }); return; }
      if (off[k]) { skipped.push({ person: p.stageName, team: p.team, date: d, reason: 'วันหยุด' }); return; }
      if (busy[k]) { skipped.push({ person: p.stageName, team: p.team, date: d, reason: 'มีคิวแล้ว' }); return; }
      var text = shiftOv[k] || p.shift;
      var span = aceQueueParseShift_(text);
      if (!span) { skipped.push({ person: p.stageName, team: p.team, date: d, reason: 'ไม่มีเวลากะที่อ่านได้ (' + (cleanStr_(text) || '-') + ')' }); return; }
      create.push({ date: d, room: cleanStr_(p.team) || '-', team: cleanStr_(p.team), start: span.start, end: span.end, person: p.stageName,
        role: aceQueueRoleOf_(p.role), type: 'FIXED', note: ACE_QUEUE_AUTO_TAG_ + ': ตามกะ ' + cleanStr_(text) });
      busy[k] = 1;
    });
  });
  return { create: create, skipped: skipped };
}
// ACE_QUEUE_PURE_END

/** ข้อมูลประกอบ: วันลา/วันหยุด (จาก aceQueueContext_) + กะรายวันที่ไม่ใช่วันหยุด */
function aceQueueAutoContext_(dates) {
  var ctx = aceQueueContext_(dates);
  ctx.shift = {};
  try {
    var months = {};
    dates.forEach(function(d) { months[d.slice(0, 7)] = 1; });
    Object.keys(months).forEach(function(m) {
      aceReadShiftOverrides_(m).forEach(function(o) { if (!aceIsOffShift_(o.shift)) ctx.shift[aceQueueKey_(o.stageName) + '|' + o.date] = o.shift; });
    });
  } catch (ignore) {}
  // สลับกะที่อนุมัติแล้ว: ใช้กะของอีกฝ่าย (กะรายวันที่แอดมินตั้งในปฏิทินมีผลเหนือกว่า เหมือนหน้าปฏิทินกะ)
  try {
    var base = {};
    aceQueueRosterPeople_().forEach(function(p) { base[aceQueueKey_(p.stageName)] = p.shift; });
    aceReadLeaveRequests_().forEach(function(r) {
      if (r.status !== 'APPROVED' || r.type !== 'SWAP') return;
      var me = aceQueueKey_(r.stageName), mate = aceQueueKey_(r.swapWith);
      dates.forEach(function(d) {
        if (d < r.startDate || d > (r.endDate || r.startDate)) return;
        if (!ctx.shift[me + '|' + d]) ctx.shift[me + '|' + d] = r.swapShift || base[mate] || '';
        if (mate && !ctx.shift[mate + '|' + d]) ctx.shift[mate + '|' + d] = r.ownShift || base[me] || '';
      });
    });
  } catch (ignoreSwap) {}
  return ctx;
}

function aceQueueAutoDates_(payload) {
  var start = aceQueueDate_(payload && payload.startDate), end = aceQueueDate_(payload && (payload.endDate || payload.startDate));
  if (!start || !end) return { error: 'เลือกช่วงวันที่ให้ถูกต้อง' };
  if (end < start) return { error: 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม' };
  if (aceAddDays_(start, 31) < end) return { error: 'จัดอัตโนมัติได้ครั้งละไม่เกิน 31 วัน' };
  var allow = Array.isArray(payload.weekdays) ? payload.weekdays.map(Number) : null;
  var dates = [];
  for (var d = start, g = 0; d <= end && g < 40; d = aceAddDays_(d, 1), g++) {
    var p = d.split('-').map(Number), wd = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
    if (!allow || allow.indexOf(wd) >= 0) dates.push(d);
  }
  if (!dates.length) return { error: 'ไม่มีวันที่ตรงกับวันในสัปดาห์ที่เลือก' };
  return { dates: dates };
}

/** แจ้ง LINE หลังประกาศทั้งชุด: 1 ข้อความต่อคน (ไม่ส่งทีละคิว) */
function aceQueueAutoNotify_(queues) {
  var byPerson = {};
  queues.forEach(function(q) { (byPerson[q.person] = byPerson[q.person] || []).push(q); });
  Object.keys(byPerson).forEach(function(name) {
    var list = byPerson[name].sort(function(a, b) { return a.date < b.date ? -1 : 1; });
    var lines = list.slice(0, 31).map(function(q) { return q.date + ' ' + q.start + '–' + q.end + ' · ห้อง ' + q.room; });
    try { aceLineEnqueue_('VJ', name, '🎥 คิว LIVE ของคุณ ' + list.length + ' คิว\n' + lines.join('\n'), 'QUEUE_PUBLISHED', 'notifyQueue'); } catch (lineErr) { aceCaptureServerError_(lineErr); }
  });
}

/** RPC: จัดคิวอัตโนมัติ · payload {startDate, endDate, teams[], weekdays[], publish, preview} */
function autoGenerateLiveQueue(payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('จัดคิวอัตโนมัติ', function() {
    var auth = aceQueueAccess_(sessionToken, ipAddress, true);
    if (!auth.success) return auth;
    payload = payload || {};
    var r = aceQueueAutoDates_(payload);
    if (r.error) return { success: false, message: r.error };
    var wantTeams = (Array.isArray(payload.teams) ? payload.teams : []).map(function(t) { return cleanStr_(t).toLowerCase(); }).filter(Boolean);
    var currentTeams = getCurrentTeamNameMap_();
    var roster = aceQueueRosterPeople_().filter(function(p) {
      if (!p.team || p.team === '-' || !isCurrentTeamName_(p.team, currentTeams)) return false;
      if (!aceQueueTeamOk_(auth, p.team)) return false;
      return !wantTeams.length || wantTeams.indexOf(cleanStr_(p.team).toLowerCase()) >= 0;
    });
    if (!roster.length) return { success: false, message: 'ไม่พบ VJ/MC ในทีมที่เลือก' };
    var ctx = aceQueueAutoContext_(r.dates);
    if (payload.preview) {
      var plan = aceQueueAutoPlan_(roster, aceQueueReadAll_(false), r.dates, ctx);
      return { success: true, preview: true, create: plan.create, skipped: plan.skipped, dates: r.dates.length, people: roster.length };
    }
    return aceQueueWithLock_(function() {
      var sheet = aceQueueSheet_(true);
      var plan = aceQueueAutoPlan_(roster, aceQueueReadAll_(true), r.dates, ctx);
      if (!plan.create.length) return { success: true, created: 0, skipped: plan.skipped, message: 'ไม่มีคิวใหม่ให้สร้าง (ทุกคนมีคิวแล้ว ลา หรือหยุด)' };
      var now = aceQueueNow_(), stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyMMddHHmmss');
      var status = payload.publish ? 'PUBLISHED' : 'DRAFT';
      var rows = plan.create.map(function(q, i) {
        q.id = 'Q' + stamp + ('000' + i).slice(-4); q.status = status;
        q.createdBy = auth.session.userName; q.createdAt = now; q.updatedBy = auth.session.userName; q.updatedAt = now;
        return aceQueueObjToRow_(q);
      });
      sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, ACE_QUEUE_HEADERS_.length).setValues(rows);
      aceQueueClearCache_();
      if (status === 'PUBLISHED') aceQueueAutoNotify_(plan.create);
      writeLog_('ADMIN', auth.session.userName, 'QUEUE_AUTO_GENERATED', rows.length + ' คิว · ' + r.dates[0] + ' ถึง ' + r.dates[r.dates.length - 1] + ' · ' + (wantTeams.length ? wantTeams.join(', ') : 'ทุกทีม') + ' · ' + status, ipAddress, deviceInfo);
      return { success: true, created: rows.length, skipped: plan.skipped,
        message: 'จัดคิวอัตโนมัติแล้ว ' + rows.length + ' คิว (' + (status === 'DRAFT' ? 'เป็นร่าง ตรวจแล้วกดประกาศ' : 'ประกาศแล้ว') + ') · ข้าม ' + plan.skipped.length + ' รายการ' };
    });
  });
}

/**
 * RPC: แทนคิวของคนที่ลา/หยุดหลังจัดคิวแล้ว
 * apply=false → คืนรายการคิวที่ต้องแทน + คนที่ระบบเสนอ + pick (คนที่เลือกให้ ไม่ซ้ำคนในเวลาซ้อนกัน · ว่าง = หาไม่ได้)
 * apply=true + picks {queueId: person} → แทนตามที่แอดมินเลือก (person ว่าง = ยกเลิกคิวนั้น)
 */
function fixLeaveLiveQueues(startDate, endDate, apply, picks, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('แทนคิวคนลา', function() {
    var auth = aceQueueAccess_(sessionToken, ipAddress, true);
    if (!auth.success) return auth;
    var r = aceQueueAutoDates_({ startDate: startDate, endDate: endDate });
    if (r.error) return { success: false, message: r.error };
    var ctx = aceQueueContext_(r.dates);
    var findAffected = function(all) {
      return all.filter(function(q) {
        if ((q.status !== 'DRAFT' && q.status !== 'PUBLISHED') || r.dates.indexOf(q.date) < 0 || !aceQueueTeamOk_(auth, q.team)) return false;
        var k = aceQueueKey_(q.person) + '|' + q.date;
        return ctx.leave[k] || ctx.off[k];
      });
    };
    if (!apply) {
      var all = aceQueueReadAll_(false), roster = aceQueueRosterPeople_().filter(function(p) { return aceQueueTeamOk_(auth, p.team); }), planned = [];
      var items = findAffected(all).map(function(q) {
        var k = aceQueueKey_(q.person) + '|' + q.date;
        var s = aceQueueSuggest_(roster, all, { date: q.date, start: q.start, end: q.end, room: q.room, role: q.role, team: q.team, excludePerson: q.person, replacesId: q.id }, ctx, 5);
        var pick = s.suggestions.filter(function(x) {
          return !planned.some(function(t) { return aceQueueKey_(t.person) === aceQueueKey_(x.person) && aceQueueOverlap_(t, q); });
        })[0];
        if (pick) planned.push({ person: pick.person, date: q.date, start: q.start, end: q.end });
        return { queue: aceQueueForClient_(q), pick: pick ? pick.person : '', reason: ctx.leave[k] ? 'ลา (' + ctx.leave[k] + ')' : 'วันหยุด', suggestions: s.suggestions };
      });
      return { success: true, items: items };
    }
    picks = picks && typeof picks === 'object' ? picks : {};
    var done = 0, cancelled = 0, failed = [];
    Object.keys(picks).slice(0, 200).forEach(function(id) {
      var person = cleanStr_(picks[id]);
      if (person) {
        var res = replaceLiveQueue(id, person, 'ลา/หยุด (แทนอัตโนมัติ)', sessionToken, ipAddress, deviceInfo);
        if (res && res.success) done++; else failed.push(id + ': ' + ((res && res.message) || 'ไม่สำเร็จ'));
      } else {
        var c = setLiveQueueStatus([id], 'CANCELLED', 'ลา/หยุด ไม่มีคนแทน', sessionToken, ipAddress, deviceInfo);
        if (c && c.success) cancelled++; else failed.push(id + ': ' + ((c && c.message) || 'ไม่สำเร็จ'));
      }
    });
    return { success: true, replaced: done, cancelled: cancelled, failed: failed,
      message: 'แทนคิวแล้ว ' + done + ' คิว' + (cancelled ? ' · ยกเลิก ' + cancelled + ' คิว' : '') + (failed.length ? ' · ไม่สำเร็จ ' + failed.length + ': ' + failed.slice(0, 3).join(' · ') : '') };
  });
}
