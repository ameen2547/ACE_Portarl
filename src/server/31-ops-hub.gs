// =====================================================================
// 🏢 ACE OPERATIONS HUB V2.1 · Phase 3–6
// Phase 3: Workflow & Approval (หัวข้อ 9), HR documents (8), Notification Center (15)
// Phase 4: Payroll preparation (10) — งวด / รายการ / ตรวจ / อนุมัติ / ล็อก
//          ไม่มีสูตรคำนวณเงินเดือน: HR/Finance นำเข้าหรือกรอกยอดที่คำนวณแล้วเท่านั้น
// Phase 5: Recruitment (11), Asset / Uniform / Procurement & Budget (12)
// Phase 6: Hub health (23)
//
// ข้อมูลอยู่ในชีตใหม่ 3 ชีต (สร้างเมื่อเขียนครั้งแรก ไม่แตะชีตเดิม):
//   ACE_Hub_Records · ACE_Hub_Actions (audit) · ACE_Hub_Notifications
// สิทธิ์: ตรวจฝั่งเซิร์ฟเวอร์ทุก RPC · บทบาทเสริม HR / FINANCE / TEAM_LEAD / RECRUITER / ASSET
//   ตั้งโดย Super Admin ใน Script Property ACE_HUB_ROLES_V1 · Deny by default
// =====================================================================
var ACE_HUB_RECORD_SHEET_ = 'ACE_Hub_Records';
var ACE_HUB_ACTION_SHEET_ = 'ACE_Hub_Actions';
var ACE_HUB_NOTIFY_SHEET_ = 'ACE_Hub_Notifications';
var ACE_HUB_RECORD_HEADERS_ = ['Record_ID', 'Module', 'Kind', 'Status', 'Title', 'Person', 'Team', 'Amount_Minor', 'Data_JSON', 'Step', 'Rev', 'Created_By', 'Created_At', 'Updated_By', 'Updated_At'];
var ACE_HUB_ACTION_HEADERS_ = ['Action_ID', 'Record_ID', 'Module', 'Actor', 'Action', 'From_Status', 'To_Status', 'Reason', 'At'];
var ACE_HUB_NOTIFY_HEADERS_ = ['Notification_ID', 'User_Key', 'Type', 'Title', 'Record_ID', 'Read', 'At'];
var ACE_HUB_ROLES_PROPERTY_ = 'ACE_HUB_ROLES_V1';
var ACE_HUB_ROLE_LIST_ = ['HR', 'FINANCE', 'TEAM_LEAD', 'RECRUITER', 'ASSET'];
var ACE_HUB_WORKFLOW_VERSION_ = 'wf-2026-12-v1';

// ประเภทคำขอ + เส้นทางอนุมัติ (snapshot ลงในคำขอตอนส่ง: แก้ config ภายหลังไม่เปลี่ยนเส้นทางคำขอเดิม)
var ACE_HUB_REQUEST_TYPES_ = {
  OT: { label: 'ขอทำงานล่วงเวลา (OT)', steps: ['TEAM_LEAD', 'HR'], fields: ['date', 'hours'] },
  EXPENSE: { label: 'เบิกค่าใช้จ่าย', steps: ['TEAM_LEAD', 'FINANCE'], fields: ['date', 'amount'] },
  CORRECTION: { label: 'ขอแก้เวลาเข้างาน', steps: ['TEAM_LEAD', 'HR'], fields: ['date', 'clockIn', 'clockOut'] },
  QUEUE_SWAP: { label: 'ขอสลับคิว', steps: ['TEAM_LEAD'], fields: ['date', 'swapWith'] },
  QUEUE_ABSENCE: { label: 'แจ้งขาดคิว', steps: ['TEAM_LEAD', 'HR'], fields: ['date'] },
  PURCHASE: { label: 'ขอซื้อ (Purchase Request)', steps: ['TEAM_LEAD', 'FINANCE'], fields: ['amount', 'budgetCode', 'qty'] },
  GENERAL: { label: 'คำขอทั่วไป', steps: ['TEAM_LEAD'], fields: [] }
};
var ACE_HUB_MODULES_ = {
  requests: { label: 'คำขอและอนุมัติ', phase: 3 },
  hrdocs: { label: 'เอกสาร HR', phase: 3, roles: ['HR'] },
  payroll: { label: 'เตรียมเงินเดือน', phase: 4, roles: ['HR', 'FINANCE'] },
  recruitment: { label: 'รับสมัครงาน', phase: 5, roles: ['HR', 'RECRUITER'] },
  assets: { label: 'ทรัพย์สิน', phase: 5, roles: ['ASSET'] },
  uniforms: { label: 'ยูนิฟอร์ม', phase: 5, roles: ['ASSET'] },
  budget: { label: 'งบประมาณ', phase: 5, roles: ['FINANCE'] }
};
var ACE_HUB_REQ_OPEN_ = { SUBMITTED: 1, IN_REVIEW: 1 };
var ACE_HUB_CANDIDATE_STAGES_ = ['APPLIED', 'SCREENING', 'AUDITION', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED', 'WITHDRAWN'];
var ACE_HUB_ASSET_STATUS_ = ['AVAILABLE', 'ASSIGNED', 'MAINTENANCE', 'LOST', 'RETIRED'];
var ACE_HUB_PAY_CATEGORIES_ = ['SALARY', 'COMMISSION', 'KPI_BONUS', 'QUEUE_PAY', 'OVERTIME', 'ADDITIONAL', 'DEDUCTION'];

// ---------------------------------------------------------------- storage
function aceHubSheet_(name, headers, create) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, name);
  if (!sheet && create) {
    sheet = aceInsertSheet_(ss, name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#ede9fe');
    sheet.setFrozenRows(1);
  }
  return sheet;
}
function aceHubNow_() { return Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss'); }
function aceHubId_(prefix) { return prefix + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyMMddHHmmss') + Math.floor(Math.random() * 90000 + 10000); }
function aceHubText_(v, max) { return cleanStr_(v instanceof Date ? Utilities.formatDate(v, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss') : v).slice(0, max || 200); }
function aceHubSafeCell_(v) { var s = String(v === null || v === undefined ? '' : v); return /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? "'" + s : s; }

function aceHubRowToRecord_(row, rowIndex) {
  var data = {};
  try { data = JSON.parse(cleanStr_(row[8]) || '{}') || {}; } catch (ignore) {}
  return { rowIndex: rowIndex, id: cleanStr_(row[0]), module: cleanStr_(row[1]), kind: cleanStr_(row[2]), status: cleanStr_(row[3]), title: cleanStr_(row[4]),
    person: cleanStr_(row[5]), team: cleanStr_(row[6]), amountMinor: row[7] === '' || row[7] === null ? null : Number(row[7]), data: data,
    step: Number(row[9]) || 0, rev: Number(row[10]) || 0, createdBy: cleanStr_(row[11]), createdAt: aceHubText_(row[12]), updatedBy: cleanStr_(row[13]), updatedAt: aceHubText_(row[14]) };
}
function aceHubRecordToRow_(r) {
  return [r.id, r.module, r.kind, r.status, aceHubSafeCell_(r.title), aceHubSafeCell_(r.person), aceHubSafeCell_(r.team), r.amountMinor === null || r.amountMinor === undefined ? '' : r.amountMinor,
    JSON.stringify(r.data || {}), r.step || 0, r.rev || 0, r.createdBy, r.createdAt, r.updatedBy, r.updatedAt];
}
function aceHubReadRecords_(fresh) {
  var sheet = aceHubSheet_(ACE_HUB_RECORD_SHEET_, ACE_HUB_RECORD_HEADERS_, false);
  if (!sheet) return [];
  var rows;
  if (fresh) { var last = sheet.getLastRow(); rows = last < 2 ? [] : sheet.getRange(2, 1, last - 1, ACE_HUB_RECORD_HEADERS_.length).getValues(); }
  else rows = getCachedSheetValues_(sheet, 'ace_hub_records', ACE_HUB_RECORD_HEADERS_.length, 60).slice(1);
  return rows.map(function(r, i) { return aceHubRowToRecord_(r, i + 2); }).filter(function(r) { return r.id; });
}
function aceHubWriteRecord_(r) {
  var sheet = aceHubSheet_(ACE_HUB_RECORD_SHEET_, ACE_HUB_RECORD_HEADERS_, true);
  var row = aceHubRecordToRow_(r);
  if (r.rowIndex) sheet.getRange(r.rowIndex, 1, 1, row.length).setValues([row]);
  else { sheet.appendRow(row); r.rowIndex = sheet.getLastRow(); }
}
function aceHubLogAction_(r, actor, action, from, to, reason) {
  var sheet = aceHubSheet_(ACE_HUB_ACTION_SHEET_, ACE_HUB_ACTION_HEADERS_, true);
  sheet.appendRow([aceHubId_('A'), r.id, r.module, actor, action, from || '', to || '', aceHubSafeCell_(cleanStr_(reason).slice(0, 300)), aceHubNow_()]);
}
function aceHubReadActions_(recordId) {
  var sheet = aceHubSheet_(ACE_HUB_ACTION_SHEET_, ACE_HUB_ACTION_HEADERS_, false);
  if (!sheet) return [];
  return getCachedSheetValues_(sheet, 'ace_hub_actions', ACE_HUB_ACTION_HEADERS_.length, 60).slice(1)
    .filter(function(r) { return cleanStr_(r[1]) === recordId; })
    .map(function(r) { return { actor: cleanStr_(r[3]), action: cleanStr_(r[4]), from: cleanStr_(r[5]), to: cleanStr_(r[6]), reason: cleanStr_(r[7]), at: aceHubText_(r[8]) }; });
}
function aceHubTouch_() {
  [ACE_HUB_RECORD_SHEET_, ACE_HUB_ACTION_SHEET_, ACE_HUB_NOTIFY_SHEET_].forEach(function(n) { try { aceTouchSheetByName_(n); } catch (ignore) {} });
}
function aceHubWithLock_(work) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { success: false, message: 'มีการบันทึกพร้อมกัน กรุณาลองใหม่' };
  try { var out = work(); aceHubTouch_(); return out; } finally { lock.releaseLock(); }
}

// ---------------------------------------------------------------- identity & roles
function aceHubUserKey_(type, name) { return cleanStr_(type).toUpperCase() + ':' + normalizeMappingVjOwner_(name); }
function aceHubReadRoles_() { try { var v = JSON.parse(aceScriptProps_().getProperty(ACE_HUB_ROLES_PROPERTY_) || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; } }
function aceHubAuth_(sessionToken, ipAddress) {
  var auth = aceRequireAnySession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  var name = auth.session.userName;
  var roles = auth.type === 'ADMIN' ? (aceHubReadRoles_()[normalizeMappingVjOwner_(name)] || []).filter(function(r) { return ACE_HUB_ROLE_LIST_.indexOf(r) >= 0; }) : [];
  auth.hubRoles = roles;
  auth.userKey = aceHubUserKey_(auth.type, name);
  auth.name = name;
  auth.team = auth.type === 'VJ' ? cleanStr_(auth.session.team) : '';
  return auth;
}
function aceHubHas_(auth, role) {
  if (auth.type !== 'ADMIN') return false;
  if (auth.isSuperAdmin) return true;
  if (role === 'TEAM_LEAD' || role === 'ADMIN') return true; // แอดมินทุกคนเป็นหัวหน้าทีมของทีมที่มีสิทธิ์ (จำกัดด้วย team scope)
  return auth.hubRoles.indexOf(role) >= 0;
}
function aceHubTeamOk_(auth, team) {
  if (auth.type !== 'ADMIN' || auth.isSuperAdmin || !auth.policy) return true;
  return !team || adminTeamAllowed_(auth.policy, team);
}
function aceHubModuleAllowed_(auth, module) {
  var def = ACE_HUB_MODULES_[module];
  if (!def) return false;
  if (!def.roles) return true;
  return def.roles.some(function(r) { return aceHubHas_(auth, r); });
}
function aceHubIsOwner_(auth, r) { return aceHubUserKey_(auth.type, auth.name) === r.createdBy || (auth.type === 'VJ' && normalizeMappingVjOwner_(r.person) === normalizeMappingVjOwner_(auth.name)); }

// ---------------------------------------------------------------- notifications
function aceHubNotify_(userKeys, type, title, recordId) {
  var keys = (userKeys || []).filter(function(k, i, a) { return k && a.indexOf(k) === i; });
  if (!keys.length) return;
  var sheet = aceHubSheet_(ACE_HUB_NOTIFY_SHEET_, ACE_HUB_NOTIFY_HEADERS_, true);
  var now = aceHubNow_();
  var rows = keys.map(function(k) { return [aceHubId_('N'), k, type, aceHubSafeCell_(cleanStr_(title).slice(0, 160)), recordId || '', '', now]; });
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, ACE_HUB_NOTIFY_HEADERS_.length).setValues(rows);
  try { aceLineFromHubNotify_(keys, type, title); } catch (lineErr) { aceCaptureServerError_(lineErr); }
}
/** ผู้รับแจ้งเตือนของขั้นอนุมัติ: หัวหน้าทีม = แอดมินทุกคนที่ดูแลทีมนั้น · บทบาทอื่น = ผู้มีบทบาท + Super Admin */
function aceHubApproverKeys_(role, team) {
  var keys = [];
  try {
    var ctx = getAdminSecurityContext_('');
    var roles = aceHubReadRoles_();
    (ctx.admins || []).forEach(function(a) {
      var name = typeof a === 'string' ? a : (a && (a.name || a.adminName)) || '';
      if (!name) return;
      var isSuper = typeof a === 'object' && isSuperAdminRole_(a.role);
      var has = isSuper || (role === 'TEAM_LEAD' ? (function() { var p = readAdminPermissionPolicy_(name); return !p || !p.custom || !team || adminTeamAllowed_(p, team); })() : (roles[normalizeMappingVjOwner_(name)] || []).indexOf(role) >= 0);
      if (has) keys.push(aceHubUserKey_('ADMIN', name));
    });
  } catch (ignore) {}
  return keys;
}

// ---------------------------------------------------------------- pure rules
/** ACE_HUB_PURE: ใครทำ action อะไรกับคำขอได้ (ไม่มี I/O) */
function aceHubRequestCan_(auth, r) {
  var owner = aceHubIsOwner_(auth, r);
  var steps = (r.data && r.data.steps) || [];
  var role = steps[r.step] || '';
  var isApprover = !!ACE_HUB_REQ_OPEN_[r.status] && !!role && aceHubHas_(auth, role) && aceHubTeamOk_(auth, r.team);
  return {
    submit: owner && (r.status === 'DRAFT' || r.status === 'RETURNED'),
    edit: owner && (r.status === 'DRAFT' || r.status === 'RETURNED'),
    cancel: owner && (r.status === 'DRAFT' || r.status === 'RETURNED' || !!ACE_HUB_REQ_OPEN_[r.status]),
    approve: isApprover && !owner,
    reject: isApprover && !owner,
    returnBack: isApprover && !owner,
    selfBlocked: isApprover && owner,
    currentRole: role
  };
}
/** ACE_HUB_PURE: ยอดงบคงเหลือ = งบ − คำขอซื้อที่อนุมัติแล้ว (จองงบ) */
function aceHubBudgetUsage_(records) {
  var budgets = {};
  records.forEach(function(r) { if (r.module === 'budget' && r.kind === 'BUDGET' && r.status !== 'CLOSED') budgets[cleanStr_(r.data.code).toUpperCase()] = { id: r.id, code: r.data.code, title: r.title, amountMinor: r.amountMinor || 0, reservedMinor: 0, pendingMinor: 0 }; });
  records.forEach(function(r) {
    if (r.module !== 'requests' || r.kind !== 'PURCHASE') return;
    var b = budgets[cleanStr_(r.data.budgetCode).toUpperCase()];
    if (!b) return;
    if (r.status === 'APPROVED') b.reservedMinor += r.amountMinor || 0;
    else if (ACE_HUB_REQ_OPEN_[r.status]) b.pendingMinor += r.amountMinor || 0;
  });
  Object.keys(budgets).forEach(function(k) { budgets[k].remainingMinor = budgets[k].amountMinor - budgets[k].reservedMinor; });
  return budgets;
}
/** ACE_HUB_PURE: สรุปเงินเดือนรายคนของงวด (บาท → สตางค์ เป็นจำนวนเต็ม, DEDUCTION เป็นค่าลบ) */
function aceHubPayrollSummary_(lines) {
  var people = {};
  lines.forEach(function(l) {
    var p = people[l.person] || (people[l.person] = { person: l.person, team: l.team, incomeMinor: 0, deductionMinor: 0, netMinor: 0, lines: 0, byCategory: {} });
    var amt = Number(l.amountMinor) || 0;
    if (l.kind === 'DEDUCTION') p.deductionMinor += Math.abs(amt); else p.incomeMinor += amt;
    p.byCategory[l.kind] = (p.byCategory[l.kind] || 0) + amt;
    p.lines++;
  });
  var list = Object.keys(people).map(function(k) { var p = people[k]; p.netMinor = p.incomeMinor - p.deductionMinor; return p; }).sort(function(a, b) { return a.person.localeCompare(b.person); });
  return { people: list, totalNetMinor: list.reduce(function(s, p) { return s + p.netMinor; }, 0), totalIncomeMinor: list.reduce(function(s, p) { return s + p.incomeMinor; }, 0), totalDeductionMinor: list.reduce(function(s, p) { return s + p.deductionMinor; }, 0) };
}
function aceHubParseMoney_(v) {
  var s = cleanStr_(v).replace(/[,฿\s]/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}
// ACE_HUB_PURE_END

// ---------------------------------------------------------------- view (redaction)
function aceHubView_(auth, r, records) {
  var o = { id: r.id, module: r.module, kind: r.kind, status: r.status, title: r.title, person: r.person, team: r.team, amountMinor: r.amountMinor, data: r.data, step: r.step, rev: r.rev, createdBy: r.createdBy.replace(/^(ADMIN|VJ):/, ''), createdAt: r.createdAt, updatedBy: r.updatedBy, updatedAt: r.updatedAt };
  if (r.module === 'requests') { o.can = aceHubRequestCan_(auth, r); o.typeLabel = (ACE_HUB_REQUEST_TYPES_[r.kind] || {}).label || r.kind; }
  if (r.module === 'hrdocs') o.can = { ack: aceHubIsOwner_(auth, r) && r.status === 'ISSUED', appeal: aceHubIsOwner_(auth, r) && (r.status === 'ISSUED' || r.status === 'ACKNOWLEDGED'), resolve: aceHubHas_(auth, 'HR') && r.status === 'APPEALED' };
  return o;
}
function aceHubVisible_(auth, r) {
  if (r.module === 'requests') {
    if (aceHubIsOwner_(auth, r)) return true;
    if (auth.type !== 'ADMIN') return false;
    if (!aceHubTeamOk_(auth, r.team)) return false;
    if (auth.isSuperAdmin) return true;
    var steps = (r.data && r.data.steps) || [];
    return steps.some(function(s) { return aceHubHas_(auth, s); });
  }
  if (r.module === 'hrdocs') return aceHubIsOwner_(auth, r) || (aceHubHas_(auth, 'HR') && aceHubTeamOk_(auth, r.team));
  if (r.module === 'payroll') {
    if (aceBonusIsLine_(r) && !aceBonusCanView_(auth)) return false;
    if (aceHubModuleAllowed_(auth, 'payroll')) return true;
    // เจ้าของเห็นเฉพาะรายการของตัวเองในงวดที่อนุมัติหรือล็อกแล้ว (Own slip)
    return r.kind !== 'PERIOD' && auth.type === 'VJ' && normalizeMappingVjOwner_(r.person) === normalizeMappingVjOwner_(auth.name) && !!(r.data && r.data.published);
  }
  if (r.module === 'uniforms' && auth.type === 'ADMIN') return true; // ดูสต็อกได้ทุกแอดมิน แก้ได้เฉพาะบทบาท ASSET
  if (r.module === 'assets' && auth.type === 'ADMIN') return true;
  return aceHubModuleAllowed_(auth, r.module) && aceHubTeamOk_(auth, r.team);
}

// ---------------------------------------------------------------- RPC: bootstrap / list / detail
function getHubBootstrap(sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลด Operations Hub', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var modules = Object.keys(ACE_HUB_MODULES_).filter(function(m) {
      if (m === 'requests') return true;
      if (m === 'hrdocs' || m === 'payroll') return true; // เจ้าของเห็นของตัวเอง
      if (auth.type !== 'ADMIN') return false;
      return m === 'assets' || m === 'uniforms' || aceHubModuleAllowed_(auth, m);
    }).map(function(m) { return { key: m, label: ACE_HUB_MODULES_[m].label, phase: ACE_HUB_MODULES_[m].phase, manage: aceHubModuleAllowed_(auth, m) }; });
    if (aceBonusCanView_(auth)) modules.push({ key: 'bonus', label: 'โบนัส', phase: 4, manage: !!auth.isSuperAdmin });
    var people = auth.type === 'ADMIN' ? aceReadRoster_().filter(function(p) { return aceHubTeamOk_(auth, p.team); }).map(function(p) { return { name: p.stageName, team: p.team, role: p.role }; }) : [];
    var unread = aceHubUnread_(auth.userKey).length;
    return { success: true, me: { name: auth.name, type: auth.type, roles: auth.hubRoles, isSuperAdmin: !!auth.isSuperAdmin, team: auth.team },
      modules: modules, requestTypes: Object.keys(ACE_HUB_REQUEST_TYPES_).map(function(k) { return { key: k, label: ACE_HUB_REQUEST_TYPES_[k].label, steps: ACE_HUB_REQUEST_TYPES_[k].steps, fields: ACE_HUB_REQUEST_TYPES_[k].fields }; }),
      roleList: ACE_HUB_ROLE_LIST_, candidateStages: ACE_HUB_CANDIDATE_STAGES_, assetStatus: ACE_HUB_ASSET_STATUS_, payCategories: ACE_HUB_PAY_CATEGORIES_.filter(function(k) { return k !== ACE_BONUS_KIND_ || !aceBonusWriteBlock_(auth); }),
      people: people, unread: unread, workflowVersion: ACE_HUB_WORKFLOW_VERSION_ };
  });
}

function listHubRecords(module, filter, sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดรายการ', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    module = cleanStr_(module);
    if (!ACE_HUB_MODULES_[module]) return { success: false, message: 'ไม่รู้จักโมดูลนี้' };
    filter = filter || {};
    var all = aceHubReadRecords_(false);
    var list = all.filter(function(r) { return r.module === module && aceHubVisible_(auth, r); });
    if (filter.kind) list = list.filter(function(r) { return r.kind === filter.kind; });
    if (filter.status) list = list.filter(function(r) { return r.status === filter.status; });
    if (filter.periodId) list = list.filter(function(r) { return r.id === filter.periodId || (r.data && r.data.periodId === filter.periodId); });
    if (filter.inbox) list = list.filter(function(r) { var c = aceHubRequestCan_(auth, r); return c.approve; });
    if (filter.mine) list = list.filter(function(r) { return aceHubIsOwner_(auth, r); });
    list.sort(function(a, b) { return a.updatedAt < b.updatedAt ? 1 : -1; });
    var out = { success: true, module: module, manage: aceHubModuleAllowed_(auth, module), records: list.slice(0, 500).map(function(r) { return aceHubView_(auth, r, all); }) };
    if (module === 'budget' || (module === 'requests' && auth.type === 'ADMIN')) {
      var usage = aceHubBudgetUsage_(all);
      out.budgets = Object.keys(usage).map(function(k) { return usage[k]; });
    }
    if (module === 'payroll' && filter.periodId) {
      var lines = list.filter(function(r) { return r.kind !== 'PERIOD'; }).map(function(r) { return { person: r.person, team: r.team, kind: r.kind, amountMinor: r.amountMinor }; });
      out.summary = aceHubPayrollSummary_(lines);
      out.bonusHidden = !aceBonusCanView_(auth); // ยอดรวมไม่นับรายการที่ผู้ดูไม่มีสิทธิ์เห็น
    }
    return out;
  });
}

function getHubRecordHistory(recordId, sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดประวัติ', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var r = aceHubReadRecords_(false).filter(function(x) { return x.id === cleanStr_(recordId); })[0];
    if (!r || !aceHubVisible_(auth, r)) return { success: false, message: 'ไม่พบรายการ' };
    return { success: true, history: aceHubReadActions_(r.id) };
  });
}

// ---------------------------------------------------------------- RPC: save (create / edit)
function aceHubBuildRecord_(auth, module, p, existing, all) {
  var now = aceHubNow_();
  var r = existing || { id: aceHubId_(module.slice(0, 2).toUpperCase()), module: module, step: 0, rev: 0, createdBy: auth.userKey, createdAt: now, data: {} };
  var data = Object.assign({}, r.data);
  var title = cleanStr_(p.title).slice(0, 160);
  var person = cleanStr_(p.person).slice(0, 80);
  var team = cleanStr_(p.team).slice(0, 60);
  var rosterPerson = function(name) { return aceReadRoster_().filter(function(x) { return normalizeMappingVjOwner_(x.stageName) === normalizeMappingVjOwner_(name); })[0]; };
  if (module === 'requests') {
    var type = cleanStr_(p.kind).toUpperCase();
    var def = ACE_HUB_REQUEST_TYPES_[type];
    if (!def) return { error: 'เลือกประเภทคำขอ' };
    if (!title) title = def.label;
    r.kind = type;
    if (!existing) { r.status = 'DRAFT'; r.person = auth.type === 'VJ' ? auth.name : (person || auth.name); var rp = rosterPerson(r.person); r.team = auth.type === 'VJ' ? (auth.team || (rp && rp.team) || '') : (team || (rp && rp.team) || ''); }
    ['date', 'hours', 'clockIn', 'clockOut', 'swapWith', 'budgetCode', 'qty', 'detail'].forEach(function(k) { if (p[k] !== undefined) data[k] = cleanStr_(p[k]).slice(0, k === 'detail' ? 1000 : 80); });
    if (data.date && !/^\d{4}-\d{2}-\d{2}$/.test(data.date)) return { error: 'วันที่ไม่ถูกต้อง' };
    if (data.hours && !(Number(data.hours) > 0 && Number(data.hours) <= 24)) return { error: 'ชั่วโมง OT ต้องอยู่ระหว่าง 0–24' };
    if (def.fields.indexOf('amount') >= 0) { var m = aceHubParseMoney_(p.amount); if (m === null || m <= 0) return { error: 'ระบุจำนวนเงินเป็นบาท (ทศนิยมได้ 2 ตำแหน่ง)' }; r.amountMinor = m; data.currency = 'THB'; }
    if (type === 'PURCHASE' && !data.budgetCode) return { error: 'ระบุรหัสงบประมาณ' };
  } else {
    if (!aceHubModuleAllowed_(auth, module)) return { error: 'บัญชีนี้ไม่มีสิทธิ์จัดการโมดูลนี้' };
    if (module === 'hrdocs') {
      if (existing) return { error: 'เอกสารที่ออกแล้วแก้ไม่ได้ ให้ออกฉบับใหม่' };
      var target = rosterPerson(person); if (!target) return { error: 'ไม่พบชื่อพนักงานใน vj mc all' };
      r.kind = ['WARNING', 'CONTRACT', 'CERTIFICATE', 'CONDUCT', 'OTHER'].indexOf(cleanStr_(p.kind).toUpperCase()) >= 0 ? cleanStr_(p.kind).toUpperCase() : 'OTHER';
      r.person = target.stageName; r.team = target.team; r.status = 'ISSUED';
      if (!title) return { error: 'ระบุชื่อเอกสาร' };
      data.detail = cleanStr_(p.detail).slice(0, 2000); data.docUrl = /^https:\/\/[^\s"'<>]+$/.test(cleanStr_(p.docUrl)) ? cleanStr_(p.docUrl) : '';
      data.verifyCode = Utilities.getUuid().slice(0, 8).toUpperCase();
    } else if (module === 'payroll') {
      var kind = cleanStr_(p.kind).toUpperCase();
      if (kind === 'PERIOD') {
        if (existing) return { error: 'แก้งวดไม่ได้ ใช้ปุ่มเปลี่ยนสถานะ' };
        if (!/^\d{4}-\d{2}$/.test(cleanStr_(p.period))) return { error: 'ระบุงวดรูปแบบ YYYY-MM' };
        if (all.some(function(x) { return x.module === 'payroll' && x.kind === 'PERIOD' && x.data.period === cleanStr_(p.period); })) return { error: 'งวดนี้มีอยู่แล้ว' };
        r.kind = 'PERIOD'; r.status = 'OPEN'; data.period = cleanStr_(p.period); title = 'งวด ' + data.period; data.currency = 'THB';
      } else {
        if (ACE_HUB_PAY_CATEGORIES_.indexOf(kind) < 0) return { error: 'เลือกหมวดรายการ' };
        if (kind === ACE_BONUS_KIND_ && aceBonusWriteBlock_(auth)) return { error: aceBonusWriteBlock_(auth) };
        var period = all.filter(function(x) { return x.id === cleanStr_(p.periodId) && x.kind === 'PERIOD'; })[0];
        if (!period) return { error: 'ไม่พบงวด' };
        if (period.status !== 'OPEN') return { error: 'งวดนี้ไม่ได้เปิดแก้ไข (' + period.status + ')' };
        if (existing && existing.data.periodId !== period.id) return { error: 'ย้ายรายการข้ามงวดไม่ได้' };
        var who = rosterPerson(person); if (!who) return { error: 'ไม่พบชื่อพนักงาน' };
        var amt = aceHubParseMoney_(p.amount); if (amt === null) return { error: 'จำนวนเงินไม่ถูกต้อง' };
        r.kind = kind; r.status = 'LINE'; r.person = who.stageName; r.team = who.team; r.amountMinor = kind === 'DEDUCTION' ? -Math.abs(amt) : amt;
        // แก้ยอดที่คำนวณไว้เอง = ไม่ให้การคำนวณรอบใหม่ทับ
        data.periodId = period.id; data.source = existing && data.source !== ACE_BONUS_SOURCE_ ? data.source : 'MANUAL'; title = title || kind;
      }
    } else if (module === 'recruitment') {
      r.kind = 'CANDIDATE'; if (!existing) r.status = 'APPLIED';
      if (!title) return { error: 'ระบุชื่อผู้สมัคร' };
      ['position', 'channel', 'referral', 'tiktok', 'interviewAt', 'notes'].forEach(function(k) { if (p[k] !== undefined) data[k] = cleanStr_(p[k]).slice(0, k === 'notes' ? 2000 : 120); });
      if (p.score !== undefined && p.score !== '') { var sc = Number(p.score); if (!(sc >= 0 && sc <= 100)) return { error: 'คะแนน 0–100' }; data.scores = (data.scores || []).concat([{ by: auth.name, score: sc, at: now }]).slice(-20); }
      data.retentionUntil = data.retentionUntil || aceAddDays_(now.slice(0, 10), 365);
      r.team = team; r.person = '';
    } else if (module === 'assets') {
      r.kind = 'ASSET'; if (!existing) r.status = 'AVAILABLE';
      if (!title) return { error: 'ระบุชื่อทรัพย์สิน' };
      data.assetCode = cleanStr_(p.assetCode || data.assetCode).slice(0, 40) || r.id;
      if (all.some(function(x) { return x.module === 'assets' && x.id !== r.id && cleanStr_(x.data.assetCode).toUpperCase() === data.assetCode.toUpperCase(); })) return { error: 'รหัสทรัพย์สินซ้ำ' };
      ['category', 'serial', 'location', 'condition'].forEach(function(k) { if (p[k] !== undefined) data[k] = cleanStr_(p[k]).slice(0, 120); });
      r.team = team;
    } else if (module === 'uniforms') {
      r.kind = 'ITEM'; if (!existing) r.status = 'ACTIVE';
      if (!title) return { error: 'ระบุชื่อชุด' };
      data.size = cleanStr_(p.size).slice(0, 20); data.condition = cleanStr_(p.condition).slice(0, 60);
      if (!existing) { var q = Number(p.qty); if (!(q >= 0 && q === Math.floor(q))) return { error: 'จำนวนต้องเป็นจำนวนเต็มไม่ติดลบ' }; data.stock = q; data.out = 0; }
    } else if (module === 'budget') {
      r.kind = 'BUDGET'; if (!existing) r.status = 'ACTIVE';
      data.code = cleanStr_(p.code || data.code).toUpperCase().slice(0, 30);
      if (!data.code) return { error: 'ระบุรหัสงบ' };
      if (all.some(function(x) { return x.module === 'budget' && x.id !== r.id && cleanStr_(x.data.code).toUpperCase() === data.code; })) return { error: 'รหัสงบซ้ำ' };
      var bm = aceHubParseMoney_(p.amount); if (bm === null || bm < 0) return { error: 'ระบุวงเงินเป็นบาท' };
      if (existing) { var used = aceHubBudgetUsage_(all)[data.code]; if (used && bm < used.reservedMinor) return { error: 'วงเงินต้องไม่น้อยกว่ายอดที่จองไปแล้ว' }; }
      r.amountMinor = bm; data.department = cleanStr_(p.department).slice(0, 60); data.period = cleanStr_(p.period).slice(0, 20); title = title || data.code;
    }
  }
  r.title = title; r.data = data; r.updatedBy = auth.name; r.updatedAt = now; r.rev = (r.rev || 0) + 1;
  return { value: r };
}

function saveHubRecord(module, payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บันทึกรายการ', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    module = cleanStr_(module); payload = payload || {};
    if (!ACE_HUB_MODULES_[module]) return { success: false, message: 'ไม่รู้จักโมดูลนี้' };
    return aceHubWithLock_(function() {
      var all = aceHubReadRecords_(true);
      var existing = payload.id ? all.filter(function(x) { return x.id === cleanStr_(payload.id) && x.module === module; })[0] : null;
      if (payload.id && !existing) return { success: false, message: 'ไม่พบรายการ' };
      if (existing && Number(payload.rev) !== existing.rev) return { success: false, stale: true, message: 'รายการนี้ถูกแก้โดยคนอื่นแล้ว กรุณาโหลดใหม่' };
      if (existing && module === 'requests' && !aceHubRequestCan_(auth, existing).edit) return { success: false, message: 'แก้ได้เฉพาะคำขอของตัวเองที่เป็นร่างหรือถูกส่งกลับ' };
      if (existing && module !== 'requests' && !aceHubVisible_(auth, existing)) return { success: false, message: 'ไม่มีสิทธิ์' };
      var built = aceHubBuildRecord_(auth, module, payload, existing, all);
      if (built.error) return { success: false, message: built.error };
      var r = built.value;
      if (module !== 'requests' && !aceHubTeamOk_(auth, r.team)) return { success: false, message: 'ไม่มีสิทธิ์ทีมนี้' };
      aceHubWriteRecord_(r);
      aceHubLogAction_(r, auth.name, existing ? 'EDIT' : 'CREATE', existing ? existing.status : '', r.status, '');
      if (module === 'hrdocs') aceHubNotify_([aceHubUserKey_('VJ', r.person)], 'HR_DOC', 'มีเอกสาร HR ใหม่: ' + r.title, r.id);
      return { success: true, record: aceHubView_(auth, r, all) };
    });
  });
}

// ---------------------------------------------------------------- RPC: actions (workflow / module operations)
function actHubRecord(recordId, action, payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('ดำเนินการ', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    action = cleanStr_(action).toUpperCase(); payload = payload || {};
    var reason = cleanStr_(payload.reason).slice(0, 300);
    return aceHubWithLock_(function() {
      var all = aceHubReadRecords_(true);
      var r = all.filter(function(x) { return x.id === cleanStr_(recordId); })[0];
      if (!r || !aceHubVisible_(auth, r)) return { success: false, message: 'ไม่พบรายการ' };
      if (payload.rev !== undefined && Number(payload.rev) !== r.rev) return { success: false, stale: true, message: 'รายการนี้เปลี่ยนไปแล้ว กรุณาโหลดใหม่' };
      var from = r.status, notifyKeys = [], notifyTitle = '';
      var fail = function(msg) { return { success: false, message: msg }; };
      if (r.module === 'requests') {
        var can = aceHubRequestCan_(auth, r), steps = r.data.steps || [];
        if (action === 'SUBMIT') {
          if (!can.submit) return fail('ส่งไม่ได้ในสถานะนี้');
          var def = ACE_HUB_REQUEST_TYPES_[r.kind];
          r.data.steps = def.steps.slice(); r.data.wfVersion = ACE_HUB_WORKFLOW_VERSION_; r.step = 0; r.status = 'SUBMITTED';
          if (r.kind === 'PURCHASE') {
            var bu = aceHubBudgetUsage_(all)[cleanStr_(r.data.budgetCode).toUpperCase()];
            if (!bu) return fail('ไม่พบรหัสงบ ' + r.data.budgetCode);
          }
          notifyKeys = aceHubApproverKeys_(r.data.steps[0], r.team); notifyTitle = 'มีคำขอรออนุมัติ: ' + r.title;
        } else if (action === 'APPROVE') {
          if (can.selfBlocked) return fail('อนุมัติคำขอของตัวเองไม่ได้');
          if (!can.approve) return fail('คุณไม่ใช่ผู้อนุมัติของขั้นนี้');
          var approvals = r.data.approvals || [];
          // แยกหน้าที่: คนเดียวอนุมัติได้ขั้นเดียวต่อคำขอ (Super Admin ข้ามได้เมื่อมีเหตุผล)
          if (approvals.some(function(a) { return a.by === auth.name; }) && !(auth.isSuperAdmin && reason)) return fail('คุณอนุมัติคำขอนี้ไปแล้วในขั้นก่อน ขั้นนี้ต้องเป็นผู้อนุมัติคนอื่น');
          approvals.push({ step: r.step, role: steps[r.step], by: auth.name, at: aceHubNow_(), note: reason });
          r.data.approvals = approvals;
          if (r.step + 1 < steps.length) {
            r.step++; r.status = 'IN_REVIEW';
            notifyKeys = aceHubApproverKeys_(steps[r.step], r.team); notifyTitle = 'มีคำขอรออนุมัติ (ขั้น ' + (r.step + 1) + '): ' + r.title;
          } else {
            if (r.kind === 'PURCHASE') {
              var b = aceHubBudgetUsage_(all)[cleanStr_(r.data.budgetCode).toUpperCase()];
              if (!b) return fail('ไม่พบรหัสงบ');
              if (b.remainingMinor < (r.amountMinor || 0)) return fail('งบ ' + b.code + ' คงเหลือไม่พอ (เหลือ ' + (b.remainingMinor / 100).toLocaleString() + ' บาท)');
            }
            r.status = 'APPROVED';
            notifyKeys = [r.createdBy]; notifyTitle = 'คำขอได้รับอนุมัติ: ' + r.title;
          }
        } else if (action === 'REJECT' || action === 'RETURN') {
          if (!can.reject) return fail(can.selfBlocked ? 'ตัดสินคำขอของตัวเองไม่ได้' : 'คุณไม่ใช่ผู้อนุมัติของขั้นนี้');
          if (!reason) return fail('กรุณาระบุเหตุผล');
          r.status = action === 'REJECT' ? 'REJECTED' : 'RETURNED';
          notifyKeys = [r.createdBy]; notifyTitle = (action === 'REJECT' ? 'คำขอไม่ได้รับอนุมัติ: ' : 'คำขอถูกส่งกลับให้แก้: ') + r.title;
        } else if (action === 'CANCEL') {
          if (!can.cancel) return fail('ยกเลิกได้เฉพาะคำขอของตัวเองที่ยังไม่ปิด');
          r.status = 'CANCELLED';
        } else return fail('ไม่รู้จักคำสั่ง');
      } else if (r.module === 'hrdocs') {
        var owner = aceHubIsOwner_(auth, r);
        if (action === 'ACK') { if (!owner || r.status !== 'ISSUED') return fail('รับทราบไม่ได้'); r.status = 'ACKNOWLEDGED'; r.data.ackAt = aceHubNow_(); notifyKeys = aceHubApproverKeys_('HR', r.team); notifyTitle = r.person + ' รับทราบเอกสาร: ' + r.title; }
        else if (action === 'APPEAL') { if (!owner || ['ISSUED', 'ACKNOWLEDGED'].indexOf(r.status) < 0) return fail('อุทธรณ์ไม่ได้'); if (!reason) return fail('กรุณาระบุเหตุผลการอุทธรณ์'); r.status = 'APPEALED'; r.data.appeal = reason; notifyKeys = aceHubApproverKeys_('HR', r.team); notifyTitle = 'มีการอุทธรณ์เอกสาร: ' + r.title; }
        else if (action === 'RESOLVE') { if (!aceHubHas_(auth, 'HR') || r.status !== 'APPEALED') return fail('ไม่มีสิทธิ์'); if (!reason) return fail('กรุณาระบุผลการพิจารณา'); r.status = payload.upheld ? 'UPHELD' : 'WITHDRAWN'; r.data.resolution = reason; notifyKeys = [aceHubUserKey_('VJ', r.person)]; notifyTitle = 'ผลการพิจารณาอุทธรณ์: ' + r.title; }
        else if (action === 'VOID') { if (!aceHubHas_(auth, 'HR')) return fail('ไม่มีสิทธิ์'); if (!reason) return fail('กรุณาระบุเหตุผล'); r.status = 'VOID'; }
        else return fail('ไม่รู้จักคำสั่ง');
      } else if (r.module === 'payroll') {
        if (!aceHubModuleAllowed_(auth, 'payroll')) return fail('ไม่มีสิทธิ์');
        if (r.kind !== 'PERIOD') {
          if (action !== 'DELETE_LINE') return fail('ไม่รู้จักคำสั่ง');
          var per = all.filter(function(x) { return x.id === r.data.periodId; })[0];
          if (!per || per.status !== 'OPEN') return fail('งวดไม่ได้เปิดแก้ไข');
          r.status = 'VOID';
        } else {
          var flow = { REVIEW: ['OPEN', 'REVIEW', 'HR'], REOPEN: ['REVIEW', 'OPEN', 'HR'], APPROVE: ['REVIEW', 'APPROVED', 'FINANCE'], PUBLISH: ['APPROVED', 'APPROVED', 'FINANCE'], LOCK: ['APPROVED', 'LOCKED', 'FINANCE'], UNLOCK: ['LOCKED', 'APPROVED', 'SUPER'] };
          var f = flow[action]; if (!f) return fail('ไม่รู้จักคำสั่ง');
          if (r.status !== f[0]) return fail('ทำ ' + action + ' ได้เมื่อสถานะ ' + f[0] + ' (ตอนนี้ ' + r.status + ')');
          if (f[2] === 'SUPER' ? !auth.isSuperAdmin : !aceHubHas_(auth, f[2])) return fail('ต้องมีบทบาท ' + f[2]);
          if ((action === 'REOPEN' || action === 'UNLOCK') && !reason) return fail('กรุณาระบุเหตุผล');
          if (action === 'APPROVE' && r.data.reviewedBy === auth.name && !auth.isSuperAdmin) return fail('ผู้ส่งตรวจกับผู้อนุมัติต้องเป็นคนละคน');
          if (action === 'APPROVE' && !aceBonusCanView_(auth) && all.some(function(x) { return aceBonusIsLine_(x) && x.status === 'LINE' && x.data.periodId === r.id; })) return fail('งวดนี้มีรายการโบนัสที่บัญชีนี้ไม่มีสิทธิ์ดู ต้องให้ผู้ที่ดูโบนัสได้เป็นผู้อนุมัติ');
          if (action === 'REVIEW') r.data.reviewedBy = auth.name;
          if (action === 'APPROVE') r.data.approvedBy = auth.name;
          r.status = f[1];
          if (action === 'PUBLISH') {
            var targets = [];
            all.forEach(function(x) { if (x.module === 'payroll' && x.data.periodId === r.id && x.status === 'LINE' && !x.data.published) { x.data.published = true; x.rev++; aceHubWriteRecord_(x); targets.push(aceHubUserKey_('VJ', x.person)); } });
            r.data.publishedAt = aceHubNow_();
            notifyKeys = targets; notifyTitle = 'สลิปงวด ' + r.data.period + ' พร้อมให้ดูแล้ว'; // ไม่ใส่ยอดเงินในข้อความแจ้งเตือน
          }
        }
      } else if (r.module === 'recruitment') {
        if (!aceHubModuleAllowed_(auth, 'recruitment')) return fail('ไม่มีสิทธิ์');
        if (action !== 'STAGE') return fail('ไม่รู้จักคำสั่ง');
        var to = cleanStr_(payload.to).toUpperCase();
        if (ACE_HUB_CANDIDATE_STAGES_.indexOf(to) < 0) return fail('ขั้นตอนไม่ถูกต้อง');
        if ((to === 'HIRED' || to === 'REJECTED') && !reason) return fail('การตัดสินผลต้องระบุเหตุผล (ตัดสินโดยผู้รับผิดชอบ)');
        r.status = to;
      } else if (r.module === 'assets') {
        if (!aceHubModuleAllowed_(auth, 'assets')) return fail('ต้องมีบทบาท ASSET');
        if (action === 'ASSIGN') {
          if (r.status !== 'AVAILABLE') return fail('ทรัพย์สินไม่ว่าง (' + r.status + ')');
          var holder = aceReadRoster_().filter(function(x) { return normalizeMappingVjOwner_(x.stageName) === normalizeMappingVjOwner_(payload.person); })[0];
          if (!holder) return fail('ไม่พบชื่อผู้รับ');
          r.status = 'ASSIGNED'; r.person = holder.stageName; r.team = holder.team; r.data.assignedAt = aceHubNow_();
        } else if (action === 'RETURN') { if (r.status !== 'ASSIGNED') return fail('ยังไม่ได้ยืม'); r.status = 'AVAILABLE'; r.person = ''; r.data.condition = cleanStr_(payload.condition || r.data.condition).slice(0, 60); }
        else if (['MAINTENANCE', 'LOST', 'RETIRED', 'AVAILABLE'].indexOf(action) >= 0) { if (action !== 'AVAILABLE' && !reason) return fail('กรุณาระบุเหตุผล'); if (action === 'AVAILABLE' && r.status === 'ASSIGNED') return fail('ให้รับคืนก่อน'); r.status = action; if (action !== 'AVAILABLE') r.person = r.status === 'LOST' ? r.person : ''; }
        else if (action === 'COUNT') { r.data.lastCountAt = aceHubNow_(); r.data.lastCountBy = auth.name; }
        else return fail('ไม่รู้จักคำสั่ง');
      } else if (r.module === 'uniforms') {
        if (!aceHubModuleAllowed_(auth, 'uniforms')) return fail('ต้องมีบทบาท ASSET');
        var qty = Number(payload.qty || 1);
        if (!(qty > 0 && qty === Math.floor(qty))) return fail('จำนวนต้องเป็นจำนวนเต็มบวก');
        var avail = (r.data.stock || 0) - (r.data.out || 0);
        if (action === 'CHECKOUT') {
          if (qty > avail) return fail('สต็อกไม่พอ (ว่าง ' + avail + ')');
          var u = aceReadRoster_().filter(function(x) { return normalizeMappingVjOwner_(x.stageName) === normalizeMappingVjOwner_(payload.person); })[0];
          if (!u) return fail('ไม่พบชื่อผู้เบิก');
          r.data.out = (r.data.out || 0) + qty; r.data.holders = r.data.holders || {}; r.data.holders[u.stageName] = (r.data.holders[u.stageName] || 0) + qty;
          reason = (reason ? reason + ' · ' : '') + 'เบิก ' + qty + ' โดย ' + u.stageName;
        } else if (action === 'RETURN') {
          var h = r.data.holders || {}, name = Object.keys(h).filter(function(k) { return normalizeMappingVjOwner_(k) === normalizeMappingVjOwner_(payload.person); })[0];
          if (!name || h[name] < qty) return fail('คนนี้ไม่ได้ถือชุดจำนวนนี้');
          h[name] -= qty; if (!h[name]) delete h[name]; r.data.out -= qty;
          if (payload.lost) { r.data.stock -= qty; reason = (reason ? reason + ' · ' : '') + 'สูญหาย ' + qty + ' (' + name + ')'; } else reason = (reason ? reason + ' · ' : '') + 'คืน ' + qty + ' (' + name + ')';
        } else if (action === 'ADD_STOCK') { r.data.stock = (r.data.stock || 0) + qty; reason = (reason ? reason + ' · ' : '') + 'เพิ่มสต็อก ' + qty; }
        else if (action === 'REMOVE_STOCK') { if (qty > avail) return fail('ลดได้ไม่เกินจำนวนที่ว่าง (' + avail + ')'); if (!reason) return fail('กรุณาระบุเหตุผล (ซัก/ซ่อม/ชำรุด)'); r.data.stock -= qty; }
        else return fail('ไม่รู้จักคำสั่ง');
      } else if (r.module === 'budget') {
        if (!aceHubModuleAllowed_(auth, 'budget')) return fail('ต้องมีบทบาท FINANCE');
        if (action === 'CLOSE') { if (!reason) return fail('กรุณาระบุเหตุผล'); r.status = 'CLOSED'; } else return fail('ไม่รู้จักคำสั่ง');
      } else return fail('ไม่รู้จักโมดูล');
      r.rev++; r.updatedBy = auth.name; r.updatedAt = aceHubNow_();
      aceHubWriteRecord_(r);
      aceHubLogAction_(r, auth.name, action, from, r.status, reason);
      if (notifyKeys.length) aceHubNotify_(notifyKeys.filter(function(k) { return k !== auth.userKey; }), r.module.toUpperCase() + '_' + action, notifyTitle, r.id);
      writeLog_(auth.type, auth.name, 'HUB_' + action, r.module + ' ' + r.id + ' ' + from + ' → ' + r.status, ipAddress, deviceInfo);
      return { success: true, record: aceHubView_(auth, r, all) };
    });
  });
}

/** RPC: นำเข้ารายการเงินเดือนแบบวาง CSV: ชื่อ,หมวด,จำนวนเงิน(บาท),หมายเหตุ · ข้ามแถวซ้ำ (idempotent) */
function importHubPayLines(periodId, csvText, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('นำเข้ารายการเงินเดือน', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (!aceHubModuleAllowed_(auth, 'payroll')) return { success: false, message: 'ไม่มีสิทธิ์' };
    var lines = String(csvText || '').split(/\r?\n/).map(function(l) { return l.trim(); }).filter(String).slice(0, 2000);
    if (!lines.length) return { success: false, message: 'ไม่มีข้อมูล' };
    return aceHubWithLock_(function() {
      var all = aceHubReadRecords_(true);
      var period = all.filter(function(x) { return x.id === cleanStr_(periodId) && x.kind === 'PERIOD'; })[0];
      if (!period) return { success: false, message: 'ไม่พบงวด' };
      if (period.status !== 'OPEN') return { success: false, message: 'งวดนี้ไม่ได้เปิดแก้ไข' };
      var roster = {}; aceReadRoster_().forEach(function(p) { roster[normalizeMappingVjOwner_(p.stageName)] = p; });
      var seen = {};
      all.forEach(function(x) { if (x.module === 'payroll' && x.data.periodId === period.id && x.status === 'LINE') seen[[normalizeMappingVjOwner_(x.person), x.kind, x.amountMinor, cleanStr_(x.title)].join('|')] = 1; });
      var added = 0, skipped = [], now = aceHubNow_(), bonusBlock = aceBonusWriteBlock_(auth);
      lines.forEach(function(line, i) {
        var cols = line.split(/\t|,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(function(c) { return c.replace(/^"|"$/g, '').trim(); });
        if (i === 0 && /ชื่อ|name/i.test(cols[0]) && /หมวด|categ/i.test(cols[1] || '')) return;
        var p = roster[normalizeMappingVjOwner_(cols[0])];
        var kind = cleanStr_(cols[1]).toUpperCase();
        var amt = aceHubParseMoney_(cols[2]);
        if (!p) { skipped.push('แถว ' + (i + 1) + ': ไม่พบชื่อ'); return; }
        if (ACE_HUB_PAY_CATEGORIES_.indexOf(kind) < 0) { skipped.push('แถว ' + (i + 1) + ': หมวดไม่ถูกต้อง'); return; }
        if (kind === ACE_BONUS_KIND_ && bonusBlock) { skipped.push('แถว ' + (i + 1) + ': ' + bonusBlock); return; }
        if (amt === null) { skipped.push('แถว ' + (i + 1) + ': จำนวนเงินไม่ถูกต้อง'); return; }
        if (kind === 'DEDUCTION') amt = -Math.abs(amt);
        var title = cleanStr_(cols[3]).slice(0, 160) || kind;
        var key = [normalizeMappingVjOwner_(p.stageName), kind, amt, title].join('|');
        if (seen[key]) { skipped.push('แถว ' + (i + 1) + ': ซ้ำ'); return; }
        seen[key] = 1;
        var r = { id: aceHubId_('PL'), module: 'payroll', kind: kind, status: 'LINE', title: title, person: p.stageName, team: p.team, amountMinor: amt, data: { periodId: period.id, source: 'IMPORT' }, step: 0, rev: 1, createdBy: auth.userKey, createdAt: now, updatedBy: auth.name, updatedAt: now };
        aceHubWriteRecord_(r);
        added++;
      });
      aceHubLogAction_(period, auth.name, 'IMPORT', period.status, period.status, 'นำเข้า ' + added + ' รายการ · ข้าม ' + skipped.length);
      return { success: true, added: added, skipped: skipped.slice(0, 50), message: 'นำเข้า ' + added + ' รายการ' + (skipped.length ? ' · ข้าม ' + skipped.length : '') };
    });
  });
}

// ---------------------------------------------------------------- notifications RPC
function aceHubUnread_(userKey) {
  var sheet = aceHubSheet_(ACE_HUB_NOTIFY_SHEET_, ACE_HUB_NOTIFY_HEADERS_, false);
  if (!sheet) return [];
  return getCachedSheetValues_(sheet, 'ace_hub_notify', ACE_HUB_NOTIFY_HEADERS_.length, 60).slice(1).map(function(r, i) { return { row: i + 2, id: cleanStr_(r[0]), user: cleanStr_(r[1]), type: cleanStr_(r[2]), title: cleanStr_(r[3]), recordId: cleanStr_(r[4]), read: !!cleanStr_(r[5]), at: aceHubText_(r[6]) }; })
    .filter(function(n) { return n.user === userKey && !n.read; });
}
function getHubNotifications(sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดการแจ้งเตือน', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var sheet = aceHubSheet_(ACE_HUB_NOTIFY_SHEET_, ACE_HUB_NOTIFY_HEADERS_, false);
    if (!sheet) return { success: true, items: [], unread: 0 };
    var items = getCachedSheetValues_(sheet, 'ace_hub_notify', ACE_HUB_NOTIFY_HEADERS_.length, 60).slice(1)
      .filter(function(r) { return cleanStr_(r[1]) === auth.userKey; })
      .map(function(r) { return { id: cleanStr_(r[0]), type: cleanStr_(r[2]), title: cleanStr_(r[3]), recordId: cleanStr_(r[4]), read: !!cleanStr_(r[5]), at: aceHubText_(r[6]) }; })
      .reverse().slice(0, 100);
    return { success: true, items: items, unread: items.filter(function(n) { return !n.read; }).length };
  });
}
function markHubNotificationsRead(ids, sessionToken, ipAddress) {
  return aceSafeEndpoint_('อ่านการแจ้งเตือน', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var want = (Array.isArray(ids) ? ids : []).map(cleanStr_);
    return aceHubWithLock_(function() {
      var sheet = aceHubSheet_(ACE_HUB_NOTIFY_SHEET_, ACE_HUB_NOTIFY_HEADERS_, false);
      if (!sheet || sheet.getLastRow() < 2) return { success: true, marked: 0 };
      var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, ACE_HUB_NOTIFY_HEADERS_.length).getValues(), marked = 0, now = aceHubNow_();
      values.forEach(function(r, i) {
        if (cleanStr_(r[1]) !== auth.userKey || cleanStr_(r[5])) return;
        if (want.length && want.indexOf(cleanStr_(r[0])) < 0) return;
        sheet.getRange(i + 2, 6).setValue(now); marked++;
      });
      return { success: true, marked: marked };
    });
  });
}

// ---------------------------------------------------------------- roles RPC (Super Admin)
function getHubRoles(sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดบทบาท', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (!auth.isSuperAdmin) return { success: false, message: 'เฉพาะ Super Admin' };
    var roles = aceHubReadRoles_();
    var ctx = getAdminSecurityContext_('');
    var admins = (ctx.admins || []).map(function(a) { return typeof a === 'string' ? a : (a && (a.name || a.adminName)) || ''; }).filter(String);
    return { success: true, roleList: ACE_HUB_ROLE_LIST_, admins: admins.map(function(n) { return { name: n, roles: roles[normalizeMappingVjOwner_(n)] || [] }; }) };
  });
}
function setHubRoles(adminName, roles, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บันทึกบทบาท', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (!auth.isSuperAdmin) return { success: false, message: 'เฉพาะ Super Admin' };
    var key = normalizeMappingVjOwner_(adminName);
    if (!key) return { success: false, message: 'ระบุชื่อแอดมิน' };
    var clean = (Array.isArray(roles) ? roles : []).map(function(r) { return cleanStr_(r).toUpperCase(); }).filter(function(r, i, a) { return ACE_HUB_ROLE_LIST_.indexOf(r) >= 0 && a.indexOf(r) === i; });
    var all = aceHubReadRoles_();
    var before = (all[key] || []).join(',');
    if (clean.length) all[key] = clean; else delete all[key];
    aceScriptProps_().setProperty(ACE_HUB_ROLES_PROPERTY_, JSON.stringify(all));
    writeLog_('ADMIN', auth.name, 'HUB_ROLES', cleanStr_(adminName) + ': [' + before + '] → [' + clean.join(',') + ']', ipAddress, deviceInfo);
    return { success: true, roles: clean };
  });
}

// ---------------------------------------------------------------- Phase 6: hub health
function getHubHealth(sessionToken, ipAddress) {
  return aceSafeEndpoint_('สถานะ Operations Hub', function() {
    var auth = aceHubAuth_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (auth.type !== 'ADMIN') return { success: false, message: 'เฉพาะแอดมิน' };
    var all = aceHubReadRecords_(false), today = aceHubNow_().slice(0, 10);
    var byModule = {};
    all.forEach(function(r) { var m = byModule[r.module] || (byModule[r.module] = { total: 0, status: {} }); m.total++; m.status[r.status] = (m.status[r.status] || 0) + 1; });
    var stale = all.filter(function(r) { return r.module === 'requests' && ACE_HUB_REQ_OPEN_[r.status] && r.updatedAt.slice(0, 10) <= aceAddDays_(today, -3); }).map(function(r) { return { id: r.id, title: r.title, team: r.team, status: r.status, since: r.updatedAt, waitingFor: (r.data.steps || [])[r.step] || '' }; });
    var budgets = aceHubBudgetUsage_(all);
    var lowBudget = Object.keys(budgets).map(function(k) { return budgets[k]; }).filter(function(b) { return b.amountMinor > 0 && b.remainingMinor / b.amountMinor < 0.1; });
    var lowStock = all.filter(function(r) { return r.module === 'uniforms' && r.status === 'ACTIVE' && (r.data.stock || 0) - (r.data.out || 0) <= 0; }).map(function(r) { return { id: r.id, title: r.title, size: r.data.size }; });
    var expiredCandidates = all.filter(function(r) { return r.module === 'recruitment' && r.data.retentionUntil && r.data.retentionUntil < today; }).length;
    var sheetRows = {};
    [ACE_HUB_RECORD_SHEET_, ACE_HUB_ACTION_SHEET_, ACE_HUB_NOTIFY_SHEET_, 'ACE_Live_Queue'].forEach(function(n) { var s = aceSheetByName_(SpreadsheetApp.getActiveSpreadsheet(), n); sheetRows[n] = s ? Math.max(0, s.getLastRow() - 1) : null; });
    var flags = { smartKpi: aceSmartKpiReadFlag_().enabled };
    return { success: true, byModule: byModule, staleRequests: stale.slice(0, 50), lowBudget: lowBudget, lowStock: lowStock, expiredCandidates: expiredCandidates, sheetRows: sheetRows, flags: flags, workflowVersion: ACE_HUB_WORKFLOW_VERSION_, checkedAt: aceHubNow_() };
  });
}
