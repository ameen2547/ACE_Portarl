// ==========================================
// 📱 USER MAPPING MODULE (ระบบจัดการและกรองข้อมูล User Mapping)
// ==========================================

/**
 * ฟังก์ชันสร้าง/ตรวจสอบชีต User_Mapping
 */

var USER_MAPPING_DATABASE_ID = '12Y62ZJ1iGAYl55u3hcp26PATNAadHf0Kf0bRdFxFl9Y';
var USER_MAPPING_HISTORY_SHEET = 'User_Mapping_History';
var USER_MAPPING_HISTORY_HEADERS = ['Snapshot Date', 'ID TikTok', 'User Name', 'TikTok URL', 'Assigned VJ', 'Team', 'เหรียญวันนี้', 'เหรียญเดือนนี้', 'Last Updated', 'Uploaded By', 'Total Days'];

function getUserMappingDatabase_() {
  return aceOpenSpreadsheet_('userMapping');
}

function getOrCreateUserMappingSheet_(spreadsheet) {
  var ss = spreadsheet || getUserMappingDatabase_();
  var sheet = aceSheetByName_(ss, 'User_Mapping');
  if (!sheet) {
    sheet = aceInsertSheet_(ss, 'User_Mapping');
    var headers = ['ID TikTok', 'User Name', 'TikTok URL', 'Assigned VJ', 'Team', 'เหรียญวันนี้', 'เหรียญเดือนนี้', 'Last Updated', 'Uploaded By', 'Total Days'];
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#e0e7ff');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function getOrCreateUserMappingHistorySheet_(spreadsheet) {
  var ss = spreadsheet || getUserMappingDatabase_();
  var sheet = aceSheetByName_(ss, USER_MAPPING_HISTORY_SHEET);
  if (!sheet) {
    sheet = aceInsertSheet_(ss, USER_MAPPING_HISTORY_SHEET);
    sheet.getRange(1, 1, 1, USER_MAPPING_HISTORY_HEADERS.length).setValues([USER_MAPPING_HISTORY_HEADERS]);
    sheet.getRange(1, 1, 1, USER_MAPPING_HISTORY_HEADERS.length).setFontWeight('bold').setBackground('#e0e7ff');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function userMappingSnapshotDate_() {
  return Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
}

function userMappingHistoryCutoffDate_(daysToKeep) {
  var days = Math.max(1, Math.floor(Number(daysToKeep) || 7));
  var today = userMappingSnapshotDate_();
  var date = new Date(today + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - (days - 1));
  return Utilities.formatDate(date, 'UTC', 'yyyy-MM-dd');
}

function userMappingHistoryRow_(snapshotDate, row) {
  return [snapshotDate, cleanStr_(row[0]), cleanStr_(row[1]), cleanStr_(row[2]), cleanStr_(row[3]), cleanStr_(row[4]), row[5], row[6], row[7], cleanStr_(row[8]), row[9]];
}

function getUserMappingTodayHistoryRows_(historySheet, snapshotDate) {
  var rows = [USER_MAPPING_HISTORY_HEADERS];
  if (!historySheet) return rows;
  var cursor = historySheet.getLastRow();
  var chunkSize = 500;
  // Snapshots are append-only by day; today's entries form the tail of the
  // archive. Read that tail only instead of scanning every older snapshot.
  while (cursor >= 2) {
    var start = Math.max(2, cursor - chunkSize + 1);
    var chunk = historySheet.getRange(start, 1, cursor - start + 1, 11).getValues();
    var reachedOlderDate = false;
    for (var i = chunk.length - 1; i >= 0; i--) {
      var rowDate = cleanStr_(chunk[i][0]);
      if (rowDate === snapshotDate) rows.push(chunk[i]);
      else if (rowDate && rowDate < snapshotDate) { reachedOlderDate = true; break; }
    }
    if (reachedOlderDate) break;
    cursor = start - 1;
  }
  return rows;
}

// Archive every current mapping once per day. Subsequent edits update that day's snapshot,
// while earlier dates remain immutable and A:J in User_Mapping remain unchanged.
function archiveUserMappingDailySnapshot_(spreadsheet, liveRows, historyData) {
  var lock = LockService.getScriptLock();
  // Snapshotting is only a first-load fallback; do not make every reader wait
  // behind a script-wide lock when another user is opening the same page.
  if (!lock.tryLock(1000)) return null;
  try {
    var history = getOrCreateUserMappingHistorySheet_(spreadsheet);
    var snapshotDate = userMappingSnapshotDate_();
    historyData = historyData || getUserMappingTodayHistoryRows_(history, snapshotDate);
    var existing = Object.create(null);
    for (var i = 1; i < historyData.length; i++) {
      var id = cleanStr_(historyData[i][1]).toLowerCase();
      if (id) existing[cleanStr_(historyData[i][0]) + '|' + id] = i + 1;
    }
    var newRows = [];
    for (var r = 1; r < liveRows.length; r++) {
      var row = liveRows[r];
      var id = cleanStr_(row[0]);
      if (!id) continue;
      var key = snapshotDate + '|' + id.toLowerCase();
      if (!existing[key]) newRows.push(userMappingHistoryRow_(snapshotDate, row));
    }
    if (newRows.length) {
      history.getRange(history.getLastRow() + 1, 1, newRows.length, USER_MAPPING_HISTORY_HEADERS.length).setValues(newRows);
      historyData = historyData.concat(newRows);
    }
    return historyData;
  } finally {
    lock.releaseLock();
  }
}

function archiveUserMappingDailySnapshotJob_() {
  var database = getUserMappingDatabase_();
  var sheet = getOrCreateUserMappingSheet_(database);
  var data = sheet.getDataRange().getValues();
  if (data.length > 1) {
    var archivedData = archiveUserMappingDailySnapshot_(database, data);
    if (archivedData) aceScriptProps_().setProperty('ACE_USER_MAPPING_ARCHIVED_DATE', userMappingSnapshotDate_());
  }
}

function installUserMappingDailyArchiveTrigger_() {
  var handler = 'archiveUserMappingDailySnapshotJob_';
  var triggers = ScriptApp.getProjectTriggers();
  var exists = triggers.some(function(trigger) { return trigger.getHandlerFunction() === handler; });
  if (!exists) ScriptApp.newTrigger(handler).timeBased().everyDays(1).atHour(1).inTimezone('Asia/Bangkok').create();
  return { success: true, message: exists ? 'มี Trigger สำรองรายวันอยู่แล้ว' : 'ติดตั้ง Trigger สำรอง User Mapping รายวันเวลา 01:00 แล้ว' };
}

function upsertUserMappingDailySnapshot_(spreadsheet, mappingData) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var history = getOrCreateUserMappingHistorySheet_(spreadsheet);
    var snapshotDate = userMappingSnapshotDate_();
    var id = cleanStr_(mappingData.tiktokId);
    if (!id) return;
    // Snapshots are appended by date. Search backward in small blocks and stop
    // as soon as we pass today's block instead of rereading the entire archive
    // on every mapping save.
    var target = -1;
    var lastRow = history.getLastRow();
    var blockSize = 500;
    for (var endRow = lastRow; endRow >= 2 && target < 0; endRow -= blockSize) {
      var startRow = Math.max(2, endRow - blockSize + 1);
      var block = history.getRange(startRow, 1, endRow - startRow + 1, 2).getValues();
      for (var i = block.length - 1; i >= 0; i--) {
        var rowDate = block[i][0] instanceof Date
          ? Utilities.formatDate(block[i][0], 'Asia/Bangkok', 'yyyy-MM-dd')
          : cleanStr_(block[i][0]).slice(0, 10);
        if (rowDate < snapshotDate) break;
        if (rowDate === snapshotDate && cleanStr_(block[i][1]).toLowerCase() === id.toLowerCase()) {
          target = startRow + i;
          break;
        }
      }
      // Once this block contains only older snapshots, no earlier block can match.
      var oldestDate = block.length
        ? (block[0][0] instanceof Date ? Utilities.formatDate(block[0][0], 'Asia/Bangkok', 'yyyy-MM-dd') : cleanStr_(block[0][0]).slice(0, 10))
        : '';
      if (target < 0 && oldestDate && oldestDate < snapshotDate) break;
    }
    var snapshot = [snapshotDate, id, cleanStr_(mappingData.userName), cleanStr_(mappingData.tiktokUrl), cleanStr_(mappingData.assignedVJ), cleanStr_(mappingData.team), mappingData.coinsToday || 0, mappingData.coinsMonth || 0, Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss'), cleanStr_(mappingData.uploadedBy), mappingData.totalDays || 0];
    if (target > 1) history.getRange(target, 1, 1, snapshot.length).setValues([snapshot]);
    else history.getRange(lastRow + 1, 1, 1, snapshot.length).setValues([snapshot]);
  } finally {
    lock.releaseLock();
  }
}

/**
 * ดึงข้อมูล User Mapping แยกตามฝั่ง VJ และ Admin
 * - ฝั่ง VJ: กรองข้อมูลเฉพาะที่ Col D (Assigned VJ) ตรงกับชื่อ VJ ที่เข้าใช้งาน
 * - ฝั่ง Admin: แสดงข้อมูลทั้งหมด
 */
/**
 * ดึงข้อมูล User Mapping แยกตามฝั่ง VJ และ Admin (พร้อมรูปโปรไฟล์)
 */
/**
 * ดึงข้อมูล User Mapping พร้อมตรวจสอบสถานะการอัปเดตของวันนี้ (Asia/Bangkok)
 */
/**
 * ดึงข้อมูล User Mapping แยกตามฝั่ง VJ และ Admin (รองรับคอลัมน์ A - J)
 */
var USER_MAPPING_AVATAR_SHEET = 'User_Mapping_Avatars';
var USER_MAPPING_AVATAR_FOLDER_PROPERTY = 'ACE_USER_MAPPING_AVATAR_FOLDER_ID';
var USER_MAPPING_AVATAR_HEADERS = ['TikTok ID', 'Drive File ID', 'MIME Type', 'Cached At', 'Source URL'];

function getOrCreateUserMappingAvatarSheet_(spreadsheet) {
  var ss = spreadsheet || getUserMappingDatabase_();
  var sheet = aceSheetByName_(ss, USER_MAPPING_AVATAR_SHEET);
  if (!sheet) {
    sheet = aceInsertSheet_(ss, USER_MAPPING_AVATAR_SHEET);
    sheet.getRange(1, 1, 1, USER_MAPPING_AVATAR_HEADERS.length).setValues([USER_MAPPING_AVATAR_HEADERS]);
    sheet.getRange(1, 1, 1, USER_MAPPING_AVATAR_HEADERS.length).setFontWeight('bold').setBackground('#e0e7ff');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function getUserMappingAvatarFolder_() {
  var props = aceScriptProps_();
  var folderId = props.getProperty(USER_MAPPING_AVATAR_FOLDER_PROPERTY);
  if (folderId) {
    try { return DriveApp.getFolderById(folderId); } catch (e) { props.deleteProperty(USER_MAPPING_AVATAR_FOLDER_PROPERTY); }
  }
  var folder = DriveApp.createFolder('ACE User Mapping Avatar Cache');
  props.setProperty(USER_MAPPING_AVATAR_FOLDER_PROPERTY, folder.getId());
  return folder;
}

function authorizeUserMappingAvatarCache_() {
  getUserMappingDatabase_();
  getOrCreateUserMappingAvatarSheet_();
  getUserMappingAvatarFolder_();
  UrlFetchApp.fetch('https://unavatar.io/', { muteHttpExceptions: true, followRedirects: true });
  return 'Avatar cache authorization ready. Drive folder is private by default.';
}

var USER_MAPPING_AVATAR_MISS_PREFIX = 'ACE_AVATAR_MISS_';
var USER_MAPPING_AVATAR_PAUSE_KEY = 'ACE_AVATAR_PAUSED';

function getUserMappingAvatarData(avatarIds, userName, userType, sessionToken, ipAddress) {
  try {
    var auth = requireSession_(sessionToken, null, ipAddress);
    if (!auth.success) return { success: false, message: auth.message, avatars: {} };
    userType = auth.session.userType;
    userName = auth.session.userName;
    var adminAvatarAuth = userType === 'ADMIN' ? requireAdminView_(sessionToken,ipAddress,'userMap') : null;
    if(adminAvatarAuth&&!adminAvatarAuth.success)return {success:false,message:adminAvatarAuth.message,avatars:{}};
    var ids = Array.isArray(avatarIds) ? avatarIds.map(function(id) { return cleanStr_(id); }).filter(Boolean).slice(0, 10) : [];
    if (!ids.length) return { success: true, avatars: {} };
    var database = getUserMappingDatabase_();
    var mappingSheet = getOrCreateUserMappingSheet_(database);
    var mappingLastRow = mappingSheet.getLastRow();
    var mappingRows = mappingLastRow > 0 ? mappingSheet.getRange(1, 1, mappingLastRow, 5).getValues() : [];
    var cleanType = cleanStr_(userType).toUpperCase();
    var cleanUser = normalizeMappingVjOwner_(userName);
    if (cleanType !== 'ADMIN' && cleanType !== 'VJ') return { success: false, message: 'ไม่สามารถตรวจสอบสิทธิ์โหลดภาพได้', avatars: {} };
    var allowed = Object.create(null);
    for (var r = 1; r < mappingRows.length; r++) {
      var id = cleanStr_(mappingRows[r][0]);
      var assigned = normalizeMappingVjOwner_(mappingRows[r][3]);
      if (id && ((cleanType === 'ADMIN' && adminTeamAllowed_(adminAvatarAuth.policy,mappingRows[r][4]) && adminVjAllowed_(adminAvatarAuth.policy,mappingRows[r][3],mappingRows[r][4])) || (cleanType === 'VJ' && assigned === cleanUser))) allowed[id.toLowerCase()] = id;
    }
    var historySheetForAccess = aceSheetByName_(database, USER_MAPPING_HISTORY_SHEET);
    if (cleanType === 'VJ' && historySheetForAccess) {
      var historyAccessLastRow = historySheetForAccess.getLastRow();
      var historicalRows = historyAccessLastRow > 0 ? historySheetForAccess.getRange(1, 1, historyAccessLastRow, 5).getValues() : [];
      for (var hr = 1; hr < historicalRows.length; hr++) {
        var historicalId = cleanStr_(historicalRows[hr][1]);
        var historicalVj = normalizeMappingVjOwner_(historicalRows[hr][4]);
        if (historicalId && historicalVj === cleanUser) allowed[historicalId.toLowerCase()] = historicalId;
      }
    }
    var active = SpreadsheetApp.getActiveSpreadsheet();
    var vjSheet = aceVjSheet_();
    if (vjSheet && vjSheet.getLastRow() > 0 && vjSheet.getLastColumn() > 0) {
      var vjLastRow = vjSheet.getLastRow();
      var vjLastColumn = vjSheet.getLastColumn();
      var headers = vjSheet.getRange(1, 1, 1, vjLastColumn).getValues()[0] || [];
      // In the VJ MC ALL source, TikTok ID is defined by the sheet contract
      // as column H. Keep it fixed so a misleading/duplicate header cannot
      // silently point avatars at another field.
      var stageCol = 1, idCol = 7;
      for (var c = 0; c < headers.length; c++) {
        var h = cleanStr_(headers[c]).toUpperCase().replace(/[\s_-]+/g, '');
        if (h === 'STGENAME' || h === 'STAGENAME' || h === 'ชื่อการแสดง') stageCol = c;
      }
      if (vjLastRow > 1 && vjLastColumn > idCol) {
        var vjFirstColumn = Math.min(stageCol, idCol);
        var vjColumnCount = Math.min(vjLastColumn - vjFirstColumn, Math.abs(idCol - stageCol) + 1);
      var vjProfileRows = vjColumnCount > 0
          ? vjSheet.getRange(2, vjFirstColumn + 1, vjLastRow - 1, vjColumnCount).getValues()
          : [];
        var allowedAdminVjNames=null;
        if(cleanType==='ADMIN'&&adminAvatarAuth.policy.custom){
          allowedAdminVjNames=Object.create(null);
          var availableMonths=getAvailableMonths_(), currentData=availableMonths.length?getAllMonthData_(availableMonths[0]):{list:[]}, currentTeams=getCurrentTeamNameMap_();
          (currentData&&currentData.list||[]).forEach(function(vj){if(isCurrentActiveRecord_(vj,currentTeams)&&adminTeamAllowed_(adminAvatarAuth.policy,vj.team)&&adminVjAllowed_(adminAvatarAuth.policy,vj.vjName||vj.stageName,vj.team))allowedAdminVjNames[normalizeMappingVjOwner_(vj.vjName||vj.stageName)]=true;});
        }
        for (var v = 0; v < vjProfileRows.length; v++) {
          var stage = cleanStr_(vjProfileRows[v][stageCol - vjFirstColumn]);
          var vjId = cleanStr_(vjProfileRows[v][idCol - vjFirstColumn]);
          if (vjId && ((cleanType === 'ADMIN' && (!allowedAdminVjNames || allowedAdminVjNames[normalizeMappingVjOwner_(stage)])) || (cleanType === 'VJ' && normalizeMappingVjOwner_(stage) === cleanUser))) allowed[vjId.toLowerCase()] = vjId;
        }
      }
    }
    var requested = Object.create(null);
    ids.forEach(function(id) { if (allowed[id.toLowerCase()]) requested[id.toLowerCase()] = allowed[id.toLowerCase()]; });
    var cacheSheet = getOrCreateUserMappingAvatarSheet_(database);
    var cacheRows = cacheSheet.getDataRange().getValues();
    var cacheMap = Object.create(null);
    for (var k = 1; k < cacheRows.length; k++) {
      var cacheId = cleanStr_(cacheRows[k][0]).toLowerCase();
      if (cacheId) cacheMap[cacheId] = { rowIndex: k + 1, fileId: cleanStr_(cacheRows[k][1]), mimeType: cleanStr_(cacheRows[k][2]) };
    }
    var result = {}, newCacheRows = [], updates = [];
    var folder = null;
    // Pictures that could not be fetched are not asked for again for 6 hours: every call counts towards the daily
    // UrlFetch quota, which all Apps Script projects of the owner account share.
    var missCache = CacheService.getScriptCache(), missed = Object.create(null), newMisses = {};
    try { missed = missCache.getAll([USER_MAPPING_AVATAR_PAUSE_KEY].concat(Object.keys(requested).map(function(key) { return USER_MAPPING_AVATAR_MISS_PREFIX + key; }))) || missed; } catch (ignoreMissRead) {}
    var paused = !!missed[USER_MAPPING_AVATAR_PAUSE_KEY];
    Object.keys(requested).forEach(function(key) {
      var canonicalId = requested[key];
      // TikTok handles only; never let a cell value turn into an arbitrary UrlFetch target.
      if (!/^@?[a-zA-Z0-9._]{1,50}$/.test(canonicalId)) return;
      var cached = cacheMap[key];
      var blob = null;
      if (cached && cached.fileId) {
        try { blob = DriveApp.getFileById(cached.fileId).getBlob(); } catch (e) { blob = null; }
      }
      if (!blob) {
        var sourceUrl = getProfilePicUrl_(canonicalId, canonicalId);
        if (!sourceUrl || sourceUrl.indexOf('ui-avatars.com') !== -1) return;
        var missKey = USER_MAPPING_AVATAR_MISS_PREFIX + key;
        if (paused || missed[missKey]) return;
        var response;
        try { response = UrlFetchApp.fetch(sourceUrl, { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'Mozilla/5.0 ACEContentPortal/1.0' } }); }
        catch (fetchError) { aceLog_('Avatar lookup paused: ' + fetchError); response = null; }
        var status = response ? response.getResponseCode() : 0;
        // No answer (such as a used-up quota) or a rate limit: the next pictures would fail as well.
        if (!response || status === 429) {
          paused = true;
          try { missCache.put(USER_MAPPING_AVATAR_PAUSE_KEY, '1', 3600); } catch (ignorePause) {}
          return;
        }
        newMisses[missKey] = '1'; // removed below once the picture is stored
        var mimeType = cleanStr_(response.getHeaders()['Content-Type'] || response.getHeaders()['content-type']).split(';')[0].toLowerCase();
        if (status < 200 || status >= 300 || !/^image\/(jpeg|png|webp|gif)$/.test(mimeType)) return;
        blob = response.getBlob().setContentType(mimeType);
        if (blob.getBytes().length > 1500000) return;
        if (!folder) folder = getUserMappingAvatarFolder_();
        var safeName = canonicalId.replace(/[^a-zA-Z0-9._-]/g, '_').substring(0, 80) || 'avatar';
        var file = folder.createFile(blob.setName(safeName + '.' + (mimeType.split('/')[1] || 'img')));
        delete newMisses[missKey];
        var cacheRow = [canonicalId, file.getId(), mimeType, Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss'), sourceUrl];
        if (cached) updates.push({ rowIndex: cached.rowIndex, row: cacheRow }); else newCacheRows.push(cacheRow);
      }
      var type = blob.getContentType() || (cached && cached.mimeType) || 'image/jpeg';
      result[key] = 'data:' + type + ';base64,' + Utilities.base64Encode(blob.getBytes());
    });
    if (Object.keys(newMisses).length) { try { missCache.putAll(newMisses, 21600); } catch (ignoreMissWrite) {} }
    updates.forEach(function(item) { cacheSheet.getRange(item.rowIndex, 1, 1, item.row.length).setValues([item.row]); });
    if (newCacheRows.length) cacheSheet.getRange(cacheSheet.getLastRow() + 1, 1, newCacheRows.length, USER_MAPPING_AVATAR_HEADERS.length).setValues(newCacheRows);
    return { success: true, avatars: result };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: err.toString(), avatars: {} };
  }
}

function buildUserMappingReport_(list, availableTeams) {
  var uniqueById = Object.create(null);
  var daily = Object.create(null);
  list.forEach(function(item, index) {
    var key = cleanStr_(item.tiktokId).toLowerCase();
    if (key) uniqueById[key] = item;
    var dateMatch = cleanStr_(item.updatedDate).match(/^(\d{4}-\d{2}-\d{2})/);
    if (dateMatch) daily[dateMatch[1]] = (daily[dateMatch[1]] || 0) + 1;
  });
  var uniqueUsers = Object.keys(uniqueById).map(function(key) { return uniqueById[key]; });
  var todayCoins = 0, monthCoins = 0;
  uniqueUsers.forEach(function(item) { todayCoins += Number(item.coinsToday) || 0; monthCoins += Number(item.coinsMonth) || 0; });
  // Use the newest date actually present in the mapping data. The server's
  // calendar date may have no submissions yet, so ranking against "today"
  // would incorrectly show an empty or stale leaderboard.
  var latestDataDate = uniqueUsers.reduce(function(latest, item) {
    var date = cleanStr_(item.snapshotDate || item.updatedDate).match(/^(\d{4}-\d{2}-\d{2})/);
    var value = date ? date[1] : '';
    return value && value > latest ? value : latest;
  }, '');

  function aggregate(keyFn) {
    var groups = Object.create(null);
    uniqueUsers.forEach(function(item) {
      var name = cleanStr_(keyFn(item)) || 'ไม่ระบุ';
      var group = groups[name] || (groups[name] = { name: name, users: 0, coinsToday: 0, coinsMonth: 0, teams: Object.create(null) });
      group.users++;
      group.coinsToday += Number(item.coinsToday) || 0;
      group.coinsMonth += Number(item.coinsMonth) || 0;
      if (item.team) group.teams[cleanStr_(item.team)] = true;
    });
    return Object.keys(groups).map(function(name) {
      var group = groups[name];
      group.teams = Object.keys(group.teams);
      return group;
    }).sort(function(a, b) { return b.users - a.users || a.name.localeCompare(b.name); });
  }

  var byVj = aggregate(function(item) { return item.assignedVJ; });
  var byTeam = aggregate(function(item) { return item.team; });
  var topUser = uniqueUsers.slice().sort(function(a, b) {
    return (Number(b.totalDays) || 0) - (Number(a.totalDays) || 0) || (Number(b.coinsMonth) || 0) - (Number(a.coinsMonth) || 0);
  })[0] || null;
  if (topUser) topUser = { tiktokId: topUser.tiktokId, userName: topUser.userName, totalDays: topUser.totalDays };
  function topUsersBy(field, dateFilter) {
    return uniqueUsers.filter(function(item) {
      if (!dateFilter) return true;
      var match = cleanStr_(item.snapshotDate || item.updatedDate).match(/^(\d{4}-\d{2}-\d{2})/);
      return !!match && match[1] === dateFilter;
    }).slice().sort(function(a, b) {
      return (Number(b[field]) || 0) - (Number(a[field]) || 0) || cleanStr_(a.userName || a.tiktokId).localeCompare(cleanStr_(b.userName || b.tiktokId));
    }).slice(0, 10).map(function(item, index) {
      return { rank: index + 1, tiktokId: item.tiktokId, userName: item.userName, assignedVJ: item.assignedVJ, team: item.team, coinsToday: item.coinsToday, coinsMonth: item.coinsMonth, totalDays: item.totalDays };
    });
  }
  return {
    uniqueUserCount: uniqueUsers.length,
    todayCoins: todayCoins,
    monthCoins: monthCoins,
    topUser: topUser,
    latestDataDate: latestDataDate,
    topUsersLatestDay: latestDataDate ? topUsersBy('coinsToday', latestDataDate) : [],
    // Backward compatible alias for older clients.
    topUsersToday: latestDataDate ? topUsersBy('coinsToday', latestDataDate) : [],
    topUsersMonth: topUsersBy('coinsMonth'),
    // Total Days is the durable activity measure available in the existing A:J schema.
    topUsersOverall: topUsersBy('totalDays'),
    byVj: byVj,
    byTeam: byTeam,
    daily: Object.keys(daily).sort().slice(-24).map(function(date) { return { date: date, count: daily[date] }; }),
    availableTeams: availableTeams
  };
}

function getUserMappingData(userName, userType, sessionToken, ipAddress, historyOffset, options) {
  try {
    var auth = requireSession_(sessionToken, null, ipAddress);
    if (!auth.success) return { success: false, message: auth.message, list: [], historyList: [] };
    userName = auth.session.userName;
    userType = auth.session.userType;
    options = options && typeof options === 'object' ? options : {};
    var requestedAdminSubview = userType === 'ADMIN' ? (cleanStr_(options.subview) || 'userMap.overview') : '';
    var adminMapAuth = null;
    if (userType === 'ADMIN') {
      adminMapAuth = requireAdminSubview_(sessionToken, ipAddress, 'userMap', requestedAdminSubview);
      if (!adminMapAuth.success) return {success:false,message:adminMapAuth.message,list:[],historyList:[]};
    }
    var reportMode = options.reportMode === true;
    var historyOnly = options.historyOnly === true;
    var includeHistory = historyOnly || !reportMode || options.includeHistory === true;
    var database = getUserMappingDatabase_();
    var sheet = historyOnly ? aceSheetByName_(database, 'User_Mapping') : getOrCreateUserMappingSheet_(database);
    var liveLastRow = sheet ? sheet.getLastRow() : 0;
    // User_Mapping A:J is the only live range needed; never read sheet columns beyond J.
    var data = !historyOnly && liveLastRow > 0 ? getCachedSheetValues_(sheet, 'user_mapping_live', 10, 20, false) : [];
    if (!data || !data.length) data = [[]];
    var todayStr = userMappingSnapshotDate_();
    var archiveProperties = aceScriptProps_();
    var archiveMarker = archiveProperties.getProperty('ACE_USER_MAPPING_ARCHIVED_DATE');
    var historyData = null;

    // Save today's snapshot once, but don't read the history sheet on every report request.
    if (data.length > 1 && archiveMarker !== todayStr) {
      var historyForArchive = null;
      if (includeHistory && !reportMode) {
        var archiveHistorySheet = getOrCreateUserMappingHistorySheet_(database);
        var archiveHistoryRows = archiveHistorySheet.getLastRow();
        historyForArchive = archiveHistoryRows > 0 ? archiveHistorySheet.getRange(1, 1, archiveHistoryRows, 11).getValues() : [];
      }
      var archivedData = archiveUserMappingDailySnapshot_(database, data, historyForArchive);
      if (archivedData) {
        archiveProperties.setProperty('ACE_USER_MAPPING_ARCHIVED_DATE', todayStr);
        if (includeHistory && !historyOnly) historyData = archivedData;
      }
    } else if (historyOnly && archiveMarker !== todayStr) {
      var archiveLiveSheet = getOrCreateUserMappingSheet_(database);
      var archiveLiveLastRow = archiveLiveSheet.getLastRow();
      var archiveLiveRows = archiveLiveLastRow > 0 ? archiveLiveSheet.getRange(1, 1, archiveLiveLastRow, 10).getValues() : [];
      if (archiveLiveRows.length > 1 && archiveUserMappingDailySnapshot_(database, archiveLiveRows)) {
        archiveProperties.setProperty('ACE_USER_MAPPING_ARCHIVED_DATE', todayStr);
      }
    }

    var historySheet = null;
    var historyLastRow = 0;
    if (includeHistory) {
      historySheet = getOrCreateUserMappingHistorySheet_(database);
      historyLastRow = historySheet.getLastRow();
      // Legacy callers retain the previous response contract. The current UI
      // asks for historyOnly pages and reads backward in small chunks below.
      if (!historyOnly && historyLastRow > 0 && historyData === null) historyData = historySheet.getRange(1, 1, historyLastRow, 11).getValues();
    }
    if (historyData === null) historyData = [];

    var activeSs = SpreadsheetApp.getActiveSpreadsheet();
    var resignedVjStatusMap = getVJEmploymentStatusMap_(activeSs);
    var currentTeamMap = getCurrentTeamNameMap_(activeSs);
    var vjProfileMap = Object.create(null);
    var needsVjIdentityJoin = !historyOnly && (userType !== 'ADMIN' || requestedAdminSubview === 'userMap.overview' || requestedAdminSubview === 'userMap.teams');
    if (needsVjIdentityJoin) {
      var vjSheet = aceVjSheet_();
      if (vjSheet && vjSheet.getLastRow() > 0 && vjSheet.getLastColumn() > 0) {
        var vjLastRow = vjSheet.getLastRow();
        var vjLastColumn = vjSheet.getLastColumn();
        var cachedVjRows = getCachedSheetValues_(vjSheet, 'vj_roster', 13, 120, false);
        var hRow = cachedVjRows[0] || [];
        // VJ TikTok IDs are stored in column H of `vj mc all`.
        var stageIdx = 1, tiktokIdx = 7;
        for (var c = 0; c < hRow.length; c++) {
          var hStr = cleanStr_(hRow[c]).toUpperCase().replace(/[\s_-]+/g, '');
          if (hStr === 'STGENAME' || hStr === 'STAGENAME' || hStr === 'ชื่อการแสดง') stageIdx = c;
        }
        if (vjLastRow > 1 && vjLastColumn > tiktokIdx) {
          var firstColumn = Math.min(stageIdx, tiktokIdx);
          var columnCount = Math.min(vjLastColumn - firstColumn, Math.abs(tiktokIdx - stageIdx) + 1);
          var profileRows = columnCount > 0 ? cachedVjRows.slice(1).map(function(row){return row.slice(firstColumn, firstColumn + columnCount);}) : [];
          for (var v = 0; v < profileRows.length; v++) {
            var stage = cleanStr_(profileRows[v][stageIdx - firstColumn]);
            if (stage && !shouldExcludeResignedVjName_(stage, resignedVjStatusMap)) vjProfileMap[normalizeMappingVjOwner_(stage)] = cleanStr_(profileRows[v][tiktokIdx - firstColumn]);
          }
        }
      }
    }

    var cleanUser = normalizeMappingVjOwner_(userName);
    var cleanType = cleanStr_(userType).toUpperCase();
    if (cleanType === 'ADMIN' && adminMapAuth.policy.custom && adminMapAuth.policy.allowedTeams.length) {
      var allowedVjNames=Object.create(null), availableMonths=getAvailableMonths_(), monthRoster=availableMonths.length?getAllMonthData_(availableMonths[0]):{list:[]};
      (monthRoster&&monthRoster.list||[]).forEach(function(vj){if(adminTeamAllowed_(adminMapAuth.policy,vj.team)&&adminVjAllowed_(adminMapAuth.policy,vj.vjName||vj.stageName,vj.team))allowedVjNames[normalizeMappingVjOwner_(vj.vjName||vj.stageName)]=true;});
      Object.keys(vjProfileMap).forEach(function(stageKey){if(!allowedVjNames[stageKey])delete vjProfileMap[stageKey];});
    }
    function makeItem(row, index, isHistory) {
      var offset = isHistory ? 1 : 0;
      var tiktokId = cleanStr_(row[offset]);
      var uName = cleanStr_(row[offset + 1]);
      var tiktokUrl = cleanStr_(row[offset + 2]);
      var assignedVJ = cleanStr_(row[offset + 3]);
      if (shouldExcludeResignedVjName_(assignedVJ, resignedVjStatusMap)) return null;
      var team = cleanStr_(row[offset + 4]);
      if (!isCurrentTeamName_(team, currentTeamMap)) return null;
      var updatedRaw = row[offset + 7];
      var updatedText = '-';
      var updatedDateOnly = '';
      if (updatedRaw) {
        if (updatedRaw instanceof Date) {
          updatedText = Utilities.formatDate(updatedRaw, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
          updatedDateOnly = Utilities.formatDate(updatedRaw, 'Asia/Bangkok', 'yyyy-MM-dd');
        } else {
          updatedText = cleanStr_(updatedRaw);
          var match = updatedText.match(/^(\d{4}-\d{2}-\d{2})/);
          if (match) updatedDateOnly = match[1];
        }
      }
      var snapshotDate = isHistory ? cleanStr_(row[0]) : updatedDateOnly;
      return {
        rowIndex: isHistory ? null : index + 1, snapshotDate: snapshotDate,
        tiktokId: tiktokId, userName: uName, tiktokUrl: tiktokUrl,
        assignedVJ: assignedVJ, team: team,
        coinsToday: parseDiamondVal_(row[offset + 5]), coinsMonth: parseDiamondVal_(row[offset + 6]),
        updatedDate: updatedText, recordedBy: cleanStr_(row[offset + 8]), totalDays: parseDiamondVal_(row[offset + 9]),
        vjTikTokId: vjProfileMap[normalizeMappingVjOwner_(assignedVJ)] || '',
        isUpdatedToday: (isHistory ? snapshotDate : updatedDateOnly) === todayStr
      };
    }

    var list = [], historyList = [], todayUpdatedCount = 0, availableTeamMap = Object.create(null);
    var query = cleanStr_(options.query).toLowerCase().slice(0, 100);
    var teamFilter = cleanStr_(options.team).toLowerCase();
    var vjFilter = normalizeMappingVjOwner_(options.vj);
    var dateFrom = /^\d{4}-\d{2}-\d{2}$/.test(cleanStr_(options.dateFrom)) ? cleanStr_(options.dateFrom) : '';
    var dateTo = /^\d{4}-\d{2}-\d{2}$/.test(cleanStr_(options.dateTo)) ? cleanStr_(options.dateTo) : '';
    for (var i = 1; !historyOnly && i < data.length; i++) {
      var liveRow = data[i];
      if (cleanType === 'VJ' && normalizeMappingVjOwner_(liveRow[3]) !== cleanUser) continue;
      var item = makeItem(liveRow, i, false);
      if (!item) continue;
      if (!item.tiktokId && !item.userName && !item.assignedVJ) continue;
      if (userType === 'ADMIN' && (!adminTeamAllowed_(adminMapAuth.policy,item.team)||!adminVjAllowed_(adminMapAuth.policy,item.assignedVJ,item.team))) continue;
      if (item.team) availableTeamMap[item.team] = true;
      var rowDateMatch = cleanStr_(item.updatedDate).match(/^(\d{4}-\d{2}-\d{2})/);
      var rowDate = rowDateMatch ? rowDateMatch[1] : '';
      if (query && [item.tiktokId,item.userName,item.assignedVJ,item.team].join(' ').toLowerCase().indexOf(query) === -1) continue;
      if (teamFilter && item.team.toLowerCase() !== teamFilter) continue;
      if (vjFilter && normalizeMappingVjOwner_(item.assignedVJ) !== vjFilter) continue;
      if (dateFrom && (!rowDate || rowDate < dateFrom)) continue;
      if (dateTo && (!rowDate || rowDate > dateTo)) continue;
      list.push(item);
      if (item.isUpdatedToday) todayUpdatedCount++;
    }

    var safeHistoryOffset = Math.max(0, Math.floor(Number(historyOffset) || 0));
    var historyPageSize = 100;
    var historyHasMore = false;
    var historyTotalCount = 0;
    if (historyOnly) {
      var skippedHistory = 0;
      var historyRowCursor = historyLastRow;
      var historyChunkSize = 500;
      // Admin keeps access to the complete archive; VJ accounts are limited
      // to the most recent seven daily snapshots.
      var historyCutoffDate = cleanType === 'ADMIN' ? '' : userMappingHistoryCutoffDate_(7);
      while (historyRowCursor >= 2 && historyList.length <= historyPageSize && !historyHasMore) {
        var chunkStart = Math.max(2, historyRowCursor - historyChunkSize + 1);
        var historyChunk = historySheet.getRange(chunkStart, 1, historyRowCursor - chunkStart + 1, 11).getValues();
        var reachedHistoryCutoff = false;
        for (var hc = historyChunk.length - 1; hc >= 0 && historyList.length <= historyPageSize && !historyHasMore; hc--) {
          var historyRow = historyChunk[hc];
          var historyDate = cleanStr_(historyRow[0]).slice(0, 10);
          if (historyCutoffDate && /^\d{4}-\d{2}-\d{2}$/.test(historyDate) && historyDate < historyCutoffDate) { reachedHistoryCutoff = true; break; }
          if (!cleanStr_(historyRow[1]) && !cleanStr_(historyRow[2]) && !cleanStr_(historyRow[4])) continue;
          if (shouldExcludeResignedVjName_(historyRow[4], resignedVjStatusMap) || !isCurrentTeamName_(historyRow[5], currentTeamMap)) continue;
          if (userType === 'ADMIN' && (!adminTeamAllowed_(adminMapAuth.policy,cleanStr_(historyRow[5]))||!adminVjAllowed_(adminMapAuth.policy,cleanStr_(historyRow[4]),cleanStr_(historyRow[5])))) continue;
          if (cleanType === 'VJ' && normalizeMappingVjOwner_(historyRow[4]) !== cleanUser) continue;
          if (skippedHistory < safeHistoryOffset) { skippedHistory++; continue; }
          if (historyList.length === historyPageSize) { historyHasMore = true; break; }
          var actualRowIndex = chunkStart + hc;
          var historyItem = makeItem(historyRow, actualRowIndex - 1, true);
          if (historyItem) historyList.push(historyItem);
        }
        if (reachedHistoryCutoff) break;
        historyRowCursor = chunkStart - 1;
      }
      historyTotalCount = null; // Avoid scanning the whole archive solely to count old pages.
    } else {
      var matchingHistoryRows = [];
      for (var h = 1; h < historyData.length; h++) {
        var legacyHistoryRow = historyData[h];
        if (!cleanStr_(legacyHistoryRow[1]) && !cleanStr_(legacyHistoryRow[2]) && !cleanStr_(legacyHistoryRow[4])) continue;
        if (shouldExcludeResignedVjName_(legacyHistoryRow[4], resignedVjStatusMap) || !isCurrentTeamName_(legacyHistoryRow[5], currentTeamMap)) continue;
        if (userType === 'ADMIN' && (!adminTeamAllowed_(adminMapAuth.policy,cleanStr_(legacyHistoryRow[5]))||!adminVjAllowed_(adminMapAuth.policy,cleanStr_(legacyHistoryRow[4]),cleanStr_(legacyHistoryRow[5])))) continue;
        if (cleanType === 'VJ' && normalizeMappingVjOwner_(legacyHistoryRow[4]) !== cleanUser) continue;
        matchingHistoryRows.push({ row: legacyHistoryRow, index: h });
      }
      var historyEnd = Math.max(0, matchingHistoryRows.length - safeHistoryOffset);
      var historyStart = Math.max(0, historyEnd - historyPageSize);
      matchingHistoryRows.slice(historyStart, historyEnd).reverse().forEach(function(entry) {
        var legacyItem = makeItem(entry.row, entry.index, true);
        if (legacyItem) historyList.push(legacyItem);
      });
      historyHasMore = historyStart > 0;
      historyTotalCount = matchingHistoryRows.length;
    }

    if (reportMode) {
      var availableTeams = Object.keys(availableTeamMap).sort(function(a,b) { return a.localeCompare(b); });
      var report = buildUserMappingReport_(list, availableTeams);
      if (cleanType === 'ADMIN') {
        var vjByTikTokId = Object.create(null);
        Object.keys(vjProfileMap).forEach(function(stageName) {
          var normalizedVjId = cleanStr_(vjProfileMap[stageName]).replace(/^@/, '').trim().toLowerCase();
          if (normalizedVjId) (vjByTikTokId[normalizedVjId] || (vjByTikTokId[normalizedVjId] = [])).push(stageName);
        });
        var duplicateRows = [];
        var duplicateTotalAvailable = 0;
        var duplicateQuery = cleanStr_(options.duplicateQuery).toLowerCase().slice(0, 100);
        for (var duplicateIndex = 1; duplicateIndex < data.length; duplicateIndex++) {
          var item = makeItem(data[duplicateIndex], duplicateIndex, false);
          if (!item) continue;
          if (userType === 'ADMIN' && (!adminTeamAllowed_(adminMapAuth.policy,item.team)||!adminVjAllowed_(adminMapAuth.policy,item.assignedVJ,item.team))) continue;
          var normalizedUserId = cleanStr_(item.tiktokId).replace(/^@/, '').trim().toLowerCase();
          var matchingStages = normalizedUserId ? vjByTikTokId[normalizedUserId] : null;
          if (!matchingStages || !matchingStages.length) continue;
          duplicateTotalAvailable++;
          var duplicateItem = {
            tiktokId: item.tiktokId,
            userName: item.userName,
            team: item.team,
            assignedVJ: item.assignedVJ,
            matchingVJs: matchingStages.slice(0, 10)
          };
          if (duplicateQuery && [duplicateItem.tiktokId, duplicateItem.userName, duplicateItem.team, duplicateItem.assignedVJ].concat(duplicateItem.matchingVJs).join(' ').toLowerCase().indexOf(duplicateQuery) === -1) continue;
          duplicateRows.push(duplicateItem);
        }
        duplicateRows.sort(function(a, b) {
          return cleanStr_(a.userName).localeCompare(cleanStr_(b.userName)) || cleanStr_(a.tiktokId).localeCompare(cleanStr_(b.tiktokId));
        });
        var duplicatePageSize = Math.max(1, Math.min(100, Math.floor(Number(options.duplicatePageSize) || 25)));
        var duplicatePage = Math.max(1, Math.floor(Number(options.duplicatePage) || 1));
        var duplicateTotalPages = Math.ceil(duplicateRows.length / duplicatePageSize);
        if (duplicateTotalPages && duplicatePage > duplicateTotalPages) duplicatePage = duplicateTotalPages;
        var duplicateStart = (duplicatePage - 1) * duplicatePageSize;
        report.duplicateVjAccounts = duplicateRows.slice(duplicateStart, duplicateStart + duplicatePageSize);
        report.duplicateVjCount = duplicateRows.length;
        report.duplicateVjTotalCount = duplicateTotalAvailable;
        report.duplicateVjPage = duplicatePage;
        report.duplicateVjPageSize = duplicatePageSize;
        report.duplicateVjTotalPages = duplicateTotalPages;
      }
      var vjIdByStage = Object.create(null);
      list.forEach(function(item) {
        var stageKey = normalizeMappingVjOwner_(item.assignedVJ);
        if (stageKey && item.vjTikTokId && !vjIdByStage[stageKey]) vjIdByStage[stageKey] = item.vjTikTokId;
      });
      report.byVj.forEach(function(group) {
        group.tiktokId = vjIdByStage[cleanStr_(group.name).toLowerCase()] || '';
      });
      var pageSize = options.exportAll === true ? 10000 : Math.max(1, Math.min(500, Math.floor(Number(options.pageSize) || 50)));
      var page = options.exportAll === true ? 1 : Math.max(1, Math.floor(Number(options.page) || 1));
      var totalPages = Math.ceil(list.length / pageSize);
      if (totalPages && page > totalPages) page = totalPages;
      var start = (page - 1) * pageSize;
      var reportPayload = report;
      var responseList = list.slice(start, start + pageSize);
      if (cleanType === 'ADMIN' && requestedAdminSubview !== 'userMap.accounts') responseList = [];
      if (cleanType === 'ADMIN' && requestedAdminSubview === 'userMap.accounts') {
        // Account listing gets only its requested page plus numeric summary fields.
        reportPayload = {uniqueUserCount:report.uniqueUserCount,todayCoins:report.todayCoins,monthCoins:report.monthCoins,latestDataDate:report.latestDataDate};
      }
      return {
        success: true, userType: cleanType, list: responseList,
        page: page, pageSize: pageSize, totalPages: totalPages, totalCount: list.length,
        todayUpdatedCount: todayUpdatedCount, todayStr: todayStr, report: reportPayload,
        availableTeams: availableTeams, historyList: [], historyNextOffset: 0,
        historyHasMore: false, historyTotalCount: 0
      };
    }

    return {
      success: true, userType: cleanType, list: list, historyList: historyList,
      historyOffset: safeHistoryOffset, historyNextOffset: safeHistoryOffset + historyList.length,
      historyHasMore: historyHasMore, historyTotalCount: historyTotalCount,
      totalCount: list.length, todayUpdatedCount: todayUpdatedCount, todayStr: todayStr
    };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: 'เกิดข้อผิดพลาดในระบบ User Mapping: ' + err.toString(), list: [], historyList: [] };
  }
}

// Read-only Gift_Details report joined to User_Mapping by TikTok ID.
// The User_Mapping A:J schema is intentionally not modified by this report.
function normalizeGiftMappingKey_(value) {
  var key = cleanStr_(value).replace(/[\u200B-\u200D\uFEFF]/g, '').toLowerCase();
  key = key.replace(/^https?:\/\/(?:www\.)?tiktok\.com\//, '').replace(/^www\.tiktok\.com\//, '').split(/[?#]/)[0];
  key = key.replace(/^\/+/, '').replace(/^@/, '').replace(/\/$/, '');
  // Profile URLs and plain @usernames should join to the same account key.
  if (key.indexOf('/') !== -1) key = key.split('/')[0];
  return key.replace(/^@/, '').trim();
}

function giftDetailsEventTime_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
  }
  if (typeof value === 'number' && isFinite(value)) {
    var serialDate = new Date(Math.round((value - 25569) * 86400000));
    return isNaN(serialDate.getTime()) ? '' : Utilities.formatDate(serialDate, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
  }
  var text = cleanStr_(value).replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if (!text) return '';
  var iso = text.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?/);
  if (iso) {
    var isoDate = iso[1];
    var isoYear = Number(isoDate.slice(0, 4));
    if (isoYear > 2400) isoDate = String(isoYear - 543) + isoDate.slice(4);
    return isoDate + (iso[2] ? ' ' + (iso[2].length === 5 ? iso[2] + ':00' : iso[2]) : '');
  }
  // Imported CSVs often store dates as Thai-locale D/M/YYYY strings rather
  // than native Sheets Date values. Normalize those before applying filters.
  var dmy = text.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})(?:[ T,]+(\d{1,2}:\d{2}(?::\d{2})?))?/);
  if (dmy) {
    var day = Number(dmy[1]), month = Number(dmy[2]), year = Number(dmy[3]);
    if (year > 2400) year -= 543;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      var time = dmy[4] || '';
      if (time && time.length === 4) time = '0' + time;
      if (time && time.length === 5) time += ':00';
      return String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0') + (time ? ' ' + time : '');
    }
  }
  var ymd = text.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})(?:[ T,]+(\d{1,2}:\d{2}(?::\d{2})?))?/);
  if (ymd) {
    var ymdYear = Number(ymd[1]);
    if (ymdYear > 2400) ymdYear -= 543;
    var ymdTime = ymd[4] || '';
    if (ymdTime && ymdTime.length === 4) ymdTime = '0' + ymdTime;
    if (ymdTime && ymdTime.length === 5) ymdTime += ':00';
    return String(ymdYear).padStart(4, '0') + '-' + String(Number(ymd[2])).padStart(2, '0') + '-' + String(Number(ymd[3])).padStart(2, '0') + (ymdTime ? ' ' + ymdTime : '');
  }
  // Date strings exported with Buddhist Era years (for example "Oct 15 2569")
  // are not consistently parsed by Apps Script's JavaScript runtime.
  text = text.replace(/\b(2\d{3})\b/g, function(yearText) {
    var yearNumber = Number(yearText);
    return yearNumber > 2400 ? String(yearNumber - 543) : yearText;
  });
  var parsed = new Date(text);
  return isNaN(parsed.getTime()) ? text : Utilities.formatDate(parsed, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
}

function giftDetailsColumn_(headers, aliases, fallbackIndex) {
  var normalizedAliases = aliases.map(function(alias) { return cleanStr_(alias).toLowerCase().replace(/[^a-z0-9]/g, ''); });
  for (var i = 0; i < headers.length; i++) {
    var normalizedHeader = cleanStr_(headers[i]).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (normalizedAliases.indexOf(normalizedHeader) !== -1) return i;
  }
  return fallbackIndex;
}

var GIFT_IMAGE_CATALOG_URL = 'https://beetgames.com/tiktok-gifts.json';
var GIFT_IMAGE_CACHE_KEY = 'ACE_GIFT_IMAGE_LOOKUP_BEETGAMES_V2';
var GIFT_IMAGE_DATA_CACHE_PREFIX = 'ACE_GIFT_IMAGE_DATA_V1_';

function normalizeGiftImageKey_(value) {
  var text = cleanStr_(value).toLowerCase();
  try { text = text.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) {}
  return text.replace(/[^a-z0-9\u0E00-\u0E7F]/g, '');
}

function safeGiftImageUrl_(value) {
  var imagePath = cleanStr_(value);
  var relativeMatch = imagePath.match(/^\/images\/gifts\/[a-z0-9_-]+\.(?:webp|png|jpe?g)$/i);
  if (relativeMatch) return 'https://beetgames.com' + relativeMatch[0];
  var absoluteMatch = imagePath.match(/^https:\/\/beetgames\.com(\/images\/gifts\/[a-z0-9_-]+\.(?:webp|png|jpe?g))$/i);
  return absoluteMatch ? 'https://beetgames.com' + absoluteMatch[1] : '';
}

/** Gift_Details column H contains the gift name; BeetGames filenames use underscore slugs. */
function giftImageUrlFromName_(giftName) {
  var slug = cleanStr_(giftName).toLowerCase();
  try { slug = slug.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) {}
  slug = slug.replace(/&/g, ' and ').replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/_+/g, '_');
  return slug ? 'https://beetgames.com/images/gifts/' + slug + '.webp' : '';
}

// Resolve only the gift names currently used by the report. Cache the small
// name-to-image map instead of downloading images or storing a full catalog.
function getGiftImageUrls_(giftNames) {
  var requested = Object.create(null);
  (giftNames || []).forEach(function(name) {
    var key = normalizeGiftImageKey_(name);
    if (key) requested[key] = true;
  });
  var requestedKeys = Object.keys(requested).slice(0, 300);
  if (!requestedKeys.length) return {};

  var cache = null;
  var imageMap = Object.create(null);
  if (typeof CacheService !== 'undefined') {
    try {
      cache = CacheService.getScriptCache();
      var cacheText = cache.get(GIFT_IMAGE_CACHE_KEY);
      if (cacheText) imageMap = JSON.parse(cacheText) || Object.create(null);
    } catch (e) { imageMap = Object.create(null); }
  }
  var missing = requestedKeys.filter(function(key) { return !Object.prototype.hasOwnProperty.call(imageMap, key); });
  if (!missing.length) return imageMap;

  try {
    if (typeof UrlFetchApp !== 'undefined') {
      var response = UrlFetchApp.fetch(GIFT_IMAGE_CATALOG_URL, { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'ACEContentPortal/1.0' } });
      if (response.getResponseCode() >= 200 && response.getResponseCode() < 300) {
        var payload = JSON.parse(response.getContentText());
        var catalog = payload && Array.isArray(payload.gifts) ? payload.gifts : (Array.isArray(payload) ? payload : (payload && payload.data && Array.isArray(payload.data.gifts) ? payload.data.gifts : []));
        var wanted = Object.create(null);
        missing.forEach(function(key) { wanted[key] = true; });
        catalog.forEach(function(gift) {
          if (!gift) return;
          var key = normalizeGiftImageKey_(gift.name);
          if (!wanted[key] || (Object.prototype.hasOwnProperty.call(imageMap, key) && imageMap[key])) return;
          var safeUrl = safeGiftImageUrl_(gift.image_url || gift.imageUrl || '');
          if (safeUrl || !Object.prototype.hasOwnProperty.call(imageMap, key)) imageMap[key] = safeUrl;
        });
      }
    }
  } catch (err) {
    aceLog_('Gift image catalogue lookup failed: ' + err.toString());
  }
  // Negative-cache unknown names so a missing gift does not trigger a network
  // fetch on every page navigation. A later cache refresh can pick up new gifts.
  missing.forEach(function(key) {
    if (!Object.prototype.hasOwnProperty.call(imageMap, key)) imageMap[key] = '';
  });
  if (cache) {
    try {
      var compactMap = Object.create(null);
      var compactCount = 0;
      requestedKeys.forEach(function(key) {
        if (compactCount < 300 && Object.prototype.hasOwnProperty.call(imageMap, key)) { compactMap[key] = imageMap[key]; compactCount++; }
      });
      Object.keys(imageMap).forEach(function(key) {
        if (compactCount >= 300 || Object.prototype.hasOwnProperty.call(compactMap, key)) return;
        compactMap[key] = imageMap[key]; compactCount++;
      });
      cache.put(GIFT_IMAGE_CACHE_KEY, JSON.stringify(compactMap), 21600);
    } catch (e) { aceLog_('Gift image cache write skipped: ' + e.toString()); }
  }
  return imageMap;
}

// Proxy small, validated public gift images through the Apps Script response.
// This avoids browsers rejecting the CDN image inside the script.google.com iframe.
function getGiftImageData_(imageUrl) {
  var safeUrl = safeGiftImageUrl_(imageUrl);
  if (!safeUrl || typeof UrlFetchApp === 'undefined' || typeof Utilities === 'undefined') return '';
  var fileName = safeUrl.substring(safeUrl.lastIndexOf('/') + 1).toLowerCase();
  var cacheKey = GIFT_IMAGE_DATA_CACHE_PREFIX + fileName.replace(/[^a-z0-9_]/g, '_');
  var cache = null;
  try {
    cache = CacheService.getScriptCache();
    var cached = cache.get(cacheKey);
    if (cached) return cached;
  } catch (ignore) {}
  try {
    var response = UrlFetchApp.fetch(safeUrl, { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'ACEContentPortal/1.0' } });
    if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) return '';
    var blob = response.getBlob();
    var mime = cleanStr_(blob.getContentType()).split(';')[0].toLowerCase();
    if (!/^image\/(?:webp|png|jpeg|gif)$/.test(mime)) return '';
    var bytes = blob.getBytes();
    if (!bytes || !bytes.length || bytes.length > 55000) return '';
    var dataUrl = 'data:' + mime + ';base64,' + Utilities.base64Encode(bytes);
    if (cache && dataUrl.length <= 75000) {
      try { cache.put(cacheKey, dataUrl, 21600); } catch (ignoreCacheWrite) {}
    }
    return dataUrl;
  } catch (err) {
    aceLog_('Gift image proxy unavailable.');
    return '';
  }
}

/**
 * Paginated Gift_Details report. Admins may see all rows; VJ sessions only see
 * rows assigned to their own Stage Name. TikTok IDs are joined in memory to
 * User_Mapping (A:J remains unchanged).
 */
function getGiftDetailsData(sessionToken, ipAddress, options) {
  try {
    var auth = requireSession_(sessionToken, null, ipAddress);
    if (!auth.success) return { success: false, message: auth.message, list: [], summaryByMapping: [] };
    var userType = cleanStr_(auth.session.userType).toUpperCase();
    var userName = cleanStr_(auth.session.userName);
    if (userType !== 'ADMIN' && userType !== 'VJ') return { success: false, message: 'ไม่มีสิทธิ์เข้าถึงรายงาน Gift_Details', list: [], summaryByMapping: [] };
    if(userType==='ADMIN'){var giftAuth=requireAdminSubview_(sessionToken,ipAddress,'userMap','userMap.gifts');if(!giftAuth.success)return {success:false,message:giftAuth.message,list:[],summaryByMapping:[]};}

    options = options && typeof options === 'object' ? options : {};
    var page = Math.max(1, Math.floor(Number(options.page) || 1));
    var pageSize = 50;
    var dateFrom = /^\d{4}-\d{2}-\d{2}$/.test(cleanStr_(options.dateFrom)) ? cleanStr_(options.dateFrom) : '';
    var dateTo = /^\d{4}-\d{2}-\d{2}$/.test(cleanStr_(options.dateTo)) ? cleanStr_(options.dateTo) : '';
    var summaryPeriod = cleanStr_(options.summaryPeriod).toLowerCase() === 'month' ? 'month' : 'day';
    var recentDaysOnly = options.recentDaysOnly === true;
    var recentCutoffDate = recentDaysOnly ? userMappingHistoryCutoffDate_(7) : '';
    var reportToday = userMappingSnapshotDate_();
    if (userType === 'VJ' && summaryPeriod === 'month') {
      // User accounts may inspect the current monthly summary; keep the scope
      // server-enforced so a modified client cannot request older months.
      dateFrom = reportToday.slice(0, 7) + '-01';
      dateTo = reportToday;
      recentDaysOnly = false;
    } else if (recentDaysOnly) {
      if (!dateFrom || dateFrom < recentCutoffDate) dateFrom = recentCutoffDate;
      if (!dateTo || dateTo > reportToday) dateTo = reportToday;
    }
    var teamFilter = cleanStr_(options.team).toLowerCase();
    var vjFilter = cleanStr_(options.vj).toLowerCase();
    // Optional exact account filter used by the USER profile popup.
    // Validate ownership on the server; never rely on the client to scope gift rows.
    var targetMappingId = normalizeGiftMappingKey_(options.mappingId);
    var query = cleanStr_(options.query).toLowerCase().slice(0, 80);

    // Open the external spreadsheet once per request. Large Gift_Details tabs
    // are streamed in bounded row batches below to keep peak memory predictable.
    var database = getUserMappingDatabase_();
    var giftSheet = aceSheetByName_(database, 'Gift_Details');
    if (!giftSheet) return { success: false, message: 'ไม่พบชีต Gift_Details ในไฟล์ฐานข้อมูล User Mapping', list: [], summaryByMapping: [] };
    var lastRow = giftSheet.getLastRow();
    if (lastRow < 2) return { success: true, list: [], summaryByMapping: [], summaryByGifter: [], summaryByGift: [], dailySummary: [], summary: { totalCoins: 0, eventCount: 0, uniqueGifters: 0, mappedRecords: 0 }, dateRange: recentDaysOnly ? { from: dateFrom, to: dateTo } : undefined, page: 1, pageSize: pageSize, totalPages: 0, totalRecords: 0 };
    // Never retain more rows than exist in the source sheet, even if a client
    // submits an oversized page number.
    page = Math.min(page, Math.max(1, Math.ceil((lastRow - 1) / pageSize)));
    // Only read B:K: the report does not need Record Key (A), Collection ID (L), or Uploaded By (M).
    var headers = giftSheet.getRange(1, 2, 1, 10).getValues()[0] || [];
    var columns = {
      eventTime: giftDetailsColumn_(headers, ['Event Time', 'EventTime', 'Timestamp'], 0),
      round: giftDetailsColumn_(headers, ['Round'], 1),
      vj: giftDetailsColumn_(headers, ['VJ', 'Stage Name', 'StageName'], 2),
      gifterName: giftDetailsColumn_(headers, ['Gifter Name', 'GifterName', 'User Name'], 3),
      tiktokId: giftDetailsColumn_(headers, ['TikTok ID', 'TikTokID', 'ID TikTok'], 4),
      bound: giftDetailsColumn_(headers, ['Bound'], 5),
      // Read gift name from column H (relative index 6 in the B:K batch).
      giftName: giftDetailsColumn_(headers, ['Gift Name', 'GiftName', 'Gift'], 6),
      quantity: giftDetailsColumn_(headers, ['Quantity', 'Qty'], 7),
      unitPrice: giftDetailsColumn_(headers, ['Unit Price', 'UnitPrice', 'Price'], 8),
      totalCoins: giftDetailsColumn_(headers, ['Total Coins', 'TotalCoins', 'Coins'], 9)
    };
    var mappingSheet = aceSheetByName_(database, 'User_Mapping');
    var mappingRows = mappingSheet && mappingSheet.getLastRow() > 1
      ? getCachedSheetValues_(mappingSheet, 'user_mapping_live', 10, 20, false)
      : [];
    var rosterSpreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    var currentTeamMap = getCurrentTeamNameMap_(rosterSpreadsheet);
    var currentEmploymentStatusMap = getVJEmploymentStatusMap_(rosterSpreadsheet);
    var currentVjRosterMap = getCurrentVjRosterMap_(rosterSpreadsheet, currentTeamMap);
    var mappingById = Object.create(null);
    var mappingByIdForViewer = Object.create(null);
    var excludedMappingIds = Object.create(null);
    var viewerOwnerKey = normalizeMappingVjOwner_(userName);
    for (var m = 1; m < mappingRows.length; m++) {
      var mappingKey = normalizeGiftMappingKey_(mappingRows[m][0]);
      if (mappingKey) {
        var mappingRecord = {
          userName: cleanStr_(mappingRows[m][1]),
          assignedVJ: cleanStr_(mappingRows[m][3]),
          team: cleanStr_(mappingRows[m][4])
        };
        var assignedVjKey = normalizeMappingVjOwner_(mappingRecord.assignedVJ);
        if ((assignedVjKey && shouldExcludeResignedVjName_(mappingRecord.assignedVJ, currentEmploymentStatusMap)) || !isCurrentTeamName_(mappingRecord.team, currentTeamMap) || !isCurrentRosterVj_(mappingRecord.assignedVJ, currentVjRosterMap)) {
          excludedMappingIds[mappingKey] = true;
          continue;
        }
        // TikTok IDs can appear more than once in the legacy mapping sheet.
        // Keep a separate owner-specific entry so another VJ's duplicate row
        // cannot hide a record that belongs to the signed-in VJ.
        mappingById[mappingKey] = mappingRecord;
        if (userType === 'VJ' && normalizeMappingVjOwner_(mappingRecord.assignedVJ) === viewerOwnerKey) {
          mappingByIdForViewer[mappingKey] = mappingRecord;
        }
      }
    }

    if (targetMappingId) {
      var targetMapping = userType === 'VJ' ? mappingByIdForViewer[targetMappingId] : mappingById[targetMappingId];
      if (!targetMapping) return { success: false, message: 'ไม่พบบัญชีที่เลือกใน User_Mapping', list: [], summaryByMapping: [] };
    }

    var userKey = normalizeMappingVjOwner_(userName);
    var rows = [];
    var uniqueGifters = Object.create(null);
    var mappingTotals = Object.create(null);
    var gifterTotals = Object.create(null);
    var giftTotals = Object.create(null);
    var dailyTotals = Object.create(null);
    var totalCoins = 0;
    var mappedRecords = 0;
    var matchedRecordCount = 0;
    var retainedRowLimit = page * pageSize;
    var targetAccountRows = 0;
    var targetAccountRowsInDateRange = 0;
    var targetAccountDateMin = '';
    var targetAccountDateMax = '';
    // Keep the common-size sheet to one fast read; only split unusually large
    // imports into 2,000-row batches to avoid timeouts and high peak memory.
    var giftBatchSize = lastRow <= 10001 ? lastRow - 1 : 2000;
    for (var batchStart = 2; batchStart <= lastRow; batchStart += giftBatchSize) {
      var batchLength = Math.min(giftBatchSize, lastRow - batchStart + 1);
      var giftRows = giftSheet.getRange(batchStart, 2, batchLength, 10).getValues();
      for (var r = 0; r < giftRows.length; r++) {
      var source = giftRows[r];
      var eventTime = giftDetailsEventTime_(source[columns.eventTime]);
      var eventDateMatch = eventTime.match(/^(\d{4}-\d{2}-\d{2})/);
      var eventDate = eventDateMatch ? eventDateMatch[1] : '';
      var tiktokId = cleanStr_(source[columns.tiktokId]);
      if (targetMappingId && normalizeGiftMappingKey_(tiktokId) !== targetMappingId) continue;
      if (targetMappingId) {
        targetAccountRows++;
        if (eventDate) {
          if (!targetAccountDateMin || eventDate < targetAccountDateMin) targetAccountDateMin = eventDate;
          if (!targetAccountDateMax || eventDate > targetAccountDateMax) targetAccountDateMax = eventDate;
        }
        if ((!dateFrom || (eventDate && eventDate >= dateFrom)) && (!dateTo || (eventDate && eventDate <= dateTo))) targetAccountRowsInDateRange++;
      }
      var eventMappingKey = normalizeGiftMappingKey_(tiktokId);
      if (eventMappingKey && excludedMappingIds[eventMappingKey]) continue;
      var mapped = (userType === 'VJ' && mappingByIdForViewer[eventMappingKey])
        || mappingById[eventMappingKey]
        || null;
      var vj = cleanStr_(source[columns.vj]);
      if (!eventTime && !tiktokId && !cleanStr_(source[columns.giftName])) continue;
      if (vj && !isCurrentRosterVj_(vj, currentVjRosterMap)) continue;
      if (userType === 'VJ') {
        var mappingBelongsToViewer = !!(mapped && normalizeMappingVjOwner_(mapped.assignedVJ) === userKey);
        // For an exact, server-authorized USER profile lookup, User_Mapping is
        // the ownership source of truth. Gift_Details' VJ field can be blank,
        // stale, or formatted differently, so it must not hide that account's
        // events after the mapping ownership check above has passed.
        if (targetMappingId) {
          if (!mappingBelongsToViewer) continue;
        } else {
          if (vj && vj.toLowerCase() !== userKey) continue;
          if (!vj && !mappingBelongsToViewer) continue;
        }
        // A Gift_Details row may mention this VJ while its TikTok ID is mapped
        // to somebody else's account. Keep the event visible to its VJ owner,
        // but never expose another mapping's name, team, or aggregate.
        if (mapped && !mappingBelongsToViewer) mapped = null;
      }
      var effectiveVj = vj || (mapped && mapped.assignedVJ) || '';
      if (vjFilter && effectiveVj.toLowerCase() !== vjFilter) continue;
      if (dateFrom && (!eventDate || eventDate < dateFrom)) continue;
      if (dateTo && (!eventDate || eventDate > dateTo)) continue;
      var team = mapped ? mapped.team : '';
      if (teamFilter && team.toLowerCase() !== teamFilter) continue;
      var gifterName = cleanStr_(source[columns.gifterName]);
      var giftName = cleanStr_(source[columns.giftName]);
      var round = cleanStr_(source[columns.round]);
      var searchText = [tiktokId, gifterName, giftName, vj, round, mapped && mapped.userName, mapped && mapped.assignedVJ, team].join(' ').toLowerCase();
      if (query && searchText.indexOf(query) === -1) continue;
      var quantity = parseDiamondVal_(source[columns.quantity]);
      var unitPrice = parseDiamondVal_(source[columns.unitPrice]);
      var coins = parseDiamondVal_(source[columns.totalCoins]);
      totalCoins += coins;
      if (eventDate) {
        var dailyAggregate = dailyTotals[eventDate] || (dailyTotals[eventDate] = { date: eventDate, totalCoins: 0, eventCount: 0 });
        dailyAggregate.totalCoins += coins;
        dailyAggregate.eventCount++;
      }
      if (mapped) {
        mappedRecords++;
        var mapKey = normalizeGiftMappingKey_(tiktokId);
        var aggregate = mappingTotals[mapKey] || (mappingTotals[mapKey] = { tiktokId: tiktokId, userName: mapped.userName, assignedVJ: mapped.assignedVJ, team: mapped.team, totalCoins: 0, eventCount: 0 });
        aggregate.totalCoins += coins;
        aggregate.eventCount++;
      }
      var gifterKey = normalizeGiftMappingKey_(tiktokId) || gifterName.toLowerCase();
      if (gifterKey) {
        uniqueGifters[gifterKey] = true;
        var gifterAggregate = gifterTotals[gifterKey] || (gifterTotals[gifterKey] = {
          tiktokId: tiktokId,
          gifterName: gifterName || tiktokId,
          totalCoins: 0,
          eventCount: 0
        });
        gifterAggregate.totalCoins += coins;
        gifterAggregate.eventCount++;
      }
      var giftKey = normalizeGiftMappingKey_(giftName) || giftName.toLowerCase();
      if (giftKey) {
        var giftAggregate = giftTotals[giftKey] || (giftTotals[giftKey] = { giftName: giftName || 'ไม่ระบุชื่อของขวัญ', quantity: 0, totalCoins: 0, eventCount: 0, gifters: Object.create(null) });
        giftAggregate.quantity += quantity;
        giftAggregate.totalCoins += coins;
        giftAggregate.eventCount++;
        var giftGifter = giftAggregate.gifters[gifterKey] || (giftAggregate.gifters[gifterKey] = { tiktokId: tiktokId, gifterName: gifterName || tiktokId || 'ไม่ระบุผู้ส่ง', quantity: 0, totalCoins: 0 });
        giftGifter.quantity += quantity;
        giftGifter.totalCoins += coins;
      }
      matchedRecordCount++;
      rows.push({
        sourceRow: batchStart + r,
        eventTime: eventTime,
        eventDate: eventDate,
        round: round,
        vj: vj,
        gifterName: gifterName,
        tiktokId: tiktokId,
        bound: cleanStr_(source[columns.bound]),
        giftName: giftName,
        quantity: quantity,
        unitPrice: unitPrice,
        totalCoins: coins,
        isMapped: !!mapped,
        mappedUserName: mapped ? mapped.userName : '',
        mappedVJ: mapped ? mapped.assignedVJ : '',
        team: team
      });
      }
      // Keep only the newest rows needed for this page. Aggregates above still
      // cover every match, while pagination no longer stores the full result set.
      rows.sort(function(a, b) {
        if (a.eventTime !== b.eventTime) return a.eventTime < b.eventTime ? 1 : -1;
        return b.sourceRow - a.sourceRow;
      });
      if (rows.length > retainedRowLimit) rows.length = retainedRowLimit;
    }
    var totalRecords = matchedRecordCount;
    var totalPages = Math.ceil(totalRecords / pageSize);
    if (totalPages && page > totalPages) page = totalPages;
    var start = (page - 1) * pageSize;
    var pageRows = rows.slice(start, start + pageSize);
    pageRows.forEach(function(item) {
      item.giftImageUrl = giftImageUrlFromName_(item.giftName);
    });
    pageRows.forEach(function(item) { delete item.sourceRow; });
    var topMappings = Object.keys(mappingTotals).map(function(key) { return mappingTotals[key]; });
    topMappings.sort(function(a, b) { return b.totalCoins - a.totalCoins; });
    var topGifters = Object.keys(gifterTotals).map(function(key) { return gifterTotals[key]; });
    topGifters.sort(function(a, b) { return b.totalCoins - a.totalCoins; });
    var topGifts = Object.keys(giftTotals).map(function(key) {
      var gift = giftTotals[key];
      var gifters = Object.keys(gift.gifters).map(function(gifterKey) { return gift.gifters[gifterKey]; });
      gifters.sort(function(a, b) { return b.quantity - a.quantity || b.totalCoins - a.totalCoins; });
      return { giftName: gift.giftName, quantity: gift.quantity, totalCoins: gift.totalCoins, eventCount: gift.eventCount, topGifter: gifters[0] || null, imageUrl: giftImageUrlFromName_(gift.giftName) };
    });
    topGifts.sort(function(a, b) { return b.quantity - a.quantity || b.totalCoins - a.totalCoins; });
    return {
      success: true,
      list: pageRows,
      summaryByMapping: topMappings.slice(0, 30),
      summaryByGifter: topGifters.slice(0, 30),
      summaryByGift: topGifts.slice(0, 50),
      dailySummary: Object.keys(dailyTotals).sort().reverse().map(function(date) { return dailyTotals[date]; }),
      summary: { totalCoins: totalCoins, eventCount: totalRecords, uniqueGifters: Object.keys(uniqueGifters).length, mappedRecords: mappedRecords },
      dateRange: recentDaysOnly ? { from: dateFrom, to: dateTo } : undefined,
      page: page,
      pageSize: pageSize,
      totalPages: totalPages,
      totalRecords: totalRecords,
      accountDiagnostics: targetMappingId ? {
        matchedAccountRows: targetAccountRows,
        matchedRowsInDateRange: targetAccountRowsInDateRange,
        firstEventDate: targetAccountDateMin,
        lastEventDate: targetAccountDateMax,
        appliedDateFrom: dateFrom,
        appliedDateTo: dateTo
      } : undefined
    };
  } catch (err) {
    aceLog_('Gift_Details report failed: ' + err.toString());
    aceCaptureServerError_(err); return { success: false, message: 'โหลดรายงาน Gift_Details ไม่สำเร็จ: ' + err.toString(), list: [], summaryByMapping: [] };
  }
}

/**
 * บันทึกหรืออัปเดตข้อมูล User Mapping (สำหรับ Admin)
 */
function saveUserMappingRecord(mappingData, adminName, sessionToken, ipAddress) {
  try {
    var auth = requireAdminSubview_(sessionToken, ipAddress, 'userMap', 'userMap.manage');
    if (!auth.success) return auth;
    adminName = auth.session.userName;
    if (!mappingData || typeof mappingData !== 'object') return { success: false, message: 'ข้อมูล User Mapping ไม่ถูกต้อง' };
    var database = getUserMappingDatabase_();
    var sheet = getOrCreateUserMappingSheet_(database);
    var nowStr = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    var recorder = adminName || 'Admin';

    var tiktokId = safeSheetText_(mappingData.tiktokId);
    var uName = safeSheetText_(mappingData.userName);
    var tiktokUrl = cleanStr_(mappingData.tiktokUrl);
    var assignedVJ = safeSheetText_(mappingData.assignedVJ);
    var team = safeSheetText_(mappingData.team);
    if (!adminTeamAllowed_(auth.policy,team)||!adminVjAllowed_(auth.policy,assignedVJ,team)) return {success:false,message:'บัญชีนี้ไม่มีสิทธิ์จัดการ User Mapping ของ VJ คนนี้'};
    var coinsToday = mappingData.coinsToday;
    var coinsMonth = mappingData.coinsMonth;
    var totalDays = mappingData.totalDays;

    if (!tiktokId || !uName || !assignedVJ) {
      return { success: false, message: 'โปรดระบุ ID TikTok, User Name และ Assigned VJ ให้ครบถ้วน' };
    }
    if (tiktokId.length > 100 || uName.length > 150 || assignedVJ.length > 100 || team.length > 100) return { success: false, message: 'ข้อมูล User Mapping ยาวเกินกำหนด' };
    if (tiktokUrl && !/^https:\/\/(?:[a-z0-9-]+\.)*tiktok\.com(?:\/|$)/i.test(tiktokUrl)) return { success: false, message: 'ลิงก์โปรไฟล์ต้องเป็น HTTPS ของ TikTok' };

    var targetRow = -1;
    var lastRow = sheet.getLastRow();
    var existingRow = null;

    if (mappingData.rowIndex && Number(mappingData.rowIndex) > 1) {
      targetRow = Number(mappingData.rowIndex);
      if (!Number.isInteger(targetRow) || targetRow > lastRow) return { success: false, message: 'ไม่พบบรรทัด User Mapping ที่ต้องการแก้ไข' };
      existingRow = sheet.getRange(targetRow, 1, 1, 10).getValues()[0];
    } else {
      // TikTok ID is the unique lookup key. TextFinder searches only column A,
      // avoiding a full A:J read just to find one row.
      if (lastRow > 1) {
        var match = sheet.getRange(2, 1, lastRow - 1, 1).createTextFinder(tiktokId)
          .matchCase(false).matchEntireCell(true).findNext();
        if (match) {
          targetRow = match.getRow();
          existingRow = sheet.getRange(targetRow, 1, 1, 10).getValues()[0];
        }
      }
    }

    if (targetRow > 1) {
      existingRow = existingRow || sheet.getRange(targetRow, 1, 1, 10).getValues()[0];
      if (!adminTeamAllowed_(auth.policy,existingRow[4]) || !adminVjAllowed_(auth.policy,existingRow[3],existingRow[4])) return {success:false,message:'บัญชีนี้ไม่มีสิทธิ์แก้ไขรายการ User Mapping เดิมนี้'};
      if (coinsToday === undefined) coinsToday = existingRow[5] || 0;
      if (coinsMonth === undefined) coinsMonth = existingRow[6] || 0;
      if (totalDays === undefined) totalDays = existingRow[9] || 0;
      sheet.getRange(targetRow, 1, 1, 10).setValues([[
        tiktokId, uName, tiktokUrl, assignedVJ, team, coinsToday, coinsMonth, nowStr, recorder, totalDays
      ]]);
    } else {
      if (coinsToday === undefined) coinsToday = 0;
      if (coinsMonth === undefined) coinsMonth = 0;
      if (totalDays === undefined) totalDays = 0;
      sheet.appendRow([
        tiktokId, uName, tiktokUrl, assignedVJ, team, coinsToday, coinsMonth, nowStr, recorder, totalDays
      ]);
    }

    invalidateCachedSheetValues_(sheet, 'user_mapping_live', 10, false);

    upsertUserMappingDailySnapshot_(database, { tiktokId: tiktokId, userName: uName, tiktokUrl: tiktokUrl, assignedVJ: assignedVJ, team: team, coinsToday: coinsToday, coinsMonth: coinsMonth, uploadedBy: recorder, totalDays: totalDays });
    writeLog_('ADMIN', adminName, 'USER_MAPPING_SAVE', 'บันทึก User Mapping ID TikTok: ' + tiktokId + ' ให้ VJ: ' + assignedVJ);

    return { success: true, message: 'บันทึกข้อมูล User Mapping เรียบร้อยแล้ว' };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: 'เกิดข้อผิดพลาดในการบันทึก: ' + err.toString() };
  }
}

/**
 * ลบข้อมูล User Mapping (สำหรับ Admin)
 */
function deleteUserMappingRecord(rowIndex, adminName, sessionToken, ipAddress) {
  try {
    var auth = requireAdminSubview_(sessionToken, ipAddress, 'userMap', 'userMap.manage');
    if (!auth.success) return auth;
    adminName = auth.session.userName;
    var database = getUserMappingDatabase_();
    var sheet = getOrCreateUserMappingSheet_(database);
    var row = Number(rowIndex);
    if (Number.isInteger(row) && row > 1 && row <= sheet.getLastRow()) {
      var targetTeam=cleanStr_(sheet.getRange(row,5).getDisplayValue());
      var targetVj=cleanStr_(sheet.getRange(row,4).getDisplayValue());
      if(!adminTeamAllowed_(auth.policy,targetTeam)||!adminVjAllowed_(auth.policy,targetVj,targetTeam))return {success:false,message:'บัญชีนี้ไม่มีสิทธิ์ลบรายการของ VJ คนนี้'};
      sheet.deleteRow(row);
      invalidateCachedSheetValues_(sheet, 'user_mapping_live', 10, false);
      writeLog_('ADMIN', adminName, 'USER_MAPPING_DELETE', 'ลบข้อมูลบรรทัดที่ ' + row);
      return { success: true, message: 'ลบรายการ User Mapping เรียบร้อยแล้ว' };
    }
    return { success: false, message: 'ไม่พบบรรทัดข้อมูลที่ต้องการลบ' };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: 'เกิดข้อผิดพลาดในการลบ: ' + err.toString() };
  }
}

