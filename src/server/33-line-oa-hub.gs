// =====================================================================
// 💚 LINE OA ศูนย์รวมทุกระบบ
// ทุกระบบใน ACE ส่งข้อความหาคนผ่าน aceLineEnqueue_() ตัวเดียว:
//   ลา/สลับกะ · ประกาศ · ตารางงาน (กะ) · คิว LIVE · Operations Hub (คำขอ/อนุมัติ/เอกสาร HR/สลิป ฯลฯ)
// ข้อความถูกเก็บในคิวของคำขอนั้น แล้วส่งครั้งเดียวตอนจบ (aceSafeEndpoint_ เรียก aceLineFlush_)
// คนเดียวกันได้หลายเรื่องในคำขอเดียว = รวมเป็นข้อความเดียว (ประหยัดโควตา) และส่งพร้อมกันด้วย fetchAll
// แอดมินเปิด/ปิดแต่ละประเภทได้ (ตั้งค่า LINE OA) ผู้ใช้ปิดประเภทที่ไม่อยากรับได้เอง (prefs.off)
// =====================================================================
var ACE_LINE_OUTBOX_ = [];
var ACE_LINE_CATEGORIES_ = {
  notifyLeave: 'ลา / สลับกะ',
  notifyShift: 'ตารางงาน (กะ)',
  notifyQueue: 'คิว LIVE',
  notifyHub: 'Operations Hub (คำขอ/อนุมัติ/HR)',
  notifyAnnouncements: 'ประกาศใหม่'
};

// ACE_LINE_HUB_PURE_START
/** รวมข้อความในคิวตามผู้รับ: items=[{type,name,text,category}] links=[{key,userType,name,lineUserId,prefs}] */
function aceLineGroupOutbox_(items, links, settings, normalize) {
  normalize = normalize || function(s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); };
  var byName = Object.create(null);
  links.forEach(function(l) { if (l.status === undefined || l.status === 'ACTIVE') byName[l.userType + ':' + normalize(l.name)] = l; });
  var out = Object.create(null), order = [];
  var add = function(link, item) {
    var prefs = link.prefs || {};
    if (prefs.muted || (Array.isArray(prefs.off) && prefs.off.indexOf(item.category) >= 0)) return;
    if (!out[link.key]) { out[link.key] = { link: link, texts: [], kinds: [] }; order.push(link.key); }
    if (out[link.key].texts.indexOf(item.text) < 0) { out[link.key].texts.push(item.text); out[link.key].kinds.push(item.kind); }
  };
  items.forEach(function(item) {
    if (settings && item.category && settings[item.category] === false) return;
    if (item.type === 'ALL_VJ') { links.forEach(function(l) { if ((l.status === undefined || l.status === 'ACTIVE') && l.userType === 'VJ') add(l, item); }); return; }
    var link = byName[item.type + ':' + normalize(item.name)];
    if (link) add(link, item);
  });
  return order.map(function(k) { var g = out[k]; return { link: g.link, text: g.texts.join('\n\n— — —\n\n').slice(0, 4900), kind: g.kinds.filter(function(x, i, a) { return a.indexOf(x) === i; }).join('+') }; });
}
/** แปลงคีย์ผู้ใช้ของ Ops Hub ("VJ:ชื่อ" / "ADMIN:ชื่อ") เป็น {type,name} */
function aceLineParseHubKey_(key) {
  var m = /^(VJ|ADMIN):(.+)$/.exec(String(key || ''));
  return m ? { type: m[1], name: m[2] } : null;
}
// ACE_LINE_HUB_PURE_END

/** เพิ่มข้อความเข้าคิว type = 'VJ' | 'ADMIN' | 'ALL_VJ' */
function aceLineEnqueue_(type, name, text, kind, category) {
  if (!text || ACE_LINE_OUTBOX_.length > 2000) return;
  ACE_LINE_OUTBOX_.push({ type: type, name: cleanStr_(name), text: String(text).slice(0, 2000), kind: kind || 'NOTICE', category: category || '' });
}
/** ส่งข้อความในคิวทั้งหมด (เรียกอัตโนมัติตอนจบทุก endpoint) */
function aceLineFlush_() {
  if (!ACE_LINE_OUTBOX_.length) return { sent: 0 };
  var items = ACE_LINE_OUTBOX_;
  ACE_LINE_OUTBOX_ = [];
  try {
    if (!aceLineToken_()) return { sent: 0 };
    var settings = aceLineReadSettings_();
    var links = aceLineReadLinks_().filter(function(l) { return l.status === 'ACTIVE'; });
    if (!links.length) return { sent: 0 };
    var groups = aceLineGroupOutbox_(items, links, settings, normalizeMappingVjOwner_).slice(0, ACE_LINE_MAX_SEND_);
    if (!groups.length) return { sent: 0 };
    var token = aceLineToken_();
    var requests = groups.map(function(g) {
      return { url: ACE_LINE_PUSH_URL_, method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + token },
        payload: JSON.stringify({ to: g.link.lineUserId, messages: [{ type: 'text', text: g.text }] }) };
    });
    var responses = UrlFetchApp.fetchAll(requests);
    var sheet = aceLineSheet_(ACE_LINE_LINKS_SHEET_, ACE_LINE_LINK_HEADERS_);
    var logSheet = aceLineSheet_(ACE_LINE_LOG_SHEET_, ACE_LINE_LOG_HEADERS_);
    var now = aceLineNow_(), logRows = [], sent = 0;
    groups.forEach(function(g, i) {
      var code = responses[i] ? responses[i].getResponseCode() : 0;
      var ok = code >= 200 && code < 300;
      if (ok) { sent++; g.link.pushCount = (g.link.pushCount || 0) + 1; try { sheet.getRange(g.link.rowIndex, 11).setValue(g.link.pushCount); } catch (ignore) {} }
      logRows.push([now, 'OUT', g.link.key, g.link.name, g.kind, g.text.slice(0, 500), ok ? 'OK' : 'HTTP ' + code + ' ' + String(responses[i] ? responses[i].getContentText() : '').slice(0, 120)]);
    });
    if (logRows.length) logSheet.getRange(logSheet.getLastRow() + 1, 1, logRows.length, ACE_LINE_LOG_HEADERS_.length).setValues(logRows);
    return { sent: sent };
  } catch (err) {
    aceCaptureServerError_(err, 'aceLineFlush_');
    return { sent: 0 };
  }
}

// ---------- ตัวเชื่อมจากแต่ละระบบ ----------
/** Ops Hub: ทุกแจ้งเตือนในกระดิ่งของ Ops Hub ส่งเข้า LINE ด้วย */
function aceLineFromHubNotify_(userKeys, type, title) {
  (userKeys || []).forEach(function(k) {
    var who = aceLineParseHubKey_(k);
    if (who) aceLineEnqueue_(who.type, who.name, '🏢 Ops Hub: ' + cleanStr_(title), 'HUB_' + cleanStr_(type).slice(0, 30), 'notifyHub');
  });
}
/** ตารางงาน: แจ้ง VJ ที่ถูกตั้ง/ล้างกะ */
function aceLineFromShiftEdit_(names, dates, mode, shift, note) {
  if (!names || !dates || !dates.length) return;
  var range = dates[0] + (dates.length > 1 ? ' ถึง ' + dates[dates.length - 1] + ' (' + dates.length + ' วัน)' : '');
  var text = mode === 'SET'
    ? (aceIsOffShift_(shift) ? '🌴 วันหยุดของคุณ: ' : '📅 ตารางงานของคุณ: กะ ' + cleanStr_(shift) + '\n🗓️ ') + range + (note ? '\n📝 ' + cleanStr_(note) : '')
    : '📅 ล้างกะที่ตั้งไว้ ' + range + ' กลับไปใช้กะปกติ';
  names.forEach(function(n) { aceLineEnqueue_('VJ', n, text + '\nพิมพ์ "กะ" เพื่อดูตาราง 7 วัน', 'SHIFT', 'notifyShift'); });
}
/** คิว LIVE: แจ้งคนในคิวเมื่อประกาศ/ยกเลิก/แทนคิว */
function aceLineFromQueue_(q, event, extra) {
  if (!q || !q.person) return;
  var when = q.date + ' ' + q.start + '–' + q.end + (q.room ? ' · ห้อง ' + q.room : '');
  var text = event === 'PUBLISHED' ? '🎥 คิว LIVE ของคุณ\n' + when + (q.role ? ' · ' + q.role : '')
    : event === 'CANCELLED' ? '🚫 ยกเลิกคิว LIVE\n' + when + (extra ? '\n📝 ' + extra : '')
    : event === 'REPLACED_OUT' ? '🔁 คิวของคุณถูกแทน\n' + when + (extra ? '\n📝 ' + extra : '')
    : event === 'REPLACED_IN' ? '🎥 คุณได้รับคิว LIVE (แทนคน)\n' + when + (extra ? '\n📝 ' + extra : '')
    : '';
  if (text) aceLineEnqueue_('VJ', q.person, text, 'QUEUE_' + event, 'notifyQueue');
}

// ---------- คำสั่งในแชท ----------
function aceLineCommandReply_(cmd, link) {
  var isAdmin = link.userType === 'ADMIN';
  var today = aceDateKey_(new Date());
  if (cmd === 'shift') {
    if (isAdmin) return 'คำสั่ง "กะ" ใช้ได้กับบัญชี VJ · แอดมินดูตารางทั้งหมดได้ใน ACE Portal > ปฏิทินกะงาน';
    var me = normalizeMappingVjOwner_(link.name);
    var base = (aceReadRoster_().filter(function(p) { return normalizeMappingVjOwner_(p.stageName) === me; })[0] || {}).shift || '';
    var end = aceAddDays_(today, 6), months = [today.slice(0, 7)];
    if (end.slice(0, 7) !== months[0]) months.push(end.slice(0, 7));
    var map = Object.create(null);
    months.forEach(function(m) { aceReadShiftOverrides_(m).forEach(function(o) { if (normalizeMappingVjOwner_(o.stageName) === me) map[o.date] = o; }); });
    var lines = ['📅 ตารางงาน 7 วันของ ' + link.name];
    for (var i = 0; i < 7; i++) {
      var d = aceAddDays_(today, i), o = map[d];
      var shift = o ? o.shift : base;
      lines.push(d.slice(5) + ' · ' + (shift ? (aceIsOffShift_(shift) ? '🌴 หยุด' : 'กะ ' + shift) : '-') + (o && o.note ? ' (' + o.note + ')' : ''));
    }
    return lines.join('\n');
  }
  if (cmd === 'queue') {
    if (typeof aceQueueReadAll_ !== 'function') return 'ระบบคิว LIVE ยังไม่เปิดใช้';
    var all = aceQueueReadAll_(false).filter(function(q) { return q.date >= today && ['PUBLISHED', 'LOCKED'].indexOf(q.status) >= 0; });
    if (!isAdmin) all = all.filter(function(q) { return normalizeMappingVjOwner_(q.person) === normalizeMappingVjOwner_(link.name); });
    all.sort(function(a, b) { return (a.date + a.start).localeCompare(b.date + b.start); });
    if (!all.length) return isAdmin ? 'ยังไม่มีคิว LIVE ที่ประกาศแล้ว' : 'ยังไม่มีคิว LIVE ของคุณที่ประกาศแล้ว';
    return ['🎥 คิว LIVE ที่จะถึง' + (isAdmin ? ' (ทั้งหมด ' + all.length + ')' : '')].concat(all.slice(0, 15).map(function(q) {
      return '• ' + q.date.slice(5) + ' ' + q.start + '–' + q.end + (q.room ? ' ห้อง ' + q.room : '') + (isAdmin ? ' · ' + q.person : '');
    })).join('\n');
  }
  if (cmd === 'requests') {
    if (typeof aceHubReadRecords_ !== 'function') return 'Operations Hub ยังไม่เปิดใช้';
    var recs = aceHubReadRecords_(false).filter(function(r) { return r.module === 'requests'; });
    var myKey = aceHubUserKey_(link.userType, link.name);
    if (isAdmin) {
      var open = recs.filter(function(r) { return ACE_HUB_REQ_OPEN_[r.status]; });
      if (!open.length) return '✅ ไม่มีคำขอที่รออนุมัติ';
      return ['📥 คำขอที่รออนุมัติ ' + open.length + ' รายการ'].concat(open.slice(0, 15).map(function(r) { return '• ' + r.title + ' · ' + (r.person || '-') + ' · ' + r.status; })).join('\n');
    }
    var mine = recs.filter(function(r) { return r.createdBy === myKey || normalizeMappingVjOwner_(r.person) === normalizeMappingVjOwner_(link.name); })
      .sort(function(a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });
    if (!mine.length) return 'ยังไม่มีคำขอของคุณใน Ops Hub';
    return ['📝 คำขอของคุณ'].concat(mine.slice(0, 10).map(function(r) { return '• ' + r.title + ' · ' + r.status + ' (' + String(r.updatedAt).slice(0, 10) + ')'; })).join('\n');
  }
  if (cmd === 'notifications') {
    if (typeof ACE_HUB_NOTIFY_SHEET_ === 'undefined') return 'ยังไม่มีแจ้งเตือน';
    var sheet = aceHubSheet_(ACE_HUB_NOTIFY_SHEET_, ACE_HUB_NOTIFY_HEADERS_, false);
    if (!sheet || sheet.getLastRow() < 2) return '🔔 ไม่มีแจ้งเตือนที่ยังไม่อ่าน';
    var key = aceHubUserKey_(link.userType, link.name);
    var unread = sheet.getRange(2, 1, sheet.getLastRow() - 1, ACE_HUB_NOTIFY_HEADERS_.length).getValues().filter(function(r) { return cleanStr_(r[1]) === key && !cleanStr_(r[5]); });
    if (!unread.length) return '🔔 ไม่มีแจ้งเตือนที่ยังไม่อ่าน';
    return ['🔔 แจ้งเตือนที่ยังไม่อ่าน ' + unread.length + ' รายการ'].concat(unread.slice(-10).reverse().map(function(r) { return '• ' + cleanStr_(r[3]); })).join('\n');
  }
  if (cmd === 'risk') {
    if (!isAdmin) return 'คำสั่ง "เสี่ยง" ใช้ได้เฉพาะแอดมิน · พิมพ์ "ยอด" เพื่อดูยอดของคุณ';
    if (typeof aceSmartKpiCompute_ !== 'function') return 'Smart KPI ยังไม่เปิดใช้';
    var ss = SpreadsheetApp.getActiveSpreadsheet(), month = getAvailableMonths_(ss)[0];
    var period = month && aceSmartKpiPeriod_(month);
    if (!period) return 'ไม่พบข้อมูลเดือนปัจจุบัน';
    var flag = aceSmartKpiReadFlag_();
    var cur = aceSmartKpiPeople_(month, ss, null, flag.missingTargetMode);
    if (cur.error) return cur.error;
    var res = aceSmartKpiCompute_(cur.people, { daysInMonth: period.daysInMonth, closedDays: period.closedDays, currentDay: period.currentDay });
    var c = { achieved: 0, ontrack: 0, watch: 0, atrisk: 0, critical: 0, na: 0 };
    res.rows.forEach(function(r) { c[r.risk] = (c[r.risk] || 0) + 1; });
    var bad = res.rows.filter(function(r) { return r.risk === 'critical' || r.risk === 'atrisk'; }).sort(function(a, b) { return (a.risk === 'critical' ? 0 : 1) - (b.risk === 'critical' ? 0 : 1); });
    return ['📊 Smart KPI · ' + month, '✅ ถึงเป้า ' + c.achieved + ' · 🟢 ตามแผน ' + c.ontrack + ' · 🟡 เฝ้าระวัง ' + c.watch, '🟠 เสี่ยง ' + c.atrisk + ' · 🔴 วิกฤต ' + c.critical]
      .concat(bad.length ? [''].concat(bad.slice(0, 15).map(function(r) { return (r.risk === 'critical' ? '🔴 ' : '🟠 ') + r.vjName + ' (' + (r.team || '-') + ')'; })) : []).join('\n');
  }
  if (cmd === 'pk') {
    if (typeof getPkSeason !== 'function') return 'ระบบ PK ยังไม่เปิดใช้';
    var url = aceWebAppUrl_();
    return '⚔️ ACE STAR LEGACY S6\nดูกติกา ตารางแข่ง และอันดับได้ใน ACE Portal > แข่ง PK' + (url ? '\n' + url : '');
  }
  return '';
}
