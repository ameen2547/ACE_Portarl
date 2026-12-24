'use strict';
// Apps Script simulator for performance checks.
// Counts every Spreadsheet / Cache / Properties call made by code.gs and
// converts the counts into an estimated server time with a simple latency
// model (numbers are typical for a bound Sheet; real values vary).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const LATENCY_MS = {
  sheetRead: 120,      // getValues / getDisplayValues / getDataRange().getValues()
  sheetMeta: 25,       // getLastRow / getLastColumn / getSheets / getSheetByName
  sheetWrite: 150,     // setValue(s) / appendRow / deleteRows
  cacheCall: 8,        // CacheService get/put/getAll/putAll/remove
  propsCall: 10        // PropertiesService get/set
};

const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
function formatDate(value, _tz, pattern) {
  if (!value || typeof value.getTime !== 'function') return String(value);
  const d = new Date(value.getTime());
  const pad = n => String(n).padStart(2, '0');
  return String(pattern || '')
    .replace(/MMMM/g, '\u0001').replace(/yyyy/g, String(d.getFullYear())).replace(/yy/g, String(d.getFullYear()).slice(2))
    .replace(/MM/g, pad(d.getMonth() + 1)).replace(/dd/g, pad(d.getDate())).replace(/HH/g, pad(d.getHours()))
    .replace(/mm/g, pad(d.getMinutes())).replace(/ss/g, pad(d.getSeconds())).replace(/XXX/g, '+07:00')
    .replace(/'T'/g, 'T').replace(/\u0001/g, MONTHS[d.getMonth()].charAt(0) + MONTHS[d.getMonth()].slice(1).toLowerCase());
}

function createSim(options) {
  options = options || {};
  const counts = { sheetRead: 0, sheetMeta: 0, sheetWrite: 0, cacheCall: 0, propsCall: 0 };
  const cache = new Map();
  const props = new Map();
  const sheets = {};
  const bump = k => { counts[k]++; };

  function makeSheet(name, rows) {
    const sheet = {
      rows,
      getName: () => name,
      getSheetName: () => name,
      getLastRow: () => { bump('sheetMeta'); return rows.length; },
      getLastColumn: () => { bump('sheetMeta'); return rows.reduce((m, r) => Math.max(m, r.length), 0); },
      getMaxColumns: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
      getMaxRows: () => Math.max(rows.length, 1000),
      appendRow: row => { bump('sheetWrite'); rows.push(row.slice()); },
      setFrozenRows: () => {},
      deleteRows: (start, count) => { bump('sheetWrite'); rows.splice(start - 1, count); },
      deleteRow: start => { bump('sheetWrite'); rows.splice(start - 1, 1); },
      getParent: () => spreadsheet,
      getDataRange() { const w = rows.reduce((m, r) => Math.max(m, r.length), 0); return sheet.getRange(1, 1, Math.max(rows.length, 1), Math.max(w, 1)); },
      getRange(row, col, numRows, numCols) {
        numRows = numRows || 1; numCols = numCols || 1;
        const slice = () => Array.from({ length: numRows }, (_, i) => Array.from({ length: numCols }, (_, j) => { const v = (rows[row - 1 + i] || [])[col - 1 + j]; return v === undefined ? '' : v; }));
        const range = {
          getValues: () => { bump('sheetRead'); return slice(); },
          getDisplayValues: () => { bump('sheetRead'); return slice().map(r => r.map(v => (v && typeof v.getTime === 'function') ? formatDate(v, '', 'yyyy-MM-dd HH:mm:ss') : String(v))); },
          getValue: () => { bump('sheetRead'); const v = (rows[row - 1] || [])[col - 1]; return v === undefined ? '' : v; },
          getDisplayValue: () => { bump('sheetRead'); const v = (rows[row - 1] || [])[col - 1]; return v === undefined ? '' : String(v); },
          setValue: v => { bump('sheetWrite'); rows[row - 1] = rows[row - 1] || []; rows[row - 1][col - 1] = v; return range; },
          setValues: values => { bump('sheetWrite'); values.forEach((r, i) => r.forEach((v, j) => { rows[row - 1 + i] = rows[row - 1 + i] || []; rows[row - 1 + i][col - 1 + j] = v; })); return range; },
          clearContent: () => { bump('sheetWrite'); for (let i = 0; i < numRows; i++) for (let j = 0; j < numCols; j++) if (rows[row - 1 + i]) rows[row - 1 + i][col - 1 + j] = ''; return range; },
          setFontWeight: () => range, setBackground: () => range, setNumberFormat: () => range,
          getSheet: () => sheet, getRow: () => row, getColumn: () => col, getNumRows: () => numRows, getNumColumns: () => numCols,
          getA1Notation: () => String.fromCharCode(64 + col) + row
        };
        return range;
      }
    };
    return sheet;
  }

  const spreadsheet = {
    getId: () => 'main',
    getName: () => 'Main',
    getUrl: () => 'https://example.com/main',
    getSpreadsheetTimeZone: () => 'Asia/Bangkok',
    getSheetByName: name => { bump('sheetMeta'); return sheets[name] || null; },
    insertSheet: name => (sheets[name] = makeSheet(name, [])),
    getSheets: () => { bump('sheetMeta'); return Object.values(sheets); }
  };
  const addSheet = (name, rows) => (sheets[name] = makeSheet(name, rows));

  const scriptCache = {
    get: k => { bump('cacheCall'); return cache.has(k) ? cache.get(k) : null; },
    put: (k, v) => { bump('cacheCall'); if (String(v).length > 100000) throw new Error('Argument too large'); cache.set(k, String(v)); },
    remove: k => { bump('cacheCall'); cache.delete(k); },
    removeAll: keys => { bump('cacheCall'); keys.forEach(k => cache.delete(k)); },
    getAll: keys => { bump('cacheCall'); return Object.fromEntries(keys.filter(k => cache.has(k)).map(k => [k, cache.get(k)])); },
    putAll: o => { bump('cacheCall'); Object.entries(o).forEach(([k, v]) => cache.set(k, String(v))); }
  };
  const scriptProps = {
    getProperty: k => { bump('propsCall'); return props.has(k) ? props.get(k) : null; },
    setProperty: (k, v) => { bump('propsCall'); if (String(v).length > 9216) throw new Error('Property value too large'); props.set(k, String(v)); return scriptProps; },
    deleteProperty: k => { bump('propsCall'); props.delete(k); return scriptProps; },
    getProperties: () => { bump('propsCall'); return Object.fromEntries(props); },
    setProperties: o => { bump('propsCall'); Object.entries(o).forEach(([k, v]) => props.set(k, String(v))); return scriptProps; }
  };
  const mail = [];
  const context = Object.assign({
    console: { log() {}, warn() {}, error() {}, info() {} },
    Logger: { log: () => {} },
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet, openById: () => spreadsheet, flush: () => {} },
    DriveApp: {},
    MailApp: { sendEmail: msg => mail.push(msg), getRemainingDailyQuota: () => (options.mailQuota === undefined ? 100 : options.mailQuota) },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/x/exec' }), getProjectTriggers: () => [] },
    CacheService: { getScriptCache: () => scriptCache, getUserCache: () => scriptCache },
    PropertiesService: { getScriptProperties: () => scriptProps },
    LockService: { getScriptLock: () => ({ tryLock: () => options.lockBusy ? false : true, waitLock: () => { if (options.lockBusy) throw new Error('Lock timeout'); }, releaseLock: () => {}, hasLock: () => true }) },
    Session: { getScriptTimeZone: () => 'Asia/Bangkok', getActiveUser: () => ({ getEmail: () => '' }), getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    Utilities: {
      formatDate,
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { SHA_256: 'sha256', SHA_1: 'sha1' },
      MacAlgorithm: { HMAC_SHA_1: 'sha1' },
      computeHmacSignature: (alg, msg, key) => Array.from(crypto.createHmac(alg, Buffer.from(key.map(b => (b + 256) % 256))).update(Buffer.from(msg.map(b => (b + 256) % 256))).digest()).map(b => (b > 127 ? b - 256 : b)),
      Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, text) => Array.from(crypto.createHash(alg === 'sha1' ? 'sha1' : 'sha256').update(String(text)).digest()).map(b => (b > 127 ? b - 256 : b)),
      base64EncodeWebSafe: bytes => Buffer.from(bytes.map(b => (b + 256) % 256)).toString('base64url'),
      base64DecodeWebSafe: text => { if (text.length % 4) throw new Error('Could not decode string.'); return Array.from(Buffer.from(text, 'base64url')).map(b => (b > 127 ? b - 256 : b)); },
      computeHmacSha256Signature: (text, key) => Array.from(crypto.createHmac('sha256', key).update(text, 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
      newBlob: data => { const buffer = Array.isArray(data) ? Buffer.from(data.map(b => (b + 256) % 256)) : Buffer.from(String(data)); return { getBytes: () => Array.from(buffer), getDataAsString: () => buffer.toString('utf8') }; },
      sleep: () => {}
    }
  }, options.extra || {});
  const source = options.source || fs.readFileSync(path.join(__dirname, '..', '..', 'code.gs'), 'utf8');
  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'code.gs', timeout: 10000 });

  // Other suites log in as users who already accepted the legal documents.
  // Pass legalGate: true to exercise the agreement step itself.
  if (!options.legalGate) vm.runInContext('aceLegalMissing_ = function(){ return []; };', context);

  function reset() { Object.keys(counts).forEach(k => { counts[k] = 0; }); }
  function snapshot() {
    const c = Object.assign({}, counts);
    c.estimatedMs = Object.keys(LATENCY_MS).reduce((sum, k) => sum + c[k] * LATENCY_MS[k], 0);
    return c;
  }
  // Each google.script.run call is a fresh execution: globals are re-created.
  function newExecution() { if (typeof context.aceResetExecutionMemo_ === 'function') context.aceResetExecutionMemo_(); }
  return { context, sheets, cache, props, mail, spreadsheet, addSheet, counts, reset, snapshot, newExecution };
}

// A realistic data set: ~120 VJs, a 37-column month sheet, KPI targets,
// admin list, access control, login tracking and system update history.
function seedPortal(sim, opts) {
  opts = opts || {};
  const vjCount = opts.vjCount || 120;
  const teams = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'];
  const roster = [['Name', 'Stage Name', 'Team', 'Role', 'Note', 'Shift', 'Phone', 'ID TikTok', 'x', 'PIN', 'y', 'z', 'Employment Status', 'Employee ID']];
  const month = [['Team', 'Shift', 'Work', 'Leave', 'Stage Name', 'Monthly'].concat(Array.from({ length: 31 }, (_, i) => 'D' + (i + 1)))];
  const kpi = [['Stage Name', 'Target', 'Month']];
  for (let i = 1; i <= vjCount; i++) {
    const team = teams[i % teams.length];
    roster.push(['Full ' + i, 'VJ' + i, team, 'VJ', '', '10:00-18:00', '080000000' + i, '@vj' + i, '', String(1000 + i), '', '', 'Active', 'E' + String(i).padStart(4, '0')]);
    month.push([team, '10:00-18:00', '20', '1', 'VJ' + i, String(i * 1000)].concat(Array.from({ length: 31 }, (_, d) => String((i + d) * 10))));
    kpi.push(['VJ' + i, 50000, 'DECEMBER 2026']);
  }
  sim.addSheet('vj mc all', roster);
  sim.addSheet('DECEMBER 2026', month);
  sim.addSheet('NOVEMBER 2026', month.map(r => r.slice()));
  sim.addSheet('KPI_Targets', kpi);
  sim.addSheet('Admins', [['Name', 'PIN', 'Role', 'Employee ID'], ['Boss', '9999', 'SUPER_ADMIN', 'A001'], ['Ops', '8888', 'ADMIN', 'A002']]);
  const acl = [['ID', 'Type', 'Target', 'Team', 'Status', 'Reason', 'Updated_By', 'Updated_At']];
  for (let i = 0; i < 40; i++) acl.push(['ACC_' + i, 'IP', '10.0.0.' + i, 'Alpha', i % 2 ? 'LOCKED' : 'UNLOCKED', 'test', 'Boss', '2026-12-01 10:00:00']);
  sim.addSheet('Access_Control', acl);
  const updates = [['Version', 'Title', 'Changelog', 'Updated_At', 'Updated_By']];
  for (let i = 0; i < 60; i++) updates.push(['v2.' + i, 'Update ' + i, 'line a\nline b', '2026-11-01 10:00:00', 'Boss']);
  sim.addSheet('System_Updates', updates);
  sim.addSheet('Attendance_Logs', [['Timestamp', 'Employee ID', 'Name', 'Type', 'IP']]);
  sim.addSheet('Logs', [['Timestamp', 'User Type', 'User Name', 'Action', 'Details', 'IP Address', 'Device Info', 'Month_Year']]);
  return { vjCount };
}

module.exports = { createSim, seedPortal, LATENCY_MS };
