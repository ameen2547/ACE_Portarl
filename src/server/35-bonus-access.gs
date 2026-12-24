// =====================================================================
// 🎁 โบนัส: สวิตช์เปิด/ปิด และสิทธิ์ดู (Super Admin ตั้งค่า)
// ข้อมูลโบนัส = รายการหมวด KPI_BONUS ในโมดูลเตรียมเงินเดือนของ Operations Hub (ไม่มีชีตใหม่ ไม่มีสูตรคำนวณ)
// ปิดระบบ  → ไม่มีใครเห็นหรือเพิ่มโบนัสได้ ยกเว้น Super Admin ที่ยังดูของเดิมได้
// เปิดระบบ → เห็นตามกลุ่มที่เลือก + แอดมินที่ระบุชื่อ
// บังคับที่ aceHubVisible_ (รายการ/ประวัติ/ยอดรวม) และตอนบันทึก/นำเข้า ไม่ใช่แค่ซ่อนปุ่ม
// =====================================================================
var ACE_BONUS_ACCESS_PROPERTY_ = 'ACE_BONUS_ACCESS_V1';
var ACE_BONUS_KIND_ = 'KPI_BONUS';
var ACE_BONUS_GROUPS_ = ['HR', 'FINANCE', 'ADMIN', 'VJ'];

/** ยังไม่เคยตั้งค่า = เหมือนพฤติกรรมเดิม (HR, Finance, VJ เห็นของตัวเอง) · ค่าเสียหรืออ่านไม่ได้ = ปิด */
function aceBonusReadConfig_() {
  var closed = { enabled: false, groups: [], admins: [], updatedBy: '', updatedAt: '' };
  try {
    var raw = aceScriptProps_().getProperty(ACE_BONUS_ACCESS_PROPERTY_);
    if (!raw) return { enabled: true, groups: ['HR', 'FINANCE', 'VJ'], admins: [], updatedBy: '', updatedAt: '' };
    var v = JSON.parse(raw);
    if (!v || typeof v !== 'object') return closed;
    return {
      enabled: v.enabled === true,
      groups: (Array.isArray(v.groups) ? v.groups : []).filter(function(g) { return ACE_BONUS_GROUPS_.indexOf(g) >= 0; }),
      admins: (Array.isArray(v.admins) ? v.admins : []).map(normalizeMappingVjOwner_).filter(String),
      updatedBy: cleanStr_(v.updatedBy), updatedAt: cleanStr_(v.updatedAt)
    };
  } catch (e) { return closed; }
}
/** อ่านค่าครั้งเดียวต่อคำขอ (เก็บไว้กับ auth) */
function aceBonusConfigFor_(auth) { return auth.bonusConfig || (auth.bonusConfig = aceBonusReadConfig_()); }
function aceBonusCanView_(auth) {
  if (auth.isSuperAdmin) return true;
  var cfg = aceBonusConfigFor_(auth);
  if (!cfg.enabled) return false;
  if (auth.type === 'VJ') return cfg.groups.indexOf('VJ') >= 0;
  if (auth.type !== 'ADMIN') return false;
  if (cfg.groups.indexOf('ADMIN') >= 0 || cfg.admins.indexOf(normalizeMappingVjOwner_(auth.name)) >= 0) return true;
  return ['HR', 'FINANCE'].some(function(g) { return cfg.groups.indexOf(g) >= 0 && auth.hubRoles.indexOf(g) >= 0; });
}
/** ข้อความเหตุผลที่เพิ่ม/แก้รายการโบนัสไม่ได้ หรือค่าว่างถ้าทำได้ (สิทธิ์โมดูลเงินเดือนตรวจแยกอยู่แล้ว) */
function aceBonusWriteBlock_(auth) {
  if (!aceBonusConfigFor_(auth).enabled) return 'ระบบโบนัสปิดอยู่';
  return aceBonusCanView_(auth) ? '' : 'บัญชีนี้ไม่มีสิทธิ์ดูหรือบันทึกโบนัส';
}
function aceBonusIsLine_(r) { return r.module === 'payroll' && r.kind === ACE_BONUS_KIND_; }
/** HR/Finance/Super เห็นทุกงวดเหมือนหน้าเงินเดือน · แอดมินอื่นเห็นเฉพาะทีมที่ดูแลในงวดที่อนุมัติแล้ว · VJ เห็นของตัวเองที่เผยแพร่แล้ว */
function aceBonusLineVisible_(auth, r, period) {
  if (!aceBonusCanView_(auth)) return false;
  if (auth.type === 'VJ' || aceHubModuleAllowed_(auth, 'payroll')) return aceHubVisible_(auth, r);
  return !!r.team && aceHubTeamOk_(auth, r.team) && (period.status === 'APPROVED' || period.status === 'LOCKED');
}
function aceBonusAdminNames_() {
  return (getAdminSecurityContext_('').admins || []).map(function(a) {
    return typeof a === 'string' ? { name: a, isSuper: false } : { name: (a && (a.name || a.adminName)) || '', isSuper: !!a && isSuperAdminRole_(a.role) };
  }).filter(function(a) { return a.name; });
}

/** RPC: รายการโบนัสของงวด (ว่าง = งวดล่าสุดที่มีข้อมูล) + ค่าที่ตั้งไว้เมื่อเป็น Super Admin */
function getBonusOverview(period, sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดโบนัส', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (!aceBonusCanView_(auth)) return { success: false, message: 'บัญชีนี้ไม่มีสิทธิ์ดูโบนัส' };
    var cfg = aceBonusConfigFor_(auth), all = aceHubReadRecords_(false), periods = {};
    all.forEach(function(r) { if (r.module === 'payroll' && r.kind === 'PERIOD') periods[r.id] = r; });
    var lines = all.filter(function(r) {
      var p = aceBonusIsLine_(r) && r.status === 'LINE' && periods[r.data.periodId];
      return !!p && aceBonusLineVisible_(auth, r, p);
    });
    var months = lines.map(function(r) { return periods[r.data.periodId].data.period; }).filter(function(m, i, a) { return a.indexOf(m) === i; }).sort().reverse();
    var month = months.indexOf(cleanStr_(period)) >= 0 ? cleanStr_(period) : (months[0] || '');
    var rows = lines.filter(function(r) { return periods[r.data.periodId].data.period === month; }).map(function(r) {
      return { person: r.person, team: r.team, amountMinor: r.amountMinor || 0, note: r.title === ACE_BONUS_KIND_ ? '' : r.title, periodStatus: periods[r.data.periodId].status };
    }).sort(function(a, b) { return b.amountMinor - a.amountMinor || a.person.localeCompare(b.person); });
    var out = { success: true, enabled: cfg.enabled, mine: auth.type === 'VJ', months: months, month: month, rows: rows,
      totalMinor: rows.reduce(function(s, r) { return s + r.amountMinor; }, 0) };
    if (aceHubModuleAllowed_(auth, 'payroll')) {
      out.rules = aceBonusReadRules_();
      out.auto = aceBonusReadAuto_();
      out.canCalculate = !aceBonusWriteBlock_(auth);
      out.openPeriods = Object.keys(periods).map(function(id) { return periods[id]; }).filter(function(p) { return p.status === 'OPEN'; })
        .map(function(p) { return { id: p.id, period: p.data.period }; }).sort(function(a, b) { return a.period < b.period ? 1 : -1; });
    }
    if (auth.isSuperAdmin) {
      out.teams = aceReadRoster_().map(function(p) { return cleanStr_(p.team); }).filter(function(t, i, a) { return t && t !== '-' && a.indexOf(t) === i; }).sort();
      out.settings = { enabled: cfg.enabled, groups: cfg.groups, updatedBy: cfg.updatedBy, updatedAt: cfg.updatedAt,
        admins: aceBonusAdminNames_().filter(function(a) { return !a.isSuper; }).map(function(a) { return { name: a.name, allowed: cfg.admins.indexOf(normalizeMappingVjOwner_(a.name)) >= 0 }; }) };
    }
    return out;
  });
}

/** RPC: บันทึกสวิตช์และสิทธิ์ดูโบนัส (Super Admin) */
function setBonusAccess(settings, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บันทึกสิทธิ์โบนัส', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (!auth.isSuperAdmin) return { success: false, message: 'เฉพาะ Super Admin' };
    settings = settings || {};
    if (typeof settings.enabled !== 'boolean' || !Array.isArray(settings.groups) || !Array.isArray(settings.admins)) return { success: false, message: 'ข้อมูลการตั้งค่าไม่ถูกต้อง' };
    var known = aceBonusAdminNames_().map(function(a) { return normalizeMappingVjOwner_(a.name); });
    var next = {
      enabled: settings.enabled,
      groups: ACE_BONUS_GROUPS_.filter(function(g) { return settings.groups.indexOf(g) >= 0; }),
      admins: settings.admins.map(normalizeMappingVjOwner_).filter(function(n, i, a) { return known.indexOf(n) >= 0 && a.indexOf(n) === i; }),
      updatedBy: auth.name, updatedAt: aceHubNow_()
    };
    var describe = function(c) { return (c.enabled ? 'เปิด' : 'ปิด') + ' [' + c.groups.concat(c.admins).join(',') + ']'; };
    var before = describe(aceBonusReadConfig_());
    aceScriptProps_().setProperty(ACE_BONUS_ACCESS_PROPERTY_, JSON.stringify(next));
    writeLog_('ADMIN', auth.name, 'BONUS_ACCESS', before + ' → ' + describe(next), ipAddress, deviceInfo);
    return { success: true, message: 'บันทึกสิทธิ์โบนัสแล้ว' };
  });
}
