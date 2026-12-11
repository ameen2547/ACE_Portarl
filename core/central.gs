/**
 * ACE CENTRAL — shared core for every merged ACE system.
 *
 * - One spreadsheet registry (aceCentralSheetId_ / aceCentralOpen_) so modules
 *   never hard-code workbook IDs. Each ID can be overridden with the Script
 *   Property ACE_SHEET_<KEY> (for example ACE_SHEET_TRACKING) without a code change.
 * - One module registry (ACE_CENTRAL_MODULES_) that drives the sidebar and the
 *   doGet router (?module=<id>&page=<page>).
 * - One login: module pages reuse the Content Portal session ("ace_session" in
 *   browser storage) and validate it with aceCentralValidateSession().
 *
 * Function names in this file start with aceCentral so they cannot collide
 * with functions from the systems being merged (all .gs files share one
 * global scope in Apps Script).
 */

var ACE_CENTRAL_SHEET_DEFAULTS_ = {
  // Workbook bound to this Apps Script project (Admins, Admin_Permissions, Logs, ...).
  portal: '',
  // ACE Tracking / Live MC workbook: vj mc all, Team Data, KPI_Targets, Team_Status, Acount Sound.
  tracking: '1V1RN0Vk9j_cSNVjenbidmY22x8V5SyXGSVvylW0yGic',
  // TikTok User Mapping workbook: User_Mapping, Gift_Details, Game_Rounds, Game_Sessions.
  userMapping: '12Y62ZJ1iGAYl55u3hcp26PATNAadHf0Kf0bRdFxFl9Y',
  // Attendance workbook: Attendance_Logs, Shift_Settings.
  attendance: '1xiQFVwPXFG9wK91vh78DYj3gaeSvJBSGmg90adatfDc'
};

function aceCentralSheetPropertyName_(key) {
  return 'ACE_SHEET_' + String(key || '').replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
}

function aceCentralSheetId_(key) {
  if (!Object.prototype.hasOwnProperty.call(ACE_CENTRAL_SHEET_DEFAULTS_, key)) {
    throw new Error('ACE CENTRAL: unknown spreadsheet key "' + key + '"');
  }
  var override = '';
  try {
    override = String(PropertiesService.getScriptProperties().getProperty(aceCentralSheetPropertyName_(key)) || '').trim();
  } catch (ignore) {}
  return override || ACE_CENTRAL_SHEET_DEFAULTS_[key];
}

function aceCentralOpen_(key) {
  var id = aceCentralSheetId_(key);
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

/**
 * status: 'ready' = live for everyone with permission;
 *         'beta' = migrated module page, Super Admin only while it is tested on /dev;
 *         'planned' = not migrated yet, Super Admin only (placeholder page).
 * viewKey: Admin_Permissions VIEW key. null = always available to logged-in users.
 * audience: session types (ADMIN / VJ) that may open the module.
 * source: original repository, kept for traceability during migration.
 * pages: files in modules/<id>/ that ?page= may open (first = default); pageAliases: old ?page= names.
 */
var ACE_CENTRAL_MODULES_ = [
  { id: 'content', title: 'ACE Content', subtitle: 'KPI, User Mapping, ประกาศ, เวลาเข้างาน', icon: '🏠', status: 'ready', viewKey: null, audience: ['ADMIN', 'VJ'], source: 'ACE_Portarl' },
  { id: 'tiktok', title: 'TikTok User Management', subtitle: 'นำเข้า/คัดกรอง User TikTok และรายงานเกม MCA', icon: '🎵', status: 'beta', viewKey: 'modTiktok', audience: ['ADMIN'], source: 'tiktok-user-management', pages: ['index'] },
  { id: 'attendance', title: 'ACE Attendance', subtitle: 'นำเข้าสแกนนิ้ว, OT, กะงาน, รายงานเข้างาน', icon: '⏱️', status: 'beta', viewKey: 'modAttendance', audience: ['ADMIN', 'VJ'], source: 'ACE-ATD_PORTRAL', pages: ['index'] },
  { id: 'live', title: 'ACE LIVE MC', subtitle: 'MC บันทึกยอด Diamond รายวันตามทีม', icon: '💎', status: 'beta', viewKey: 'modLive', audience: ['ADMIN'], source: 'ace-live-tracking-mc', pages: ['index'] },
  { id: 'tracking', title: 'ACE Tracking', subtitle: 'Dashboard, TV, รายสัปดาห์, Bonus, MC, KPI', icon: '📊', status: 'beta', viewKey: 'modTracking', audience: ['ADMIN'], source: 'ace-tracking-system',
    pages: ['moshi', 'view_data', 'weekly_tab', 'daily_summary', 'VJ_Bonus', 'MC_W', 'kpi_vj_data', 'KPI_data'],
    pageAliases: { tv: 'view_data', viewdata: 'view_data', weekly: 'weekly_tab', vj_bonus: 'VJ_Bonus', vjbonus: 'VJ_Bonus', mc_w: 'MC_W', kpi_vj: 'kpi_vj_data', M: 'kpi_vj_data', kpi_data: 'KPI_data', kpi: 'KPI_data' } }
];

function aceCentralFindModule_(moduleId) {
  var id = String(moduleId || '').trim();
  for (var i = 0; i < ACE_CENTRAL_MODULES_.length; i++) {
    if (ACE_CENTRAL_MODULES_[i].id === id) return ACE_CENTRAL_MODULES_[i];
  }
  return null;
}

/** Decide whether a validated session may open a module. Pure; covered by tests. */
function aceCentralCanOpenModule_(module, session, isSuperAdmin, policy) {
  if (!module || !session) return false;
  if (module.audience.indexOf(String(session.userType || '').toUpperCase()) < 0) return false;
  if (isSuperAdmin) return true;
  if (module.status !== 'ready') return false;
  if (!module.viewKey) return true;
  return !policy || !policy.custom || (policy.allowedViews || []).indexOf(module.viewKey) >= 0;
}

function aceCentralAccessContext_(sessionToken, ipAddress) {
  var auth = requireSession_(sessionToken, null, ipAddress);
  if (!auth.success) return auth;
  var session = auth.session;
  var isSuperAdmin = false, policy = null, role = session.userType;
  if (session.userType === 'ADMIN') {
    var context = getAdminSecurityContext_(session.userName);
    isSuperAdmin = context.role === 'SUPER_ADMIN';
    role = context.role || 'ADMIN';
    if (!isSuperAdmin) policy = readAdminPermissionPolicy_(session.userName);
  }
  return { success: true, session: session, isSuperAdmin: isSuperAdmin, policy: policy, role: role };
}

function aceCentralPublicModule_(module) {
  return { id: module.id, title: module.title, subtitle: module.subtitle, icon: module.icon, status: module.status };
}

/** Modules the current user may open, for the sidebar. */
function getAceCentralModules(sessionToken, ipAddress) {
  var access = aceCentralAccessContext_(sessionToken, ipAddress);
  if (!access.success) return access;
  var modules = ACE_CENTRAL_MODULES_.filter(function(module) {
    return aceCentralCanOpenModule_(module, access.session, access.isSuperAdmin, access.policy);
  }).map(aceCentralPublicModule_);
  var appUrl = '';
  try { appUrl = ScriptApp.getService().getUrl() || ''; } catch (ignore) {}
  return { success: true, modules: modules, appUrl: appUrl };
}

/**
 * Called by every module page on load and by module server functions before
 * reading data: confirms the shared login and the user's right to the module.
 */
function aceCentralValidateSession(sessionToken, moduleId, ipAddress) {
  var module = aceCentralFindModule_(moduleId);
  if (!module) return { success: false, message: 'ไม่พบระบบที่ร้องขอ' };
  var access = aceCentralAccessContext_(sessionToken, ipAddress);
  if (!access.success) return access;
  if (!aceCentralCanOpenModule_(module, access.session, access.isSuperAdmin, access.policy)) {
    return { success: false, code: 'FORBIDDEN', message: 'บัญชีนี้ไม่มีสิทธิ์เข้าใช้ ' + module.title };
  }
  return {
    success: true,
    module: aceCentralPublicModule_(module),
    user: { name: access.session.userName, type: access.session.userType, role: access.role, team: access.session.team || '' }
  };
}

/** Server-side guard for module endpoints: returns null when allowed, else an error result. */
function aceCentralRequireModule_(sessionToken, moduleId, ipAddress) {
  var result = aceCentralValidateSession(sessionToken, moduleId, ipAddress);
  return result.success ? null : result;
}

/** doGet router for ?module=<id>. Pages of ready modules live in modules/<id>/. */
function aceCentralRenderModule_(e) {
  var params = (e && e.parameter) || {};
  var module = aceCentralFindModule_(params.module);
  var template;
  if (module && (module.status === 'ready' || module.status === 'beta') && module.id !== 'content') {
    template = HtmlService.createTemplateFromFile('modules/' + module.id + '/' + aceCentralResolvePage_(module, params.page));
  } else {
    template = HtmlService.createTemplateFromFile('core/module_placeholder');
  }
  template.moduleId = module ? module.id : '';
  template.moduleTitle = module ? module.title : 'ไม่พบระบบ';
  template.moduleSubtitle = module ? module.subtitle : '';
  template.moduleIcon = module ? module.icon : '❔';
  try { template.appUrl = ScriptApp.getService().getUrl() || ''; } catch (ignore) { template.appUrl = ''; }
  return template.evaluate()
    .setTitle('ACE CENTRAL - ' + (module ? module.title : 'ไม่พบระบบ'))
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0');
}

/** Map ?page= (including old aliases) to an allowed page file of the module. */
function aceCentralResolvePage_(module, requested) {
  var pages = module.pages || ['index'];
  var page = String(requested || '').trim();
  if (module.pageAliases && Object.prototype.hasOwnProperty.call(module.pageAliases, page)) page = module.pageAliases[page];
  return pages.indexOf(page) >= 0 ? page : pages[0];
}

/** Shared client snippet for module pages: <?!= aceCentralInclude_('core/module_auth') ?> */
function aceCentralInclude_(fileName) {
  return HtmlService.createHtmlOutputFromFile(fileName).getContent();
}
