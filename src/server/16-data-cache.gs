// =====================================================================
// ⚡ แคชข้อมูลจากชีต (อ่านเร็ว + ล้างแคชทันทีเมื่อมีการแก้ไข)
//
// 1) แคชในหน่วยความจำของการเรียกครั้งเดียว: ฟังก์ชันหลายตัวในคำขอเดียวกัน
//    อ่านชีตเดิมซ้ำได้โดยไม่ต้องไปที่ CacheService/Sheets อีก
// 2) แคชใน CacheService (สูงสุด 5 นาที) แยกตาม "รุ่น" (generation) ของแต่ละชีต
//    - ระบบเขียนชีต -> เรียก aceTouchSheet_() เปลี่ยนรุ่น แคชเก่าจะไม่ถูกใช้อีก
//    - คนแก้ชีตเอง -> simple trigger onEdit() เปลี่ยนรุ่นของชีตนั้น
//    - แทรก/ลบแถว/คอลัมน์/ชีต -> trigger onChange (ติดตั้งใน aceSetupPermissions)
//      เปลี่ยนรุ่นรวมของทุกชีต
//    - จำนวนแถว/คอลัมน์ยังอยู่ในคีย์ จึงเพิ่มแถวใหม่แล้วเห็นทันทีเหมือนเดิม
// 3) คอลัมน์รหัสผ่าน/PIN ไม่ถูกเก็บในแคชเลย (ทุกกลุ่ม)
// =====================================================================
var ACE_READ_CACHE_VERSION_ = 'ACE_READ_V4';
var ACE_GLOBAL_GEN_KEY_ = 'ACE_SGEN_ALL_V1';
var ACE_GEN_TTL_SECONDS_ = 6 * 60 * 60;
var ACE_READ_MAX_TTL_SECONDS_ = 300;
var ACE_EXEC_MEMO_ = {};
var ACE_SHEET_GEN_MEMO_ = {};
var ACE_SHEET_OBJ_MEMO_ = {};
var ACE_PROPS_MEMO_ = {};
var ACE_GEN_PREFETCHED_ = {};
var ACE_MISSING_SHEETS_ = {};
var ACE_MISSING_SHEETS_TTL_SECONDS_ = 600;
var ACE_DIMS_KEY_PREFIX_ = 'ACE_SDIM_V1_';
// ชีตที่ถูกอ่านเกือบทุกคำขอ: ดึง "รุ่น" + ขนาดของทุกชีตนี้ด้วย getAll ครั้งเดียว
var ACE_HOT_SHEETS_ = ['Access_Control', 'User_Login_Tracking', 'vj mc all', 'KPI_Targets', 'Announcements', 'Announcement_Reads',
  'System_Updates', 'Attendance_Logs', 'Leave_Requests', 'Shift_Calendar', 'VJ_Profiles', 'Admins', 'Admin_Permissions', 'Team_Status', 'Team Data'];
// ค่าตั้งค่าที่อ่านบ่อยแต่แทบไม่เปลี่ยน: อ่าน PropertiesService ครั้งเดียวต่อคำขอ
var ACE_MEMO_PROPERTY_KEYS_ = ['ACE_SESSION_POLICY_V1', 'ACE_INACTIVE_BLOCK_POLICY_V1', 'ACE_LOGIN_TRACKING_SETTINGS_V2'];

/**
 * ล้างแคชในหน่วยความจำ (ใช้ในเทสต์ และหลังเขียนชีต)
 * keepObjects=true: หลังเขียนชีต ล้างเฉพาะข้อมูล แต่ยังจำอ็อบเจ็กต์ชีตและค่าตั้งค่าไว้
 */
function aceResetExecutionMemo_(keepObjects) {
  ACE_EXEC_MEMO_ = {};
  ACE_SHEET_GEN_MEMO_ = {};
  ACE_GEN_PREFETCHED_ = {};
  if (!keepObjects) { ACE_SHEET_OBJ_MEMO_ = {}; ACE_PROPS_MEMO_ = {}; ACE_MISSING_SHEETS_ = {}; }
}

/**
 * getSheetByName แบบจำผลไว้ทั้งคำขอ (แต่ละครั้งของ Apps Script ใช้เวลา ~20-30 ms
 * และฟังก์ชันหลายตัวถามชีตเดิมซ้ำ เช่น "vj mc all" 4 ครั้งต่อการเปิดแดชบอร์ด)
 */
function aceSheetByName_(spreadsheet, name) {
  if (!spreadsheet) return null;
  var id = spreadsheet.getId ? aceSpreadsheetIdOf_(spreadsheet) : '';
  if (!id) return spreadsheet.getSheetByName(name);
  var key = id + '\u0001' + name;
  if (Object.prototype.hasOwnProperty.call(ACE_SHEET_OBJ_MEMO_, key)) return ACE_SHEET_OBJ_MEMO_[key];
  // ชื่อสำรองที่ไม่มีอยู่จริง (เช่น "team data", "Attendance") ถูกถามทุกคำขอ: จำผล "ไม่พบ" ไว้ในแคช 10 นาที
  aceSheetGen_(id, ACE_HOT_SHEETS_[0]);
  var missing = ACE_MISSING_SHEETS_[id] || {};
  if (missing[name]) { ACE_SHEET_OBJ_MEMO_[key] = null; return null; }
  var sheet = spreadsheet.getSheetByName(name);
  ACE_SHEET_OBJ_MEMO_[key] = sheet || null;
  if (!sheet) {
    missing[name] = 1;
    ACE_MISSING_SHEETS_[id] = missing;
    try { CacheService.getScriptCache().put(aceMissingSheetsKey_(id), JSON.stringify(missing), ACE_MISSING_SHEETS_TTL_SECONDS_); } catch (ignore) {}
  }
  return sheet;
}

function aceMissingSheetsKey_(spreadsheetId) {
  return aceCacheSafeKey_('ACE_NOSHEET_V1_' + spreadsheetId);
}

/** ลืมรายการ "ไม่พบชีต" ทั้งหมด (สร้าง/ลบ/เปลี่ยนชื่อชีต) */
function aceForgetMissingSheets_(spreadsheetId) {
  ACE_SHEET_OBJ_MEMO_ = {};
  if (spreadsheetId) { delete ACE_MISSING_SHEETS_[spreadsheetId]; } else { ACE_MISSING_SHEETS_ = {}; }
  try {
    var cache = CacheService.getScriptCache();
    if (spreadsheetId) cache.remove(aceMissingSheetsKey_(spreadsheetId));
    else cache.remove(aceMissingSheetsKey_(aceSpreadsheetIdOf_(SpreadsheetApp.getActiveSpreadsheet())));
  } catch (ignore) {}
}

/** insertSheet + ลืมผล "ไม่พบชีต" ที่จำไว้ */
function aceInsertSheet_(spreadsheet, name, a, b) {
  var sheet = arguments.length > 3 ? spreadsheet.insertSheet(name, a, b) : arguments.length > 2 ? spreadsheet.insertSheet(name, a) : spreadsheet.insertSheet(name);
  aceForgetMissingSheets_(spreadsheet && spreadsheet.getId ? aceSpreadsheetIdOf_(spreadsheet) : '');
  return sheet;
}

/** จำนวนแถวของชีตที่รู้แล้วจากแคช (รุ่นเดียวกัน) หรือ null ถ้ายังไม่รู้ */
function aceKnownSheetRows_(sheet) {
  try {
    var parent = sheet.getParent ? sheet.getParent() : SpreadsheetApp.getActiveSpreadsheet();
    var id = aceSpreadsheetIdOf_(parent), name = String(sheet.getName());
    aceSheetGen_(id, name);
    var dims = ACE_SHEET_GEN_MEMO_['dims\u0001' + id + '\u0001' + name] || ACE_SHEET_GEN_MEMO_['sdims\u0001' + id + '\u0001' + name];
    return dims ? dims.rows : null;
  } catch (ignore) { return null; }
}

/**
 * PropertiesService ที่จำค่าตั้งค่า (นโยบายเซสชัน/การล็อก ฯลฯ) ไว้ทั้งคำขอ
 * คีย์อื่น (ตัวนับ ประวัติการส่ง ฯลฯ) อ่าน/เขียนสดเสมอ เพราะอาจถูกแก้ภายใน lock
 */
function aceScriptProps_() {
  var real = PropertiesService.getScriptProperties();
  var memoable = function(k) { return ACE_MEMO_PROPERTY_KEYS_.indexOf(k) >= 0; };
  var wrapper = {
    getProperty: function(k) {
      k = String(k);
      if (!memoable(k)) return real.getProperty(k);
      if (Object.prototype.hasOwnProperty.call(ACE_PROPS_MEMO_, k)) return ACE_PROPS_MEMO_[k];
      var v = real.getProperty(k);
      ACE_PROPS_MEMO_[k] = v;
      return v;
    },
    setProperty: function(k, v) { real.setProperty(k, v); delete ACE_PROPS_MEMO_[String(k)]; delete ACE_PROPS_MEMO_['\u0001all']; return wrapper; },
    deleteProperty: function(k) { real.deleteProperty(k); delete ACE_PROPS_MEMO_[String(k)]; delete ACE_PROPS_MEMO_['\u0001all']; return wrapper; },
    getProperties: function() {
      // ตารางเวลาประกาศอ่านค่าทั้งหมดทุกครั้งที่เปิดแดชบอร์ด: จำไว้จนกว่าจะมีการเขียน
      if (!ACE_PROPS_MEMO_['\u0001all']) ACE_PROPS_MEMO_['\u0001all'] = real.getProperties();
      var copy = {}, all = ACE_PROPS_MEMO_['\u0001all'];
      Object.keys(all).forEach(function(k) { copy[k] = all[k]; });
      return copy;
    },
    setProperties: function(o, deleteOthers) { real.setProperties(o, deleteOthers); ACE_PROPS_MEMO_ = {}; return wrapper; },
    getKeys: function() { return real.getKeys(); },
    deleteAllProperties: function() { real.deleteAllProperties(); ACE_PROPS_MEMO_ = {}; return wrapper; }
  };
  return wrapper;
}

/**
 * CacheService รับคีย์ยาวไม่เกิน 250 ตัวอักษร ชื่อชีตภาษาไทยเดิมถูกแทนเป็น "_" ทั้งหมด
 * ทำให้ "มกราคม 2569" กับ "มีนาคม 2569" ได้คีย์เดียวกัน จึงต่อท้ายด้วยแฮชของคีย์จริงเสมอ
 * เมื่อมีอักขระนอกเหนือ A-Z 0-9 _ -
 */
function aceCacheSafeKey_(raw) {
  raw = String(raw);
  if (/^[A-Za-z0-9_-]{1,200}$/.test(raw)) return raw;
  return raw.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 150) + '_h' + aceHash53_(raw) + aceHash53_(raw, 7919);
}

/** แฮช 53 บิต (cyrb53) ทำงานในหน่วยความจำ ไม่เรียกบริการของ Google */
function aceHash53_(text, seed) {
  var h1 = 0xdeadbeef ^ (seed || 0), h2 = 0x41c6ce57 ^ (seed || 0);
  for (var i = 0; i < text.length; i++) {
    var ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function aceSpreadsheetIdOf_(spreadsheet) {
  try { return spreadsheet && spreadsheet.getId ? String(spreadsheet.getId()) : 'active'; } catch (ignore) { return 'active'; }
}

function aceSheetGenKey_(spreadsheetId, sheetName) {
  return aceCacheSafeKey_('ACE_SGEN_' + spreadsheetId + '_' + sheetName);
}

function aceNewGen_() {
  return String(Date.now()) + String(Math.floor(Math.random() * 1000));
}

function aceSheetDimsKey_(spreadsheetId, sheetName) {
  return aceCacheSafeKey_(ACE_DIMS_KEY_PREFIX_ + spreadsheetId + '_' + sheetName);
}

/**
 * รุ่นปัจจุบันของชีต (รุ่นรวม + รุ่นของชีต) อ่านจากแคชครั้งเดียวต่อคำขอ
 * ครั้งแรกของคำขอดึงรุ่น + ขนาดของ "ชีตที่ใช้บ่อย" ทั้งหมดใน getAll เดียว
 */
function aceSheetGen_(spreadsheetId, sheetName) {
  var memoKey = spreadsheetId + '\u0001' + sheetName;
  if (ACE_SHEET_GEN_MEMO_[memoKey]) return ACE_SHEET_GEN_MEMO_[memoKey];
  var cache = CacheService.getScriptCache();
  var names = [sheetName];
  if (!ACE_GEN_PREFETCHED_[spreadsheetId]) {
    ACE_GEN_PREFETCHED_[spreadsheetId] = true;
    ACE_HOT_SHEETS_.forEach(function(name) { if (name !== sheetName) names.push(name); });
  }
  var keys = [ACE_GLOBAL_GEN_KEY_];
  names.forEach(function(name) { keys.push(aceSheetGenKey_(spreadsheetId, name), aceSheetDimsKey_(spreadsheetId, name)); });
  var prefetching = names.length > 1, missingKey = aceMissingSheetsKey_(spreadsheetId);
  if (prefetching) keys.push(missingKey);
  var found = {};
  try { found = cache.getAll(keys) || {}; } catch (ignore) { found = {}; }
  if (prefetching && !ACE_MISSING_SHEETS_[spreadsheetId]) {
    try { ACE_MISSING_SHEETS_[spreadsheetId] = found[missingKey] ? JSON.parse(found[missingKey]) : {}; } catch (ignore) { ACE_MISSING_SHEETS_[spreadsheetId] = {}; }
  }
  var globalGen = found[ACE_GLOBAL_GEN_KEY_], puts = {};
  // ถ้ารุ่นหายจากแคช (หมดอายุ/ถูกไล่ออก) ให้สร้างรุ่นใหม่ แคชเก่าทั้งหมดจะไม่ถูกใช้
  if (!globalGen) { globalGen = aceNewGen_(); puts[ACE_GLOBAL_GEN_KEY_] = globalGen; }
  names.forEach(function(name, i) {
    var sheetKey = keys[1 + i * 2], sheetGen = found[sheetKey];
    if (!sheetGen) {
      if (i > 0) return; // ชีตที่ดึงล่วงหน้าแต่ยังไม่มีรุ่น: สร้างเมื่อถูกอ่านจริง
      sheetGen = aceNewGen_(); puts[sheetKey] = sheetGen;
    }
    var gen = globalGen + '-' + sheetGen;
    var key = spreadsheetId + '\u0001' + name;
    ACE_SHEET_GEN_MEMO_[key] = gen;
    // ขนาดชีตที่บันทึกไว้ใช้ได้เฉพาะเมื่อยังเป็นรุ่นเดียวกัน (มีการแก้/แทรกแถว = รุ่นใหม่)
    var dims = String(found[keys[2 + i * 2]] || '').split('|');
    if (dims.length === 3 && dims[0] === gen) ACE_SHEET_GEN_MEMO_['sdims\u0001' + key] = { rows: Number(dims[1]) || 0, columns: Number(dims[2]) || 0 };
  });
  if (Object.keys(puts).length) { try { cache.putAll(puts, ACE_GEN_TTL_SECONDS_); } catch (ignore) {} }
  return ACE_SHEET_GEN_MEMO_[memoKey];
}

/**
 * เรียกหลังเขียนชีต: ให้ทุกคำขอถัดไปอ่านค่าใหม่จากชีต
 * flush ก่อนเปลี่ยนรุ่น เพื่อไม่ให้คำขออื่นอ่านค่าเก่าแล้วเก็บไว้ใต้รุ่นใหม่
 */
function aceTouchSheet_(sheet, skipFlush) {
  if (!sheet) return;
  if (!skipFlush) { try { SpreadsheetApp.flush(); } catch (ignore) {} }
  var parent = null;
  try { parent = sheet.getParent ? sheet.getParent() : SpreadsheetApp.getActiveSpreadsheet(); } catch (ignore) {}
  var spreadsheetId = aceSpreadsheetIdOf_(parent);
  var name = '';
  try { name = sheet.getName ? String(sheet.getName()) : ''; } catch (ignore) {}
  try { CacheService.getScriptCache().put(aceSheetGenKey_(spreadsheetId, name), aceNewGen_(), ACE_GEN_TTL_SECONDS_); } catch (ignore) {}
  aceResetExecutionMemo_(true);
}

function aceTouchSheetByName_(sheetName) {
  try {
    var sheet = aceSheetByName_(SpreadsheetApp.getActiveSpreadsheet(), sheetName);
    if (sheet) aceTouchSheet_(sheet);
  } catch (ignore) {}
}

/** เปลี่ยนรุ่นรวม: แคชของทุกชีตหมดอายุทันที */
function aceTouchAllSheets_() {
  try { CacheService.getScriptCache().put(ACE_GLOBAL_GEN_KEY_, aceNewGen_(), ACE_GEN_TTL_SECONDS_); } catch (ignore) {}
  aceResetExecutionMemo_(true);
}

/** Simple trigger: มีคนแก้เซลล์ในชีตเอง -> แคชของชีตนั้นหมดอายุ (ไม่ต้องขอสิทธิ์เพิ่ม) */
function onEdit(e) {
  try {
    var sheet = e && e.range && e.range.getSheet ? e.range.getSheet() : null;
    if (sheet) aceTouchSheet_(sheet, true);
  } catch (ignore) {}
}

/** Installable trigger (onChange): แทรก/ลบแถว คอลัมน์ หรือชีต -> ล้างแคชทุกชีต */
function aceOnSpreadsheetChange(e) {
  var type = cleanStr_(e && e.changeType).toUpperCase();
  if (type === 'EDIT' || type === 'FORMAT') return;
  if (type === 'INSERT_GRID' || type === 'REMOVE_GRID' || type === 'OTHER') aceForgetMissingSheets_();
  aceTouchAllSheets_();
}

/** ติดตั้ง trigger onChange ครั้งเดียว (เรียกจาก aceSetupPermissions) */
function aceEnsureChangeTrigger_() {
  var exists = ScriptApp.getProjectTriggers().some(function(t) { return t.getHandlerFunction && t.getHandlerFunction() === 'aceOnSpreadsheetChange'; });
  if (exists) return 'มีอยู่แล้ว';
  ScriptApp.newTrigger('aceOnSpreadsheetChange').forSpreadsheet(SpreadsheetApp.getActiveSpreadsheet()).onChange().create();
  return 'ติดตั้งแล้ว';
}

function aceSerializeRows_(rows) {
  return JSON.stringify(rows.map(function(row) {
    return row.map(function(value) { return value instanceof Date ? { __aceDateMillis: value.getTime() } : value; });
  }));
}

function aceParseRows_(serialized) {
  return JSON.parse(serialized, function(k, value) {
    return value && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, '__aceDateMillis') ? new Date(value.__aceDateMillis) : value;
  });
}

/** ลบค่าคอลัมน์รหัสผ่าน/PIN (หาจากหัวตาราง 5 แถวแรก) ก่อนเก็บลงแคช */
function aceStripSecretColumns_(values) {
  var secretColumns = [];
  for (var scanRow = 0; scanRow < Math.min(5, values.length); scanRow++) {
    (values[scanRow] || []).forEach(function(cell, column) {
      var header = cleanStr_(cell).toUpperCase().replace(/[\s_-]+/g, '');
      if (/^(PASSWORD|PASSCODE|PIN|รหัสผ่าน)$/.test(header) && secretColumns.indexOf(column) < 0) secretColumns.push(column);
    });
  }
  if (!secretColumns.length) return values;
  return values.map(function(row, rowIndex) {
    var copy = row.slice();
    // แถวหัวตารางยังเก็บชื่อคอลัมน์ไว้ เพื่อให้หา index ได้เหมือนเดิม
    secretColumns.forEach(function(column) {
      var header = cleanStr_(copy[column]).toUpperCase().replace(/[\s_-]+/g, '');
      if (rowIndex < 5 && /^(PASSWORD|PASSCODE|PIN|รหัสผ่าน)$/.test(header)) return;
      copy[column] = '';
    });
    return copy;
  });
}

/**
 * อ่านค่าทั้งชีต (แถว 1..lastRow, คอลัมน์ 1..min(lastColumn, maxColumns)) ผ่านแคช
 * ข้อมูลที่ได้จากแคชไม่มีคอลัมน์รหัสผ่าน: ฟังก์ชันที่ต้องตรวจรหัสผ่านต้องอ่านชีตสดเอง
 */
function getCachedSheetValues_(sheet, cacheGroup, maxColumns, ttlSeconds, displayValues) {
  if (!sheet) return [];
  var parent = sheet.getParent ? sheet.getParent() : SpreadsheetApp.getActiveSpreadsheet();
  var spreadsheetId = aceSpreadsheetIdOf_(parent);
  var sheetName = sheet.getName ? String(sheet.getName()) : String(cacheGroup);
  // ชีตอ้างอิง (รายชื่อ, KPI, สิทธิ์ ฯลฯ): ใช้ขนาดชีตที่จำไว้คู่กับรุ่นของชีต ไม่ต้องถาม getLastRow/getLastColumn
  // (แก้เซลล์/แทรกแถว/ระบบเขียน = รุ่นใหม่ จึงถามขนาดใหม่เอง)
  // ชีตที่มีการเพิ่มแถวบ่อย (Log, เวลาเข้างาน, User Mapping) ยังถามขนาดสดทุกครั้ง
  var dimsKey = spreadsheetId + '\u0001' + sheetName;
  var rememberDims = !/^(logs|attendance|user_mapping)/i.test(String(cacheGroup));
  var gen = aceSheetGen_(spreadsheetId, sheetName);
  var dims = rememberDims ? (ACE_SHEET_GEN_MEMO_['dims\u0001' + dimsKey] || ACE_SHEET_GEN_MEMO_['sdims\u0001' + dimsKey]) : null;
  if (!dims) {
    dims = { rows: sheet.getLastRow(), columns: sheet.getLastColumn() };
    if (rememberDims) {
      ACE_SHEET_GEN_MEMO_['dims\u0001' + dimsKey] = dims;
      try { CacheService.getScriptCache().put(aceSheetDimsKey_(spreadsheetId, sheetName), [gen, dims.rows, dims.columns].join('|'), ACE_READ_MAX_TTL_SECONDS_); } catch (ignore) {}
    }
  }
  var lastRow = dims.rows;
  var lastColumn = Math.min(dims.columns, Number(maxColumns) || dims.columns);
  if (!lastRow || !lastColumn) return [];
  var key = aceCacheSafeKey_([ACE_READ_CACHE_VERSION_, spreadsheetId, sheetName, cacheGroup, displayValues ? 'd' : 'r', lastRow, lastColumn, gen].join('_'));
  if (Object.prototype.hasOwnProperty.call(ACE_EXEC_MEMO_, key)) return aceParseRows_(ACE_EXEC_MEMO_[key]);
  var cache = CacheService.getScriptCache();
  var chunkRows = 60;
  var chunkCount = Math.ceil(lastRow / chunkRows);
  var ttl = Math.min(Math.max(Number(ttlSeconds) || 20, 5), ACE_READ_MAX_TTL_SECONDS_);
  try {
    var cached = cache.get(key);
    if (cached) { ACE_EXEC_MEMO_[key] = cached; return aceParseRows_(cached); }
    if (chunkCount > 1) {
      // ชีตใหญ่เกิน 1 รายการแคช (100 KB): อ่านทุกชิ้นในครั้งเดียว
      var chunkKeys = [];
      for (var chunkIndex = 0; chunkIndex < chunkCount; chunkIndex++) chunkKeys.push(key + '_c' + chunkIndex);
      var cachedChunks = cache.getAll(chunkKeys) || {};
      if (chunkKeys.every(function(chunkKey) { return !!cachedChunks[chunkKey]; })) {
        var combined = [];
        chunkKeys.forEach(function(chunkKey) { combined = combined.concat(aceParseRows_(cachedChunks[chunkKey])); });
        ACE_EXEC_MEMO_[key] = aceSerializeRows_(combined);
        return combined;
      }
    }
  } catch (ignore) {}
  var range = sheet.getRange(1, 1, lastRow, lastColumn);
  var values = displayValues ? range.getDisplayValues() : range.getValues();
  try {
    var serialized = aceSerializeRows_(aceStripSecretColumns_(values));
    ACE_EXEC_MEMO_[key] = serialized;
    if (Utilities.newBlob(serialized, 'application/json').getBytes().length < 90000) {
      cache.put(key, serialized, ttl);
    } else {
      var stripped = aceParseRows_(serialized), chunkEntries = {}, complete = true;
      for (var rowStart = 0, cacheChunkIndex = 0; rowStart < stripped.length; rowStart += chunkRows, cacheChunkIndex++) {
        var chunkText = aceSerializeRows_(stripped.slice(rowStart, rowStart + chunkRows));
        if (Utilities.newBlob(chunkText, 'application/json').getBytes().length < 90000) chunkEntries[key + '_c' + cacheChunkIndex] = chunkText;
        else complete = false;
      }
      // ถ้ามีชิ้นใหญ่เกินเก็บไม่ได้ ไม่ต้องเก็บชิ้นอื่นให้เปลืองแคช
      if (complete && Object.keys(chunkEntries).length) cache.putAll(chunkEntries, ttl);
    }
  } catch (ignore) {}
  return values;
}

/** เดิมล้างแคชได้เฉพาะคีย์เดียว (เช่น 14 คอลัมน์แบบ raw) ตอนนี้ล้างทุกแบบของชีตนั้น */
function invalidateCachedSheetValues_(sheet) {
  aceTouchSheet_(sheet);
}

/** แคชผลลัพธ์ JSON ขนาดเล็กที่ผูกกับรุ่นของชีต (เช่น ข้อมูลเวอร์ชันระบบ) */
function aceCachedJsonForSheet_(sheet, name, ttlSeconds, builder) {
  if (!sheet) return builder();
  var spreadsheetId = aceSpreadsheetIdOf_(sheet.getParent ? sheet.getParent() : null);
  var key = aceCacheSafeKey_('ACE_JSON_V1_' + name + '_' + aceSheetGen_(spreadsheetId, String(sheet.getName())));
  var cache = CacheService.getScriptCache();
  try { var hit = cache.get(key); if (hit) return JSON.parse(hit); } catch (ignore) {}
  var value = builder();
  try { var text = JSON.stringify(value); if (text.length < 90000) cache.put(key, text, Math.min(Math.max(Number(ttlSeconds) || 60, 5), 21600)); } catch (ignore) {}
  return value;
}

/** ข้อความแจ้งเมื่อรอคิวบันทึกนานเกินไป (แทน Error ภาษาอังกฤษของ LockService) */
var ACE_BUSY_MESSAGE_ = 'มีผู้ใช้งานบันทึกข้อมูลพร้อมกันจำนวนมาก กรุณารอสักครู่แล้วลองใหม่';

/** ล็อกแบบไม่โยน Error: คืน lock ถ้าได้ หรือ null ถ้ารอเกินเวลา */
function aceTryScriptLock_(timeoutMs) {
  var lock = LockService.getScriptLock();
  try { return lock.tryLock(timeoutMs || 10000) ? lock : null; } catch (ignore) { return null; }
}

/**
 * งานยาว (สำรองข้อมูล ส่งรายงาน) ไม่ควรถือ Script Lock ทั้งงาน เพราะทุกการบันทึกของผู้ใช้
 * (คำขอลา โปรไฟล์ เวลาเข้างาน) ใช้ล็อกเดียวกันและจะรอจนหมดเวลา
 * จึงใช้ธงในแคชกันงานเดียวกันซ้อนกันแทน: ถือล็อกแค่ช่วงตั้งธง
 * คืนค่าอ็อบเจ็กต์ที่มี releaseLock() (ใช้แทน lock เดิมได้) หรือ null ถ้างานนี้กำลังทำอยู่
 */
function aceAcquireJob_(name, ttlSeconds, waitMs) {
  var key = 'ACE_JOB_' + name;
  var cache = CacheService.getScriptCache();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(waitMs || 5000)) return null;
  var owner = aceNewGen_();
  try {
    if (cache.get(key)) return null;
    cache.put(key, owner, Math.max(60, Math.min(Number(ttlSeconds) || 600, 21600)));
  } finally {
    lock.releaseLock();
  }
  return { releaseLock: function() { try { if (cache.get(key) === owner) cache.remove(key); } catch (ignore) {} } };
}
