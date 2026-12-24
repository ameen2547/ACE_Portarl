const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const backendSource = fs.readFileSync(path.join(root, 'code.gs'), 'utf8');
const frontendSource = require('./helpers/frontend-source.js');

function loadExportLogic() {
  const start = frontendSource.indexOf('// ACE_EXPORT_LOGIC_START');
  const end = frontendSource.indexOf('// ACE_EXPORT_LOGIC_END');
  assert.ok(start > 0 && end > start, 'export logic markers exist');
  const context = {};
  vm.createContext(context);
  vm.runInContext(frontendSource.slice(start, end), context);
  return context;
}

// Minimal DocumentApp / Drive fake that records what the report wrote.
function fakeDocs() {
  const log = { paragraphs: [], tables: [], trashed: [], page: null };
  const text = value => {
    const t = { getText: () => value, setFontFamily: () => t, setFontSize: () => t, setBold: () => t, setForegroundColor: () => t };
    return t;
  };
  const makeTable = rows => {
    log.tables.push(rows);
    const table = {
      setBorderColor: () => table,
      editAsText: () => text('x'),
      getNumRows: () => rows.length,
      getRow: r => ({ getNumCells: () => rows[r].length, getCell: c => ({ setBackgroundColor() {}, editAsText: () => text(rows[r][c]) }) })
    };
    return table;
  };
  const paragraph = value => {
    log.paragraphs.push(value);
    const p = { setHeading: () => p, setText: v => { log.paragraphs[log.paragraphs.length - 1] = v; return p; }, editAsText: () => text(value) };
    return p;
  };
  const body = {
    setPageWidth: w => { log.page = { w }; return body; },
    setPageHeight: h => { log.page.h = h; return body; },
    setMarginTop: () => body, setMarginBottom: () => body, setMarginLeft: () => body, setMarginRight: () => body,
    getNumChildren: () => 0,
    appendParagraph: paragraph,
    appendTable: makeTable
  };
  const DocumentApp = {
    ParagraphHeading: { HEADING1: 'H1', HEADING2: 'H2' },
    ElementType: { PARAGRAPH: 'P' },
    create: name => { log.name = name; return { getId: () => 'DOC1', getBody: () => body, saveAndClose() {} }; }
  };
  const DriveApp = {
    getFileById: id => ({
      getAs: mime => ({ getBytes: () => [37, 80, 68, 70], mime }),
      setTrashed: v => log.trashed.push([id, v])
    })
  };
  return { log, DocumentApp, DriveApp };
}

function loadBackend(extra) {
  const cache = new Map();
  const context = Object.assign({
    console,
    Logger: { log: () => {} },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: () => null, insertSheet: () => ({ getDataRange: () => ({ getValues: () => [] }), appendRow() {}, setFrozenRows() {}, getLastRow: () => 0, getLastColumn: () => 0, getName: () => 'Access_Control', getRange: () => ({ setValues() {}, setFontWeight() { return this; }, setBackground() { return this; } }) }) }) },
    CacheService: { getScriptCache: () => ({ get: k => cache.has(k) ? cache.get(k) : null, put: (k, v) => cache.set(k, v), remove: k => cache.delete(k) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getBlob: () => ({ getBytes: () => [80, 75] }) }) },
    ScriptApp: { getOAuthToken: () => 't' },
    Utilities: {
      formatDate: () => '20261210_1200',
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (_a, t) => Array.from(crypto.createHash('sha256').update(String(t)).digest()),
      base64EncodeWebSafe: bytes => Buffer.from(bytes.map(b => (b + 256) % 256)).toString('base64url'),
      base64Encode: bytes => Buffer.from(bytes.map(b => (b + 256) % 256)).toString('base64')
    }
  }, extra || {});
  vm.createContext(context);
  vm.runInContext(backendSource, context, { filename: 'code.gs', timeout: 3000 });
  vm.runInContext('aceLegalMissing_ = function(){ return []; };', context); // legal gate: tests/legal-agreements.test.js
  return context;
}

test('export drops action columns and keeps data columns', () => {
  const f = loadExportLogic();
  const out = f.aceExportDropActionColumns({ title: 'T', headers: ['ชื่อ', 'ยอด', 'จัดการ', ''], rows: [['A', '1,000', 'แก้ไข', ''], ['B', '20', 'ลบ', '']] });
  assert.deepEqual(Array.from(out.headers), ['ชื่อ', 'ยอด']);
  assert.deepEqual(out.rows.map(r => Array.from(r)), [['A', '1,000'], ['B', '20']]);
});

test('export builds tables from objects and unique Excel sheet names', () => {
  const f = loadExportLogic();
  const section = f.aceExportObjectsSection('คำขอ', [{ a: 'x', b: 2 }], [['a', 'A'], [r => r.b * 2, 'B2']]);
  assert.deepEqual(Array.from(section.rows[0]), ['x', 4]);
  const used = {};
  assert.equal(f.aceExportSheetName('ทีม/สรุป:[1]', used), 'ทีม สรุป 1');
  assert.equal(f.aceExportSheetName('ทีม/สรุป:[1]', used), 'ทีม สรุป 1 2');
  assert.ok(f.aceExportSheetName('x'.repeat(50), used).length <= 31);
  const sheets = f.aceExportWorkbookSheets({ title: 'รายงาน', meta: [['เดือน', 'ธันวาคม']], sections: [section, section] });
  assert.equal(sheets.length, 3);
  assert.equal(sheets[0].name, 'สรุป');
  assert.equal(f.aceExportExcelValue('12,345'), 12345);
  assert.equal(f.aceExportExcelValue('0812345678901234567'), '0812345678901234567');
  assert.equal(f.aceExportExcelValue('85%'), '85%');
});

test('Excel export waits for SheetJS', () => {
  assert.match(frontendSource, /\['aceExportExcelFile_'\]\.forEach\(function\(name\)\{\s*if \(typeof window\[name\] === 'function'\) window\[name\] = aceWithLib\('xlsx'/);
});

test('PDF / Word export needs a signed-in session and a valid format', () => {
  const docs = fakeDocs();
  const context = loadBackend({ DocumentApp: docs.DocumentApp, DriveApp: docs.DriveApp });
  assert.equal(context.exportReportDocument({ sections: [] }, 'pdf', 'bad', '-').success, false);
  const token = context.issueSession_('ADMIN', 'boss', 'desktop', '', '');
  assert.equal(context.exportReportDocument({ title: 'x', sections: [{ headers: ['a'], rows: [['1']] }] }, 'exe', token, '-').success, false);
  assert.equal(context.exportReportDocument({ title: 'x', sections: [] }, 'pdf', token, '-').success, false);
  assert.equal(docs.log.name, undefined, 'no document is created for invalid requests');
});

test('PDF export writes the report into a temporary Doc and trashes it', () => {
  const docs = fakeDocs();
  const context = loadBackend({ DocumentApp: docs.DocumentApp, DriveApp: docs.DriveApp });
  const token = context.issueSession_('VJ', 'Mint', 'desktop', 'E1', 'T');
  context.loginTrackingEvaluate_ = () => ({ status: 'ACTIVE' });
  const spec = { title: 'รายงาน KPI <ทีม A>', meta: [['เดือน', 'ธันวาคม 2026']], sections: [{ title: 'ยอดรายวัน', headers: ['วันที่', 'ยอด', 'สะสม', 'a', 'b', 'c', 'd'], rows: [['01/12', 100, 100]] }] };
  const res = context.exportReportDocument(spec, 'pdf', token, '-');
  assert.equal(res.success, true, res.message);
  assert.equal(res.mimeType, 'application/pdf');
  assert.match(res.fileName, /^รายงาน_KPI_ทีม_A_.*\.pdf$/);
  assert.deepEqual(docs.log.trashed, [['DOC1', true]]);
  assert.ok(docs.log.paragraphs.includes('รายงาน KPI <ทีม A>'));
  assert.deepEqual(docs.log.page, { w: 842, h: 595 }, 'wide tables use landscape A4');
  const table = docs.log.tables[1];
  assert.deepEqual(Array.from(table[1]), ['01/12', '100', '100', '', '', '', '']);

  const word = context.exportReportDocument(spec, 'word', token, '-');
  assert.equal(word.success, true, word.message);
  assert.match(word.fileName, /\.docx$/);
});

test('export input is capped so one request cannot build a huge Doc', () => {
  const context = loadBackend();
  const rows = Array.from({ length: 5000 }, (_, i) => Array.from({ length: 40 }, () => 'v' + i));
  const report = context.aceNormalizeExportSpec_({ title: 'x'.repeat(500), sections: Array.from({ length: 20 }, () => ({ headers: ['h'], rows })) });
  assert.ok(report.title.length <= 150);
  assert.ok(report.sections.length <= 12);
  const cells = report.sections.reduce((n, s) => n + s.rows.length * s.headers.length, 0);
  assert.ok(cells <= 40000 + 30, 'cell cap ' + cells);
  assert.equal(report.sections[0].headers.length, 30);
});
