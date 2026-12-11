// =====================================================================
// 🎯 เป้าหมายรายทีม / รายคน (ยอดเพชรรายเดือน)
// - แอดมินตั้งเป้าในหน้าภาพรวม (แอดมินที่ดูแลเฉพาะทีม ตั้งได้เฉพาะทีมตัวเอง)
// - เก็บในชีต Goals แยกตามเดือน (ชื่อแท็บเดือน เช่น DECEMBER 2026)
// - ถ้าไม่ได้ตั้งเป้าเอง หน้าภาพรวมจะใช้เป้า KPI จากชีตเดิมแทน
// =====================================================================
var ACE_GOAL_SHEET_NAME_ = 'Goals';
var ACE_GOAL_HEADERS_ = ['Month', 'Type', 'Name', 'Team', 'Target', 'Updated_By', 'Updated_At'];
var ACE_GOAL_MAX_TARGET_ = 1e12;

function aceGetGoalSheet_(createIfMissing) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, ACE_GOAL_SHEET_NAME_);
  if (!sheet && createIfMissing) {
    sheet = aceInsertSheet_(ss, ACE_GOAL_SHEET_NAME_);
    sheet.getRange(1, 1, 1, ACE_GOAL_HEADERS_.length).setValues([ACE_GOAL_HEADERS_]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function aceGoalKey_(month, type, name) {
  return [cleanStr_(month).toUpperCase(), type, normalizeMappingVjOwner_(name)].join('|');
}

function aceGoalFromRow_(row) {
  var type = cleanStr_(row[1]).toUpperCase() === 'TEAM' ? 'TEAM' : 'VJ';
  return { month: cleanStr_(row[0]).toUpperCase(), type: type, name: cleanStr_(row[2]), team: type === 'TEAM' ? cleanStr_(row[2]) : cleanStr_(row[3]), target: Number(String(row[4]).replace(/,/g, '')) || 0, updatedBy: cleanStr_(row[5]), updatedAt: row[6] instanceof Date ? Utilities.formatDate(row[6], 'Asia/Bangkok', 'yyyy-MM-dd HH:mm') : cleanStr_(row[6]) };
}

function aceReadGoals_(month, fresh) {
  var sheet = aceGetGoalSheet_(false);
  if (!sheet) return [];
  var values;
  if (fresh) values = sheet.getLastRow() > 0 ? sheet.getRange(1, 1, sheet.getLastRow(), ACE_GOAL_HEADERS_.length).getValues() : [];
  else values = getCachedSheetValues_(sheet, 'goals', ACE_GOAL_HEADERS_.length, 300);
  var m = cleanStr_(month).toUpperCase();
  return values.slice(1).map(aceGoalFromRow_).filter(function(g) { return g.name && g.target > 0 && (!m || g.month === m); });
}

/** ผู้ดูเห็นเป้าไหนได้บ้าง (แยกออกมาเพื่อทดสอบ) */
function aceFilterGoalsForViewer_(goals, viewer) {
  return (goals || []).filter(function(g) {
    if (viewer.type === 'VJ') {
      if (g.type === 'TEAM') return normalizeMappingVjOwner_(g.name) === normalizeMappingVjOwner_(viewer.team);
      return normalizeMappingVjOwner_(g.name) === normalizeMappingVjOwner_(viewer.name);
    }
    var p = viewer.policy;
    return !p || !p.custom || !(p.allowedTeams || []).length || adminTeamAllowed_(p, g.team);
  });
}

function getGoals(month, sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดเป้าหมาย', function() {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var viewer = aceEventViewer_(auth);
    viewer.name = auth.session.userName;
    var canEdit = auth.type === 'ADMIN';
    return { success: true, month: cleanStr_(month).toUpperCase(), canEdit: canEdit, goals: aceFilterGoalsForViewer_(aceReadGoals_(month), viewer) };
  });
}

/** ตรวจข้อมูลเป้าหมาย; คืนข้อความ error หรือ '' */
function aceValidateGoal_(payload, policy) {
  payload = payload || {};
  var type = cleanStr_(payload.type).toUpperCase();
  if (type !== 'TEAM' && type !== 'VJ') return 'เลือกประเภทเป้าหมาย (ทีม หรือ รายคน)';
  if (!cleanStr_(payload.month)) return 'ไม่พบเดือน';
  if (!cleanStr_(payload.name)) return type === 'TEAM' ? 'เลือกทีม' : 'เลือก VJ';
  var target = Number(String(payload.target === undefined ? '' : payload.target).replace(/,/g, ''));
  if (!(target >= 0) || target > ACE_GOAL_MAX_TARGET_ || Math.floor(target) !== target) return 'เป้าหมายต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป (0 = ลบเป้า)';
  var team = type === 'TEAM' ? cleanStr_(payload.name) : cleanStr_(payload.team);
  if (policy && policy.custom && policy.allowedTeams && policy.allowedTeams.length && !adminTeamAllowed_(policy, team)) return 'บัญชีนี้ตั้งเป้าได้เฉพาะทีมที่ดูแล';
  return '';
}

function saveGoal(payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บันทึกเป้าหมาย', function() {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (auth.type !== 'ADMIN') return { success: false, message: 'เฉพาะแอดมินเท่านั้นที่ตั้งเป้าหมายได้' };
    var error = aceValidateGoal_(payload, auth.policy);
    if (error) return { success: false, message: error };
    var type = cleanStr_(payload.type).toUpperCase();
    var month = cleanStr_(payload.month).toUpperCase(), name = cleanStr_(payload.name);
    var team = type === 'TEAM' ? name : cleanStr_(payload.team);
    var target = Number(String(payload.target).replace(/,/g, ''));
    var key = aceGoalKey_(month, type, name);
    var lock = aceTryScriptLock_(8000);
    if (!lock) return { success: false, code: 'BUSY', message: ACE_BUSY_MESSAGE_ };
    var before = 0;
    try {
      var sheet = aceGetGoalSheet_(true);
      var values = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, ACE_GOAL_HEADERS_.length).getValues() : [];
      var idx = -1;
      for (var i = 0; i < values.length; i++) {
        var g = aceGoalFromRow_(values[i]);
        if (aceGoalKey_(g.month, g.type, g.name) === key) { idx = i; before = g.target; break; }
      }
      var row = [month, type, name, team, target, auth.session.userName, Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss')];
      if (idx >= 0 && target === 0) sheet.deleteRow(idx + 2);
      else if (idx >= 0) sheet.getRange(idx + 2, 1, 1, row.length).setValues([row]);
      else if (target > 0) sheet.appendRow(row);
      aceTouchSheet_(sheet);
    } finally { lock.releaseLock(); }
    writeLog_('ADMIN', auth.session.userName, target ? 'GOAL_UPDATED' : 'GOAL_DELETED', (type === 'TEAM' ? 'ทีม ' : 'VJ ') + name + (type === 'VJ' && team ? ' (' + team + ')' : '') + ' · ' + month + ' · ' + before + ' → ' + target, ipAddress, deviceInfo);
    return { success: true, message: target ? 'บันทึกเป้าหมายแล้ว' : 'ลบเป้าหมายแล้ว' };
  });
}

/** ความคืบหน้าของเป้าที่ตั้งไว้ จากผลรวม KPI (ใช้ในสรุปประจำวัน) */
function aceGoalProgressForKpi_(kpi) {
  var goals = aceReadGoals_(kpi.month);
  if (!goals.length) return [];
  var teamTotals = Object.create(null), vjTotals = Object.create(null);
  kpi.teams.forEach(function(t) { teamTotals[normalizeMappingVjOwner_(t.team)] = t.diamonds; });
  kpi.allVjs.forEach(function(v) { vjTotals[normalizeMappingVjOwner_(v.vjName)] = v.diamonds; });
  return goals.map(function(g) {
    var actual = (g.type === 'TEAM' ? teamTotals : vjTotals)[normalizeMappingVjOwner_(g.name)] || 0;
    return { label: (g.type === 'TEAM' ? 'ทีม ' : '') + g.name, type: g.type, actual: actual, target: g.target, percent: Math.round(actual / g.target * 1000) / 10 };
  }).sort(function(a, b) { return (a.type === b.type ? 0 : a.type === 'TEAM' ? -1 : 1) || b.percent - a.percent; });
}
