// ------------------------------------------
// 📊 Core Data Fetcher (Optimized)
// ------------------------------------------

function getAllMonthData_(selectedMonth, sharedContext) {
  var ss = sharedContext && sharedContext.spreadsheet ? sharedContext.spreadsheet : SpreadsheetApp.getActiveSpreadsheet();
    var months = sharedContext && Array.isArray(sharedContext.availableMonths) ? sharedContext.availableMonths : getAvailableMonths_(ss);
  if (!selectedMonth && months.length > 0) {
    selectedMonth = months[0];
  }
  var monthSheet = aceSheetByName_(ss, selectedMonth);
  if (!monthSheet) {
    return { success: false, message: 'ไม่พบชีตประจำเดือน: ' + selectedMonth };
  }

  var kpiMap = getKPIMap_(selectedMonth, ss, sharedContext && sharedContext.kpiValues);
  var employmentStatusMap = getVJEmploymentStatusMap_(ss);
  var vjSheet = aceSheetByName_(ss, 'vj mc all') || aceSheetByName_(ss, 'VJ MC ALL') || aceSheetByName_(ss, 'vj_mc_all');
  var vjProfileMap = sharedContext && sharedContext.vjProfileMap ? sharedContext.vjProfileMap : {};

  if (vjSheet && !(sharedContext && sharedContext.vjProfileMap)) {
    var vjValues = getCachedSheetValues_(vjSheet, 'vj_roster', 14, 120);
    var hRow = vjValues[0] || [];
    var nameIdx = 0, stageIdx = 1, teamIdx = 2, roleIdx = 3, shiftIdx = 5, tiktokIdx = 7, statusIdx = 12, employeeIdIdx = 13;

    for (var c = 0; c < hRow.length; c++) {
      var hStr = cleanStr_(hRow[c]).toUpperCase();
      if (hStr === 'NAME' || hStr === 'ชื่อ') nameIdx = c;
      else if (hStr === 'STGE NAME' || hStr === 'STAGE NAME' || hStr === 'ชื่อการแสดง') stageIdx = c;
      else if (hStr === 'TEAM' || hStr === 'ทีม') teamIdx = c;
      else if (hStr === 'ROLE' || hStr === 'ตำแหน่ง') roleIdx = c;
      else if (hStr === 'SHIFT' || hStr === 'เวลาทำงาน' || c === 8) shiftIdx = c;
      else if (hStr === 'ID TIKTOK' || hStr === 'TIKTOK ID' || hStr === 'TIKTOK') tiktokIdx = c;
      else if (['EMPLOYEEID','EMPID','STAFFID','รหัสพนักงาน','รหัสบุคลากร'].indexOf(hStr.replace(/[\s_-]+/g, '')) !== -1) employeeIdIdx = c;
      else if (hStr === 'EMPLOYMENTSTATUS' || hStr === 'สถานะการทำงาน') statusIdx = c;
    }

    var stageProfileCounts = Object.create(null);
    for (var i = 1; i < vjValues.length; i++) {
      var stageName = cleanStr_(vjValues[i][stageIdx]);
      if (!stageName) continue;
      var tiktokVal = tiktokIdx !== -1 ? cleanStr_(vjValues[i][tiktokIdx]) : '';

      var profile = {
        fullName: cleanStr_(vjValues[i][nameIdx]) || stageName,
        stageName: stageName,
        team: cleanStr_(vjValues[i][teamIdx]) || '-',
        role: cleanStr_(vjValues[i][roleIdx]) || '-',
        shift: cleanStr_(vjValues[i][shiftIdx]) || '-',
        status: cleanStr_(vjValues[i][statusIdx]) || 'ทำงานอยู่',
        employeeId: cleanStr_(vjValues[i][employeeIdIdx]),
        tiktokId: tiktokVal,
        avatarUrl: getProfilePicUrl_(tiktokVal, stageName)
      };
      var profileKey = normalizeMappingVjOwner_(stageName) + '|' + normalizeMappingVjOwner_(profile.team);
      vjProfileMap[profileKey] = profile;
      // Legacy stage-only lookup is retained only while the name is unique.
      var stageKey = stageName.toLowerCase();
      stageProfileCounts[stageKey] = (stageProfileCounts[stageKey] || 0) + 1;
      if (stageProfileCounts[stageKey] === 1) vjProfileMap[stageKey] = profile;
      else delete vjProfileMap[stageKey];
    }
    if (sharedContext) sharedContext.vjProfileMap = vjProfileMap;
  }

  var mData = getCachedSheetValues_(monthSheet, 'month_' + selectedMonth, 37, 90);
  var rawList = [];
  var ignoreKeywords = [
    'total', 'grand total', 'รวม', 'ยอดรวม', 'สรุป', 'สรุปยอด',
    'stage name', 'ชื่อการแสดง', 'ลำดับ', 'no.', 'no', 'target', 'เป้าหมาย',
    'subtotal', 'รวมทีม', 'team total', 'group member', '团播成员', '月度流水'
  ];

  for (var r = 0; r < mData.length; r++) {
    var row = mData[r];
    if (!row || row.length < 6) continue;
    var colA_Team = cleanStr_(row[0]);
    var colE_Stage = cleanStr_(row[4]);
    var monthlyDiamStr = cleanStr_(row[5]);
    if (!colE_Stage) continue;

    var lowerStage = colE_Stage.toLowerCase();
    var lowerColA = colA_Team.toLowerCase();
    var isIgnore = ignoreKeywords.some(function(kw) {
      return lowerStage === kw ||
             lowerStage.indexOf('รวม') !== -1 ||
             lowerStage.indexOf('total') !== -1 ||
             lowerColA.indexOf('รวม') !== -1 ||
             lowerColA.indexOf('total') !== -1;
    });
    if (isIgnore) continue;

    var dailyEarnings = [];
    var dailySum = 0;

    for (var day = 1; day <= 31; day++) {
      var colIndex = day + 5;
      var rawVal = colIndex < row.length ? cleanStr_(row[colIndex]) : '-';
      var dayVal = parseDiamondVal_(rawVal);

      dailyEarnings.push(rawVal !== '' ? rawVal : '-');
      dailySum += dayVal;
    }

    var currentDiamond = parseDiamondVal_(monthlyDiamStr);
    if (currentDiamond === 0 && dailySum > 0) {
      currentDiamond = dailySum;
    }

    var monthlyProfileKey = normalizeMappingVjOwner_(colE_Stage) + '|' + normalizeMappingVjOwner_(colA_Team);
    var profile = vjProfileMap[monthlyProfileKey] || vjProfileMap[lowerStage] || {
      fullName: colE_Stage,
      stageName: colE_Stage,
      team: colA_Team || 'ไม่ระบุทีม',
      role: '-',
      shift: cleanStr_(row[1]) || '-',
      status: 'ทำงานอยู่',
      employeeId: '',
      tiktokId: '',
      avatarUrl: getProfilePicUrl_('', colE_Stage)
    };

    var targetDiamond = kpiMap[lowerStage] !== undefined ? kpiMap[lowerStage] : 100000;
    var remDiamond = Math.max(0, targetDiamond - currentDiamond);
    var progressPercent = targetDiamond > 0 ? Math.round((currentDiamond / targetDiamond) * 100) : 0;
    var status = currentDiamond >= targetDiamond ? 'Completed' : 'In Progress';

    rawList.push({
      vjName: colE_Stage,
      employeeId: profile.employeeId || '',
      fullName: profile.fullName,
      team: profile.team || colA_Team || 'ไม่ระบุทีม',
      role: profile.role || '-',
      shift: profile.shift || cleanStr_(row[1]) || '-',
      targetDiamond: targetDiamond,
      currentDiamond: currentDiamond,
      remainingDiamond: remDiamond,
      progressPercent: progressPercent,
      status: status,
      employmentStatus: employmentStatusMap[normalizeMappingVjOwner_(colE_Stage)] || profile.status || 'ทำงานอยู่',
      dailyEarnings: dailyEarnings,
      dailyTotal: dailySum,
      profilePic: profile.avatarUrl,
      tiktokId: profile.tiktokId,
      workDays: cleanStr_(row[2]) || '0',
      leaveDays: cleanStr_(row[3]) || '0'
    });
  }

  rawList.sort(function(a, b) { return b.currentDiamond - a.currentDiamond; });
  rawList.forEach(function(item, idx) { item.rank = idx + 1; });

  return {
    month: selectedMonth,
    list: rawList
  };
}

// Monthly operational reports read from the explicitly configured source
// workbook. Existing workbook schemas are read-only; no rows or columns are
// created or modified by these report endpoints.
var ACE_OPERATIONAL_REPORT_SOURCE_ID_ = '1V1RN0Vk9j_cSNVjenbidmY22x8V5SyXGSVvylW0yGic';

function getOperationalOpRosterByTeam_(spreadsheet, policy) {
  var result = Object.create(null);
  var sheet = aceSheetByName_(spreadsheet, 'OP_Team_Config') || aceSheetByName_(spreadsheet, 'OP Team Config');
  if (!sheet || sheet.getLastRow() < 2) return result;
  var values = getCachedSheetValues_(sheet, 'op_team_config', 6, 300);
  if (!values || values.length < 2) return result;
  var headers = (values[0] || []).map(function(value) { return cleanStr_(value).toUpperCase().replace(/[\s_-]+/g, ''); });
  var index = { team: headers.indexOf('TEAM'), name: headers.indexOf('OPNAME'), isDefault: headers.indexOf('ISDEFAULT'), active: headers.indexOf('ACTIVE') };
  if (index.team < 0 || index.name < 0 || index.active < 0) return result;

  function isEnabled(value) {
    var normalized = cleanStr_(value).toLowerCase();
    return value === true || normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'active' || normalized === 'ใช้งาน';
  }
  var candidates = Object.create(null);
  for (var i = 1; i < values.length; i++) {
    var row = values[i] || [];
    var team = cleanStr_(row[index.team]), opName = cleanStr_(row[index.name]);
    if (!team || !opName || !isEnabled(row[index.active]) || !adminTeamAllowed_(policy, team)) continue;
    var key = normalizeAdminPermissionKey_(team);
    if (!candidates[key]) candidates[key] = { team: team, defaults: [], active: [] };
    var item = { name: opName, isDefault: index.isDefault >= 0 && isEnabled(row[index.isDefault]), rowIndex: i };
    candidates[key].active.push(item);
    if (item.isDefault) candidates[key].defaults.push(item);
  }
  Object.keys(candidates).forEach(function(key) {
    var group = candidates[key];
    // Every Active row is an assigned OP. Is_Default distinguishes the primary
    // owner; it must not hide additional active OP assignments for that team.
    var selected = group.active;
    var uniqueNames = Object.create(null);
    result[key] = { team: group.team, members: [] };
    selected.forEach(function(item) {
      var nameKey = normalizeMappingVjOwner_(item.name);
      if (!nameKey || uniqueNames[nameKey]) return;
      uniqueNames[nameKey] = true;
      result[key].members.push({ stageName: item.name, fullName: item.name, role: item.isDefault ? 'OP ผู้ดูแลหลัก' : 'OP ผู้ดูแลทีม', status: 'Active · OP_Team_Config' });
    });
  });
  return result;
}

// Read-only monthly live-hour metadata. Results are restricted to the selected
// month and teams allowed by the current admin policy.
function getAcebLiveMetadataForMonth_(source, month, policy, currentTeamMap) {
  var sheet = source && aceSheetByName_(source, 'ACEB_Export_Metadata');
  if (!sheet) return { rows: [], byTeam: Object.create(null) };
  var values = getCachedSheetValues_(sheet, 'aceb_export_metadata', 11, 45, true);
  if (!values || values.length < 2) return { rows: [], byTeam: Object.create(null) };
  var headers = (values[0] || []).map(function(value) { return cleanStr_(value).toLowerCase().replace(/[\s_-]+/g, ''); });
  var col = { month: headers.indexOf('monthsheet'), day: headers.indexOf('day'), team: headers.indexOf('team'), studios: headers.indexOf('livestudio'), breaks: headers.indexOf('livebreaks'), hours: headers.indexOf('totalhours'), op: headers.indexOf('op'), mc: headers.indexOf('mc'), updated: headers.indexOf('updatedat'), updatedBy: headers.indexOf('updatedby'), account: headers.indexOf('liveaccount') };
  if (col.month < 0 || col.team < 0 || col.hours < 0) return { rows: [], byTeam: Object.create(null) };
  var monthKey = cleanStr_(month).trim().toLowerCase().replace(/\s+/g, ' ');
  var number = function(value) { if (typeof value === 'number') return isFinite(value) ? value : 0; var n = Number(cleanStr_(value).replace(/,/g, '').trim()); return isFinite(n) ? n : 0; };
  var rows = [], byTeam = Object.create(null);
  for (var i = 1; i < values.length; i++) {
    var row = values[i] || [], rowMonth = cleanStr_(row[col.month]);
    if (!rowMonth || rowMonth.trim().toLowerCase().replace(/\s+/g, ' ') !== monthKey) continue;
    var team = cleanStr_(row[col.team]);
    if (!team || !adminTeamAllowed_(policy, team) || !isCurrentTeamName_(team, currentTeamMap)) continue;
    var item = { month: rowMonth, day: col.day >= 0 ? cleanStr_(row[col.day]) : '', team: team,
      studios: col.studios >= 0 ? number(row[col.studios]) : 0, breaks: col.breaks >= 0 ? number(row[col.breaks]) : 0,
      hours: number(row[col.hours]), op: col.op >= 0 ? cleanStr_(row[col.op]) : '', mc: col.mc >= 0 ? cleanStr_(row[col.mc]) : '',
      updatedAt: col.updated >= 0 ? cleanStr_(row[col.updated]) : '', updatedBy: col.updatedBy >= 0 ? cleanStr_(row[col.updatedBy]) : '',
      liveAccount: col.account >= 0 ? cleanStr_(row[col.account]) : '' };
    rows.push(item);
    var key = normalizeAdminPermissionKey_(team);
    if (!byTeam[key]) byTeam[key] = { totalHours: 0, entries: 0, studioCount: 0, breakCount: 0, rooms: Object.create(null), accounts: Object.create(null), mcs: Object.create(null), ops: Object.create(null) };
    var agg = byTeam[key]; agg.totalHours += item.hours; agg.entries++; agg.studioCount += item.studios; agg.breakCount += item.breaks;
    if (item.studios) agg.rooms[String(item.studios)] = true;
    if (item.liveAccount) agg.accounts[item.liveAccount] = true;
    if (item.mc) agg.mcs[item.mc] = true;
    if (item.op) agg.ops[item.op] = true;
  }
  Object.keys(byTeam).forEach(function(key) { var a = byTeam[key]; a.rooms = Object.keys(a.rooms); a.accounts = Object.keys(a.accounts); a.mcs = Object.keys(a.mcs); a.ops = Object.keys(a.ops); a.totalHours = Math.round(a.totalHours * 100) / 100; });
  return { rows: rows, byTeam: byTeam };
}

function getAdminOperationalReportData(reportType, selectedMonth, selectedDay, teamFilter, sessionToken, ipAddress) {
  var viewKeys = { dailyReview: 'dailyReview', opSummary: 'opSummary', kpiReport: 'kpiReport' };
  var subViewKeys = { dailyReview: 'dailyReview.records', opSummary: 'opSummary.teams', kpiReport: 'kpiReport.summary' };
  var viewKey = viewKeys[cleanStr_(reportType)];
  if (!viewKey) return { success: false, message: 'ไม่พบประเภทรายงานที่ต้องการ' };
  var auth = requireAdminSubview_(sessionToken, ipAddress, viewKey, subViewKeys[reportType]);
  if (!auth.success) return auth;

  try {
    var source = aceOpenSpreadsheet_('opReport');
    var months = getAvailableMonths_(source);
    var month = cleanStr_(selectedMonth);
    if (months.indexOf(month) < 0) month = months.length ? months[0] : '';
    if (!month) return { success: true, reportType: reportType, month: '', availableMonths: [], rows: [], teams: [], summary: {}, message: 'ยังไม่มีชีตข้อมูลรายเดือนในแหล่งข้อมูล' };

    var monthly = getAllMonthData_(month, { spreadsheet: source, availableMonths: months });
    if (!monthly || !monthly.success && !Array.isArray(monthly.list)) return { success: false, message: 'ไม่สามารถอ่านข้อมูลเดือนที่เลือกได้' };
    var currentTeams = getCurrentTeamNameMap_(source);
    if (!currentTeams) currentTeams = getCurrentTeamNameMap_();
    var allowedTeam = cleanStr_(teamFilter);
    var scoped = (monthly.list || []).filter(function(item) {
      if (!isCurrentActiveRecord_(item, currentTeams)) return false;
      if (!adminTeamAllowed_(auth.policy, item.team)) return false;
      if (!adminVjAllowed_(auth.policy, item.vjName, item.team)) return false;
      return !allowedTeam || normalizeAdminPermissionKey_(item.team) === normalizeAdminPermissionKey_(allowedTeam);
    });
    var day = Math.max(1, Math.min(31, Number(selectedDay) || new Date().getDate()));
    var dayIndex = day - 1;
    var teams = Object.create(null);
    var rows = scoped.map(function(item) {
      var daily = Array.isArray(item.dailyEarnings) ? item.dailyEarnings : [];
      var dailyAmount = dayIndex < daily.length ? parseDiamondVal_(daily[dayIndex]) : 0;
      // getAllMonthData_ already parses each daily cell once. Reuse the cached
      // aggregate here instead of parsing up to 31 values again per employee.
      var sum = Number.isFinite(Number(item.dailyTotal)) ? Number(item.dailyTotal) : daily.reduce(function(total, value) { return total + parseDiamondVal_(value); }, 0);
      var team = cleanStr_(item.team) || 'ไม่ระบุทีม';
      if (!teams[team]) teams[team] = { team: team, members: 0, resigned: 0, active: 0, vjCount: 0, mcCount: 0, opMembers: [], target: 0, monthly: 0, daily: 0, workDays: 0, leaveDays: 0, reviewCount: 0 };
      var group = teams[team];
      var resigned = isResignedVj_(item);
      var role = cleanStr_(item.role).toLowerCase();
      group.members++;
      if (resigned) group.resigned++; else group.active++;
      if (role.indexOf('mc') >= 0) group.mcCount++; else if (role.indexOf('vj') >= 0) group.vjCount++;
      group.target += Number(item.targetDiamond) || 0;
      group.monthly += Number(item.currentDiamond) || 0;
      group.daily += dailyAmount;
      group.workDays += Number(item.workDays) || 0;
      group.leaveDays += Number(item.leaveDays) || 0;
      if (sum !== Number(item.currentDiamond || 0)) group.reviewCount++;
      return {
        vjName: cleanStr_(item.vjName), employeeId: cleanStr_(item.employeeId), fullName: cleanStr_(item.fullName), team: team, profilePic: cleanStr_(item.profilePic),
        tiktokId: cleanStr_(item.tiktokId), dailyEarnings: daily,
        role: cleanStr_(item.role) || '-', employmentStatus: cleanStr_(item.employmentStatus) || 'ไม่ระบุ',
        dailyAmount: dailyAmount, dailyTotal: sum, monthly: Number(item.currentDiamond) || 0,
        target: Number(item.targetDiamond) || 0,
        achievement: Number(item.targetDiamond) > 0 ? Math.round((Number(item.currentDiamond) || 0) / Number(item.targetDiamond) * 100) : 0,
        reconciliation: sum === Number(item.currentDiamond || 0) ? 'ยอดรวมตรงกัน' : 'ควรตรวจสอบ',
        workDays: Number(item.workDays) || 0, leaveDays: Number(item.leaveDays) || 0
      };
    });
    var opRoster = reportType === 'opSummary' ? getOperationalOpRosterByTeam_(source, auth.policy) : Object.create(null);
    var liveMetadata = reportType === 'opSummary' ? getAcebLiveMetadataForMonth_(source, month, auth.policy, currentTeams) : { rows: [], byTeam: Object.create(null) };
    var teamProfileMap = reportType === 'opSummary' ? getTeamProfileMap_(source) : Object.create(null);
    if (reportType === 'opSummary' && !Object.keys(teamProfileMap).length) teamProfileMap = getTeamProfileMap_();
    var profileByName = Object.create(null);
    (monthly.list || []).forEach(function(item) {
      var profileKey = normalizeMappingVjOwner_(item.vjName || item.stageName);
      if (profileKey && item.profilePic) profileByName[profileKey] = item.profilePic;
    });
    var teamKeyByNormalizedName = Object.create(null);
    Object.keys(teams).forEach(function(teamKey) {
      teamKeyByNormalizedName[normalizeAdminPermissionKey_(teams[teamKey].team)] = teamKey;
    });
    Object.keys(opRoster).forEach(function(key) {
      if (!isCurrentTeamName_(opRoster[key].team, currentTeams)) return;
      if (allowedTeam && normalizeAdminPermissionKey_(opRoster[key].team) !== normalizeAdminPermissionKey_(allowedTeam)) return;
      var normalizedTeam = normalizeAdminPermissionKey_(opRoster[key].team);
      var existingTeamKey = teamKeyByNormalizedName[normalizedTeam];
      var targetTeamKey = existingTeamKey || opRoster[key].team;
      if (!teams[targetTeamKey]) {
        teams[targetTeamKey] = { team: opRoster[key].team, members: 0, resigned: 0, active: 0, vjCount: 0, mcCount: 0, opMembers: [], target: 0, monthly: 0, daily: 0, workDays: 0, leaveDays: 0, reviewCount: 0 };
        teamKeyByNormalizedName[normalizedTeam] = targetTeamKey;
      }
      teams[targetTeamKey].opMembers = opRoster[key].members.map(function(member) {
        var profileKey = normalizeMappingVjOwner_(member.stageName || member.fullName);
        return { stageName: member.stageName, fullName: member.fullName, role: member.role, status: member.status, profilePic: profileByName[profileKey] || '' };
      });
    });
    Object.keys(teams).forEach(function(teamKey) {
      var teamItem = teams[teamKey];
      teamItem.live = liveMetadata.byTeam[normalizeAdminPermissionKey_(teamItem.team)] || { totalHours: 0, entries: 0, studioCount: 0, breakCount: 0, rooms: [], accounts: [], mcs: [], ops: [] };
      teamItem.profilePic = teamProfileMap[cleanStr_(teamItem.team).toLowerCase().replace(/\s+/g, ' ').trim()] || '';
    });
    var teamRows = Object.keys(teams).map(function(key) {
      var item = teams[key];
      item.opCount = (item.opMembers || []).length;
      item.achievement = item.target > 0 ? Math.round(item.monthly / item.target * 100) : 0;
      return item;
    }).sort(function(a, b) { return b.monthly - a.monthly; });
    rows.sort(function(a, b) { return reportType === 'dailyReview' ? b.dailyAmount - a.dailyAmount : b.monthly - a.monthly; });
    var summary = {
      teamCount: teamRows.length, memberCount: rows.length,
      activeCount: rows.length, resignedCount: 0, dailyTotal: 0, monthlyTotal: 0,
      targetTotal: 0, reviewCount: 0,
      opCount: teamRows.reduce(function(total, item) { return total + (Number(item.opCount) || 0); }, 0),
      liveHours: liveMetadata.rows.reduce(function(total, item) { return total + (Number(item.hours) || 0); }, 0),
      liveRecordCount: liveMetadata.rows.length,
      sourceNote: 'ยอด KPI จากชีตเดือน · ชั่วโมงไลฟ์จาก ACEB_Export_Metadata · รายชื่อผู้ดูแลจาก OP_Team_Config · อ่านข้อมูลต้นทางเท่านั้น'
    };
    rows.forEach(function(item) {
      summary.dailyTotal += item.dailyAmount;
      summary.monthlyTotal += item.monthly;
      summary.targetTotal += item.target;
      if (item.reconciliation === 'ควรตรวจสอบ') summary.reviewCount++;
    });
    return { success: true, reportType: reportType, month: month, day: day, availableMonths: months, rows: rows, teams: teamRows, summary: summary, liveRows: liveMetadata.rows };
  } catch (err) {
    aceLog_('Operational report read failed (' + reportType + '): ' + cleanStr_(err && err.message));
    return { success: false, message: 'โหลดรายงานไม่สำเร็จ กรุณาตรวจสอบสิทธิ์เข้าถึงชีตข้อมูลต้นทาง' };
  }
}

