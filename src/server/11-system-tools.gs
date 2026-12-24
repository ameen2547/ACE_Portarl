// =====================================================================
// 🧰 เครื่องมือระบบ (Super Admin): ตั้งค่าไฟล์ข้อมูล, สำรองข้อมูล, บันทึก Error
// =====================================================================

// ---------- ตั้งค่า ID ของ Spreadsheet / โฟลเดอร์ Drive ----------
// ค่าเริ่มต้นยังเป็น ID เดิมในโค้ด ระบบจะใช้ค่าที่ Super Admin บันทึกไว้ใน
// Script Properties ก่อน ทำให้เปลี่ยนไฟล์หรือแยกไฟล์ทดสอบได้โดยไม่ต้องแก้โค้ด
var ACE_VJ_ROSTER_SOURCE_ID_ = '1V1RN0Vk9j_cSNVjenbidmY22x8V5SyXGSVvylW0yGic';
var ACE_RESOURCE_CONFIG_PROPERTY_ = 'ACE_RESOURCE_IDS_V1';
var ACE_RESOURCE_OVERRIDES_ = null;

function aceResourceDefinitions_() {
  return [
    { key: 'vjRoster', label: 'แหล่งบัญชี VJ / MC (vj mc all)', type: 'spreadsheet', defaultId: ACE_VJ_ROSTER_SOURCE_ID_ },
    { key: 'userMapping', label: 'ฐานข้อมูล User Mapping และ Gift_Details', type: 'spreadsheet', defaultId: USER_MAPPING_DATABASE_ID },
    { key: 'attendance', label: 'ไฟล์เวลาเข้า–ออกงาน (Attendance_Logs)', type: 'spreadsheet', defaultId: ATTENDANCE_SOURCE_SPREADSHEET_ID },
    { key: 'teamStatus', label: 'สถานะทีมและรายชื่อทีมปัจจุบัน', type: 'spreadsheet', defaultId: ACE_TEAM_STATUS_DATABASE_ID_ },
    { key: 'accountSound', label: 'Account Sound', type: 'spreadsheet', defaultId: ACE_ACCOUNT_SOUND_DATABASE_ID_ },
    { key: 'opReport', label: 'รายงาน OP และตรวจยอดรายวัน', type: 'spreadsheet', defaultId: ACE_OPERATIONAL_REPORT_SOURCE_ID_ },
    { key: 'backgroundFolder', label: 'โฟลเดอร์ Drive สำหรับรูปพื้นหลังและรูปประกาศ', type: 'folder', defaultId: ACE_PORTAL_BACKGROUND_FOLDER_ID_ }
  ];
}

function aceResourceDefinition_(key) {
  var defs = aceResourceDefinitions_();
  for (var i = 0; i < defs.length; i++) if (defs[i].key === key) return defs[i];
  return null;
}

function aceReadResourceOverrides_() {
  try {
    var raw = aceScriptProps_().getProperty(ACE_RESOURCE_CONFIG_PROPERTY_);
    var parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    return {};
  }
}

function aceIsDriveId_(value) {
  return /^[A-Za-z0-9_-]{20,120}$/.test(cleanStr_(value));
}

/** รับ ID หรือ URL ของ Google Sheets / Drive แล้วคืนเฉพาะ ID */
function aceExtractDriveId_(input) {
  var text = cleanStr_(input);
  if (!text) return '';
  var patterns = [/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,120})/, /\/folders\/([A-Za-z0-9_-]{20,120})/, /\/file\/d\/([A-Za-z0-9_-]{20,120})/, /\/d\/([A-Za-z0-9_-]{20,120})/, /[?&]id=([A-Za-z0-9_-]{20,120})/];
  for (var i = 0; i < patterns.length; i++) {
    var match = text.match(patterns[i]);
    if (match) return match[1];
  }
  return aceIsDriveId_(text) ? text : '';
}

function aceResourceId_(key) {
  var def = aceResourceDefinition_(key);
  if (!def) throw new Error('ไม่รู้จักการตั้งค่าไฟล์: ' + key);
  if (ACE_RESOURCE_OVERRIDES_ === null) ACE_RESOURCE_OVERRIDES_ = aceReadResourceOverrides_();
  var ids = ACE_RESOURCE_OVERRIDES_.ids || {};
  var id = cleanStr_(ids[key]);
  return aceIsDriveId_(id) ? id : def.defaultId;
}

function aceOpenSpreadsheet_(key) {
  return SpreadsheetApp.openById(aceResourceId_(key));
}

function aceProbeResource_(def, id) {
  try {
    if (def.type === 'folder') return { ok: true, name: DriveApp.getFolderById(id).getName() };
    var ss = SpreadsheetApp.openById(id);
    if (def.key === 'vjRoster') {
      var roster = ss.getSheetByName('vj mc all');
      if (!roster || roster.getLastColumn() < 14) return { ok: false, message: 'ไม่พบชีต vj mc all หรือคอลัมน์บัญชีไม่ครบ' };
      var headers = roster.getRange(1, 1, 1, roster.getLastColumn()).getDisplayValues()[0];
      var schema = getVJAccountSchema_(headers);
      if (schema.password < 0 || schema.employeeId < 0 || !headers.some(function(h) { return cleanStr_(h).toUpperCase().replace(/[\s_-]+/g, '') === 'EMPLOYMENTSTATUS'; })) {
        return { ok: false, message: 'ต้องมีหัวคอลัมน์ PASSWORD, EMPLOYEE ID และ EMPLOYMENT_STATUS' };
      }
    }
    return { ok: true, name: ss.getName(), sheetCount: ss.getSheets().length };
  } catch (err) {
    return { ok: false, message: 'เปิดไม่ได้ ตรวจสอบว่า ID ถูกต้องและบัญชีเจ้าของสคริปต์มีสิทธิ์เข้าถึง' };
  }
}

function getSystemResourceSettings(sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  ACE_RESOURCE_OVERRIDES_ = aceReadResourceOverrides_();
  var ids = ACE_RESOURCE_OVERRIDES_.ids || {};
  var main = SpreadsheetApp.getActiveSpreadsheet();
  return {
    success: true,
    mainSpreadsheet: { id: main.getId(), name: main.getName(), url: main.getUrl() },
    updatedAt: cleanStr_(ACE_RESOURCE_OVERRIDES_.updatedAt),
    updatedBy: cleanStr_(ACE_RESOURCE_OVERRIDES_.updatedBy),
    resources: aceResourceDefinitions_().map(function(def) {
      var custom = aceIsDriveId_(ids[def.key]) ? cleanStr_(ids[def.key]) : '';
      return { key: def.key, label: def.label, type: def.type, defaultId: def.defaultId, currentId: custom || def.defaultId, isCustom: !!custom && custom !== def.defaultId };
    })
  };
}

function testSystemResource(key, idOrUrl, sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var def = aceResourceDefinition_(cleanStr_(key));
  if (!def) return { success: false, message: 'ไม่รู้จักรายการนี้' };
  var id = aceExtractDriveId_(idOrUrl) || def.defaultId;
  var probe = aceProbeResource_(def, id);
  return probe.ok ? { success: true, id: id, name: probe.name, sheetCount: probe.sheetCount || 0 } : { success: false, id: id, message: probe.message };
}

/** updates = { key: 'ID หรือ URL' } ค่าว่างหมายถึงกลับไปใช้ค่าเริ่มต้น */
function saveSystemResourceSettings(updates, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  if (!updates || typeof updates !== 'object') return { success: false, message: 'ข้อมูลไม่ถูกต้อง' };
  var current = aceReadResourceOverrides_();
  var ids = current.ids && typeof current.ids === 'object' ? current.ids : {};
  var changes = [];
  var keys = Object.keys(updates);
  for (var i = 0; i < keys.length; i++) {
    var def = aceResourceDefinition_(keys[i]);
    if (!def) continue;
    var raw = cleanStr_(updates[keys[i]]);
    var id = raw ? aceExtractDriveId_(raw) : '';
    if (raw && !id) return { success: false, message: def.label + ': รูปแบบ ID หรือ URL ไม่ถูกต้อง' };
    if (!id || id === def.defaultId) {
      if (ids[def.key]) changes.push(def.label + ' → ค่าเริ่มต้น');
      delete ids[def.key];
      continue;
    }
    if (ids[def.key] === id) continue;
    var probe = aceProbeResource_(def, id);
    if (!probe.ok) return { success: false, message: def.label + ': ' + probe.message };
    ids[def.key] = id;
    changes.push(def.label + ' → ' + probe.name);
  }
  var next = { ids: ids, updatedAt: Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss'), updatedBy: auth.session.userName };
  aceScriptProps_().setProperty(ACE_RESOURCE_CONFIG_PROPERTY_, JSON.stringify(next));
  ACE_RESOURCE_OVERRIDES_ = next;
  if (changes.length) writeLog_('ADMIN', auth.session.userName, 'RESOURCE_SETTINGS_UPDATED', 'เปลี่ยนไฟล์ข้อมูล: ' + changes.join(', ').slice(0, 900), ipAddress, deviceInfo);
  var result = getSystemResourceSettings(sessionToken, ipAddress);
  result.message = changes.length ? 'บันทึกแล้ว ' + changes.length + ' รายการ มีผลกับคำขอถัดไปทันที' : 'ไม่มีรายการที่เปลี่ยน';
  return result;
}

// ---------- สำรองข้อมูลอัตโนมัติทุกคืน ----------
var ACE_BACKUP_SETTINGS_PROPERTY_ = 'ACE_BACKUP_SETTINGS_V1';
var ACE_BACKUP_TRIGGER_HANDLER_ = 'runAceNightlyBackup';
var ACE_BACKUP_FILE_PREFIX_ = 'ACE Backup ';
var ACE_BACKUP_FOLDER_NAME_ = 'ACE Content Portal Backups';
var ACE_BACKUP_SOURCES_ = ['main', 'vjRoster', 'userMapping', 'teamStatus', 'accountSound', 'opReport', 'attendance'];

function aceDefaultBackupSettings_() {
  return { enabled: false, hour: 2, retentionDays: 30, folderId: '', sources: ['main', 'userMapping', 'teamStatus'], lastRunAt: '', lastStatus: '', lastMessage: '' };
}

function aceReadBackupSettings_() {
  var settings = aceDefaultBackupSettings_();
  try {
    var saved = JSON.parse(aceScriptProps_().getProperty(ACE_BACKUP_SETTINGS_PROPERTY_) || '{}');
    Object.keys(settings).forEach(function(key) { if (saved[key] !== undefined) settings[key] = saved[key]; });
  } catch (ignore) {}
  settings.enabled = settings.enabled === true;
  settings.hour = Math.max(0, Math.min(23, Math.floor(Number(settings.hour) || 0)));
  settings.retentionDays = Math.max(3, Math.min(365, Math.floor(Number(settings.retentionDays) || 30)));
  settings.sources = (Array.isArray(settings.sources) ? settings.sources : []).filter(function(key) { return ACE_BACKUP_SOURCES_.indexOf(key) >= 0; });
  if (!settings.sources.length) settings.sources = ['main'];
  return settings;
}

function aceWriteBackupSettings_(settings) {
  aceScriptProps_().setProperty(ACE_BACKUP_SETTINGS_PROPERTY_, JSON.stringify(settings));
}

function aceBackupSourceSpreadsheetId_(key) {
  if (key === 'main') return SpreadsheetApp.getActiveSpreadsheet().getId();
  return aceResourceId_(key);
}

function aceBackupSourceLabel_(key) {
  if (key === 'main') return 'ไฟล์หลักของระบบ (KPI, รายชื่อ, Logs)';
  var def = aceResourceDefinition_(key);
  return def ? def.label : key;
}

function aceGetBackupFolder_(settings) {
  if (aceIsDriveId_(settings.folderId)) {
    try { return DriveApp.getFolderById(settings.folderId); } catch (ignore) {}
  }
  var found = DriveApp.getFoldersByName(ACE_BACKUP_FOLDER_NAME_);
  var folder = found.hasNext() ? found.next() : DriveApp.createFolder(ACE_BACKUP_FOLDER_NAME_);
  settings.folderId = folder.getId();
  return folder;
}

/** ตั้ง/ลบ trigger รายวันให้ตรงกับการตั้งค่า */
function aceSyncDailyTrigger_(handler, enabled, hour) {
  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if (trigger.getHandlerFunction() === handler) ScriptApp.deleteTrigger(trigger);
  });
  if (enabled) ScriptApp.newTrigger(handler).timeBased().everyDays(1).atHour(hour).inTimezone('Asia/Bangkok').create();
}

/** ลบไฟล์สำรองที่เก่ากว่าระยะเวลาที่กำหนด (ย้ายไปถังขยะ กู้คืนได้อีก 30 วัน) */
function aceCleanupOldBackups_(folder, retentionDays, now) {
  var cutoff = (now || new Date()).getTime() - retentionDays * 24 * 60 * 60 * 1000;
  var removed = 0;
  var files = folder.getFiles();
  while (files.hasNext()) {
    var file = files.next();
    if (file.getName().indexOf(ACE_BACKUP_FILE_PREFIX_) !== 0) continue;
    if (file.getDateCreated().getTime() < cutoff) { file.setTrashed(true); removed++; }
  }
  return removed;
}

function aceRunBackup_(settings, actor) {
  var folder = aceGetBackupFolder_(settings);
  var stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HHmm');
  var copied = [], failed = [], seen = {};
  settings.sources.forEach(function(key) {
    var id = '';
    try {
      id = aceBackupSourceSpreadsheetId_(key);
      if (seen[id]) return; // หลายรายการใช้ไฟล์เดียวกัน สำรองครั้งเดียวพอ
      seen[id] = true;
      var source = DriveApp.getFileById(id);
      var copy = source.makeCopy(ACE_BACKUP_FILE_PREFIX_ + stamp + ' · ' + source.getName(), folder);
      copied.push({ source: aceBackupSourceLabel_(key), name: copy.getName(), url: copy.getUrl() });
    } catch (err) {
      failed.push(aceBackupSourceLabel_(key));
      aceRecordError_('SERVER', 'aceRunBackup_', err, actor, 'สำรองไฟล์ ' + key + ' ไม่สำเร็จ');
    }
  });
  var removed = 0;
  try { removed = aceCleanupOldBackups_(folder, settings.retentionDays); } catch (cleanupErr) { aceRecordError_('SERVER', 'aceCleanupOldBackups_', cleanupErr, actor, ''); }
  settings.lastRunAt = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
  settings.lastStatus = failed.length ? (copied.length ? 'PARTIAL' : 'FAILED') : 'OK';
  settings.lastMessage = 'สำรอง ' + copied.length + ' ไฟล์' + (failed.length ? ' · ไม่สำเร็จ: ' + failed.join(', ') : '') + (removed ? ' · ลบไฟล์เก่า ' + removed + ' ไฟล์' : '');
  aceWriteBackupSettings_(settings);
  writeLog_('SYSTEM', actor || 'SYSTEM', 'DATA_BACKUP', settings.lastMessage, '-', '-');
  return { copied: copied, failed: failed, removed: removed };
}

/** ตัวจัดการ trigger รายคืน; เรียกซ้ำภายใน 20 ชั่วโมงจะถูกข้าม */
function runAceNightlyBackup() {
  var settings = aceReadBackupSettings_();
  if (!settings.enabled) return { success: false, message: 'ยังไม่ได้เปิดการสำรองอัตโนมัติ' };
  var props = aceScriptProps_();
  var last = Number(props.getProperty('ACE_BACKUP_LAST_AUTO_RUN') || 0);
  if (Date.now() - last < 20 * 60 * 60 * 1000) return { success: false, message: 'สำรองข้อมูลไปแล้ววันนี้' };
  var lock = aceAcquireJob_('BACKUP', 1800, 30000);
  if (!lock) return { success: false, message: 'กำลังสำรองข้อมูลอยู่' };
  try {
    props.setProperty('ACE_BACKUP_LAST_AUTO_RUN', String(Date.now()));
    aceRunBackup_(settings, 'SYSTEM');
    return { success: true };
  } finally {
    lock.releaseLock();
  }
}

function aceListBackups_(settings, limit) {
  if (!aceIsDriveId_(settings.folderId)) return [];
  var list = [];
  try {
    var files = DriveApp.getFolderById(settings.folderId).getFiles();
    while (files.hasNext()) {
      var file = files.next();
      if (file.getName().indexOf(ACE_BACKUP_FILE_PREFIX_) !== 0) continue;
      list.push({ name: file.getName(), url: file.getUrl(), createdAt: Utilities.formatDate(file.getDateCreated(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm'), sizeMb: Math.round((file.getSize() || 0) / 104857.6) / 10 });
    }
  } catch (ignore) {}
  list.sort(function(a, b) { return a.createdAt < b.createdAt ? 1 : -1; });
  return list.slice(0, limit || 60);
}

function aceBackupSettingsResponse_(settings) {
  var folderUrl = '';
  if (aceIsDriveId_(settings.folderId)) { try { folderUrl = DriveApp.getFolderById(settings.folderId).getUrl(); } catch (ignore) {} }
  return {
    success: true,
    settings: settings,
    folderUrl: folderUrl,
    sourceOptions: ACE_BACKUP_SOURCES_.map(function(key) { return { key: key, label: aceBackupSourceLabel_(key) }; }),
    backups: aceListBackups_(settings, 60)
  };
}

function getBackupSettingsForAdmin(sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  return aceBackupSettingsResponse_(aceReadBackupSettings_());
}

function saveBackupSettingsForAdmin(payload, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  payload = payload && typeof payload === 'object' ? payload : {};
  var settings = aceReadBackupSettings_();
  settings.enabled = payload.enabled === true;
  var hour = Number(payload.hour), days = Number(payload.retentionDays);
  if (!isFinite(hour) || hour < 0 || hour > 23 || Math.floor(hour) !== hour) return { success: false, message: 'เวลาสำรองต้องเป็น 0–23 นาฬิกา' };
  if (!isFinite(days) || days < 3 || days > 365 || Math.floor(days) !== days) return { success: false, message: 'เก็บย้อนหลังได้ 3–365 วัน' };
  settings.hour = hour;
  settings.retentionDays = days;
  var sources = (Array.isArray(payload.sources) ? payload.sources : []).filter(function(key) { return ACE_BACKUP_SOURCES_.indexOf(key) >= 0; });
  if (!sources.length) return { success: false, message: 'เลือกไฟล์ที่ต้องการสำรองอย่างน้อย 1 รายการ' };
  settings.sources = sources;
  var folderInput = cleanStr_(payload.folder);
  if (folderInput) {
    var folderId = aceExtractDriveId_(folderInput);
    if (!folderId) return { success: false, message: 'รูปแบบ ID หรือ URL ของโฟลเดอร์ไม่ถูกต้อง' };
    try { DriveApp.getFolderById(folderId).getName(); } catch (err) { return { success: false, message: 'เปิดโฟลเดอร์ปลายทางไม่ได้ ตรวจสอบสิทธิ์ของบัญชีเจ้าของสคริปต์' }; }
    settings.folderId = folderId;
  }
  try {
    if (settings.enabled) aceGetBackupFolder_(settings);
    aceSyncDailyTrigger_(ACE_BACKUP_TRIGGER_HANDLER_, settings.enabled, settings.hour);
  } catch (err) {
    aceRecordError_('SERVER', 'saveBackupSettingsForAdmin', err, auth.session.userName, '');
    // เก็บการตั้งค่าไว้ก่อน แล้วให้เจ้าของสคริปต์รัน aceSetupPermissions ใน editor เพื่อติดตั้งตัวตั้งเวลา
    aceWriteBackupSettings_(settings);
    var pending = aceBackupSettingsResponse_(settings);
    pending.success = false;
    pending.message = 'บันทึกการตั้งค่าแล้ว แต่ตั้งเวลาอัตโนมัติไม่ได้ (' + aceErrorText_(err).slice(0, 160) + ') ให้เจ้าของสคริปต์เปิด Apps Script editor แล้วรันฟังก์ชัน aceSetupPermissions 1 ครั้ง';
    return pending;
  }
  aceWriteBackupSettings_(settings);
  writeLog_('ADMIN', auth.session.userName, 'BACKUP_SETTINGS_UPDATED', (settings.enabled ? 'เปิด' : 'ปิด') + 'สำรองข้อมูลอัตโนมัติ เวลา ' + settings.hour + ':00 เก็บ ' + settings.retentionDays + ' วัน', ipAddress, deviceInfo);
  var result = aceBackupSettingsResponse_(settings);
  result.message = settings.enabled ? 'เปิดสำรองข้อมูลทุกคืนเวลา ' + settings.hour + ':00 น. แล้ว' : 'ปิดการสำรองข้อมูลอัตโนมัติแล้ว';
  return result;
}

function runBackupNowForAdmin(sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var lock = aceAcquireJob_('BACKUP', 1800, 5000);
  if (!lock) return { success: false, message: 'มีการสำรองข้อมูลอยู่ กรุณารอสักครู่' };
  try {
    var settings = aceReadBackupSettings_();
    var outcome = aceRunBackup_(settings, auth.session.userName);
    var result = aceBackupSettingsResponse_(settings);
    result.success = outcome.copied.length > 0;
    result.message = settings.lastMessage;
    return result;
  } finally {
    lock.releaseLock();
  }
}

// ---------- ขอสิทธิ์และติดตั้งตัวตั้งเวลา (รันจาก editor) ----------
/**
 * เจ้าของสคริปต์รันฟังก์ชันนี้ 1 ครั้งใน Apps Script editor:
 * Google จะขอสิทธิ์ที่ระบบใช้ทั้งหมด (Sheets, Drive, Trigger, อีเมล, UrlFetch)
 * แล้วติดตั้งตัวตั้งเวลาสำรองข้อมูลและรายงานอีเมลตามที่ตั้งค่าไว้ในหน้าเว็บ
 * ไม่ส่งอีเมลและไม่สำรองข้อมูลระหว่างรัน
 */
function aceSetupPermissions() {
  var lines = [];
  lines.push('ไฟล์หลัก: ' + SpreadsheetApp.getActiveSpreadsheet().getName());
  lines.push('Drive: ' + DriveApp.getRootFolder().getName());
  lines.push('อีเมลที่ส่งได้วันนี้: ' + MailApp.getRemainingDailyQuota());
  lines.push('Trigger เดิม: ' + ScriptApp.getProjectTriggers().length);
  ScriptApp.getOAuthToken();
  // DocumentApp: ใช้สร้างไฟล์ PDF / Word ตอนส่งออกรายงาน (ขอสิทธิ์ Google Docs)
  lines.push('Google Docs (ส่งออก PDF/Word): ' + (typeof DocumentApp !== 'undefined' && DocumentApp.ParagraphHeading ? 'OK' : 'ไม่พร้อม'));
  try { UrlFetchApp.fetch('https://www.google.com/generate_204', { muteHttpExceptions: true }); lines.push('UrlFetch: OK'); } catch (fetchErr) { lines.push('UrlFetch: ' + aceErrorText_(fetchErr)); }
  var backup = aceReadBackupSettings_();
  if (backup.enabled) aceGetBackupFolder_(backup);
  aceSyncDailyTrigger_(ACE_BACKUP_TRIGGER_HANDLER_, backup.enabled, backup.hour);
  aceWriteBackupSettings_(backup);
  lines.push('สำรองข้อมูลอัตโนมัติ: ' + (backup.enabled ? 'เปิด เวลา ' + backup.hour + ':00' : 'ปิด'));
  var report = aceReadReportSettings_();
  aceSyncDailyTrigger_(ACE_REPORT_TRIGGER_HANDLER_, report.enabled, report.hour);
  lines.push('รายงานอีเมล: ' + (report.enabled ? 'เปิด ' + report.frequency + ' เวลา ' + report.hour + ':00' : 'ปิด'));
  var alerts = aceReadAlertSettings_();
  aceSyncDailyTrigger_(ACE_ALERT_TRIGGER_HANDLER_, alerts.enabled, alerts.hour);
  lines.push('แจ้งเตือนรายวัน (อีเมล/LINE/เตือน VJ): ' + (alerts.enabled ? 'เปิด เวลา ' + alerts.hour + ':00' : 'ปิด'));
  // อีเมลเตือนก่อนบัญชี VJ ถูกระงับเพราะไม่เข้าใช้งาน (ทุกวัน 09:00 ทำงานเฉพาะเมื่อเปิดระงับอัตโนมัติ)
  aceSyncDailyTrigger_(ACE_LOCK_WARNING_TRIGGER_HANDLER_, true, 9);
  lines.push('อีเมลเตือนก่อนถูกล็อก: ติดตั้งแล้ว ทุกวัน 09:00 (' + (getInactiveBlockPolicy_().enabled ? 'ระงับอัตโนมัติเปิดอยู่' : 'ระงับอัตโนมัติปิดอยู่ จะยังไม่ส่ง') + ')');
  // ล้างแคชข้อมูลทันทีเมื่อมีการแทรก/ลบแถว คอลัมน์ หรือชีต (การแก้เซลล์ใช้ onEdit อยู่แล้ว)
  try { lines.push('ล้างแคชเมื่อโครงสร้างชีตเปลี่ยน (onChange): ' + aceEnsureChangeTrigger_()); } catch (changeErr) { lines.push('ล้างแคชเมื่อโครงสร้างชีตเปลี่ยน: ' + aceErrorText_(changeErr)); }
  lines.push('ลิงก์เว็บแอปสำหรับอีเมลรีเซ็ตรหัสผ่าน: ' + (aceWebAppUrl_() || 'ยังไม่ได้ Deploy เป็นเว็บแอป'));
  var message = 'ตั้งค่าสิทธิ์เรียบร้อย\n' + lines.join('\n');
  console.log(message);
  return message;
}

// ---------- บันทึก Error ----------
// เก็บใน System_Errors ของไฟล์หลัก รวม Error ที่ซ้ำกันเป็นแถวเดียวและนับจำนวน
var ACE_ERROR_SHEET_NAME_ = 'System_Errors';
var ACE_ERROR_HEADERS_ = ['First_Seen', 'Last_Seen', 'Source', 'Where', 'Message', 'Detail', 'User', 'Count'];
var ACE_ERROR_HOURLY_LIMIT_ = 300;

function aceErrorText_(error) {
  if (error === null || error === undefined) return '';
  if (typeof error === 'string') return error;
  return String(error.message || error.toString && error.toString() || error);
}

/** ชื่อฟังก์ชันที่เรียก (ข้าม frame ของตัวบันทึกเอง) */
function aceCallerName_(depth) {
  try {
    var lines = String(new Error().stack || '').split('\n');
    var frames = [];
    lines.forEach(function(line) { var m = line.match(/at\s+([A-Za-z0-9_$.]+)\s*\(/); if (m) frames.push(m[1]); });
    var skip = ['aceCallerName_', 'aceRecordError_', 'aceCaptureServerError_', 'aceLog_'];
    frames = frames.filter(function(name) { return skip.indexOf(name) < 0; });
    return frames[depth || 0] || '-';
  } catch (ignore) {
    return '-';
  }
}

function aceGetErrorSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, ACE_ERROR_SHEET_NAME_);
  if (!sheet) {
    sheet = aceInsertSheet_(ss, ACE_ERROR_SHEET_NAME_);
    sheet.appendRow(ACE_ERROR_HEADERS_);
    sheet.getRange(1, 1, 1, ACE_ERROR_HEADERS_.length).setFontWeight('bold').setBackground('#fee2e2');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function aceErrorSignature_(source, where, message) {
  var text = [source, where, String(message || '').replace(/\d+/g, '#').slice(0, 160)].join('|');
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text);
  return Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, '').slice(0, 32);
}

/** บันทึก Error โดยไม่โยน Error ต่อ ใช้ได้ทุกที่ */
function aceRecordError_(source, where, error, userName, detail) {
  try {
    var message = aceErrorText_(error).slice(0, 500);
    if (!message) return;
    source = /^(SERVER|CLIENT|TRIGGER)$/.test(source) ? source : 'SERVER';
    where = cleanStr_(where || '-').slice(0, 80);
    var cache = CacheService.getScriptCache();
    var hourKey = 'ACE_ERR_HOUR_' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMddHH');
    var hourly = Number(cache.get(hourKey)) || 0;
    if (hourly >= ACE_ERROR_HOURLY_LIMIT_) return;
    cache.put(hourKey, String(hourly + 1), 3700);
    var stack = error && error.stack ? String(error.stack).split('\n').slice(0, 4).join(' | ') : '';
    var info = [cleanStr_(detail), stack].filter(String).join(' | ').slice(0, 900);
    var now = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    var signature = aceErrorSignature_(source, where, message);
    var rowKey = 'ACE_ERR_ROW_' + signature;
    var sheet = aceGetErrorSheet_();
    var cachedRow = Number(cache.get(rowKey)) || 0;
    if (cachedRow > 1 && cachedRow <= sheet.getLastRow()) {
      var countCell = sheet.getRange(cachedRow, 8);
      var whereCell = sheet.getRange(cachedRow, 4).getValue();
      if (cleanStr_(whereCell) === where) {
        sheet.getRange(cachedRow, 2).setValue(now);
        countCell.setValue((Number(countCell.getValue()) || 1) + 1);
        return;
      }
    }
    sheet.appendRow([now, now, source, where, message, info, cleanStr_(userName || '-').slice(0, 80), 1]);
    cache.put(rowKey, String(sheet.getLastRow()), 6 * 60 * 60);
  } catch (ignore) {
    try { Logger.log('aceRecordError_ failed: ' + ignore); } catch (ignore2) {}
  }
}

/** ใช้ใน catch ที่ส่ง Error กลับไปให้ผู้ใช้ เพื่อให้แอดมินเห็นในหน้า Error */
function aceCaptureServerError_(error, detail) {
  aceRecordError_('SERVER', aceCallerName_(0), error, '', detail || '');
}

/** แทน Logger.log: เขียน log ตามเดิม และบันทึกข้อความที่เป็น Error ลงหน้า Error */
function aceLog_(message) {
  try { Logger.log(message); } catch (ignore) {}
  var text = aceErrorText_(message);
  if (/error|fail|exception|ไม่สำเร็จ|ผิดพลาด|ไม่พบชีต/i.test(text)) aceRecordError_('SERVER', aceCallerName_(0), text, '', '');
}

/** หน้าเว็บส่ง Error ที่เกิดฝั่งผู้ใช้ หรือคำขอที่เซิร์ฟเวอร์ล้มเหลว (จำกัดจำนวนต่อชั่วโมง) */
function reportClientError(payload, sessionToken) {
  try {
    payload = payload && typeof payload === 'object' ? payload : {};
    var session = sessionToken ? readSession_(sessionToken) : null;
    var kind = cleanStr_(payload.kind) === 'server-call' ? 'SERVER' : 'CLIENT';
    var where = cleanStr_(payload.where).replace(/[^A-Za-z0-9_$.:\/ -]/g, '').slice(0, 80) || '-';
    var message = cleanStr_(payload.message).slice(0, 400);
    if (!message) return { success: false };
    var detail = (kind === 'SERVER' ? 'คำขอจากหน้าเว็บล้มเหลว' : 'หน้าเว็บ') + (payload.view ? ' · หน้า ' + cleanStr_(payload.view).slice(0, 40) : '') + (payload.detail ? ' · ' + cleanStr_(payload.detail).slice(0, 300) : '');
    aceRecordError_(kind, where, message, session ? session.userName : '', detail);
    return { success: true };
  } catch (err) {
    return { success: false };
  }
}

function getSystemErrorsForAdmin(options, sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  options = options && typeof options === 'object' ? options : {};
  var source = cleanStr_(options.source).toUpperCase();
  var query = cleanStr_(options.query).toLowerCase().slice(0, 80);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, ACE_ERROR_SHEET_NAME_);
  if (!sheet || sheet.getLastRow() < 2) return { success: true, list: [], total: 0, last24h: 0, occurrences24h: 0 };
  var lastRow = sheet.getLastRow();
  var start = Math.max(2, lastRow - 1999);
  var rows = sheet.getRange(start, 1, lastRow - start + 1, ACE_ERROR_HEADERS_.length).getDisplayValues();
  var dayAgo = Utilities.formatDate(new Date(Date.now() - 24 * 60 * 60 * 1000), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
  var last24h = 0, occurrences24h = 0;
  var list = [];
  for (var i = rows.length - 1; i >= 0; i--) {
    var r = rows[i];
    var item = { firstSeen: r[0], lastSeen: r[1], source: r[2], where: r[3], message: r[4], detail: r[5], user: r[6], count: Number(r[7]) || 1 };
    if (item.lastSeen >= dayAgo) { last24h++; occurrences24h += item.count; }
    if (source && item.source !== source) continue;
    if (query && (item.where + ' ' + item.message + ' ' + item.user).toLowerCase().indexOf(query) < 0) continue;
    list.push(item);
  }
  list.sort(function(a, b) { return a.lastSeen < b.lastSeen ? 1 : -1; });
  return { success: true, list: list.slice(0, 300), total: list.length, last24h: last24h, occurrences24h: occurrences24h };
}

function clearSystemErrorsForAdmin(sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var sheet = aceSheetByName_(SpreadsheetApp.getActiveSpreadsheet(), ACE_ERROR_SHEET_NAME_);
  if (sheet && sheet.getLastRow() > 1) sheet.deleteRows(2, sheet.getLastRow() - 1);
  writeLog_('ADMIN', auth.session.userName, 'SYSTEM_ERRORS_CLEARED', 'ล้างรายการ Error ทั้งหมด', ipAddress, deviceInfo);
  return { success: true, list: [], total: 0, last24h: 0, occurrences24h: 0, message: 'ล้างรายการแล้ว' };
}

