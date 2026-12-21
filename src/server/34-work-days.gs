// =====================================================================
// 📅 วันทำงาน / วัน OFF / วันหยุด (Holiday)
// - วันทำงานของแต่ละทีมอ่านจากชีต Shift_Settings (สเปรดชีต attendance) คอลัมน์ WORK_DAYS
//   ตัวเลข 1 = จันทร์, 2 = อังคาร ... 7 = อาทิตย์ เช่น "1,2,3,4,5" หรือ "1-5" หรือ "12345"
// - วันหยุดอ่านจากชีต Calendar_Events (Type = HOLIDAY)
// - วันไหนไม่อยู่ใน WORK_DAYS = OFF; ทีมที่ไม่ได้ตั้ง WORK_DAYS ถือว่าทำงานทุกวัน
// =====================================================================

/** แปลงค่า WORK_DAYS เป็นรายการวัน ISO (1=จันทร์ ... 7=อาทิตย์) เรียงและไม่ซ้ำ */
function aceParseWorkDays_(value) {
  var text = cleanStr_(value);
  if (!text) return [];
  var days = {};
  text.replace(/([1-7])\s*[-–~]\s*([1-7])/g, function(_, a, b) {
    a = Number(a); b = Number(b);
    for (var d = Math.min(a, b); d <= Math.max(a, b); d++) days[d] = 1;
    return ' ';
  }).replace(/[1-7]/g, function(d) { days[Number(d)] = 1; return ''; });
  return Object.keys(days).map(Number).sort(function(a, b) { return a - b; });
}

/** { ชื่อทีม(ตัวเล็ก): [1..7] } จาก Shift_Settings */
function aceReadTeamWorkDays_() {
  var out = {};
  var ss = getAttendanceSourceSpreadsheet_();
  var sheet = ss && aceSheetByName_(ss, 'Shift_Settings');
  if (!sheet) return out;
  var values = getCachedSheetValues_(sheet, 'shift_settings', 20, 300);
  var head = (values[0] || []).map(function(v) { return cleanStr_(v).toUpperCase().replace(/[\s_-]+/g, ''); });
  var teamCol = head.indexOf('TEAM'), daysCol = head.indexOf('WORKDAYS');
  if (teamCol < 0 || daysCol < 0) return out;
  for (var r = 1; r < values.length; r++) {
    var team = cleanStr_(values[r][teamCol]).toLowerCase();
    var days = aceParseWorkDays_(values[r][daysCol]);
    if (team && days.length) out[team] = days;
  }
  return out;
}

/** ข้อมูลวันทำงาน + วันหยุดของเดือน สำหรับระบายสีตารางยอดรายวันและปฏิทิน */
function getWorkDayInfo(monthKey, sessionToken, ipAddress) {
  try {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    monthKey = /^\d{4}-\d{2}$/.test(cleanStr_(monthKey)) ? cleanStr_(monthKey) : Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM');
    var holidays = aceCalendarEventsForMonth_(monthKey, auth).filter(function(e) { return e.type === 'HOLIDAY'; }).map(function(e) {
      return { date: e.date, endDate: e.endDate || e.date, team: e.team || '', title: e.title };
    });
    return { success: true, month: monthKey, teams: aceReadTeamWorkDays_(), holidays: holidays };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: 'โหลดวันทำงานไม่สำเร็จ: ' + cleanStr_(err && err.message) };
  }
}
