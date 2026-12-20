// ------------------------------------------
// 🔓 Authentication & Data Return
// ------------------------------------------

function verifyAndGetPersonalData(vjStageName, inputPassword, selectedMonth, ipAddress, deviceInfo, sessionToken, deviceType, employeeId) {
  try {
    var isNewLogin = !sessionToken;
    var session = null;
    var targetName = cleanStr_(vjStageName).toLowerCase();
    var targetEmployeeId = cleanStr_(employeeId);
    if (isNewLogin) {
      if (!targetName) return { success: false, message: 'เข้าสู่ระบบไม่สำเร็จ กรุณารอสักครู่แล้วลองใหม่' };
      if (isLoginRateLimited_('VJ', targetName)) return { success: false, code: 'RATE_LIMITED', message: aceLockedOutMessage_() };
      var permCheck = checkAccessPermission_(vjStageName, ipAddress);
      if (!permCheck.allowed) return { success: false, code: 'LOCKED', message: '⛔ ' + permCheck.reason };
    } else {
      var auth = requireSession_(sessionToken, 'VJ', ipAddress, deviceType);
      if (!auth.success) return auth;
      session = auth.session;
      vjStageName = session.userName;
      targetName = cleanStr_(vjStageName).toLowerCase();
      targetEmployeeId = cleanStr_(session.employeeId);
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var vjSheet = aceSheetByName_(ss, 'vj mc all') || aceSheetByName_(ss, 'VJ MC ALL') || aceSheetByName_(ss, 'vj_mc_all');
    var targetPass = cleanStr_(inputPassword);
    if (!vjSheet) return { success: false, message: 'ไม่พบข้อมูลบัญชีผู้ใช้' };
    var vjValues;
    if (isNewLogin) {
      // ตรวจรหัสผ่าน: อ่านชีตสดเสมอ (แคชไม่มีคอลัมน์ PIN)
      var vjLastRow = vjSheet.getLastRow();
      vjValues = vjLastRow ? vjSheet.getRange(1, 1, vjLastRow, Math.min(14, Math.max(13, vjSheet.getLastColumn()))).getValues() : [];
    } else {
      // กลับเข้าเว็บด้วยเซสชันเดิม: ไม่ต้องใช้ PIN จึงอ่านผ่านแคชได้
      vjValues = getCachedSheetValues_(vjSheet, 'vj_roster', 14, 120);
    }
    var hRow = vjValues[0] || [];
    var stageIdx = 1, passIdx = -1, nameIdx = 0, teamIdx = 2, roleIdx = 3, shiftIdx = 5, tiktokIdx = 7, employmentStatusIdx = 12, employeeIdIdx = 13;
    for (var c = 0; c < hRow.length; c++) {
      var hStr = cleanStr_(hRow[c]).toUpperCase().replace(/[\s_-]+/g, '');
      if (hStr === 'STGENAME' || hStr === 'STAGENAME' || hStr === 'ชื่อการแสดง') stageIdx = c;
      if (hStr === 'NAME' || hStr === 'FULLNAME' || hStr === 'ชื่อ') nameIdx = c;
      if (hStr === 'TEAM' || hStr === 'ทีม') teamIdx = c;
      if (hStr === 'ROLE' || hStr === 'ตำแหน่ง') roleIdx = c;
      if (hStr === 'SHIFT' || hStr === 'เวลาทำงาน') shiftIdx = c;
      if (hStr === 'IDTIKTOK' || hStr === 'TIKTOKID' || hStr === 'TIKTOK') tiktokIdx = c;
      if (['EMPLOYEEID','EMPID','STAFFID','รหัสพนักงาน','รหัสบุคลากร'].indexOf(hStr) !== -1) employeeIdIdx = c;
      if (hStr === 'EMPLOYMENTSTATUS' || hStr === 'สถานะการทำงาน') employmentStatusIdx = c;
      if (hStr === 'PASSWORD' || hStr === 'PASSCODE' || hStr === 'PIN' || hStr === 'รหัสผ่าน') passIdx = c;
    }
    var userProfile = null, matchingIdentityCount = 0, matchingStageCount = 0;
    for (var i = 1; i < vjValues.length; i++) {
      if (cleanStr_(vjValues[i][stageIdx]).toLowerCase() !== targetName) continue;
      if (!isResignedStatus_(vjValues[i][employmentStatusIdx])) matchingStageCount++;
      var rowEmployeeId = cleanStr_(vjValues[i][employeeIdIdx]);
      if (isNewLogin && (!targetEmployeeId || rowEmployeeId.toLowerCase() !== targetEmployeeId.toLowerCase())) continue;
      if (!isNewLogin && targetEmployeeId && rowEmployeeId.toLowerCase() !== targetEmployeeId.toLowerCase()) continue;
      matchingIdentityCount++;
      if (matchingIdentityCount > 1) { userProfile = null; break; }
      var storedPin = passIdx >= 0 ? cleanStr_(vjValues[i][passIdx]) : '';
      if (isNewLogin && !aceVerifyStoredPin_(storedPin, targetPass)) {
        recordLoginFailure_('VJ', targetName);
        writeLog_('VJ', vjStageName, 'LOGIN_FAILED', 'รหัสผ่านไม่ถูกต้อง', ipAddress, deviceInfo);
        return { success: false, message: aceLoginFailureMessage_('ชื่อบัญชีหรือรหัสผ่านไม่ถูกต้อง', 'VJ', targetName) };
      }
      userProfile = {
        stageName: cleanStr_(vjValues[i][stageIdx]) || cleanStr_(vjStageName),
        employeeId: rowEmployeeId,
        fullName: cleanStr_(vjValues[i][nameIdx]) || cleanStr_(vjStageName),
        role: cleanStr_(vjValues[i][roleIdx]),
        team: cleanStr_(vjValues[i][teamIdx]) || '-',
        shift: cleanStr_(vjValues[i][shiftIdx]) || '-',
        employmentStatus: cleanStr_(vjValues[i][employmentStatusIdx]),
        profilePic: getProfilePicUrl_(cleanStr_(vjValues[i][tiktokIdx]), vjStageName)
      };
      break;
    }
    if (!userProfile) {
      if (isNewLogin) recordLoginFailure_('VJ', targetName);
      writeLog_('VJ', vjStageName, 'LOGIN_FAILED', matchingIdentityCount > 1 ? 'พบบัญชี Stage Name และ Employee ID ซ้ำ ต้องตรวจสอบข้อมูล' : 'ไม่พบบัญชีที่ตรงกับ Stage Name และ Employee ID', ipAddress, deviceInfo);
      return { success: false, message: isNewLogin ? aceLoginFailureMessage_('ชื่อบัญชีหรือรหัสผ่านไม่ถูกต้อง', 'VJ', targetName) : 'ชื่อบัญชีหรือรหัสผ่านไม่ถูกต้อง' };
    }
    if (!isActiveVjStatus_(userProfile.employmentStatus)) {
      // Runs for new logins and for every return with a saved session, so a VJ
      // whose status is changed away from Active is signed out on the next load.
      writeLog_('VJ', vjStageName, 'LOGIN_DENIED_NOT_ACTIVE', 'ปฏิเสธการเข้าใช้งาน: สถานะไม่ใช่ Active (' + (userProfile.employmentStatus || 'ว่าง') + ')', ipAddress, deviceInfo);
      return { success: false, code: 'NOT_ACTIVE', message: 'บัญชีนี้ไม่ได้อยู่ในสถานะ Active กรุณาติดต่อแอดมิน' };
    }
    if (isNewLogin) {
      clearLoginFailures_('VJ', targetName);
    }
    var loginTrackingState = loginTrackingEvaluate_({ employeeId: userProfile.employeeId, stageName: userProfile.stageName, team: userProfile.team, role: userProfile.role, ipAddress: ipAddress, deviceInfo: deviceInfo }, true);
    if (loginTrackingState.status !== 'ACTIVE') {
      var blockReasons={AUTO_BLOCKED:'ไม่ได้เข้าสู่ระบบติดต่อกันเกิน '+loginTrackingState.policy.maxInactiveDays+' วัน',MANUAL_BLOCKED:loginTrackingState.reason||'ผู้ดูแลระบบระงับบัญชี',TEAM_DISABLED:loginTrackingState.reason||'ทีมถูกปิดใช้งานชั่วคราว',SCHEDULED_OFF:loginTrackingState.reason||'อยู่นอกช่วงเวลาเปิดให้บริการ'};
      var schedule=loginTrackingState.accountSchedule||{},teamRule=loginTrackingState.teamRule||{};
      return { success:false,code:loginTrackingState.status,blockedInfo:{status:loginTrackingState.status,stageName:cleanStr_(userProfile.stageName),employeeId:cleanStr_(userProfile.employeeId),team:cleanStr_(userProfile.team),reason:blockReasons[loginTrackingState.status]||loginTrackingState.reason,maxInactiveDays:loginTrackingState.policy.maxInactiveDays,inactiveDays:loginTrackingState.inactive?loginTrackingState.inactive.days:null,inactiveHours:loginTrackingState.inactive?loginTrackingState.inactive.hours:null,lastLogin:loginTrackingState.lastLogin?Utilities.formatDate(loginTrackingState.lastLogin,'Asia/Bangkok','yyyy-MM-dd HH:mm:ss'):'',nextReset:loginTrackingFormatDate_(loginTrackingState.nextReset),scheduledOpenAt:loginTrackingFormatDate_(loginTrackingDate_(schedule.openAt||teamRule.openAt||loginTrackingState.policy.systemScheduleStart)),scheduledCloseAt:loginTrackingFormatDate_(loginTrackingDate_(schedule.closeAt||teamRule.closeAt||loginTrackingState.policy.systemScheduleEnd)),contactMessage:loginTrackingState.policy.blockedContactMessage,contactChannels:loginTrackingState.policy.blockedContactChannels||[]},message:'บัญชีของคุณถูกระงับการเข้าใช้งานชั่วคราว: '+(blockReasons[loginTrackingState.status]||loginTrackingState.reason||'กรุณาติดต่อผู้ดูแลระบบ') };
    }

    var allData = getAllMonthData_(selectedMonth);
    // Monthly KPI sheets currently identify VJs by Stage Name only. If that
    // name belongs to more than one employee, never attach ambiguous metrics
    // to an account even though authentication itself was resolved by ID.
    if (matchingStageCount > 1) {
      return { success: false, code: 'AMBIGUOUS_MONTH_IDENTITY', message: 'เข้าสู่ระบบได้ด้วย Employee ID แต่ข้อมูล KPI/ย้อนหลังระบุเฉพาะ Stage Name ซึ่งซ้ำกัน จึงยังจับคู่ข้อมูลของบัญชีนี้อย่างปลอดภัยไม่ได้ กรุณาให้ผู้ดูแลเพิ่ม Employee ID ในแหล่งข้อมูลรายเดือน' };
    }
    var roleKey = userProfile.role.toUpperCase().trim();
    var isAttendanceRole = roleKey === 'HR' || roleKey === 'MC';
    var attendanceOnly = !allData || !allData.list;
    if (attendanceOnly && !isAttendanceRole) {
      return { success: false, code: 'MONTH_DATA_UNAVAILABLE', message: 'ไม่พบข้อมูลประจำเดือน ' + (selectedMonth || '') };
    }

    var currentTeams = getCurrentTeamNameMap_();
    var sortedList = attendanceOnly ? [] : getCurrentActiveMonthList_(allData.list || [], currentTeams);
    var personalData = null;
    var rank = 0;
    var nextRankInfo = null;

    var monthlyIdentityMatches = 0;
    for (var k = 0; k < sortedList.length; k++) {
      if (cleanStr_(sortedList[k].vjName).toLowerCase() === targetName) {
        monthlyIdentityMatches++;
        if (monthlyIdentityMatches > 1) { personalData = null; break; }
        personalData = sortedList[k];
        rank = k + 1;
        if (rank > 1) {
          var aheadVJ = sortedList[k - 1];
          nextRankInfo = {
            aheadRank: k,
            aheadVJName: aheadVJ.vjName,
            aheadDiamonds: aheadVJ.currentDiamond,
            diamondsNeededToPass: (aheadVJ.currentDiamond - personalData.currentDiamond) + 1
          };
        } else if (sortedList.length > 1) {
          var runnerUp = sortedList[1];
          nextRankInfo = {
            leadMargin: personalData.currentDiamond - runnerUp.currentDiamond,
            runnerUpName: runnerUp.vjName
          };
        }
      }
    }

    if (monthlyIdentityMatches > 1) {
      return { success: false, code: 'AMBIGUOUS_MONTH_IDENTITY', message: 'พบ Stage Name ซ้ำในข้อมูลรายเดือน ซึ่งไม่มี Employee ID สำหรับแยกบัญชี กรุณาให้ผู้ดูแลตรวจสอบข้อมูลก่อน' };
    }
    if (!personalData && isAttendanceRole) {
      attendanceOnly = true;
      personalData = {
        stageName: userProfile.stageName, fullName: userProfile.fullName,
        team: userProfile.team, role: userProfile.role, shift: userProfile.shift,
        profilePic: userProfile.profilePic, rank: 0, totalVJs: 0,
        targetDiamond: 0, currentDiamond: 0, remainingDiamond: 0,
        progressPercent: 0, dailyEarnings: [], nextRankInfo: null
      };
    }
    if (!personalData) {
      return { success: false, code: 'MONTH_DATA_UNAVAILABLE', message: 'ไม่พบข้อมูลของบัญชีนี้ในเดือน ' + selectedMonth };
    }

    personalData.rank = rank;
    personalData.employeeId = userProfile.employeeId;
    personalData.totalVJs = sortedList.length;
    personalData.nextRankInfo = nextRankInfo;

    var attRes = getAttendanceRecords_(selectedMonth || '', vjStageName);
    var attendanceList = attRes.success ? attRes.records : [];

    var annRes = getActiveAnnouncements_(vjStageName, 'VJ');
    var announcements = annRes.success ? annRes.list : [];

    if (isNewLogin) {
      recordSuccessfulVjLogin_(userProfile, ipAddress, deviceInfo);
      sessionToken = issueSession_('VJ', userProfile.stageName, deviceType, userProfile.employeeId, userProfile.team, { device: deviceInfo, ip: ipAddress });
      writeLog_('VJ', userProfile.stageName, 'LOGIN_SUCCESS', 'เข้าสู่ระบบเดือน: ' + (selectedMonth || '-'), ipAddress, deviceInfo);
    }

    return {
      success: true,
      month: selectedMonth,
      personalData: personalData,
      permissionStamp: getAceSessionPermissionStamp_('VJ', userProfile.stageName, userProfile.employeeId, userProfile.team),
      attendanceOnly: attendanceOnly,
      attendanceList: attendanceList,
      attendanceSourceWarning: attRes.sourceWarning || '',
      announcements: announcements,
      systemVersionInfo: getSystemVersionInfo(),
      sessionToken: sessionToken,
      sessionDeviceType: session ? session.deviceType : sessionDeviceType_(deviceType),
      sessionExpiresInSeconds: sessionTtlSeconds_(session ? session.deviceType : deviceType)
    };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: 'เกิดข้อผิดพลาด: ' + err.toString() };
  }
}

function getTeamProfileMap_(spreadsheet) {
  var result = Object.create(null);
  try {
    var ss = spreadsheet || SpreadsheetApp.getActiveSpreadsheet();
    var sheet = aceSheetByName_(ss, 'Team Data') || aceSheetByName_(ss, 'team data');
    if (!sheet) return result;
    var lastRow = sheet.getLastRow();
    if (lastRow < 2 || sheet.getLastColumn() < 2) return result;
    // Team Data uses column A for team name and column B for the team profile.
    var values = getCachedSheetValues_(sheet, 'team_profile_map', 2, 300, true);
    var firstDataRow = 0;
    var firstTeamValue = cleanStr_(values[0] && values[0][0]).toUpperCase().replace(/[\s_-]+/g, '');
    var firstProfileValue = cleanStr_(values[0] && values[0][1]).toUpperCase().replace(/[\s_-]+/g, '');
    if (['TEAM','TEAMNAME','ทีม','ชื่อทีม'].indexOf(firstTeamValue) !== -1 || ['PROFILE','PROFILEPIC','PROFILEPICTURE','PROFILEIMAGE','PROFILEPHOTO','PROFILEURL','TEAMPROFILE','TEAMPROFILEURL','TEAMIMAGE','TEAMPHOTO','IMAGE','IMAGEURL','PHOTO','PHOTOURL','AVATAR','AVATARURL','LOGO','LOGOURL','รูปทีม','รูปภาพทีม','รูปโปรไฟล์ทีม','โปรไฟล์ทีม','ภาพทีม'].indexOf(firstProfileValue) !== -1) firstDataRow = 1;
    for (var r = firstDataRow; r < values.length; r++) {
      var teamName = cleanStr_(values[r][0]);
      if (!teamName) continue;
      var profile = cleanStr_(values[r][1]);
      if (/^https:\/\/drive\.google\.com\//i.test(profile)) {
        var driveIdMatch = profile.match(/(?:[?&]id=|\/file\/d\/)([A-Za-z0-9_-]{20,})/);
        if (driveIdMatch) profile = 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(driveIdMatch[1]) + '&sz=w320';
      }
      var tiktokProfileMatch = profile.match(/^https:\/\/(?:www\.)?tiktok\.com\/@([A-Za-z0-9._]{2,24})\/?$/i);
      if (tiktokProfileMatch) profile = 'https://unavatar.io/tiktok/' + encodeURIComponent(tiktokProfileMatch[1]);
      var tiktokHandle = profile.replace(/^@/, '').trim();
      if (/^[A-Za-z0-9._]{2,24}$/.test(tiktokHandle)) profile = 'https://unavatar.io/tiktok/' + encodeURIComponent(tiktokHandle);
      if (profile && !/^https:\/\//i.test(profile) && /^[A-Za-z0-9_-]{20,}$/.test(profile)) {
        profile = 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(profile) + '&sz=w320';
      }
      if (profile) result[teamName.toLowerCase().replace(/\s+/g, ' ').trim()] = profile;
    }
  } catch (err) {
    aceLog_('Team Data profile lookup failed: ' + cleanStr_(err && err.message));
  }
  return result;
}

/** Returns resigned staff and their score for one selected month. */
function getAdminEmployeeHistoryData(selectedMonth, sessionToken, ipAddress, vjOnlyReport) {
  try {
    var auth = requireAdminView_(sessionToken, ipAddress, 'employeeHistory');
    var staffReportOnly = vjOnlyReport === true;
    if (!auth.success) {
      auth = requireAdminView_(sessionToken, ipAddress, 'staffReport');
      if (!auth.success) return auth;
      staffReportOnly = true;
    } else if (auth.policy && auth.policy.custom && auth.policy.allowedViews.indexOf('employeeHistory') < 0 && auth.policy.allowedViews.indexOf('staffReport') >= 0) {
      staffReportOnly = true;
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var months = getAvailableMonths_(ss);
    if (!selectedMonth || months.indexOf(selectedMonth) < 0) selectedMonth = months[0] || '';
    var scoreMap = Object.create(null);
    if (selectedMonth) {
      var monthly = getAllMonthData_(selectedMonth, { spreadsheet: ss, availableMonths: months });
      (monthly && monthly.list || []).forEach(function(item) {
        if (staffReportOnly && !(/\bVJ\b|วีเจ/i.test(cleanStr_(item.role || item.position)))) return;
        var key = normalizeMappingVjOwner_(item.vjName || item.stageName) + '|' + normalizeMappingVjOwner_(item.team);
        if (!key) return;
        var score = scoreMap[key] || (scoreMap[key] = { diamonds: 0, target: 0, dailyEarnings: [] });
        score.diamonds += Number(item.currentDiamond) || 0;
        score.target += Number(item.targetDiamond) || 0;
        (item.dailyEarnings || []).forEach(function(value, index) {
          var dayValue = parseDiamondVal_(value);
          score.dailyEarnings[index] = (Number(score.dailyEarnings[index]) || 0) + dayValue;
        });
      });
    }

    var sheet = aceSheetByName_(ss, 'vj mc all') || aceSheetByName_(ss, 'VJ MC ALL') || aceSheetByName_(ss, 'vj_mc_all');
    if (!sheet) return { success: true, month: selectedMonth, availableMonths: months, resignedCount: 0, workingCount: 0, unknownCount: 0, scoredEmployeeCount: 0, totalDiamonds: 0, roleSummary: [], list: [] };
    var rows = getCachedSheetValues_(sheet, 'vj_roster', 14, 120) || [];
    var headerRow = -1, bestScore = 0;
    for (var r = 0; r < Math.min(rows.length, 5); r++) {
      var headerScore = 0;
      (rows[r] || []).forEach(function(cell) {
        var h = cleanStr_(cell).toUpperCase().replace(/[\s_-]+/g, '');
        if (h === 'STAGENAME' || h === 'STGENAME' || h === 'ชื่อการแสดง') headerScore += 3;
        if (h === 'ROLE' || h === 'ตำแหน่ง') headerScore += 2;
        if (h === 'TEAM' || h === 'ทีม') headerScore++;
        if (h === 'STATUS' || h === 'EMPLOYMENTSTATUS' || h === 'สถานะ' || h === 'สถานะการทำงาน') headerScore++;
      });
      if (headerScore > bestScore) { bestScore = headerScore; headerRow = r; }
    }
    if (headerRow < 0) headerRow = Math.min(1, Math.max(0, rows.length - 1));
    var indexes = { fullName: 0, stage: 1, team: 2, role: 3, tiktok: 7, status: 12, employeeId: 13 };
    (rows[headerRow] || []).forEach(function(cell, index) {
      var h = cleanStr_(cell).toUpperCase().replace(/[\s_-]+/g, '');
      if (h === 'NAME' || h === 'FULLNAME' || h === 'ชื่อ' || h === 'ชื่อจริง') indexes.fullName = index;
      else if (h === 'STAGENAME' || h === 'STGENAME' || h === 'ชื่อการแสดง') indexes.stage = index;
      else if (h === 'TEAM' || h === 'ทีม') indexes.team = index;
      else if (h === 'ROLE' || h === 'POSITION' || h === 'ตำแหน่ง') indexes.role = index;
      else if (h === 'IDTIKTOK' || h === 'TIKTOKID' || h === 'TIKTOK') indexes.tiktok = index;
      else if (h === 'STATUS' || h === 'EMPLOYMENTSTATUS' || h === 'สถานะ' || h === 'สถานะการทำงาน') indexes.status = index;
      else if (['EMPLOYEEID','EMPID','STAFFID','รหัสพนักงาน','รหัสบุคลากร'].indexOf(h) !== -1) indexes.employeeId = index;
    });

    var list = [], seen = Object.create(null), roleCounts = Object.create(null);
    for (var i = headerRow + 1; i < rows.length; i++) {
      var row = rows[i] || [], stageName = cleanStr_(row[indexes.stage]);
      if (!stageName) continue;
      var team = cleanStr_(row[indexes.team]) || 'ไม่ระบุทีม';
      if (auth.policy && auth.policy.custom && (!adminTeamAllowed_(auth.policy, team) || !adminVjAllowed_(auth.policy, stageName, team))) continue;
      var key = normalizeMappingVjOwner_(stageName);
      var scoreKey = key + '|' + normalizeMappingVjOwner_(team);
      var score = scoreMap[scoreKey] || scoreMap[key] || { diamonds: 0, target: 0, dailyEarnings: [] };
      var role = cleanStr_(row[indexes.role]) || 'ไม่ระบุตำแหน่ง';
      if (staffReportOnly && !(/\bVJ\b|วีเจ/i.test(role))) continue;
      var employmentStatus = cleanStr_(row[indexes.status]);
      var employmentState = getEmploymentState_(employmentStatus);
      var uniqueKey = key + '|' + normalizeMappingVjOwner_(team) + '|' + normalizeMappingVjOwner_(row[indexes.role]);
      if (seen[uniqueKey]) continue;
      seen[uniqueKey] = true;
      var roleKey = normalizeMappingVjOwner_(role) || 'ไม่ระบุตำแหน่ง';
      if (!roleCounts[roleKey]) roleCounts[roleKey] = { role: role, total: 0, working: 0, resigned: 0, unknown: 0 };
      roleCounts[roleKey].total++;
      roleCounts[roleKey][employmentState]++;
      var tiktokId = cleanStr_(row[indexes.tiktok]);
      list.push({ stageName: stageName, employeeId: cleanStr_(row[indexes.employeeId]), fullName: cleanStr_(row[indexes.fullName]) || stageName, team: team,
        role: role, tiktokId: tiktokId,
        profilePic: getProfilePicUrl_(tiktokId, stageName), employmentStatus: employmentStatus,
        employmentState: employmentState,
        monthDiamond: Number(score.diamonds) || 0, targetDiamond: Number(score.target) || 0,
        dailyEarnings: Array.isArray(score.dailyEarnings) ? score.dailyEarnings : [] });
    }
    list.sort(function(a, b) { return b.monthDiamond - a.monthDiamond || a.stageName.localeCompare(b.stageName); });
    var roleSummary = Object.keys(roleCounts).map(function(key) { return roleCounts[key]; }).sort(function(a, b) { return b.total - a.total || a.role.localeCompare(b.role); });
    return { success: true, month: selectedMonth, availableMonths: months,
      employeeCount: list.length,
      resignedCount: list.filter(function(item) { return item.employmentState === 'resigned'; }).length,
      workingCount: list.filter(function(item) { return item.employmentState === 'working'; }).length,
      unknownCount: list.filter(function(item) { return item.employmentState === 'unknown'; }).length,
      scoredEmployeeCount: list.filter(function(item) { return item.monthDiamond > 0; }).length,
      totalDiamonds: list.reduce(function(total, item) { return total + item.monthDiamond; }, 0),
      roleSummary: roleSummary, list: list };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: 'โหลดประวัติพนักงานไม่สำเร็จ: ' + cleanStr_(err && err.message) };
  }
}

function getAdminDashboardData(adminName, adminPin, selectedMonth, ipAddress, deviceInfo, sessionToken, deviceType, deferDashboardExtras, otpCode) {
  try {
    var deferExtras = deferDashboardExtras === true;
    var isNewLogin = !sessionToken;
    var session = null;
    var targetName = cleanStr_(adminName).toLowerCase();
    if (isNewLogin) {
      if (!targetName) return { success: false, message: 'เข้าสู่ระบบไม่สำเร็จ กรุณารอสักครู่แล้วลองใหม่' };
      if (isLoginRateLimited_('ADMIN', targetName)) return { success: false, code: 'RATE_LIMITED', message: aceLockedOutMessage_() };
      var permission = checkAccessPermission_(adminName, ipAddress);
      if (!permission.allowed) return { success: false, message: '⛔ ' + permission.reason };
    } else {
      var auth = requireSession_(sessionToken, 'ADMIN', ipAddress, deviceType);
      if (!auth.success) return auth;
      session = auth.session;
      adminName = session.userName;
      targetName = cleanStr_(adminName).toLowerCase();
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var adminSheet = aceSheetByName_(ss, 'Admins') || aceSheetByName_(ss, 'admins') || aceSheetByName_(ss, 'ADMINS');
    var actualAdminName = '';
    if (isNewLogin) {
      var inputPin = cleanStr_(adminPin);
      if (adminSheet && inputPin) {
        var adminLastRow = adminSheet.getLastRow();
        var adminLastColumn = adminSheet.getLastColumn();
        var adminHRow = adminLastRow ? adminSheet.getRange(1, 1, 1, adminLastColumn).getValues()[0] : [];
        var nameIdx = 0, pinIdx = 1;
        for (var c = 0; c < adminHRow.length; c++) {
          var hStr = cleanStr_(adminHRow[c]).toUpperCase();
          if (hStr === 'NAME' || hStr === 'ADMIN NAME' || hStr === 'ADMIN' || hStr === 'USERNAME' || hStr === 'ชื่อ') nameIdx = c;
          if (hStr === 'PIN' || hStr === 'PASSWORD' || hStr === 'PASSCODE' || hStr === 'รหัสผ่าน') pinIdx = c;
        }
        var firstCredentialColumn = Math.min(nameIdx, pinIdx) + 1;
        var credentialWidth = Math.abs(nameIdx - pinIdx) + 1;
        var credentialRows = adminLastRow > 1 ? adminSheet.getRange(2, firstCredentialColumn, adminLastRow - 1, credentialWidth).getValues() : [];
        for (var i = 0; i < credentialRows.length; i++) {
          var rowAdminName = cleanStr_(credentialRows[i][nameIdx + 1 - firstCredentialColumn]);
          var storedPin = cleanStr_(credentialRows[i][pinIdx + 1 - firstCredentialColumn]);
          if (rowAdminName.toLowerCase() === targetName && storedPin && storedPin === inputPin) {
            actualAdminName = rowAdminName;
            break;
          }
        }
      }
      if (!actualAdminName) {
        recordLoginFailure_('ADMIN', targetName);
        writeLog_('ADMIN', adminName, 'LOGIN_FAILED', 'บัญชี Admin หรือรหัสผ่านไม่ถูกต้อง', ipAddress, deviceInfo);
        return { success: false, message: aceLoginFailureMessage_('บัญชี Admin หรือรหัสผ่านไม่ถูกต้อง', 'ADMIN', targetName) };
      }
      adminName = actualAdminName;
      // 🔐 ยืนยันตัวตน 2 ชั้น (ถ้าแอดมินคนนี้เปิดไว้)
      var otpCheck = typeof aceCheckAdminLoginOtp_ === 'function' ? aceCheckAdminLoginOtp_(adminName, otpCode) : { ok: true };
      if (!otpCheck.ok) {
        if (otpCheck.code === 'OTP_INVALID') {
          recordLoginFailure_('ADMIN', targetName);
          writeLog_('ADMIN', adminName, 'LOGIN_FAILED', 'รหัสยืนยัน 2 ชั้นไม่ถูกต้อง', ipAddress, deviceInfo);
          return { success: false, code: 'OTP_INVALID', message: aceLoginFailureMessage_(otpCheck.message, 'ADMIN', targetName) };
        }
        return { success: false, code: otpCheck.code, message: otpCheck.message };
      }
      var must2faSetup = !otpCheck.enrolled && typeof aceRead2faPolicy_ === 'function' && aceRead2faPolicy_().requireAll;
      clearLoginFailures_('ADMIN', targetName);
    }

    var adminSecurityContext = getAdminSecurityContext_(adminName, ss);
    var adminRole = adminSecurityContext.role;
    var adminEmployeeId = cleanStr_(adminSecurityContext.employeeId);
    var permissionPolicy = readAdminPermissionPolicy_(adminName, ss);
    if (adminRole === 'SUPER_ADMIN') {
      permissionPolicy.custom = false;
      permissionPolicy.allowedViews = ACE_ADMIN_VIEW_KEYS_.slice();
    } else permissionPolicy.allowedViews=permissionPolicy.allowedViews.filter(function(k){return ['password','portalContent','version'].indexOf(k)<0;});
    // Restricted admins who only need operational pages (for example Logs or
    // Attendance) should not trigger a full monthly roster/KPI aggregation.
    var rosterViews=['overall','team','teamSummary','individual','kpiCompare'];
    var rosterSubViews=['overall.kpi','overall.rankings','team.summary','individual.profiles'];
    var mayViewRoster=!permissionPolicy.custom || (permissionPolicy.hasSubViewRules
      ? permissionPolicy.allowedSubViews.some(function(view){return rosterSubViews.indexOf(view)>=0;})
      : permissionPolicy.allowedViews.some(function(view){return rosterViews.indexOf(view)>=0;}));
    var allData = mayViewRoster && typeof getAllMonthData_ === 'function' ? getAllMonthData_(selectedMonth) : {list:[]};
    if (!allData || !allData.list) {
      return { success: false, message: 'ไม่พบข้อมูลประจำเดือน ' + selectedMonth };
    }

    var rollupList = (allData.list || []).slice();
    if (permissionPolicy.custom) rollupList = rollupList.filter(function(vj){ return adminTeamAllowed_(permissionPolicy,vj.team)&&adminVjAllowed_(permissionPolicy,vj.vjName||vj.stageName,vj.team); });
    // Read the current roster independently from the active filter setting:
    // archive rankings must remain available even if a Super Admin changes
    // whether archived rows appear in the active tables.
    var currentTeams = getCurrentTeamNameMap_(ss, true);
    var list = getCurrentActiveMonthList_(rollupList, currentTeams);
    var filterSettings = getCurrentDataFilterSettings_();
    var archivedRows = rollupList.filter(function(item) {
      return isResignedVj_(item) || (currentTeams && !isCurrentTeamName_(item.team, currentTeams));
    });
    var archivedVjMap = Object.create(null), archivedTeamMap = Object.create(null);
    archivedRows.forEach(function(item) {
      var vjName = cleanStr_(item.vjName || item.stageName), teamName = cleanStr_(item.team) || 'ไม่ระบุทีม';
      var employeeId = cleanStr_(item.employeeId);
      var vKey = normalizeAdminPermissionKey_(vjName) + '|||' + normalizeAdminPermissionKey_(teamName) + '|||' + normalizeAdminPermissionKey_(employeeId);
      var vr = archivedVjMap[vKey] || (archivedVjMap[vKey] = { vjName: vjName || '-', employeeId: employeeId, team: teamName, diamonds: 0, resigned: false, dissolvedTeam: false, profilePic: item.profilePic || '', employmentStatus: cleanStr_(item.employmentStatus), target: 0, dailyByDay: Array(31).fill(0) });
      vr.diamonds += Number(item.currentDiamond) || 0;
      vr.target += Number(item.targetDiamond) || 0;
      (Array.isArray(item.dailyEarnings) ? item.dailyEarnings : []).forEach(function(value, dayIndex) {
        if (dayIndex < 31) vr.dailyByDay[dayIndex] += parseDiamondVal_(value);
      });
      vr.resigned = vr.resigned || isResignedVj_(item);
      vr.dissolvedTeam = vr.dissolvedTeam || !!(currentTeams && !isCurrentTeamName_(item.team, currentTeams));
      if (currentTeams && !isCurrentTeamName_(item.team, currentTeams)) {
        var tKey = normalizeAdminPermissionKey_(teamName);
        var tr = archivedTeamMap[tKey] || (archivedTeamMap[tKey] = { teamName: teamName, diamonds: 0, memberCount: 0, members: Object.create(null), dailyByDay: Array(31).fill(0) });
        tr.diamonds += Number(item.currentDiamond) || 0;
        var memberKey = normalizeAdminPermissionKey_(vjName);
        if (!tr.members[memberKey]) {
          tr.members[memberKey] = { vjName: vjName || '-', employeeId: employeeId, profilePic: item.profilePic || '', diamonds: 0, dailyByDay: Array(31).fill(0) };
          tr.memberCount++;
        }
        tr.members[memberKey].diamonds += Number(item.currentDiamond) || 0;
        (Array.isArray(item.dailyEarnings) ? item.dailyEarnings : []).forEach(function(value, dayIndex) {
          if (dayIndex < 31) {
            var dayAmount = parseDiamondVal_(value);
            tr.dailyByDay[dayIndex] += dayAmount;
            tr.members[memberKey].dailyByDay[dayIndex] += dayAmount;
          }
        });
      }
    });
    var archivedVjRanking = Object.keys(archivedVjMap).map(function(key) { return archivedVjMap[key]; }).sort(function(a,b) { return b.diamonds-a.diamonds; });
    var archivedTeamRanking = Object.keys(archivedTeamMap).map(function(key) {
      var team = archivedTeamMap[key];
      team.members = Object.keys(team.members).map(function(memberKey) { return team.members[memberKey]; }).sort(function(a,b) { return b.diamonds-a.diamonds; });
      return team;
    }).sort(function(a,b) { return b.diamonds-a.diamonds; });
    var rosterCounts = mayViewRoster ? getVjRosterCounts_(ss, permissionPolicy) : { currentVjCount: 0, allVjCount: 0, employeeCount: 0 };
    var scopedRosterList = list.slice();
    // Keep historical/resigned/dissolved scores in the company total; active
    // lists, headcounts and rankings remain filtered separately.
    var totalCompanyDiamonds = rollupList.reduce(function(sum, item) { return sum + (Number(item.currentDiamond) || 0); }, 0);
    var activeCompanyDiamonds = 0;
    var totalCompanyTarget = 0;
    var teamMap = {};
    var teamProfileMap = list.length ? getTeamProfileMap_(ss) : Object.create(null);

    list.forEach(function(vj) {
      var diamonds = Number(vj.currentDiamond) || 0;
      var target = Number(vj.targetDiamond) || 0;
      activeCompanyDiamonds += diamonds;
      totalCompanyTarget += target;

      var tName = vj.team || 'ไม่ระบุทีม';
      if (!teamMap[tName]) {
        teamMap[tName] = {
          teamName: tName,
          totalDiamonds: 0,
          activeDiamonds: 0,
          resignedDiamonds: 0,
          activeTarget: 0,
          resignedTarget: 0,
          memberCount: 0,
          resignedCount: 0,
          resignedMembers: [],
          members: []
        };
      }
      teamMap[tName].totalDiamonds += diamonds;
      teamMap[tName].activeDiamonds += diamonds;
      teamMap[tName].activeTarget += target;
      teamMap[tName].memberCount += 1;
      teamMap[tName].members.push(vj);
    });

    var companyKPIPercent = totalCompanyTarget > 0 ? Math.round((activeCompanyDiamonds / totalCompanyTarget) * 100) : 0;

    var teamSummaryList = [];
    for (var teamKey in teamMap) {
      var t = teamMap[teamKey];
      var avgDiamonds = t.memberCount > 0 ? Math.round(t.activeDiamonds / t.memberCount) : 0;
      t.members.sort(function(a, b) { return (Number(b.currentDiamond) || 0) - (Number(a.currentDiamond) || 0); });
      teamSummaryList.push({
        teamName: t.teamName,
        totalDiamonds: t.totalDiamonds,
        memberCount: t.memberCount,
        resignedCount: t.resignedCount,
        resignedDiamonds: t.resignedDiamonds,
        activeDiamonds: t.activeDiamonds,
        totalTarget: t.activeTarget + t.resignedTarget,
        resignedTarget: t.resignedTarget,
        avgDiamonds: avgDiamonds,
        profilePic: teamProfileMap[cleanStr_(t.teamName).toLowerCase().replace(/\s+/g, ' ').trim()] || '',
        members: t.members,
        resignedMembers: t.resignedMembers
      });
    }

    teamSummaryList.sort(function(a, b) { return b.totalDiamonds - a.totalDiamonds; });

    var canLoadAttendance=permissionPolicy.allowedViews.indexOf('attendance')>=0||permissionPolicy.allowedViews.indexOf('summary')>=0;
    var attRes = !deferExtras && canLoadAttendance && typeof getAttendanceRecords_ === 'function' ? getAttendanceRecords_(selectedMonth, null) : { success: false, records:[], sourceWarning:'' };
    var employmentStatusMap = canLoadAttendance && attRes && attRes.success ? getVJEmploymentStatusMap_(ss) : Object.create(null);
    var attendanceList = (attRes && attRes.success) ? attRes.records.filter(function(r) {
      return !shouldExcludeResignedVjName_(r.vjName || r.stageName || r.name, employmentStatusMap);
    }) : [];
    if (permissionPolicy.custom) attendanceList = attendanceList.filter(function(r){ return scopedRosterList.some(function(v){ return normalizeAdminPermissionKey_(v.vjName||v.stageName)===normalizeAdminPermissionKey_(r.vjName||r.stageName||r.name); }); });
    var attendanceSummaryList=null;
    if(permissionPolicy.custom&&permissionPolicy.hasSubViewRules&&!adminSubviewAllowed_(permissionPolicy,'attendance.records')){
      var attendanceAgg=Object.create(null);
      attendanceList.forEach(function(row){var name=cleanStr_(row.vjName||row.stageName||row.name);if(!name)return;var key=normalizeAdminPermissionKey_(name);var agg=attendanceAgg[key]||(attendanceAgg[key]={name:name,team:cleanStr_(row.team)||'-',onTime:0,late:0,absent:0,lateMinutes:0});if(row.status==='ตรงเวลา')agg.onTime++;else if(row.status==='สาย'){agg.late++;agg.lateMinutes+=Number(row.lateMinutes)||0;}else agg.absent++;});
      attendanceSummaryList={summaryOnly:true,groups:Object.keys(attendanceAgg).map(function(key){var row=attendanceAgg[key];return {vjName:row.name,team:row.team,onTime:row.onTime,late:row.late,absent:row.absent,lateMinutes:row.lateMinutes};})};
      attendanceList=[];
    }

    var logsRes = !deferExtras && permissionPolicy.allowedViews.indexOf('logs')>=0 && typeof getLogs_ === 'function' ? getLogs_(selectedMonth) : { success: false, logs:[] };
    var logsList = (logsRes && logsRes.success) ? logsRes.logs : [];
    if(permissionPolicy.custom && permissionPolicy.hasSubViewRules && !adminSubviewAllowed_(permissionPolicy,'logs.records')) logsList=[];

    var annRes = !deferExtras && (permissionPolicy.allowedViews.indexOf('annCreate')>=0 || permissionPolicy.allowedViews.indexOf('annStats')>=0) && typeof getActiveAnnouncements_ === 'function' ? getActiveAnnouncements_(adminName, 'ADMIN') : { success: false, list:[] };
    var announcements = (annRes && annRes.success) ? annRes.list : [];
    if(permissionPolicy.custom && permissionPolicy.hasSubViewRules && !adminSubviewAllowed_(permissionPolicy,'annCreate.create')) announcements=[];

    var annStatsRes = !deferExtras && permissionPolicy.allowedViews.indexOf('annStats')>=0 && typeof getAnnouncementStats_ === 'function' ? getAnnouncementStats_() : null;
    var announcementStats = (annStatsRes && annStatsRes.success) ? annStatsRes : { stats: [], totalAnnouncements: 0, totalViews: 0 };
    if(permissionPolicy.custom && permissionPolicy.hasSubViewRules && !adminSubviewAllowed_(permissionPolicy,'annStats.analytics')) announcementStats={stats:[],totalAnnouncements:0,totalViews:0};

    var accessRes = !deferExtras && permissionPolicy.allowedViews.indexOf('accessControl')>=0 ? getAccessControlList_() : {success:false,list:[]};
    var accessList = accessRes.success ? accessRes.list : [];

    if (permissionPolicy.custom) {
      var allowedViewMap=Object.create(null); permissionPolicy.allowedViews.forEach(function(v){allowedViewMap[v]=true;});
      if (!allowedViewMap.logs || permissionPolicy.allowedTeams.length) logsList=[];
      if (!allowedViewMap.accessControl || permissionPolicy.allowedTeams.length) accessList=[];
      if ((!allowedViewMap.attendance && !allowedViewMap.summary) || !permissionPolicy.allowedViews.some(function(view){return view==='attendance'||view==='summary';})) attendanceList=[];
      if (!allowedViewMap.annStats || permissionPolicy.allowedTeams.length) announcementStats={stats:[],totalAnnouncements:0,totalViews:0};
      if (permissionPolicy.allowedTeams.length) announcements=[];
    }

    if (isNewLogin) {
      sessionToken = issueSession_('ADMIN', adminName, deviceType, '', '', { device: deviceInfo, ip: ipAddress });
      writeLog_('ADMIN', adminName, 'LOGIN_SUCCESS', 'เข้าสู่ระบบ Admin Dashboard เดือน: ' + (selectedMonth || '-'), ipAddress, deviceInfo);
    }

    var responseVjList=list, responseTeamSummaryList=teamSummaryList;
    var responseArchivedVjRanking=archivedVjRanking, responseArchivedTeamRanking=archivedTeamRanking;
    var archivedDiamondTotal=archivedRows.reduce(function(sum,item){return sum+(Number(item.currentDiamond)||0);},0);
    var responseCompanyTotals={totalTarget:totalCompanyTarget,totalEarned:totalCompanyDiamonds,activeEarned:activeCompanyDiamonds,archivedEarned:Math.max(0,totalCompanyDiamonds-activeCompanyDiamonds),percent:companyKPIPercent};
    if(permissionPolicy.custom&&permissionPolicy.hasSubViewRules){
      var sub=permissionPolicy.allowedSubViews;
      var canSeeIndividual=sub.indexOf('individual.profiles')>=0;
      var canSeeRankings=sub.indexOf('overall.rankings')>=0;
      var canSeeTeam=sub.indexOf('team.profiles')>=0||sub.indexOf('team.manage')>=0||sub.indexOf('team.summary')>=0;
      if(!canSeeIndividual&&!canSeeRankings)responseArchivedVjRanking=[];
      if(!canSeeTeam&&!canSeeRankings)responseArchivedTeamRanking=[];
      if(sub.indexOf('overall.kpi')<0){archivedDiamondTotal=0;responseCompanyTotals={totalTarget:0,totalEarned:0,percent:0};}
      if(!canSeeIndividual&&!canSeeRankings)responseVjList=[];
      if(!canSeeTeam)responseTeamSummaryList=[];
      else if(!canSeeIndividual)responseTeamSummaryList=teamSummaryList.map(function(team){return {teamName:team.teamName,totalDiamonds:team.totalDiamonds,totalTarget:team.totalTarget,memberCount:team.memberCount,resignedCount:team.resignedCount,resignedDiamonds:team.resignedDiamonds,resignedTarget:team.resignedTarget,activeDiamonds:team.activeDiamonds,avgDiamonds:team.avgDiamonds,profilePic:team.profilePic,members:[],resignedMembers:[]};});
      if(sub.indexOf('overall.kpi')<0)responseCompanyTotals={totalTarget:0,totalEarned:0,percent:0};
    }

    var finalResult = {
      success: true,
      must2faSetup: isNewLogin && typeof must2faSetup !== 'undefined' && must2faSetup === true,
      adminName: adminName,
      adminEmployeeId: adminEmployeeId,
      adminRole: adminRole,
      adminPermissions: { custom: permissionPolicy.custom, allowedViews: permissionPolicy.allowedViews, allowedSubViews:permissionPolicy.allowedSubViews, hasSubViewRules:permissionPolicy.hasSubViewRules, allowedTeams: permissionPolicy.allowedTeams, vjScoped: permissionPolicy.vjScoped, allowedVjs: permissionPolicy.allowedVjs },
      permissionStamp: getAceSessionPermissionStamp_('ADMIN', adminName, adminEmployeeId, ''),
      month: selectedMonth,
      rosterCounts: rosterCounts,
      companyKPISummary: responseCompanyTotals,
      totalCompanyDiamonds: responseCompanyTotals.totalEarned,
      vjList: responseVjList,
      teamSummaryList: responseTeamSummaryList,
      archivedVjRanking: responseArchivedVjRanking,
      archivedTeamRanking: responseArchivedTeamRanking,
      archivedVjCount: responseArchivedVjRanking.length,
      archivedTeamCount: responseArchivedTeamRanking.length,
      archivedDiamondTotal: archivedDiamondTotal,
      attendanceList: attendanceList,
      attendanceSummaryList: attendanceSummaryList,
      attendanceSourceWarning: attRes.sourceWarning || '',
      logsList: logsList,
      announcements: announcements,
      announcementStats: announcementStats,
      accessList: accessList,
      systemVersionInfo: getSystemVersionInfo(),
      sessionToken: sessionToken,
      sessionDeviceType: session ? session.deviceType : sessionDeviceType_(deviceType),
      sessionExpiresInSeconds: sessionTtlSeconds_(session ? session.deviceType : deviceType)
    };

    return JSON.parse(JSON.stringify(finalResult));

  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: 'เกิดข้อผิดพลาด: ' + err.toString() };
  }
}


/** Load non-critical admin widgets after the dashboard shell has opened. */
function getAdminDashboardExtras(sessionToken, ipAddress, selectedMonth) {
  try {
    var auth = requireSession_(sessionToken, 'ADMIN', ipAddress);
    if (!auth.success) return auth;
    var adminName = auth.session.userName;
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var role = getAdminSecurityContext_(adminName, ss).role;
    var policy = readAdminPermissionPolicy_(adminName, ss);
    if (role === 'SUPER_ADMIN') {
      policy.custom = false;
      policy.allowedViews = ACE_ADMIN_VIEW_KEYS_.slice();
    } else {
      policy.allowedViews = policy.allowedViews.filter(function(key) { return ['password', 'portalContent', 'version'].indexOf(key) < 0; });
    }

    var canAttendance = policy.allowedViews.indexOf('attendance') >= 0 || policy.allowedViews.indexOf('summary') >= 0;
    var attRes = canAttendance ? getAttendanceRecords_(selectedMonth, null) : { success: false, records: [], sourceWarning: '' };
    var statusMap = canAttendance && attRes.success ? getVJEmploymentStatusMap_(ss) : Object.create(null);
    var attendance = attRes.success ? attRes.records.filter(function(row) {
      var name = row.vjName || row.stageName || row.name;
      if (shouldExcludeResignedVjName_(name, statusMap)) return false;
      return !policy.custom || (adminTeamAllowed_(policy, row.team) && adminVjAllowed_(policy, name, row.team));
    }) : [];
    var attendanceSummary = null;
    if (policy.custom && policy.hasSubViewRules && !adminSubviewAllowed_(policy, 'attendance.records')) {
      var grouped = Object.create(null);
      attendance.forEach(function(row) {
        var name = cleanStr_(row.vjName || row.stageName || row.name);
        if (!name) return;
        var key = normalizeAdminPermissionKey_(name);
        var item = grouped[key] || (grouped[key] = { name: name, team: cleanStr_(row.team) || '-', onTime: 0, late: 0, absent: 0, lateMinutes: 0 });
        if (row.status === 'ตรงเวลา') item.onTime++;
        else if (row.status === 'สาย') { item.late++; item.lateMinutes += Number(row.lateMinutes) || 0; }
        else item.absent++;
      });
      attendanceSummary = { summaryOnly: true, groups: Object.keys(grouped).map(function(key) {
        var item = grouped[key];
        return { vjName: item.name, team: item.team, onTime: item.onTime, late: item.late, absent: item.absent, lateMinutes: item.lateMinutes };
      }) };
      attendance = [];
    }

    var annRes = policy.allowedViews.indexOf('annCreate') >= 0 || policy.allowedViews.indexOf('annStats') >= 0
      ? getActiveAnnouncements_(adminName, 'ADMIN') : { success: false, list: [] };
    var announcements = annRes.success ? annRes.list : [];
    if (policy.custom && policy.hasSubViewRules && !adminSubviewAllowed_(policy, 'annCreate.create')) announcements = [];
    var statsRes = policy.allowedViews.indexOf('annStats') >= 0 ? getAnnouncementStats_() : null;
    var accessRes = policy.allowedViews.indexOf('accessControl') >= 0 ? getAccessControlList_() : { success: false, list: [] };

    if (policy.custom) {
      if (policy.allowedTeams.length) announcements = [];
      if (policy.allowedTeams.length || policy.allowedViews.indexOf('annStats') < 0 || (policy.hasSubViewRules && !adminSubviewAllowed_(policy, 'annStats.analytics'))) {
        statsRes = { success: true, stats: [], totalAnnouncements: 0, totalViews: 0 };
      }
      if (policy.allowedTeams.length) accessRes = { success: false, list: [] };
    }

    return {
      success: true,
      attendanceList: attendance,
      attendanceSummaryList: attendanceSummary,
      attendanceSourceWarning: attRes.sourceWarning || '',
      announcements: announcements,
      announcementStats: statsRes && statsRes.success ? statsRes : { stats: [], totalAnnouncements: 0, totalViews: 0 },
      accessList: accessRes && accessRes.success ? accessRes.list : []
    };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: 'โหลดข้อมูลเพิ่มเติมไม่สำเร็จ: ' + err.toString() };
  }
}

/** Run log retention work outside the login/dashboard response path. */
function initializeSystemLogRetention(sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  ensureSystemLogCleanupTrigger_();
  maybeCleanupSystemLogs_();
  return { success: true };
}

function getVJAccountSchema_(headers) {
  var schema = { name: 0, stage: 1, team: 2, role: 3, employeeId: -1, username: -1, tiktok: -1, password: -1, passwordIsHash: false };
  for (var i = 0; i < headers.length; i++) {
    var key = cleanStr_(headers[i]).toUpperCase().replace(/[\s_-]+/g, '');
    if (['STAGENAME', 'STGENAME', 'ชื่อการแสดง'].indexOf(key) !== -1) schema.stage = i;
    if (['NAME', 'FULLNAME', 'REALNAME', 'ชื่อ', 'ชื่อจริง'].indexOf(key) !== -1) schema.name = i;
    if (['TEAM', 'ทีม'].indexOf(key) !== -1) schema.team = i;
    if (['ROLE', 'POSITION', 'ตำแหน่ง'].indexOf(key) !== -1) schema.role = i;
    if (['EMPLOYEEID', 'EMPID', 'STAFFID', 'รหัสพนักงาน', 'รหัสบุคลากร'].indexOf(key) !== -1) schema.employeeId = i;
    if (['USERNAME', 'USERID', 'LOGINID', 'ACCOUNT', 'ชื่อผู้ใช้'].indexOf(key) !== -1) schema.username = i;
    if (['IDTIKTOK', 'TIKTOKID', 'TIKTOK'].indexOf(key) !== -1) schema.tiktok = i;
    if (['PASSWORD', 'PASSCODE', 'PIN', 'รหัสผ่าน', 'PASSWORDHASH', 'HASHEDPASSWORD'].indexOf(key) !== -1) {
      schema.password = i;
      schema.passwordIsHash = key.indexOf('HASH') !== -1;
    }
  }
  if (schema.username < 0) schema.username = schema.tiktok;
  return schema;
}

// ตรวจ PIN: รองรับทั้งแบบข้อความธรรมดา (เดิม) และแบบเข้ารหัส
// รูปแบบเข้ารหัส: sha256$<salt>$<hex ของ SHA-256(salt + '|' + pin)> หรือ hex 64 ตัว = SHA-256(pin)
function aceVerifyStoredPin_(storedPin, inputPin) {
  var stored = cleanStr_(storedPin), input = cleanStr_(inputPin);
  if (!stored || !input) return false;
  var m = /^sha256\$([^$]{1,64})\$([a-f0-9]{64})$/i.exec(stored);
  var expected, actual;
  if (m) { expected = m[2].toLowerCase(); actual = aceSha256Hex_(m[1] + '|' + input); }
  else if (/^[a-f0-9]{64}$/i.test(stored)) { expected = stored.toLowerCase(); actual = aceSha256Hex_(input); }
  else { expected = stored; actual = input; }
  if (expected.length !== actual.length) return false;
  var diff = 0;
  for (var i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ actual.charCodeAt(i);
  return diff === 0;
}

function isStoredPasswordHash_(value, headerIndicatesHash) {
  var valueText = cleanStr_(value);
  return !!valueText && (!!headerIndicatesHash || /^sha256\$[^$]+\$[a-f0-9]{64}$/i.test(valueText) || /^\$(?:2[aby]|argon2(?:id|i|d)?|scrypt|pbkdf2(?:[-_]sha\d+)?)\$/i.test(valueText) || /^pbkdf2(?:[-_]sha\d+)?\$/i.test(valueText) || /^(?:[a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{64}|[a-f0-9]{128})$/i.test(valueText));
}

function getPasswordAccountRows_(sheet, includeStatus, targetRowNumber) {
  if (!sheet || sheet.getLastRow() < 2) return { accounts: [], schema: null };
  var lastRow = sheet.getLastRow();
  var lastColumn = sheet.getLastColumn();
  var schema = getVJAccountSchema_(sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0] || []);
  var firstRow = targetRowNumber ? Number(targetRowNumber) : 2;
  var rowCount = targetRowNumber ? 1 : lastRow - 1;
  if (firstRow < 2 || firstRow > lastRow || (targetRowNumber && firstRow % 1 !== 0)) return { accounts: [], schema: schema };
  var indexes = [schema.name, schema.stage, schema.team, schema.role, schema.employeeId, schema.username];
  if (includeStatus && schema.password >= 0) indexes.push(schema.password);
  var columnValues = {};
  indexes.forEach(function(index) {
    if (index >= 0 && !columnValues[index]) columnValues[index] = sheet.getRange(firstRow, index + 1, rowCount, 1).getDisplayValues();
  });
  var accounts = [];
  for (var offset = 0; offset < rowCount; offset++) {
    var stageName = schema.stage >= 0 && columnValues[schema.stage] ? cleanStr_(columnValues[schema.stage][offset][0]) : '';
    if (!stageName) continue;
    var username = schema.username >= 0 && columnValues[schema.username] ? cleanStr_(columnValues[schema.username][offset][0]) : '';
    if (!username) username = stageName;
    var team = schema.team >= 0 && columnValues[schema.team] ? cleanStr_(columnValues[schema.team][offset][0]) : '';
    var role = schema.role >= 0 && columnValues[schema.role] ? cleanStr_(columnValues[schema.role][offset][0]) : '';
    var stored = includeStatus && schema.password >= 0 && columnValues[schema.password] ? cleanStr_(columnValues[schema.password][offset][0]) : '';
    var status = includeStatus ? (!stored ? 'MISSING' : (isStoredPasswordHash_(stored, schema.passwordIsHash) ? 'HASHED' : 'SET')) : 'UNKNOWN';
    var account = {
      rowNumber: firstRow + offset,
      accountType: 'EMPLOYEE',
      stageName: stageName,
      employeeId: schema.employeeId >= 0 && columnValues[schema.employeeId] ? cleanStr_(columnValues[schema.employeeId][offset][0]) : '',
      displayName: schema.name >= 0 && columnValues[schema.name] ? cleanStr_(columnValues[schema.name][offset][0]) : stageName,
      username: username,
      team: team || '-',
      role: role || '-',
      credentialStatus: status
    };
    accounts.push(account);
  }
  return { accounts: accounts, schema: schema };
}

function getAdminPasswordSchema_(headers) {
  var schema = { username: 0, displayName: -1, role: 2, password: 1, passwordIsHash: false };
  for (var i = 0; i < headers.length; i++) {
    var key = cleanStr_(headers[i]).toUpperCase().replace(/[\s_-]+/g, '');
    if (['NAME', 'ADMIN', 'ADMINNAME', 'USERNAME', 'USERID', 'ชื่อ', 'ชื่อผู้ใช้'].indexOf(key) !== -1) schema.username = i;
    if (['FULLNAME', 'DISPLAYNAME', 'REALNAME', 'ชื่อจริง', 'ชื่อที่แสดง'].indexOf(key) !== -1) schema.displayName = i;
    if (['ROLE', 'ADMINROLE', 'ACCESSLEVEL', 'PERMISSION', 'สิทธิ์', 'ระดับสิทธิ์'].indexOf(key) !== -1) schema.role = i;
    if (['PIN', 'PASSWORD', 'PASSCODE', 'รหัสผ่าน', 'PASSWORDHASH', 'HASHEDPASSWORD'].indexOf(key) !== -1) {
      schema.password = i;
      schema.passwordIsHash = key.indexOf('HASH') !== -1;
    }
  }
  return schema;
}

/** Admin account metadata for the password status table; secrets are used only to derive status. */
function getPasswordAdminAccountRows_(sheet, includeStatus, targetRowNumber) {
  if (!sheet || sheet.getLastRow() < 2) return { accounts: [], schema: null };
  var lastRow = sheet.getLastRow();
  var lastColumn = sheet.getLastColumn();
  var schema = getAdminPasswordSchema_(sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0] || []);
  var firstRow = targetRowNumber ? Number(targetRowNumber) : 2;
  var rowCount = targetRowNumber ? 1 : lastRow - 1;
  if (firstRow < 2 || firstRow > lastRow || (targetRowNumber && firstRow % 1 !== 0)) return { accounts: [], schema: schema };
  var indexes = [schema.username, schema.displayName, schema.role];
  if (includeStatus && schema.password >= 0) indexes.push(schema.password);
  var valuesByColumn = Object.create(null);
  indexes.forEach(function(index) {
    if (index >= 0 && !valuesByColumn[index]) valuesByColumn[index] = sheet.getRange(firstRow, index + 1, rowCount, 1).getDisplayValues();
  });
  var accounts = [];
  for (var i = 0; i < rowCount; i++) {
    var username = schema.username >= 0 && valuesByColumn[schema.username] ? cleanStr_(valuesByColumn[schema.username][i][0]) : '';
    if (!username) continue;
    var displayName = schema.displayName >= 0 && valuesByColumn[schema.displayName] ? cleanStr_(valuesByColumn[schema.displayName][i][0]) : '';
    var role = schema.role >= 0 && valuesByColumn[schema.role] ? cleanStr_(valuesByColumn[schema.role][i][0]) : '';
    var stored = includeStatus && schema.password >= 0 && valuesByColumn[schema.password] ? cleanStr_(valuesByColumn[schema.password][i][0]) : '';
    accounts.push({
      rowNumber: firstRow + i,
      accountType: 'ADMIN',
      stageName: username,
      username: username,
      displayName: displayName || username,
      team: 'Admin',
      role: role || 'Admin',
      credentialStatus: includeStatus ? (!stored ? 'MISSING' : (isStoredPasswordHash_(stored, schema.passwordIsHash) ? 'HASHED' : 'SET')) : 'UNKNOWN'
    });
  }
  return { accounts: accounts, schema: schema };
}

function passwordAuditTargetDetail_(account) {
  return 'target=' + JSON.stringify({
    rowNumber: account.rowNumber,
    accountType: account.accountType || 'EMPLOYEE',
    stageName: account.stageName,
    username: account.username,
    displayName: account.displayName || account.stageName,
    team: account.team,
    role: account.role
  });
}

function getPasswordAuditTarget_(details, accountRows) {
  var text = cleanStr_(details);
  var markerIndex = text.indexOf('target=');
  if (markerIndex >= 0) {
    try {
      var descriptor = JSON.parse(text.substring(markerIndex + 7));
      for (var i = 0; i < accountRows.length; i++) {
        var account = accountRows[i];
        if (Number(account.rowNumber) === Number(descriptor.rowNumber) &&
            (cleanStr_(descriptor.accountType) ? account.accountType === cleanStr_(descriptor.accountType) : account.accountType !== 'ADMIN') &&
            account.stageName === cleanStr_(descriptor.stageName) &&
            account.username === cleanStr_(descriptor.username) &&
            account.team === cleanStr_(descriptor.team) && account.role === cleanStr_(descriptor.role) &&
            (!descriptor.displayName || account.displayName === cleanStr_(descriptor.displayName))) return account;
      }
      return { accountType: cleanStr_(descriptor.accountType) || 'EMPLOYEE', stageName: cleanStr_(descriptor.stageName), username: cleanStr_(descriptor.username), displayName: cleanStr_(descriptor.displayName) || cleanStr_(descriptor.stageName), team: cleanStr_(descriptor.team), role: cleanStr_(descriptor.role) };
    } catch (ignore) {}
  }
  var legacyMatch = text.match(/เปิดดูรหัสผ่านบัญชี\s+(.+)$/i);
  if (!legacyMatch) return null;
  var stageName = cleanStr_(legacyMatch[1]);
  var matches = accountRows.filter(function(account) { return account.stageName.toLowerCase() === stageName.toLowerCase(); });
  if (matches.length === 1) return matches[0];
  return { stageName: stageName, username: '', team: '', role: '' };
}

/** Paginated account metadata only. Password values and hashes never leave this endpoint. */
function getPasswordAccountPage(query, statusFilter, page, pageSize, sessionToken, ipAddress) {
  try {
    var auth = requireSuperAdminSession_(sessionToken, ipAddress);
    if (!auth.success) return { success: false, message: auth.message, accounts: [] };
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var vjSheet = aceSheetByName_(ss, 'vj mc all') || aceSheetByName_(ss, 'VJ MC ALL') || aceSheetByName_(ss, 'vj_mc_all');
    var adminSheet = aceSheetByName_(ss, 'Admins') || aceSheetByName_(ss, 'admins') || aceSheetByName_(ss, 'ADMINS');
    if (!vjSheet && !adminSheet) return { success: false, message: 'ไม่พบชีตบัญชี', accounts: [] };
    var employeeAccounts = getPasswordAccountRows_(vjSheet, true).accounts;
    var adminAccounts = getPasswordAdminAccountRows_(adminSheet, true).accounts;
    var allAccounts = adminAccounts.concat(employeeAccounts);
    var q = cleanStr_(query).toLowerCase();
    var status = cleanStr_(statusFilter).toUpperCase();
    var filtered = allAccounts.filter(function(account) {
      var searchable = [account.stageName, account.username, account.displayName, account.team, account.role].join(' ').toLowerCase();
      return (!q || searchable.indexOf(q) !== -1) && (!status || status === 'ALL' || account.credentialStatus === status);
    });
    var safePageSize = Math.max(1, Math.min(50, Number(pageSize) || 50));
    var total = filtered.length;
    var safePage = Math.max(1, Number(page) || 1);
    var start = (safePage - 1) * safePageSize;
    return { success: true, accounts: filtered.slice(start, start + safePageSize), page: safePage, pageSize: safePageSize, total: total, hasMore: start + safePageSize < total };
  } catch (err) {
    aceLog_('Password account lookup failed.');
    return { success: false, message: 'ค้นหาบัญชีไม่สำเร็จ กรุณาลองอีกครั้ง', accounts: [] };
  }
}

/** Search password access audit events using existing Logs columns; response omits raw details. */
function getPasswordAuditHistory(filters, page, pageSize, sessionToken, ipAddress) {
  try {
    var auth = requireSuperAdminSession_(sessionToken, ipAddress);
    if (!auth.success) return { success: false, message: auth.message, records: [] };
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var logs = aceSheetByName_(ss, 'Logs') || aceSheetByName_(ss, 'LOGS') || aceSheetByName_(ss, 'logs');
    var vjSheet = aceSheetByName_(ss, 'vj mc all') || aceSheetByName_(ss, 'VJ MC ALL') || aceSheetByName_(ss, 'vj_mc_all');
    if (!logs || logs.getLastRow() < 2) return { success: true, records: [], total: 0, page: 1, pageSize: 50, hasMore: false, summary: { viewed: 0, denied: 0, notFound: 0, byDay: {} } };
    var adminSheet = aceSheetByName_(ss, 'Admins') || aceSheetByName_(ss, 'admins') || aceSheetByName_(ss, 'ADMINS');
    var accountRows = getPasswordAdminAccountRows_(adminSheet, false).accounts.concat(getPasswordAccountRows_(vjSheet, false).accounts);
    var logRows = logs.getRange(2, 1, logs.getLastRow() - 1, Math.min(8, logs.getLastColumn())).getDisplayValues();
    var filter = filters || {};
    var q = cleanStr_(filter.query).toLowerCase();
    var team = cleanStr_(filter.team).toLowerCase();
    var role = cleanStr_(filter.role).toLowerCase();
    var activity = cleanStr_(filter.activity).toUpperCase();
    var from = cleanStr_(filter.dateFrom);
    var to = cleanStr_(filter.dateTo);
    var records = [];
    var summary = { viewed: 0, denied: 0, notFound: 0, byDay: {} };
    var allowedActions = { PASSWORD_VIEW: 'VIEWED', PASSWORD_VIEW_DENIED: 'DENIED', PASSWORD_VIEW_NOT_FOUND: 'NOT_FOUND' };
    for (var i = logRows.length - 1; i >= 0; i--) {
      var row = logRows[i] || [];
      var action = cleanStr_(row[3]).toUpperCase();
      if (!allowedActions[action]) continue;
      var timestamp = cleanStr_(row[0]);
      var dateOnly = timestamp.substring(0, 10);
      if ((from && dateOnly < from) || (to && dateOnly > to)) continue;
      var target = getPasswordAuditTarget_(row[4], accountRows) || { stageName: '', username: '', team: '', role: '' };
      var searchable = [target.stageName, target.username, target.displayName, target.team, target.role].join(' ').toLowerCase();
      if (q && searchable.indexOf(q) === -1) continue;
      if (team && cleanStr_(target.team).toLowerCase().indexOf(team) === -1) continue;
      if (role && cleanStr_(target.role).toLowerCase().indexOf(role) === -1) continue;
      if (activity && activity !== 'ALL' && allowedActions[action] !== activity) continue;
      if (action === 'PASSWORD_VIEW') summary.viewed++;
      else if (action === 'PASSWORD_VIEW_DENIED') summary.denied++;
      else if (action === 'PASSWORD_VIEW_NOT_FOUND') summary.notFound++;
      if (dateOnly) summary.byDay[dateOnly] = (summary.byDay[dateOnly] || 0) + 1;
      records.push({ timestamp: timestamp, actor: cleanStr_(row[2]), action: action, activity: allowedActions[action], accountType: target.accountType || 'EMPLOYEE', stageName: target.stageName || '-', username: target.username || '-', displayName: target.displayName || target.stageName || '-', team: target.team || '-', role: target.role || '-' });
    }
    var safePageSize = Math.max(1, Math.min(100, Number(pageSize) || 50));
    var total = records.length;
    var safePage = Math.max(1, Number(page) || 1);
    var start = (safePage - 1) * safePageSize;
    return { success: true, records: records.slice(start, start + safePageSize), total: total, page: safePage, pageSize: safePageSize, hasMore: start + safePageSize < total, summary: summary };
  } catch (err) {
    aceLog_('Password audit lookup failed.');
    return { success: false, message: 'ค้นหาประวัติไม่สำเร็จ กรุณาลองอีกครั้ง', records: [] };
  }
}

/** Return exactly one selected account's stored plaintext after Super Admin re-authentication. */
function getVjPasswordForAdmin(accountDescriptor, superAdminPassword, sessionToken, ipAddress, deviceInfo) {
  var targetForAudit = null;
  try {
    var auth = requireSuperAdminSession_(sessionToken, ipAddress);
    if (!auth.success) {
      if (auth.session) writeLog_('ADMIN', cleanStr_(auth.session.userName), 'PASSWORD_VIEW_DENIED', 'ไม่มีสิทธิ์ Super Admin');
      return { success: false, message: auth.message };
    }
    var adminName = cleanStr_(auth.session.userName);
    var adminKey = adminName.toLowerCase();
    var descriptor = accountDescriptor && typeof accountDescriptor === 'object' ? accountDescriptor : null;
    if (!descriptor) return { success: false, message: 'กรุณาเลือกบัญชีที่ต้องการตรวจสอบ' };
    if (isLoginRateLimited_('ADMIN_PASSWORD_VIEW', adminKey)) return { success: false, message: 'ยืนยันไม่สำเร็จหลายครั้ง กรุณารอสักครู่แล้วลองใหม่' };

    var rowNumber = Number(descriptor.rowNumber);
    if (!rowNumber || Math.floor(rowNumber) !== rowNumber) return { success: false, message: 'ข้อมูลบัญชีไม่ถูกต้อง กรุณาค้นหาใหม่' };
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var vjSheet = aceSheetByName_(ss, 'vj mc all') || aceSheetByName_(ss, 'VJ MC ALL') || aceSheetByName_(ss, 'vj_mc_all');
    var adminSheet = aceSheetByName_(ss, 'Admins') || aceSheetByName_(ss, 'admins') || aceSheetByName_(ss, 'ADMINS');
    var accountType = cleanStr_(descriptor.accountType).toUpperCase() === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE';
    var targetSheet = accountType === 'ADMIN' ? adminSheet : vjSheet;
    if (!targetSheet) return { success: false, message: accountType === 'ADMIN' ? 'ไม่พบชีต Admins' : 'ไม่พบชีตบัญชี VJ/MC' };
    var accountResult = accountType === 'ADMIN'
      ? getPasswordAdminAccountRows_(targetSheet, false, rowNumber)
      : getPasswordAccountRows_(targetSheet, false, rowNumber);
    var account = accountResult.accounts.filter(function(item) {
      return item.rowNumber === rowNumber && item.stageName === cleanStr_(descriptor.stageName) &&
        item.username === cleanStr_(descriptor.username) && item.team === cleanStr_(descriptor.team) && item.role === cleanStr_(descriptor.role) &&
        (!descriptor.displayName || item.displayName === cleanStr_(descriptor.displayName));
    })[0];
    if (!account) {
      writeLog_('ADMIN', adminName, 'PASSWORD_VIEW_NOT_FOUND', 'ไม่พบบัญชีเป้าหมาย');
      return { success: false, message: 'ไม่พบบัญชีที่เลือกหรือข้อมูลระบุตัวตนเปลี่ยนไป กรุณาค้นหาใหม่' };
    }
    targetForAudit = account;

    var suppliedPassword = cleanStr_(superAdminPassword);
    var security = getAdminSecurityContext_(adminName, null, true);
    var passwordMatches = false;
    if (suppliedPassword && security.roleIdx >= 0 && security.role === 'SUPER_ADMIN') {
      for (var a = 0; a < security.admins.length; a++) {
        var adminRow = security.admins[a];
        if (adminRow.name.toLowerCase() === adminKey && isSuperAdminRole_(adminRow.role) && adminRow.pin && adminRow.pin === suppliedPassword) {
          passwordMatches = true;
          break;
        }
      }
    }
    if (!passwordMatches) {
      recordLoginFailure_('ADMIN_PASSWORD_VIEW', adminKey);
      writeLog_('ADMIN', adminName, 'PASSWORD_VIEW_DENIED', 'ยืนยัน Super Admin ไม่สำเร็จ · ' + passwordAuditTargetDetail_(account), ipAddress, deviceInfo);
      return { success: false, message: 'ยืนยันตัวตน Super Admin ไม่สำเร็จ กรุณาตรวจสอบรหัสผ่าน' };
    }
    clearLoginFailures_('ADMIN_PASSWORD_VIEW', adminKey);

    var accountSchema = accountResult.schema;
    var password = accountSchema && accountSchema.password >= 0
      ? cleanStr_(targetSheet.getRange(rowNumber, accountSchema.password + 1, 1, 1).getDisplayValues()[0][0])
      : '';
    if (!password) {
      writeLog_('ADMIN', adminName, 'PASSWORD_VIEW_NOT_FOUND', passwordAuditTargetDetail_(account));
      return { success: false, message: 'บัญชีนี้ไม่มีรหัสผ่านที่บันทึกไว้ในชีต' };
    }
    if (isStoredPasswordHash_(password, accountSchema.passwordIsHash)) {
      writeLog_('ADMIN', adminName, 'PASSWORD_VIEW_NOT_FOUND', passwordAuditTargetDetail_(account));
      return { success: false, message: 'รหัสเดิมถูกเก็บเป็น hash จึงไม่สามารถถอดกลับมาแสดงได้ ให้เจ้าของระบบยืนยันคำขอและให้ผู้ดูแลที่ได้รับอนุมัติดำเนินการรีเซ็ตตามขั้นตอนองค์กร โดยส่งรหัสชั่วคราวผ่านช่องทางปลอดภัย ห้ามใช้ hash เป็นรหัสผ่าน' };
    }
    writeLog_('ADMIN', adminName, 'PASSWORD_VIEW', passwordAuditTargetDetail_(account), ipAddress, deviceInfo);
    return { success: true, accountType: account.accountType, stageName: account.stageName, username: account.username, displayName: account.displayName, team: account.team, role: account.role, password: password };
  } catch (err) {
    aceLog_('Super Admin password reveal failed.');
    if (targetForAudit) writeLog_('ADMIN', cleanStr_(auth && auth.session && auth.session.userName), 'PASSWORD_VIEW_DENIED', passwordAuditTargetDetail_(targetForAudit), ipAddress, deviceInfo);
    return { success: false, message: 'ตรวจสอบรหัสผ่านไม่สำเร็จ กรุณาลองอีกครั้ง' };
  }
}

