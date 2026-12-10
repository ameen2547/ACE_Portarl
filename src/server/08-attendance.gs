// ------------------------------------------
// ⏰ ATTENDANCE SYSTEM MODULE
// ------------------------------------------

function getOrCreateAttendanceSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, 'Attendance_Data') || aceSheetByName_(ss, 'Attendance');
  if (!sheet) {
    sheet = aceInsertSheet_(ss, 'Attendance_Data');
    var headers = [
      'ID', 'Date', 'Month_Year', 'Stage_Name', 'Team', 'Scheduled_Shift',
      'Clock_In', 'Clock_Out', 'Work_Hours', 'Late_Minutes', 'Status', 'Source', 'Created_By', 'Created_At'
    ];
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#e2e8f0');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function formatDateStandard_(dateInput) {
  if (!dateInput) return '';
  if (dateInput instanceof Date) {
    return Utilities.formatDate(dateInput, 'Asia/Bangkok', 'yyyy-MM-dd');
  }
  var str = cleanStr_(dateInput);
  if (str.match(/^\d{4}\/\d{1,2}\/\d{1,2}$/)) {
    var ymd = str.split('/');
    return ymd[0] + '-' + ymd[1].padStart(2, '0') + '-' + ymd[2].padStart(2, '0');
  }
  if (str.match(/^\d{1,2}\/\d{1,2}\/\d{4}$/)) {
    var p = str.split('/');
    var day = p[0].padStart(2, '0');
    var month = p[1].padStart(2, '0');
    var year = p[2];
    return year + '-' + month + '-' + day;
  }
  if (str.match(/^\d{4}-\d{2}-\d{2}$/)) {
    return str;
  }
  return str;
}

var ATTENDANCE_SOURCE_SPREADSHEET_ID = '1xiQFVwPXFG9wK91vh78DYj3gaeSvJBSGmg90adatfDc';

function formatAttendanceTime_(value) {
  if (value === null || value === undefined || value === '') return '';
  if (value instanceof Date) return Utilities.formatDate(value, 'Asia/Bangkok', 'HH:mm');
  if (typeof value === 'number' && value >= 0 && value < 1) {
    var totalMinutes = Math.round(value * 1440);
    return ('0' + Math.floor(totalMinutes / 60) % 24).slice(-2) + ':' + ('0' + (totalMinutes % 60)).slice(-2);
  }
  var raw = cleanStr_(value);
  var match = raw.match(/(\d{1,2}):(\d{2})(?::\d{2})?/);
  return match ? ('0' + match[1]).slice(-2) + ':' + match[2] : raw;
}

function attendanceMonthFromDate_(dateText) {
  var m = cleanStr_(dateText).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  var date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
  return Utilities.formatDate(date, 'Asia/Bangkok', 'MMMM yyyy').toUpperCase();
}

function getAttendanceSourceSpreadsheet_() {
  return aceOpenSpreadsheet_('attendance');
}

function getVJShiftMap_(selectedMonth, attendanceSpreadsheet) {
  var map = {};
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();

    var vjSheet = aceSheetByName_(ss, 'vj mc all') || aceSheetByName_(ss, 'VJ MC ALL') || aceSheetByName_(ss, 'vj_mc_all');
    if (vjSheet) {
      var vValues = getCachedSheetValues_(vjSheet, 'vj_roster', 13, 120);
      var hRow = vValues[0] || [];
      var stageIdx = 1, teamIdx = 2, shiftIdx = 8;
      for (var c = 0; c < hRow.length; c++) {
        var hStr = cleanStr_(hRow[c]).toUpperCase();
        if (hStr === 'STGE NAME' || hStr === 'STAGE NAME' || hStr === 'ชื่อการแสดง') stageIdx = c;
        else if (hStr === 'TEAM' || hStr === 'ทีม') teamIdx = c;
        else if (hStr === 'SHIFT' || hStr === 'เวลาทำงาน' || c === 8) shiftIdx = c;
      }
      for (var i = 1; i < vValues.length; i++) {
        var stage = cleanStr_(vValues[i][stageIdx]);
        if (stage) {
          map[stage.toLowerCase()] = {
            stageName: stage,
            team: cleanStr_(vValues[i][teamIdx]) || 'ไม่ระบุทีม',
            shift: cleanStr_(vValues[i][shiftIdx]) || '-'
          };
        }
      }
    }

    if (selectedMonth) {
      var monthSheet = aceSheetByName_(ss, selectedMonth);
      if (monthSheet) {
        var mValues = getCachedSheetValues_(monthSheet, 'month_' + selectedMonth, 37, 90);
        for (var r = 1; r < mValues.length; r++) {
          var team = cleanStr_(mValues[r][0]);
          var shift = cleanStr_(mValues[r][1]);
          var vjName = cleanStr_(mValues[r][4]);
          if (vjName) {
            var lowerName = vjName.toLowerCase();
            if (!map[lowerName]) {
              map[lowerName] = { stageName: vjName, team: team || 'ไม่ระบุทีม', shift: shift || '-' };
            } else {
              if (shift && shift !== '-') map[lowerName].shift = shift;
              if (team && team !== '-') map[lowerName].team = team;
            }
          }
        }
      }
    }

    // Shift_Settings in the attendance workbook supplies team start/end times when the ACE VJ sheet has no shift.
    var attendanceSs = attendanceSpreadsheet || getAttendanceSourceSpreadsheet_();
    var settingsSheet = aceSheetByName_(attendanceSs, 'Shift_Settings');
    if (settingsSheet) {
      var settings = getCachedSheetValues_(settingsSheet, 'shift_settings', 20, 300);
      var sh = (settings[0] || []).map(function(v) { return cleanStr_(v).toUpperCase().replace(/[\s_-]+/g, ''); });
      var teamCol = sh.indexOf('TEAM'), startCol = sh.indexOf('WORKSTART'), endCol = sh.indexOf('WORKEND');
      if (teamCol >= 0 && startCol >= 0 && endCol >= 0) {
        var teamShifts = Object.create(null);
        for (var si = 1; si < settings.length; si++) {
          var teamName = cleanStr_(settings[si][teamCol]);
          var startTime = formatAttendanceTime_(settings[si][startCol]);
          var endTime = formatAttendanceTime_(settings[si][endCol]);
          if (teamName && startTime && endTime) teamShifts[teamName.toLowerCase()] = startTime + ' - ' + endTime;
        }
        Object.keys(map).forEach(function(key) {
          if (!map[key].shift || map[key].shift === '-' || map[key].shift === 'ไม่ระบุกะ') {
            map[key].shift = teamShifts[cleanStr_(map[key].team).toLowerCase()] || map[key].shift || '-';
          }
        });
      }
    }
  } catch (err) {
    aceLog_('Error in getVJShiftMap_: ' + err.toString());
  }
  return map;
}

function parseTimeToMinutes_(timeStr) {
  if (!timeStr) return null;
  var cleaned = cleanStr_(timeStr);
  var match = cleaned.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  var hrs = parseInt(match[1], 10);
  var mins = parseInt(match[2], 10);
  return hrs * 60 + mins;
}

function calculateAttendanceMetrics_(clockIn, clockOut, shiftStr) {
  var shiftStartMins = null;
  var shiftEndMins = null;
  var shiftStartStr = '';
  var shiftEndStr = '';

  if (shiftStr && shiftStr !== '-' && shiftStr !== 'ไม่ระบุกะ') {
    var parts = shiftStr.split('-');
    if (parts.length >= 2) {
      shiftStartStr = parts[0].trim();
      shiftEndStr = parts[1].trim();
      shiftStartMins = parseTimeToMinutes_(shiftStartStr);
      shiftEndMins = parseTimeToMinutes_(shiftEndStr);
    }
  }

  if (clockIn && !clockOut && shiftEndStr) {
    clockOut = shiftEndStr;
  }

  var clockInMins = parseTimeToMinutes_(clockIn);
  var clockOutMins = parseTimeToMinutes_(clockOut);

  var lateMinutes = 0;
  if (clockInMins !== null && shiftStartMins !== null) {
    if (clockInMins > shiftStartMins) {
      lateMinutes = clockInMins - shiftStartMins;
    }
  }

  var workHours = 0;
  if (clockInMins !== null && clockOutMins !== null) {
    var diff = clockOutMins - clockInMins;
    if (diff < 0) diff += 1440;
    workHours = Math.round((diff / 60) * 100) / 100;
  }

  var status = 'ตรงเวลา';
  if (!clockIn && !clockOut) {
    status = 'ขาดงาน';
  } else if (clockInMins !== null && shiftStartMins !== null && lateMinutes > 0) {
    status = 'สาย';
  } else if (clockInMins !== null) {
    status = 'ตรงเวลา';
  } else {
    status = 'ขาดงาน';
  }

  return {
    clockOutFixed: clockOut,
    lateMinutes: lateMinutes,
    workHours: workHours,
    status: status
  };
}

function getAttendanceRecords_(selectedMonth, targetVJName) {
  try {
    var filterVJ = targetVJName ? cleanStr_(targetVJName).toLowerCase() : '';
    var filterMonth = selectedMonth ? cleanStr_(selectedMonth).toUpperCase() : '';
    var recordsByKey = Object.create(null);
    var sourceWarning = '';
    var externalSs = null;
    var shiftMap = {};

    try {
      externalSs = getAttendanceSourceSpreadsheet_();
      var logSheet = aceSheetByName_(externalSs, 'Attendance_Logs');
      if (!logSheet) throw new Error('ไม่พบชีต Attendance_Logs ในไฟล์ต้นทาง');
      shiftMap = getVJShiftMap_(selectedMonth, externalSs);
      var sourceData = getCachedSheetValues_(logSheet, 'attendance_source_' + (selectedMonth || 'all'), 1000, 15);
      if (sourceData.length > 1) {
        var headers = (sourceData[0] || []).map(function(v) { return cleanStr_(v).toUpperCase().replace(/[\s_-]+/g, ''); });
        function sourceCol(names) { for (var x = 0; x < names.length; x++) { var idx = headers.indexOf(names[x]); if (idx >= 0) return idx; } return -1; }
        var idCol = sourceCol(['LOGID','ID']);
        var nameCol = sourceCol(['NAME','STAGENAME','VJNAME']);
        var dateCol = sourceCol(['DATE','WORKDATE']);
        var inCol = sourceCol(['TIMEIN','CLOCKIN','CHECKIN']);
        var outCol = sourceCol(['TIMEOUT','CLOCKOUT','CHECKOUT']);
        var hoursCol = sourceCol(['WORKHOURS','HOURS','DURATION']);
        var statusCol = sourceCol(['STATUS','ATTENDANCESTATUS']);
        var ipCol = sourceCol(['IPADDRESS','IP']);
        var importedByCol = sourceCol(['IMPORTEDBY','CREATEDBY']);
        var importedAtCol = sourceCol(['IMPORTEDAT','CREATEDAT']);
        var deptCol = sourceCol(['DEPT','DEPARTMENT','TEAM']);
        if (nameCol < 0 || dateCol < 0 || inCol < 0 || outCol < 0) throw new Error('หัวคอลัมน์ Attendance_Logs ต้องมี Name, Date, TimeIn และ TimeOut');

        for (var i = 1; i < sourceData.length; i++) {
          var row = sourceData[i];
          var dateVal = formatDateStandard_(row[dateCol]);
          var vjName = cleanStr_(row[nameCol]);
          if (!dateVal || !vjName) continue;
          var lowerName = vjName.toLowerCase();
          var monthYear = attendanceMonthFromDate_(dateVal);
          if (filterVJ && lowerName !== filterVJ) continue;
          if (filterMonth && monthYear !== filterMonth && attendanceMonthFromDate_(dateVal) !== filterMonth && dateVal.substring(0, 7) !== filterMonth) continue;
          var mapped = shiftMap[lowerName] || { team: '-', shift: '-' };
          var clockIn = formatAttendanceTime_(row[inCol]);
          var clockOut = formatAttendanceTime_(row[outCol]);
          var metrics = calculateAttendanceMetrics_(clockIn, clockOut, mapped.shift);
          var sourceHours = hoursCol >= 0 && row[hoursCol] !== '' && row[hoursCol] !== null ? Number(row[hoursCol]) : NaN;
          var sourceStatus = statusCol >= 0 ? cleanStr_(row[statusCol]) : '';
          var key = dateVal + '|' + lowerName;
          recordsByKey[key] = {
            id: idCol >= 0 ? cleanStr_(row[idCol]) : 'SOURCE_' + (i + 1), rowIndex: i + 1,
            date: dateVal, monthYear: monthYear, vjName: vjName, team: mapped.team && mapped.team !== '-' ? mapped.team : (deptCol >= 0 ? cleanStr_(row[deptCol]) : '-') || '-',
            scheduledShift: mapped.shift || '-', clockIn: clockIn, clockOut: metrics.clockOutFixed || clockOut,
            workHours: isFinite(sourceHours) ? sourceHours : metrics.workHours,
            lateMinutes: metrics.lateMinutes, status: sourceStatus || metrics.status,
            source: 'Attendance_Logs', sourceIp: ipCol >= 0 ? cleanStr_(row[ipCol]) : '',
            createdBy: importedByCol >= 0 ? cleanStr_(row[importedByCol]) : '-',
            createdAt: importedAtCol >= 0 ? cleanStr_(row[importedAtCol]) : '-'
          };
        }
      }
    } catch (sourceErr) {
      sourceWarning = 'อ่านข้อมูลจาก Attendance_Logs ใน Spreadsheet ที่เชื่อมต่อไม่สำเร็จ: ' + sourceErr.toString() + ' โปรดตรวจสิทธิ์บัญชีเจ้าของ Web App สำหรับ Spreadsheet ID ' + ATTENDANCE_SOURCE_SPREADSHEET_ID;
      aceLog_(sourceWarning);
    }

    // Admin corrections/imports stay in the ACE workbook and override the external row by date + VJ.
    var activeSs = SpreadsheetApp.getActiveSpreadsheet();
    var localSheet = aceSheetByName_(activeSs, 'Attendance_Data') || aceSheetByName_(activeSs, 'Attendance');
    if (localSheet) {
      var localData = getCachedSheetValues_(localSheet, 'attendance_local_' + (selectedMonth || 'all'), 14, 15);
      if (localData.length > 1) {
        if (!Object.keys(shiftMap).length) shiftMap = getVJShiftMap_(selectedMonth, externalSs || undefined);
        for (var j = 1; j < localData.length; j++) {
          var r = localData[j];
          var localDate = formatDateStandard_(r[1]);
          var localName = cleanStr_(r[3]);
          var localLower = localName.toLowerCase();
          if (!localDate || !localName) continue;
          var localMonth = cleanStr_(r[2]).toUpperCase() || attendanceMonthFromDate_(localDate);
          if (filterVJ && localLower !== filterVJ) continue;
          if (filterMonth && localMonth !== filterMonth && attendanceMonthFromDate_(localDate) !== filterMonth && localDate.substring(0, 7) !== filterMonth) continue;
          var localMapped = shiftMap[localLower] || { team: cleanStr_(r[4]) || '-', shift: cleanStr_(r[5]) || '-' };
          var localIn = formatAttendanceTime_(r[6]);
          var localOut = formatAttendanceTime_(r[7]);
          var localMetrics = calculateAttendanceMetrics_(localIn, localOut, cleanStr_(r[5]) || localMapped.shift);
          recordsByKey[localDate + '|' + localLower] = {
            id: cleanStr_(r[0]), rowIndex: j + 1, date: localDate, monthYear: localMonth,
            vjName: localName, team: cleanStr_(r[4]) || localMapped.team || '-',
            scheduledShift: cleanStr_(r[5]) || localMapped.shift || '-', clockIn: localIn,
            clockOut: localMetrics.clockOutFixed || localOut,
            workHours: r[8] !== '' && r[8] !== null ? Number(r[8]) : localMetrics.workHours,
            lateMinutes: r[9] !== '' && r[9] !== null ? Number(r[9]) : localMetrics.lateMinutes,
            status: cleanStr_(r[10]) || localMetrics.status, source: cleanStr_(r[11]) || 'Manual',
            createdBy: cleanStr_(r[12]) || '-', createdAt: r[13] ? (r[13] instanceof Date ? Utilities.formatDate(r[13], 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss') : cleanStr_(r[13])) : '-'
          };
        }
      }
    }
    try {
      aceApplyApprovedRequestsToAttendance_(recordsByKey, aceReadLeaveRequests_().filter(function(r) { return r.status === 'APPROVED'; }), filterMonth, filterVJ, shiftMap);
    } catch (leaveErr) {
      aceRecordError_('SERVER', 'getAttendanceRecords_', leaveErr, '', 'นำคำขอลา/สลับกะมาแสดงไม่สำเร็จ');
    }
    var records = Object.keys(recordsByKey).map(function(key) { return recordsByKey[key]; });
    records.sort(function(a,b) { return a.date === b.date ? a.vjName.localeCompare(b.vjName) : (a.date < b.date ? 1 : -1); });
    return { success: true, records: records, source: 'Attendance_Logs', sourceWarning: sourceWarning };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: err.toString(), records: [], source: 'Attendance_Logs' };
  }
}

// บันทึกเวลาเข้า–ออกงานผ่านคิว (LockService) เพื่อไม่ให้แอดมินสองคนเขียนแถวเดียวกัน/เพิ่มแถวซ้ำ
// แล้วล้างแคชของชีตทันทีเพื่อให้ทุกคนเห็นค่าใหม่
function uploadBulkAttendance(recordsArray, adminName, selectedMonth, ipAddress, deviceInfo, sessionToken) {
  return aceAttendanceWrite_(function() { return aceUploadBulkAttendanceLocked_(recordsArray, adminName, selectedMonth, ipAddress, deviceInfo, sessionToken); });
}

function saveSingleAttendanceRecord(recordData, adminName, selectedMonth, ipAddress, deviceInfo, sessionToken) {
  return aceAttendanceWrite_(function() { return aceSaveSingleAttendanceRecordLocked_(recordData, adminName, selectedMonth, ipAddress, deviceInfo, sessionToken); });
}

function aceAttendanceWrite_(work) {
  var lock = aceTryScriptLock_(20000);
  if (!lock) return { success: false, code: 'BUSY', message: ACE_BUSY_MESSAGE_ };
  try {
    var result = work();
    if (result && result.success) aceTouchSheet_(getOrCreateAttendanceSheet_());
    return result;
  } finally {
    lock.releaseLock();
  }
}

function aceUploadBulkAttendanceLocked_(recordsArray, adminName, selectedMonth, ipAddress, deviceInfo, sessionToken) {
  try {
    var auth = requireAdminSubview_(sessionToken, ipAddress, 'attendance', 'attendance.manage');
    if (!auth.success) return auth;
    adminName = auth.session.userName;
    if (!Array.isArray(recordsArray) || recordsArray.length === 0 || recordsArray.length > 1000) {
      return { success: false, message: 'ไม่มีข้อมูลสำหรับอัปโหลด' };
    }

    var sheet = getOrCreateAttendanceSheet_();
    var shiftMap = getVJShiftMap_(selectedMonth);
    if (auth.policy.custom && recordsArray.some(function(record){var info=shiftMap[cleanStr_(record&&record.vjName).toLowerCase()]||{};return !adminTeamAllowed_(auth.policy,info.team)||!adminVjAllowed_(auth.policy,record&&record.vjName,info.team);})) return {success:false,message:'ข้อมูลมี VJ ที่บัญชีนี้ไม่มีสิทธิ์จัดการ'};
    var nowStr = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    var createdBy = adminName || 'Admin';

    var lastExistingRow = sheet.getLastRow();
    var data = lastExistingRow > 1 ? sheet.getRange(2, 1, lastExistingRow - 1, 4).getValues() : [];
    var lookupMap = {};
    for (var i = 0; i < data.length; i++) {
      var rDate = formatDateStandard_(data[i][1]);
      var rVJ = cleanStr_(data[i][3]).toLowerCase();
      if (rDate && rVJ) {
        lookupMap[rDate + '_' + rVJ] = {
          rowIndex: i + 2,
          id: data[i][0]
        };
      }
    }

    var count = 0;
    recordsArray.forEach(function(item) {
      var dateVal = formatDateStandard_(item.date);
      var vjName = cleanStr_(item.vjName || item.stageName);
      if (!dateVal || !vjName) return;

      var lowerVJ = vjName.toLowerCase();
      var mappedInfo = shiftMap[lowerVJ] || { team: 'ไม่ระบุทีม', shift: 'ไม่ระบุกะ' };

      var team = item.team || mappedInfo.team;
      var shift = item.shift || mappedInfo.shift;
      var clockIn = cleanStr_(item.checkIn || item.clockIn);
      var clockOut = cleanStr_(item.checkOut || item.clockOut);

      var metrics = calculateAttendanceMetrics_(clockIn, clockOut, shift);
      var status = item.status || metrics.status;
      var lateMins = metrics.lateMinutes;
      var workHrs = metrics.workHours;
      var finalClockOut = metrics.clockOutFixed;

      var monthYear = selectedMonth || (dateVal ? dateVal.substring(0, 7) : '');
      var source = item.source || 'Excel_Import';

      var key = dateVal + '_' + lowerVJ;
      if (lookupMap[key]) {
        var rowIdx = lookupMap[key].rowIndex;
        var existingId = lookupMap[key].id || ('ATT_' + new Date().getTime());
        lookupMap[key].updates = [
          existingId, dateVal, monthYear, vjName, team, shift, clockIn, finalClockOut, workHrs, lateMins, status, source, createdBy, nowStr
        ];
      } else {
        var newId = 'ATT_' + new Date().getTime() + '_' + Math.floor(Math.random() * 1000);
        var newRow = [
          newId, dateVal, monthYear, vjName, team, shift, clockIn, finalClockOut, workHrs, lateMins, status, source, createdBy, nowStr
        ];
        lookupMap[key] = { rowIndex: -1, id: newId, updates: newRow };
      }
      count++;
    });

    var updatesByRow = Object.keys(lookupMap).map(function(key){ return lookupMap[key]; }).filter(function(item){return item.rowIndex > 1 && item.updates;}).sort(function(a,b){return a.rowIndex-b.rowIndex;});
    var start = 0;
    while (start < updatesByRow.length) {
      var end = start + 1;
      while (end < updatesByRow.length && updatesByRow[end].rowIndex === updatesByRow[end - 1].rowIndex + 1) end++;
      sheet.getRange(updatesByRow[start].rowIndex, 1, end - start, 14).setValues(updatesByRow.slice(start, end).map(function(item){return item.updates;}));
      start = end;
    }
    var newRows = Object.keys(lookupMap).map(function(key){return lookupMap[key];}).filter(function(item){return item.rowIndex === -1 && item.updates;}).map(function(item){return item.updates;});
    if (newRows.length) sheet.getRange(sheet.getLastRow() + 1, 1, newRows.length, 14).setValues(newRows);
    writeLog_('ADMIN', adminName, 'IMPORT_ATTENDANCE_EXCEL', 'อัปโหลดเวลาเข้างานประจำเดือน ' + selectedMonth + ' จำนวน ' + count + ' รายการ', ipAddress, deviceInfo);
    return { success: true, count: count, message: 'นำเข้าข้อมูลและอัปเดตเรียบร้อยแล้ว ' + count + ' รายการ' };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: err.toString() };
  }
}

function aceSaveSingleAttendanceRecordLocked_(recordData, adminName, selectedMonth, ipAddress, deviceInfo, sessionToken) {
  try {
    var auth = requireAdminSubview_(sessionToken, ipAddress, 'attendance', 'attendance.manage');
    if (!auth.success) return auth;
    adminName = auth.session.userName;
    if (!recordData || typeof recordData !== 'object') return { success: false, message: 'ข้อมูลเวลาเข้าออกไม่ถูกต้อง' };
    var sheet = getOrCreateAttendanceSheet_();
    var shiftMap = getVJShiftMap_(selectedMonth);

    var dateVal = formatDateStandard_(recordData.date);
    var vjName = cleanStr_(recordData.vjName);
    if (!dateVal || !vjName || vjName.length > 100) return { success: false, message: 'โปรดระบุวันที่และชื่อ VJ ให้ถูกต้อง' };
    var lowerVJ = vjName.toLowerCase();
    var mappedInfo = shiftMap[lowerVJ] || { team: 'ไม่ระบุทีม', shift: 'ไม่ระบุกะ' };
    if (!adminTeamAllowed_(auth.policy,mappedInfo.team)||!adminVjAllowed_(auth.policy,vjName,mappedInfo.team)) return {success:false,message:'บัญชีนี้ไม่มีสิทธิ์จัดการข้อมูลของ VJ คนนี้'};

    var team = recordData.team || mappedInfo.team;
    var shift = recordData.shift || mappedInfo.shift;
    var clockIn = cleanStr_(recordData.checkIn || recordData.clockIn);
    var clockOut = cleanStr_(recordData.checkOut || recordData.clockOut);

    var metrics = calculateAttendanceMetrics_(clockIn, clockOut, shift);
    var status = recordData.status || metrics.status;
    var lateMins = metrics.lateMinutes;
    var workHrs = metrics.workHours;
    var finalClockOut = metrics.clockOutFixed;

    var monthYear = selectedMonth || (dateVal ? dateVal.substring(0, 7) : '');
    var nowStr = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    var createdBy = adminName || 'Admin';
    var source = recordData.source || 'Manual';

    var lastRow = sheet.getLastRow();
    var data = lastRow > 1 ? sheet.getRange(2, 2, lastRow - 1, 3).getValues() : [];
    var targetRowIndex = -1;

    for (var i = 0; i < data.length; i++) {
      var rDate = formatDateStandard_(data[i][0]);
      var rVJ = cleanStr_(data[i][2]).toLowerCase();
      if (rDate === dateVal && rVJ === lowerVJ) {
        targetRowIndex = i + 2;
        break;
      }
    }

    if (targetRowIndex > 1) {
      var existingId = sheet.getRange(targetRowIndex, 1).getValue() || ('ATT_' + new Date().getTime());
      sheet.getRange(targetRowIndex, 1, 1, 14).setValues([[
        existingId, dateVal, monthYear, vjName, team, shift, clockIn, finalClockOut, workHrs, lateMins, status, source, createdBy, nowStr
      ]]);
      writeLog_('ADMIN', adminName, 'MANUAL_ATTENDANCE_UPDATE', 'แก้ไขเวลาเข้างาน VJ: ' + vjName + ' วันที่: ' + dateVal, ipAddress, deviceInfo);
    } else {
      var newId = 'ATT_' + new Date().getTime() + '_' + Math.floor(Math.random() * 1000);
      sheet.appendRow([
        newId, dateVal, monthYear, vjName, team, shift, clockIn, finalClockOut, workHrs, lateMins, status, source, createdBy, nowStr
      ]);
      writeLog_('ADMIN', adminName, 'MANUAL_ATTENDANCE_UPDATE', 'บันทึกเวลาเข้างาน VJ: ' + vjName + ' วันที่: ' + dateVal, ipAddress, deviceInfo);
    }

    return { success: true, message: 'บันทึกข้อมูลเรียบร้อยแล้ว' };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: err.toString() };
  }
}

