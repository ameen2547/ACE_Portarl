// =====================================================================
// ⚔️ ระบบแข่ง PK · ACE STAR LEGACY SEASON 6
// - แอดมิน (Super Admin หรือผู้มีสิทธิ์ pkSeason) จัดการ: ข้อมูลซีซัน, กติกา,
//   ผู้เข้าแข่ง/ทีม, ตารางแข่ง + ผลคะแนน, รายละเอียดอื่น (รางวัล ฯลฯ)
// - VJ ทุกคน (Active) ดูได้อย่างเดียว + ตารางอันดับคำนวณจากผลแข่งอัตโนมัติ
// - เก็บเป็น JSON ใน Script Properties แบ่งเป็นชิ้น (ไม่ต้องสร้างชีตใหม่)
// =====================================================================
var ACE_PK_PROPERTY_ = 'ACE_PK_SEASON6_V1';
var ACE_PK_CHUNK_ = 8000;
var ACE_PK_LIMITS_ = { rules: 60, participants: 300, matches: 1000, details: 40, ops: 600 };
var ACE_PK_OPS_CATEGORIES_ = ['schedule', 'rules', 'lineup', 'runcue', 'staff', 'mcScript', 'plan', 'obs', 'music', 'rehearsal', 'backup', 'files'];
var ACE_PK_OPS_STATUSES_ = ['pending', 'doing', 'blocked', 'ready'];
var ACE_PK_THEME_DEFAULT_ = { primary: '#6d28d9', secondary: '#c026d3', accent: '#f59e0b', banner: '', logo: '' };
var ACE_PK_STATUSES_ = ['upcoming', 'live', 'done', 'cancelled'];
var ACE_PK_SEASON_STATUSES_ = ['draft', 'open', 'running', 'finished'];

function aceDefaultPkSeason_() {
  return {
    title: 'ACE STAR LEGACY SEASON 6', subtitle: '', status: 'draft', startDate: '', endDate: '', description: '',
    scoring: { win: 3, draw: 1, loss: 0, tiebreak: 'diamonds' },
    theme: JSON.parse(JSON.stringify(ACE_PK_THEME_DEFAULT_)), rules: [], participants: [], matches: [], details: [], ops: [], updatedBy: '', updatedAt: ''
  };
}

function acePkStr_(v, max) { return cleanStr_(v === undefined || v === null ? '' : v).slice(0, max); }
function acePkId_(v, prefix, i) { return acePkStr_(v, 40).replace(/[^A-Za-z0-9_-]/g, '') || (prefix + Date.now().toString(36) + i); }
function acePkInt_(v, min, max) {
  var s = String(v === undefined || v === null ? '' : v).replace(/,/g, '').trim();
  if (s === '') return null;
  var n = Number(s);
  if (!isFinite(n) || Math.floor(n) !== n || n < min || n > max) return NaN;
  return n;
}
function acePkDate_(v) { var s = acePkStr_(v, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; }
function acePkTime_(v) { var s = acePkStr_(v, 5); return /^\d{2}:\d{2}$/.test(s) ? s : ''; }

/** ตรวจและทำความสะอาดข้อมูลซีซันที่ส่งมา คืน {error} หรือ {value} */
function aceNormalizePkSeason_(p) {
  p = p || {};
  var out = aceDefaultPkSeason_();
  out.title = acePkStr_(p.title, 120) || out.title;
  out.subtitle = acePkStr_(p.subtitle, 200);
  out.status = ACE_PK_SEASON_STATUSES_.indexOf(p.status) >= 0 ? p.status : 'draft';
  out.startDate = acePkDate_(p.startDate);
  out.endDate = acePkDate_(p.endDate);
  if (out.startDate && out.endDate && out.endDate < out.startDate) return { error: 'วันจบซีซันต้องไม่ก่อนวันเริ่ม' };
  out.description = acePkStr_(p.description, 3000);
  var sc = p.scoring || {};
  ['win', 'draw', 'loss'].forEach(function(k) { var n = acePkInt_(sc[k], 0, 1000); out.scoring[k] = n === null ? out.scoring[k] : n; });
  if (['win', 'draw', 'loss'].some(function(k) { return isNaN(out.scoring[k]); })) return { error: 'คะแนนชนะ/เสมอ/แพ้ ต้องเป็นจำนวนเต็ม 0-1000' };
  out.scoring.tiebreak = ['diamonds', 'diff', 'wins'].indexOf(sc.tiebreak) >= 0 ? sc.tiebreak : 'diamonds';

  var th = p.theme || {};
  ['primary', 'secondary', 'accent'].forEach(function(k) { var c = acePkStr_(th[k], 7); if (/^#[0-9a-fA-F]{6}$/.test(c)) out.theme[k] = c.toLowerCase(); });
  ['banner', 'logo'].forEach(function(k) { var u = acePkStr_(th[k], 500); out.theme[k] = /^https:\/\/[^\s"'<>()]+$/.test(u) ? u : ''; });
  var lists = { rules: p.rules, participants: p.participants, matches: p.matches, details: p.details, ops: p.ops };
  for (var key in lists) {
    if (lists[key] !== undefined && !Array.isArray(lists[key])) return { error: 'รูปแบบข้อมูลไม่ถูกต้อง (' + key + ')' };
    if ((lists[key] || []).length > ACE_PK_LIMITS_[key]) return { error: 'รายการ ' + key + ' เกินจำนวนสูงสุด ' + ACE_PK_LIMITS_[key] };
  }
  (p.rules || []).forEach(function(r, i) {
    r = r || {}; var title = acePkStr_(r.title, 150), detail = acePkStr_(r.detail, 3000);
    if (title || detail) out.rules.push({ id: acePkId_(r.id, 'r', i), title: title || ('ข้อ ' + (out.rules.length + 1)), detail: detail });
  });
  (p.details || []).forEach(function(r, i) {
    r = r || {}; var title = acePkStr_(r.title, 150), detail = acePkStr_(r.detail, 3000);
    if (title || detail) out.details.push({ id: acePkId_(r.id, 'd', i), title: title || '-', detail: detail });
  });
  for (var o = 0; o < (p.ops || []).length; o++) {
    var it = p.ops[o] || {};
    var otitle = acePkStr_(it.title, 200);
    if (!otitle) continue;
    out.ops.push({ id: acePkId_(it.id, 'o', o), category: ACE_PK_OPS_CATEGORIES_.indexOf(it.category) >= 0 ? it.category : 'plan', line: it.line === 'sub' ? 'sub' : 'main',
      title: otitle, detail: acePkStr_(it.detail, 3000), owner: acePkStr_(it.owner, 80), status: ACE_PK_OPS_STATUSES_.indexOf(it.status) >= 0 ? it.status : 'pending',
      date: acePkDate_(it.date), time: acePkTime_(it.time), link: /^https:\/\//.test(acePkStr_(it.link, 500)) ? acePkStr_(it.link, 500) : '' });
  }
  var names = Object.create(null);
  for (var i = 0; i < (p.participants || []).length; i++) {
    var a = p.participants[i] || {};
    var name = acePkStr_(a.name, 80);
    if (!name) continue;
    var key2 = name.toLowerCase();
    if (names[key2]) return { error: 'ชื่อผู้เข้าแข่งซ้ำ: ' + name };
    names[key2] = true;
    out.participants.push({ id: acePkId_(a.id, 'p', i), name: name, team: acePkStr_(a.team, 60), group: acePkStr_(a.group, 30), note: acePkStr_(a.note, 200) });
  }
  var ids = Object.create(null);
  out.participants.forEach(function(x) { ids[x.id] = true; });
  for (var j = 0; j < (p.matches || []).length; j++) {
    var m = p.matches[j] || {};
    var a1 = acePkStr_(m.a, 40), b1 = acePkStr_(m.b, 40);
    if (!a1 && !b1) continue;
    var label = 'แมตช์ที่ ' + (j + 1);
    if (!ids[a1] || !ids[b1]) return { error: label + ': เลือกผู้แข่งทั้งสองฝั่ง' };
    if (a1 === b1) return { error: label + ': ผู้แข่งสองฝั่งต้องไม่ใช่คนเดียวกัน' };
    var sa = acePkInt_(m.scoreA, 0, 1e12), sb = acePkInt_(m.scoreB, 0, 1e12);
    if (isNaN(sa) || isNaN(sb)) return { error: label + ': คะแนนต้องเป็นจำนวนเต็ม 0 ขึ้นไป' };
    var status = ACE_PK_STATUSES_.indexOf(m.status) >= 0 ? m.status : 'upcoming';
    if (status === 'done' && (sa === null || sb === null)) return { error: label + ': แมตช์ที่จบแล้วต้องกรอกคะแนนทั้งสองฝั่ง' };
    out.matches.push({ id: acePkId_(m.id, 'm', j), date: acePkDate_(m.date), time: acePkTime_(m.time), round: acePkStr_(m.round, 60), a: a1, b: b1, scoreA: sa, scoreB: sb, status: status, note: acePkStr_(m.note, 300) });
  }
  out.matches.sort(function(x, y) { return (x.date + x.time).localeCompare(y.date + y.time); });
  return { value: out };
}

/** ตารางอันดับจากแมตช์ที่จบแล้ว */
function acePkStandings_(season) {
  var map = Object.create(null), rows = [];
  (season.participants || []).forEach(function(p) { var r = { id: p.id, name: p.name, team: p.team, group: p.group, played: 0, win: 0, draw: 0, loss: 0, points: 0, diamonds: 0, against: 0, diff: 0 }; map[p.id] = r; rows.push(r); });
  var sc = season.scoring || {};
  (season.matches || []).forEach(function(m) {
    if (m.status !== 'done' || !map[m.a] || !map[m.b]) return;
    var A = map[m.a], B = map[m.b], sa = Number(m.scoreA) || 0, sb = Number(m.scoreB) || 0;
    A.played++; B.played++; A.diamonds += sa; B.diamonds += sb; A.against += sb; B.against += sa;
    if (sa > sb) { A.win++; B.loss++; A.points += sc.win; B.points += sc.loss; }
    else if (sb > sa) { B.win++; A.loss++; B.points += sc.win; A.points += sc.loss; }
    else { A.draw++; B.draw++; A.points += sc.draw; B.points += sc.draw; }
  });
  rows.forEach(function(r) { r.diff = r.diamonds - r.against; });
  var tb = sc.tiebreak || 'diamonds';
  rows.sort(function(x, y) { return (y.points - x.points) || (y[tb] - x[tb]) || (y.diamonds - x.diamonds) || x.name.localeCompare(y.name); });
  rows.forEach(function(r, i) { r.rank = i + 1; });
  return rows;
}

function aceReadPkSeason_() {
  var props = aceScriptProps_();
  try {
    var count = Number(props.getProperty(ACE_PK_PROPERTY_ + '_N') || 0);
    if (!count) return aceDefaultPkSeason_();
    var raw = '';
    for (var i = 0; i < count; i++) raw += props.getProperty(ACE_PK_PROPERTY_ + '_' + i) || '';
    var saved = JSON.parse(raw);
    var n = aceNormalizePkSeason_(saved);
    var s = n.value || aceDefaultPkSeason_();
    s.updatedBy = acePkStr_(saved.updatedBy, 80); s.updatedAt = acePkStr_(saved.updatedAt, 20);
    return s;
  } catch (e) { return aceDefaultPkSeason_(); }
}

function aceWritePkSeason_(season) {
  var props = aceScriptProps_();
  var raw = JSON.stringify(season);
  var old = Number(props.getProperty(ACE_PK_PROPERTY_ + '_N') || 0);
  var chunks = Math.max(1, Math.ceil(raw.length / ACE_PK_CHUNK_));
  for (var i = 0; i < chunks; i++) props.setProperty(ACE_PK_PROPERTY_ + '_' + i, raw.slice(i * ACE_PK_CHUNK_, (i + 1) * ACE_PK_CHUNK_));
  props.setProperty(ACE_PK_PROPERTY_ + '_N', String(chunks));
  for (var j = chunks; j < old; j++) props.deleteProperty(ACE_PK_PROPERTY_ + '_' + j);
}

function acePkCanEdit_(auth) {
  if (!auth || auth.type !== 'ADMIN') return false;
  if (auth.isSuperAdmin) return true;
  var policy = auth.policy;
  return !!policy && (policy.allowedViews || []).indexOf('pkSeason') >= 0;
}

function getPkSeason(sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดระบบแข่ง PK', function() {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var canEdit = acePkCanEdit_(auth);
    var s = aceReadPkSeason_();
    if (!canEdit && s.status === 'draft') {
      return { success: true, canEdit: false, hidden: true, season: { title: s.title, status: 'draft', theme: s.theme }, standings: [] };
    }
    if (!canEdit) { s.updatedBy = ''; s.ops = []; } // งานทีมงานเห็นเฉพาะแอดมิน
    return { success: true, canEdit: canEdit, season: s, standings: acePkStandings_(s), me: auth.type === 'VJ' ? auth.session.userName : '' };
  });
}

function savePkSeason(payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บันทึกระบบแข่ง PK', function() {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (!acePkCanEdit_(auth)) return { success: false, message: 'บัญชีนี้ไม่มีสิทธิ์แก้ไขระบบแข่ง PK' };
    var n = aceNormalizePkSeason_(payload);
    if (n.error) return { success: false, message: n.error };
    var lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      var value = n.value;
      value.updatedBy = auth.session.userName;
      value.updatedAt = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm');
      aceWritePkSeason_(value);
      writeLog_('ADMIN', auth.session.userName, 'PK_SEASON_UPDATED', value.title + ' · กติกา ' + value.rules.length + ' · ผู้แข่ง ' + value.participants.length + ' · แมตช์ ' + value.matches.length + ' · งาน ' + value.ops.length, ipAddress, deviceInfo);
      return { success: true, message: 'บันทึกแล้ว', canEdit: true, season: value, standings: acePkStandings_(value) };
    } finally { lock.releaseLock(); }
  });
}
