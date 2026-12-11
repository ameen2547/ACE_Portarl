
// =================================================================
// ส่งออกรายงานเป็น PDF / Word (.docx)
// หน้าเว็บส่ง "ตาราง" ที่ผู้ใช้เห็นอยู่แล้วมาให้ (ข้อมูลผ่านการตรวจสิทธิ์มาแล้ว)
// ฝั่งนี้สร้าง Google Doc ชั่วคราว ใส่ฟอนต์ Sarabun ให้อ่านภาษาไทยได้
// แล้ว export เป็น PDF หรือ DOCX จากนั้นย้ายไฟล์ชั่วคราวไปถังขยะทันที
// =================================================================
var ACE_EXPORT_FONT_ = 'Sarabun';
var ACE_EXPORT_HOURLY_LIMIT_ = 40;
var ACE_EXPORT_MAX_SECTIONS_ = 12;
var ACE_EXPORT_MAX_COLUMNS_ = 30;
var ACE_EXPORT_MAX_CELLS_ = 40000;
var ACE_EXPORT_MAX_CELL_TEXT_ = 500;

function aceExportText_(value, limit) {
  var text = value === null || value === undefined ? '' : String(value);
  text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/\s+/g, ' ').trim();
  return text.length > limit ? text.substring(0, limit - 1) + '…' : text;
}

/** ชื่อไฟล์ที่ปลอดภัย: เก็บอักษรไทย/อังกฤษ/ตัวเลข ตัดอักขระต้องห้ามของระบบไฟล์ */
function aceExportFileName_(title) {
  var name = aceExportText_(title, 80).replace(/[\\/:*?"<>|#%{}~&]/g, ' ').replace(/\s+/g, '_').replace(/^_+|_+$/g, '');
  return name || 'ACE_Report';
}

/**
 * ตรวจและตัดข้อมูลรายงานให้อยู่ในขอบเขต คืนค่า { title, subtitle, meta, sections }
 * หรือโยน Error พร้อมข้อความภาษาไทยเมื่อข้อมูลไม่ถูกต้อง
 */
function aceNormalizeExportSpec_(spec) {
  if (!spec || typeof spec !== 'object') throw new Error('ไม่พบข้อมูลรายงาน');
  var out = {
    title: aceExportText_(spec.title, 150) || 'รายงาน ACE',
    subtitle: aceExportText_(spec.subtitle, 300),
    meta: [],
    sections: []
  };
  (Array.isArray(spec.meta) ? spec.meta : []).slice(0, 20).forEach(function(pair) {
    if (!Array.isArray(pair)) return;
    var key = aceExportText_(pair[0], 80), value = aceExportText_(pair[1], 300);
    if (key || value) out.meta.push([key, value]);
  });
  var cells = 0;
  (Array.isArray(spec.sections) ? spec.sections : []).slice(0, ACE_EXPORT_MAX_SECTIONS_).forEach(function(section) {
    if (!section || typeof section !== 'object') return;
    var headers = (Array.isArray(section.headers) ? section.headers : []).slice(0, ACE_EXPORT_MAX_COLUMNS_).map(function(h) { return aceExportText_(h, 120); });
    var width = headers.length;
    var rows = [];
    (Array.isArray(section.rows) ? section.rows : []).forEach(function(row) {
      if (!Array.isArray(row) || cells >= ACE_EXPORT_MAX_CELLS_) return;
      width = Math.max(width, Math.min(row.length, ACE_EXPORT_MAX_COLUMNS_));
      rows.push(row.slice(0, ACE_EXPORT_MAX_COLUMNS_).map(function(c) { return aceExportText_(c, ACE_EXPORT_MAX_CELL_TEXT_); }));
      cells += Math.min(row.length, ACE_EXPORT_MAX_COLUMNS_);
    });
    if (!width || (!rows.length && !headers.length)) return;
    while (headers.length < width) headers.push('');
    rows = rows.map(function(row) { while (row.length < width) row.push(''); return row; });
    out.sections.push({ title: aceExportText_(section.title, 150), note: aceExportText_(section.note, 300), headers: headers, rows: rows });
  });
  if (!out.sections.length && !out.meta.length) throw new Error('ไม่มีข้อมูลในรายงานให้ส่งออก');
  return out;
}

function aceExportRateLimited_(userName) {
  var cache = CacheService.getScriptCache();
  var key = 'ACE_EXPORT_RATE_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, cleanStr_(userName).toLowerCase())).substring(0, 24);
  var count = Number(cache.get(key)) || 0;
  if (count >= ACE_EXPORT_HOURLY_LIMIT_) return true;
  cache.put(key, String(count + 1), 3600);
  return false;
}

function aceStyleExportParagraph_(paragraph, size, bold, color) {
  var text = paragraph.editAsText();
  if (!text.getText()) return paragraph;
  text.setFontFamily(ACE_EXPORT_FONT_).setFontSize(size).setBold(!!bold);
  if (color) text.setForegroundColor(color);
  return paragraph;
}

function aceStyleExportCell_(cell, background, bold, color) {
  cell.setBackgroundColor(background);
  var text = cell.editAsText();
  if (!text.getText()) return;
  text.setBold(!!bold);
  if (color) text.setForegroundColor(color);
}

/** เขียนรายงานลง Google Doc (แยกออกมาเพื่อทดสอบได้) */
function aceWriteExportDocument_(doc, report, generatedBy) {
  var body = doc.getBody();
  var maxColumns = report.sections.reduce(function(m, s) { return Math.max(m, s.headers.length); }, 0);
  var landscape = maxColumns > 6;
  // A4 = 595 x 842 pt
  body.setPageWidth(landscape ? 842 : 595).setPageHeight(landscape ? 595 : 842);
  body.setMarginTop(36).setMarginBottom(36).setMarginLeft(36).setMarginRight(36);
  var fontSize = maxColumns > 14 ? 7 : maxColumns > 9 ? 8 : 10;

  var first = body.getNumChildren() ? body.getChild(0) : null;
  var brand = first && first.getType && first.getType() === DocumentApp.ElementType.PARAGRAPH ? first.asParagraph().setText('ACE CONTENT PORTAL') : body.appendParagraph('ACE CONTENT PORTAL');
  aceStyleExportParagraph_(brand, 9, true, '#6d28d9');
  aceStyleExportParagraph_(body.appendParagraph(report.title).setHeading(DocumentApp.ParagraphHeading.HEADING1), 18, true, '#172033');
  if (report.subtitle) aceStyleExportParagraph_(body.appendParagraph(report.subtitle), 10, false, '#475569');
  var stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'dd/MM/yyyy HH:mm');
  aceStyleExportParagraph_(body.appendParagraph('สร้างเมื่อ ' + stamp + ' น.' + (generatedBy ? ' · โดย ' + generatedBy : '')), 8, false, '#64748b');

  if (report.meta.length) {
    var metaTable = body.appendTable(report.meta);
    metaTable.setBorderColor('#e2e8f0');
    for (var m = 0; m < metaTable.getNumRows(); m++) {
      aceStyleExportCell_(metaTable.getRow(m).getCell(0), '#f5f3ff', true, '');
    }
    metaTable.editAsText().setFontFamily(ACE_EXPORT_FONT_).setFontSize(9);
  }

  report.sections.forEach(function(section) {
    if (section.title) aceStyleExportParagraph_(body.appendParagraph(section.title).setHeading(DocumentApp.ParagraphHeading.HEADING2), 13, true, '#4c1d95');
    if (section.note) aceStyleExportParagraph_(body.appendParagraph(section.note), 8, false, '#64748b');
    var data = [section.headers].concat(section.rows.length ? section.rows : [section.headers.map(function(_, i) { return i === 0 ? '— ไม่มีข้อมูล —' : ''; })]);
    var table = body.appendTable(data);
    table.setBorderColor('#cbd5e1');
    table.editAsText().setFontFamily(ACE_EXPORT_FONT_).setFontSize(fontSize).setBold(false).setForegroundColor('#172033');
    var head = table.getRow(0);
    for (var c = 0; c < head.getNumCells(); c++) {
      aceStyleExportCell_(head.getCell(c), '#ede9fe', true, '#3b0764');
    }
  });
  aceStyleExportParagraph_(body.appendParagraph('เอกสารนี้สร้างจากระบบ ACE Content Portal · ข้อมูล ณ เวลาที่ส่งออก'), 7, false, '#94a3b8');
}

/** ส่งออก Google Doc ที่บันทึกแล้วเป็น PDF หรือ DOCX */
function aceExportDocBlob_(docId, format) {
  if (format === 'pdf') return DriveApp.getFileById(docId).getAs('application/pdf');
  var response = UrlFetchApp.fetch('https://docs.google.com/document/d/' + encodeURIComponent(docId) + '/export?format=docx', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  if (response.getResponseCode() !== 200) throw new Error('Google Docs export ' + response.getResponseCode());
  return response.getBlob();
}

/**
 * เรียกจากหน้าเว็บ: format = 'pdf' | 'docx'
 * ใช้ได้ทั้ง Admin และ VJ ที่ล็อกอินอยู่ (ข้อมูลที่ส่งมาคือสิ่งที่ผู้ใช้เห็นบนหน้าจอแล้ว)
 */
function exportReportDocument(spec, format, sessionToken, ipAddress) {
  var auth = requireSession_(sessionToken, null, ipAddress);
  if (!auth.success) return auth;
  var kind = cleanStr_(format).toLowerCase();
  if (kind === 'word' || kind === 'doc') kind = 'docx';
  if (kind !== 'pdf' && kind !== 'docx') return { success: false, message: 'รองรับเฉพาะไฟล์ PDF และ Word' };
  var report;
  try { report = aceNormalizeExportSpec_(spec); } catch (specErr) { return { success: false, message: specErr.message }; }
  if (aceExportRateLimited_(auth.session.userName)) return { success: false, message: 'ส่งออกไฟล์บ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่' };

  var docId = '';
  try {
    var doc = DocumentApp.create('ACE_Export_' + aceExportFileName_(report.title) + '_' + Date.now());
    docId = doc.getId();
    aceWriteExportDocument_(doc, report, auth.session.userName);
    doc.saveAndClose();
    var blob = aceExportDocBlob_(docId, kind);
    var fileName = aceExportFileName_(report.title) + '_' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd_HHmm') + (kind === 'pdf' ? '.pdf' : '.docx');
    return {
      success: true,
      fileName: fileName,
      mimeType: kind === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      base64: Utilities.base64Encode(blob.getBytes())
    };
  } catch (err) {
    aceCaptureServerError_(err, 'exportReportDocument ' + kind);
    return { success: false, message: 'สร้างไฟล์ไม่สำเร็จ: ' + aceErrorText_(err) };
  } finally {
    if (docId) { try { DriveApp.getFileById(docId).setTrashed(true); } catch (cleanupErr) { aceCaptureServerError_(cleanupErr, 'exportReportDocument cleanup'); } }
  }
}
