// =====================================================================
// 📧 รายงานสรุปทางอีเมลอัตโนมัติ (รายวัน / รายสัปดาห์ / รายเดือน)
// =====================================================================
var ACE_REPORT_SETTINGS_PROPERTY_ = 'ACE_EMAIL_REPORT_SETTINGS_V1';
var ACE_REPORT_TRIGGER_HANDLER_ = 'runAceScheduledReport';
var ACE_REPORT_MAX_RECIPIENTS_ = 20;

function aceDefaultReportSettings_() {
  return { enabled: false, frequency: 'weekly', weekday: 1, dayOfMonth: 1, hour: 8, recipients: [], sections: { kpi: true, gifts: true, attendance: true, leave: true, errors: true, usage: true }, attachExcel: true, lastSentAt: '', lastSentKey: '', lastStatus: '', lastMessage: '' };
}

function aceIsEmail_(value) {
  return /^[^\s@<>(),;:"]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(cleanStr_(value));
}

function aceReadReportSettings_() {
  var settings = aceDefaultReportSettings_();
  try {
    var saved = JSON.parse(aceScriptProps_().getProperty(ACE_REPORT_SETTINGS_PROPERTY_) || '{}');
    Object.keys(settings).forEach(function(key) { if (saved[key] !== undefined) settings[key] = saved[key]; });
  } catch (ignore) {}
  settings.enabled = settings.enabled === true;
  settings.frequency = ['daily', 'weekly', 'monthly'].indexOf(settings.frequency) >= 0 ? settings.frequency : 'weekly';
  settings.weekday = Math.max(0, Math.min(6, Math.floor(Number(settings.weekday) || 0)));
  settings.dayOfMonth = Math.max(1, Math.min(28, Math.floor(Number(settings.dayOfMonth) || 1)));
  settings.hour = Math.max(0, Math.min(23, Math.floor(Number(settings.hour) || 0)));
  settings.recipients = (Array.isArray(settings.recipients) ? settings.recipients : []).filter(aceIsEmail_).slice(0, ACE_REPORT_MAX_RECIPIENTS_);
  var sections = settings.sections && typeof settings.sections === 'object' ? settings.sections : {};
  settings.sections = { kpi: sections.kpi !== false, gifts: sections.gifts !== false, attendance: sections.attendance !== false, leave: sections.leave !== false, errors: sections.errors !== false, usage: sections.usage !== false };
  settings.attachExcel = settings.attachExcel !== false;
  return settings;
}

function aceWriteReportSettings_(settings) {
  aceScriptProps_().setProperty(ACE_REPORT_SETTINGS_PROPERTY_, JSON.stringify(settings));
}

function aceDateKey_(date) {
  return Utilities.formatDate(date, 'Asia/Bangkok', 'yyyy-MM-dd');
}

function aceParseDateKey_(key) {
  var m = cleanStr_(key).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0) : null;
}

function aceAddDays_(key, days) {
  var date = aceParseDateKey_(key);
  date.setDate(date.getDate() + days);
  return aceDateKey_(date);
}

/**
 * ช่วงเวลาของรายงานตามความถี่ (นับจากวันที่ส่ง ไม่รวมวันนี้)
 * daily = เมื่อวาน, weekly = 7 วันก่อนหน้า, monthly = เดือนที่แล้วทั้งเดือน
 */
function aceReportPeriod_(frequency, todayKey) {
  var today = aceParseDateKey_(todayKey);
  if (frequency === 'monthly') {
    var firstThisMonth = new Date(today.getFullYear(), today.getMonth(), 1, 12);
    var lastPrev = new Date(firstThisMonth.getTime()); lastPrev.setDate(0);
    var firstPrev = new Date(lastPrev.getFullYear(), lastPrev.getMonth(), 1, 12);
    return { start: aceDateKey_(firstPrev), end: aceDateKey_(lastPrev), label: 'เดือน ' + Utilities.formatDate(firstPrev, 'Asia/Bangkok', 'MMMM yyyy') };
  }
  var end = aceAddDays_(todayKey, -1);
  var start = frequency === 'daily' ? end : aceAddDays_(todayKey, -7);
  return { start: start, end: end, label: start === end ? 'วันที่ ' + start : start + ' ถึง ' + end };
}

/** วันนี้ถึงรอบส่งหรือยัง */
function aceReportIsDue_(settings, todayKey) {
  if (!settings.enabled || !settings.recipients.length) return false;
  if (settings.lastSentKey === todayKey) return false;
  var today = aceParseDateKey_(todayKey);
  if (settings.frequency === 'weekly') return today.getDay() === settings.weekday;
  if (settings.frequency === 'monthly') return today.getDate() === settings.dayOfMonth;
  return true;
}

/** หาแท็บข้อมูลรายเดือนที่ตรงกับวันที่ (เช่น DECEMBER 2026) */
function aceFindMonthSheetForDate_(dateKey, months) {
  var date = aceParseDateKey_(dateKey);
  var target = date.getFullYear() * 100 + (date.getMonth() + 1);
  for (var i = 0; i < months.length; i++) if (getMonthSheetSortValue_(months[i]) === target) return months[i];
  return '';
}

function aceSumDailyInPeriod_(dailyEarnings, monthDateKey, period) {
  var date = aceParseDateKey_(monthDateKey);
  var prefix = Utilities.formatDate(date, 'Asia/Bangkok', 'yyyy-MM-');
  var total = 0;
  (dailyEarnings || []).forEach(function(value, index) {
    var key = prefix + (index < 9 ? '0' : '') + (index + 1);
    if (key >= period.start && key <= period.end) total += parseDiamondVal_(value) || 0;
  });
  return total;
}

function aceBuildKpiSection_(period) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var months = getAvailableMonths_(ss);
  var monthName = aceFindMonthSheetForDate_(period.end, months);
  if (!monthName) return { available: false, note: 'ไม่พบแท็บข้อมูลรายเดือนของ ' + period.end };
  var data = getAllMonthData_(monthName, { spreadsheet: ss, availableMonths: months });
  var list = data && Array.isArray(data.list) ? getCurrentActiveMonthList_(data.list, getCurrentTeamNameMap_()) : [];
  var total = 0, target = 0, periodTotal = 0, teams = {};
  var vjs = list.map(function(item) {
    var diamonds = Number(item.currentDiamond) || 0, goal = Number(item.targetDiamond) || 0;
    var inPeriod = aceSumDailyInPeriod_(item.dailyEarnings, period.end, period);
    total += diamonds; target += goal; periodTotal += inPeriod;
    var team = cleanStr_(item.team) || 'ไม่ระบุทีม';
    var t = teams[team] || (teams[team] = { team: team, members: 0, diamonds: 0, target: 0, period: 0, achieved: 0 });
    t.members++; t.diamonds += diamonds; t.target += goal; t.period += inPeriod;
    if (goal > 0 && diamonds >= goal) t.achieved++;
    return { vjName: cleanStr_(item.vjName), team: team, diamonds: diamonds, target: goal, period: inPeriod, progress: goal > 0 ? Math.round(diamonds / goal * 1000) / 10 : 0 };
  });
  vjs.sort(function(a, b) { return b.diamonds - a.diamonds; });
  var teamList = Object.keys(teams).map(function(k) { var t = teams[k]; t.progress = t.target > 0 ? Math.round(t.diamonds / t.target * 1000) / 10 : 0; return t; });
  teamList.sort(function(a, b) { return b.diamonds - a.diamonds; });
  return {
    available: true, month: monthName, total: total, target: target, periodTotal: periodTotal,
    progress: target > 0 ? Math.round(total / target * 1000) / 10 : 0,
    achievedCount: vjs.filter(function(v) { return v.target > 0 && v.diamonds >= v.target; }).length,
    vjCount: vjs.length, topVjs: vjs.slice(0, 10), allVjs: vjs, teams: teamList
  };
}

function aceGiftDateKey_(value) {
  if (value instanceof Date) return aceDateKey_(value);
  var text = cleanStr_(value);
  var iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return iso[1] + '-' + ('0' + iso[2]).slice(-2) + '-' + ('0' + iso[3]).slice(-2);
  var dmy = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) return dmy[3] + '-' + ('0' + dmy[2]).slice(-2) + '-' + ('0' + dmy[1]).slice(-2);
  return '';
}

function aceBuildGiftSection_(period) {
  var sheet = aceSheetByName_(aceOpenSpreadsheet_('userMapping'), 'Gift_Details');
  if (!sheet || sheet.getLastRow() < 2) return { available: false, note: 'ไม่พบข้อมูล Gift_Details' };
  var lastColumn = Math.min(sheet.getLastColumn(), 20);
  var headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(function(h) { return cleanStr_(h).toUpperCase().replace(/[\s_-]+/g, ''); });
  var col = function(names) { for (var i = 0; i < names.length; i++) { var idx = headers.indexOf(names[i]); if (idx >= 0) return idx; } return -1; };
  var timeCol = col(['EVENTTIME', 'TIME', 'DATE']), vjCol = col(['VJ']), gifterCol = col(['GIFTERNAME', 'GIFTER']), coinsCol = col(['TOTALCOINS', 'COINS']), giftCol = col(['GIFTNAME', 'GIFT']);
  if (timeCol < 0 || coinsCol < 0) return { available: false, note: 'หัวคอลัมน์ Gift_Details ต้องมี Event Time และ Total Coins' };
  var totalCoins = 0, count = 0, byVj = {}, byGifter = {}, byGift = {};
  var lastRow = sheet.getLastRow(), batch = 5000;
  for (var start = 2; start <= lastRow; start += batch) {
    var rows = sheet.getRange(start, 1, Math.min(batch, lastRow - start + 1), lastColumn).getValues();
    for (var r = 0; r < rows.length; r++) {
      var key = aceGiftDateKey_(rows[r][timeCol]);
      if (!key || key < period.start || key > period.end) continue;
      var coins = Number(String(rows[r][coinsCol]).replace(/,/g, '')) || 0;
      totalCoins += coins; count++;
      var vj = vjCol >= 0 ? cleanStr_(rows[r][vjCol]) || '-' : '-';
      var gifter = gifterCol >= 0 ? cleanStr_(rows[r][gifterCol]) || '-' : '-';
      var gift = giftCol >= 0 ? cleanStr_(rows[r][giftCol]) || '-' : '-';
      byVj[vj] = (byVj[vj] || 0) + coins;
      byGifter[gifter] = (byGifter[gifter] || 0) + coins;
      byGift[gift] = (byGift[gift] || 0) + coins;
    }
  }
  var top = function(map, n) { return Object.keys(map).map(function(k) { return { name: k, coins: map[k] }; }).sort(function(a, b) { return b.coins - a.coins; }).slice(0, n); };
  return { available: true, totalCoins: totalCoins, count: count, topVjs: top(byVj, 10), topGifters: top(byGifter, 10), topGifts: top(byGift, 5) };
}

function aceBuildAttendanceSection_(period) {
  var months = {}, records = [];
  for (var key = period.start; key <= period.end; key = aceAddDays_(key, 1)) months[attendanceMonthFromDate_(key)] = true;
  Object.keys(months).forEach(function(month) {
    var res = getAttendanceRecords_(month, '');
    (res.records || []).forEach(function(r) { if (r.date >= period.start && r.date <= period.end) records.push(r); });
  });
  var counts = { onTime: 0, late: 0, absent: 0, leave: 0 }, lateBy = {};
  records.forEach(function(r) {
    var status = cleanStr_(r.status);
    if (status.indexOf('ลา') === 0) counts.leave++;
    else if (status === 'สาย') { counts.late++; lateBy[r.vjName] = (lateBy[r.vjName] || 0) + (Number(r.lateMinutes) || 0); }
    else if (status === 'ขาดงาน') counts.absent++;
    else counts.onTime++;
  });
  var topLate = Object.keys(lateBy).map(function(k) { return { name: k, minutes: lateBy[k] }; }).sort(function(a, b) { return b.minutes - a.minutes; }).slice(0, 10);
  return { available: true, total: records.length, counts: counts, topLate: topLate };
}

function aceBuildLeaveSection_(period) {
  var rows = aceReadLeaveRequests_();
  var pending = rows.filter(function(r) { return r.status === 'PENDING'; }).length;
  var inPeriod = rows.filter(function(r) { return r.createdAt.slice(0, 10) >= period.start && r.createdAt.slice(0, 10) <= period.end; });
  return { available: true, pending: pending, created: inPeriod.length, approved: inPeriod.filter(function(r) { return r.status === 'APPROVED'; }).length, rejected: inPeriod.filter(function(r) { return r.status === 'REJECTED'; }).length };
}

function aceBuildErrorSection_(period) {
  var sheet = aceSheetByName_(SpreadsheetApp.getActiveSpreadsheet(), ACE_ERROR_SHEET_NAME_);
  if (!sheet || sheet.getLastRow() < 2) return { available: true, distinct: 0, occurrences: 0, top: [] };
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, ACE_ERROR_HEADERS_.length).getDisplayValues();
  var list = rows.filter(function(r) { return r[1].slice(0, 10) >= period.start && r[0].slice(0, 10) <= period.end; })
    .map(function(r) { return { where: r[3], message: r[4], count: Number(r[7]) || 1 }; });
  list.sort(function(a, b) { return b.count - a.count; });
  return { available: true, distinct: list.length, occurrences: list.reduce(function(s, e) { return s + e.count; }, 0), top: list.slice(0, 5) };
}

function aceBuildReportData_(settings, todayKey) {
  var period = aceReportPeriod_(settings.frequency, todayKey);
  var data = { period: period, frequency: settings.frequency, generatedAt: Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm') };
  var run = function(name, fn) {
    if (!settings.sections[name]) return;
    try { data[name] = fn(period); } catch (err) { aceRecordError_('SERVER', 'aceBuildReportData_.' + name, err, 'SYSTEM', ''); data[name] = { available: false, note: 'สร้างส่วนนี้ไม่สำเร็จ' }; }
  };
  run('kpi', aceBuildKpiSection_);
  run('gifts', aceBuildGiftSection_);
  run('attendance', aceBuildAttendanceSection_);
  run('leave', aceBuildLeaveSection_);
  run('errors', aceBuildErrorSection_);
  run('usage', aceBuildUsageSection_);
  return data;
}

function aceHtml_(value) {
  return String(value === null || value === undefined ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function aceNum_(value) {
  var n = Math.round(Number(value) || 0);
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function aceRenderReportHtml_(data) {
  var freqLabel = { daily: 'รายวัน', weekly: 'รายสัปดาห์', monthly: 'รายเดือน' }[data.frequency] || '';
  var card = function(label, value) { return '<td style="padding:10px 12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px"><div style="font-size:11px;color:#64748b">' + aceHtml_(label) + '</div><div style="font-size:18px;font-weight:800;color:#1e293b">' + aceHtml_(value) + '</div></td>'; };
  var table = function(headers, rows) {
    return '<table style="width:100%;border-collapse:collapse;font-size:12px;margin-top:6px"><tr>' + headers.map(function(h) { return '<th style="text-align:left;padding:6px;border-bottom:2px solid #cbd5e1;color:#475569">' + aceHtml_(h) + '</th>'; }).join('') + '</tr>' +
      rows.map(function(row) { return '<tr>' + row.map(function(c) { return '<td style="padding:6px;border-bottom:1px solid #e2e8f0">' + aceHtml_(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>';
  };
  var section = function(title, body) { return '<h2 style="font-size:15px;color:#312e81;margin:22px 0 6px">' + aceHtml_(title) + '</h2>' + body; };
  var note = function(s) { return '<p style="color:#94a3b8;font-size:12px">' + aceHtml_(s && s.note || 'ไม่มีข้อมูล') + '</p>'; };
  var html = '<div style="font-family:Tahoma,Arial,sans-serif;max-width:720px;margin:auto;color:#1e293b">' +
    '<div style="background:linear-gradient(90deg,#312e81,#6d28d9);color:#fff;padding:18px 20px;border-radius:14px"><div style="font-size:12px;opacity:.85">ACE Content Portal · รายงานสรุป' + freqLabel + '</div><div style="font-size:20px;font-weight:800">' + aceHtml_(data.period.label) + '</div></div>';
  if (data.kpi) {
    var k = data.kpi;
    html += section('💎 KPI', k.available ? '<p style="font-size:12px;color:#64748b">ยอดสะสมของแท็บ ' + aceHtml_(k.month) + '</p><table style="width:100%;border-spacing:6px"><tr>' + card('ยอดในช่วงรายงาน', aceNum_(k.periodTotal)) + card('ยอดสะสมทั้งเดือน', aceNum_(k.total)) + card('เป้าหมายรวม', aceNum_(k.target)) + card('ความคืบหน้า', k.progress + '%') + '</tr></table>' +
      '<p style="font-size:12px">ถึงเป้าแล้ว ' + k.achievedCount + ' จาก ' + k.vjCount + ' คน</p>' +
      table(['อันดับ', 'VJ', 'ทีม', 'ยอดช่วงนี้', 'ยอดสะสม', '%'], k.topVjs.map(function(v, i) { return [i + 1, v.vjName, v.team, aceNum_(v.period), aceNum_(v.diamonds), v.progress + '%']; })) +
      table(['ทีม', 'คน', 'ยอดช่วงนี้', 'ยอดสะสม', 'เป้า', '%', 'ถึงเป้า'], k.teams.map(function(t) { return [t.team, t.members, aceNum_(t.period), aceNum_(t.diamonds), aceNum_(t.target), t.progress + '%', t.achieved]; })) : note(k));
  }
  if (data.gifts) {
    var g = data.gifts;
    html += section('🎁 Gift', g.available ? '<table style="width:100%;border-spacing:6px"><tr>' + card('Coins รวม', aceNum_(g.totalCoins)) + card('จำนวนรายการ', aceNum_(g.count)) + '</tr></table>' +
      table(['VJ ที่ได้ Coins มากสุด', 'Coins'], g.topVjs.map(function(v) { return [v.name, aceNum_(v.coins)]; })) +
      table(['ผู้ส่งของขวัญสูงสุด', 'Coins'], g.topGifters.map(function(v) { return [v.name, aceNum_(v.coins)]; })) : note(g));
  }
  if (data.attendance) {
    var a = data.attendance;
    html += section('⏱️ การเข้างาน', a.available ? '<table style="width:100%;border-spacing:6px"><tr>' + card('ตรงเวลา', a.counts.onTime) + card('สาย', a.counts.late) + card('ขาดงาน', a.counts.absent) + card('ลา', a.counts.leave) + '</tr></table>' +
      (a.topLate.length ? table(['สายรวมมากที่สุด', 'นาที'], a.topLate.map(function(v) { return [v.name, aceNum_(v.minutes)]; })) : '') : note(a));
  }
  if (data.leave) {
    var l = data.leave;
    html += section('📝 คำขอลา / สลับกะ', l.available ? '<table style="width:100%;border-spacing:6px"><tr>' + card('รออนุมัติตอนนี้', l.pending) + card('ยื่นใหม่ในช่วงนี้', l.created) + card('อนุมัติ', l.approved) + card('ไม่อนุมัติ', l.rejected) + '</tr></table>' : note(l));
  }
  if (data.errors) {
    var e = data.errors;
    html += section('⚠️ Error ของระบบ', e.available ? '<p style="font-size:12px">' + e.distinct + ' รายการ เกิดรวม ' + e.occurrences + ' ครั้ง</p>' + (e.top.length ? table(['ตำแหน่ง', 'ข้อความ', 'ครั้ง'], e.top.map(function(x) { return [x.where, String(x.message).slice(0, 120), x.count]; })) : '') : note(e));
  }
  if (data.usage) {
    var u = data.usage;
    var typeText = Object.keys(u.byType || {}).map(function(t) { return t + ' ' + u.byType[t]; }).join(' · ');
    html += section('📈 การใช้งานระบบ', u.available ? '<table style="width:100%;border-spacing:6px"><tr>' + card('ผู้ใช้ที่ใช้งาน', u.activeUsers) + card('เฉลี่ยต่อวัน', u.avgDailyUsers) + card('เข้าสู่ระบบสำเร็จ', aceNum_(u.logins)) + card('เข้าสู่ระบบไม่สำเร็จ', aceNum_(u.failedLogins)) + '</tr></table>' +
      '<p style="font-size:12px">' + aceHtml_(typeText) + (u.peakHour !== null ? ' · ช่วงที่ใช้มากที่สุด ' + u.peakHour + ':00–' + u.peakHour + ':59 น.' : '') + (u.truncated ? ' · (นับจาก Log ล่าสุด ' + aceNum_(ACE_USAGE_MAX_ROWS_) + ' แถว)' : '') + '</p>' +
      (u.topPages.length ? table(['หน้า/เมนูที่ใช้บ่อย', 'ครั้ง'], u.topPages.map(function(x) { return [x.name, aceNum_(x.count)]; })) : '') +
      (u.topUsers.length ? table(['ผู้ใช้ที่ใช้งานมากสุด', 'ประเภท', 'ครั้ง'], u.topUsers.slice(0, 5).map(function(x) { return [x.name, x.type, aceNum_(x.count)]; })) : '') : note(u));
  }
  html += '<p style="margin-top:24px;font-size:11px;color:#94a3b8">สร้างอัตโนมัติเมื่อ ' + aceHtml_(data.generatedAt) + ' · ตั้งค่าหรือยกเลิกได้ที่เมนู เครื่องมือระบบ ใน ACE Content Portal</p></div>';
  return html;
}

/** สร้างไฟล์ Excel แนบ: ใช้ Google Sheet ชั่วคราวแล้ว export เป็น .xlsx */
function aceBuildReportExcel_(data, fileName, actor) {
  var mark='ACE · '+String(actor||'SYSTEM').replace(/[\r\n]/g,' ')+' · '+Utilities.formatDate(new Date(),'Asia/Bangkok','yyyy-MM-dd HH:mm')+' ICT';
  var temp = null;
  try {
    temp = SpreadsheetApp.create(fileName);
    var sheets = [];
    if (data.kpi && data.kpi.available) {
      sheets.push(['KPI_VJ', [['VJ', 'ทีม', 'ยอดช่วงรายงาน', 'ยอดสะสม', 'เป้าหมาย', '%']].concat(data.kpi.allVjs.map(function(v) { return [v.vjName, v.team, v.period, v.diamonds, v.target, v.progress]; }))]);
      sheets.push(['KPI_ทีม', [['ทีม', 'คน', 'ยอดช่วงรายงาน', 'ยอดสะสม', 'เป้าหมาย', '%', 'ถึงเป้า']].concat(data.kpi.teams.map(function(t) { return [t.team, t.members, t.period, t.diamonds, t.target, t.progress, t.achieved]; }))]);
    }
    if (data.gifts && data.gifts.available) {
      sheets.push(['Gift_VJ', [['VJ', 'Coins']].concat(data.gifts.topVjs.map(function(v) { return [v.name, v.coins]; }))]);
      sheets.push(['Gift_ผู้ส่ง', [['ผู้ส่ง', 'Coins']].concat(data.gifts.topGifters.map(function(v) { return [v.name, v.coins]; }))]);
    }
    if (data.attendance && data.attendance.available) {
      var c = data.attendance.counts;
      sheets.push(['เข้างาน', [['สถานะ', 'จำนวน'], ['ตรงเวลา', c.onTime], ['สาย', c.late], ['ขาดงาน', c.absent], ['ลา', c.leave]]]);
    }
    if (!sheets.length) return null;
    var first = temp.getSheets()[0];
    sheets.forEach(function(entry, index) {
      var sheet = index === 0 ? first.setName(entry[0]) : aceInsertSheet_(temp, entry[0]);
      sheet.getRange(1, 1, entry[1].length, entry[1][0].length).setValues(entry[1]);
      sheet.getRange(1, 1, 1, entry[1][0].length).setFontWeight('bold');
      var col=entry[1][0].length+1;
      sheet.setColumnWidth(col,340);
      sheet.getRange(1,col,entry[1].length,1).setValues(entry[1].map(function(_,i){return [i===0||i%12===0?mark:''];})).setFontSize(9).setFontColor('#8291a6').setWrap(true);
      sheet.setFrozenRows(1);
    });
    SpreadsheetApp.flush();
    var response = UrlFetchApp.fetch('https://docs.google.com/spreadsheets/d/' + temp.getId() + '/export?format=xlsx', { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (response.getResponseCode() !== 200) throw new Error('export xlsx HTTP ' + response.getResponseCode());
    return response.getBlob().setName(fileName + '.xlsx');
  } catch (err) {
    aceRecordError_('SERVER', 'aceBuildReportExcel_', err, 'SYSTEM', '');
    return null;
  } finally {
    if (temp) { try { DriveApp.getFileById(temp.getId()).setTrashed(true); } catch (ignore) {} }
  }
}

function aceSendReport_(settings, todayKey, actor) {
  var data = aceBuildReportData_(settings, todayKey);
  var freqLabel = { daily: 'รายวัน', weekly: 'รายสัปดาห์', monthly: 'รายเดือน' }[settings.frequency];
  var subject = 'ACE Content Portal · รายงานสรุป' + freqLabel + ' · ' + data.period.label;
  var options = { to: settings.recipients.join(','), subject: subject, htmlBody: aceRenderReportHtml_(data), name: 'ACE Content Portal' };
  if (settings.attachExcel) {
    var blob = aceBuildReportExcel_(data, 'ACE-Report-' + data.period.start + '_' + data.period.end, actor);
    if (blob) options.attachments = [blob];
  }
  // MailApp นับโควตาตามจำนวนผู้รับ: ถ้าไม่พอ แจ้งเหตุผลให้ชัดแทน Error ภาษาอังกฤษ
  var mailQuota = -1;
  try { mailQuota = MailApp.getRemainingDailyQuota(); } catch (ignore) {}
  if (mailQuota >= 0 && mailQuota < settings.recipients.length) throw new Error('โควตาอีเมลของวันนี้เหลือ ' + mailQuota + ' ฉบับ ไม่พอส่งถึงผู้รับ ' + settings.recipients.length + ' คน');
  MailApp.sendEmail(options);
  settings.lastSentAt = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
  settings.lastSentKey = todayKey;
  settings.lastStatus = 'OK';
  settings.lastMessage = 'ส่งถึง ' + settings.recipients.length + ' คน · ' + data.period.label + (options.attachments ? ' · แนบ Excel' : '');
  aceWriteReportSettings_(settings);
  writeLog_('SYSTEM', actor || 'SYSTEM', 'EMAIL_REPORT_SENT', settings.lastMessage, '-', '-');
  return data;
}

/** ตัวจัดการ trigger รายวัน: ส่งเฉพาะวันที่ถึงรอบ และไม่ส่งซ้ำในวันเดียวกัน */
function runAceScheduledReport() {
  var settings = aceReadReportSettings_();
  var todayKey = aceDateKey_(new Date());
  if (!aceReportIsDue_(settings, todayKey)) return { success: false, message: 'ยังไม่ถึงรอบส่ง' };
  // trigger ทำงานเบื้องหลัง: รอคิวได้นาน (ผู้ใช้อาจกำลังบันทึกข้อมูลอยู่) แทนการข้ามรอบส่งทั้งวัน
  var lock = aceAcquireJob_('REPORT', 600, 30000);
  if (!lock) return { success: false, message: 'กำลังส่งรายงานอยู่' };
  try {
    settings = aceReadReportSettings_();
    if (!aceReportIsDue_(settings, todayKey)) return { success: false, message: 'ส่งไปแล้ววันนี้' };
    aceSendReport_(settings, todayKey, 'SYSTEM');
    return { success: true };
  } catch (err) {
    aceRecordError_('TRIGGER', 'runAceScheduledReport', err, 'SYSTEM', '');
    settings.lastStatus = 'FAILED';
    settings.lastMessage = 'ส่งไม่สำเร็จ: ' + aceErrorText_(err).slice(0, 200);
    settings.lastSentKey = todayKey; // ไม่ส่งซ้ำวนทั้งวัน
    aceWriteReportSettings_(settings);
    return { success: false, message: settings.lastMessage };
  } finally {
    lock.releaseLock();
  }
}

function getReportScheduleForAdmin(sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var remaining = -1;
  try { remaining = MailApp.getRemainingDailyQuota(); } catch (ignore) {}
  return { success: true, settings: aceReadReportSettings_(), remainingQuota: remaining };
}

function saveReportScheduleForAdmin(payload, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  payload = payload && typeof payload === 'object' ? payload : {};
  var settings = aceReadReportSettings_();
  var recipients = String(payload.recipients || '').split(/[\s,;]+/).map(cleanStr_).filter(String);
  var invalid = recipients.filter(function(e) { return !aceIsEmail_(e); });
  if (invalid.length) return { success: false, message: 'อีเมลไม่ถูกต้อง: ' + invalid.slice(0, 3).join(', ') };
  recipients = recipients.filter(function(e, i) { return recipients.indexOf(e) === i; });
  if (recipients.length > ACE_REPORT_MAX_RECIPIENTS_) return { success: false, message: 'ใส่ผู้รับได้ไม่เกิน ' + ACE_REPORT_MAX_RECIPIENTS_ + ' อีเมล' };
  if (payload.enabled === true && !recipients.length) return { success: false, message: 'กรุณาใส่อีเมลผู้รับอย่างน้อย 1 อีเมล' };
  if (['daily', 'weekly', 'monthly'].indexOf(payload.frequency) < 0) return { success: false, message: 'เลือกความถี่ไม่ถูกต้อง' };
  var hour = Number(payload.hour), weekday = Number(payload.weekday), dom = Number(payload.dayOfMonth);
  if (!(hour >= 0 && hour <= 23 && Math.floor(hour) === hour)) return { success: false, message: 'เวลาส่งต้องเป็น 0–23 นาฬิกา' };
  if (!(weekday >= 0 && weekday <= 6)) return { success: false, message: 'เลือกวันในสัปดาห์ไม่ถูกต้อง' };
  if (!(dom >= 1 && dom <= 28)) return { success: false, message: 'วันที่ส่งรายเดือนต้องเป็น 1–28' };
  var sections = payload.sections && typeof payload.sections === 'object' ? payload.sections : {};
  settings.enabled = payload.enabled === true;
  settings.frequency = payload.frequency;
  settings.hour = hour; settings.weekday = Math.floor(weekday); settings.dayOfMonth = Math.floor(dom);
  settings.recipients = recipients;
  settings.sections = { kpi: sections.kpi === true, gifts: sections.gifts === true, attendance: sections.attendance === true, leave: sections.leave === true, errors: sections.errors === true, usage: sections.usage === true };
  if (!Object.keys(settings.sections).some(function(k) { return settings.sections[k]; })) return { success: false, message: 'เลือกหัวข้อในรายงานอย่างน้อย 1 หัวข้อ' };
  settings.attachExcel = payload.attachExcel === true;
  try {
    aceSyncDailyTrigger_(ACE_REPORT_TRIGGER_HANDLER_, settings.enabled, settings.hour);
  } catch (err) {
    aceRecordError_('SERVER', 'saveReportScheduleForAdmin', err, auth.session.userName, '');
    aceWriteReportSettings_(settings);
    return { success: false, settings: settings, message: 'บันทึกการตั้งค่าแล้ว แต่ตั้งเวลาส่งอัตโนมัติไม่ได้ (' + aceErrorText_(err).slice(0, 160) + ') ให้เจ้าของสคริปต์เปิด Apps Script editor แล้วรันฟังก์ชัน aceSetupPermissions 1 ครั้ง' };
  }
  aceWriteReportSettings_(settings);
  writeLog_('ADMIN', auth.session.userName, 'EMAIL_REPORT_SETTINGS_UPDATED', (settings.enabled ? 'เปิด' : 'ปิด') + 'รายงานอีเมล ' + settings.frequency + ' ผู้รับ ' + recipients.length + ' คน', ipAddress, deviceInfo);
  return { success: true, settings: settings, message: settings.enabled ? 'บันทึกแล้ว ระบบจะส่งรายงานตามรอบที่ตั้งไว้' : 'บันทึกแล้ว (ปิดการส่งอัตโนมัติ)' };
}

function previewReportForAdmin(frequency, sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var settings = aceReadReportSettings_();
  if (['daily', 'weekly', 'monthly'].indexOf(frequency) >= 0) settings.frequency = frequency;
  var data = aceBuildReportData_(settings, aceDateKey_(new Date()));
  return { success: true, html: aceRenderReportHtml_(data), period: data.period };
}

function sendReportNowForAdmin(sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var settings = aceReadReportSettings_();
  if (!settings.recipients.length) return { success: false, message: 'กรุณาบันทึกอีเมลผู้รับก่อน' };
  var lock = aceAcquireJob_('REPORT', 600, 5000);
  if (!lock) return { success: false, message: 'กำลังส่งรายงานอยู่' };
  try {
    var keep = settings.lastSentKey;
    aceSendReport_(settings, aceDateKey_(new Date()), auth.session.userName);
    // การส่งด้วยมือไม่ทำให้รอบอัตโนมัติของวันนี้ถูกข้าม
    settings.lastSentKey = keep;
    aceWriteReportSettings_(settings);
    return { success: true, settings: settings, message: settings.lastMessage };
  } catch (err) {
    aceRecordError_('SERVER', 'sendReportNowForAdmin', err, auth.session.userName, '');
    return { success: false, message: 'ส่งรายงานไม่สำเร็จ: ' + aceErrorText_(err).slice(0, 200) };
  } finally {
    lock.releaseLock();
  }
}

