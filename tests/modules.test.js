const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const projectRoot = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(projectRoot, file), 'utf8');
const moduleIds = fs.readdirSync(path.join(projectRoot, 'modules'));
const allGs = ['code.gs', 'core/central.gs'].concat(moduleIds.map(id => `modules/${id}/${id}.gs`));

test('no top-level name is declared twice across all .gs files (shared Apps Script scope)', () => {
  const seen = new Map();
  allGs.forEach(file => {
    const names = [...read(file).matchAll(/^(?:function ([A-Za-z0-9_$]+)\(|(?:var|const|let) ([A-Za-z0-9_$]+)\s*=)/gm)].map(m => m[1] || m[2]);
    names.forEach(name => {
      assert.ok(!seen.has(name) || seen.get(name) === file, `${name} declared in ${seen.get(name)} and ${file}`);
      seen.set(name, file);
    });
  });
});

moduleIds.forEach(id => {
  test(`module ${id}: dispatcher requires the shared login and a whitelisted method`, () => {
    const context = { console, PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) } };
    context.globalThis = context;
    vm.createContext(context);
    vm.runInContext(read('core/central.gs') + '\n;\n' + read(`modules/${id}/${id}.gs`), context);
    context.requireSession_ = token => token === 'good'
      ? { success: true, session: { userType: 'ADMIN', userName: 'boss' } }
      : { success: false, message: 'เซสชันหมดอายุ' };
    context.getAdminSecurityContext_ = () => ({ role: 'SUPER_ADMIN' });
    context.readAdminPermissionPolicy_ = () => ({ custom: false, allowedViews: [] });
    const call = context[id + 'Call'];
    assert.equal(typeof call, 'function', `${id}Call missing`);
    assert.equal(call('bad', 'anything', []).__aceCentralError, true);
    assert.equal(call('good', 'doGet', []).code, 'NOT_FOUND');
    const apiFn = read(`modules/${id}/${id}.gs`).match(/^function ([A-Za-z0-9_]+PublicApi_)\(/m)[1];
    const api = context[apiFn]();
    Object.keys(api).forEach(name => assert.equal(typeof context[api[name]], 'function', `${id}: ${name} -> ${api[name]} missing`));
  });

  test(`module ${id}: pages use the ACE CENTRAL login and bridge`, () => {
    const registry = vm.runInNewContext(read('core/central.gs') + '\n;ACE_CENTRAL_MODULES_', { PropertiesService: {} });
    const module = registry.find(m => m.id === id);
    assert.ok(module, `${id} missing from ACE_CENTRAL_MODULES_`);
    const source = read(`modules/${id}/${id}.gs`);
    assert.ok(!/openById\(['"]|["'](?=[A-Za-z0-9_-]*[A-Za-z0-9])(?=[^'"]*\d)[A-Za-z0-9_-]{40,}["']|^function doGet\(/m.test(source), 'no hard-coded spreadsheet IDs or doGet');
    (module.pages || ['index']).forEach(pageName => {
      const page = read(`modules/${id}/${pageName}.html`);
      assert.ok(page.includes("aceCentralInclude_('core/module_auth')"), `${pageName}: module_auth include missing`);
      assert.ok(page.includes(`.${id}Call(`), `${pageName}: bridge to ${id}Call missing`);
    });
  });
});

test('live module injects the session user into KPI writes', () => {
  const context = { console, PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) } };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read('core/central.gs') + '\n;\n' + read('modules/live/live.gs'), context);
  context.requireSession_ = () => ({ success: true, session: { userType: 'ADMIN', userName: 'staff' } });
  context.getAdminSecurityContext_ = () => ({ role: 'ADMIN' });
  context.readAdminPermissionPolicy_ = () => ({ custom: false, allowedViews: [] });
  context.ACE_CENTRAL_MODULES_.forEach(m => { if (m.id === 'live') m.status = 'ready'; });
  const seen = [];
  context.liveSaveBulkKPITargets_ = arr => { seen.push(arr); return { success: true }; };
  context.liveDeleteKPITarget_ = (row, role) => { seen.push([row, role]); return { success: true }; };
  context.liveCall('t', 'saveBulkKPITargets', [[{ vjName: 'a', updatedBy: 'spoof' }, { vjName: 'b' }]]);
  assert.deepEqual(JSON.parse(JSON.stringify(seen[0])), [{ vjName: 'a', updatedBy: 'staff' }, { vjName: 'b', updatedBy: 'staff' }]);
  context.liveCall('t', 'deleteKPITarget', [5]);
  assert.equal(seen[1][1], 'ADMIN');
});

test('attendance module maps ACE CENTRAL users to Work Attendance sessions', () => {
  const context = { console, PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) } };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read('core/central.gs') + '\n;\n' + read('modules/attendance/attendance.gs'), context);
  const sessions = { sa: { userType: 'ADMIN', userName: 'boss' }, vj: { userType: 'VJ', userName: 'Mint', team: 'T1' } };
  context.requireSession_ = token => sessions[token] ? { success: true, session: sessions[token] } : { success: false, message: 'x' };
  context.getAdminSecurityContext_ = name => ({ role: name === 'boss' ? 'SUPER_ADMIN' : 'ADMIN' });
  context.readAdminPermissionPolicy_ = () => ({ custom: false, allowedViews: [] });
  context.ACE_CENTRAL_MODULES_.forEach(m => { if (m.id === 'attendance') m.status = 'ready'; });
  const roster = [['NAME', 'STGE NAME', 'TEAM', 'ROLE', 'STATUS', 'EMPLOYMENT_STATUS'], ['Real Name', 'Mint', 'T1', 'VJ', 'Active', 'Active']];
  context.atdGetDatabase_ = () => ({ getSheetByName: () => ({ getDataRange: () => ({ getValues: () => roster }) }) });
  context.atdGetTeamShiftConfig_ = () => ({ workStart: '09:00:00' });
  let seenSession = null;
  context.atdGetOvertimeLogs_ = () => { seenSession = context.atdIsAuthorizedUser_({}, 'Admin'); return { success: true }; };

  const admin = context.attendanceCall('sa', 'getCentralUser', []);
  assert.equal(admin.user.userType, 'Admin');
  assert.equal(admin.user.role, 'Super Admin');
  context.attendanceCall('sa', 'getOvertimeLogs', ['2026-12', {}]);
  assert.equal(seenSession.username, 'boss');

  const vj = context.attendanceCall('vj', 'getCentralUser', []);
  assert.equal(vj.user.userType, 'Employee');
  assert.equal(vj.user.stgeName, 'Mint');
  assert.equal(vj.user.workStart, '09:00:00');
  seenSession = 'unset';
  context.attendanceCall('vj', 'getOvertimeLogs', ['2026-12', {}]);
  assert.equal(seenSession, null, 'employees must not pass admin checks');

  roster[1][5] = 'Resigned';
  assert.equal(context.attendanceCall('vj', 'getCentralUser', []).code, 'NO_PROFILE');
});

test('tracking module maps the ACE CENTRAL login to its admin session and hides trigger helpers', () => {
  const context = { console, PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) } };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read('core/central.gs') + '\n;\n' + read('modules/tracking/tracking.gs'), context);
  context.requireSession_ = () => ({ success: true, session: { userType: 'ADMIN', userName: 'Staff One' } });
  context.getAdminSecurityContext_ = () => ({ role: 'ADMIN' });
  context.readAdminPermissionPolicy_ = () => ({ custom: false, allowedViews: [] });
  context.ACE_CENTRAL_MODULES_.forEach(m => { if (m.id === 'tracking') m.status = 'ready'; });
  const api = context.trkPublicApi_();
  ['autoResetDailyData', 'setupDailyResetTrigger', 'showVJBonusModal', 'verifyAdminAccess', 'doPost'].forEach(name => assert.ok(!(name in api), name + ' must not be exposed'));
  assert.deepEqual(JSON.parse(JSON.stringify(context.trackingCall('t', 'validateAdminSession', ['ignored']))), { success: true, displayName: 'Staff One', role: 'ADMIN' });
  // Super Admin-only functions keep their original role checks.
  assert.deepEqual(Array.from(context.trackingCall('t', 'getSystemLogs', ['ignored'])), []);
});
