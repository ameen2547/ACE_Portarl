/**
 * ACE Connect: each person's monthly KPI, for the page "ข้อมูลรายคน" there (docs/ACE_CONNECT.md).
 *
 * Off until a Super Admin turns it on. Sends stage name, team, role, diamonds, target, progress, work days and leave days.
 * Never the PIN, phone, TikTok ID, pay or bonus. A request always holds the whole month: people who left the month's sheet
 * disappear there too. This month and the last one are read every hour, and only a month that changed is sent.
 */
var ACE_DATA_PROP_ = 'ACE_CONNECT_DATA_V1'; // { on, by, at, ok, message, target, sent: { 'yyyy-MM-01': fingerprint } }
var ACE_DATA_HANDLER_ = 'runAceConnectData';
var ACE_DATA_MAX_PEOPLE_ = 1000;
var ACE_DATA_COLUMNS_ = [
  { key: 'diamond', label: 'Diamond' }, { key: 'target', label: 'เป้าหมาย' }, { key: 'progress', label: 'ความคืบหน้า', unit: '%' },
  { key: 'work_days', label: 'วันทำงาน', unit: 'วัน' }, { key: 'leave_days', label: 'วันลา', unit: 'วัน' }, { key: 'role', label: 'ตำแหน่ง' }
];
var ACE_DATA_ERRORS_ = {
  INVALID_API_KEY: 'API key ใช้ไม่ได้ หมดอายุ หรือถูกยกเลิก',
  UNAUTHORIZED: 'API key ใช้ไม่ได้ หมดอายุ หรือถูกยกเลิก',
  IP_NOT_ALLOWED: 'API key นี้จำกัด IP ไว้ ให้ลบรายการ IP ออก',
  FORBIDDEN: 'API key นี้ยังไม่ผูกกับ ACE Portal ในหน้า ระบบ ACE ของ ACE Connect',
  NOT_FOUND: 'ต้องอัปเดต ACE Connect ก่อน รุ่นที่ใช้อยู่ยังรับข้อมูลรายคนไม่ได้',
  RATE_LIMITED: 'ส่งถี่เกินไป ระบบจะส่งใหม่ในรอบถัดไป',
  QUOTA_PROTECTED: 'ACE Connect ใช้โควตาฟรีของวันนี้ครบแล้ว ระบบจะส่งใหม่ในรอบถัดไป'
};

function aceDataRead_() {
  try { return JSON.parse(aceScriptProps_().getProperty(ACE_DATA_PROP_) || '{}') || {}; } catch (e) { return {}; }
}

function aceDataNow_() { return Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss'); }

/** Returns '' when ACE Connect took it, otherwise why not. */
function aceDataPut_(config, path, body) {
  var status = 0, reply = null;
  try {
    var response = UrlFetchApp.fetch(config.site + '/api/v1/systems/' + path, {
      method: 'put', contentType: 'application/json', muteHttpExceptions: true, followRedirects: false,
      headers: { Authorization: 'Bearer ' + config.key }, payload: JSON.stringify(body)
    });
    status = response.getResponseCode();
    reply = JSON.parse(response.getContentText() || '{}');
  } catch (e) { console.warn('ACE Connect data: HTTP ' + status + ' ' + (e.message || e)); }
  if (status === 200 && reply && reply.success === true) return '';
  var code = String(reply && reply.error && reply.error.code || '');
  return ACE_DATA_ERRORS_[code] || (code ? 'ACE Connect ไม่รับข้อมูล (' + code + ')' : 'เชื่อมต่อ ACE Connect ไม่ได้');
}

/** The people of one month's sheet, in the form ACE Connect takes. */
function aceDataMonthRecords_(sheetName) {
  var data = getAllMonthData_(sheetName);
  if (data.success === false) throw new Error(data.message);
  var number = function(value) { var n = Number(cleanStr_(value).replace(/,/g, '')); return cleanStr_(value) !== '' && isFinite(n) ? n : null; };
  var seen = Object.create(null);
  // Sorted by name: the list is ranked by diamonds, and a new order alone is no change.
  return data.list.slice().sort(function(a, b) { return a.vjName < b.vjName ? -1 : a.vjName > b.vjName ? 1 : 0; }).reduce(function(out, item) {
    var team = cleanStr_(item.team) === '-' ? '' : cleanStr_(item.team).slice(0, 80);
    var id = (cleanStr_(item.employeeId) || team + '|' + cleanStr_(item.vjName)).toLowerCase().slice(0, 120);
    // The same employee can stand in two teams in one month.
    if (seen[id]) id = (team + '|' + cleanStr_(item.vjName)).toLowerCase().slice(0, 120);
    if (seen[id]) return out;
    seen[id] = true;
    out.push({ person_id: id, person_name: cleanStr_(item.vjName).slice(0, 120), team: team, values: {
      diamond: number(item.currentDiamond), target: number(item.targetDiamond), progress: number(item.progressPercent),
      work_days: number(item.workDays), leave_days: number(item.leaveDays), role: cleanStr_(item.role) === '-' ? null : cleanStr_(item.role).slice(0, 100) || null } });
    return out;
  }, []);
}

/** Sends what changed and remembers the outcome in state. Returns true when all went well. */
function aceDataSend_(state) {
  var config = aceConnectConfig_(), count = 0, failure = '';
  if (!config) failure = 'ยังไม่ได้ตั้ง ACE_CONNECT_API_KEY ใน Script Properties';
  else try {
    var target = aceSha256Hex_(config.site + config.key).slice(0, 16);
    // Another key can be another system, which has none of this yet.
    if (state.target !== target) state.sent = {};
    state.target = target;
    var sent = state.sent || {}, keep = {}, months = getAvailableMonths_(SpreadsheetApp.getActiveSpreadsheet());
    var thisMonth = aceDateKey_(new Date()).slice(0, 8) + '01', lastMonth = aceAddDays_(thisMonth, -1).slice(0, 8) + '01';
    [thisMonth, lastMonth].forEach(function(date) {
      if (sent[date]) keep[date] = sent[date];
      var sheetName = aceFindMonthSheetForDate_(date, months);
      if (failure || !sheetName) return;
      var records = aceDataMonthRecords_(sheetName), mark = aceSha256Hex_(JSON.stringify(records)).slice(0, 16);
      if (records.length > ACE_DATA_MAX_PEOPLE_) { failure = sheetName + ' มีเกิน ' + ACE_DATA_MAX_PEOPLE_ + ' คน จึงส่งไม่ได้'; return; }
      if (sent[date] !== mark && (records.length || sent[date])) {
        failure = aceDataPut_(config, 'records', { dataset: 'kpi', label: 'KPI รายเดือน', period: 'month', date: date, columns: ACE_DATA_COLUMNS_, records: records });
        if (failure) return;
        keep[date] = mark;
        count++;
      }
      if (date === thisMonth) failure = aceDataPut_(config, 'metrics', { metrics: [
        { key: 'diamond_month', label: 'Diamond เดือนนี้', value: records.reduce(function(sum, r) { return sum + (r.values.diamond || 0); }, 0) },
        { key: 'target_reached', label: 'ถึงเป้าเดือนนี้', value: records.filter(function(r) { return r.values.target > 0 && r.values.diamond >= r.values.target; }).length, unit: 'คน' }
      ] });
    });
    state.sent = keep;
  } catch (err) {
    aceRecordError_('TRIGGER', 'aceDataSend_', err, 'SYSTEM', '');
    failure = 'อ่านข้อมูล KPI ไม่สำเร็จ';
  }
  state.at = aceDataNow_();
  state.ok = !failure;
  state.message = failure || (count ? 'ส่งข้อมูลแล้ว ' + count + ' เดือน' : 'ข้อมูลตรงกันแล้ว');
  return state.ok;
}

function aceDataWrite_(state) { aceScriptProps_().setProperty(ACE_DATA_PROP_, JSON.stringify(state)); }

function aceDataResponse_(state) {
  return { success: true, on: !!state.on, ready: !!aceConnectConfig_(), at: state.at || '', ok: state.ok !== false, message: state.message || '' };
}

/** Hourly timer. A page can call it by name too, so it only runs for this project's own trigger. */
function runAceConnectData(event) {
  var uid = event && event.triggerUid ? String(event.triggerUid) : '';
  if (!uid || !ScriptApp.getProjectTriggers().some(function(t) { return String(t.getUniqueId()) === uid; })) return;
  if (!aceDataRead_().on) return;
  var job = aceAcquireJob_('ACE_CONNECT_DATA', 600, 5000);
  if (!job) return;
  try {
    var state = aceDataRead_();
    aceDataSend_(state);
    // Turned off while this was sending: keep it off.
    state.on = !!aceDataRead_().on;
    aceDataWrite_(state);
  } finally { job.releaseLock(); }
}

function getAceConnectDataForAdmin(sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  return auth.success ? aceDataResponse_(aceDataRead_()) : auth;
}

/** action: 'on' (send now, then every hour), 'send' (now) or 'off' (what ACE Connect already has stays there). */
function setAceConnectDataForAdmin(action, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  if (['on', 'send', 'off'].indexOf(action) < 0) return { success: false, message: 'คำสั่งไม่ถูกต้อง' };
  var job = null;
  if (action !== 'off') {
    if (action === 'send' && !aceDataRead_().on) return { success: false, message: 'ยังไม่ได้เปิดการส่งข้อมูล' };
    job = aceAcquireJob_('ACE_CONNECT_DATA', 600, 5000);
    if (!job) return { success: false, message: 'กำลังส่งข้อมูลอยู่ ลองใหม่อีกครั้งในอีกสักครู่' };
  }
  try {
    var state = aceDataRead_(), sent = action === 'off' || aceDataSend_(state);
    if (action === 'on' && sent || action === 'off') {
      ScriptApp.getProjectTriggers().forEach(function(t) { if (t.getHandlerFunction() === ACE_DATA_HANDLER_) ScriptApp.deleteTrigger(t); });
      if (action === 'on') ScriptApp.newTrigger(ACE_DATA_HANDLER_).timeBased().everyHours(1).create();
      state.on = action === 'on';
    }
    aceDataWrite_(state);
    writeLog_('ADMIN', auth.session.userName, 'ACE_CONNECT_DATA', action + ' · ' + (action === 'off' ? '' : state.message), ipAddress, deviceInfo);
    return aceDataResponse_(state);
  } catch (err) {
    aceRecordError_('SERVER', 'setAceConnectDataForAdmin', err, auth.session.userName, '');
    return { success: false, message: 'บันทึกไม่สำเร็จ' };
  } finally { if (job) job.releaseLock(); }
}
