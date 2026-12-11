// =====================================================================
// 🎌 วันหยุด / กิจกรรม / การแจ้งเตือนในปฏิทินกะ
// - แอดมินเพิ่มได้ในหน้าปฏิทินกะ: วันหยุด (ทั้งวัน, หลายวันได้) หรือกิจกรรม/แจ้งเตือน (วัน + เวลา)
// - ส่งถึงทุกทีม หรือเลือกเฉพาะทีม; VJ เห็นเฉพาะของทีมตัวเองและของทุกทีม
// - เก็บในชีต Calendar_Events (แก้ในชีตเองก็ได้ onEdit ล้างแคชให้)
// - กระดิ่งแจ้งเตือนจะแสดงรายการที่จะถึงภายใน 3 วัน และหน้าเว็บที่เปิดอยู่จะเด้งเตือนเมื่อถึงเวลา
// =====================================================================
var ACE_EVENT_SHEET_NAME_ = 'Calendar_Events';
var ACE_EVENT_HEADERS_ = ['Event_ID', 'Date', 'End_Date', 'Time', 'Type', 'Title', 'Detail', 'Team', 'Created_By', 'Created_At'];
var ACE_EVENT_TYPES_ = { HOLIDAY: 'วันหยุด', EVENT: 'กิจกรรม/แจ้งเตือน' };
var ACE_EVENT_NOTIFY_AHEAD_DAYS_ = 3;
var ACE_EVENT_MAX_DAYS_ = 31;

function aceGetEventSheet_(createIfMissing) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, ACE_EVENT_SHEET_NAME_);
  if (!sheet && createIfMissing) {
    sheet = aceInsertSheet_(ss, ACE_EVENT_SHEET_NAME_);
    sheet.getRange(1, 1, 1, ACE_EVENT_HEADERS_.length).setValues([ACE_EVENT_HEADERS_]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function aceEventDateText_(value) {
  if (value instanceof Date) return Utilities.formatDate(value, 'Asia/Bangkok', 'yyyy-MM-dd');
  return cleanStr_(value).replace(/^'/, '').slice(0, 10);
}

function aceEventTimeText_(value) {
  if (value instanceof Date) return Utilities.formatDate(value, 'Asia/Bangkok', 'HH:mm');
  var m = cleanStr_(value).replace(/^'/, '').match(/^(\d{1,2}):(\d{2})/);
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? ('0' + m[1]).slice(-2) + ':' + m[2] : '';
}

function aceEventFromRow_(row) {
  var date = aceEventDateText_(row[1]);
  var end = aceEventDateText_(row[2]);
  var type = cleanStr_(row[4]).toUpperCase() === 'HOLIDAY' ? 'HOLIDAY' : 'EVENT';
  return {
    id: cleanStr_(row[0]), date: date, endDate: /^\d{4}-\d{2}-\d{2}$/.test(end) && end >= date ? end : date,
    time: type === 'HOLIDAY' ? '' : aceEventTimeText_(row[3]), type: type, typeLabel: ACE_EVENT_TYPES_[type],
    title: cleanStr_(row[5]).slice(0, 80), detail: cleanStr_(row[6]).slice(0, 300), team: cleanStr_(row[7]),
    createdBy: cleanStr_(row[8])
  };
}

/** อ่านทุกรายการ (ผ่านแคช; fresh=true อ่านสดสำหรับการเขียน) */
function aceReadCalendarEvents_(fresh) {
  var sheet = aceGetEventSheet_(false);
  if (!sheet) return [];
  var values;
  if (fresh) {
    var lastRow = sheet.getLastRow();
    values = lastRow > 1 ? sheet.getRange(1, 1, lastRow, ACE_EVENT_HEADERS_.length).getValues() : [];
  } else {
    values = getCachedSheetValues_(sheet, 'calendar_events', ACE_EVENT_HEADERS_.length, 300);
  }
  return values.slice(1).map(aceEventFromRow_).filter(function(e) { return /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.title; });
}

/** รายการที่คาบเกี่ยวช่วงวันที่ [fromKey, toKey] และผู้ดูมีสิทธิ์เห็น (แยกออกมาเพื่อทดสอบ) */
function aceFilterCalendarEvents_(events, fromKey, toKey, viewer) {
  viewer = viewer || {};
  return (events || []).filter(function(e) {
    if (e.endDate < fromKey || e.date > toKey) return false;
    if (!e.team) return true;
    if (viewer.type === 'VJ') return normalizeMappingVjOwner_(e.team) === normalizeMappingVjOwner_(viewer.team);
    return adminTeamAllowed_(viewer.policy, e.team);
  }).sort(function(a, b) { return a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || '') || a.title.localeCompare(b.title); });
}

function aceEventViewer_(auth) {
  if (auth.type === 'VJ') {
    var team = cleanStr_(auth.session.team);
    if (!team) {
      var me = aceReadRoster_().filter(function(p) { return normalizeMappingVjOwner_(p.stageName) === normalizeMappingVjOwner_(auth.session.userName); })[0];
      team = me ? me.team : '';
    }
    return { type: 'VJ', team: team };
  }
  return { type: 'ADMIN', policy: auth.policy };
}

/** ใช้ใน getShiftCalendar: รายการของเดือนนั้น */
function aceCalendarEventsForMonth_(monthKey, auth) {
  var first = monthKey + '-01';
  var last = aceAddDays_(aceAddDays_(first, 31).slice(0, 7) + '-01', -1);
  return aceFilterCalendarEvents_(aceReadCalendarEvents_(), first, last, aceEventViewer_(auth));
}

/** ตรวจข้อมูลที่แอดมินส่งมา; คืนข้อความ error หรือ '' */
function aceValidateCalendarEvent_(payload, policy) {
  payload = payload || {};
  var type = cleanStr_(payload.type).toUpperCase();
  if (!ACE_EVENT_TYPES_[type]) return 'เลือกประเภท (วันหยุด หรือ กิจกรรม/แจ้งเตือน)';
  var date = cleanStr_(payload.date), end = cleanStr_(payload.endDate || payload.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'เลือกวันที่';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end) || end < date) return 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม';
  if (aceAddDays_(date, ACE_EVENT_MAX_DAYS_) < end) return 'กำหนดได้ไม่เกิน ' + ACE_EVENT_MAX_DAYS_ + ' วันต่อรายการ';
  if (type === 'EVENT' && cleanStr_(payload.time) && !aceEventTimeText_(payload.time)) return 'รูปแบบเวลาไม่ถูกต้อง';
  if (!cleanStr_(payload.title)) return 'กรอกชื่อรายการ';
  if (cleanStr_(payload.title).length > 80) return 'ชื่อรายการยาวเกิน 80 ตัวอักษร';
  if (cleanStr_(payload.detail).length > 300) return 'รายละเอียดยาวเกิน 300 ตัวอักษร';
  var team = cleanStr_(payload.team);
  if (policy && policy.custom && policy.allowedTeams && policy.allowedTeams.length) {
    if (!team) return 'บัญชีนี้เพิ่มได้เฉพาะทีมที่ดูแล กรุณาเลือกทีม';
    if (!adminTeamAllowed_(policy, team)) return 'บัญชีนี้ไม่มีสิทธิ์ในทีมนี้';
  }
  return '';
}

function aceEventAdminAuth_(sessionToken, ipAddress) {
  var auth = aceRequireAnySession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  if (auth.type !== 'ADMIN') return { success: false, message: 'เฉพาะแอดมินเท่านั้นที่เพิ่ม/ลบรายการในปฏิทินได้' };
  return auth;
}

function saveCalendarEvent(payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บันทึกรายการปฏิทิน', function() {
    var auth = aceEventAdminAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var error = aceValidateCalendarEvent_(payload, auth.policy);
    if (error) return { success: false, message: error };
    var type = cleanStr_(payload.type).toUpperCase();
    var date = cleanStr_(payload.date), end = cleanStr_(payload.endDate || payload.date);
    var time = type === 'EVENT' ? aceEventTimeText_(payload.time) : '';
    var id = cleanStr_(payload.id);
    var row = [id || ('EV' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyMMddHHmmss') + Math.floor(Math.random() * 900 + 100)),
      "'" + date, "'" + end, time ? "'" + time : '', type, cleanStr_(payload.title), cleanStr_(payload.detail), cleanStr_(payload.team),
      auth.session.userName, Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss')];
    var lock = aceTryScriptLock_(8000);
    if (!lock) return { success: false, code: 'BUSY', message: ACE_BUSY_MESSAGE_ };
    try {
      var sheet = aceGetEventSheet_(true);
      if (id) {
        var events = aceReadCalendarEvents_(true);
        var values = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues() : [];
        var idx = -1;
        for (var i = 0; i < values.length; i++) if (cleanStr_(values[i][0]) === id) { idx = i; break; }
        var old = events.filter(function(e) { return e.id === id; })[0];
        if (idx < 0 || !old) return { success: false, message: 'ไม่พบรายการนี้ (อาจถูกลบไปแล้ว)' };
        if (old.team && !adminTeamAllowed_(auth.policy, old.team)) return { success: false, message: 'บัญชีนี้ไม่มีสิทธิ์แก้รายการของทีมนี้' };
        if (!old.team && auth.policy && auth.policy.custom && auth.policy.allowedTeams.length) return { success: false, message: 'รายการของทุกทีมแก้ได้เฉพาะแอดมินที่ดูแลทุกทีม' };
        sheet.getRange(idx + 2, 1, 1, row.length).setValues([row]);
      } else {
        sheet.appendRow(row);
      }
      aceTouchSheet_(sheet);
    } finally { lock.releaseLock(); }
    writeLog_('ADMIN', auth.session.userName, id ? 'CALENDAR_EVENT_UPDATED' : 'CALENDAR_EVENT_ADDED', ACE_EVENT_TYPES_[type] + ' · ' + cleanStr_(payload.title) + ' · ' + date + (end !== date ? ' ถึง ' + end : '') + (time ? ' ' + time : '') + (cleanStr_(payload.team) ? ' · ทีม ' + cleanStr_(payload.team) : ' · ทุกทีม'), ipAddress, deviceInfo);
    return { success: true, id: row[0], message: id ? 'แก้ไขรายการแล้ว' : 'เพิ่มลงปฏิทินแล้ว' };
  });
}

function deleteCalendarEvent(eventId, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('ลบรายการปฏิทิน', function() {
    var auth = aceEventAdminAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var id = cleanStr_(eventId);
    if (!id) return { success: false, message: 'ไม่พบรายการ' };
    var lock = aceTryScriptLock_(8000);
    if (!lock) return { success: false, code: 'BUSY', message: ACE_BUSY_MESSAGE_ };
    var removed;
    try {
      var sheet = aceGetEventSheet_(false);
      if (!sheet || sheet.getLastRow() < 2) return { success: false, message: 'ไม่พบรายการ' };
      var values = sheet.getRange(1, 1, sheet.getLastRow(), ACE_EVENT_HEADERS_.length).getValues();
      for (var i = 1; i < values.length; i++) {
        if (cleanStr_(values[i][0]) !== id) continue;
        removed = aceEventFromRow_(values[i]);
        if (removed.team && !adminTeamAllowed_(auth.policy, removed.team)) return { success: false, message: 'บัญชีนี้ไม่มีสิทธิ์ลบรายการของทีมนี้' };
        if (!removed.team && auth.policy && auth.policy.custom && auth.policy.allowedTeams.length) return { success: false, message: 'รายการของทุกทีมลบได้เฉพาะแอดมินที่ดูแลทุกทีม' };
        sheet.deleteRow(i + 1);
        aceTouchSheet_(sheet);
        break;
      }
    } finally { lock.releaseLock(); }
    if (!removed) return { success: false, message: 'ไม่พบรายการ (อาจถูกลบไปแล้ว)' };
    writeLog_('ADMIN', auth.session.userName, 'CALENDAR_EVENT_DELETED', removed.typeLabel + ' · ' + removed.title + ' · ' + removed.date, ipAddress, deviceInfo);
    return { success: true, message: 'ลบรายการแล้ว' };
  });
}

/** รายการสำหรับกระดิ่ง: ที่จะถึงภายใน 3 วัน (รวมวันนี้) */
function aceCalendarEventNotifications_(auth, now) {
  var todayKey = aceDateKey_(now);
  var events = aceFilterCalendarEvents_(aceReadCalendarEvents_(), todayKey, aceAddDays_(todayKey, ACE_EVENT_NOTIFY_AHEAD_DAYS_), aceEventViewer_(auth));
  return events.map(function(e) {
    var when = e.date === todayKey ? 'วันนี้' : (e.date === aceAddDays_(todayKey, 1) ? 'พรุ่งนี้' : e.date);
    if (e.date < todayKey) when = 'ถึง ' + e.endDate;
    return {
      id: 'event:' + e.id + ':' + e.date + ':' + (e.time || ''), kind: e.type === 'HOLIDAY' ? 'success' : 'info', icon: e.type === 'HOLIDAY' ? '🎌' : '⏰',
      title: (e.type === 'HOLIDAY' ? 'วันหยุด: ' : 'แจ้งเตือน: ') + e.title,
      body: when + (e.time ? ' เวลา ' + e.time + ' น.' : '') + (e.endDate !== e.date && e.date >= todayKey ? ' ถึง ' + e.endDate : '') + (e.team ? ' · ทีม ' + e.team : '') + (e.detail ? ' · ' + e.detail.slice(0, 100) : ''),
      at: aceBangkokMillis_(e.date + (e.time ? ' ' + e.time : '')) || now.getTime(), view: auth.type === 'VJ' ? 'shifts' : 'shiftCalendar',
      event: { id: e.id, date: e.date, time: e.time, title: e.title, team: e.team, detail: e.detail.slice(0, 100) }
    };
  });
}
