// ------------------------------------------
// 🔒 ACCESS CONTROL & IP / USER LOCKING
// ------------------------------------------

function getOrCreateAccessControlSheet_() {
  // Preserve any existing sheet schema. New sheets use the current eight-column layout.
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, 'Access_Control');
  if (!sheet) {
    sheet = aceInsertSheet_(ss, 'Access_Control');
    sheet.appendRow(['ID', 'Type', 'Target', 'Team', 'Status', 'Reason', 'Updated_By', 'Updated_At']);
    sheet.getRange(1, 1, 1, 8).setFontWeight('bold').setBackground('#fee2e2');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function checkAccessPermission_(userName, ipAddress) {
  try {
    // ถูกเรียกทุกครั้งที่มีคำขอ: อ่านผ่านแคช (ล้างทันทีเมื่อบันทึกสิทธิ์หรือแก้ชีตเอง)
    var sheet = getOrCreateAccessControlSheet_();
    var data = getCachedSheetValues_(sheet, 'access_control', 0, 300);
    if (data.length <= 1) return { allowed: true };
    var headers = data[0].map(function(h) { return cleanStr_(h).toUpperCase().replace(/\s+/g, '_'); });
    function col(name, fallback) { var n = headers.indexOf(name); return n >= 0 ? n : fallback; }
    var typeIdx = col('TYPE', 1), targetIdx = col('TARGET', 2);
    var statusIdx = col('STATUS', headers.indexOf('TEAM') >= 0 ? 4 : 3);
    var reasonIdx = col('REASON', headers.indexOf('TEAM') >= 0 ? 5 : 4);
    var locked = Object.create(null);
    for (var i = 0; i < data.length; i++) {
      var row = data[i];
      if (cleanStr_(row[statusIdx]).toUpperCase() !== 'LOCKED') continue;
      var type = cleanStr_(row[typeIdx]).toUpperCase();
      var target = cleanStr_(row[targetIdx]).toLowerCase();
      if ((type === 'USER' || type === 'IP') && target) locked[type + ':' + target] = cleanStr_(row[reasonIdx]);
    }
    var cleanUser = cleanStr_(userName).toLowerCase();
    var cleanIp = cleanStr_(ipAddress).toLowerCase();
    if (cleanUser && Object.prototype.hasOwnProperty.call(locked, 'USER:' + cleanUser)) {
      return { allowed: false, reason: 'บัญชี VJ/User (' + userName + ') ถูกล็อกการใช้งาน: ' + (locked['USER:' + cleanUser] || 'โปรดติดต่อ Admin') };
    }
    if (cleanIp && Object.prototype.hasOwnProperty.call(locked, 'IP:' + cleanIp)) {
      return { allowed: false, reason: 'IP Address (' + ipAddress + ') ถูกระงับการเข้าถึง: ' + (locked['IP:' + cleanIp] || 'โปรดติดต่อ Admin') };
    }
    return { allowed: true };
  } catch (err) {
    aceLog_('Access check error: ' + err.toString());
    return { allowed: false, reason: 'ไม่สามารถตรวจสอบสิทธิ์ได้ในขณะนี้ กรุณาลองใหม่ภายหลัง' };
  }
}

function getAccessControlList_() {
  try {
    var sheet = getOrCreateAccessControlSheet_();
    var data = getCachedSheetValues_(sheet, 'access_control', 0, 300);
    var list = [];
    if (!data.length) return { success: true, list: list };
    var headers = data[0].map(function(h) { return cleanStr_(h).toUpperCase().replace(/\s+/g, '_'); });
    function col(name, fallback) { var n = headers.indexOf(name); return n >= 0 ? n : fallback; }
    var teamIdx = col('TEAM', -1), statusIdx = col('STATUS', teamIdx >= 0 ? 4 : 3);
    var reasonIdx = col('REASON', teamIdx >= 0 ? 5 : 4);
    var byIdx = col('UPDATED_BY', teamIdx >= 0 ? 6 : 5), atIdx = col('UPDATED_AT', teamIdx >= 0 ? 7 : 6);
    for (var i = 0; i < data.length; i++) {
      list.push({ id: cleanStr_(data[i][col('ID', 0)]), type: cleanStr_(data[i][col('TYPE', 1)]), target: cleanStr_(data[i][col('TARGET', 2)]),
        team: teamIdx >= 0 ? (cleanStr_(data[i][teamIdx]) || 'ไม่ระบุทีม') : 'ไม่ระบุทีม', status: cleanStr_(data[i][statusIdx]), reason: cleanStr_(data[i][reasonIdx]),
        updatedBy: cleanStr_(data[i][byIdx]), updatedAt: data[i][atIdx] ? (data[i][atIdx] instanceof Date ? Utilities.formatDate(data[i][atIdx], 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss') : cleanStr_(data[i][atIdx])) : '-' });
    }
    return { success: true, list: list };
  } catch (err) { aceCaptureServerError_(err); return { success: false, message: err.toString() }; }
}
function updateAccessRule(type, target, team, status, reason, adminName, ipAddress, deviceInfo, sessionToken) {
  var result = updateAccessRulesBatch([{type:type,target:target,team:team}], status, reason, adminName, ipAddress, deviceInfo, sessionToken);
  if (!result || !result.success) return result || {success:false,message:'อัปเดตสิทธิ์ไม่สำเร็จ'};
  return {success:true,message:(String(status).toUpperCase()==='LOCKED'?'🔒 ล็อกสิทธิ์การใช้งานเรียบร้อยแล้ว':'🔓 ปลดล็อกการใช้งานเรียบร้อยแล้ว')};
}

/** Update many access rules with one authorization, one sheet read and batched writes. */
function updateAccessRulesBatch(items, status, reason, adminName, ipAddress, deviceInfo, sessionToken) {
  var auth = requireAdminView_(sessionToken, ipAddress, 'accessControl');
  if (!auth.success) return auth;
  adminName = auth.session.userName;
  var cleanStatus = cleanStr_(status).toUpperCase();
  if (cleanStatus !== 'LOCKED' && cleanStatus !== 'ACTIVE' && cleanStatus !== 'UNLOCKED') return {success:false,message:'สถานะการล็อกไม่ถูกต้อง'};
  if (!Array.isArray(items) || !items.length || items.length > 200) return {success:false,message:'รายการต้องมี 1–200 รายการ'};

  var normalized = [], seen = Object.create(null);
  for (var n=0;n<items.length;n++) {
    var item=items[n]||{}, cleanType=cleanStr_(item.type).toUpperCase(), cleanTarget=cleanStr_(item.target), cleanTeam=cleanStr_(item.team)||'ไม่ระบุทีม';
    if ((cleanType!=='USER'&&cleanType!=='IP') || !cleanTarget) return {success:false,message:'พบประเภทรายการหรือเป้าหมายที่ไม่ถูกต้อง'};
    var key=cleanType+':'+cleanTarget.toLowerCase();
    if (!seen[key]) { seen[key]=true; normalized.push({type:cleanType,target:cleanTarget,team:cleanTeam,key:key}); }
  }
  var lock=LockService.getScriptLock();
  if (!lock.tryLock(5000)) return {success:false,message:'มีการบันทึกสิทธิ์พร้อมกัน กรุณาลองใหม่'};
  try {
    var sheet=getOrCreateAccessControlSheet_(), data=sheet.getDataRange().getValues();
    if (!data.length) return {success:false,message:'ไม่พบหัวตาราง Access_Control'};
    var headers=(data[0]||[]).map(function(h){return cleanStr_(h).toUpperCase().replace(/\s+/g,'_');});
    function col(name,fallback){var i=headers.indexOf(name);return i>=0?i:fallback;}
    var teamIdx=col('TEAM',-1),typeIdx=col('TYPE',1),targetIdx=col('TARGET',2),statusIdx=col('STATUS',teamIdx>=0?4:3),reasonIdx=col('REASON',teamIdx>=0?5:4),byIdx=col('UPDATED_BY',teamIdx>=0?6:5),atIdx=col('UPDATED_AT',teamIdx>=0?7:6),idIdx=col('ID',0);
    var width=Math.max(data[0].length,8,teamIdx+1,typeIdx+1,targetIdx+1,statusIdx+1,reasonIdx+1,byIdx+1,atIdx+1), now=new Date(), nowStr=Utilities.formatDate(now,'Asia/Bangkok','yyyy-MM-dd HH:mm:ss'), rowByKey=Object.create(null);
    data=data.map(function(row){while(row.length<width)row.push('');return row;});
    for(var r=1;r<data.length;r++){var k=cleanStr_(data[r][typeIdx]).toUpperCase()+':'+cleanStr_(data[r][targetIdx]).toLowerCase();if(!rowByKey[k])rowByKey[k]=r;}
    var added=[], logRows=[];
    normalized.forEach(function(rule){
      var rowIndex=rowByKey[rule.key], row;
      if(rowIndex!=null){row=data[rowIndex];if(teamIdx>=0)row[teamIdx]=rule.team;}
      else {row=new Array(width).fill('');row[idIdx]='ACC_'+Utilities.getUuid();row[typeIdx]=rule.type;row[targetIdx]=rule.target;if(teamIdx>=0)row[teamIdx]=rule.team;added.push(row);}
      row[statusIdx]=cleanStatus;row[reasonIdx]=cleanStr_(reason);row[byIdx]=adminName||'Admin';row[atIdx]=nowStr;
      var action=cleanStatus==='LOCKED'?'LOCK_ACCESS':'UNLOCK_ACCESS';
      logRows.push([nowStr,'ADMIN',adminName||'Admin',action,'ตั้งค่าการเข้าถึง '+rule.type+': '+rule.target+' (ทีม: '+rule.team+') -> '+cleanStatus+' (เหตุผล: '+(reason||'-')+')',ipAddress||'-',deviceInfo||'-',Utilities.formatDate(now,'Asia/Bangkok','MMMM yyyy').toUpperCase()]);
    });
    if(data.length>1)sheet.getRange(1,1,data.length,width).setValues(data);
    if(added.length)sheet.getRange(sheet.getLastRow()+1,1,added.length,width).setValues(added);
    aceTouchSheet_(sheet);
    appendSystemLogRows_(logRows);
    return {success:true,updated:normalized.length,message:'อัปเดตสิทธิ์ '+normalized.length+' รายการเรียบร้อยแล้ว'};
  } catch(err) {
    return {success:false,message:'บันทึกสิทธิ์ไม่สำเร็จ: '+cleanStr_(err&&err.message||err)};
  } finally { lock.releaseLock(); }
}

function appendSystemLogRows_(rows) {
  if (!Array.isArray(rows)||!rows.length) return;
  var ss=SpreadsheetApp.getActiveSpreadsheet(), sheet=aceSheetByName_(ss, 'Logs')||aceSheetByName_(ss, 'LOGS')||aceSheetByName_(ss, 'logs');
  if(!sheet){sheet=aceInsertSheet_(ss, 'Logs');sheet.getRange(1,1,1,8).setValues([['Timestamp','User Type','User Name','Action','Details','IP Address','Device Info','Month_Year']]);sheet.getRange(1,1,1,8).setFontWeight('bold').setBackground('#f3f4f6');}
  sheet.getRange(sheet.getLastRow()+1,1,rows.length,8).setValues(rows);
}

function getProfilePicUrl_(tiktokVal, stageName) {
  var cleanedVal = cleanStr_(tiktokVal);
  if (!cleanedVal) {
    return 'https://ui-avatars.com/api/?name=' + encodeURIComponent(stageName || 'VJ') + '&background=6366f1&color=fff&bold=true';
  }
  if (cleanedVal.indexOf('http://') === 0 || cleanedVal.indexOf('https://') === 0) {
    return cleanedVal;
  }
  var cleanUser = cleanedVal.replace('@', '').trim();
  return 'https://unavatar.io/tiktok/' + encodeURIComponent(cleanUser);
}

function isMonthlyDataSheetName_(sheetName) {
  var name = cleanStr_(sheetName).toLowerCase()
    .replace(/\./g, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Accept only explicit month/year tab names. This prevents utility tabs such
  // as Submission_History, MC_Schedule_Data, or "ชีต6" from being counted as
  // monthly performance data.
  if (/^(20\d{2}|25\d{2}) (0?[1-9]|1[0-2])$/.test(name) || /^(0?[1-9]|1[0-2]) (20\d{2}|25\d{2})$/.test(name)) return true;
  var year = '(?:20\\d{2}|25\\d{2})';
  var enMonth = '(?:january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)';
  var thMonth = '(?:มกราคม|มค|กุมภาพันธ์|กพ|มีนาคม|มีค|เมษายน|เมย|พฤษภาคม|พค|มิถุนายน|มิย|กรกฎาคม|กค|สิงหาคม|สค|กันยายน|กย|ตุลาคม|ตค|พฤศจิกายน|พย|ธันวาคม|ธค)';
  var month = '(?:' + enMonth + '|' + thMonth + ')';
  return new RegExp('^' + month + ' ' + year + '$').test(name) ||
    new RegExp('^' + year + ' ' + month + '$').test(name);
}

function getMonthSheetSortValue_(sheetName) {
  var name = cleanStr_(sheetName).toLowerCase().replace(/\./g, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  var monthNames = ['january','february','march','april','may','june','july','august','september','october','november','december'];
  var monthAliases = { jan:1, feb:2, mar:3, apr:4, may:5, jun:6, jul:7, aug:8, sep:9, sept:9, oct:10, nov:11, dec:12, 'มกราคม':1,'มค':1,'กุมภาพันธ์':2,'กพ':2,'มีนาคม':3,'มีค':3,'เมษายน':4,'เมย':4,'พฤษภาคม':5,'พค':5,'มิถุนายน':6,'มิย':6,'กรกฎาคม':7,'กค':7,'สิงหาคม':8,'สค':8,'กันยายน':9,'กย':9,'ตุลาคม':10,'ตค':10,'พฤศจิกายน':11,'พย':11,'ธันวาคม':12,'ธค':12 };
  var numeric = name.match(/^(20\d{2}|25\d{2}) (0?[1-9]|1[0-2])$/) || name.match(/^(0?[1-9]|1[0-2]) (20\d{2}|25\d{2})$/);
  if (numeric) {
    var numericYear = Number(numeric[1].length === 4 && Number(numeric[1]) > 2000 && name.indexOf(numeric[1]) === 0 ? numeric[1] : numeric[2]);
    var numericMonth = Number(name.indexOf(numeric[1]) === 0 ? numeric[2] : numeric[1]);
    return (numericYear > 2400 ? numericYear - 543 : numericYear) * 100 + numericMonth;
  }
  var yearMatch = name.match(/(20\d{2}|25\d{2})/);
  if (!yearMatch) return 0;
  var token = name.replace(yearMatch[1], '').trim();
  var month = monthNames.indexOf(token) + 1;
  if (!month) month = monthAliases[token] || 0;
  var year = Number(yearMatch[1]);
  if (year > 2400) year -= 543;
  return month ? year * 100 + month : 0;
}

function getAvailableMonths_(spreadsheet) {
  try {
    var ss = spreadsheet || SpreadsheetApp.getActiveSpreadsheet();
    var sheets = ss.getSheets();
    var months = [];
    var ignoreSheets = ['vj mc all', 'vj_mc_all', 'sheet', 'logs', 'admins', 'team data', 'kpi_targets', 'kpi targets', 'attendance_data', 'attendance', 'announcements', 'announcement_reads', 'access_control', 'system_updates', 'user_mapping', 'user mapping', 'gift_details', 'gift details', 'password_audit', 'password audit', 'audit_log', 'audit log', 'user_mapping_avatars', 'assistant_usage_log'];

    for (var i = 0; i < sheets.length; i++) {
      var name = sheets[i].getName();
      var lowerName = name.toLowerCase();
      var shouldIgnore = ignoreSheets.some(function(keyword) {
        return lowerName.indexOf(keyword) !== -1;
      });
      if (!shouldIgnore && isMonthlyDataSheetName_(name)) {
        months.push(name);
      }
    }
    return months;
  } catch (err) {
    return [];
  }
}

function getKPIMap_(selectedMonth, spreadsheet, dataOverride) {
  var kpiMap = {};
  try {
    var ss = spreadsheet || SpreadsheetApp.getActiveSpreadsheet();
    var sheet = aceSheetByName_(ss, 'KPI_Targets') || aceSheetByName_(ss, 'kpi_targets') || aceSheetByName_(ss, 'KPI Targets');
    if (!sheet) return kpiMap;

    var data = dataOverride || getCachedSheetValues_(sheet, 'kpi_targets', 1000, 120);
    if (data.length <= 1) return kpiMap;

    var hRow = data[0];
    var nameIdx = 0, targetIdx = 1, monthIdx = 2;

    for (var c = 0; c < hRow.length; c++) {
      var h = cleanStr_(hRow[c]).toUpperCase();
      if (h.indexOf('VJ') !== -1 || h.indexOf('NAME') !== -1) nameIdx = c;
      if (h.indexOf('TARGET') !== -1) targetIdx = c;
      if (h.indexOf('MONTH') !== -1) monthIdx = c;
    }

    var cleanSelectedMonth = cleanStr_(selectedMonth).toUpperCase();

    for (var i = 1; i < data.length; i++) {
      var vjName = cleanStr_(data[i][nameIdx]).toLowerCase();
      var targetVal = parseDiamondVal_(data[i][targetIdx]);
      var monthVal = cleanStr_(data[i][monthIdx]).toUpperCase();

      if (vjName && (monthVal === cleanSelectedMonth || cleanSelectedMonth.indexOf(monthVal) !== -1 || monthVal.indexOf(cleanSelectedMonth) !== -1)) {
        kpiMap[vjName] = targetVal;
      }
    }
  } catch (err) {
    aceLog_('Error reading KPI_Targets sheet: ' + err.toString());
  }
  return kpiMap;
}

