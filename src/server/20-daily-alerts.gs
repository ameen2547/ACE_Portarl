// =====================================================================
// 🔔 แจ้งเตือนอัตโนมัติทุกเช้า
// - สรุปยอดของเมื่อวานส่งให้ผู้บริหารทางอีเมล และ/หรือ LINE (LINE Messaging API)
// - เตือน VJ ที่ "ยังไม่ส่งงาน" = เมื่อวานไม่มียอดเพชร และไม่ได้ลาที่อนุมัติแล้ว
//   (ส่งอีเมลถึง VJ ที่กรอกอีเมลไว้ในโปรไฟล์ + แสดงรายชื่อในสรุปของผู้บริหาร)
// - LINE Notify ปิดบริการแล้ว (31 มี.ค. 2025) จึงใช้ LINE Messaging API แทน:
//   ต้องมี Channel access token (long-lived) ของ LINE Official Account และ ID ผู้รับ
//   (User ID ขึ้นต้น U / Group ID ขึ้นต้น C) เก็บไว้ใน Script Properties ไม่ส่งกลับไปหน้าเว็บ
// =====================================================================
var ACE_ALERT_SETTINGS_PROPERTY_ = 'ACE_DAILY_ALERT_SETTINGS_V1';
var ACE_LINE_TOKEN_PROPERTY_ = 'ACE_LINE_CHANNEL_TOKEN';
var ACE_ALERT_TRIGGER_HANDLER_ = 'runAceDailyAlerts';
var ACE_ALERT_MAX_LINE_TARGETS_ = 10;
var ACE_ALERT_MAX_VJ_EMAILS_ = 60;
var ACE_LINE_PUSH_URL_ = 'https://api.line.me/v2/bot/message/push';

function aceDefaultAlertSettings_() {
  return { enabled: false, hour: 8, emailEnabled: true, emailRecipients: [], lineEnabled: false, lineTargets: [], remindVjs: true, remindVjsEmail: true, includeMissingList: true, lastRunKey: '', lastStatus: '', lastMessage: '', lastRunAt: '' };
}

function aceIsLineTarget_(value) {
  return /^[UCR][0-9a-f]{32}$/.test(cleanStr_(value));
}

function aceReadAlertSettings_() {
  var s = aceDefaultAlertSettings_();
  try {
    var saved = JSON.parse(aceScriptProps_().getProperty(ACE_ALERT_SETTINGS_PROPERTY_) || '{}');
    Object.keys(s).forEach(function(k) { if (saved[k] !== undefined) s[k] = saved[k]; });
  } catch (ignore) {}
  s.enabled = s.enabled === true;
  s.hour = Math.max(0, Math.min(23, Math.floor(Number(s.hour) || 0)));
  s.emailEnabled = s.emailEnabled !== false;
  s.lineEnabled = s.lineEnabled === true;
  s.remindVjs = s.remindVjs !== false;
  s.remindVjsEmail = s.remindVjsEmail !== false;
  s.includeMissingList = s.includeMissingList !== false;
  s.emailRecipients = (Array.isArray(s.emailRecipients) ? s.emailRecipients : []).filter(aceIsEmail_).slice(0, ACE_REPORT_MAX_RECIPIENTS_);
  s.lineTargets = (Array.isArray(s.lineTargets) ? s.lineTargets : []).filter(aceIsLineTarget_).slice(0, ACE_ALERT_MAX_LINE_TARGETS_);
  return s;
}

function aceWriteAlertSettings_(s) { aceScriptProps_().setProperty(ACE_ALERT_SETTINGS_PROPERTY_, JSON.stringify(s)); }
function aceLineToken_() { return cleanStr_(aceScriptProps_().getProperty(ACE_LINE_TOKEN_PROPERTY_)); }

/** VJ ที่ได้รับอนุมัติลาในวันนั้น (key = ชื่อแบบ normalize) */
function aceVjsOnLeave_(dateKey) {
  var map = Object.create(null);
  try {
    aceReadLeaveRequests_().forEach(function(r) {
      if (r.status === 'APPROVED' && r.type === 'LEAVE' && r.startDate <= dateKey && r.endDate >= dateKey) map[normalizeMappingVjOwner_(r.stageName)] = true;
    });
  } catch (ignore) {}
  return map;
}

/**
 * แยก VJ ที่เมื่อวานไม่มียอด (ยังไม่ส่งงาน) ออกจากรายการ KPI (แยกออกมาเพื่อทดสอบ)
 * vjs = [{vjName, team, period}], onLeave = {normalizedName:true}
 */
function aceFindMissingVjs_(vjs, onLeave, normalize) {
  normalize = normalize || function(s) { return String(s || '').trim().toLowerCase(); };
  return (vjs || []).filter(function(v) { return v && v.vjName && !(Number(v.period) > 0) && !onLeave[normalize(v.vjName)]; })
    .map(function(v) { return { vjName: v.vjName, team: v.team || '-' }; })
    .sort(function(a, b) { return String(a.team).localeCompare(String(b.team)) || String(a.vjName).localeCompare(String(b.vjName)); });
}

/** รวมข้อมูลสรุปของเมื่อวาน (ใช้ทั้งอีเมล LINE และหน้าตัวอย่าง) */
function aceBuildDailyAlertData_(todayKey) {
  var period = aceReportPeriod_('daily', todayKey);
  var kpi = aceBuildKpiSection_(period);
  var data = { period: period, kpi: kpi, missing: [], goals: [] };
  if (kpi.available) {
    data.missing = aceFindMissingVjs_(kpi.allVjs, aceVjsOnLeave_(period.end), normalizeMappingVjOwner_);
    try { data.goals = aceGoalProgressForKpi_(kpi); } catch (goalErr) { aceRecordError_('SERVER', 'aceBuildDailyAlertData_.goals', goalErr, 'SYSTEM', ''); }
  }
  return data;
}

function aceAlertText_(data, settings) {
  var k = data.kpi, lines = ['📊 ACE สรุปประจำวัน ' + data.period.label];
  if (!k.available) { lines.push(k.note || 'ไม่มีข้อมูล'); return lines.join('\n'); }
  lines.push('💎 ยอดเมื่อวาน: ' + aceNum_(k.periodTotal));
  lines.push('📈 สะสมเดือนนี้: ' + aceNum_(k.total) + ' / ' + aceNum_(k.target) + ' (' + k.progress + '%)');
  lines.push('✅ ถึงเป้า ' + k.achievedCount + ' จาก ' + k.vjCount + ' คน');
  var top = k.allVjs.filter(function(v) { return v.period > 0; }).sort(function(a, b) { return b.period - a.period; }).slice(0, 5);
  if (top.length) {
    lines.push('', '🏆 Top 5 เมื่อวาน');
    top.forEach(function(v, i) { lines.push((i + 1) + '. ' + v.vjName + ' (' + v.team + ') ' + aceNum_(v.period)); });
  }
  if (k.teams.length) {
    lines.push('', '👥 ทีม (เมื่อวาน / สะสม %)');
    k.teams.slice(0, 10).forEach(function(t) { lines.push('• ' + t.team + ': ' + aceNum_(t.period) + ' / ' + t.progress + '%'); });
  }
  if (data.goals.length) {
    lines.push('', '🎯 เป้าหมาย');
    data.goals.slice(0, 10).forEach(function(g) { lines.push('• ' + g.label + ': ' + g.percent + '% (' + aceNum_(g.actual) + '/' + aceNum_(g.target) + ')'); });
  }
  if (settings.includeMissingList) {
    lines.push('', '⏰ ยังไม่ส่งงาน/ไม่มียอดเมื่อวาน: ' + data.missing.length + ' คน');
    data.missing.slice(0, 30).forEach(function(v) { lines.push('• ' + v.vjName + ' (' + v.team + ')'); });
    if (data.missing.length > 30) lines.push('… และอีก ' + (data.missing.length - 30) + ' คน');
  }
  return lines.join('\n').slice(0, 4900);
}

function aceAlertHtml_(data, settings) {
  var text = aceAlertText_(data, settings);
  return aceMailShell_('สรุปประจำวัน ' + data.period.label, '<pre style="font-family:Tahoma,Arial,sans-serif;font-size:13px;white-space:pre-wrap;line-height:1.6">' + aceHtml_(text) + '</pre>' +
    (aceWebAppUrl_() ? '<p><a href="' + aceHtml_(aceWebAppUrl_()) + '">เปิด ACE Portal</a></p>' : ''));
}

/** ส่งข้อความ LINE (Messaging API push) คืนจำนวนที่ส่งสำเร็จ */
function aceSendLine_(targets, text) {
  var token = aceLineToken_();
  if (!token) throw new Error('ยังไม่ได้ใส่ LINE Channel access token');
  var ok = 0, errors = [];
  targets.forEach(function(to) {
    var res = UrlFetchApp.fetch(ACE_LINE_PUSH_URL_, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + token },
      payload: JSON.stringify({ to: to, messages: [{ type: 'text', text: text }] })
    });
    var code = res.getResponseCode();
    if (code >= 200 && code < 300) ok++;
    else errors.push(to.slice(0, 6) + '…: HTTP ' + code + ' ' + String(res.getContentText() || '').slice(0, 120));
  });
  if (errors.length && !ok) throw new Error('ส่ง LINE ไม่สำเร็จ: ' + errors.join(' | '));
  return { sent: ok, errors: errors };
}

/** อีเมลเตือน VJ ที่ยังไม่ส่งงาน (เฉพาะคนที่กรอกอีเมลในโปรไฟล์) */
function aceRemindMissingVjs_(missing, period) {
  if (!missing.length) return { sent: 0, noEmail: 0 };
  var roster = aceReadRoster_(), profiles = aceReadProfiles_(), url = aceWebAppUrl_();
  var byName = Object.create(null);
  roster.forEach(function(p) { byName[normalizeMappingVjOwner_(p.stageName)] = p; });
  var quota = ACE_ALERT_MAX_VJ_EMAILS_;
  try { quota = Math.min(quota, Math.max(0, MailApp.getRemainingDailyQuota() - ACE_MAIL_QUOTA_RESERVE_)); } catch (ignore) {}
  var sent = 0, noEmail = 0;
  missing.forEach(function(v) {
    var p = byName[normalizeMappingVjOwner_(v.vjName)];
    var entry = p ? profiles[loginTrackingAccountKey_(p.employeeId, p.stageName, p.team)] : null;
    var email = entry ? cleanStr_(entry.row[7]) : '';
    if (!aceIsEmail_(email)) { noEmail++; return; }
    if (sent >= quota) return;
    try {
      aceSendMail_(email, 'ACE Portal: เตือนส่งงานประจำวัน', aceMailShell_('ยังไม่พบยอดของคุณเมื่อวาน',
        '<p>สวัสดี <b>' + aceHtml_(v.vjName) + '</b></p><p>ระบบยังไม่พบยอดเพชร/งานของคุณใน <b>' + aceHtml_(period.label) + '</b></p>' +
        '<p>ถ้าไลฟ์แล้วแต่ยอดยังไม่ขึ้น หรือเป็นวันลา กรุณาแจ้งหัวหน้าทีม' + (url ? ' หรือตรวจสอบใน <a href="' + aceHtml_(url) + '">ACE Portal</a>' : '') + '</p>'));
      sent++;
    } catch (mailErr) { aceRecordError_('TRIGGER', 'aceRemindMissingVjs_', mailErr, v.vjName, ''); }
  });
  return { sent: sent, noEmail: noEmail };
}

function aceRunDailyAlerts_(settings, todayKey, actor, onlyTest) {
  var data = aceBuildDailyAlertData_(todayKey);
  var parts = [], text = aceAlertText_(data, settings);
  if (settings.emailEnabled && settings.emailRecipients.length) {
    MailApp.sendEmail({ to: settings.emailRecipients.join(','), subject: 'ACE สรุปประจำวัน · ' + data.period.label, htmlBody: aceAlertHtml_(data, settings), name: 'ACE Content Portal' });
    parts.push('อีเมล ' + settings.emailRecipients.length + ' คน');
  }
  if (settings.lineEnabled && settings.lineTargets.length) {
    var line = aceSendLine_(settings.lineTargets, text);
    parts.push('LINE ' + line.sent + '/' + settings.lineTargets.length + (line.errors.length ? ' (ผิดพลาด ' + line.errors.length + ')' : ''));
  }
  if (!onlyTest && settings.remindVjs && settings.remindVjsEmail) {
    var r = aceRemindMissingVjs_(data.missing, data.period);
    parts.push('เตือน VJ ' + r.sent + ' คน' + (r.noEmail ? ' (ไม่มีอีเมล ' + r.noEmail + ')' : ''));
  }
  var message = (parts.length ? parts.join(' · ') : 'ไม่มีช่องทางที่เปิดไว้') + ' · ยังไม่ส่งงาน ' + data.missing.length + ' คน';
  writeLog_('SYSTEM', actor || 'SYSTEM', 'DAILY_ALERT_SENT', data.period.label + ' · ' + message, '-', '-');
  return { data: data, message: message };
}

function runAceDailyAlerts() {
  var settings = aceReadAlertSettings_();
  var todayKey = aceDateKey_(new Date());
  if (!settings.enabled || settings.lastRunKey === todayKey) return 'ไม่ต้องส่ง';
  var lock = aceAcquireJob_('DAILY_ALERT', 600, 30000);
  if (!lock) return 'กำลังส่งอยู่';
  try {
    settings = aceReadAlertSettings_();
    if (settings.lastRunKey === todayKey) return 'ส่งไปแล้ววันนี้';
    var result = aceRunDailyAlerts_(settings, todayKey, 'SYSTEM', false);
    settings.lastStatus = 'OK'; settings.lastMessage = result.message;
    return result.message;
  } catch (err) {
    aceRecordError_('TRIGGER', 'runAceDailyAlerts', err, 'SYSTEM', '');
    settings.lastStatus = 'FAILED'; settings.lastMessage = 'ส่งไม่สำเร็จ: ' + aceErrorText_(err).slice(0, 200);
    return settings.lastMessage;
  } finally {
    settings.lastRunKey = todayKey;
    settings.lastRunAt = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    try { aceWriteAlertSettings_(settings); } catch (ignore) {}
    lock.releaseLock();
  }
}

function aceAlertSettingsResponse_(s) {
  var token = aceLineToken_();
  return { success: true, settings: s, lineTokenSet: !!token, lineTokenHint: token ? '••••' + token.slice(-4) : '' };
}

function getDailyAlertSettingsForAdmin(sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  return aceAlertSettingsResponse_(aceReadAlertSettings_());
}

function saveDailyAlertSettingsForAdmin(payload, sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  payload = payload && typeof payload === 'object' ? payload : {};
  var s = aceReadAlertSettings_();
  var emails = String(payload.emailRecipients || '').split(/[\s,;]+/).map(cleanStr_).filter(String);
  var badEmail = emails.filter(function(e) { return !aceIsEmail_(e); });
  if (badEmail.length) return { success: false, message: 'อีเมลไม่ถูกต้อง: ' + badEmail.slice(0, 3).join(', ') };
  var targets = String(payload.lineTargets || '').split(/[\s,;]+/).map(cleanStr_).filter(String);
  var badTarget = targets.filter(function(t) { return !aceIsLineTarget_(t); });
  if (badTarget.length) return { success: false, message: 'LINE ID ไม่ถูกต้อง (ต้องขึ้นต้น U, C หรือ R ตามด้วย 32 ตัวอักษร): ' + badTarget.slice(0, 2).join(', ') };
  emails = emails.filter(function(e, i) { return emails.indexOf(e) === i; }).slice(0, ACE_REPORT_MAX_RECIPIENTS_);
  targets = targets.filter(function(t, i) { return targets.indexOf(t) === i; }).slice(0, ACE_ALERT_MAX_LINE_TARGETS_);
  var hour = Number(payload.hour);
  if (!(hour >= 0 && hour <= 23 && Math.floor(hour) === hour)) return { success: false, message: 'เวลาส่งต้องเป็น 0–23 นาฬิกา' };
  var props = aceScriptProps_();
  var newToken = cleanStr_(payload.lineToken);
  if (payload.clearLineToken === true) props.deleteProperty(ACE_LINE_TOKEN_PROPERTY_);
  else if (newToken) {
    if (newToken.length < 40 || /\s/.test(newToken)) return { success: false, message: 'Channel access token ดูไม่ถูกต้อง (ต้องเป็น long-lived token จาก LINE Developers)' };
    props.setProperty(ACE_LINE_TOKEN_PROPERTY_, newToken);
  }
  s.enabled = payload.enabled === true;
  s.hour = hour;
  s.emailEnabled = payload.emailEnabled === true;
  s.emailRecipients = emails;
  s.lineEnabled = payload.lineEnabled === true;
  s.lineTargets = targets;
  s.remindVjs = payload.remindVjs === true;
  s.remindVjsEmail = payload.remindVjsEmail !== false;
  s.includeMissingList = payload.includeMissingList === true;
  if (s.enabled && !(s.emailEnabled && emails.length) && !(s.lineEnabled && targets.length) && !s.remindVjs) return { success: false, message: 'เปิดอย่างน้อย 1 ช่องทาง: อีเมลผู้บริหาร, LINE หรือเตือน VJ' };
  if (s.lineEnabled && !aceLineToken_()) return { success: false, message: 'ใส่ LINE Channel access token ก่อนเปิดส่ง LINE' };
  try {
    aceSyncDailyTrigger_(ACE_ALERT_TRIGGER_HANDLER_, s.enabled, s.hour);
  } catch (err) {
    aceWriteAlertSettings_(s);
    return { success: false, settings: s, message: 'บันทึกแล้ว แต่ตั้งเวลาอัตโนมัติไม่ได้ (' + aceErrorText_(err).slice(0, 160) + ') ให้เจ้าของสคริปต์รัน aceSetupPermissions 1 ครั้ง' };
  }
  aceWriteAlertSettings_(s);
  writeLog_('ADMIN', auth.session.userName, 'DAILY_ALERT_SETTINGS_UPDATED', (s.enabled ? 'เปิด' : 'ปิด') + 'แจ้งเตือนรายวัน ' + s.hour + ':00 · อีเมล ' + (s.emailEnabled ? emails.length : 0) + ' · LINE ' + (s.lineEnabled ? targets.length : 0) + ' · เตือน VJ ' + (s.remindVjs ? 'เปิด' : 'ปิด') + (newToken ? ' · เปลี่ยน LINE token' : '') + (payload.clearLineToken === true ? ' · ลบ LINE token' : ''), ipAddress, deviceInfo);
  var res = aceAlertSettingsResponse_(s);
  res.message = s.enabled ? 'บันทึกแล้ว ระบบจะส่งทุกวันเวลา ' + s.hour + ':00 น.' : 'บันทึกแล้ว (ปิดการส่งอัตโนมัติ)';
  return res;
}

function previewDailyAlertForAdmin(sessionToken, ipAddress) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var s = aceReadAlertSettings_();
  var data = aceBuildDailyAlertData_(aceDateKey_(new Date()));
  return { success: true, text: aceAlertText_(data, s), missing: data.missing, period: data.period };
}

/** ส่งทดสอบตอนนี้: ส่งสรุปถึงผู้บริหาร (ไม่ส่งอีเมลเตือน VJ เพื่อไม่ให้ VJ ได้ซ้ำ) */
function sendDailyAlertNowForAdmin(sessionToken, ipAddress, deviceInfo) {
  var auth = requireSuperAdminSession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var s = aceReadAlertSettings_();
  if (!(s.emailEnabled && s.emailRecipients.length) && !(s.lineEnabled && s.lineTargets.length)) return { success: false, message: 'บันทึกอีเมลผู้บริหารหรือ LINE ID ก่อน' };
  var lock = aceAcquireJob_('DAILY_ALERT', 600, 5000);
  if (!lock) return { success: false, message: 'กำลังส่งอยู่' };
  try {
    var result = aceRunDailyAlerts_(s, aceDateKey_(new Date()), auth.session.userName, true);
    return { success: true, message: 'ส่งทดสอบแล้ว: ' + result.message };
  } catch (err) {
    aceRecordError_('SERVER', 'sendDailyAlertNowForAdmin', err, auth.session.userName, '');
    return { success: false, message: 'ส่งไม่สำเร็จ: ' + aceErrorText_(err).slice(0, 200) };
  } finally { lock.releaseLock(); }
}
