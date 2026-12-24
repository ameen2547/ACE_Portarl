// =====================================================================
// 🎁 กฎโบนัส: Super Admin ตั้งเงื่อนไขเอง → HR/Finance คำนวณดูก่อน → เพิ่มเข้างวดเงินเดือนเป็นรายการ KPI_BONUS
// กฎหนึ่งข้อ = เงื่อนไขหนึ่งแบบ + ขั้นบันไดหลายขั้น (steps) ได้เงินตามขั้นสูงสุดที่ถึง
// ไม่มีกฎเริ่มต้น และไม่บันทึกยอดเองโดยไม่มีคนกดยืนยัน
// คำนวณซ้ำได้: ยอดที่ระบบเคยเพิ่ม (source = BONUS_RULES) ถูกแทนที่ · ยอดที่คนกรอกเองไม่ถูกแตะ
// =====================================================================
var ACE_BONUS_RULES_PROPERTY_ = 'ACE_BONUS_RULES_V1';
var ACE_BONUS_SOURCE_ = 'BONUS_RULES';
var ACE_BONUS_MAX_RULES_ = 10; // Script Property เก็บได้ 9 KB ต่อค่า
var ACE_BONUS_MAX_STEPS_ = 10;
var ACE_BONUS_METRICS_ = ['DIAMONDS', 'TARGET_PCT', 'RANK'];
// FIXED: เงินคงที่ของขั้นที่ถึง · PER_1000: เรตของขั้นที่ถึง × ยอดเพชรทั้งหมด · PROGRESSIVE: แต่ละช่วงใช้เรตของช่วงนั้น
var ACE_BONUS_PAYS_ = ['FIXED', 'PER_1000', 'PROGRESSIVE'];

function aceBonusReadRules_() {
  var none = { combine: 'BEST', rules: [], rev: 0, updatedBy: '', updatedAt: '' };
  try {
    var v = JSON.parse(aceScriptProps_().getProperty(ACE_BONUS_RULES_PROPERTY_) || 'null');
    if (!v || !Array.isArray(v.rules)) return none;
    return { combine: v.combine === 'SUM' ? 'SUM' : 'BEST', rules: v.rules, rev: Number(v.rev) || 0, updatedBy: cleanStr_(v.updatedBy), updatedAt: cleanStr_(v.updatedAt) };
  } catch (e) { return none; }
}
function aceBonusNumber_(v) {
  var s = cleanStr_(v).replace(/[,\s]/g, '');
  return /^\d+(\.\d{1,2})?$/.test(s) ? Number(s) : null;
}
/** ACE_BONUS_PURE: ตรวจกฎหนึ่งข้อ คืน {value} หรือ {error} */
function aceBonusCleanRule_(r, index) {
  r = r || {};
  var at = 'กฎข้อ ' + (index + 1) + ': ';
  var name = cleanStr_(r.name).slice(0, 40);
  if (!name) return { error: at + 'ระบุชื่อกฎ' };
  if (ACE_BONUS_METRICS_.indexOf(r.metric) < 0) return { error: at + 'เลือกเงื่อนไข' };
  if (ACE_BONUS_PAYS_.indexOf(r.pay) < 0) return { error: at + 'เลือกวิธีจ่าย' };
  if (r.pay === 'PROGRESSIVE' && r.metric !== 'DIAMONDS') return { error: at + 'การคิดแยกทีละช่วงใช้ได้กับเงื่อนไขยอดเพชรเท่านั้น' };
  var steps = [], raw = Array.isArray(r.steps) ? r.steps : [];
  if (!raw.length) return { error: at + 'ต้องมีอย่างน้อย 1 ขั้น' };
  if (raw.length > ACE_BONUS_MAX_STEPS_) return { error: at + 'ตั้งได้สูงสุด ' + ACE_BONUS_MAX_STEPS_ + ' ขั้น' };
  for (var i = 0; i < raw.length; i++) {
    var sat = at + 'ขั้นที่ ' + (i + 1) + ' ', min = aceBonusNumber_((raw[i] || {}).min), amountMinor = aceHubParseMoney_((raw[i] || {}).amount);
    if (min === null || (min <= 0 && r.pay !== 'PROGRESSIVE')) return { error: sat + 'เกณฑ์ต้องเป็นตัวเลขมากกว่า 0' };
    if (r.metric === 'RANK' && min !== Math.floor(min)) return { error: sat + 'อันดับต้องเป็นจำนวนเต็ม' };
    if (amountMinor === null || amountMinor <= 0 || amountMinor > 100000000) return { error: sat + 'จำนวนเงินต้องมากกว่า 0 และไม่เกิน 1,000,000 บาท' };
    steps.push({ min: min, amountMinor: amountMinor });
  }
  // เรียงจากขั้นต่ำไปสูงเสมอ · อันดับ: เลขมาก = ขั้นต่ำกว่า
  steps.sort(function(a, b) { return r.metric === 'RANK' ? b.min - a.min : a.min - b.min; });
  for (var j = 1; j < steps.length; j++) {
    if (steps[j].min === steps[j - 1].min) return { error: at + 'มีเกณฑ์ซ้ำกัน (' + steps[j].min + ')' };
    if (r.pay !== 'PROGRESSIVE' && steps[j].amountMinor < steps[j - 1].amountMinor) return { error: at + 'ขั้นที่สูงกว่าต้องได้เงินไม่น้อยกว่าขั้นก่อนหน้า (เกณฑ์ ' + steps[j].min + ')' };
  }
  return { value: { name: name, metric: r.metric, pay: r.pay, steps: steps, team: cleanStr_(r.team).slice(0, 40), on: r.on !== false } };
}
/**
 * ACE_BONUS_PURE: คำนวณโบนัสรายคน
 * people: [{name, team, diamonds, target|null}] · ไม่มีเป้า = ไม่เข้ากฎ % ของเป้า (ไม่ใช้เป้าแทน 100,000)
 * อันดับ: ยอดเท่ากันได้อันดับเดียวกัน · ยอด 0 ไม่ได้อันดับ · กฎที่ระบุทีมจัดอันดับภายในทีมนั้น
 */
function aceBonusCompute_(people, config) {
  var rules = config.rules.filter(function(r) { return r.on; });
  return people.map(function(p) {
    var hits = [];
    rules.forEach(function(r) {
      var teamKey = normalizeMappingVjOwner_(r.team);
      if (teamKey && normalizeMappingVjOwner_(p.team) !== teamKey) return;
      var rank = 0;
      if (r.metric === 'RANK') {
        if (!(p.diamonds > 0)) return;
        rank = 1 + people.filter(function(x) { return x.diamonds > p.diamonds && (!teamKey || normalizeMappingVjOwner_(x.team) === teamKey); }).length;
      }
      if (r.metric === 'TARGET_PCT' && !(p.target > 0)) return;
      var level = 0; // ขั้นสูงสุดที่ถึง (steps เรียงต่ำไปสูงแล้ว)
      r.steps.forEach(function(s, i) {
        if (r.metric === 'DIAMONDS' ? p.diamonds >= s.min : r.metric === 'RANK' ? rank <= s.min : p.diamonds * 100 >= s.min * p.target) level = i + 1;
      });
      if (!level) return;
      var amount = r.steps[level - 1].amountMinor;
      if (r.pay === 'PER_1000') amount = Math.round(p.diamonds / 1000 * amount);
      if (r.pay === 'PROGRESSIVE') {
        amount = Math.round(r.steps.slice(0, level).reduce(function(sum, s, i) {
          return sum + ((i + 1 < level ? r.steps[i + 1].min : p.diamonds) - s.min) / 1000 * s.amountMinor;
        }, 0));
      }
      if (amount > 0) hits.push({ name: r.name + (r.steps.length > 1 ? ' (ขั้น ' + level + ')' : ''), amountMinor: amount });
    });
    if (config.combine !== 'SUM' && hits.length > 1) hits = [hits.reduce(function(best, h) { return h.amountMinor > best.amountMinor ? h : best; })];
    return { person: p.name, team: p.team, diamonds: p.diamonds, target: p.target, rules: hits.map(function(h) { return h.name; }), amountMinor: hits.reduce(function(s, h) { return s + h.amountMinor; }, 0) };
  });
}
// ACE_BONUS_PURE_END

/** RPC: บันทึกกฎโบนัส (Super Admin) */
function saveBonusRules(payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บันทึกกฎโบนัส', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (!auth.isSuperAdmin) return { success: false, message: 'เฉพาะ Super Admin' };
    payload = payload || {};
    if (!Array.isArray(payload.rules) || ['BEST', 'SUM'].indexOf(payload.combine) < 0) return { success: false, message: 'ข้อมูลกฎไม่ถูกต้อง' };
    if (payload.rules.length > ACE_BONUS_MAX_RULES_) return { success: false, message: 'ตั้งกฎได้สูงสุด ' + ACE_BONUS_MAX_RULES_ + ' ข้อ' };
    var rules = [];
    for (var i = 0; i < payload.rules.length; i++) {
      var c = aceBonusCleanRule_(payload.rules[i], i);
      if (c.error) return { success: false, message: c.error };
      rules.push(c.value);
    }
    return aceHubWithLock_(function() {
      var before = aceBonusReadRules_();
      if (Number(payload.rev) !== before.rev) return { success: false, stale: true, message: 'กฎถูกแก้โดยคนอื่นแล้ว กรุณาโหลดใหม่' };
      var next = { combine: payload.combine, rules: rules, rev: before.rev + 1, updatedBy: auth.name, updatedAt: aceHubNow_() };
      aceScriptProps_().setProperty(ACE_BONUS_RULES_PROPERTY_, JSON.stringify(next));
      writeLog_('ADMIN', auth.name, 'BONUS_RULES', 'กฎ ' + before.rules.length + ' → ' + rules.length + ' ข้อ · ' + next.combine + ' · ' + rules.map(function(r) { return r.name + ' [' + r.steps.map(function(s) { return s.min + ':' + s.amountMinor / 100; }).join(' ') + ']' + (r.on ? '' : '(ปิด)'); }).join(', ').slice(0, 800), ipAddress, deviceInfo);
      return { success: true, rules: next, message: 'บันทึกกฎโบนัสแล้ว' };
    });
  });
}

/** คำนวณของงวดหนึ่ง: คืน {rows, ...} หรือ {error} · all = รายการใน Hub ทั้งหมด */
function aceBonusCalculate_(auth, periodId, all) {
  if (!aceHubModuleAllowed_(auth, 'payroll')) return { error: 'บัญชีนี้ไม่มีสิทธิ์จัดการเงินเดือน' };
  var block = aceBonusWriteBlock_(auth);
  if (block) return { error: block };
  var period = all.filter(function(x) { return x.id === cleanStr_(periodId) && x.module === 'payroll' && x.kind === 'PERIOD'; })[0];
  if (!period) return { error: 'ไม่พบงวด' };
  if (period.status !== 'OPEN') return { error: 'งวดนี้ไม่ได้เปิดแก้ไข' };
  var config = aceBonusReadRules_();
  if (!config.rules.some(function(r) { return r.on; })) return { error: 'ยังไม่มีกฎโบนัสที่เปิดใช้' };
  var ss = SpreadsheetApp.getActiveSpreadsheet(), want = period.data.period;
  var month = getAvailableMonths_(ss).filter(function(n) { var k = aceSmartKpiMonthKey_(n); return !!k && k.year === +want.slice(0, 4) && k.month === +want.slice(5, 7); })[0];
  if (!month) return { error: 'ไม่พบชีตยอดเพชรของเดือน ' + want };
  var data = getAllMonthData_(month, { spreadsheet: ss });
  if (!data || data.success === false) return { error: (data && data.message) || 'อ่านยอดเพชรไม่สำเร็จ' };
  var targets = getKPIMap_(month, ss), roster = {}, counts = {}, skipped = [], status = {};
  aceReadRoster_().forEach(function(p) { roster[normalizeMappingVjOwner_(p.stageName)] = p; });
  data.list.forEach(function(it) { var k = normalizeMappingVjOwner_(it.vjName); counts[k] = (counts[k] || 0) + 1; });
  var people = data.list.filter(function(it) {
    var k = normalizeMappingVjOwner_(it.vjName);
    if (!roster[k]) { skipped.push(it.vjName + ': ไม่พบใน vj mc all'); return false; }
    if (counts[k] > 1) { if (counts[k] !== Infinity) { skipped.push(it.vjName + ': ชื่อซ้ำในชีตเดือน'); counts[k] = Infinity; } return false; }
    status[k] = isActiveVjStatus_(it.employmentStatus);
    return true;
  }).map(function(it) {
    var p = roster[normalizeMappingVjOwner_(it.vjName)], t = targets[cleanStr_(it.vjName).toLowerCase()];
    return { name: p.stageName, team: p.team, diamonds: Number(it.currentDiamond) || 0, target: t > 0 ? t : null };
  });
  var manual = {}, auto = {};
  all.forEach(function(x) {
    if (!aceBonusIsLine_(x) || x.status !== 'LINE' || x.data.periodId !== period.id) return;
    var k = normalizeMappingVjOwner_(x.person);
    if (x.data.source === ACE_BONUS_SOURCE_) (auto[k] = auto[k] || []).push(x); else manual[k] = (manual[k] || 0) + (x.amountMinor || 0);
  });
  // จัดอันดับจากทุกคนก่อน แล้วค่อยกรองทีมที่แอดมินคนนี้ดูแล
  var computed = aceBonusCompute_(people, config).filter(function(r) { return aceHubTeamOk_(auth, r.team); });
  var rows = computed.filter(function(r) { return r.amountMinor > 0; }).map(function(r) {
    var k = normalizeMappingVjOwner_(r.person);
    r.active = status[k]; r.manualMinor = manual[k] || 0;
    return r;
  }).sort(function(a, b) { return b.amountMinor - a.amountMinor || a.person.localeCompare(b.person); });
  var stamp = JSON.stringify([period.id, config.rev, rows.map(function(r) { return [r.person, r.amountMinor, r.manualMinor]; })]);
  var version = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, stamp)).slice(0, 24);
  var info = aceSmartKpiPeriod_(month);
  return { period: period, month: month, rows: rows, auto: auto, version: version, checked: computed.length, monthClosed: !!info && info.state === 'closed',
    lastDayReady: !!info && data.list.some(function(it) { return aceSmartKpiParseDay_((it.dailyEarnings || [])[info.daysInMonth - 1]) !== null; }),
    noTarget: config.rules.some(function(r) { return r.on && r.metric === 'TARGET_PCT'; }) ? computed.filter(function(r) { return !r.target; }).length : 0, skipped: skipped };
}

/** RPC: คำนวณให้ดูก่อน (ไม่บันทึก) */
function previewBonusRules(periodId, sessionToken, ipAddress) {
  return aceSafeEndpoint_('คำนวณโบนัส', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var c = aceBonusCalculate_(auth, periodId, aceHubReadRecords_(false));
    if (c.error) return { success: false, message: c.error };
    var previous = 0;
    Object.keys(c.auto).forEach(function(k) { c.auto[k].forEach(function(x) { if (aceHubTeamOk_(auth, x.team)) previous++; }); });
    return { success: true, periodId: c.period.id, period: c.period.data.period, month: c.month, monthClosed: c.monthClosed, version: c.version, rows: c.rows, checked: c.checked, noTarget: c.noTarget, skipped: c.skipped.slice(0, 50), previous: previous };
  });
}

/** เขียนโบนัสของ chosen ลงงวด แทนที่ยอดเดิมที่มาจากกฎ (ต้องเรียกภายในล็อก) */
function aceBonusApplyRows_(auth, c, chosen, ipAddress, deviceInfo) {
  var now = aceHubNow_(), idBase = aceHubId_('PB'), created = [], updated = 0, removed = 0, kept = {};
  chosen.forEach(function(r, i) {
    var title = r.rules.join(' + ').slice(0, 160), old = (c.auto[normalizeMappingVjOwner_(r.person)] || [])[0];
    if (old) {
      kept[old.id] = true;
      if (old.amountMinor === r.amountMinor && old.title === title) return;
      old.amountMinor = r.amountMinor; old.title = title; old.team = r.team; old.rev++; old.updatedBy = auth.name; old.updatedAt = now;
      aceHubWriteRecord_(old); updated++;
      return;
    }
    created.push(aceHubRecordToRow_({ id: idBase + '-' + (i + 1), module: 'payroll', kind: ACE_BONUS_KIND_, status: 'LINE', title: title, person: r.person, team: r.team, amountMinor: r.amountMinor,
      data: { periodId: c.period.id, source: ACE_BONUS_SOURCE_ }, step: 0, rev: 1, createdBy: auth.userKey, createdAt: now, updatedBy: auth.name, updatedAt: now }));
  });
  Object.keys(c.auto).forEach(function(k) {
    c.auto[k].forEach(function(x) {
      if (kept[x.id] || !aceHubTeamOk_(auth, x.team)) return;
      x.status = 'VOID'; x.rev++; x.updatedBy = auth.name; x.updatedAt = now;
      aceHubWriteRecord_(x); removed++;
    });
  });
  if (created.length) {
    var sheet = aceHubSheet_(ACE_HUB_RECORD_SHEET_, ACE_HUB_RECORD_HEADERS_, true);
    sheet.getRange(sheet.getLastRow() + 1, 1, created.length, ACE_HUB_RECORD_HEADERS_.length).setValues(created);
  }
  var summary = 'เพิ่ม ' + created.length + ' · แก้ ' + updated + ' · เอาออก ' + removed + ' รายการ';
  aceHubLogAction_(c.period, auth.name, 'BONUS_RULES', c.period.status, c.period.status, summary);
  writeLog_('ADMIN', auth.name, 'BONUS_APPLY', c.period.data.period + ' · ' + summary, ipAddress, deviceInfo);
  return { added: created.length, updated: updated, removed: removed, summary: summary };
}

/** RPC: เพิ่มโบนัสของคนที่เลือกเข้างวด แทนที่ยอดที่ระบบเคยเพิ่มไว้ในงวดนี้ */
function applyBonusRules(periodId, persons, version, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('เพิ่มโบนัสเข้างวด', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var pick = {};
    (Array.isArray(persons) ? persons : []).forEach(function(n) { pick[normalizeMappingVjOwner_(n)] = true; });
    return aceHubWithLock_(function() {
      var c = aceBonusCalculate_(auth, periodId, aceHubReadRecords_(true));
      if (c.error) return { success: false, message: c.error };
      if (cleanStr_(version) !== c.version) return { success: false, stale: true, message: 'ยอดหรือกฎเปลี่ยนไปหลังคำนวณ กรุณาคำนวณใหม่ก่อนบันทึก' };
      var chosen = c.rows.filter(function(r) { return pick[normalizeMappingVjOwner_(r.person)]; });
      var res = aceBonusApplyRows_(auth, c, chosen, ipAddress, deviceInfo);
      return { success: true, added: res.added, updated: res.updated, removed: res.removed, message: 'บันทึกโบนัสงวด ' + c.period.data.period + ' แล้ว: ' + res.summary };
    });
  });
}
