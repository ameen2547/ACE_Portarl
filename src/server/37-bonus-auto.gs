// =====================================================================
// 🎁 โบนัสอัตโนมัติรายเดือน: หลังจบเดือน คำนวณตามกฎและเพิ่มเข้างวดเงินเดือนของเดือนก่อนให้เอง
// - ปิดไว้เป็นค่าเริ่มต้น Super Admin เปิดและเลือกวันที่ · ทำงาน 1 ครั้งต่องวด ถ้ายังทำไม่ได้จะลองใหม่ทุกวัน
// - ใส่เฉพาะคนสถานะ Active ที่ยังไม่มีโบนัสกรอกเอง · งวดยังเป็น OPEN เสมอ คนยังต้องตรวจ อนุมัติ และเผยแพร่
// - ไม่แตะงวดที่ปิดแก้ไขแล้ว หรืองวดที่มีคนเพิ่มโบนัสจากกฎไปแล้ว
// =====================================================================
var ACE_BONUS_AUTO_PROPERTY_ = 'ACE_BONUS_AUTO_V1';
var ACE_BONUS_AUTO_HANDLER_ = 'runAceBonusAuto';
var ACE_BONUS_AUTO_HOUR_ = 6;

function aceBonusReadAuto_() {
  var v = {};
  try { v = JSON.parse(aceScriptProps_().getProperty(ACE_BONUS_AUTO_PROPERTY_) || '{}') || {}; } catch (e) { v = {}; }
  var day = Math.floor(Number(v.day));
  return { enabled: v.enabled === true, day: day >= 1 && day <= 28 ? day : 3, hour: ACE_BONUS_AUTO_HOUR_, lastPeriod: cleanStr_(v.lastPeriod), lastAt: cleanStr_(v.lastAt), lastMessage: cleanStr_(v.lastMessage) };
}
function aceBonusWriteAuto_(v) {
  aceScriptProps_().setProperty(ACE_BONUS_AUTO_PROPERTY_, JSON.stringify({ enabled: v.enabled, day: v.day, lastPeriod: v.lastPeriod, lastAt: v.lastAt, lastMessage: v.lastMessage }));
}

/** RPC: เปิด/ปิดและเลือกวันที่คำนวณอัตโนมัติ (Super Admin) */
function saveBonusAuto(payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บันทึกโบนัสอัตโนมัติ', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (!auth.isSuperAdmin) return { success: false, message: 'เฉพาะ Super Admin' };
    payload = payload || {};
    var day = Number(payload.day);
    if (typeof payload.enabled !== 'boolean' || !(day >= 1 && day <= 28 && day === Math.floor(day))) return { success: false, message: 'เลือกวันที่ 1–28' };
    return aceHubWithLock_(function() {
      var next = aceBonusReadAuto_();
      next.enabled = payload.enabled; next.day = day;
      aceSyncDailyTrigger_(ACE_BONUS_AUTO_HANDLER_, next.enabled, ACE_BONUS_AUTO_HOUR_);
      aceBonusWriteAuto_(next);
      writeLog_('ADMIN', auth.name, 'BONUS_AUTO', (next.enabled ? 'เปิด' : 'ปิด') + ' · วันที่ ' + day, ipAddress, deviceInfo);
      return { success: true, auto: next, message: 'บันทึกโบนัสอัตโนมัติแล้ว' };
    });
  });
}

/** Trigger รายวัน: เรียกซ้ำได้โดยไม่เพิ่มยอดซ้ำ */
function runAceBonusAuto() {
  aceSafeEndpoint_('คำนวณโบนัสอัตโนมัติ', function() { return aceBonusRunAuto_(Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd')); });
}

function aceBonusRunAuto_(today) {
  var cfg = aceBonusReadAuto_(), y = +today.slice(0, 4), m = +today.slice(5, 7);
  var target = m === 1 ? (y - 1) + '-12' : y + '-' + ('0' + (m - 1)).slice(-2);
  if (!cfg.enabled || +today.slice(8, 10) < cfg.day || cfg.lastPeriod === target) return { success: true, ran: false };
  return aceHubWithLock_(function() {
    cfg = aceBonusReadAuto_(); // อ่านใหม่ในล็อก กันสองรอบทำงานพร้อมกัน
    if (!cfg.enabled || cfg.lastPeriod === target) return { success: true, ran: false };
    var finish = function(message, done) {
      if (done) cfg.lastPeriod = target;
      cfg.lastAt = aceHubNow_(); cfg.lastMessage = 'งวด ' + target + ': ' + message;
      aceBonusWriteAuto_(cfg);
      return { success: true, ran: !!done, message: cfg.lastMessage };
    };
    var auth = { success: true, type: 'ADMIN', isSuperAdmin: true, name: 'ระบบอัตโนมัติ', userKey: 'ADMIN:ระบบอัตโนมัติ', hubRoles: [], policy: null };
    var all = aceHubReadRecords_(true), created = null;
    var period = all.filter(function(x) { return x.module === 'payroll' && x.kind === 'PERIOD' && x.data.period === target; })[0];
    if (period && period.status !== 'OPEN') return finish('งวดไม่ได้เปิดแก้ไขแล้ว จึงไม่เพิ่มโบนัส', true);
    if (!period) {
      var built = aceHubBuildRecord_(auth, 'payroll', { kind: 'PERIOD', period: target }, null, all);
      if (built.error) return finish(built.error, false);
      period = created = built.value;
      all.push(period); // ยังไม่เขียนลงชีตจนกว่าจะมีคนได้โบนัส
    }
    var c = aceBonusCalculate_(auth, period.id, all);
    if (c.error) return finish(c.error + ' จะลองใหม่พรุ่งนี้', false);
    if (Object.keys(c.auto).length) return finish('มีการเพิ่มโบนัสจากกฎไว้แล้ว จึงไม่คำนวณทับ', true);
    if (!c.lastDayReady) return finish('ยังไม่มียอดเพชรวันสุดท้ายของเดือน จะลองใหม่พรุ่งนี้', false);
    var chosen = c.rows.filter(function(r) { return r.active && !r.manualMinor; }), left = c.rows.length - chosen.length;
    if (!chosen.length) return finish('ไม่มีรายการที่เพิ่มได้' + (left ? ' (รอตรวจเอง ' + left + ' คน)' : ''), true);
    if (created) { aceHubWriteRecord_(created); aceHubLogAction_(created, auth.name, 'CREATE', '', created.status, ''); }
    var res = aceBonusApplyRows_(auth, c, chosen, '', 'AUTO');
    var out = finish('เพิ่มโบนัส ' + res.added + ' คน' + (left ? ' · ข้าม ' + left + ' คน ให้ตรวจเอง' : ''), true);
    try {
      // แจ้งเฉพาะผู้ที่ดูโบนัสได้ และไม่ใส่ยอดเงิน (Super Admin ได้รับเสมอ)
      var groups = aceBonusConfigFor_(auth).groups, keys = aceHubApproverKeys_('NONE', '');
      ['HR', 'FINANCE'].forEach(function(g) { if (groups.indexOf(g) >= 0) keys = keys.concat(aceHubApproverKeys_(g, '')); });
      aceHubNotify_(keys, 'BONUS_AUTO', 'ระบบเพิ่มโบนัสงวด ' + target + ' ให้แล้ว รอตรวจสอบ', period.id);
    } catch (err) { aceCaptureServerError_(err, 'แจ้งเตือนโบนัสอัตโนมัติ'); }
    return out;
  });
}
