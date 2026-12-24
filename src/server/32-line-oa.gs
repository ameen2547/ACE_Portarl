// =====================================================================
// 💚 LINE OA รายบุคคล
// - VJ/แอดมินแต่ละคนผูกบัญชี LINE ของตัวเองกับ ACE Portal:
//   กด "ผูก LINE" ในเว็บ → ได้รหัส 6 หลัก (ใช้ได้ 15 นาที) → แอดเพื่อน LINE OA แล้วพิมพ์รหัสส่งในแชท
// - หลังผูกแล้ว: พิมพ์ "ยอด" ในแชทเพื่อดูยอดของตัวเอง (แอดมินได้สรุปทั้งระบบ), "ยกเลิก" เพื่อเลิกผูก
//   ระบบส่งแจ้งเตือนส่วนตัว: สรุปยอดรายวัน, ผลคำขอลา/สลับกะ, ประกาศใหม่ (เปิด/ปิดได้)
// - แอดมิน (สิทธิ์ lineOa / Super Admin) ดูสรุปทุกอย่าง: ใครผูกแล้ว/ยังไม่ผูก, ประวัติข้อความเข้า–ออก,
//   โควตาข้อความของ OA, ส่งข้อความหาคน/ทีม/ทุกคน, ยกเลิกการผูกแทนได้
// - Channel access token เก็บใน Script Properties (ACE_LINE_CHANNEL_TOKEN ตัวเดียวกับแจ้งเตือนรายวัน)
//   ไม่ส่งกลับไปหน้าเว็บ
// - Apps Script อ่าน header ของ webhook ไม่ได้ จึงตรวจลายเซ็น X-Line-Signature ไม่ได้
//   ใช้ "กุญแจลับ" ใน URL ของ webhook แทน (?line=<key>) และรับเฉพาะ event ที่รู้จัก
// =====================================================================
var ACE_LINE_OA_SETTINGS_PROPERTY_ = 'ACE_LINE_OA_SETTINGS_V1';
var ACE_LINE_WEBHOOK_KEY_PROPERTY_ = 'ACE_LINE_WEBHOOK_KEY';
var ACE_LINE_LINKS_SHEET_ = 'LINE_Links';
var ACE_LINE_LOG_SHEET_ = 'LINE_Log';
var ACE_LINE_LINK_HEADERS_ = ['Account Key', 'User Type', 'Name', 'Team', 'Employee ID', 'LINE User ID', 'LINE Name', 'Linked At', 'Status', 'Last Message At', 'Push Count', 'Prefs'];
var ACE_LINE_LOG_HEADERS_ = ['Time', 'Direction', 'Account Key', 'Name', 'Kind', 'Text', 'Result'];
var ACE_LINE_CODE_TTL_SECONDS_ = 900;
var ACE_LINE_DIGEST_HANDLER_ = 'runAceLineDigest';
var ACE_LINE_REPLY_URL_ = 'https://api.line.me/v2/bot/message/reply';
var ACE_LINE_PROFILE_URL_ = 'https://api.line.me/v2/bot/profile/';
var ACE_LINE_QUOTA_URL_ = 'https://api.line.me/v2/bot/message/quota';
var ACE_LINE_MAX_SEND_ = 150;
var ACE_LINE_LOG_KEEP_ = 2000;

// ---------- ส่วนที่ไม่แตะ Apps Script (ทดสอบได้) ----------
// ACE_LINE_OA_PURE_START
function aceLineDefaultSettings_() {
  return { digestEnabled: false, digestHour: 9, notifyLeave: true, notifyAnnouncements: false, adminDigest: true, notifyShift: true, notifyQueue: true, notifyHub: true };
}
function aceLineNormalizeSettings_(s) {
  var d = aceLineDefaultSettings_();
  s = s || {};
  return {
    digestEnabled: s.digestEnabled === true,
    digestHour: Math.max(0, Math.min(23, Math.floor(Number(s.digestHour === undefined ? d.digestHour : s.digestHour)) || 0)),
    notifyLeave: s.notifyLeave !== false,
    notifyAnnouncements: s.notifyAnnouncements === true,
    adminDigest: s.adminDigest !== false,
    notifyShift: s.notifyShift !== false,
    notifyQueue: s.notifyQueue !== false,
    notifyHub: s.notifyHub !== false
  };
}
/** คีย์บัญชีที่ใช้ผูก: VJ ใช้ชื่อในวงการ (normalize), แอดมินใช้ชื่อผู้ใช้ */
function aceLineAccountKey_(userType, name) {
  var n = String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!n) return '';
  return (userType === 'ADMIN' ? 'ADMIN:' : 'VJ:') + n;
}
/** แยกคำสั่งจากข้อความที่ผู้ใช้พิมพ์ใน LINE */
function aceLineParseCommand_(text) {
  var t = String(text || '').trim();
  var compact = t.replace(/[\s-]/g, '').toUpperCase().replace(/^ACE/, '');
  if (/^\d{6}$/.test(compact)) return { cmd: 'link', code: compact };
  var lower = t.toLowerCase();
  if (/^(ยอด|สรุป|ยอดของฉัน|score|kpi|summary)$/.test(lower)) return { cmd: 'score' };
  if (/^(ยกเลิก|ยกเลิกผูก|เลิกผูก|unlink)$/.test(lower)) return { cmd: 'unlink' };
  if (/^(สถานะ|ฉันคือใคร|status|whoami)$/.test(lower)) return { cmd: 'status' };
  if (/^(กะ|ตารางงาน|ตาราง|shift|schedule)$/.test(lower)) return { cmd: 'shift' };
  if (/^(คิว|คิวไลฟ์|คิวlive|queue|live)$/.test(lower)) return { cmd: 'queue' };
  if (/^(คำขอ|คำขอของฉัน|อนุมัติ|request|requests)$/.test(lower)) return { cmd: 'requests' };
  if (/^(แจ้งเตือน|noti|notifications)$/.test(lower)) return { cmd: 'notifications' };
  if (/^(เสี่ยง|ความเสี่ยง|risk|smartkpi)$/.test(lower)) return { cmd: 'risk' };
  if (/^(pk|พีเค|แข่ง)$/.test(lower)) return { cmd: 'pk' };
  return { cmd: 'help' };
}
function aceLineHelpText_(linked) {
  return linked
    ? 'คำสั่ง ACE Portal\n• ยอด = ยอดของคุณ (แอดมิน: สรุปทั้งระบบ)\n• กะ = ตารางงาน 7 วันข้างหน้า\n• คิว = คิว LIVE ที่จะถึง\n• คำขอ = คำขอ/อนุมัติใน Ops Hub\n• แจ้งเตือน = แจ้งเตือนที่ยังไม่อ่าน\n• เสี่ยง = Smart KPI (แอดมิน)\n• PK = การแข่ง PK\n• สถานะ = ดูว่าผูกกับบัญชีไหน\n• ยกเลิก = เลิกผูก LINE นี้'
    : 'ยังไม่ได้ผูกบัญชี ACE Portal\n1) เข้า ACE Portal > เมนู 💚 LINE ของฉัน\n2) กด "สร้างรหัสผูก LINE"\n3) พิมพ์รหัส 6 หลักส่งมาในแชทนี้';
}
/** ข้อความสรุปยอดส่วนตัวของ VJ (vj = แถวจาก allVjs, minDaily = ยอดขั้นต่ำต่อวัน) */
function aceLineVjScoreText_(name, vj, periodLabel, minDaily, fmt) {
  fmt = fmt || function(n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
  if (!vj) return '📊 ' + name + '\nยังไม่พบยอดของคุณในเดือนนี้ ถ้าคิดว่าผิดพลาดกรุณาแจ้งหัวหน้าทีม';
  var lines = ['📊 ยอดของ ' + name + ' (' + (vj.team || '-') + ')'];
  lines.push('💎 ' + periodLabel + ': ' + fmt(vj.period));
  var min = Number(minDaily) || 0;
  if (min > 0) lines.push(Number(vj.period) >= min ? '✅ ถึงยอดขั้นต่ำรายวันแล้ว (' + fmt(min) + ')' : '🔴 ต่ำกว่ายอดขั้นต่ำรายวัน (ขาดอีก ' + fmt(min - Number(vj.period || 0)) + ')');
  lines.push('📈 สะสมเดือนนี้: ' + fmt(vj.diamonds) + (vj.target > 0 ? ' / ' + fmt(vj.target) + ' (' + vj.progress + '%)' : ''));
  if (vj.target > 0 && vj.diamonds < vj.target) lines.push('🎯 ขาดอีก ' + fmt(vj.target - vj.diamonds) + ' ถึงเป้าเดือน');
  return lines.join('\n');
}
/** สรุปภาพรวมการผูก LINE สำหรับแอดมิน (links = แถวที่ผูกอยู่, roster = VJ ที่ Active) */
function aceLineBuildSummary_(links, roster, normalize) {
  normalize = normalize || function(s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); };
  var active = links.filter(function(l) { return l.status === 'ACTIVE'; });
  var linkedVj = Object.create(null);
  active.forEach(function(l) { if (l.userType === 'VJ') linkedVj[normalize(l.name)] = true; });
  var teams = Object.create(null);
  var unlinked = [];
  (roster || []).forEach(function(p) {
    var team = p.team || 'ไม่ระบุทีม';
    var t = teams[team] || (teams[team] = { team: team, total: 0, linked: 0 });
    t.total++;
    if (linkedVj[normalize(p.stageName)]) t.linked++;
    else unlinked.push({ name: p.stageName, team: team });
  });
  var teamList = Object.keys(teams).map(function(k) { var t = teams[k]; t.percent = t.total ? Math.round(t.linked / t.total * 100) : 0; return t; })
    .sort(function(a, b) { return b.percent - a.percent || String(a.team).localeCompare(String(b.team)); });
  return {
    linkedTotal: active.length,
    linkedVj: active.filter(function(l) { return l.userType === 'VJ'; }).length,
    linkedAdmin: active.filter(function(l) { return l.userType === 'ADMIN'; }).length,
    rosterTotal: (roster || []).length,
    unlinked: unlinked.sort(function(a, b) { return String(a.team).localeCompare(String(b.team)) || String(a.name).localeCompare(String(b.name)); }),
    teams: teamList
  };
}
// ACE_LINE_OA_PURE_END

// ---------- ตั้งค่า / ชีต ----------
function aceLineReadSettings_() {
  try { return aceLineNormalizeSettings_(JSON.parse(aceScriptProps_().getProperty(ACE_LINE_OA_SETTINGS_PROPERTY_) || '{}')); }
  catch (ignore) { return aceLineDefaultSettings_(); }
}
function aceLineWebhookKey_(create) {
  var props = aceScriptProps_();
  var key = cleanStr_(props.getProperty(ACE_LINE_WEBHOOK_KEY_PROPERTY_));
  if (!key && create) { key = Utilities.getUuid().replace(/-/g, ''); props.setProperty(ACE_LINE_WEBHOOK_KEY_PROPERTY_, key); }
  return key;
}
function aceLineSheet_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  // ไม่ใช้ aceSheetByName_ เพราะจำผล "ไม่พบ" ไว้ ทำให้ชีตที่เพิ่งสร้างถูกสร้างซ้ำ
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    try { aceForgetMissingSheets_(aceSpreadsheetIdOf_(ss)); } catch (ignore) {}
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}
function aceLineReadLinks_() {
  var sheet = aceLineSheet_(ACE_LINE_LINKS_SHEET_, ACE_LINE_LINK_HEADERS_);
  var last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, ACE_LINE_LINK_HEADERS_.length).getValues().map(function(r, i) {
    var prefs = {};
    try { prefs = JSON.parse(r[11] || '{}') || {}; } catch (ignore) {}
    return { rowIndex: i + 2, key: cleanStr_(r[0]), userType: cleanStr_(r[1]), name: cleanStr_(r[2]), team: cleanStr_(r[3]), employeeId: cleanStr_(r[4]),
      lineUserId: cleanStr_(r[5]), lineName: cleanStr_(r[6]), linkedAt: cleanStr_(r[7]), status: cleanStr_(r[8]) || 'ACTIVE',
      lastMessageAt: cleanStr_(r[9]), pushCount: Number(r[10]) || 0, prefs: prefs };
  }).filter(function(l) { return l.key; });
}
function aceLineNow_() { return Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss'); }
function aceLineLog_(direction, key, name, kind, text, result) {
  try {
    var sheet = aceLineSheet_(ACE_LINE_LOG_SHEET_, ACE_LINE_LOG_HEADERS_);
    sheet.appendRow([aceLineNow_(), direction, key || '', name || '', kind || '', String(text || '').slice(0, 500), String(result || '').slice(0, 200)]);
    var extra = sheet.getLastRow() - 1 - ACE_LINE_LOG_KEEP_;
    if (extra > 200) sheet.deleteRows(2, extra);
  } catch (logErr) { aceCaptureServerError_(logErr); }
}
function aceLineFindLink_(links, field, value) {
  return links.filter(function(l) { return l.status === 'ACTIVE' && l[field] === value; })[0] || null;
}
function aceLineSetStatus_(link, status) {
  aceLineSheet_(ACE_LINE_LINKS_SHEET_, ACE_LINE_LINK_HEADERS_).getRange(link.rowIndex, 9).setValue(status);
}

// ---------- เรียก LINE API ----------
function aceLineApi_(url, payload) {
  var token = aceLineToken_();
  if (!token) throw new Error('ยังไม่ได้ใส่ LINE Channel access token');
  var options = { method: payload ? 'post' : 'get', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + token } };
  if (payload) { options.contentType = 'application/json'; options.payload = JSON.stringify(payload); }
  var res = UrlFetchApp.fetch(url, options);
  var code = res.getResponseCode();
  return { ok: code >= 200 && code < 300, code: code, body: String(res.getContentText() || '') };
}
function aceLineReply_(replyToken, text) {
  if (!replyToken) return;
  aceLineApi_(ACE_LINE_REPLY_URL_, { replyToken: replyToken, messages: [{ type: 'text', text: String(text).slice(0, 4900) }] });
}
/** ส่งข้อความ push หาคนที่ผูกไว้ คืน true ถ้าสำเร็จ (นับโควตาของ OA) */
function aceLinePushToLink_(link, text, kind) {
  var r;
  try { r = aceLineApi_(ACE_LINE_PUSH_URL_, { to: link.lineUserId, messages: [{ type: 'text', text: String(text).slice(0, 4900) }] }); }
  catch (err) { r = { ok: false, code: 0, body: aceErrorText_(err) }; }
  aceLineLog_('OUT', link.key, link.name, kind, text, r.ok ? 'OK' : 'HTTP ' + r.code + ' ' + r.body.slice(0, 120));
  if (r.ok) {
    try {
      var sheet = aceLineSheet_(ACE_LINE_LINKS_SHEET_, ACE_LINE_LINK_HEADERS_);
      sheet.getRange(link.rowIndex, 11).setValue((link.pushCount || 0) + 1);
      link.pushCount = (link.pushCount || 0) + 1;
    } catch (ignore) {}
  }
  return r.ok;
}
/** แจ้งเตือน VJ หนึ่งคนตามชื่อ (เข้าคิว ส่งตอนจบคำขอ; ไม่ throw) */
function aceLineNotifyVj_(stageName, text, kind) {
  aceLineEnqueue_('VJ', stageName, text, kind, 'notifyLeave');
}
/** เรียกหลังอนุมัติ/ไม่อนุมัติคำขอลา */
function aceLineNotifyLeaveDecision_(request, status, note) {
  var what = request.type === 'SWAP' ? 'สลับกะกับ ' + request.swapWith : (request.leaveType || 'ลา');
  var text = (status === 'APPROVED' ? '✅ อนุมัติแล้ว: ' : '❌ ไม่อนุมัติ: ') + what + '\n📅 ' + request.startDate + (request.endDate && request.endDate !== request.startDate ? ' ถึง ' + request.endDate : '') + (note ? '\n📝 ' + note : '');
  aceLineEnqueue_('VJ', request.stageName, text, 'LEAVE', 'notifyLeave');
  if (request.type === 'SWAP' && status === 'APPROVED' && request.swapWith) aceLineEnqueue_('VJ', request.swapWith, '🔁 ' + request.stageName + ' สลับกะกับคุณ\n📅 ' + request.startDate, 'LEAVE', 'notifyLeave');
}
/** เรียกหลังสร้างประกาศ (ส่งหา VJ ทุกคนที่ผูกไว้ ถ้าแอดมินเปิดไว้) */
function aceLineNotifyAnnouncement_(title, content) {
  var text = '📢 ประกาศใหม่: ' + cleanStr_(title) + '\n' + cleanStr_(content).slice(0, 300);
  aceLineEnqueue_('ALL_VJ', '', text, 'ANNOUNCEMENT', 'notifyAnnouncements');
}

// ---------- Webhook (LINE → ACE) ----------
/** เรียกจาก doPost เมื่อ URL มี ?line=<key> */
function aceHandleLineWebhook_(e) {
  var key = aceLineWebhookKey_(false);
  var given = cleanStr_(e && e.parameter && e.parameter.line);
  if (!key || given !== key) return ContentService.createTextOutput('forbidden');
  var body = {};
  try { body = JSON.parse((e.postData && e.postData.contents) || '{}'); } catch (ignore) {}
  (Array.isArray(body.events) ? body.events : []).slice(0, 20).forEach(function(ev) {
    try { aceLineHandleEvent_(ev); } catch (err) { aceRecordError_('SERVER', 'aceLineHandleEvent_', err, 'LINE', ''); }
  });
  return ContentService.createTextOutput('OK');
}

function aceLineHandleEvent_(ev) {
  var userId = cleanStr_(ev && ev.source && ev.source.userId);
  if (!/^U[0-9a-f]{32}$/.test(userId)) return;
  var links = aceLineReadLinks_();
  var link = aceLineFindLink_(links, 'lineUserId', userId);
  if (ev.type === 'follow') { aceLineReply_(ev.replyToken, 'ยินดีต้อนรับสู่ ACE Portal 💚\n\n' + aceLineHelpText_(!!link)); return; }
  if (ev.type === 'unfollow') { if (link) { aceLineSetStatus_(link, 'BLOCKED'); aceLineLog_('IN', link.key, link.name, 'UNFOLLOW', '', 'บล็อก OA'); } return; }
  if (ev.type !== 'message' || !ev.message || ev.message.type !== 'text') return;
  var text = cleanStr_(ev.message.text).slice(0, 300);
  var parsed = aceLineParseCommand_(text);
  aceLineLog_('IN', link ? link.key : '', link ? link.name : userId.slice(0, 8) + '…', parsed.cmd.toUpperCase(), parsed.cmd === 'link' ? '(รหัสผูก)' : text, '');
  if (link) { try { aceLineSheet_(ACE_LINE_LINKS_SHEET_, ACE_LINE_LINK_HEADERS_).getRange(link.rowIndex, 10).setValue(aceLineNow_()); } catch (ignore) {} }

  if (parsed.cmd === 'link') { aceLineReply_(ev.replyToken, aceLineCompleteLink_(parsed.code, userId, links)); return; }
  if (!link) { aceLineReply_(ev.replyToken, aceLineHelpText_(false)); return; }
  if (parsed.cmd === 'unlink') {
    aceLineSetStatus_(link, 'UNLINKED');
    writeLog_(link.userType, link.name, 'LINE_UNLINKED', 'เลิกผูก LINE จากแชท', '', 'LINE');
    aceLineReply_(ev.replyToken, 'เลิกผูก LINE กับบัญชี ' + link.name + ' แล้ว');
    return;
  }
  if (parsed.cmd === 'status') { aceLineReply_(ev.replyToken, 'LINE นี้ผูกกับ ' + link.name + (link.team ? ' (' + link.team + ')' : '') + '\nผูกเมื่อ ' + link.linkedAt); return; }
  if (parsed.cmd === 'score') { aceLineReply_(ev.replyToken, aceLineScoreFor_(link)); return; }
  if (typeof aceLineCommandReply_ === 'function') {
    var extra = aceLineCommandReply_(parsed.cmd, link);
    if (extra) { aceLineReply_(ev.replyToken, extra); return; }
  }
  aceLineReply_(ev.replyToken, aceLineHelpText_(true));
}

function aceLineCompleteLink_(code, userId, links) {
  var cache = CacheService.getScriptCache();
  var raw = cache.get('ACE_LINE_CODE_' + code);
  if (!raw) return 'รหัสไม่ถูกต้องหรือหมดอายุแล้ว (ใช้ได้ 15 นาที) กรุณาสร้างรหัสใหม่ใน ACE Portal';
  cache.remove('ACE_LINE_CODE_' + code);
  var who = JSON.parse(raw);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return 'ระบบไม่ว่าง กรุณาส่งรหัสอีกครั้ง';
  try {
    var sheet = aceLineSheet_(ACE_LINE_LINKS_SHEET_, ACE_LINE_LINK_HEADERS_);
    // LINE หนึ่งบัญชีผูกได้หนึ่งบัญชี ACE และกลับกัน: ปิดของเดิมก่อน
    links.forEach(function(l) { if (l.status === 'ACTIVE' && (l.key === who.key || l.lineUserId === userId)) sheet.getRange(l.rowIndex, 9).setValue('REPLACED'); });
    var lineName = '';
    try { var p = aceLineApi_(ACE_LINE_PROFILE_URL_ + userId); if (p.ok) lineName = cleanStr_(JSON.parse(p.body).displayName).slice(0, 80); } catch (ignore) {}
    sheet.appendRow([who.key, who.userType, who.name, who.team || '', who.employeeId || '', userId, lineName, aceLineNow_(), 'ACTIVE', aceLineNow_(), 0, '{}']);
  } finally { lock.releaseLock(); }
  writeLog_(who.userType, who.name, 'LINE_LINKED', 'ผูก LINE' + (lineName ? ' (' + lineName + ')' : ''), '', 'LINE');
  aceLineLog_('IN', who.key, who.name, 'LINKED', lineName, 'OK');
  return '✅ ผูก LINE กับ ' + who.name + ' สำเร็จ\nต่อไปจะได้รับแจ้งเตือนส่วนตัวทางแชทนี้\n\n' + aceLineHelpText_(true);
}

function aceLineScoreFor_(link) {
  var period = aceReportPeriod_('daily', aceDateKey_(new Date()));
  if (link.userType === 'ADMIN') return aceAlertText_(aceBuildDailyAlertData_(aceDateKey_(new Date())), { includeMissingList: false });
  var kpi = aceBuildKpiSection_(period);
  if (!kpi.available) return kpi.note || 'ยังไม่มีข้อมูลยอด';
  var me = normalizeMappingVjOwner_(link.name);
  var vj = kpi.allVjs.filter(function(v) { return normalizeMappingVjOwner_(v.vjName) === me; })[0];
  var minDaily = 0;
  try { minDaily = aceReadDailyTarget_().minDaily; } catch (ignore) {}
  return aceLineVjScoreText_(link.name, vj, 'เมื่อวาน (' + period.label + ')', minDaily, aceNum_);
}

// ---------- สรุปรายวันอัตโนมัติ (trigger) ----------
function runAceLineDigest() {
  var settings = aceLineReadSettings_();
  if (!settings.digestEnabled || !aceLineToken_()) return;
  var todayKey = aceDateKey_(new Date());
  var props = aceScriptProps_();
  if (props.getProperty('ACE_LINE_DIGEST_LAST') === todayKey) return;
  props.setProperty('ACE_LINE_DIGEST_LAST', todayKey);
  aceLineSendDigest_(settings, todayKey);
}
function aceLineSendDigest_(settings, todayKey) {
  var links = aceLineReadLinks_().filter(function(l) { return l.status === 'ACTIVE' && !l.prefs.muted && !(l.prefs.digest === false); });
  var period = aceReportPeriod_('daily', todayKey);
  var kpi = aceBuildKpiSection_(period);
  var byName = Object.create(null);
  if (kpi.available) kpi.allVjs.forEach(function(v) { byName[normalizeMappingVjOwner_(v.vjName)] = v; });
  var minDaily = 0;
  try { minDaily = aceReadDailyTarget_().minDaily; } catch (ignore) {}
  var adminText = null, sent = 0, failed = 0;
  links.slice(0, ACE_LINE_MAX_SEND_).forEach(function(l) {
    var text;
    if (l.userType === 'ADMIN') {
      if (!settings.adminDigest) return;
      if (adminText === null) adminText = aceAlertText_(aceBuildDailyAlertData_(todayKey), { includeMissingList: true });
      text = adminText;
    } else {
      if (!kpi.available) return;
      text = '☀️ สรุปประจำวัน\n' + aceLineVjScoreText_(l.name, byName[normalizeMappingVjOwner_(l.name)], 'เมื่อวาน (' + period.label + ')', minDaily, aceNum_);
    }
    if (aceLinePushToLink_(l, text, 'DIGEST')) sent++; else failed++;
  });
  return { sent: sent, failed: failed };
}
function aceLineInstallDigestTrigger_(settings) {
  ScriptApp.getProjectTriggers().forEach(function(t) { if (t.getHandlerFunction() === ACE_LINE_DIGEST_HANDLER_) ScriptApp.deleteTrigger(t); });
  if (settings.digestEnabled) ScriptApp.newTrigger(ACE_LINE_DIGEST_HANDLER_).timeBased().everyDays(1).atHour(settings.digestHour).inTimezone('Asia/Bangkok').create();
}

// ---------- Endpoint ของผู้ใช้ (VJ / แอดมิน ผูก LINE ของตัวเอง) ----------
function aceLineWhoAmI_(auth) {
  var s = auth.session;
  return { key: aceLineAccountKey_(auth.type, s.userName), userType: auth.type, name: s.userName, team: auth.type === 'VJ' ? cleanStr_(s.team) : '', employeeId: auth.type === 'VJ' ? cleanStr_(s.employeeId) : '' };
}
function aceLineMyResponse_(who) {
  var link = aceLineFindLink_(aceLineReadLinks_(), 'key', who.key);
  return { success: true, configured: !!aceLineToken_(), oaId: cleanStr_(aceScriptProps_().getProperty('ACE_LINE_OA_BASIC_ID')),
    linked: !!link, lineName: link ? link.lineName : '', linkedAt: link ? link.linkedAt : '',
    prefs: link ? { muted: !!link.prefs.muted, digest: link.prefs.digest !== false, off: Array.isArray(link.prefs.off) ? link.prefs.off : [] } : { muted: false, digest: true, off: [] },
    categories: ACE_LINE_CATEGORIES_ };
}
function getMyLineLink(sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดสถานะ LINE', function() {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    return aceLineMyResponse_(aceLineWhoAmI_(auth));
  });
}
function createMyLineLinkCode(sessionToken, ipAddress) {
  return aceSafeEndpoint_('สร้างรหัสผูก LINE', function() {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (!aceLineToken_()) return { success: false, message: 'แอดมินยังไม่ได้เชื่อม LINE OA กับระบบ' };
    var who = aceLineWhoAmI_(auth), cache = CacheService.getScriptCache(), code = '';
    for (var i = 0; i < 8 && !code; i++) {
      var c = String(Math.floor(100000 + Math.random() * 900000));
      if (!cache.get('ACE_LINE_CODE_' + c)) code = c;
    }
    if (!code) return { success: false, message: 'สร้างรหัสไม่สำเร็จ กรุณาลองใหม่' };
    cache.put('ACE_LINE_CODE_' + code, JSON.stringify(who), ACE_LINE_CODE_TTL_SECONDS_);
    var res = aceLineMyResponse_(who);
    res.code = code; res.expiresInMinutes = ACE_LINE_CODE_TTL_SECONDS_ / 60;
    return res;
  });
}
function saveMyLinePrefs(prefs, sessionToken, ipAddress) {
  return aceSafeEndpoint_('บันทึกการแจ้งเตือน LINE', function() {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var who = aceLineWhoAmI_(auth);
    var link = aceLineFindLink_(aceLineReadLinks_(), 'key', who.key);
    if (!link) return { success: false, message: 'ยังไม่ได้ผูก LINE' };
    prefs = prefs || {};
    aceLineSheet_(ACE_LINE_LINKS_SHEET_, ACE_LINE_LINK_HEADERS_).getRange(link.rowIndex, 12).setValue(JSON.stringify({ muted: prefs.muted === true, digest: prefs.digest !== false, off: (Array.isArray(prefs.off) ? prefs.off : []).filter(function(k) { return Object.prototype.hasOwnProperty.call(ACE_LINE_CATEGORIES_, k); }) }));
    var res = aceLineMyResponse_(who); res.message = 'บันทึกแล้ว';
    return res;
  });
}
function unlinkMyLine(sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('เลิกผูก LINE', function() {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var who = aceLineWhoAmI_(auth);
    var link = aceLineFindLink_(aceLineReadLinks_(), 'key', who.key);
    if (link) { aceLineSetStatus_(link, 'UNLINKED'); writeLog_(auth.type, who.name, 'LINE_UNLINKED', 'เลิกผูก LINE จากเว็บ', ipAddress, deviceInfo); }
    var res = aceLineMyResponse_(who); res.message = 'เลิกผูก LINE แล้ว';
    return res;
  });
}

// ---------- Endpoint ของแอดมิน (สรุปทุกอย่าง) ----------
function aceLineRequireAdmin_(sessionToken, ipAddress) {
  return requireAdminView_(sessionToken, ipAddress, 'lineOa');
}
function aceLineQuota_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('ACE_LINE_QUOTA_V1');
  if (hit) return JSON.parse(hit);
  var out = { limit: null, used: null };
  try {
    var q = aceLineApi_(ACE_LINE_QUOTA_URL_);
    if (q.ok) { var qb = JSON.parse(q.body); out.limit = qb.type === 'limited' ? Number(qb.value) : null; out.type = qb.type; }
    var c = aceLineApi_(ACE_LINE_QUOTA_URL_ + '/consumption');
    if (c.ok) out.used = Number(JSON.parse(c.body).totalUsage) || 0;
  } catch (ignore) {}
  cache.put('ACE_LINE_QUOTA_V1', JSON.stringify(out), 600);
  return out;
}
function getLineOaAdminSummary(sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดสรุป LINE OA', function() {
    var auth = aceLineRequireAdmin_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var isSuper = !!auth.isSuperAdmin;
    var policy = isSuper ? null : (auth.policy || null);
    var visible = function(l) { return l.userType === 'ADMIN' ? isSuper : (adminTeamAllowed_(policy, l.team) && adminVjAllowed_(policy, l.name, l.team)); };
    var links = aceLineReadLinks_().filter(visible);
    var roster = aceReadRoster_().filter(function(p) { return adminTeamAllowed_(policy, p.team) && adminVjAllowed_(policy, p.stageName, p.team); });
    var summary = aceLineBuildSummary_(links, roster, normalizeMappingVjOwner_);
    var keys = Object.create(null);
    links.forEach(function(l) { keys[l.key] = true; });
    var log = [];
    var logSheet = aceLineSheet_(ACE_LINE_LOG_SHEET_, ACE_LINE_LOG_HEADERS_);
    var last = logSheet.getLastRow();
    if (last >= 2) {
      var start = Math.max(2, last - 499);
      log = logSheet.getRange(start, 1, last - start + 1, ACE_LINE_LOG_HEADERS_.length).getValues().reverse()
        .filter(function(r) { return isSuper || keys[cleanStr_(r[2])]; })
        .slice(0, 300).map(function(r) { return { at: cleanStr_(r[0] instanceof Date ? Utilities.formatDate(r[0], 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss') : r[0]), dir: cleanStr_(r[1]), name: cleanStr_(r[3]), kind: cleanStr_(r[4]), text: cleanStr_(r[5]), result: cleanStr_(r[6]) }; });
    }
    var key = isSuper ? aceLineWebhookKey_(true) : '';
    var url = aceWebAppUrl_();
    return {
      success: true, isSuperAdmin: isSuper, configured: !!aceLineToken_(), settings: aceLineReadSettings_(),
      oaId: cleanStr_(aceScriptProps_().getProperty('ACE_LINE_OA_BASIC_ID')),
      webhookUrl: isSuper && url ? url + (url.indexOf('?') >= 0 ? '&' : '?') + 'line=' + key : '',
      quota: aceLineToken_() ? aceLineQuota_() : null,
      summary: summary,
      links: links.filter(function(l) { return l.status === 'ACTIVE'; }).map(function(l) { return { key: l.key, userType: l.userType, name: l.name, team: l.team, lineName: l.lineName, linkedAt: l.linkedAt, lastMessageAt: l.lastMessageAt, pushCount: l.pushCount, muted: !!l.prefs.muted, digest: l.prefs.digest !== false }; }),
      inactiveCount: links.filter(function(l) { return l.status !== 'ACTIVE'; }).length,
      log: log
    };
  });
}
function saveLineOaSettings(payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บันทึกตั้งค่า LINE OA', function() {
    var auth = requireSuperAdminSession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    payload = payload || {};
    var props = aceScriptProps_();
    var token = cleanStr_(payload.token);
    if (token) {
      if (!/^[A-Za-z0-9+/=._-]{100,300}$/.test(token)) return { success: false, message: 'Channel access token ไม่ถูกรูปแบบ (คัดลอกแบบ long-lived จาก LINE Developers)' };
      props.setProperty(ACE_LINE_TOKEN_PROPERTY_, token);
      CacheService.getScriptCache().remove('ACE_LINE_QUOTA_V1');
    }
    if (payload.oaId !== undefined) {
      var oaId = cleanStr_(payload.oaId).replace(/^@?/, '@');
      if (oaId === '@') props.deleteProperty('ACE_LINE_OA_BASIC_ID');
      else if (/^@[A-Za-z0-9._-]{2,40}$/.test(oaId)) props.setProperty('ACE_LINE_OA_BASIC_ID', oaId);
      else return { success: false, message: 'LINE OA ID ไม่ถูกต้อง (เช่น @123abcd)' };
    }
    if (payload.rotateWebhookKey === true) props.deleteProperty(ACE_LINE_WEBHOOK_KEY_PROPERTY_);
    var before = aceLineReadSettings_();
    var settings = aceLineNormalizeSettings_(payload.settings || before);
    props.setProperty(ACE_LINE_OA_SETTINGS_PROPERTY_, JSON.stringify(settings));
    if (before.digestEnabled !== settings.digestEnabled || before.digestHour !== settings.digestHour) aceLineInstallDigestTrigger_(settings);
    writeLog_('ADMIN', auth.session.userName, 'LINE_OA_SETTINGS', (token ? 'เปลี่ยน token · ' : '') + 'สรุปรายวัน ' + (settings.digestEnabled ? settings.digestHour + ':00' : 'ปิด') + ' · ลา ' + (settings.notifyLeave ? 'เปิด' : 'ปิด') + ' · ประกาศ ' + (settings.notifyAnnouncements ? 'เปิด' : 'ปิด'), ipAddress, deviceInfo);
    var res = getLineOaAdminSummary(sessionToken, ipAddress);
    res.message = 'บันทึกแล้ว';
    return res;
  });
}
/** ส่งข้อความหาผู้ที่ผูก LINE: target = {mode:'all'|'team'|'keys', team, keys[]} */
function sendLineOaMessage(target, text, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('ส่งข้อความ LINE', function() {
    var auth = aceLineRequireAdmin_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    text = String(text || '').trim().slice(0, 2000);
    if (!text) return { success: false, message: 'กรุณาพิมพ์ข้อความ' };
    if (!aceLineToken_()) return { success: false, message: 'ยังไม่ได้ใส่ LINE Channel access token' };
    target = target || {};
    var policy = auth.isSuperAdmin ? null : (auth.policy || null);
    var wanted = Object.create(null);
    (Array.isArray(target.keys) ? target.keys : []).forEach(function(k) { wanted[cleanStr_(k)] = true; });
    var list = aceLineReadLinks_().filter(function(l) {
      if (l.status !== 'ACTIVE') return false;
      if (l.userType === 'ADMIN') { if (policy) return false; }
      else if (!adminTeamAllowed_(policy, l.team) || !adminVjAllowed_(policy, l.name, l.team)) return false;
      if (target.mode === 'team') return l.userType === 'VJ' && l.team === cleanStr_(target.team);
      if (target.mode === 'keys') return !!wanted[l.key];
      return l.userType === 'VJ';
    });
    if (!list.length) return { success: false, message: 'ไม่มีผู้รับที่ผูก LINE ไว้' };
    if (list.length > ACE_LINE_MAX_SEND_) return { success: false, message: 'ส่งได้ครั้งละไม่เกิน ' + ACE_LINE_MAX_SEND_ + ' คน' };
    var body = '📩 จากแอดมิน ACE (' + auth.session.userName + ')\n' + text;
    var sent = 0;
    list.forEach(function(l) { if (aceLinePushToLink_(l, body, 'ADMIN_MESSAGE')) sent++; });
    writeLog_('ADMIN', auth.session.userName, 'LINE_OA_MESSAGE', 'ส่ง LINE ' + sent + '/' + list.length + ' คน: ' + text.slice(0, 80), ipAddress, deviceInfo);
    return { success: true, sent: sent, total: list.length, message: 'ส่งสำเร็จ ' + sent + ' จาก ' + list.length + ' คน' };
  });
}
function adminUnlinkLine(accountKey, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('ยกเลิกการผูก LINE', function() {
    var auth = aceLineRequireAdmin_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var link = aceLineFindLink_(aceLineReadLinks_(), 'key', cleanStr_(accountKey));
    if (!link) return { success: false, message: 'ไม่พบการผูกนี้' };
    var policy = auth.isSuperAdmin ? null : (auth.policy || null);
    if (link.userType === 'ADMIN' ? !!policy : (!adminTeamAllowed_(policy, link.team) || !adminVjAllowed_(policy, link.name, link.team))) return { success: false, message: 'ไม่มีสิทธิ์จัดการบัญชีนี้' };
    aceLineSetStatus_(link, 'UNLINKED');
    writeLog_('ADMIN', auth.session.userName, 'LINE_UNLINKED', 'ยกเลิกการผูก LINE ของ ' + link.name, ipAddress, deviceInfo);
    var res = getLineOaAdminSummary(sessionToken, ipAddress);
    res.message = 'ยกเลิกการผูกของ ' + link.name + ' แล้ว';
    return res;
  });
}
function sendLineDigestNowForAdmin(sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('ส่งสรุปรายวันทาง LINE', function() {
    var auth = requireSuperAdminSession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (!aceLineToken_()) return { success: false, message: 'ยังไม่ได้ใส่ LINE Channel access token' };
    var r = aceLineSendDigest_(aceLineReadSettings_(), aceDateKey_(new Date()));
    writeLog_('ADMIN', auth.session.userName, 'LINE_DIGEST_MANUAL', 'ส่งสรุปรายวันทาง LINE ' + r.sent + ' คน', ipAddress, deviceInfo);
    return { success: true, message: 'ส่งสรุปแล้ว ' + r.sent + ' คน' + (r.failed ? ' (ไม่สำเร็จ ' + r.failed + ')' : '') };
  });
}
