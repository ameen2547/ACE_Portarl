const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const projectRoot = path.resolve(__dirname, '..');
const centralSource = fs.readFileSync(path.join(projectRoot, 'core', 'central.gs'), 'utf8');
const codeSource = fs.readFileSync(path.join(projectRoot, 'code.gs'), 'utf8');
const indexSource = fs.readFileSync(path.join(projectRoot, 'index.html'), 'utf8');

function loadCentral(options) {
  const opts = options || {};
  const properties = new Map(Object.entries(opts.properties || {}));
  const opened = [];
  const templates = [];
  const context = {
    console,
    PropertiesService: { getScriptProperties: () => ({ getProperty: key => properties.has(key) ? properties.get(key) : null }) },
    SpreadsheetApp: {
      openById: id => { opened.push(id); return { id }; },
      getActiveSpreadsheet: () => { opened.push('ACTIVE'); return { id: 'ACTIVE' }; }
    },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TEST/exec' }) },
    HtmlService: {
      createTemplateFromFile: name => {
        const template = { name, evaluate: () => ({ setTitle: title => ({ addMetaTag: () => ({ name, title, template }) }) }) };
        templates.push(template);
        return template;
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(centralSource, context, { filename: 'core/central.gs' });
  const sessions = opts.sessions || {};
  context.requireSession_ = token => sessions[token]
    ? { success: true, session: sessions[token] }
    : { success: false, message: 'เซสชันหมดอายุหรือไม่มีสิทธิ์ กรุณาเข้าสู่ระบบใหม่' };
  context.getAdminSecurityContext_ = name => ({ role: (opts.superAdmins || []).includes(name) ? 'SUPER_ADMIN' : 'ADMIN' });
  context.readAdminPermissionPolicy_ = name => (opts.policies || {})[name] || { custom: false, allowedViews: [] };
  return { context, opened, templates };
}

test('spreadsheet registry uses defaults and Script Property overrides', () => {
  const { context, opened } = loadCentral({ properties: { ACE_SHEET_USER_MAPPING: 'override-b' } });
  assert.equal(context.aceCentralSheetId_('tracking'), '1V1RN0Vk9j_cSNVjenbidmY22x8V5SyXGSVvylW0yGic');
  assert.equal(context.aceCentralSheetId_('userMapping'), 'override-b');
  assert.equal(context.aceCentralSheetPropertyName_('userMapping'), 'ACE_SHEET_USER_MAPPING');
  context.aceCentralOpen_('portal');
  context.aceCentralOpen_('attendance');
  assert.deepEqual(opened, ['ACTIVE', '1xiQFVwPXFG9wK91vh78DYj3gaeSvJBSGmg90adatfDc']);
  assert.throws(() => context.aceCentralSheetId_('nope'), /unknown spreadsheet key/);
});

test('modules that are not ready are visible to Super Admin only', () => {
  const { context } = loadCentral({
    sessions: {
      super: { userType: 'ADMIN', userName: 'boss' },
      admin: { userType: 'ADMIN', userName: 'staff' },
      vj: { userType: 'VJ', userName: 'vj1' }
    },
    superAdmins: ['boss']
  });
  const ids = token => Array.from(context.getAceCentralModules(token, '').modules, m => m.id);
  assert.deepEqual(ids('super'), ['content', 'tiktok', 'attendance', 'live', 'tracking']);
  assert.deepEqual(ids('admin'), ['content']);
  assert.deepEqual(ids('vj'), ['content']);
  assert.equal(context.getAceCentralModules('expired', '').success, false);
  assert.equal(context.getAceCentralModules('super', '').appUrl, 'https://script.google.com/macros/s/TEST/exec');
});

test('ready modules respect custom Admin_Permissions views', () => {
  const { context } = loadCentral({
    sessions: { a: { userType: 'ADMIN', userName: 'a' }, b: { userType: 'ADMIN', userName: 'b' }, c: { userType: 'ADMIN', userName: 'c' } },
    policies: { a: { custom: true, allowedViews: ['modTracking'] }, b: { custom: true, allowedViews: ['overall'] } }
  });
  context.ACE_CENTRAL_MODULES_.forEach(m => { if (m.id === 'tracking') m.status = 'ready'; });
  assert.equal(context.aceCentralValidateSession('a', 'tracking', '').success, true);
  assert.equal(context.aceCentralValidateSession('b', 'tracking', '').code, 'FORBIDDEN');
  // Admins without custom rules keep legacy "all views" access.
  assert.equal(context.aceCentralValidateSession('c', 'tracking', '').success, true);
  assert.equal(context.aceCentralValidateSession('a', 'missing', '').success, false);
  assert.equal(context.aceCentralRequireModule_('a', 'tracking', ''), null);
});

test('router serves placeholder for planned modules and module pages for ready/beta ones', () => {
  const { context, templates } = loadCentral();
  const planned = context.ACE_CENTRAL_MODULES_.find(m => m.id === 'attendance');
  planned.status = 'planned';
  context.aceCentralRenderModule_({ parameter: { module: planned.id } });
  assert.equal(templates[0].name, 'core/module_placeholder');
  assert.equal(templates[0].moduleId, planned.id);
  context.aceCentralRenderModule_({ parameter: { module: 'tiktok' } });
  assert.equal(templates[1].name, 'modules/tiktok/index');
  context.aceCentralRenderModule_({ parameter: { module: 'live', page: '../x<script>' } });
  assert.equal(templates[2].name, 'modules/live/index');
  context.aceCentralRenderModule_({ parameter: { module: 'unknown' } });
  assert.equal(templates[3].name, 'core/module_placeholder');
  assert.equal(templates[3].moduleId, '');
  context.aceCentralRenderModule_({ parameter: { module: 'tracking', page: 'tv' } });
  assert.equal(templates[4].name, 'modules/tracking/view_data');
  context.aceCentralRenderModule_({ parameter: { module: 'tracking', page: 'auth_gate' } });
  assert.equal(templates[5].name, 'modules/tracking/moshi');
});

test('module view keys are registered in backend permissions and frontend labels', () => {
  const { context } = loadCentral();
  const keys = context.ACE_CENTRAL_MODULES_.map(m => m.viewKey).filter(Boolean);
  const viewKeysLine = codeSource.match(/var ACE_ADMIN_VIEW_KEYS_ = \[[^\]]*\]/)[0];
  keys.forEach(key => {
    assert.ok(viewKeysLine.includes("'" + key + "'"), key + ' missing in ACE_ADMIN_VIEW_KEYS_');
    assert.ok(indexSource.includes(key + ":'"), key + ' missing in adminPermissionViewLabels');
  });
  assert.ok(!/SpreadsheetApp\.openById\('/.test(codeSource), 'code.gs should not hard-code spreadsheet IDs');
});
