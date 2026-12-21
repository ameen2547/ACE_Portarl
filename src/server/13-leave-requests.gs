// =====================================================================
// 📝 ยื่นลางาน / ขอสลับกะ และการอนุมัติของแอดมิน
// ผลที่อนุมัติแล้วถูกนำไปแสดงในข้อมูลเวลาเข้า–ออกงานตอนอ่าน (ไม่เขียนทับข้อมูลสแกนนิ้ว)
// =====================================================================
var ACE_LEAVE_SHEET_NAME_ = 'Leave_Requests';
var ACE_LEAVE_HEADERS_ = ['Request_ID', 'Created_At', 'Employee_ID', 'Stage_Name', 'Team', 'Request_Type', 'Leave_Type', 'Start_Date', 'End_Date', 'Swap_With', 'Own_Shift', 'Swap_Shift', 'Reason', 'Status', 'Reviewed_By', 'Reviewed_At', 'Review_Note'];
var ACE_LEAVE_TYPES_ = ['ลาป่วย', 'ลากิจ', 'ลาพักร้อน', 'ลาอื่นๆ'];
var ACE_LEAVE_STATUS_LABELS_ = { PENDING: 'รออนุมัติ', APPROVED: 'อนุมัติแล้ว', REJECTED: 'ไม่อนุมัติ', CANCELLED: 'ยกเลิกแล้ว' };
var ACE_LEAVE_MAX_DAYS_ = 31;

function aceGetLeaveSheet_(createIfMissing) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, ACE_LEAVE_SHEET_NAME_);
  if (!sheet && createIfMissing) {
    sheet = aceInsertSheet_(ss, ACE_LEAVE_SHEET_NAME_);
    sheet.appendRow(ACE_LEAVE_HEADERS_);
    sheet.getRange(1, 1, 1, ACE_LEAVE_HEADERS_.length).setFontWeight('bold').setBackground('#e0e7ff');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function aceLeaveRowToObject_(row, rowIndex) {
  var text = function(v) { return v instanceof Date ? Utilities.formatDate(v, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss') : cleanStr_(v); };
  var dateText = function(v) { return v instanceof Date ? Utilities.formatDate(v, 'Asia/Bangkok', 'yyyy-MM-dd') : cleanStr_(v); };
  var status = cleanStr_(row[13]).toUpperCase() || 'PENDING';
  return {
    rowIndex: rowIndex, id: cleanStr_(row[0]), createdAt: text(row[1]), employeeId: cleanStr_(row[2]), stageName: cleanStr_(row[3]), team: cleanStr_(row[4]) || '-',
    type: cleanStr_(row[5]).toUpperCase() === 'SWAP' ? 'SWAP' : 'LEAVE', leaveType: cleanStr_(row[6]), startDate: dateText(row[7]), endDate: dateText(row[8]) || dateText(row[7]),
    swapWith: cleanStr_(row[9]), ownShift: cleanStr_(row[10]), swapShift: cleanStr_(row[11]), reason: cleanStr_(row[12]),
    status: status, statusLabel: ACE_LEAVE_STATUS_LABELS_[status] || status, reviewedBy: cleanStr_(row[14]), reviewedAt: text(row[15]), reviewNote: cleanStr_(row[16])
  };
}

/**
 * อ่านคำขอทั้งหมด: ปกติอ่านผ่านแคช (หน้าเวลาเข้างาน ปฏิทินกะ และรายการคำขอ)
 * fresh=true ใช้ตอนจะเขียน (อยู่ใน lock) เพื่อให้เลขแถวและสถานะเป็นค่าล่าสุดจริง
 */
function aceReadLeaveRequests_(fresh) {
  var sheet = aceGetLeaveSheet_(false);
  if (!sheet) return [];
  var rows;
  if (fresh) {
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) return [];
    rows = sheet.getRange(2, 1, lastRow - 1, ACE_LEAVE_HEADERS_.length).getValues();
  } else {
    rows = getCachedSheetValues_(sheet, 'leave_requests', ACE_LEAVE_HEADERS_.length, 300).slice(1);
  }
  return rows.map(function(row, i) { return aceLeaveRowToObject_(row, i + 2); }).filter(function(r) { return r.id; });
}

/** ห่อ endpoint: Error ที่ไม่คาดคิดถูกบันทึก และผู้ใช้ได้ข้อความภาษาไทยแทนหน้าจอค้าง */
function aceSafeEndpoint_(label, work) {
  var started = Date.now();
  try {
    var result = work();
    try { if (typeof aceLineFlush_ === 'function') aceLineFlush_(); } catch (ignoreLine) {}
    try { aceRecordServerPerf_(label, Date.now() - started, !!(result && result.success === false)); } catch (ignore) {}
    return result;
  } catch (err) {
    try { aceRecordServerPerf_(label, Date.now() - started, true); } catch (ignore) {}
    aceCaptureServerError_(err, label);
    return { success: false, message: label + 'ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' };
  }
}

/** รายชื่อพนักงานจากชีต vj mc all (หาแถวหัวตารางอัตโนมัติ) */
function aceReadRoster_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, 'vj mc all') || aceSheetByName_(ss, 'VJ MC ALL') || aceSheetByName_(ss, 'vj_mc_all');
  if (!sheet) return [];
  var rows = getCachedSheetValues_(sheet, 'vj_roster', 14, 120) || [];
  var headerRow = 0, idx = { stage: 1, name: 0, team: 2, role: 3, shift: 5, status: 12, employeeId: 13 };
  for (var r = 0; r < Math.min(rows.length, 5); r++) {
    var found = false;
    (rows[r] || []).forEach(function(cell, c) {
      var h = cleanStr_(cell).toUpperCase().replace(/[\s_-]+/g, '');
      if (h === 'STAGENAME' || h === 'STGENAME' || h === 'ชื่อการแสดง') { idx.stage = c; found = true; }
      if (h === 'TEAM' || h === 'ทีม') idx.team = c;
      if (h === 'ROLE' || h === 'ตำแหน่ง') idx.role = c;
      if (h === 'SHIFT' || h === 'เวลาทำงาน') idx.shift = c;
      if (h === 'EMPLOYMENTSTATUS' || h === 'สถานะการทำงาน') idx.status = c;
      if (['EMPLOYEEID', 'EMPID', 'STAFFID', 'รหัสพนักงาน', 'รหัสบุคลากร'].indexOf(h) >= 0) idx.employeeId = c;
    });
    if (found) { headerRow = r; break; }
  }
  var list = [];
  for (var i = headerRow + 1; i < rows.length; i++) {
    var row = rows[i] || [];
    var stage = cleanStr_(row[idx.stage]);
    if (!stage || isResignedStatus_(row[idx.status])) continue;
    list.push({ stageName: stage, team: cleanStr_(row[idx.team]) || '-', role: cleanStr_(row[idx.role]), shift: cleanStr_(row[idx.shift]) || '-', employeeId: cleanStr_(row[idx.employeeId]), status: cleanStr_(row[idx.status]) });
  }
  return list;
}

function aceIsOwnLeave_(request, session) {
  var sameName = normalizeMappingVjOwner_(request.stageName) === normalizeMappingVjOwner_(session.userName);
  if (!sameName) return false;
  return !session.employeeId || !request.employeeId || cleanStr_(request.employeeId).toLowerCase() === cleanStr_(session.employeeId).toLowerCase();
}

function aceLeaveDayCount_(startKey, endKey) {
  var a = aceParseDateKey_(startKey), b = aceParseDateKey_(endKey);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86400000) + 1;
}

function aceLeaveForClient_(r) {
  var copy = {};
  Object.keys(r).forEach(function(k) { if (k !== 'rowIndex') copy[k] = r[k]; });
  copy.days = aceLeaveDayCount_(r.startDate, r.endDate);
  return copy;
}

function getMyLeaveRequests(sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดคำขอ', function() { return getMyLeaveRequestsImpl_(sessionToken, ipAddress); });
}

function getMyLeaveRequestsImpl_(sessionToken, ipAddress) {
  var auth = requireSession_(sessionToken, 'VJ', ipAddress);
  if (!auth.success) return auth;
  var session = auth.session;
  var roster = aceReadRoster_();
  var me = roster.filter(function(p) { return normalizeMappingVjOwner_(p.stageName) === normalizeMappingVjOwner_(session.userName); })[0] || { shift: '-', team: session.team || '-' };
  var team = cleanStr_(session.team || me.team);
  var teammates = roster.filter(function(p) {
    return normalizeMappingVjOwner_(p.team) === normalizeMappingVjOwner_(team) && normalizeMappingVjOwner_(p.stageName) !== normalizeMappingVjOwner_(session.userName);
  }).map(function(p) { return { stageName: p.stageName, shift: p.shift }; }).sort(function(a, b) { return a.stageName.localeCompare(b.stageName); });
  var list = aceReadLeaveRequests_().filter(function(r) {
    return aceIsOwnLeave_(r, session) || (r.type === 'SWAP' && normalizeMappingVjOwner_(r.swapWith) === normalizeMappingVjOwner_(session.userName));
  }).map(function(r) { var c = aceLeaveForClient_(r); c.isMine = aceIsOwnLeave_(r, session); return c; });
  list.sort(function(a, b) { return a.createdAt < b.createdAt ? 1 : -1; });
  return { success: true, list: list.slice(0, 100), teammates: teammates, myShift: me.shift || '-', team: team, leaveTypes: ACE_LEAVE_TYPES_ };
}

/** ตรวจสอบคำขอ คืนข้อความ Error หรือ '' ถ้าถูกต้อง (แยกไว้เพื่อทดสอบได้) */
function aceValidateLeavePayload_(payload, todayKey) {
  if (!payload || typeof payload !== 'object') return 'ข้อมูลคำขอไม่ถูกต้อง';
  var type = cleanStr_(payload.type).toUpperCase();
  if (type === 'SWAP') return 'ปิดการขอสลับกะแล้ว ยื่นได้เฉพาะคำขอลางาน';
  if (type !== 'LEAVE') return 'เลือกประเภทคำขอ';
  var start = cleanStr_(payload.startDate), end = type === 'SWAP' ? start : cleanStr_(payload.endDate || payload.startDate);
  if (!aceParseDateKey_(start) || !aceParseDateKey_(end)) return 'กรุณาเลือกวันที่ให้ถูกต้อง';
  if (end < start) return 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม';
  if (aceLeaveDayCount_(start, end) > ACE_LEAVE_MAX_DAYS_) return 'ยื่นได้ครั้งละไม่เกิน ' + ACE_LEAVE_MAX_DAYS_ + ' วัน';
  if (start < aceAddDays_(todayKey, -30)) return 'ยื่นย้อนหลังได้ไม่เกิน 30 วัน';
  if (start > aceAddDays_(todayKey, 180)) return 'ยื่นล่วงหน้าได้ไม่เกิน 180 วัน';
  if (type === 'LEAVE' && ACE_LEAVE_TYPES_.indexOf(cleanStr_(payload.leaveType)) < 0) return 'เลือกประเภทการลา';
  if (type === 'SWAP' && !cleanStr_(payload.swapWith)) return 'เลือกเพื่อนที่ต้องการสลับกะ';
  var reason = cleanStr_(payload.reason);
  if (reason.length < 3) return 'กรุณาระบุเหตุผลอย่างน้อย 3 ตัวอักษร';
  if (reason.length > 500) return 'เหตุผลยาวได้ไม่เกิน 500 ตัวอักษร';
  return '';
}

function submitLeaveRequest(payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('ส่งคำขอ', function() { return submitLeaveRequestImpl_(payload, sessionToken, ipAddress, deviceInfo); });
}

function submitLeaveRequestImpl_(payload, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSession_(sessionToken, 'VJ', ipAddress);
  if (!auth.success) return auth;
  var session = auth.session;
  var todayKey = aceDateKey_(new Date());
  var error = aceValidateLeavePayload_(payload, todayKey);
  if (error) return { success: false, message: error };
  var type = cleanStr_(payload.type).toUpperCase();
  var start = cleanStr_(payload.startDate), end = type === 'SWAP' ? start : cleanStr_(payload.endDate || payload.startDate);
  var roster = aceReadRoster_();
  var me = roster.filter(function(p) { return normalizeMappingVjOwner_(p.stageName) === normalizeMappingVjOwner_(session.userName); })[0] || { shift: '-', team: session.team || '-' };
  var team = cleanStr_(session.team || me.team) || '-';
  var swapWith = '', swapShift = '';
  if (type === 'SWAP') {
    var mate = roster.filter(function(p) { return normalizeMappingVjOwner_(p.stageName) === normalizeMappingVjOwner_(payload.swapWith) && normalizeMappingVjOwner_(p.team) === normalizeMappingVjOwner_(team); })[0];
    if (!mate || normalizeMappingVjOwner_(mate.stageName) === normalizeMappingVjOwner_(session.userName)) return { success: false, message: 'สลับกะได้เฉพาะกับเพื่อนในทีมเดียวกัน' };
    swapWith = mate.stageName; swapShift = mate.shift || '-';
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { success: false, message: 'มีผู้ใช้งานพร้อมกันจำนวนมาก กรุณาลองใหม่' };
  try {
    var existing = aceReadLeaveRequests_(true).filter(function(r) { return aceIsOwnLeave_(r, session) && (r.status === 'PENDING' || r.status === 'APPROVED'); });
    var overlap = existing.filter(function(r) { return r.startDate <= end && r.endDate >= start; })[0];
    if (overlap) return { success: false, message: 'มีคำขอ' + (overlap.type === 'SWAP' ? 'สลับกะ' : 'ลา') + 'ในช่วงวันที่นี้แล้ว (' + overlap.statusLabel + ')' };
    if (existing.filter(function(r) { return r.status === 'PENDING'; }).length >= 10) return { success: false, message: 'มีคำขอรออนุมัติครบ 10 รายการแล้ว' };
    var sheet = aceGetLeaveSheet_(true);
    var id = 'LV' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyMMddHHmmss') + Math.floor(Math.random() * 900 + 100);
    var now = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    // เก็บวันที่เป็นข้อความเพื่อไม่ให้ Sheets แปลงเป็นเวลาท้องถิ่น
    sheet.appendRow([id, now, session.employeeId || '', session.userName, team, type, type === 'LEAVE' ? cleanStr_(payload.leaveType) : '', "'" + start, "'" + end, swapWith, me.shift || '-', swapShift, cleanStr_(payload.reason), 'PENDING', '', '', '']);
    aceTouchSheet_(sheet);
    writeLog_('VJ', session.userName, type === 'SWAP' ? 'SHIFT_SWAP_REQUESTED' : 'LEAVE_REQUESTED', (type === 'SWAP' ? 'ขอสลับกะกับ ' + swapWith : cleanStr_(payload.leaveType)) + ' ' + start + (end !== start ? ' ถึง ' + end : ''), ipAddress, deviceInfo);
  } finally {
    lock.releaseLock();
  }
  var result = getMyLeaveRequests(sessionToken, ipAddress);
  result.message = 'ส่งคำขอแล้ว รอแอดมินอนุมัติ';
  return result;
}

function cancelLeaveRequest(requestId, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('ยกเลิกคำขอ', function() { return cancelLeaveRequestImpl_(requestId, sessionToken, ipAddress, deviceInfo); });
}

function cancelLeaveRequestImpl_(requestId, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSession_(sessionToken, 'VJ', ipAddress);
  if (!auth.success) return auth;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { success: false, message: 'กรุณาลองใหม่อีกครั้ง' };
  try {
    var request = aceReadLeaveRequests_(true).filter(function(r) { return r.id === cleanStr_(requestId); })[0];
    if (!request || !aceIsOwnLeave_(request, auth.session)) return { success: false, message: 'ไม่พบคำขอนี้' };
    if (request.status !== 'PENDING') return { success: false, message: 'ยกเลิกได้เฉพาะคำขอที่รออนุมัติ' };
    var sheet = aceGetLeaveSheet_(false);
    sheet.getRange(request.rowIndex, 14, 1, 4).setValues([['CANCELLED', auth.session.userName, Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss'), 'ผู้ยื่นยกเลิกเอง']]);
    aceTouchSheet_(sheet);
    writeLog_('VJ', auth.session.userName, 'LEAVE_REQUEST_CANCELLED', 'ยกเลิกคำขอ ' + request.id, ipAddress, deviceInfo);
  } finally {
    lock.releaseLock();
  }
  var result = getMyLeaveRequests(sessionToken, ipAddress);
  result.message = 'ยกเลิกคำขอแล้ว';
  return result;
}

function getLeaveRequestsForAdmin(options, sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดคำขอ', function() { return getLeaveRequestsForAdminImpl_(options, sessionToken, ipAddress); });
}

function getLeaveRequestsForAdminImpl_(options, sessionToken, ipAddress) {
  var auth = requireAdminView_(sessionToken, ipAddress, 'leaveRequests');
  if (!auth.success) return auth;
  options = options && typeof options === 'object' ? options : {};
  var status = cleanStr_(options.status).toUpperCase();
  var month = /^\d{4}-\d{2}$/.test(cleanStr_(options.month)) ? cleanStr_(options.month) : '';
  var query = cleanStr_(options.query).toLowerCase().slice(0, 60);
  var all = aceReadLeaveRequests_().filter(function(r) { return adminTeamAllowed_(auth.policy, r.team) && adminVjAllowed_(auth.policy, r.stageName, r.team); });
  var counts = { PENDING: 0, APPROVED: 0, REJECTED: 0, CANCELLED: 0 };
  all.forEach(function(r) { if (counts[r.status] !== undefined) counts[r.status]++; });
  var list = all.filter(function(r) {
    if (status && status !== 'ALL' && r.status !== status) return false;
    if (month && r.startDate.slice(0, 7) !== month && r.endDate.slice(0, 7) !== month) return false;
    if (query && (r.stageName + ' ' + r.team + ' ' + r.swapWith + ' ' + r.reason).toLowerCase().indexOf(query) < 0) return false;
    return true;
  });
  list.sort(function(a, b) {
    if ((a.status === 'PENDING') !== (b.status === 'PENDING')) return a.status === 'PENDING' ? -1 : 1;
    return a.createdAt < b.createdAt ? 1 : -1;
  });
  return { success: true, list: list.slice(0, 300).map(aceLeaveForClient_), total: list.length, counts: counts };
}

function reviewLeaveRequest(requestId, decision, note, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บันทึกผลการพิจารณา', function() { return reviewLeaveRequestImpl_(requestId, decision, note, sessionToken, ipAddress, deviceInfo); });
}

function reviewLeaveRequestImpl_(requestId, decision, note, sessionToken, ipAddress, deviceInfo) {
  var auth = requireAdminView_(sessionToken, ipAddress, 'leaveRequests');
  if (!auth.success) return auth;
  decision = cleanStr_(decision).toUpperCase();
  if (decision !== 'APPROVE' && decision !== 'REJECT') return { success: false, message: 'คำสั่งไม่ถูกต้อง' };
  note = cleanStr_(note).slice(0, 300);
  if (decision === 'REJECT' && !note) return { success: false, message: 'กรุณาระบุเหตุผลที่ไม่อนุมัติ' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { success: false, message: 'กรุณาลองใหม่อีกครั้ง' };
  try {
    var request = aceReadLeaveRequests_(true).filter(function(r) { return r.id === cleanStr_(requestId); })[0];
    if (!request) return { success: false, message: 'ไม่พบคำขอนี้' };
    if (!adminTeamAllowed_(auth.policy, request.team) || !adminVjAllowed_(auth.policy, request.stageName, request.team)) return { success: false, message: 'บัญชีนี้ไม่มีสิทธิ์จัดการคำขอของทีมนี้' };
    if (request.status !== 'PENDING') return { success: false, message: 'คำขอนี้ถูกดำเนินการไปแล้ว (' + request.statusLabel + ')' };
    var status = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    aceGetLeaveSheet_(false).getRange(request.rowIndex, 14, 1, 4).setValues([[status, auth.session.userName, Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss'), note]]);
    aceTouchSheet_(aceGetLeaveSheet_(false));
    writeLog_('ADMIN', auth.session.userName, status === 'APPROVED' ? 'LEAVE_REQUEST_APPROVED' : 'LEAVE_REQUEST_REJECTED', request.stageName + ' · ' + (request.type === 'SWAP' ? 'สลับกะกับ ' + request.swapWith : request.leaveType) + ' ' + request.startDate + (request.endDate !== request.startDate ? ' ถึง ' + request.endDate : ''), ipAddress, deviceInfo);
  } finally {
    lock.releaseLock();
  }
  try { aceLineNotifyLeaveDecision_(request, status, note); } catch (lineErr) { aceCaptureServerError_(lineErr); }
  var result = getLeaveRequestsForAdmin({ status: 'PENDING' }, sessionToken, ipAddress);
  result.message = decision === 'APPROVE' ? 'อนุมัติแล้ว ผลจะแสดงในหน้าเวลาเข้า–ออกงาน' : 'บันทึกว่าไม่อนุมัติแล้ว';
  return result;
}

/**
 * นำคำขอที่อนุมัติแล้วมาแสดงในข้อมูลเวลาเข้า–ออกงาน
 * - ลา: วันที่ไม่มีข้อมูลสแกนจะแสดงเป็น "ลา · ประเภท" และวันที่ถูกนับว่าขาดงานจะเปลี่ยนเป็นลา
 * - สลับกะ: เปลี่ยนกะของทั้งสองคนในวันนั้น แล้วคำนวณสาย/ตรงเวลาใหม่
 */
function aceApplyApprovedRequestsToAttendance_(recordsByKey, approved, filterMonth, filterVJ, shiftMap) {
  var inMonth = function(dateKey) {
    if (!filterMonth) return true;
    return attendanceMonthFromDate_(dateKey) === filterMonth || dateKey.substring(0, 7) === filterMonth;
  };
  var applyShift = function(name, dateKey, shift, request) {
    var key = dateKey + '|' + name.toLowerCase();
    var record = recordsByKey[key];
    if (!record || !shift || shift === '-') return;
    var metrics = calculateAttendanceMetrics_(record.clockIn, record.clockOut, shift);
    record.scheduledShift = shift;
    record.lateMinutes = metrics.lateMinutes;
    if (!/^ลา/.test(cleanStr_(record.status))) record.status = metrics.status;
    record.note = 'สลับกะ (คำขอ ' + request.id + ')';
  };
  approved.forEach(function(request) {
    if (request.status !== 'APPROVED') return;
    if (request.type === 'SWAP') {
      if (!inMonth(request.startDate)) return;
      if (!filterVJ || filterVJ === request.stageName.toLowerCase()) applyShift(request.stageName, request.startDate, request.swapShift, request);
      if (!filterVJ || filterVJ === request.swapWith.toLowerCase()) applyShift(request.swapWith, request.startDate, request.ownShift, request);
      return;
    }
    if (filterVJ && filterVJ !== request.stageName.toLowerCase()) return;
    var days = Math.min(ACE_LEAVE_MAX_DAYS_, aceLeaveDayCount_(request.startDate, request.endDate));
    for (var d = 0; d < days; d++) {
      var dateKey = aceAddDays_(request.startDate, d);
      if (!inMonth(dateKey)) continue;
      var key = dateKey + '|' + request.stageName.toLowerCase();
      var label = 'ลา · ' + (request.leaveType || 'ลา');
      var existing = recordsByKey[key];
      if (existing) {
        if (existing.status === 'ขาดงาน' || (!existing.clockIn && !existing.clockOut)) { existing.status = label; existing.lateMinutes = 0; existing.note = 'คำขอ ' + request.id; }
        continue;
      }
      var mapped = (shiftMap || {})[request.stageName.toLowerCase()] || {};
      recordsByKey[key] = {
        id: request.id + '_' + d, rowIndex: 0, date: dateKey, monthYear: attendanceMonthFromDate_(dateKey), vjName: request.stageName,
        team: mapped.team && mapped.team !== '-' ? mapped.team : request.team, scheduledShift: mapped.shift || request.ownShift || '-',
        clockIn: '', clockOut: '', workHours: 0, lateMinutes: 0, status: label, source: 'Leave_Request',
        createdBy: request.reviewedBy || '-', createdAt: request.reviewedAt || '-', note: request.reason
      };
    }
  });
  return recordsByKey;
}
