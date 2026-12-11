/**
 * ACE CENTRAL module "attendance" — ACE Work Attendance.
 * Ported from ameen2547/ACE-ATD_PORTRAL by scripts/port/port_attendance.py:
 * names prefixed atd/ATD_, own logins removed (ACE CENTRAL login is used and
 * mapped to Admin / Super Admin / Employee), database from
 * aceCentralOpen_('attendance'), browser access only through attendanceCall().
 */
/**
 * ============================================================================
 * ACE - Work Attendance | Fingerprint Attendance Web App System
 * Backend Script: Code.gs
 * ============================================================================
 */

const ATD_SOURCE_SPREADSHEET_ID = PropertiesService.getScriptProperties().getProperty('ACE_SHEET_ATTENDANCE_ROSTER') || PropertiesService.getScriptProperties().getProperty('ATD_SOURCE_SPREADSHEET_ID') || ''; // Configure in Apps Script Script Properties; never commit real spreadsheet IDs.

function atdPasswordDigest_(password, salt, rounds) {
  const iterations = Math.max(1000, Math.min(Number(rounds) || 5000, 10000));
  let value = String(salt) + ':' + String(password);
  for (let i = 0; i < iterations; i++) {
    const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8);
    value = bytes.map(function(byte) { return ('0' + ((byte + 256) % 256).toString(16)).slice(-2); }).join('');
  }
  return value;
}

function atdMakeStoredPassword_(password) {
  const salt = Utilities.getUuid().replace(/-/g, '');
  const rounds = 5000;
  return 'SHA256$' + rounds + '$' + salt + '$' + atdPasswordDigest_(password, salt, rounds);
}

function atdStoredPasswordMatches_(stored, submitted) {
  const value = String(stored == null ? '' : stored);
  if (!value || !String(submitted == null ? '' : submitted)) return { success: false, needsUpgrade: false };
  const match = value.match(/^SHA256\$(\d+)\$([a-f0-9]{32})\$([a-f0-9]{64})$/i);
  if (!match) return { success: value === String(submitted), needsUpgrade: value === String(submitted) };
  const actual = atdPasswordDigest_(submitted, match[2], Number(match[1]));
  return { success: actual === match[3].toLowerCase(), needsUpgrade: false };
}

// Admin_Users stores new credentials as plain text per deployment requirement.
// Legacy SHA256 values are intentionally rejected; they cannot be reversed.
function atdAdminPasswordMatches_(stored, submitted) {
  const saved = String(stored == null ? '' : stored);
  const entered = String(submitted == null ? '' : submitted);
  if (!saved || !entered || /^SHA256\$\d+\$[a-f0-9]{32}\$[a-f0-9]{64}$/i.test(saved)) return false;
  return saved === entered;
}

function atdIsValidPasswordLength_(password) {
  const length = String(password == null ? '' : password).length;
  return length >= 5 && length <= 8;
}

var ATD_CENTRAL_SESSION_ = null;

function atdCreateAuthSession_(user) {
  const token = Utilities.getUuid() + Utilities.getUuid();
  const session = {
    userType: user.userType,
    username: user.username || user.stgeName || user.name,
    name: user.name || user.stgeName || user.username,
    stgeName: user.stgeName || '',
    team: user.team || '',
    role: user.role || '',
    issuedAt: Date.now()
  };
  CacheService.getScriptCache().put('AUTH_SESSION_' + token, JSON.stringify(session), 21600);
  user.sessionToken = token;
  return user;
}

function atdGetAuthenticatedSession_(clientUser) {
  // ACE CENTRAL: the verified shared-login session for this request (see attendanceCall).
  return ATD_CENTRAL_SESSION_;
}

function atdIsAuthorizedUser_(clientUser, requiredRole) {
  const session = atdGetAuthenticatedSession_(clientUser);
  if (!session) return null;
  if (requiredRole === 'Employee') return session.userType === 'Employee' ? session : null;
  if (session.userType !== 'Admin') return null;
  if (requiredRole === 'Super Admin') return session.role === 'Super Admin' ? session : null;
  return session.role === 'Admin' || session.role === 'Super Admin' ? session : null;
}



// Public clock endpoint: returns only server time and its display timezone.
function atdGetServerClockTime_() {
  const now = new Date();
  return {
    epochMs: now.getTime(),
    timeZone: 'Asia/Bangkok',
    formatted: Utilities.formatDate(now, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss')
  };
}

/**
 * Helper: ดึง Google Sheet ฐานข้อมูลระบบ
 */
function atdGetDatabase_() {
  return aceCentralOpen_('attendance');
}

function atdNormalizeRosterHeader_(value) {
  return String(value == null ? '' : value).trim().toUpperCase().replace(/[\s_\-./()]+/g, ' ');
}

function atdFindRosterHeaderIndex_(headers, aliases) {
  const normalized = headers.map(atdNormalizeRosterHeader_);
  for (let i = 0; i < aliases.length; i++) {
    const index = normalized.indexOf(atdNormalizeRosterHeader_(aliases[i]));
    if (index >= 0) return index;
  }
  return -1;
}

function atdFirstRosterValue_(row, headers, aliases) {
  for (let i = 0; i < aliases.length; i++) {
    const index = atdFindRosterHeaderIndex_(headers, [aliases[i]]);
    if (index >= 0 && row[index] !== '' && row[index] != null) return row[index];
  }
  return '';
}


function atdEmployeeCodePart_(value, fallback) {
  const compact = String(value == null ? '' : value).trim().toUpperCase().replace(/[^A-Z0-9\u0E00-\u0E7F]/g, '');
  const aliases = { 'ACET': 'TACE', 'ACEA': 'AACE', 'ACEZ': 'ZACE', 'TRANSLATOR': 'OP', 'TRANSLA': 'OP', '\u0E0A\u0E48\u0E32\u0E07\u0E41\u0E15\u0E48\u0E07\u0E2B\u0E19\u0E49\u0E32': 'MAKEUP' };
  return aliases[compact] || compact.slice(0, 24) || fallback;
}
function atdEmployeeIdPrefix_(role) { return 'ACE_' + atdEmployeeCodePart_(role, 'EMP'); }
function atdIsValidEmployeeId_(employeeId, role) {
  const value = String(employeeId || '').trim();
  const prefix = atdEmployeeIdPrefix_(role) + '-';
  return value.length <= 80 && value.toUpperCase().startsWith(prefix.toUpperCase()) && /^\d{1,12}$/.test(value.slice(prefix.length));
}
function atdAssignEmployeeIdsToRows_(rows) {
  if (!rows || !rows.length) return { idIndex: -1, changed: false };
  const headers = rows[0].map(value => String(value == null ? '' : value).trim());
  let idIndex = atdFindRosterHeaderIndex_(headers, ['EMPLOYEE ID', 'EMPLOYEE CODE', 'STAFF ID', 'รหัสพนักงาน']);
  if (idIndex < 0) { idIndex = headers.length; rows[0].push('EMPLOYEE ID'); for (let r = 1; r < rows.length; r++) rows[r].push(''); }
  else { for (let r = 1; r < rows.length; r++) while (rows[r].length <= idIndex) rows[r].push(''); rows[0][idIndex] = 'EMPLOYEE ID'; }
  const nameIndex = atdFindRosterHeaderIndex_(headers, ['STGE NAME', 'STAGE NAME', 'NAME', 'ชื่อพนักงาน', 'ชื่อ']);
  const roleIndex = atdFindRosterHeaderIndex_(headers, ['ROLE', 'POSITION', 'JOB TITLE', 'ตำแหน่ง', 'บทบาท']);
  const teamIndex = atdFindRosterHeaderIndex_(headers, ['TEAM', 'DEPARTMENT', 'DEPT', 'ทีม', 'แผนก', 'สังกัด']);
  const counters = Object.create(null);
  let changed = false;
  for (let r = 1; r < rows.length; r++) { const id = String(rows[r][idIndex] || '').trim(); if (/^ACE-[^-]+-[^-]+-\d+$/i.test(id)) { rows[r][idIndex] = ''; changed = true; continue; } const match = id.match(/^(ACE_[A-Z0-9\u0E00-\u0E7F]+)-(\d+)$/i); if (match) counters[match[1]] = Math.max(counters[match[1]] || 0, Number(match[2])); }
  for (let r = 1; r < rows.length; r++) { if (String(rows[r][idIndex] || '').trim() || (nameIndex >= 0 && !String(rows[r][nameIndex] || '').trim())) continue; const prefix = atdEmployeeIdPrefix_(roleIndex >= 0 ? rows[r][roleIndex] : ''); counters[prefix] = (counters[prefix] || 0) + 1; rows[r][idIndex] = prefix + '-' + String(counters[prefix]).padStart(4, '0'); changed = true; }
  return { idIndex: idIndex, changed: changed };
}
function atdEnsureEmployeeIds_(sheet) {
  if (!sheet) return false;
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try { const rows = sheet.getDataRange().getValues(); if (!rows.length) return false; const result = atdAssignEmployeeIdsToRows_(rows); sheet.getRange(1, result.idIndex + 1).setValue('EMPLOYEE ID'); if (rows.length > 1) sheet.getRange(2, result.idIndex + 1, rows.length - 1, 1).setValues(rows.slice(1).map(row => [row[result.idIndex] || ''])); return result.changed; }
  finally { lock.releaseLock(); }
}
function atdReserveEmployeeId_(sheet, role, team, rowIndex) {
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try { const idIndex = atdEnsureColumnHeader_(sheet, 'EMPLOYEE ID'), rows = sheet.getDataRange().getValues(), prefix = atdEmployeeIdPrefix_(role); let max = 0; for (let r = 1; r < rows.length; r++) { const id = String(rows[r][idIndex] || '').trim(), marker = prefix + '-'; if (!id.toUpperCase().startsWith(marker.toUpperCase())) continue; const suffix = id.slice(marker.length); if (/^\d+$/.test(suffix)) max = Math.max(max, Number(suffix)); } const id = prefix + '-' + String(max + 1).padStart(4, '0'); sheet.getRange(rowIndex, idIndex + 1).setValue(id); return id; }
  finally { lock.releaseLock(); }
}

// Refresh the full employee roster and the downstream Team/Position masters.
// Raw source columns are retained; canonical columns are added for app features.
function atdSyncEmployeeRosterFromSource_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { success: false, message: 'กำลังซิงค์ข้อมูลอยู่ กรุณาลองใหม่' };
  try {
    if (!ATD_SOURCE_SPREADSHEET_ID) return { success: false, message: 'ยังไม่ได้ตั้งค่าไฟล์ต้นฉบับ' };
    const sourceSs = SpreadsheetApp.openById(ATD_SOURCE_SPREADSHEET_ID);
    const sourceSheet = sourceSs.getSheetByName('vj mc all') || sourceSs.getSheets()[0];
    if (!sourceSheet) return { success: false, message: 'ไม่พบชีตพนักงานในไฟล์ต้นฉบับ' };
    const sourceData = sourceSheet.getDataRange().getValues();
    if (!sourceData || sourceData.length < 2 || !sourceData[0].length || sourceData[0].every(value => !String(value || '').trim())) {
      return { success: false, message: 'ไฟล์ต้นฉบับไม่มีรายการพนักงาน จึงไม่เขียนทับข้อมูลเดิม' };
    }

    const db = atdGetDatabase_();
    let target = db.getSheetByName('vj mc all');
    if (!target) target = db.insertSheet('vj mc all');

    const sourceHeaders = sourceData[0].map(value => String(value == null ? '' : value).trim());
    const header = sourceHeaders.map((value, index) => value || ('SOURCE_COLUMN_' + (index + 1)));
    const canonical = [
      { key: 'name', header: 'NAME', aliases: ['NAME', 'FULL NAME', 'EMPLOYEE NAME', 'STAFF NAME', 'ชื่อ', 'ชื่อพนักงาน', 'ชื่อ-สกุล'] },
      { key: 'stage', header: 'STGE NAME', aliases: ['STGE NAME', 'STAGE NAME', 'STAGE', 'STGE', 'NICKNAME', 'ชื่อเวที', 'ชื่อสเตจ', 'ชื่อเล่น'] },
      { key: 'team', header: 'TEAM', aliases: ['TEAM', 'TEAM NAME', 'TEAM / DEPARTMENT', 'DEPARTMENT / TEAM', 'DEPARTMENT', 'DEPT', 'GROUP', 'ทีม', 'แผนก', 'สังกัด'] },
      { key: 'role', header: 'ROLE', aliases: ['ROLE', 'POSITION', 'POSITION NAME', 'JOB TITLE', 'JOB POSITION', 'ตำแหน่ง', 'ตำแหน่งงาน', 'บทบาท'] },
      { key: 'workStart', header: 'WORK START', aliases: ['WORK START', 'START TIME', 'เวลาเข้างาน', 'เวลาเริ่มงาน'] },
      { key: 'workTime', header: 'WORK TIME', aliases: ['WORK TIME', 'SERVICE LENGTH', 'อายุงาน'] },
      { key: 'password', header: 'PASSWORD', aliases: ['PASSWORD', 'PASS', 'รหัสผ่าน'] },
      { key: 'tiktok', header: 'IDTIKTOK', aliases: ['IDTIKTOK', 'TIKTOK ID', 'TIKTOK', 'ID TIKTOK'] },
      { key: 'shift', header: 'SHIFT', aliases: ['SHIFT', 'SHIFT NAME', 'กะ'] },
      { key: 'status', header: 'STATUS', aliases: ['STATUS', 'ACCOUNT STATUS', 'สถานะบัญชี'] },
      { key: 'employment', header: 'EMPLOYMENT_STATUS', aliases: ['EMPLOYMENT_STATUS', 'EMPLOYMENT STATUS', 'WORK STATUS', 'สถานะพนักงาน'] },
      { key: 'employeeId', header: 'EMPLOYEE ID', aliases: ['EMPLOYEE ID', 'EMPLOYEE CODE', 'STAFF ID', 'รหัสพนักงาน'] }
    ];
    const outputIndexes = {};
    canonical.forEach(function(spec) {
      let index = spec.key === 'employeeId' ? atdFindRosterHeaderIndex_(header, spec.aliases) : atdFindRosterHeaderIndex_(header, [spec.header]);
      if (index < 0) { index = header.length; header.push(spec.header); }
      outputIndexes[spec.key] = index;
    });
    const sourceIndexes = {};
    canonical.forEach(function(spec) { sourceIndexes[spec.key] = atdFindRosterHeaderIndex_(sourceHeaders, spec.aliases); });
    if (sourceIndexes.name < 0 && sourceIndexes.stage < 0) return { success: false, message: 'ไฟล์ต้นฉบับไม่มีคอลัมน์ชื่อพนักงาน จึงไม่เขียนทับข้อมูลเดิม' };

    const oldData = target.getLastRow() ? target.getDataRange().getValues() : [];
    const oldHeaders = oldData.length ? oldData[0].map(value => String(value == null ? '' : value).trim()) : [];
    const oldIdx = {
      name: atdFindRosterHeaderIndex_(oldHeaders, canonical[0].aliases), stage: atdFindRosterHeaderIndex_(oldHeaders, canonical[1].aliases),
      team: atdFindRosterHeaderIndex_(oldHeaders, canonical[2].aliases), role: atdFindRosterHeaderIndex_(oldHeaders, canonical[3].aliases),
      password: atdFindRosterHeaderIndex_(oldHeaders, canonical[6].aliases), status: atdFindRosterHeaderIndex_(oldHeaders, canonical[9].aliases), employment: atdFindRosterHeaderIndex_(oldHeaders, canonical[10].aliases),
      employeeId: atdFindRosterHeaderIndex_(oldHeaders, canonical[11].aliases)
    };
    const norm = value => String(value == null ? '' : value).trim().toLocaleLowerCase();
    const retainedByIdentity = {}, retainedByStage = {};
    const identityKey = (stage, team, role) => [norm(stage), norm(team), norm(role || 'Employee')].join('|');
    for (let i = 1; i < oldData.length; i++) {
      const row = oldData[i];
      const stage = (oldIdx.stage >= 0 ? row[oldIdx.stage] : '') || (oldIdx.name >= 0 ? row[oldIdx.name] : '');
      if (!String(stage || '').trim()) continue;
      const saved = {
        stage: stage,
        team: oldIdx.team >= 0 ? row[oldIdx.team] : '',
        role: oldIdx.role >= 0 ? row[oldIdx.role] : '',
        password: oldIdx.password >= 0 ? row[oldIdx.password] : '',
        status: oldIdx.status >= 0 ? row[oldIdx.status] : 'Active',
        employment: oldIdx.employment >= 0 ? row[oldIdx.employment] : 'Active',
        employeeId: oldIdx.employeeId >= 0 ? row[oldIdx.employeeId] : ''
      };
      const savedKey = identityKey(stage, saved.team, saved.role);
      if (Object.prototype.hasOwnProperty.call(retainedByIdentity, savedKey)) retainedByIdentity[savedKey] = null;
      else retainedByIdentity[savedKey] = saved;
      if (!retainedByStage[norm(stage)]) retainedByStage[norm(stage)] = [];
      retainedByStage[norm(stage)].push(saved);
    }

    const output = [header];
    for (let i = 1; i < sourceData.length; i++) {
      const sourceRow = sourceData[i];
      if (sourceRow.every(value => value === '' || value == null)) continue;
      const row = sourceRow.slice();
      while (row.length < header.length) row.push('');
      const values = {};
      canonical.forEach(function(spec) { values[spec.key] = atdFirstRosterValue_(sourceRow, sourceHeaders, spec.aliases); });
      if (!values.stage) values.stage = values.name;
      if (!values.name) values.name = values.stage;

      const stageKey = norm(values.stage || values.name);
      let previous = retainedByIdentity[identityKey(values.stage || values.name, values.team, values.role)];
      if (!previous && stageKey && retainedByStage[stageKey] && retainedByStage[stageKey].length === 1) previous = retainedByStage[stageKey][0];
      if (sourceIndexes.team < 0 && previous) values.team = previous.team;
      if (sourceIndexes.role < 0 && previous && previous.role) values.role = previous.role;
      if (sourceIndexes.password < 0 && previous && previous.password !== '') values.password = previous.password;
      if (sourceIndexes.status < 0 && previous && previous.status !== '') values.status = previous.status;
      if (sourceIndexes.employment < 0 && previous && previous.employment !== '') values.employment = previous.employment;
      if (!values.employeeId && previous && previous.employeeId) values.employeeId = previous.employeeId;
      if (!values.role) values.role = 'Employee';
      if (!values.status) values.status = 'Active';
      if (!values.employment) values.employment = 'Active';
      Object.keys(outputIndexes).forEach(function(key) { row[outputIndexes[key]] = values[key] == null ? '' : values[key]; });
      output.push(row);
    }
    if (output.length < 2) return { success: false, message: 'ไม่พบแถวข้อมูล จึงไม่เขียนทับข้อมูลเดิม' };
    atdAssignEmployeeIdsToRows_(output);

    // The source roster is authoritative. Remove stale team dropdown rules before
    // writing so a newly added source team cannot make setValues fail (for example C69).
    const teamColumn = outputIndexes.team + 1;
    const rowsToPrepare = Math.max(target.getLastRow(), output.length);
    if (rowsToPrepare > 1) target.getRange(2, teamColumn, rowsToPrepare - 1, 1).clearDataValidations();
    target.clearContents();
    target.getRange(1, 1, output.length, header.length).setValues(output);
    try {
      const sourceIdIndex = sourceIndexes.employeeId >= 0 ? sourceIndexes.employeeId : sourceHeaders.length;
      if (sourceIndexes.employeeId < 0) sourceSheet.getRange(1, sourceIdIndex + 1).setValue('EMPLOYEE ID');
      let outRow = 1;
      for (let sourceRow = 1; sourceRow < sourceData.length; sourceRow++) {
        if (sourceData[sourceRow].every(value => value === '' || value == null)) continue;
        outRow++;
        const id = output[outRow - 1][outputIndexes.employeeId];
        if (id && String(sourceData[sourceRow][sourceIdIndex] || '') !== String(id)) sourceSheet.getRange(sourceRow + 1, sourceIdIndex + 1).setValue(id);
      }
    } catch (sourceIdError) { console.warn('Could not write employee IDs back to source roster: ' + sourceIdError); }
    const legacyTeams = oldData.length > 1 && oldIdx.team >= 0 ? oldData.slice(1).map(row => row[oldIdx.team]) : [];
    const legacyPositions = oldData.length > 1 && oldIdx.role >= 0 ? oldData.slice(1).map(row => row[oldIdx.role]) : [];
    const masters = atdSyncTeamPositionMasters_(db, legacyTeams, legacyPositions);
    const teamSheet = db.getSheetByName('Teams');
    const currentTeams = teamSheet && teamSheet.getLastRow() > 1
      ? teamSheet.getRange(2, 1, teamSheet.getLastRow() - 1, 1).getDisplayValues().flat().map(value => String(value || '').trim()).filter(Boolean)
      : [];
    // Rebuild the dropdown from the refreshed master list, so it accepts all
    // teams now present in the roster and stays useful for direct sheet edits.
    if (currentTeams.length && currentTeams.length <= 500 && output.length > 1) {
      const teamRule = SpreadsheetApp.newDataValidation().requireValueInList(currentTeams, true).setAllowInvalid(false).build();
      target.getRange(2, teamColumn, output.length - 1, 1).setDataValidation(teamRule);
    }
    CacheService.getScriptCache().remove('EMPLOYEE_LOGIN_NAME_OPTIONS_V2');
    return { success: true, message: 'ซิงค์ข้อมูลพนักงานครบทุกคอลัมน์และเตรียม master ทีม/ตำแหน่งเรียบร้อยแล้ว', count: output.length - 1, teams: masters.teams, positions: masters.positions };
  } catch (e) {
    return { success: false, message: 'ซิงค์ข้อมูลจากไฟล์ต้นฉบับไม่สำเร็จ: ' + e.toString() };
  } finally {
    lock.releaseLock();
  }
}

function atdSyncTeamPositionMasters_(ss, legacyTeams, legacyPositions, replacePositions, requestedPositions) {
  const roster = ss.getSheetByName('vj mc all');
  if (!roster || roster.getLastRow() < 1) return { teams: 0, positions: 0 };
  const data = roster.getDataRange().getValues();
  const headers = data[0].map(value => String(value == null ? '' : value).trim());
  const teamIdx = atdFindRosterHeaderIndex_(headers, ['TEAM', 'DEPT', 'DEPARTMENT', 'ทีม', 'แผนก', 'สังกัด']);
  const roleIdx = atdFindRosterHeaderIndex_(headers, ['ROLE', 'POSITION', 'JOB TITLE', 'ตำแหน่ง', 'บทบาท']);
  const teamCounts = {}, teamNames = {}, positionCounts = {}, positionNames = {};
  const addCountedName_ = function(counts, names, value, increment) {
    const label = String(value || '').trim();
    if (!label || label === '-') return;
    const key = label.toLocaleLowerCase();
    if (!names[key]) names[key] = label;
    counts[key] = (counts[key] || 0) + (increment || 0);
  };
  for (let i = 1; i < data.length; i++) {
    const team = teamIdx >= 0 ? String(data[i][teamIdx] || '').trim() : '';
    const role = roleIdx >= 0 ? String(data[i][roleIdx] || '').trim() : '';
    addCountedName_(teamCounts, teamNames, team, 1);
    addCountedName_(positionCounts, positionNames, role, 1);
  }
  const teamSheet = ss.getSheetByName('Teams') || ss.insertSheet('Teams');
  const oldTeams = teamSheet.getLastRow() > 1 ? teamSheet.getRange(2, 1, teamSheet.getLastRow() - 1, 1).getValues().flat() : [];
  const shiftSheet = ss.getSheetByName('Shift_Settings');
  const shiftTeams = shiftSheet && shiftSheet.getLastRow() > 1 ? shiftSheet.getRange(2, 1, shiftSheet.getLastRow() - 1, 1).getValues().flat() : [];
  (legacyTeams || []).concat(oldTeams, shiftTeams).forEach(value => { const name = String(value || '').trim(); if (name && name.toUpperCase() !== 'DEFAULT') addCountedName_(teamCounts, teamNames, name, 0); });
  const syncedAt = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
  const teamRows = Object.keys(teamNames).sort((a, b) => teamNames[a].localeCompare(teamNames[b])).map(key => [teamNames[key], teamCounts[key], syncedAt]);
  teamSheet.clearContents();
  teamSheet.getRange(1, 1, 1, 3).setValues([['TEAM', 'EMPLOYEE_COUNT', 'SYNCED_AT']]);
  if (teamRows.length) teamSheet.getRange(2, 1, teamRows.length, 3).setValues(teamRows);

  let positionSheet = ss.getSheetByName('Positions');
  const oldPositions = !replacePositions && positionSheet && positionSheet.getLastRow() > 1 ? positionSheet.getRange(2, 1, positionSheet.getLastRow() - 1, 1).getValues().flat() : [];
  let savedPositions = [];
  (requestedPositions || []).forEach(value => addCountedName_(positionCounts, positionNames, value, 0));
  if (!replacePositions) {
    try { savedPositions = JSON.parse(PropertiesService.getScriptProperties().getProperty('MASTER_POSITIONS') || '[]'); } catch (e) {}
    (legacyPositions || []).concat(oldPositions, savedPositions).forEach(value => addCountedName_(positionCounts, positionNames, value, 0));
  }
  const positionRows = Object.keys(positionNames).sort((a, b) => positionNames[a].localeCompare(positionNames[b])).map(key => [positionNames[key], positionCounts[key], syncedAt]);
  if (!positionSheet) positionSheet = ss.insertSheet('Positions');
  positionSheet.clearContents();
  positionSheet.getRange(1, 1, 1, 3).setValues([['POSITION', 'EMPLOYEE_COUNT', 'SYNCED_AT']]);
  if (positionRows.length) positionSheet.getRange(2, 1, positionRows.length, 3).setValues(positionRows);
  const positionList = Object.keys(positionNames).map(key => positionNames[key]).sort((a, b) => a.localeCompare(b));
  const positionJson = JSON.stringify(positionList);
  const properties = PropertiesService.getScriptProperties();
  if (positionJson.length <= 8000) properties.setProperty('MASTER_POSITIONS', positionJson);
  else properties.deleteProperty('MASTER_POSITIONS');

  let shift = ss.getSheetByName('Shift_Settings');
  if (!shift) {
    shift = ss.insertSheet('Shift_Settings');
    shift.getRange(1, 1, 1, 5).setValues([['TEAM', 'WORK_START', 'WORK_END', 'LATE_THRESHOLD', 'Note']]);
    shift.appendRow(['DEFAULT', '08:30:00', '17:30:00', '08:45:00', 'เวลามาตรฐาน']);
  }
  const shiftData = shift.getDataRange().getValues();
  const known = {};
  for (let i = 1; i < shiftData.length; i++) { const name = String(shiftData[i][0] || '').trim().toUpperCase(); if (name) known[name] = true; }
  Object.keys(teamNames).forEach(function(key) {
    const team = teamNames[key];
    if (!known[team.toUpperCase()]) shift.appendRow([team, '08:30:00', '17:30:00', '08:45:00', 'ซิงค์อัตโนมัติจากทะเบียนทีม']);
  });
  return { teams: Object.keys(teamNames).length, positions: Object.keys(positionNames).length };
}

// Install once from the Apps Script editor while signed in as the script owner.
function atdInstallSourceRosterSyncTriggers_() {
  const sourceSs = SpreadsheetApp.openById(ATD_SOURCE_SPREADSHEET_ID);
  const existing = ScriptApp.getProjectTriggers();
  existing.forEach(trigger => {
    const handler = trigger.getHandlerFunction();
    if (['sourceRosterChanged', 'scheduledSourceRosterSync', 'atdSourceRosterChanged_', 'atdScheduledSourceRosterSync_'].includes(handler)) ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger('atdSourceRosterChanged_').forSpreadsheet(sourceSs).onEdit().create();
  ScriptApp.newTrigger('atdSourceRosterChanged_').forSpreadsheet(sourceSs).onChange().create();
  ScriptApp.newTrigger('atdScheduledSourceRosterSync_').timeBased().everyMinutes(15).create();
  return { success: true, message: 'ติดตั้งระบบซิงค์อัตโนมัติเมื่อไฟล์ต้นฉบับเปลี่ยน และตรวจซ้ำทุก 15 นาที' };
}

function atdSourceRosterChanged_(e) { return atdSyncEmployeeRosterFromSource_(); }
function atdScheduledSourceRosterSync_() { return atdSyncEmployeeRosterFromSource_(); }

function atdSyncSourceRosterNow_(currentUser) {
  if (!atdIsAuthorizedUser_(currentUser, 'Admin')) return { success: false, message: 'ไม่มีสิทธิ์ดำเนินการนี้' };
  const result = atdSyncEmployeeRosterFromSource_();
  if (result.success) {
    const authUser = atdIsAuthorizedUser_(currentUser, 'Admin');
    atdLogSystemAction_('Admin', authUser.username, 'SYNC_SOURCE_ROSTER', '-', result.message + ' (' + result.count + ' รายการ)');
  }
  return result;
}

/**
 * 1. ฟังก์ชันสร้างฐานข้อมูลใหม่ (Initial Setup)
 */
function atdCreateNewSpreadsheetDatabase_() {
  try {
    const sourceSs = SpreadsheetApp.openById(ATD_SOURCE_SPREADSHEET_ID);
    const sourceSheet = sourceSs.getSheetByName('vj mc all') || sourceSs.getSheets()[0];
    const sourceData = sourceSheet.getDataRange().getValues();

    const newSs = SpreadsheetApp.create('Attendance_System_Database_ACE_Work');
    const newSsId = newSs.getId();
    
    PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', newSsId);

    // 1. vj mc all
    let sheet1 = newSs.getActiveSheet();
    sheet1.setName('vj mc all');
    if (sourceData.length > 0) {
      sheet1.getRange(1, 1, sourceData.length, sourceData[0].length).setValues(sourceData);
      atdEnsureColumnHeader_(sheet1, 'STATUS', 'Active');
      atdEnsureColumnHeader_(sheet1, 'EMPLOYMENT_STATUS', 'Active');
      atdEnsureColumnHeader_(sheet1, 'ROLE', 'Employee');
    } else {
      sheet1.appendRow(['Name', 'STGE NAME', 'TEAM', 'ROLE', 'WORK START', 'WORK TIME', 'PASSWORD', 'IDTIKTOK', 'Shift', 'STATUS', 'EMPLOYMENT_STATUS']);
    }

    // 2. Admin_Users
    let sheet2 = newSs.insertSheet('Admin_Users');
    sheet2.appendRow(['Username', 'Password', 'Name', 'Role', 'CreatedAt', 'IDTIKTOK']);
    const initialAdminPassword = Utilities.getUuid().replace(/-/g, '').substring(0, 8);
    sheet2.appendRow(['admin', initialAdminPassword, 'ผู้ดูแลระบบสูงสุด ACE - Work', 'Super Admin', new Date(), 'acework']);

    // 3. Attendance_Logs
    let sheet3 = newSs.insertSheet('Attendance_Logs');
    sheet3.appendRow(['LogID', 'Name', 'Date', 'TimeIn', 'TimeOut', 'WorkHours', 'Status', 'IPAddress', 'ImportedBy', 'ImportedAt', 'Dept']);

    // 4. System_Logs
    let sheet4 = newSs.insertSheet('System_Logs');
    sheet4.appendRow(['LogID', 'Timestamp', 'UserType', 'Username_Name', 'Action', 'IPAddress', 'Details']);

    // 5. Shift_Settings
    let sheet5 = newSs.insertSheet('Shift_Settings');
    sheet5.appendRow(['TEAM', 'WORK_START', 'WORK_END', 'LATE_THRESHOLD', 'Note']);
    sheet5.appendRow(['DEFAULT', '08:30:00', '17:30:00', '08:45:00', 'เวลามาตรฐาน']);

    // 6. Monthly_Summaries
    let sheet6 = newSs.insertSheet('Monthly_Summaries');
    sheet6.appendRow(['SummaryID', 'YearMonth', 'Name', 'Team', 'TotalDays', 'NormalDays', 'LateDays', 'TotalHours', 'ConsolidatedAt']);

    // 7. Overtime_Logs
    let sheet7 = newSs.insertSheet('Overtime_Logs');
    sheet7.appendRow(['OTID', 'Date', 'Name', 'Team', 'StartTime', 'EndTime', 'BreakMinutes', 'Hours', 'Reason', 'Status', 'RecordedBy', 'RecordedAt', 'Role']);

    const rosterSync = atdSyncEmployeeRosterFromSource_();
    if (!rosterSync.success) throw new Error(rosterSync.message || 'ซิงค์ข้อมูลพนักงาน/ทีม/ตำแหน่งเริ่มต้นไม่สำเร็จ');

    atdLogSystemAction_Direct_(newSs, 'System', 'Setup', 'INITIAL_SETUP', '127.0.0.1', 'สร้างฐานข้อมูล ACE - Work Attendance สำเร็จ');

    return {
      success: true,
      message: 'สร้างฐานข้อมูล ACE - Work Attendance สำเร็จ พร้อมข้อมูลพนักงาน ทีม และตำแหน่ง ' + rosterSync.count + ' รายการ',
      url: newSs.getUrl(),
      id: newSsId,
      initialAdminCredentials: { username: 'admin', password: initialAdminPassword }
    };
  } catch (error) {
    return { success: false, message: 'เกิดข้อผิดพลาดในการสร้างฐานข้อมูล: ' + error.toString() };
  }
}

/**
 * Helper: ตรวจสอบและเพิ่ม Header Column หากไม่มีอยู่
 */
function atdEnsureColumnHeader_(sheet, colName, defaultValue) {
  const data = sheet.getDataRange().getValues();
  if (data.length === 0) return 0;
  const headers = data[0].map(h => String(h).toUpperCase().trim());
  let idx = headers.indexOf(colName.toUpperCase().trim());
  
  if (idx === -1) {
    sheet.getRange(1, headers.length + 1).setValue(colName);
    idx = headers.length;
    if (data.length > 1 && defaultValue !== undefined) {
      for (let r = 2; r <= data.length; r++) {
        sheet.getRange(r, idx + 1).setValue(defaultValue);
      }
    }
  }
  return idx;
}

/**
 * Helper: ดึง Map สังกัดทีมของพนักงาน
 */
function atdGetEmployeeTeamMap_(ss) {
  const empSheet = ss.getSheetByName('vj mc all');
  const teamMap = {};
  if (!empSheet) return teamMap;

  const lastRow = empSheet.getLastRow();
  if (lastRow <= 1) return teamMap;
  // Only the first three columns (name, stage name, team) are needed here.
  const data = empSheet.getRange(1, 1, lastRow, 3).getValues();
  if (data.length <= 1) return teamMap;

  const headers = data[0].map(h => String(h).trim().toUpperCase());
  const stgeIdx = headers.indexOf('STGE NAME') !== -1 ? headers.indexOf('STGE NAME') : headers.indexOf('NAME');
  const nameIdx = headers.indexOf('NAME');
  const teamIdx = headers.indexOf('TEAM');

  for (let i = 1; i < data.length; i++) {
    const stge = String(data[i][stgeIdx] || data[i][nameIdx] || '').trim();
    const fullName = String(data[i][nameIdx] || '').trim();
    const team = String(data[i][teamIdx] || 'DEFAULT').trim();

    if (stge) teamMap[stge.toLowerCase()] = team;
    if (fullName) teamMap[fullName.toLowerCase()] = team;
  }
  return teamMap;
}

/**
 * Helper: เพิ่มหรืออัปเดตข้อมูลพนักงานในชีต
 */
function atdUpsertMemberToSheet_(sheet, memberObj) {
  atdEnsureColumnHeader_(sheet, 'STATUS', 'Active');
  atdEnsureColumnHeader_(sheet, 'EMPLOYMENT_STATUS', 'Active');
  atdEnsureColumnHeader_(sheet, 'ROLE', 'Employee');
  
  const data = sheet.getDataRange().getValues();
  if (data.length === 0) return 'error';

  const headers = data[0].map(h => String(h).trim().toUpperCase());
  const idx = {
    name: headers.indexOf('NAME') !== -1 ? headers.indexOf('NAME') : 0,
    stge: headers.indexOf('STGE NAME') !== -1 ? headers.indexOf('STGE NAME') : 1,
    team: headers.indexOf('TEAM') !== -1 ? headers.indexOf('TEAM') : 2,
    role: headers.indexOf('ROLE') !== -1 ? headers.indexOf('ROLE') : 3,
    workStart: headers.indexOf('WORK START') !== -1 ? headers.indexOf('WORK START') : 4,
    workTime: headers.indexOf('WORK TIME') !== -1 ? headers.indexOf('WORK TIME') : 5,
    pass: headers.indexOf('PASSWORD') !== -1 ? headers.indexOf('PASSWORD') : 6,
    tiktok: headers.indexOf('IDTIKTOK') !== -1 ? headers.indexOf('IDTIKTOK') : 7,
    shift: headers.indexOf('SHIFT') !== -1 ? headers.indexOf('SHIFT') : 8,
    status: headers.indexOf('STATUS') !== -1 ? headers.indexOf('STATUS') : 9,
    empStatus: headers.indexOf('EMPLOYMENT_STATUS') !== -1 ? headers.indexOf('EMPLOYMENT_STATUS') : 10
  };

  const targetStge = String(memberObj.stgeName).trim().toLowerCase();
  if (memberObj.password && !atdIsValidPasswordLength_(memberObj.password)) throw new Error('รหัสผ่านต้องมีความยาว 5–8 ตัวอักษร');
  let foundRow = -1;

  for (let i = 1; i < data.length; i++) {
    const curStge = String(data[i][idx.stge] || data[i][idx.name]).trim().toLowerCase();
    if (curStge === targetStge) {
      foundRow = i + 1;
      break;
    }
  }

  if (foundRow !== -1) {
    if (memberObj.fullName !== undefined && idx.name !== -1) sheet.getRange(foundRow, idx.name + 1).setValue(memberObj.fullName || memberObj.stgeName);
    if (memberObj.stgeName !== undefined && idx.stge !== -1) sheet.getRange(foundRow, idx.stge + 1).setValue(memberObj.stgeName);
    if (memberObj.team !== undefined && idx.team !== -1) sheet.getRange(foundRow, idx.team + 1).setValue(memberObj.team);
    if (memberObj.role !== undefined && idx.role !== -1) sheet.getRange(foundRow, idx.role + 1).setValue(memberObj.role);
    if (memberObj.password && idx.pass !== -1) sheet.getRange(foundRow, idx.pass + 1).setValue(String(memberObj.password));
    if (memberObj.idTikTok !== undefined && idx.tiktok !== -1) sheet.getRange(foundRow, idx.tiktok + 1).setValue(memberObj.idTikTok);
    if (memberObj.status !== undefined && idx.status !== -1) sheet.getRange(foundRow, idx.status + 1).setValue(memberObj.status);
    if (memberObj.employmentStatus !== undefined && idx.empStatus !== -1) sheet.getRange(foundRow, idx.empStatus + 1).setValue(memberObj.employmentStatus);
    return 'updated';
  } else {
    if (!atdIsValidPasswordLength_(memberObj.password)) throw new Error('บัญชีพนักงานใหม่ต้องกำหนดรหัสผ่าน 5–8 ตัวอักษร');
    sheet.appendRow([
      memberObj.fullName || memberObj.stgeName,
      memberObj.stgeName,
      memberObj.team || 'DEFAULT',
      memberObj.role || 'Employee',
      '08:30:00',
      '8.0',
      String(memberObj.password),
      memberObj.idTikTok || '',
      'กะปกติ',
      memberObj.status || 'Active',
      memberObj.employmentStatus || 'Active'
    ]);
    return 'added';
  }
}

/**
 * 2. ดึงรายชื่อ Stage Name พนักงาน (เฉพาะผู้ที่ยังทำงานอยู่ Active)
 */
function atdGetEmployeeList_(currentUser) {
  try {
    if (!atdIsAuthorizedUser_(currentUser, 'Admin')) return [];
    const ss = atdGetDatabase_();
    const sheet = ss.getSheetByName('vj mc all');
    if (!sheet) return [];
    atdEnsureEmployeeIds_(sheet);
    atdEnsureColumnHeader_(sheet, 'EMPLOYMENT_STATUS', 'Active');
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return [];

    const headers = data[0].map(h => String(h).trim().toUpperCase());
    let stgeIdx = headers.indexOf('STGE NAME');
    if (stgeIdx === -1) stgeIdx = headers.indexOf('NAME');
    let empStatusIdx = headers.indexOf('EMPLOYMENT_STATUS');
    
    if (stgeIdx === -1) return [];

    const list = [];
    for (let i = 1; i < data.length; i++) {
      const name = String(data[i][stgeIdx]).trim();
      const empStatus = empStatusIdx !== -1 && data[i][empStatusIdx] ? String(data[i][empStatusIdx]).trim() : 'Active';
      
      if (name && empStatus === 'Active' && !list.includes(name)) {
        list.push(name);
      }
    }
    return list.sort();
  } catch (e) {
    return [];
  }
}

/** Public login helper: expose active Stage Name, team and position only; never credentials. */
function atdGetEmployeeLoginNameOptions_() {
  const cache = CacheService.getScriptCache();
  const cacheKey = 'EMPLOYEE_LOGIN_NAME_OPTIONS_V2';
  try {
    const cached = cache.get(cacheKey);
    if (cached) return JSON.parse(cached);

    const sheet = atdGetDatabase_().getSheetByName('vj mc all');
    if (!sheet) return [];
    atdEnsureEmployeeIds_(sheet);
    const data = sheet.getDataRange().getDisplayValues();
    if (data.length <= 1) return [];
    const headers = data[0].map(function(value) { return String(value).trim().toUpperCase(); });
    let nameIdx = headers.indexOf('STGE NAME');
    if (nameIdx < 0) nameIdx = headers.indexOf('NAME');
    const teamIdx = headers.indexOf('TEAM');
    let positionIdx = headers.indexOf('ROLE');
    if (positionIdx < 0) positionIdx = headers.indexOf('POSITION');
    const statusIdx = headers.indexOf('EMPLOYMENT_STATUS');
    if (nameIdx < 0) return [];

    const unique = {};
    const options = [];
    for (let i = 1; i < data.length; i++) {
      const name = String(data[i][nameIdx] || '').trim();
      const status = statusIdx >= 0 && String(data[i][statusIdx] || '').trim()
        ? String(data[i][statusIdx]).trim() : 'Active';
      const team = teamIdx >= 0 ? String(data[i][teamIdx] || '').trim() : '';
      const position = positionIdx >= 0 ? String(data[i][positionIdx] || '').trim() : '';
      const key = [name, team, position].join('|').toLocaleLowerCase();
      if (name && status === 'Active' && !unique[key]) {
        unique[key] = true;
        options.push({ stageName: name, team: team, position: position });
      }
    }
    options.sort(function(a, b) {
      return a.stageName.localeCompare(b.stageName) || a.team.localeCompare(b.team) || a.position.localeCompare(b.position);
    });
    cache.put(cacheKey, JSON.stringify(options), 300);
    return options;
  } catch (error) {
    return [];
  }
}

/**
 * 3. เข้าสู่ระบบพนักงาน
 */
function atdGetEmployeeNameCandidates_(currentUser) {
  try {
    if (!atdIsAuthorizedUser_(currentUser, 'Admin')) return [];
    atdSyncEmployeeRosterFromSource_();
    const ss = atdGetDatabase_();
    const sheet = ss.getSheetByName('vj mc all');
    if (!sheet) return [];
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return [];
    const headers = data[0].map(function(value) { return String(value).trim().toUpperCase(); });
    const nameIdx = headers.indexOf('NAME');
    let stgeIdx = headers.indexOf('STGE NAME');
    if (stgeIdx === -1) stgeIdx = nameIdx;
    const teamIdx = headers.indexOf('TEAM');
    const roleIdx = headers.indexOf('ROLE');
    const statusIdx = headers.indexOf('EMPLOYMENT_STATUS');
    const results = [];
    const seen = {};
    for (let i = 1; i < data.length; i++) {
      const status = statusIdx >= 0 && data[i][statusIdx] ? String(data[i][statusIdx]).trim() : 'Active';
      if (status !== 'Active') continue;
      const canonical = String(data[i][stgeIdx] || (nameIdx >= 0 ? data[i][nameIdx] : '') || '').trim();
      if (!canonical) continue;
      const fullName = nameIdx >= 0 ? String(data[i][nameIdx] || '').trim() : '';
      const team = teamIdx >= 0 ? String(data[i][teamIdx] || '').trim() : '';
      const role = roleIdx >= 0 ? String(data[i][roleIdx] || '').trim() : '';
      const key = [canonical, fullName, team, role].join('|').toLowerCase();
      if (seen[key]) continue;
      seen[key] = true;
      const aliases = [canonical, fullName].filter(function(value, index, array) { return value && array.indexOf(value) === index; });
      results.push({ canonical: canonical, fullName: fullName, aliases: aliases, team: team, role: role });
    }
    return results;
  } catch (e) {
    return [];
  }
}
function atdCheckLoginAttempt_(loginType, account, clientIp) {
  const cache = CacheService.getScriptCache();
  const normalize = function(value) { return String(value || '').trim().toLowerCase().slice(0, 120); };
  const key = 'LOGIN_FAIL_' + Utilities.base64EncodeWebSafe(loginType + '|' + normalize(account)).slice(0, 120);
  const attempts = Number(cache.get(key) || 0);
  if (attempts >= 10) return { allowed: false };
  return { allowed: true, key: key, attempts: attempts };
}

function atdRecordLoginFailure_(attempt) {
  if (attempt && attempt.key) CacheService.getScriptCache().put(attempt.key, String(attempt.attempts + 1), 600);
}

function atdMigrateEmployeePasswordToSource_(stgeName, storedPassword) {
  try {
    if (!ATD_SOURCE_SPREADSHEET_ID) return;
    const sourceSs = SpreadsheetApp.openById(ATD_SOURCE_SPREADSHEET_ID);
    const sourceSheet = sourceSs.getSheetByName('vj mc all') || sourceSs.getSheets()[0];
    const data = sourceSheet.getDataRange().getValues();
    if (data.length <= 1) return;
    const headers = data[0].map(function(value) { return String(value).trim().toUpperCase(); });
    const passwordColumn = headers.indexOf('PASSWORD');
    let stgeColumn = headers.indexOf('STGE NAME');
    if (stgeColumn < 0) stgeColumn = headers.indexOf('NAME');
    if (passwordColumn < 0 || stgeColumn < 0) return;
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][stgeColumn] || '').trim().toLowerCase() === String(stgeName).trim().toLowerCase()) {
        sourceSheet.getRange(i + 1, passwordColumn + 1).setValue(storedPassword);
        return;
      }
    }
  } catch (e) {}
}



/**
 * 5. ดึงข้อมูลบันทึกเวลาพร้อมระบบกรองข้อมูลแบบยืดหยุ่น (Multi-Criteria Filter)
 */
function atdGetAllAttendanceLogs_(filterOptions, currentUser) {
  try {
    if (!atdIsAuthorizedUser_(currentUser, 'Admin')) return [];
    const ss = atdGetDatabase_();
    const sheet = ss.getSheetByName('Attendance_Logs');
    if (!sheet || sheet.getLastRow() <= 1) return [];
    const lastRow = sheet.getLastRow();
    const lastCol = Math.min(Math.max(sheet.getLastColumn(), 10), 11);
    const data = sheet.getRange(1, 1, lastRow, lastCol).getValues();
    if (data.length <= 1) return [];

    const empTeamMap = atdGetEmployeeTeamMap_(ss);
    const logs = [];

    for (let i = 1; i < data.length; i++) {
      const dateStr = atdFormatDateString_(data[i][2]);
      const empName = String(data[i][1]).trim();
      // Attendance log team is the source of truth when names collide across teams.
      const loggedTeam = data[i].length > 10 ? String(data[i][10] || '').trim() : '';
      const empTeam = loggedTeam || empTeamMap[empName.toLowerCase()] || 'DEFAULT';
      const status = String(data[i][6]).trim();

      const logItem = {
        logId: data[i][0],
        name: empName,
        team: empTeam,
        date: dateStr,
        timeIn: atdFormatDateOrTime_(data[i][3]),
        timeOut: atdFormatDateOrTime_(data[i][4]),
        workHours: data[i][5],
        status: status,
        ipAddress: data[i][7],
        importedBy: data[i][8],
        importedAt: atdFormatDateString_(data[i][9])
      };

      let match = true;
      if (filterOptions) {
        if (filterOptions.searchName && !logItem.name.toLowerCase().includes(filterOptions.searchName.toLowerCase())) {
          match = false;
        }
        if (filterOptions.month && !dateStr.startsWith(filterOptions.month)) {
          match = false;
        }
        if (filterOptions.team && filterOptions.team !== 'ALL' && empTeam.toUpperCase() !== filterOptions.team.toUpperCase()) {
          match = false;
        }
        if (filterOptions.status && filterOptions.status !== 'ALL' && status !== filterOptions.status) {
          match = false;
        }
      }

      if (match) logs.push(logItem);
    }

    return logs.reverse();
  } catch (e) {
    return [];
  }
}

/**
 * 6. ดึงข้อมูลสรุปครอบคลุม 3 มิติ (รายเดือน / รายทีม / รายคน)
 */
function atdGetComprehensiveSummaries_(filterOptions, currentUser) {
  try {
    if (!atdIsAuthorizedUser_(currentUser, 'Admin')) return { success: false, message: 'ไม่มีสิทธิ์เข้าถึงข้อมูล' };
    const ss = atdGetDatabase_();
    const logSheet = ss.getSheetByName('Attendance_Logs');
    const lastRow = logSheet ? logSheet.getLastRow() : 0;
    const lastCol = logSheet ? Math.min(Math.max(logSheet.getLastColumn(), 10), 11) : 0;
    const logData = lastRow > 0 ? logSheet.getRange(1, 1, lastRow, lastCol).getValues() : [];
    const empTeamMap = atdGetEmployeeTeamMap_(ss);

    const monthlyMap = {};
    const teamMap = {};
    const individualMap = {};

    for (let i = 1; i < logData.length; i++) {
      const dateStr = atdFormatDateString_(logData[i][2]);
      if (!dateStr || dateStr === '-') continue;

      const dateParts = dateStr.split('-');
      if (dateParts.length < 2) continue;

      const yearMonth = dateParts[0] + '-' + dateParts[1];
      const empName = String(logData[i][1]).trim();
      // Use the team recorded on the log so identical names in different teams stay distinct.
      const loggedTeam = logData[i].length > 10 ? String(logData[i][10] || '').trim() : '';
      const empTeam = loggedTeam || empTeamMap[empName.toLowerCase()] || 'DEFAULT';
      const status = String(logData[i][6]).trim();
      const hours = parseFloat(logData[i][5]) || 0;

      // Filter Logic
      if (filterOptions) {
        if (filterOptions.month && yearMonth !== filterOptions.month) continue;
        if (filterOptions.team && filterOptions.team !== 'ALL' && empTeam.toUpperCase() !== filterOptions.team.toUpperCase()) continue;
        if (filterOptions.searchName && !empName.toLowerCase().includes(filterOptions.searchName.toLowerCase())) continue;
        if (filterOptions.status && filterOptions.status !== 'ALL' && status !== filterOptions.status) continue;
      }

      // 1. Monthly Summary Data
      const mKey = yearMonth + '_' + empName + '_' + empTeam;
      if (!monthlyMap[mKey]) {
        monthlyMap[mKey] = { yearMonth: yearMonth, name: empName, team: empTeam, totalDays: 0, normalDays: 0, lateDays: 0, totalHours: 0 };
      }
      monthlyMap[mKey].totalDays++;
      if (status === 'สาย') monthlyMap[mKey].lateDays++;
      else monthlyMap[mKey].normalDays++;
      monthlyMap[mKey].totalHours += hours;

      // 2. Team Summary Data
      if (!teamMap[empTeam]) {
        teamMap[empTeam] = { team: empTeam, membersSet: new Set(), totalDays: 0, normalDays: 0, lateDays: 0, totalHours: 0 };
      }
      teamMap[empTeam].membersSet.add(empName);
      teamMap[empTeam].totalDays++;
      if (status === 'สาย') teamMap[empTeam].lateDays++;
      else teamMap[empTeam].normalDays++;
      teamMap[empTeam].totalHours += hours;

      // 3. Individual Summary Data
      const individualKey = empName.toLowerCase() + '_' + empTeam.toLowerCase();
      if (!individualMap[individualKey]) {
        individualMap[individualKey] = { name: empName, team: empTeam, totalDays: 0, normalDays: 0, lateDays: 0, totalHours: 0 };
      }
      individualMap[individualKey].totalDays++;
      if (status === 'สาย') individualMap[individualKey].lateDays++;
      else individualMap[individualKey].normalDays++;
      individualMap[individualKey].totalHours += hours;
    }

    const monthlyList = Object.keys(monthlyMap).map(k => ({
      summaryId: 'SUM-' + k,
      yearMonth: monthlyMap[k].yearMonth,
      name: monthlyMap[k].name,
      team: monthlyMap[k].team,
      totalDays: monthlyMap[k].totalDays,
      normalDays: monthlyMap[k].normalDays,
      lateDays: monthlyMap[k].lateDays,
      totalHours: monthlyMap[k].totalHours.toFixed(1)
    }));

    const teamList = Object.keys(teamMap).map(t => {
      const item = teamMap[t];
      const onTimeRate = item.totalDays > 0 ? ((item.normalDays / item.totalDays) * 100).toFixed(1) : '0.0';
      return {
        team: item.team,
        totalMembers: item.membersSet.size,
        totalDays: item.totalDays,
        normalDays: item.normalDays,
        lateDays: item.lateDays,
        totalHours: item.totalHours.toFixed(1),
        onTimeRate: onTimeRate
      };
    });

    const individualList = Object.keys(individualMap).map(n => {
      const item = individualMap[n];
      const onTimeRate = item.totalDays > 0 ? ((item.normalDays / item.totalDays) * 100).toFixed(1) : '0.0';
      return {
        name: item.name,
        team: item.team,
        totalDays: item.totalDays,
        normalDays: item.normalDays,
        lateDays: item.lateDays,
        totalHours: item.totalHours.toFixed(1),
        onTimeRate: onTimeRate
      };
    });

    return {
      success: true,
      monthly: monthlyList,
      teams: teamList,
      individuals: individualList
    };
  } catch (e) {
    return { success: false, message: e.toString() };
  }
}

/**
 * 7. ดึงข้อมูลกราฟวิเคราะห์สถิตีย้อนหลัง
 */
function atdGetHistoricalAnalyticsData_(targetYear, targetTeam, currentUser) {
  try {
    if (!atdIsAuthorizedUser_(currentUser, 'Admin')) return { success: false, message: 'ไม่มีสิทธิ์เข้าถึงข้อมูล' };
    const ss = atdGetDatabase_();
    const empTeamMap = atdGetEmployeeTeamMap_(ss);
    const logSheet = ss.getSheetByName('Attendance_Logs');
    const lastRow = logSheet ? logSheet.getLastRow() : 0;
    const lastCol = logSheet ? Math.min(Math.max(logSheet.getLastColumn(), 10), 11) : 0;
    const logData = lastRow > 0 ? logSheet.getRange(1, 1, lastRow, lastCol).getValues() : [];

    const monthlyTrend = Array(12).fill(0).map(() => ({ normal: 0, late: 0, totalHours: 0 }));
    const teamStatsMap = {};
    const empLateCountMap = {};

    let totalLogs = 0;
    let totalNormal = 0;
    let totalLate = 0;
    let totalHoursSum = 0;

    for (let i = 1; i < logData.length; i++) {
      const dateStr = atdFormatDateString_(logData[i][2]);
      if (!dateStr || dateStr === '-') continue;

      const dateParts = dateStr.split('-');
      if (dateParts.length < 3) continue;

      const year = dateParts[0];
      const month = parseInt(dateParts[1], 10) - 1;
      const empName = String(logData[i][1]).trim();
      const empTeam = empTeamMap[empName.toLowerCase()] || 'DEFAULT';
      const status = String(logData[i][6]).trim();
      const hours = parseFloat(logData[i][5]) || 0;

      if (targetYear && year !== String(targetYear)) continue;
      if (targetTeam && targetTeam !== 'ALL' && empTeam.toUpperCase() !== String(targetTeam).toUpperCase()) continue;

      totalLogs++;
      totalHoursSum += hours;

      if (status === 'สาย') {
        totalLate++;
        monthlyTrend[month].late++;
        empLateCountMap[empName] = (empLateCountMap[empName] || 0) + 1;
      } else {
        totalNormal++;
        monthlyTrend[month].normal++;
      }
      monthlyTrend[month].totalHours += hours;

      if (!teamStatsMap[empTeam]) {
        teamStatsMap[empTeam] = { normal: 0, late: 0, totalHours: 0 };
      }
      if (status === 'สาย') teamStatsMap[empTeam].late++;
      else teamStatsMap[empTeam].normal++;
      teamStatsMap[empTeam].totalHours += hours;
    }

    const topLateEmployees = Object.keys(empLateCountMap)
      .map(name => ({ name: name, lateCount: empLateCountMap[name] }))
      .sort((a, b) => b.lateCount - a.lateCount)
      .slice(0, 5);

    const onTimeRate = totalLogs > 0 ? ((totalNormal / totalLogs) * 100).toFixed(1) : 0;
    const avgWorkHours = totalLogs > 0 ? (totalHoursSum / totalLogs).toFixed(1) : 0;

    return {
      success: true,
      kpi: {
        totalLogs: totalLogs,
        onTimeRate: onTimeRate,
        totalLate: totalLate,
        avgWorkHours: avgWorkHours
      },
      monthlyTrend: monthlyTrend,
      teamStats: teamStatsMap,
      topLateEmployees: topLateEmployees
    };
  } catch (e) {
    return { success: false, message: 'เกิดข้อผิดพลาดในการโหลดวิเคราะห์ข้อมูล: ' + e.toString() };
  }
}

/**
 * 8. ดึงข้อมูลโปรไฟล์พนักงานแบบรายละเอียด
 */
function atdGetMemberProfileDetails_(stgeName, currentUser) {
  try {
    if (!atdIsAuthorizedUser_(currentUser, 'Admin')) return { success: false, message: 'ไม่มีสิทธิ์เข้าถึงข้อมูล' };
    const ss = atdGetDatabase_();
    const empSheet = ss.getSheetByName('vj mc all');
    atdEnsureColumnHeader_(empSheet, 'EMPLOYMENT_STATUS', 'Active');
    atdEnsureColumnHeader_(empSheet, 'ROLE', 'Employee');
    
    const empData = empSheet.getDataRange().getValues();
    const headers = empData[0].map(h => String(h).trim().toUpperCase());

    const idx = {
      name: headers.indexOf('NAME'),
      stge: headers.indexOf('STGE NAME') !== -1 ? headers.indexOf('STGE NAME') : headers.indexOf('NAME'),
      team: headers.indexOf('TEAM'),
      role: headers.indexOf('ROLE'),
      workStart: headers.indexOf('WORK START'),
      password: headers.indexOf('PASSWORD'),
      tiktok: headers.indexOf('IDTIKTOK'),
      status: headers.indexOf('STATUS'),
      empStatus: headers.indexOf('EMPLOYMENT_STATUS')
    };

    let member = null;
    for (let i = 1; i < empData.length; i++) {
      const curStge = String(empData[i][idx.stge] || empData[i][idx.name]).trim();
      if (curStge.toLowerCase() === String(stgeName).trim().toLowerCase()) {
        const teamName = empData[i][idx.team] ? String(empData[i][idx.team]).trim() : 'DEFAULT';
        const shiftConfig = atdGetTeamShiftConfig_(ss, teamName);

        member = {
          fullName: empData[i][idx.name] || curStge,
          stgeName: curStge,
          team: teamName,
          role: idx.role !== -1 && empData[i][idx.role] ? String(empData[i][idx.role]).trim() : 'Employee',
          workStart: shiftConfig.workStart || atdFormatDateOrTime_(empData[i][idx.workStart]) || '08:30:00',
          workEnd: shiftConfig.workEnd || '17:30:00',
          lateThreshold: shiftConfig.lateThreshold || '08:45:00',
          idTikTok: empData[i][idx.tiktok] || '',
          status: idx.status !== -1 && empData[i][idx.status] ? empData[i][idx.status] : 'Active',
          employmentStatus: idx.empStatus !== -1 && empData[i][idx.empStatus] ? empData[i][idx.empStatus] : 'Active'
        };
        break;
      }
    }

    if (!member) return { success: false, message: 'ไม่พบข้อมูลพนักงาน' };

    const logs = atdGetEmployeeAttendance_(member.fullName, member.stgeName, null, currentUser);
    let totalDays = logs.length;
    let normalDays = 0;
    let lateDays = 0;
    let totalHours = 0;

    logs.forEach(function(l) {
      if (l.status === 'สาย') lateDays++;
      else normalDays++;
      totalHours += parseFloat(l.workHours) || 0;
    });

    return {
      success: true,
      member: member,
      stats: {
        totalDays: totalDays,
        normalDays: normalDays,
        lateDays: lateDays,
        totalHours: totalHours.toFixed(1)
      },
      recentLogs: logs.slice(0, 10)
    };
  } catch (e) {
    return { success: false, message: 'เกิดข้อผิดพลาด: ' + e.toString() };
  }
}

/**
 * 9. ปรับเปลี่ยนสถานะการทำงาน (Active / Resigned)
 */
function atdToggleEmploymentStatus_(stgeName, newEmpStatus, currentUser, clientIp) {
  try {
    const authUser = atdIsAuthorizedUser_(currentUser, 'Admin');
    if (!authUser) return { success: false, message: 'คุณไม่มีสิทธิ์ดำเนินการนี้' };
    if (!currentUser || (currentUser.role !== 'Admin' && currentUser.role !== 'Super Admin')) {
      return { success: false, message: 'คุณไม่มีสิทธิ์ดำเนินการนี้' };
    }

    const memberObj = { stgeName: stgeName, employmentStatus: newEmpStatus };

    const ss = atdGetDatabase_();
    const curSheet = ss.getSheetByName('vj mc all');
    atdUpsertMemberToSheet_(curSheet, memberObj);

    try {
      const sourceSs = SpreadsheetApp.openById(ATD_SOURCE_SPREADSHEET_ID);
      const sourceSheet = sourceSs.getSheetByName('vj mc all') || sourceSs.getSheets()[0];
      atdUpsertMemberToSheet_(sourceSheet, memberObj);
    } catch (e) {}

    const actionText = newEmpStatus === 'Active' ? 'เปิดสิทธิ์เข้าใช้งาน (ทำงานอยู่)' : 'ระงับการเข้าใช้งาน (พ้นสภาพการทำงาน)';
    atdLogSystemAction_('Admin', authUser.name, 'TOGGLE_EMPLOYMENT_STATUS', clientIp, actionText + ': ' + stgeName);
    return { 
      success: true, 
      message: 'ปรับสถานะการทำงานของ ' + stgeName + ' เป็น ' + (newEmpStatus === 'Active' ? 'ทำงานอยู่ (Active)' : 'พ้นสภาพ (Resigned)') + ' เรียบร้อยแล้ว' 
    };
  } catch (e) {
    return { success: false, message: 'เกิดข้อผิดพลาด: ' + e.toString() };
  }
}

/**
 * 9.1 ปรับเปลี่ยนสถานะบัญชี (Active / Locked)
 */
function atdToggleAccountLockStatus_(stgeName, newStatus, currentUser, clientIp) {
  try {
    const authUser = atdIsAuthorizedUser_(currentUser, 'Admin');
    if (!authUser) return { success: false, message: 'คุณไม่มีสิทธิ์ดำเนินการนี้' };
    if (!currentUser || (currentUser.role !== 'Admin' && currentUser.role !== 'Super Admin')) {
      return { success: false, message: 'คุณไม่มีสิทธิ์ดำเนินการนี้' };
    }

    const memberObj = { stgeName: stgeName, status: newStatus };

    const ss = atdGetDatabase_();
    const curSheet = ss.getSheetByName('vj mc all');
    atdUpsertMemberToSheet_(curSheet, memberObj);

    try {
      const sourceSs = SpreadsheetApp.openById(ATD_SOURCE_SPREADSHEET_ID);
      const sourceSheet = sourceSs.getSheetByName('vj mc all') || sourceSs.getSheets()[0];
      atdUpsertMemberToSheet_(sourceSheet, memberObj);
    } catch (e) {}

    const actionText = newStatus === 'Locked' ? 'ล็อกบัญชีผู้ใช้งาน' : 'ปลดล็อกบัญชีผู้ใช้งาน';
    atdLogSystemAction_('Admin', authUser.name, 'TOGGLE_ACCOUNT_LOCK', clientIp, actionText + ': ' + stgeName);
    return { 
      success: true, 
      message: 'ปรับสถานะบัญชีของ ' + stgeName + ' เป็น ' + (newStatus === 'Locked' ? 'ถูกล็อค (Locked)' : 'ปกติ (Active)') + ' เรียบร้อยแล้ว' 
    };
  } catch (e) {
    return { success: false, message: 'เกิดข้อผิดพลาด: ' + e.toString() };
  }
}

/**
 * 10. ดึงข้อมูลพนักงานทั้งหมดพร้อมตำแหน่ง (Role)
 */
/**
 * ดึงข้อมูลพนักงานอ่านจาก คอลัมน์ A-I, L, M
 */
function atdGetAllMembersWithTeams_(currentUser, skipSync) {
  try {
    if (!atdIsAuthorizedUser_(currentUser, 'Admin')) return { success: false, members: [], message: 'ไม่มีสิทธิ์ดูข้อมูลพนักงาน กรุณาเข้าสู่ระบบใหม่ด้วยบัญชีผู้ดูแล' };
    const syncResult = skipSync ? { success: true, message: '' } : atdSyncEmployeeRosterFromSource_();
    const ss = atdGetDatabase_();
    const sheet = ss.getSheetByName('vj mc all');
    if (!sheet) return { success: false, members: [], message: 'ไม่พบชีต vj mc all ในฐานข้อมูล และซิงค์ไฟล์ต้นฉบับไม่สำเร็จ: ' + (syncResult.message || 'ไม่ทราบสาเหตุ') };

    atdEnsureEmployeeIds_(sheet);
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) {
      return { success: true, members: [], syncSuccess: !!syncResult.success, message: syncResult.success ? 'ซิงค์สำเร็จแต่ไม่พบแถวพนักงานในชีตต้นฉบับ' : (syncResult.message || 'ไม่พบข้อมูลพนักงาน') };
    }

    const headers = data[0].map(h => String(h).trim().toUpperCase());
    const employeeIdIdx = headers.indexOf('EMPLOYEE ID');
    const nameIdx = headers.indexOf('NAME') !== -1 ? headers.indexOf('NAME') : 0;
    const stgeIdx = headers.indexOf('STGE NAME') !== -1 ? headers.indexOf('STGE NAME') : 1;
    const teamIdx = headers.indexOf('TEAM') !== -1 ? headers.indexOf('TEAM') : 2;
    const roleIdx = headers.indexOf('ROLE') !== -1 ? headers.indexOf('ROLE') : 3;
    const startIdx = headers.indexOf('WORK START') !== -1 ? headers.indexOf('WORK START') : 4;
    const workTimeIdx = headers.indexOf('WORK TIME') !== -1 ? headers.indexOf('WORK TIME') : 5;
    const passIdx = headers.indexOf('PASSWORD') !== -1 ? headers.indexOf('PASSWORD') : 6;
    const tiktokIdx = headers.indexOf('IDTIKTOK') !== -1 ? headers.indexOf('IDTIKTOK') : 7;
    const shiftIdx = headers.indexOf('SHIFT') !== -1 ? headers.indexOf('SHIFT') : 8;
    const statusIdx = headers.indexOf('STATUS') !== -1 ? headers.indexOf('STATUS') : 11; // Column L
    const empStatusIdx = headers.indexOf('EMPLOYMENT_STATUS') !== -1 ? headers.indexOf('EMPLOYMENT_STATUS') : 12; // Column M

    const members = [];
    for (let i = 1; i < data.length; i++) {
      const stge = data[i][stgeIdx] || data[i][nameIdx];
      if (!stge) continue;

      members.push({
        fullName: data[i][nameIdx] || stge,
        stgeName: stge,
        employeeId: employeeIdIdx >= 0 ? String(data[i][employeeIdIdx] || '') : '',
        team: data[i][teamIdx] || 'DEFAULT',
        role: roleIdx !== -1 && data[i][roleIdx] ? String(data[i][roleIdx]).trim() : 'Employee',
        workStart: startIdx !== -1 && data[i][startIdx] ? atdFormatDateString_(data[i][startIdx]) : '',
        workTime: workTimeIdx !== -1 && data[i][workTimeIdx] ? String(data[i][workTimeIdx]) : '',
        idTikTok: tiktokIdx !== -1 ? String(data[i][tiktokIdx] || '') : '',
        shift: shiftIdx !== -1 ? String(data[i][shiftIdx] || '') : '',
        status: statusIdx !== -1 && data[i][statusIdx] ? String(data[i][statusIdx]).trim() : 'Active',
        employmentStatus: empStatusIdx !== -1 && data[i][empStatusIdx] ? String(data[i][empStatusIdx]).trim() : 'Active'
      });
    }
    return { success: true, members: members, syncSuccess: !!syncResult.success, message: syncResult.success ? '' : 'แสดงข้อมูลเดิมจากฐานข้อมูล แต่ซิงค์ไฟล์ต้นฉบับไม่สำเร็จ: ' + (syncResult.message || 'ไม่ทราบสาเหตุ') };
  } catch (e) {
    return { success: false, members: [], message: 'โหลดรายชื่อพนักงานไม่สำเร็จ: ' + (e && e.message ? e.message : String(e)) };
  }
}

/**
 * บันทึกหรืออัปเดตข้อมูลพนักงานตามตำแหน่งคอลัมน์ที่กำหนดเท่านั้น:
 * Column A (1)  : Name
 * Column B (2)  : STGE NAME
 * Column C (3)  : TEAM
 * Column D (4)  : ROLE
 * Column E (5)  : WORK START
 * Column F (6)  : WORK TIME (คำนวณ Auto)
 * Column G (7)  : PASSWORD
 * Column H (8)  : IDTIKTOK
 * Column I (9)  : Shift
 * Column L (12) : STATUS
 * Column M (13) : EMPLOYMENT_STATUS
 */
function atdAddNewMemberToTeam_(memberObj, currentUser, clientIp) {
  try {
    const authUser = atdIsAuthorizedUser_(currentUser, 'Admin');
    if (!authUser) return { success: false, message: 'ไม่มีสิทธิ์ดำเนินการนี้' };
    const ss = atdGetDatabase_();
    const sheet = ss.getSheetByName('vj mc all');
    
    if (!sheet) {
      return { success: false, message: 'ไม่พบชีตข้อมูลพนักงาน (vj mc all)' };
    }

    const stgeName = memberObj.stgeName;
    if (!stgeName || String(stgeName).trim() === '') {
      return { success: false, message: 'กรุณาระบุ Stage Name (คอลัมน์ B)' };
    }
    if (memberObj.password && !atdIsValidPasswordLength_(memberObj.password)) return { success: false, message: 'รหัสผ่านต้องมีความยาว 5–8 ตัวอักษร' };

    // คำนวณจำนวนวันทำงาน Auto หากมีการส่ง WORK START มา แต่ไม่มี WORK TIME
    if (memberObj.workStart && (!memberObj.workTime || String(memberObj.workTime).trim() === '')) {
      try {
        var startDate = new Date(memberObj.workStart);
        var today = new Date();
        startDate.setHours(0, 0, 0, 0);
        today.setHours(0, 0, 0, 0);
        var diffDays = Math.floor((today - startDate) / (1000 * 60 * 60 * 24));
        memberObj.workTime = (diffDays >= 0 ? (diffDays + 1) : 0) + ' วัน';
      } catch (e) {}
    }

    atdEnsureEmployeeIds_(sheet);
    const employeeIdColumn = atdEnsureColumnHeader_(sheet, 'EMPLOYEE ID') + 1;
    const data = sheet.getDataRange().getValues();
    let rowIndex = -1;

    // ค้นหาแถวพนักงานเดิมจาก Stage Name (คอลัมน์ B) หรือ Name (คอลัมน์ A)
    for (let i = 1; i < data.length; i++) {
      const colB = String(data[i][1] || '').toLowerCase().trim();
      const colA = String(data[i][0] || '').toLowerCase().trim();
      const target = String(stgeName).toLowerCase().trim();
      if (colB === target || colA === target) {
        rowIndex = i + 1; // 1-indexed row ใน Google Sheets
        break;
      }
    }

    // หากเป็นพนักงานใหม่ เพิ่มต่อท้ายแถวล่าสุด โดยบังคับรหัสผ่านที่แข็งแรง
    if (rowIndex === -1) {
      if (!atdIsValidPasswordLength_(memberObj.password)) return { success: false, message: 'พนักงานใหม่ต้องกำหนดรหัสผ่าน 5–8 ตัวอักษร' };
      rowIndex = sheet.getLastRow() + 1;
    }

    // กำหนดดัชนีคอลัมน์แบบเจาะจง (1-indexed)
    const colMapping = {
      name: 1,              // Column A
      fullName: 1,          // Column A
      stgeName: 2,          // Column B
      team: 3,              // Column C
      role: 4,              // Column D
      workStart: 5,         // Column E
      workTime: 6,          // Column F
      password: 7,          // Column G
      idTikTok: 8,          // Column H
      shift: 9,             // Column I
      status: 12,           // Column L
      employmentStatus: 13, // Column M
      employeeId: employeeIdColumn
    };
    const oldRow = data[rowIndex - 1] || [];
    const oldEmployeeId = String(oldRow[employeeIdColumn - 1] || '').trim();
    const employeeRole = memberObj.role || oldRow[3] || 'Employee';
    let employeeId = String(memberObj.employeeId || '').trim() || oldEmployeeId;
    if (!employeeId || (employeeId === oldEmployeeId && !atdIsValidEmployeeId_(employeeId, employeeRole))) {
      employeeId = atdReserveEmployeeId_(sheet, employeeRole, memberObj.team || oldRow[2] || 'DEFAULT', rowIndex);
    } else if (!atdIsValidEmployeeId_(employeeId, employeeRole)) {
      return { success: false, message: 'รหัสพนักงานต้องอยู่ในรูปแบบ ' + atdEmployeeIdPrefix_(employeeRole) + '-ตัวเลข เช่น ' + atdEmployeeIdPrefix_(employeeRole) + '-0001' };
    }
    const duplicateEmployeeId = data.some(function(row, index) {
      return index !== rowIndex - 1 && String(row[employeeIdColumn - 1] || '').trim().toLowerCase() === employeeId.toLowerCase();
    });
    if (duplicateEmployeeId) return { success: false, message: 'รหัสพนักงานนี้ถูกใช้แล้ว กรุณาระบุรหัสอื่น' };
    memberObj.employeeId = employeeId;

    // บันทึกเฉพาะคอลัมน์ที่มีข้อมูลส่งมาเท่านั้น (หากไม่มีค่าให้ข้าม)
    Object.keys(memberObj).forEach(function(key) {
      if (colMapping[key] !== undefined && memberObj[key] !== null && String(memberObj[key]).trim() !== '') {
        sheet.getRange(rowIndex, colMapping[key]).setValue(String(memberObj[key]).trim());
      }
    });

    // อัปเดตไปยังไฟล์ Spreadsheet ต้นฉบับ (ถ้ามี)
    try {
      if (typeof ATD_SOURCE_SPREADSHEET_ID !== 'undefined' && ATD_SOURCE_SPREADSHEET_ID) {
        const sourceSs = SpreadsheetApp.openById(ATD_SOURCE_SPREADSHEET_ID);
        const sourceSheet = sourceSs.getSheetByName('vj mc all') || sourceSs.getSheets()[0];
        if (sourceSheet) {
          let srcRowIndex = -1;
          const srcData = sourceSheet.getDataRange().getValues();
          for (let s = 1; s < srcData.length; s++) {
            const sColB = String(srcData[s][1] || '').toLowerCase().trim();
            const sColA = String(srcData[s][0] || '').toLowerCase().trim();
            if (sColB === String(stgeName).toLowerCase().trim() || sColA === String(stgeName).toLowerCase().trim()) {
              srcRowIndex = s + 1;
              break;
            }
          }
          if (srcRowIndex === -1) srcRowIndex = sourceSheet.getLastRow() + 1;
          const sourceColMapping = Object.assign({}, colMapping, { employeeId: atdEnsureColumnHeader_(sourceSheet, 'EMPLOYEE ID') + 1 });
          Object.keys(memberObj).forEach(function(key) {
            if (sourceColMapping[key] !== undefined && memberObj[key] !== null && String(memberObj[key]).trim() !== '') {
              sourceSheet.getRange(srcRowIndex, sourceColMapping[key]).setValue(String(memberObj[key]).trim());
            }
          });
        }
      }
    } catch (e) {}

    // บันทึก Log การทำงาน
    atdLogSystemAction_('Admin', currentUser ? (currentUser.name || currentUser.username) : 'ADMIN', 'UPDATE_MEMBER', clientIp, 'บันทึกข้อมูลพนักงาน: ' + stgeName);

    return { 
      success: true, 
      message: 'บันทึกข้อมูลพนักงาน ' + stgeName + ' เรียบร้อยแล้ว (' + employeeId + ')',
      employeeId: employeeId
    };

  } catch (err) {
    return { success: false, message: 'เกิดข้อผิดพลาดฝั่งเซิร์ฟเวอร์: ' + err.toString() };
  }
}
/**
 * 11. ดึงประวัติการลงเวลาพนักงาน (รองรับการกรองตามงวดเดือน targetMonth: YYYY-MM)
 */
function atdGetEmployeeAttendance_(empName, stgeName, targetMonth, currentUser) {
  try {
    const sessionUser = atdGetAuthenticatedSession_(currentUser);
    if (!sessionUser) return [];
    const isAdmin = sessionUser.userType === 'Admin' && (sessionUser.role === 'Admin' || sessionUser.role === 'Super Admin');
    if (!isAdmin && (sessionUser.userType !== 'Employee' || String(sessionUser.stgeName).toLowerCase() !== String(stgeName).toLowerCase())) return [];
    const ss = atdGetDatabase_();
    const sheet = ss.getSheetByName('Attendance_Logs');
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return [];

    const logs = [];
    for (let i = 1; i < data.length; i++) {
      const recName = String(data[i][1]).trim();
      const recDate = atdFormatDateString_(data[i][2]);

      if (recName === String(empName).trim() || recName === String(stgeName).trim()) {
        
        // กรองตามงวดเดือน (หากมีการระบุ targetMonth)
        if (targetMonth && targetMonth !== 'ALL' && !recDate.startsWith(targetMonth)) {
          continue;
        }

        logs.push({
          logId: data[i][0],
          name: data[i][1],
          date: recDate,
          timeIn: atdFormatDateOrTime_(data[i][3]),
          timeOut: atdFormatDateOrTime_(data[i][4]),
          workHours: data[i][5],
          status: data[i][6],
          ip: data[i][7],
          importedBy: data[i][8],
          importedAt: atdFormatDateString_(data[i][9])
        });
      }
    }
    return logs.reverse();
  } catch (e) {
    return [];
  }
}

function atdEnsureOvertimeSheet_(spreadsheetObj) {
  const ss = spreadsheetObj || atdGetDatabase_();
  let sheet = ss.getSheetByName('Overtime_Logs');
  if (!sheet) sheet = ss.insertSheet('Overtime_Logs');
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['OTID', 'Date', 'Name', 'Team', 'StartTime', 'EndTime', 'BreakMinutes', 'Hours', 'Reason', 'Status', 'RecordedBy', 'RecordedAt', 'Role', 'CoverTeam']);
  }
  atdEnsureColumnHeader_(sheet, 'Role', '');
  atdEnsureColumnHeader_(sheet, 'CoverTeam', '');
  return sheet;
}

function atdGetOvertimeLogs_(yearMonth, currentUser) {
  try {
    if (!atdIsAuthorizedUser_(currentUser, 'Admin')) return [];
    const month = String(yearMonth || '').trim();
    if (month && !/^\d{4}-\d{2}$/.test(month)) return [];
    const sheet = atdEnsureOvertimeSheet_(atdGetDatabase_());
    const rows = sheet.getDataRange().getValues();
    const result = [];
    for (let i = 1; i < rows.length; i++) {
      const date = atdFormatDateString_(rows[i][1]);
      if (!date || date === '-' || (month && !date.startsWith(month))) continue;
      result.push({
        otId: String(rows[i][0] || ''), date: date.slice(0, 10), name: String(rows[i][2] || ''), team: String(rows[i][3] || ''),
        startTime: atdFormatDateOrTime_(rows[i][4]), endTime: atdFormatDateOrTime_(rows[i][5]), breakMinutes: Number(rows[i][6]) || 0,
        hours: Number(rows[i][7]) || 0, reason: String(rows[i][8] || ''), status: String(rows[i][9] || 'Pending'),
        recordedBy: String(rows[i][10] || ''), recordedAt: atdFormatDateString_(rows[i][11]), role: String(rows[i][12] || ''), coverTeam: String(rows[i][13] || '')
      });
    }
    return result.reverse();
  } catch (e) {
    return [];
  }
}

function atdResolveEmployeeOvertimeIdentity_(employeeSession) {
  if (!employeeSession || employeeSession.userType !== 'Employee' || !employeeSession.stgeName) return null;
  const sheet = atdGetDatabase_().getSheetByName('vj mc all');
  if (!sheet) return null;
  const data = sheet.getDataRange().getDisplayValues();
  if (data.length <= 1) return null;
  const headers = data[0].map(function(value) { return String(value).trim().toUpperCase(); });
  const nameIdx = headers.indexOf('NAME');
  let stgeIdx = headers.indexOf('STGE NAME');
  if (stgeIdx < 0) stgeIdx = nameIdx;
  const teamIdx = headers.indexOf('TEAM');
  const roleIdx = headers.indexOf('ROLE');
  const employmentIdx = headers.indexOf('EMPLOYMENT_STATUS');
  const accountIdx = headers.indexOf('STATUS');
  if (stgeIdx < 0) return null;
  const wantedName = String(employeeSession.stgeName).trim().toLocaleLowerCase();
  const wantedTeam = String(employeeSession.team || '').trim().toLocaleLowerCase();
  const wantedRole = String(employeeSession.role || '').trim().toLocaleLowerCase();
  const matches = [];
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    if (String(row[stgeIdx] || '').trim().toLocaleLowerCase() !== wantedName) continue;
    if (employmentIdx >= 0 && String(row[employmentIdx] || 'Active').trim() === 'Resigned') continue;
    if (accountIdx >= 0 && String(row[accountIdx] || 'Active').trim() === 'Locked') continue;
    const team = teamIdx >= 0 ? String(row[teamIdx] || '').trim() : '';
    if (wantedTeam && team.toLocaleLowerCase() !== wantedTeam) continue;
    const role = roleIdx >= 0 ? String(row[roleIdx] || '').trim() : '';
    if (wantedRole && role.toLocaleLowerCase() !== wantedRole) continue;
    matches.push({
      canonical: String(row[stgeIdx] || '').trim(),
      fullName: nameIdx >= 0 ? String(row[nameIdx] || '').trim() : '',
      team: team,
      role: role
    });
  }
  // An old session may not carry its team. Do not guess if the Stage Name is ambiguous.
  return matches.length === 1 ? matches[0] : null;
}

function atdGetMyOvertimeLogs_(yearMonth, currentUser) {
  try {
    const employeeSession = atdIsAuthorizedUser_(currentUser, 'Employee');
    const person = atdResolveEmployeeOvertimeIdentity_(employeeSession);
    if (!person) return [];
    const month = String(yearMonth || '').trim();
    if (month && !/^\d{4}-\d{2}$/.test(month)) return [];
    const sheet = atdEnsureOvertimeSheet_(atdGetDatabase_());
    const rows = sheet.getDataRange().getValues();
    const norm = value => String(value || '').trim().toLocaleLowerCase();
    return rows.slice(1).filter(function(row) {
      const date = atdFormatDateString_(row[1]);
      return date && date !== '-' && (!month || date.startsWith(month)) &&
        norm(row[2]) === norm(person.canonical) && norm(row[3]) === norm(person.team);
    }).map(function(row) {
      return {
        otId: String(row[0] || ''), date: atdFormatDateString_(row[1]).slice(0, 10),
        startTime: atdFormatDateOrTime_(row[4]), endTime: atdFormatDateOrTime_(row[5]),
        breakMinutes: Number(row[6]) || 0, hours: Number(row[7]) || 0,
        reason: String(row[8] || ''), status: String(row[9] || 'Pending'), coverTeam: String(row[13] || '')
      };
    }).reverse();
  } catch (error) {
    return [];
  }
}

function atdGetOvertimeTeamOptions_(currentUser) {
  if (!atdIsAuthorizedUser_(currentUser, 'Admin') && !atdIsAuthorizedUser_(currentUser, 'Employee')) return [];
  try {
    const sheet = atdGetDatabase_().getSheetByName('vj mc all');
    if (!sheet) return [];
    const data = sheet.getDataRange().getDisplayValues();
    if (data.length <= 1) return [];
    const headers = data[0].map(function(value) { return String(value).trim().toUpperCase(); });
    const teamIdx = headers.indexOf('TEAM');
    const employmentIdx = headers.indexOf('EMPLOYMENT_STATUS');
    if (teamIdx < 0) return [];
    const seen = {};
    const teams = [];
    for (let i = 1; i < data.length; i++) {
      const status = employmentIdx >= 0 && String(data[i][employmentIdx] || '').trim()
        ? String(data[i][employmentIdx]).trim() : 'Active';
      const team = String(data[i][teamIdx] || '').trim();
      const key = team.toLocaleLowerCase();
      if (status === 'Active' && team && !seen[key]) { seen[key] = true; teams.push(team); }
    }
    return teams.sort(function(a, b) { return a.localeCompare(b); });
  } catch (error) {
    return [];
  }
}

function atdSaveOvertimeLog_(item, currentUser, clientIp) {
  const adminUser = atdIsAuthorizedUser_(currentUser, 'Admin');
  const employeeSession = atdIsAuthorizedUser_(currentUser, 'Employee');
  const authUser = adminUser || employeeSession;
  if (!authUser) return { success: false, message: 'ไม่มีสิทธิ์ดำเนินการนี้' };
  item = item || {};
  const date = atdNormalizeImportDate_(item.date);
  const startTime = atdNormalizeImportTime_(item.startTime);
  const endTime = atdNormalizeImportTime_(item.endTime);
  const employeePerson = employeeSession ? atdResolveEmployeeOvertimeIdentity_(employeeSession) : null;
  if (employeeSession && !employeePerson) return { success: false, message: 'ไม่สามารถยืนยันทีมพนักงานได้ กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่ หรือติดต่อผู้ดูแล' };
  const nameInput = employeePerson ? employeePerson.canonical : String(item.name || '').trim();
  const teamInput = employeePerson ? employeePerson.team : String(item.team || '').trim();
  const breakMinutes = Number(item.breakMinutes || 0);
  const reason = atdSafeImportCellText_(item.reason || '');
  const coverTeam = atdSafeImportCellText_(item.coverTeam || '');
  if (!date || startTime === null || endTime === null || startTime === '-' || endTime === '-' || startTime === endTime) {
    return { success: false, message: 'กรุณาระบุวันที่และเวลาเริ่ม/สิ้นสุด OT ให้ถูกต้อง' };
  }
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 1440) return { success: false, message: 'นาทีพักต้องเป็นจำนวนเต็มระหว่าง 0 ถึง 1,440 นาที' };
  if (!nameInput || nameInput.length > 150 || teamInput.length > 150 || reason.length > 500 || coverTeam.length > 150) return { success: false, message: 'ชื่อ ทีมที่ทำแทน หรือหมายเหตุไม่ถูกต้อง (ทีมไม่เกิน 150 และหมายเหตุไม่เกิน 500 ตัวอักษร)' };
  const toSeconds = value => { const p = value.split(':').map(Number); return p[0] * 3600 + p[1] * 60 + p[2]; };
  let elapsed = toSeconds(endTime) - toSeconds(startTime);
  if (elapsed < 0) elapsed += 86400;
  const hours = (elapsed - breakMinutes * 60) / 3600;
  if (hours <= 0 || hours > 24) return { success: false, message: 'ช่วงเวลา OT ต้องมากกว่า 0 และไม่เกิน 24 ชั่วโมงหลังหักเวลาพัก' };

  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
  const candidates = adminUser ? atdGetEmployeeNameCandidates_(currentUser).filter(candidate =>
    normalize(candidate.canonical) === normalize(nameInput) && normalize(candidate.team) === normalize(teamInput) &&
    normalize(candidate.fullName || candidate.canonical) === normalize(item.fullName || item.name) &&
    normalize(candidate.role) === normalize(item.role || candidate.role)
  ) : [];
  if (adminUser && candidates.length !== 1) return { success: false, message: 'ไม่พบพนักงานที่ตรงกับชื่อ ทีม และตำแหน่งที่เลือก กรุณาเลือกใหม่จากทะเบียน' };
  const person = employeePerson || candidates[0];
  const name = atdSafeImportCellText_(person.canonical);
  const team = atdSafeImportCellText_(person.team);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { success: false, message: 'ระบบกำลังบันทึกข้อมูลอื่นอยู่ กรุณาลองใหม่' };
  try {
    const sheet = atdEnsureOvertimeSheet_(atdGetDatabase_());
    const records = sheet.getDataRange().getValues();
    const key = [date, normalize(name), normalize(team), startTime, endTime].join('|');
    for (let i = 1; i < records.length; i++) {
      const existingKey = [atdFormatDateString_(records[i][1]).slice(0, 10), normalize(records[i][2]), normalize(records[i][3]), atdNormalizeImportTime_(records[i][4]), atdNormalizeImportTime_(records[i][5])].join('|');
      if (existingKey === key) return { success: false, message: 'มีรายการ OT ช่วงเวลาเดียวกันของพนักงานคนนี้อยู่แล้ว' };
    }
    const recordedAt = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    const recordedBy = atdSafeImportCellText_(employeeSession ? (employeeSession.stgeName || employeeSession.name) : (authUser.name || authUser.username));
    const otId = 'OT-' + Utilities.getUuid().substring(0, 8).toUpperCase();
    sheet.appendRow([otId, date, name, team, startTime, endTime, breakMinutes, hours.toFixed(2), reason, 'Pending', recordedBy, recordedAt, atdSafeImportCellText_(person.role || ''), coverTeam]);
    atdLogSystemAction_(employeeSession ? 'Employee' : 'Admin', recordedBy, 'CREATE_OVERTIME_LOG', clientIp, otId + ' ' + name + ' ' + date + ' ' + hours.toFixed(2) + ' ชม.');
    return { success: true, message: 'บันทึก OT ' + hours.toFixed(2) + ' ชั่วโมงแล้ว (รออนุมัติ)', otId: otId };
  } catch (e) {
    return { success: false, message: 'บันทึก OT ไม่สำเร็จ: ' + e.toString() };
  } finally {
    lock.releaseLock();
  }
}

function atdUpdateOvertimeStatus_(otId, status, currentUser, clientIp) {
  const authUser = atdIsAuthorizedUser_(currentUser, 'Admin');
  if (!authUser) return { success: false, message: 'ไม่มีสิทธิ์ดำเนินการนี้' };
  const id = String(otId || '').trim();
  if (!/^OT-[A-Z0-9-]{4,40}$/.test(id) || !['Pending', 'Approved', 'Rejected'].includes(status)) return { success: false, message: 'รหัส OT หรือสถานะไม่ถูกต้อง' };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { success: false, message: 'ระบบกำลังบันทึกข้อมูลอื่นอยู่ กรุณาลองใหม่' };
  try {
    const sheet = atdEnsureOvertimeSheet_(atdGetDatabase_());
    const rows = sheet.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][0]) === id) {
        sheet.getRange(i + 1, 10).setValue(status);
        atdLogSystemAction_('Admin', authUser.name || authUser.username, 'UPDATE_OVERTIME_STATUS', clientIp, id + ' -> ' + status);
        return { success: true, message: 'อัปเดตสถานะ OT แล้ว' };
      }
    }
    return { success: false, message: 'ไม่พบรายการ OT นี้' };
  } catch (e) {
    return { success: false, message: 'อัปเดตสถานะไม่สำเร็จ: ' + e.toString() };
  } finally {
    lock.releaseLock();
  }
}

function atdDeleteOvertimeLog_(otId, currentUser, clientIp) {
  const authUser = atdIsAuthorizedUser_(currentUser, 'Super Admin');
  if (!authUser) return { success: false, message: 'เฉพาะ Super Admin เท่านั้นที่ลบรายการ OT ได้' };
  const id = String(otId || '').trim();
  if (!/^OT-[A-Z0-9-]{4,40}$/.test(id)) return { success: false, message: 'รหัส OT ไม่ถูกต้อง' };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { success: false, message: 'ระบบกำลังบันทึกข้อมูลอื่นอยู่ กรุณาลองใหม่' };
  try {
    const sheet = atdEnsureOvertimeSheet_(atdGetDatabase_());
    const rows = sheet.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][0]) === id) {
        sheet.deleteRow(i + 1);
        atdLogSystemAction_('Admin', authUser.name || authUser.username, 'DELETE_OVERTIME_LOG', clientIp, id);
        return { success: true, message: 'ลบรายการ OT แล้ว' };
      }
    }
    return { success: false, message: 'ไม่พบรายการ OT นี้' };
  } catch (e) {
    return { success: false, message: 'ลบรายการไม่สำเร็จ: ' + e.toString() };
  } finally {
    lock.releaseLock();
  }
}

function atdConsolidateMonthlyData_(yearMonth, currentUser, clientIp) {
  try {
    const authUser = atdIsAuthorizedUser_(currentUser, 'Admin');
    if (!authUser) return { success: false, message: 'ไม่มีสิทธิ์ดำเนินการนี้' };
    const ss = atdGetDatabase_();
    const logSheet = ss.getSheetByName('Attendance_Logs');
    let summarySheet = ss.getSheetByName('Monthly_Summaries');
    
    if (!summarySheet) {
      summarySheet = ss.insertSheet('Monthly_Summaries');
      summarySheet.appendRow(['SummaryID', 'YearMonth', 'Name', 'Team', 'TotalDays', 'NormalDays', 'LateDays', 'TotalHours', 'ConsolidatedAt']);
    }

    const logData = logSheet.getDataRange().getValues();
    const empStats = {};

    for (let i = 1; i < logData.length; i++) {
      const dateStr = atdFormatDateString_(logData[i][2]);
      if (dateStr.startsWith(yearMonth)) {
        const empName = String(logData[i][1]).trim();
        const status = String(logData[i][6]).trim();
        const hours = parseFloat(logData[i][5]) || 0;

        if (!empStats[empName]) {
          empStats[empName] = { totalDays: 0, normalDays: 0, lateDays: 0, totalHours: 0 };
        }

        empStats[empName].totalDays++;
        if (status === 'สาย') empStats[empName].lateDays++;
        else empStats[empName].normalDays++;
        empStats[empName].totalHours += hours;
      }
    }

    const consolidatedAt = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    let recordCount = 0;

    const sumData = summarySheet.getDataRange().getValues();
    for (let i = sumData.length - 1; i >= 1; i--) {
      if (String(sumData[i][1]) === String(yearMonth)) {
        summarySheet.deleteRow(i + 1);
      }
    }

    for (let name in empStats) {
      const stat = empStats[name];
      const sumId = 'SUM-' + yearMonth + '-' + Utilities.getUuid().substring(0, 4).toUpperCase();
      summarySheet.appendRow([
        sumId,
        yearMonth,
        name,
        'ACE TEAM',
        stat.totalDays,
        stat.normalDays,
        stat.lateDays,
        stat.totalHours.toFixed(1),
        consolidatedAt
      ]);
      recordCount++;
    }

    atdLogSystemAction_('Admin', currentUser.name, 'CONSOLIDATE_MONTHLY', clientIp, 'ประมวลผลสรุปเดือน ' + yearMonth + ' จำนวน ' + recordCount + ' พนักงาน');
    return { success: true, message: 'รวมข้อมูลสรุปเดือน ' + yearMonth + ' สำเร็จเรียบร้อยแล้ว (' + recordCount + ' รายการ)' };
  } catch (e) {
    return { success: false, message: 'เกิดข้อผิดพลาด: ' + e.toString() };
  }
}

function atdAutoSyncTeamsFromSheet_(currentUser) {
  try {
    if (!atdIsAuthorizedUser_(currentUser, 'Admin')) return { success: false, message: 'ไม่มีสิทธิ์ดำเนินการนี้' };
    const ss = atdGetDatabase_();
    const masters = atdSyncTeamPositionMasters_(ss);
    return { success: true, teams: masters.teams, positions: masters.positions };
  } catch (e) {}
  return { success: false, message: 'ซิงค์ทีมและตำแหน่งจากทะเบียนไม่สำเร็จ' };
}

function atdGetTeamShiftConfig_(spreadsheetObj, teamName) {
  try {
    const ss = spreadsheetObj || atdGetDatabase_();
    const sheet = ss.getSheetByName('Shift_Settings');
    if (!sheet) return { workStart: '08:30:00', workEnd: '17:30:00', lateThreshold: '08:45:00' };

    const data = sheet.getDataRange().getValues();
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).toUpperCase() === String(teamName).toUpperCase()) {
        return {
          team: data[i][0],
          workStart: atdFormatDateOrTime_(data[i][1]),
          workEnd: atdFormatDateOrTime_(data[i][2]),
          lateThreshold: atdFormatDateOrTime_(data[i][3])
        };
      }
    }
  } catch (e) {}
  return { workStart: '08:30:00', workEnd: '17:30:00', lateThreshold: '08:45:00' };
}

function atdGetShiftSettings_(currentUser) {
  try {
    if (!atdIsAuthorizedUser_(currentUser, 'Admin')) return [];
    atdAutoSyncTeamsFromSheet_(currentUser);
    const ss = atdGetDatabase_();
    const sheet = ss.getSheetByName('Shift_Settings');
    if (!sheet) return [];

    const data = sheet.getDataRange().getValues();
    const settings = [];
    for (let i = 1; i < data.length; i++) {
      if (data[i][0]) {
        settings.push({
          team: data[i][0],
          workStart: atdFormatDateOrTime_(data[i][1]),
          workEnd: atdFormatDateOrTime_(data[i][2]),
          lateThreshold: atdFormatDateOrTime_(data[i][3]),
          note: data[i][4] || ''
        });
      }
    }
    return settings;
  } catch (e) {
    return [];
  }
}

function atdGetImportShiftThresholds_(currentUser) {
  if (!atdIsAuthorizedUser_(currentUser, 'Admin')) throw new Error('ไม่มีสิทธิ์อ่านการตั้งค่ากะทีม');
  const sheet = atdGetDatabase_().getSheetByName('Shift_Settings');
  if (!sheet || sheet.getLastRow() < 2) return [];
  const data = sheet.getDataRange().getDisplayValues();
  const settings = [];
  for (let i = 1; i < data.length; i++) {
    const team = String(data[i][0] || '').trim();
    if (!team) continue;
    settings.push({ team: team, lateThreshold: atdNormalizeImportTime_(data[i][3]) || '08:45:00' });
  }
  return settings;
}

function atdSaveShiftSettings_(settingsArray, currentUser, clientIp) {
  try {
    const authUser = atdIsAuthorizedUser_(currentUser, 'Admin');
    if (!authUser) return { success: false, message: 'ไม่มีสิทธิ์ดำเนินการนี้' };
    const ss = atdGetDatabase_();
    let sheet = ss.getSheetByName('Shift_Settings');
    if (!sheet) {
      sheet = ss.insertSheet('Shift_Settings');
    } else {
      sheet.clearContents();
    }
    sheet.appendRow(['TEAM', 'WORK_START', 'WORK_END', 'LATE_THRESHOLD', 'Note']);

    settingsArray.forEach(function(item) {
      sheet.appendRow([item.team, item.workStart, item.workEnd, item.lateThreshold, item.note || '']);
    });

    atdLogSystemAction_('Admin', authUser.name, 'UPDATE_SHIFT_SETTINGS', clientIp, 'อัปเดตการตั้งค่าเวลางานตามทีม');
    return { success: true, message: 'บันทึกการตั้งค่าทีมและกะเวลาเรียบร้อยแล้ว' };
  } catch (e) {
    return { success: false, message: 'เกิดข้อผิดพลาด: ' + e.toString() };
  }
}

function atdUpdateMembersTeamBulk_(stgeNameArray, newTeam, currentUser, clientIp) {
  try {
    const authUser = atdIsAuthorizedUser_(currentUser, 'Admin');
    if (!authUser) return { success: false, message: 'ไม่มีสิทธิ์ดำเนินการนี้' };
    const ss = atdGetDatabase_();
    const curSheet = ss.getSheetByName('vj mc all');

    let sourceSheet = null;
    try {
      const sourceSs = SpreadsheetApp.openById(ATD_SOURCE_SPREADSHEET_ID);
      sourceSheet = sourceSs.getSheetByName('vj mc all') || sourceSs.getSheets()[0];
    } catch (e) {}

    let updatedCount = 0;
    stgeNameArray.forEach(function(stge) {
      const memberObj = { stgeName: stge, team: newTeam };
      atdUpsertMemberToSheet_(curSheet, memberObj);
      if (sourceSheet) atdUpsertMemberToSheet_(sourceSheet, memberObj);
      updatedCount++;
    });

    atdAutoSyncTeamsFromSheet_(currentUser);

    atdLogSystemAction_('Admin', authUser.name, 'BULK_UPDATE_TEAM', clientIp, 'ย้ายพนักงาน ' + updatedCount + ' คน เข้าทีม: ' + newTeam);
    return { success: true, message: 'ย้ายทีมสำเร็จ ' + updatedCount + ' คน' };
  } catch (e) {
    return { success: false, message: 'เกิดข้อผิดพลาด: ' + e.toString() };
  }
}

function atdNormalizeImportDate_(value) {
  const text = String(value || '').trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? text : '';
}

function atdNormalizeImportTime_(value) {
  if (value === '-' || value === '' || value == null) return '-';
  const match = String(value).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hour = Number(match[1]), minute = Number(match[2]), second = Number(match[3] || 0);
  if (hour > 23 || minute > 59 || second > 59) return null;
  return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0') + ':' + String(second).padStart(2, '0');
}

function atdSafeImportCellText_(value) {
  const text = String(value == null ? '' : value).trim();
  return /^[\s]*[=+\-@]/.test(text) ? "'" + text : text;
}

function atdSaveAttendanceLogs_(logsArray, adminInfo, clientIp, duplicateMode) {
  const authUser = atdIsAuthorizedUser_(adminInfo, 'Admin');
  if (!authUser) return { success: false, message: 'ไม่มีสิทธิ์ดำเนินการนี้' };
  if (!Array.isArray(logsArray) || logsArray.length < 1 || logsArray.length > 5000) {
    return { success: false, message: 'จำนวนข้อมูลไม่ถูกต้อง (นำเข้าได้ครั้งละ 1–5,000 รายการ)' };
  }
  if (duplicateMode !== 'skip' && duplicateMode !== 'overwrite') return { success: false, message: 'โหมดจัดการข้อมูลซ้ำไม่ถูกต้อง' };
  const members = atdGetEmployeeNameCandidates_(adminInfo);
  const normalizeName = function(value) { return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' '); };
  const normalized = [];
  for (let i = 0; i < logsArray.length; i++) {
    const item = logsArray[i] || {};
    const submittedName = String(item.name || '').trim();
    const inputName = normalizeName(submittedName);
    const nameMatches = members.filter(function(member) { return (member.aliases || [member.canonical]).some(function(alias) { return normalizeName(alias) === inputName; }); });
    const submittedDept = String(item.dept || '').trim();
    let person = nameMatches.length === 1 ? nameMatches[0] : null;
    if (!person && nameMatches.length > 1 && submittedDept) {
      const teamMatches = nameMatches.filter(function(member) { return normalizeName(member.team) === normalizeName(submittedDept); });
      if (teamMatches.length === 1) person = teamMatches[0];
    }
    if (!person) return { success: false, message: 'รายการที่ ' + (i + 1) + ': ชื่อพนักงานไม่ตรงหรือระบุได้หลายคน กรุณาเลือกชื่อและทีมที่ถูกต้องก่อนนำเข้า' };
    const name = atdSafeImportCellText_(person.canonical);
    const dept = atdSafeImportCellText_(person.team || submittedDept);
    const date = atdNormalizeImportDate_(item.date);
    const timeIn = atdNormalizeImportTime_(item.timeIn);
    const timeOut = atdNormalizeImportTime_(item.timeOut);
    if (!name || name.length > 150 || !date || timeIn === null || timeOut === null || timeIn === '-') {
      return { success: false, message: 'ข้อมูลรายการที่ ' + (i + 1) + ' ไม่ถูกต้อง: ตรวจชื่อ (ไม่เกิน 150 ตัวอักษร), วันที่ YYYY-MM-DD และเวลาเข้า/ออกที่ถูกต้อง' };
    }
    if (dept.length > 150) return { success: false, message: 'แผนกของรายการที่ ' + (i + 1) + ' ยาวเกิน 150 ตัวอักษร' };
    normalized.push({ name: name, dept: dept, date: date, timeIn: timeIn, timeOut: timeOut });
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { success: false, message: 'ระบบกำลังบันทึกข้อมูลอื่นอยู่ กรุณาลองใหม่' };
  try {
    const ss = atdGetDatabase_();
    const sheet = ss.getSheetByName('Attendance_Logs');
    if (!sheet) return { success: false, message: 'ไม่พบชีต Attendance_Logs' };
    const deptColumn = atdEnsureColumnHeader_(sheet, 'Dept', '');
    const data = sheet.getDataRange().getValues();
    const importedAt = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    const importedBy = atdSafeImportCellText_(authUser.name || authUser.username);
    const existingMap = {};
    const makeAttendanceKey = function(name, date, dept) {
      return [name, date, dept].map(function(value) { return String(value || '').trim().toLowerCase().replace(/\s+/g, ' '); }).join('|');
    };
    for (let i = 1; i < data.length; i++) {
      existingMap[makeAttendanceKey(data[i][1], atdFormatDateString_(data[i][2]), data[i][deptColumn])] = i + 1;
    }

    let insertedCount = 0, updatedCount = 0, skippedCount = 0;
    normalized.forEach(function(item) {
      const shiftConfig = atdGetTeamShiftConfig_(ss, item.dept || 'DEFAULT');
      const threshold = shiftConfig.lateThreshold || '08:45:00';
      const workHours = atdCalculateImportedWorkHours_(item.timeIn, item.timeOut);
      const status = item.timeIn !== '-' && item.timeIn > threshold ? 'สาย' : 'ปกติ';
      const key = makeAttendanceKey(item.name, item.date, item.dept);
      const existingRow = existingMap[key];
      if (existingRow) {
        if (duplicateMode === 'overwrite') {
          sheet.getRange(existingRow, 4, 1, 7).setValues([[item.timeIn, item.timeOut, workHours, status, atdSafeImportCellText_(clientIp || '-'), importedBy, importedAt]]);
          sheet.getRange(existingRow, deptColumn + 1).setValue(item.dept);
          updatedCount++;
        } else skippedCount++;
      } else {
        const logId = 'ATT-' + Utilities.getUuid().substring(0, 8).toUpperCase();
        sheet.appendRow([logId, item.name, item.date, item.timeIn, item.timeOut, workHours, status, atdSafeImportCellText_(clientIp || '-'), importedBy, importedAt, item.dept]);
        existingMap[key] = sheet.getLastRow();
        insertedCount++;
      }
    });
    const details = 'เพิ่มใหม่ ' + insertedCount + ' รายการ, อัปเดต ' + updatedCount + ' รายการ, ข้าม ' + skippedCount + ' รายการ';
    atdLogSystemAction_('Admin', importedBy, 'IMPORT_ATTENDANCE', clientIp, details);
    return { success: true, message: 'นำเข้าสำเร็จ: ' + details };
  } catch (error) {
    return { success: false, message: 'บันทึกข้อมูลล้มเหลว: ' + error.toString() };
  } finally {
    lock.releaseLock();
  }
}

function atdCalculateImportedWorkHours_(timeIn, timeOut) {
  if (!timeIn || !timeOut || timeIn === '-' || timeOut === '-') return '0';
  const parse = function(value) {
    const match = String(value).match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0) : NaN;
  };
  let seconds = parse(timeOut) - parse(timeIn);
  if (!isFinite(seconds)) return '0';
  if (seconds < 0) seconds += 24 * 60 * 60;
  return seconds > 0 ? (seconds / 3600).toFixed(1) : '0';
}
function atdManageAdminUsers_(action, userData, currentUserInfo, clientIp) {
  try {
    const authUser = atdIsAuthorizedUser_(currentUserInfo, 'Super Admin');
    if (!authUser) return { success: false, message: 'สิทธิ์ไม่ถูกต้อง' };
    if (!currentUserInfo || currentUserInfo.role !== 'Super Admin') {
      return { success: false, message: 'สิทธิ์ไม่ถูกต้อง' };
    }

    const ss = atdGetDatabase_();
    const sheet = ss.getSheetByName('Admin_Users');
    const data = sheet.getDataRange().getValues();

    if (action === 'GET_ALL') {
      const users = [];
      for (let i = 1; i < data.length; i++) {
        users.push({
          rowIndex: i + 1,
          username: data[i][0],
          name: data[i][2],
          role: data[i][3],
          createdAt: atdFormatDateString_(data[i][4]),
          idTikTok: data[i][5] || ''
        });
      }
      return { success: true, users: users };
    }

    if (action === 'CREATE') {
      if (!userData || !/^[A-Za-z0-9._-]{3,40}$/.test(String(userData.username || '')) || !atdIsValidPasswordLength_(userData.password)) {
        return { success: false, message: 'Username ต้องยาว 3–40 ตัวและใช้เฉพาะ a-z, A-Z, 0-9, จุด, ขีดล่าง หรือขีดกลาง; Password ต้องมี 5–8 ตัวอักษร' };
      }
      if (userData.role && userData.role !== 'Admin') return { success: false, message: 'กำหนดสิทธิ์บัญชีใหม่ได้เฉพาะ Admin' };
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]).toLowerCase() === String(userData.username).toLowerCase()) {
          return { success: false, message: 'Username นี้มีในระบบแล้ว' };
        }
      }

      sheet.appendRow([userData.username, String(userData.password), userData.name, userData.role || 'Admin', new Date(), userData.idTikTok || '']);
      atdLogSystemAction_('Super Admin', authUser.name, 'CREATE_ADMIN', clientIp, 'เพิ่มแอดมิน: ' + userData.username);
      return { success: true, message: 'เพิ่มบัญชีแอดมินเรียบร้อยแล้ว' };
    }

    if (action === 'RESET_PASSWORD') {
      const targetUsername = String(userData && userData.username || '').trim();
      if (!/^[A-Za-z0-9._-]{3,40}$/.test(targetUsername) || !atdIsValidPasswordLength_(userData && userData.password)) {
        return { success: false, message: 'กรุณาเลือกบัญชีและกำหนดรหัสผ่านใหม่ 5–8 ตัวอักษร' };
      }
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]).trim().toLowerCase() === targetUsername.toLowerCase()) {
          sheet.getRange(i + 1, 2).setValue(String(userData.password));
          atdLogSystemAction_('Super Admin', authUser.name, 'RESET_ADMIN_PASSWORD', clientIp, 'รีเซ็ตรหัสผ่านบัญชี: ' + targetUsername);
          return { success: true, message: 'ตั้งรหัสผ่านใหม่ให้บัญชี ' + targetUsername + ' แล้ว' };
        }
      }
      return { success: false, message: 'ไม่พบบัญชีแอดมิน' };
    }

    if (action === 'DELETE') {
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]) === String(userData.username)) {
          sheet.deleteRow(i + 1);
          atdLogSystemAction_('Super Admin', authUser.name, 'DELETE_ADMIN', clientIp, 'ลบบัญชีแอดมิน: ' + userData.username);
          return { success: true, message: 'ลบบัญชีแอดมินเรียบร้อยแล้ว' };
        }
      }
      return { success: false, message: 'ไม่พบบัญชีผู้ใช้' };
    }

    return { success: false, message: 'Action ไม่ถูกต้อง' };
  } catch (error) {
    return { success: false, message: 'เกิดข้อผิดพลาด: ' + error.toString() };
  }
}

/**
 * Bootstrap-only recovery for an Admin_Users account containing an old SHA256 hash.
 * Set ADMIN_BOOTSTRAP_RESET_USERNAME and ADMIN_BOOTSTRAP_RESET_PASSWORD in Script Properties,
 * then run this function manually from the Apps Script editor. Credentials are cleared after use.
 * Trailing underscore keeps this function unavailable to google.script.run callers.
 */
function atdBootstrapResetAdminPassword_() {
  const properties = PropertiesService.getScriptProperties();
  const accountName = String(properties.getProperty('ADMIN_BOOTSTRAP_RESET_USERNAME') || '').trim();
  const password = String(properties.getProperty('ADMIN_BOOTSTRAP_RESET_PASSWORD') || '');
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(accountName)) return { success: false, message: 'กำหนด ADMIN_BOOTSTRAP_RESET_USERNAME ใน Script Properties ไม่ถูกต้อง' };
  if (!atdIsValidPasswordLength_(password)) return { success: false, message: 'กำหนด ADMIN_BOOTSTRAP_RESET_PASSWORD ความยาว 5–8 ตัวอักษรใน Script Properties' };
  const ss = atdGetDatabase_();
  const sheet = ss.getSheetByName('Admin_Users');
  if (!sheet) return { success: false, message: 'ไม่พบชีต Admin_Users' };
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).trim().toLowerCase() === accountName.toLowerCase()) {
      sheet.getRange(i + 1, 2).setValue(password);
      properties.deleteProperty('ADMIN_BOOTSTRAP_RESET_USERNAME');
      properties.deleteProperty('ADMIN_BOOTSTRAP_RESET_PASSWORD');
      return { success: true, message: 'รีเซ็ตรหัสผ่านบัญชี ' + accountName + ' แล้ว โดยไม่บันทึกรหัสผ่านลง log' };
    }
  }
  return { success: false, message: 'ไม่พบบัญชีแอดมินที่ระบุ' };
}

function atdUpdateAdminTikTokId_(username, idTikTok, currentUser, clientIp) {
  try {
    const authUser = atdIsAuthorizedUser_(currentUser, 'Admin');
    if (!authUser || authUser.username !== String(username).trim()) return { success: false, message: 'ไม่มีสิทธิ์ดำเนินการนี้' };
    const ss = atdGetDatabase_();
    const sheet = ss.getSheetByName('Admin_Users');
    atdEnsureColumnHeader_(sheet, 'IDTIKTOK', '');
    const data = sheet.getDataRange().getValues();

    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim() === String(username).trim()) {
        sheet.getRange(i + 1, 6).setValue(idTikTok);
        atdLogSystemAction_('Admin', authUser.name, 'UPDATE_ADMIN_TIKTOK', clientIp, 'เปลี่ยน TikTok ID แอดมิน ' + username + ' เป็น ' + idTikTok);
        return { success: true, message: 'อัปเดต TikTok ID เรียบร้อยแล้ว', idTikTok: idTikTok };
      }
    }
    return { success: false, message: 'ไม่พบผู้ใช้แอดมิน' };
  } catch (e) {
    return { success: false, message: 'เกิดข้อผิดพลาด: ' + e.toString() };
  }
}

function atdDeleteMember_(stgeName, currentUser, clientIp, team, role) {
  try {
    const authUser = atdIsAuthorizedUser_(currentUser, 'Super Admin');
    if (!authUser) return { success: false, message: 'สิทธิ์ไม่ถูกต้อง! เฉพาะ Super Admin เท่านั้นที่ลบได้' };
    const stageName = String(stgeName || '').trim();
    if (!stageName || stageName.length > 150) return { success: false, message: 'ชื่อพนักงานไม่ถูกต้อง' };
    const ss = atdGetDatabase_();
    const curSheet = ss.getSheetByName('vj mc all');
    const deleted = atdDeleteMemberFromSheet_(curSheet, stageName, team, role);
    if (!deleted) return { success: false, message: 'ไม่พบพนักงาน หรือมีชื่อซ้ำจนระบุทีม/ตำแหน่งไม่ได้ จึงยังไม่ลบข้อมูล' };

    try {
      const sourceSs = SpreadsheetApp.openById(ATD_SOURCE_SPREADSHEET_ID);
      const sourceSheet = sourceSs.getSheetByName('vj mc all') || sourceSs.getSheets()[0];
      atdDeleteMemberFromSheet_(sourceSheet, stageName, team, role);
    } catch (e) {}

    atdLogSystemAction_('Super Admin', authUser.name, 'DELETE_MEMBER', clientIp, 'ลบพนักงาน: ' + stageName + ' | ' + String(team || '-') + ' | ' + String(role || '-'));
    return { success: true, message: 'ลบพนักงาน ' + stageName + (team ? ' ทีม ' + team : '') + (role ? ' ตำแหน่ง ' + role : '') + ' สำเร็จ' };
  } catch (e) {
    return { success: false, message: 'เกิดข้อผิดพลาดในการลบ: ' + e.toString() };
  }
}

function atdDeleteMemberFromSheet_(sheet, stgeName, team, role) {
  if (!sheet || !String(stgeName || '').trim()) return false;
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return false;

  const headers = data[0].map(h => String(h).trim().toUpperCase());
  const stgeIdx = headers.indexOf('STGE NAME') !== -1 ? headers.indexOf('STGE NAME') : headers.indexOf('NAME');
  const teamIdx = ['TEAM', 'DEPT', 'DEPARTMENT', 'แผนก', 'ทีม'].map(name => headers.indexOf(name)).find(index => index >= 0);
  const roleIdx = ['ROLE', 'POSITION', 'ตำแหน่ง'].map(name => headers.indexOf(name)).find(index => index >= 0);
  if (stgeIdx < 0) return false;
  const targetStge = String(stgeName).trim().toLowerCase();
  const targetTeam = String(team || '').trim().toLowerCase();
  const targetRole = String(role || '').trim().toLowerCase();
  const matches = [];
  for (let i = 1; i < data.length; i++) {
    const curStge = String(data[i][stgeIdx] || '').trim().toLowerCase();
    if (curStge !== targetStge) continue;
    if (targetTeam && teamIdx >= 0 && String(data[i][teamIdx] || '').trim().toLowerCase() !== targetTeam) continue;
    if (targetRole && roleIdx >= 0 && String(data[i][roleIdx] || '').trim().toLowerCase() !== targetRole) continue;
    matches.push(i + 1);
  }
  if (matches.length !== 1) return false;
  sheet.deleteRow(matches[0]);
  return true;
}

function atdManageAttendanceLogs_(action, logData, currentUserInfo, clientIp) {
  try {
    const authUser = atdIsAuthorizedUser_(currentUserInfo, 'Super Admin');
    if (!authUser) return { success: false, message: 'สิทธิ์ไม่ถูกต้อง' };
    if (!currentUserInfo || currentUserInfo.role !== 'Super Admin') {
      return { success: false, message: 'สิทธิ์ไม่ถูกต้อง' };
    }

    const ss = atdGetDatabase_();
    const sheet = ss.getSheetByName('Attendance_Logs');
    const data = sheet.getDataRange().getValues();

    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]) === String(logData.logId)) {
        if (action === 'DELETE') {
          sheet.deleteRow(i + 1);
          atdLogSystemAction_('Super Admin', authUser.name, 'DELETE_ATTENDANCE_LOG', clientIp, 'ลบรายการ LogID: ' + logData.logId);
          return { success: true, message: 'ลบรายการบันทึกเวลาเรียบร้อยแล้ว' };
        }
      }
    }
    return { success: false, message: 'ไม่พบรายการ' };
  } catch (e) {
    return { success: false, message: 'เกิดข้อผิดพลาด: ' + e.toString() };
  }
}

function atdGetSystemLogs_(currentUserInfo) {
  try {
    const authUser = atdIsAuthorizedUser_(currentUserInfo, 'Super Admin');
    if (!authUser) return { success: false, message: 'สิทธิ์ไม่ถูกต้อง' };
    if (!currentUserInfo || currentUserInfo.role !== 'Super Admin') {
      return { success: false, message: 'สิทธิ์ไม่ถูกต้อง' };
    }

    const ss = atdGetDatabase_();
    const sheet = ss.getSheetByName('System_Logs');
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return { success: true, logs: [] };

    const logs = [];
    for (let i = 1; i < data.length; i++) {
      logs.push({
        logId: data[i][0],
        timestamp: atdFormatDateString_(data[i][1]),
        userType: data[i][2],
        username: data[i][3],
        action: data[i][4],
        ipAddress: data[i][5],
        details: data[i][6]
      });
    }

    return { success: true, logs: logs.reverse() };
  } catch (e) {
    return { success: false, message: 'เกิดข้อผิดพลาด: ' + e.toString() };
  }
}

function atdGetAdminAuditSearch_(filter, currentUserInfo) {
  try {
    const authUser = atdIsAuthorizedUser_(currentUserInfo, 'Super Admin');
    if (!authUser || !currentUserInfo || currentUserInfo.role !== 'Super Admin') return { success: false, message: 'สิทธิ์ไม่ถูกต้อง' };
    filter = filter || {};
    const query = String(filter.query || '').trim().toLowerCase().slice(0, 100);
    const actionFilter = String(filter.action || 'ALL');
    const dateFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(filter.dateFrom || '')) ? String(filter.dateFrom) : '';
    const dateTo = /^\d{4}-\d{2}-\d{2}$/.test(String(filter.dateTo || '')) ? String(filter.dateTo) : '';
    const ss = atdGetDatabase_();
    const adminSheet = ss.getSheetByName('Admin_Users');
    const logSheet = ss.getSheetByName('System_Logs');
    const userRows = adminSheet ? adminSheet.getDataRange().getValues() : [];
    const accounts = [];
    for (let i = 1; i < userRows.length; i++) {
      const username = String(userRows[i][0] || '');
      const name = String(userRows[i][2] || '');
      const role = String(userRows[i][3] || '');
      const saved = String(userRows[i][1] == null ? '' : userRows[i][1]);
      const status = !saved ? 'ยังไม่ตั้งรหัสผ่าน' : /^SHA256\$/i.test(saved) ? 'รหัส hash เดิม — ต้องรีเซ็ต' : 'ตั้งรหัสผ่านแล้ว';
      if (!query || (username + ' ' + name + ' ' + role).toLowerCase().includes(query)) accounts.push({ type: 'Admin', username, name, role, status, rowIndex: i + 1 });
    }
    const employeeSheet = ss.getSheetByName('vj mc all');
    const employeeRows = employeeSheet ? employeeSheet.getDataRange().getValues() : [];
    if (employeeRows.length > 0) {
      const headers = employeeRows[0].map(value => String(value || '').trim().toUpperCase());
      const idx = { name: headers.indexOf('NAME') >= 0 ? headers.indexOf('NAME') : 0, stage: headers.indexOf('STGE NAME') >= 0 ? headers.indexOf('STGE NAME') : 1, team: headers.indexOf('TEAM') >= 0 ? headers.indexOf('TEAM') : 2, role: headers.indexOf('ROLE') >= 0 ? headers.indexOf('ROLE') : 3, password: headers.indexOf('PASSWORD') >= 0 ? headers.indexOf('PASSWORD') : 6 };
      for (let i = 1; i < employeeRows.length; i++) {
        const row = employeeRows[i];
        const username = String(row[idx.stage] || row[idx.name] || '').trim();
        if (!username) continue;
        const name = String(row[idx.name] || username);
        const team = String(row[idx.team] || '');
        const role = String(row[idx.role] || 'Employee');
        const saved = String(row[idx.password] == null ? '' : row[idx.password]);
        const status = !saved ? 'ยังไม่ตั้งรหัสผ่าน' : /^SHA256\$/i.test(saved) ? 'hash เดิม — ดูไม่ได้ ต้องตั้งรหัสใหม่' : 'ตั้งรหัสผ่านแล้ว';
        if (!query || (username + ' ' + name + ' ' + team + ' ' + role).toLowerCase().includes(query)) accounts.push({ type: 'Employee', username, name, team, role, status, rowIndex: i + 1 });
      }
    }
    const rawLogs = logSheet ? logSheet.getDataRange().getValues() : [];
    const actionOptions = new Set();
    const allLogs = [];
    for (let i = 1; i < rawLogs.length; i++) {
      const timestamp = atdFormatDateString_(rawLogs[i][1]);
      const date = String(timestamp).slice(0, 10);
      const item = { logId: rawLogs[i][0], timestamp, date, userType: rawLogs[i][2], username: rawLogs[i][3], action: rawLogs[i][4], ipAddress: rawLogs[i][5], details: rawLogs[i][6] };
      actionOptions.add(String(item.action || ''));
      const searchable = [item.username, item.userType, item.action, item.details, item.ipAddress].join(' ').toLowerCase();
      if (query && !searchable.includes(query)) continue;
      if (actionFilter !== 'ALL' && String(item.action) !== actionFilter) continue;
      if (dateFrom && date < dateFrom) continue;
      if (dateTo && date > dateTo) continue;
      allLogs.push(item);
    }
    allLogs.reverse();
    return { success: true, accounts, logs: allLogs.slice(0, 500), actions: Array.from(actionOptions).sort() };
  } catch (e) {
    return { success: false, message: 'ค้นหาประวัติไม่สำเร็จ: ' + e.toString() };
  }
}

function atdRevealAdminPassword_(targetUsername, currentPassword, currentUserInfo, clientIp, targetType, targetRowIndex, targetTeam, targetRole) {
  try {
    const authUser = atdIsAuthorizedUser_(currentUserInfo, 'Super Admin');
    if (!authUser || !currentUserInfo || currentUserInfo.role !== 'Super Admin') return { success: false, message: 'ไม่มีสิทธิ์ดำเนินการนี้' };
    const accountName = String(authUser.username || '').trim();
    const attemptedPassword = String(currentPassword == null ? '' : currentPassword);
    const attempt = atdCheckLoginAttempt_('ADMIN_REVEAL', accountName, clientIp);
    if (!attempt.allowed) return { success: false, message: 'ลองยืนยันหลายครั้งเกินไป กรุณารอ 10 นาทีแล้วลองใหม่' };
    if (!attemptedPassword || attemptedPassword.length > 256) {
      atdRecordLoginFailure_(attempt);
      return { success: false, message: 'ยืนยันรหัสผ่านไม่สำเร็จ' };
    }
    const ss = atdGetDatabase_();
    const sheet = ss.getSheetByName('Admin_Users');
    if (!sheet) return { success: false, message: 'ไม่พบชีตบัญชีแอดมิน' };
    const rows = sheet.getDataRange().getValues();
    let verified = false;
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][0]).trim().toLowerCase() === accountName.toLowerCase()) {
        verified = atdAdminPasswordMatches_(rows[i][1], attemptedPassword);
        break;
      }
    }
    if (!verified) {
      atdRecordLoginFailure_(attempt);
      return { success: false, message: 'ยืนยันรหัสผ่านไม่สำเร็จ' };
    }
    CacheService.getScriptCache().remove(attempt.key);
    const target = String(targetUsername || '').trim();
    if (targetType === 'Employee') {
      const employeeSheet = ss.getSheetByName('vj mc all');
      const employeeRows = employeeSheet ? employeeSheet.getDataRange().getValues() : [];
      const rowIndex = Number(targetRowIndex);
      if (!employeeSheet || !Number.isInteger(rowIndex) || rowIndex < 2 || rowIndex > employeeRows.length) return { success: false, message: 'ไม่พบบัญชีพนักงานที่เลือก กรุณาค้นหาใหม่' };
      const headers = employeeRows[0].map(value => String(value || '').trim().toUpperCase());
      const idx = { name: headers.indexOf('NAME') >= 0 ? headers.indexOf('NAME') : 0, stage: headers.indexOf('STGE NAME') >= 0 ? headers.indexOf('STGE NAME') : 1, team: headers.indexOf('TEAM') >= 0 ? headers.indexOf('TEAM') : 2, role: headers.indexOf('ROLE') >= 0 ? headers.indexOf('ROLE') : 3, password: headers.indexOf('PASSWORD') >= 0 ? headers.indexOf('PASSWORD') : 6 };
      const row = employeeRows[rowIndex - 1];
      const stageName = String(row[idx.stage] || row[idx.name] || '').trim();
      const team = String(row[idx.team] || '');
      const role = String(row[idx.role] || 'Employee');
      if (stageName !== target || team !== String(targetTeam || '') || role !== String(targetRole || 'Employee')) return { success: false, message: 'ข้อมูลพนักงานเปลี่ยนแปลงแล้ว กรุณาค้นหาใหม่' };
      const savedPassword = String(row[idx.password] == null ? '' : row[idx.password]);
      if (!savedPassword) return { success: false, message: 'บัญชีนี้ยังไม่มีรหัสผ่าน' };
      if (/^SHA256\$/i.test(savedPassword)) return { success: false, message: 'รหัสเดิมเป็นค่า hash จึงแสดงกลับไม่ได้ กรุณาตั้งรหัสใหม่ก่อน' };
      atdLogSystemAction_('Super Admin', accountName, 'REVEAL_EMPLOYEE_PASSWORD', clientIp, 'ดูรหัสผ่านพนักงาน: ' + target + ' / ' + team + ' / ' + role);
      return { success: true, password: savedPassword, username: target, type: 'Employee' };
    }
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][0]).trim().toLowerCase() !== target.toLowerCase()) continue;
      const savedPassword = String(rows[i][1] == null ? '' : rows[i][1]);
      if (!savedPassword) return { success: false, message: 'บัญชีนี้ยังไม่มีรหัสผ่าน' };
      if (/^SHA256\$/i.test(savedPassword)) return { success: false, message: 'รหัสเดิมเป็นค่า hash จึงแสดงกลับไม่ได้ กรุณารีเซ็ตรหัสผ่านก่อน' };
      atdLogSystemAction_('Super Admin', accountName, 'REVEAL_ADMIN_PASSWORD', clientIp, 'ดูรหัสผ่านบัญชี: ' + target);
      return { success: true, password: savedPassword, username: target, type: 'Admin' };
    }
    return { success: false, message: 'ไม่พบบัญชีแอดมินที่เลือก' };
  } catch (e) {
    return { success: false, message: 'ตรวจสอบรหัสผ่านไม่สำเร็จ' };
  }
}

function atdSetUserPassword_(targetType, targetUsername, newPassword, currentUserInfo, clientIp, targetRowIndex, targetTeam, targetRole) {
  try {
    const authUser = atdIsAuthorizedUser_(currentUserInfo, 'Super Admin');
    if (!authUser || authUser.role !== 'Super Admin') return { success: false, message: 'ไม่มีสิทธิ์ดำเนินการนี้' };
    const password = String(newPassword == null ? '' : newPassword);
    if (!atdIsValidPasswordLength_(password)) return { success: false, message: 'รหัสผ่านใหม่ต้องมีความยาว 5–8 ตัวอักษร' };
    const username = String(targetUsername || '').trim();
    if (!username) return { success: false, message: 'ไม่พบบัญชีที่เลือก' };
    const ss = atdGetDatabase_();

    if (targetType !== 'Employee') {
      const adminSheet = ss.getSheetByName('Admin_Users');
      if (!adminSheet) return { success: false, message: 'ไม่พบชีตบัญชีแอดมิน' };
      const adminRows = adminSheet.getDataRange().getValues();
      const rowIndex = Number(targetRowIndex);
      if (!Number.isInteger(rowIndex) || rowIndex < 2 || rowIndex > adminRows.length || String(adminRows[rowIndex - 1][0] || '').trim().toLowerCase() !== username.toLowerCase()) return { success: false, message: 'บัญชีเปลี่ยนแปลงแล้ว กรุณาค้นหาใหม่' };
      adminSheet.getRange(rowIndex, 2).setValue(password);
      atdLogSystemAction_('Super Admin', authUser.username, 'SET_ADMIN_PASSWORD', clientIp, 'ตั้งรหัสผ่านบัญชี: ' + username);
      return { success: true, message: 'ตั้งรหัสผ่านบัญชีแอดมินเรียบร้อยแล้ว' };
    }

    const employeeSheet = ss.getSheetByName('vj mc all');
    if (!employeeSheet) return { success: false, message: 'ไม่พบชีตพนักงาน' };
    const employeeRows = employeeSheet.getDataRange().getValues();
    const rowIndex = Number(targetRowIndex);
    if (!Number.isInteger(rowIndex) || rowIndex < 2 || rowIndex > employeeRows.length) return { success: false, message: 'ไม่พบบัญชีพนักงานที่เลือก กรุณาค้นหาใหม่' };
    const headers = employeeRows[0].map(value => String(value || '').trim().toUpperCase());
    const idx = { name: headers.indexOf('NAME') >= 0 ? headers.indexOf('NAME') : 0, stage: headers.indexOf('STGE NAME') >= 0 ? headers.indexOf('STGE NAME') : 1, team: headers.indexOf('TEAM') >= 0 ? headers.indexOf('TEAM') : 2, role: headers.indexOf('ROLE') >= 0 ? headers.indexOf('ROLE') : 3, password: headers.indexOf('PASSWORD') >= 0 ? headers.indexOf('PASSWORD') : 6 };
    const row = employeeRows[rowIndex - 1];
    const stageName = String(row[idx.stage] || row[idx.name] || '').trim();
    const team = String(row[idx.team] || '');
    const role = String(row[idx.role] || 'Employee');
    if (stageName !== username || team !== String(targetTeam || '') || role !== String(targetRole || 'Employee')) return { success: false, message: 'ข้อมูลพนักงานเปลี่ยนแปลงแล้ว กรุณาค้นหาใหม่' };
    employeeSheet.getRange(rowIndex, idx.password + 1).setValue(password);

    // Sync the source roster only when there is exactly one matching identity.
    try {
      if (ATD_SOURCE_SPREADSHEET_ID) {
        const sourceSheet = SpreadsheetApp.openById(ATD_SOURCE_SPREADSHEET_ID).getSheetByName('vj mc all');
        if (sourceSheet) {
          const sourceRows = sourceSheet.getDataRange().getValues();
          const sourceHeaders = sourceRows[0].map(value => String(value || '').trim().toUpperCase());
          const sourceIdx = { name: sourceHeaders.indexOf('NAME') >= 0 ? sourceHeaders.indexOf('NAME') : 0, stage: sourceHeaders.indexOf('STGE NAME') >= 0 ? sourceHeaders.indexOf('STGE NAME') : 1, team: sourceHeaders.indexOf('TEAM') >= 0 ? sourceHeaders.indexOf('TEAM') : 2, role: sourceHeaders.indexOf('ROLE') >= 0 ? sourceHeaders.indexOf('ROLE') : 3, password: sourceHeaders.indexOf('PASSWORD') >= 0 ? sourceHeaders.indexOf('PASSWORD') : 6 };
          const matches = [];
          for (let i = 1; i < sourceRows.length; i++) {
            const sourceStage = String(sourceRows[i][sourceIdx.stage] || sourceRows[i][sourceIdx.name] || '').trim();
            if (sourceStage === username && String(sourceRows[i][sourceIdx.team] || '') === team && String(sourceRows[i][sourceIdx.role] || 'Employee') === role) matches.push(i + 1);
          }
          if (matches.length === 1) sourceSheet.getRange(matches[0], sourceIdx.password + 1).setValue(password);
        }
      }
    } catch (syncError) {}
    atdLogSystemAction_('Super Admin', authUser.username, 'SET_EMPLOYEE_PASSWORD', clientIp, 'ตั้งรหัสผ่านพนักงาน: ' + username + ' / ' + team + ' / ' + role);
    return { success: true, message: 'ตั้งรหัสผ่านพนักงานเรียบร้อยแล้ว' };
  } catch (e) {
    return { success: false, message: 'ตั้งรหัสผ่านไม่สำเร็จ: ' + e.toString() };
  }
}

function atdLogSystemAction_(userType, username, action, ip, details) {
  try {
    const ss = atdGetDatabase_();
    atdLogSystemAction_Direct_(ss, userType, username, action, ip, details);
  } catch (e) {}
}

function atdLogSystemAction_Direct_(spreadsheetObj, userType, username, action, ip, details) {
  try {
    const sheet = spreadsheetObj.getSheetByName('System_Logs');
    if (sheet) {
      const logId = 'LOG-' + Utilities.getUuid().substring(0, 8).toUpperCase();
      const timestamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
      sheet.appendRow([logId, timestamp, userType || 'Unknown', username || 'Anonymous', action, ip || '-', details || '']);
    }
  } catch (e) {}
}

function atdFormatDateString_(val) {
  if (!val) return '-';
  if (val instanceof Date) {
    return Utilities.formatDate(val, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
  }
  return String(val);
}

function atdFormatDateOrTime_(val) {
  if (!val) return '-';
  if (val instanceof Date) {
    return Utilities.formatDate(val, 'Asia/Bangkok', 'HH:mm:ss');
  }
  return String(val);
}

/**
 * ดึงรายการตำแหน่ง/บทบาทพนักงานทั้งหมดที่บันทึกไว้ในระบบ
 */
function atdGetPositionsList_(currentUser) {
  if (!atdIsAuthorizedUser_(currentUser, 'Admin')) return [];
  try {
    const prop = PropertiesService.getScriptProperties();
    let list = [];
    try { list = JSON.parse(prop.getProperty('MASTER_POSITIONS') || '[]'); } catch (e) {}
    const sheet = atdGetDatabase_().getSheetByName('Positions');
    if (sheet && sheet.getLastRow() > 1) list = list.concat(sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues().flat());
    const unique = Array.from(new Set(list.map(value => String(value || '').trim()).filter(Boolean)));
    if (unique.length) return unique.sort((a, b) => a.localeCompare(b));
  } catch (e) {}
  return ['VJ', 'MC', 'HR'];
}

function atdGetTeamsList_(currentUser) {
  try {
    if (!atdIsAuthorizedUser_(currentUser, 'Admin')) return [];
    atdSyncTeamPositionMasters_(atdGetDatabase_());
    const sheet = atdGetDatabase_().getSheetByName('Teams');
    if (!sheet || sheet.getLastRow() < 2) return [];
    return sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues().flat().map(value => String(value || '').trim()).filter(Boolean);
  } catch (e) { return []; }
}

/**
 * บันทึกรายการตำแหน่ง/บทบาทพนักงานลงฐานข้อมูลถาวร
 */
function atdSavePositionsList_(positionsArray, currentUser, clientIp) {
  try {
    const authUser = atdIsAuthorizedUser_(currentUser, 'Admin');
    if (!authUser) return { success: false, message: 'ไม่มีสิทธิ์ดำเนินการนี้' };
    if (!Array.isArray(positionsArray)) {
      return { success: false, message: 'รูปแบบข้อมูลตำแหน่งไม่ถูกต้อง' };
    }
    
    const cleanPositions = Array.from(new Set(positionsArray.map(value => String(value || '').trim()).filter(value => value && value.length <= 100)));
    if (cleanPositions.length > 500) return { success: false, message: 'มีตำแหน่งมากเกินไป (สูงสุด 500 รายการ)' };
    atdSyncTeamPositionMasters_(atdGetDatabase_(), [], [], true, cleanPositions);
    
    // บันทึก Audit Log
    atdLogSystemAction_('Admin', currentUser ? (currentUser.name || currentUser.username) : 'ADMIN', 'UPDATE_POSITIONS', clientIp, 'บันทึกรายการตำแหน่ง: ' + cleanPositions.join(', '));
    
    return { success: true, message: 'บันทึกรายการตำแหน่งพนักงานลงฐานข้อมูลเรียบร้อยแล้ว' };
  } catch (e) {
    return { success: false, message: 'เกิดข้อผิดพลาดในการบันทึกตำแหน่ง: ' + e.toString() };
  }
}

/**
 * ACE CENTRAL identity -> Work Attendance session.
 * Admin sessions map to Admin / Super Admin. VJ/MC sessions map to the
 * employee row with the same Stage Name in this module's 'vj mc all' roster.
 */
function atdCentralProfile_(central) {
  if (central.type === 'ADMIN') {
    return { username: central.name, name: central.name, role: central.role === 'SUPER_ADMIN' ? 'Super Admin' : 'Admin', idTikTok: '', userType: 'Admin' };
  }
  const ss = atdGetDatabase_();
  const sheet = ss.getSheetByName('vj mc all');
  if (!sheet) return null;
  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(h => String(h).trim().toUpperCase());
  const col = name => headers.indexOf(name);
  const idx = { name: col('NAME'), stgeName: col('STGE NAME'), team: col('TEAM'), role: col('ROLE'), workStart: col('WORK START'), idTikTok: col('IDTIKTOK'), shift: col('SHIFT'), status: col('STATUS'), empStatus: col('EMPLOYMENT_STATUS'), employeeId: col('EMPLOYEE ID') };
  const wanted = String(central.name || '').trim().toLowerCase();
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const stge = String(row[idx.stgeName] || row[idx.name] || '').trim();
    if (!stge || stge.toLowerCase() !== wanted) continue;
    if (idx.empStatus >= 0 && String(row[idx.empStatus]).trim() === 'Resigned') return { blocked: 'บัญชีนี้พ้นสภาพการทำงานแล้ว (Resigned) กรุณาติดต่อผู้ดูแลระบบ' };
    if (idx.status >= 0 && String(row[idx.status]).trim() === 'Locked') return { blocked: 'บัญชีนี้ถูกล็อคในระบบเวลาเข้างาน กรุณาติดต่อผู้ดูแลระบบ' };
    const team = row[idx.team] ? String(row[idx.team]).trim() : 'DEFAULT';
    const shift = atdGetTeamShiftConfig_(ss, team);
    return {
      name: row[idx.name] || stge, stgeName: stge, username: stge,
      employeeId: idx.employeeId >= 0 ? String(row[idx.employeeId] || '') : '',
      team: team, role: row[idx.role] || 'Employee',
      workStart: shift.workStart || atdFormatDateOrTime_(row[idx.workStart]) || '08:30:00',
      workEnd: shift.workEnd || '17:30:00', lateThreshold: shift.lateThreshold || '08:45:00',
      idTikTok: row[idx.idTikTok] || '', shift: row[idx.shift] || 'กะปกติ', userType: 'Employee'
    };
  }
  return { blocked: 'ไม่พบ Stage Name "' + central.name + '" ในรายชื่อพนักงานของระบบเวลาเข้างาน' };
}

function atdPublicApi_() {
  return {
    addNewMemberToTeam: 'atdAddNewMemberToTeam_',
    autoSyncTeamsFromSheet: 'atdAutoSyncTeamsFromSheet_',
    consolidateMonthlyData: 'atdConsolidateMonthlyData_',
    deleteMember: 'atdDeleteMember_',
    deleteOvertimeLog: 'atdDeleteOvertimeLog_',
    getAdminAuditSearch: 'atdGetAdminAuditSearch_',
    getAllAttendanceLogs: 'atdGetAllAttendanceLogs_',
    getAllMembersWithTeams: 'atdGetAllMembersWithTeams_',
    getComprehensiveSummaries: 'atdGetComprehensiveSummaries_',
    getEmployeeAttendance: 'atdGetEmployeeAttendance_',
    getEmployeeNameCandidates: 'atdGetEmployeeNameCandidates_',
    getHistoricalAnalyticsData: 'atdGetHistoricalAnalyticsData_',
    getImportShiftThresholds: 'atdGetImportShiftThresholds_',
    getMemberProfileDetails: 'atdGetMemberProfileDetails_',
    getMyOvertimeLogs: 'atdGetMyOvertimeLogs_',
    getOvertimeLogs: 'atdGetOvertimeLogs_',
    getOvertimeTeamOptions: 'atdGetOvertimeTeamOptions_',
    getPositionsList: 'atdGetPositionsList_',
    getServerClockTime: 'atdGetServerClockTime_',
    getShiftSettings: 'atdGetShiftSettings_',
    getSystemLogs: 'atdGetSystemLogs_',
    manageAdminUsers: 'atdManageAdminUsers_',
    manageAttendanceLogs: 'atdManageAttendanceLogs_',
    revealAdminPassword: 'atdRevealAdminPassword_',
    saveAttendanceLogs: 'atdSaveAttendanceLogs_',
    saveOvertimeLog: 'atdSaveOvertimeLog_',
    savePositionsList: 'atdSavePositionsList_',
    saveShiftSettings: 'atdSaveShiftSettings_',
    setUserPassword: 'atdSetUserPassword_',
    syncSourceRosterNow: 'atdSyncSourceRosterNow_',
    toggleEmploymentStatus: 'atdToggleEmploymentStatus_',
    updateAdminTikTokId: 'atdUpdateAdminTikTokId_',
    updateMembersTeamBulk: 'atdUpdateMembersTeamBulk_',
    updateOvertimeStatus: 'atdUpdateOvertimeStatus_'
  };
}

/** Single browser entry point for module "attendance": attendanceCall(sessionToken, method, args). */
function attendanceCall(sessionToken, method, args) {
  const check = aceCentralValidateSession(sessionToken, 'attendance', '');
  if (!check.success) return { success: false, __aceCentralError: true, code: check.code || 'AUTH', message: check.message };
  const name = String(method || '');
  const api = atdPublicApi_();
  if (name !== 'getCentralUser' && !Object.prototype.hasOwnProperty.call(api, name)) return { success: false, __aceCentralError: true, code: 'NOT_FOUND', message: 'ไม่พบคำสั่ง ' + name };
  const profile = atdCentralProfile_(check.user);
  if (!profile || profile.blocked) return { success: false, __aceCentralError: true, code: 'NO_PROFILE', message: (profile && profile.blocked) || 'ไม่พบข้อมูลผู้ใช้ในระบบเวลาเข้างาน' };
  ATD_CENTRAL_SESSION_ = {
    userType: profile.userType, username: profile.username || profile.stgeName || profile.name,
    name: profile.name || profile.stgeName || profile.username, stgeName: profile.stgeName || '',
    team: profile.team || '', role: profile.role || '', issuedAt: Date.now()
  };
  profile.sessionToken = 'ace-central';
  if (name === 'getCentralUser') return { success: true, user: profile };
  const callArgs = Array.isArray(args) ? args.slice(0, 12) : [];
  return globalThis[api[name]].apply(null, callArgs);
}
