const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const projectRoot = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(projectRoot, file), 'utf8');

function loadModule() {
  const calls = [];
  const context = { console, PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) } };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read('core/central.gs') + '\n;\n' + read('modules/tiktok/tiktok.gs'), context);
  context.requireSession_ = token => token === 'good'
    ? { success: true, session: { userType: 'ADMIN', userName: 'boss' } }
    : { success: false, message: 'เซสชันหมดอายุ' };
  context.getAdminSecurityContext_ = () => ({ role: 'SUPER_ADMIN' });
  context.readAdminPermissionPolicy_ = () => ({ custom: false, allowedViews: [] });
  context.tkDeleteUser_ = function() { calls.push(Array.from(arguments)); return { success: true }; };
  context.tkLogClientEvent_ = function() { calls.push(Array.from(arguments)); return { success: true }; };
  return { context, calls };
}

test('tiktokCall rejects calls without a valid ACE CENTRAL session', () => {
  const { context, calls } = loadModule();
  const res = context.tiktokCall('bad', 'deleteUser', ['id', 'vj']);
  assert.equal(res.__aceCentralError, true);
  assert.equal(calls.length, 0);
});

test('tiktokCall only exposes whitelisted functions', () => {
  const { context } = loadModule();
  assert.equal(context.tiktokCall('good', 'tkGetSpreadsheet_', []).code, 'NOT_FOUND');
  assert.equal(context.tiktokCall('good', 'checkLogin', ['admin', 'x']).code, 'NOT_FOUND');
});

test('tiktokCall replaces the acting user with the session user', () => {
  const { context, calls } = loadModule();
  context.tiktokCall('good', 'deleteUser', ['id1', 'vjA', { displayName: 'spoof', role: 'SUPER_ADMIN' }, { ip: '1.1.1.1' }]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ['id1', 'vjA', { username: 'boss', displayName: 'boss', role: 'SUPER_ADMIN' }, { ip: '1.1.1.1' }]);
  context.tiktokCall('good', 'logClientEvent', ['GUEST', 'spoof', 'LOGOUT', 'x', {}]);
  assert.equal(calls[1][0], 'SUPER_ADMIN');
  assert.equal(calls[1][1], 'boss');
});

test('ported module has no hard-coded spreadsheet, doGet or legacy login', () => {
  const source = read('modules/tiktok/tiktok.gs');
  assert.ok(!/openById\(|getActiveSpreadsheet\(|function doGet|function checkLogin|admin1234/.test(source));
  const page = read('modules/tiktok/index.html');
  assert.equal(page.split(/^\s*google\.script\.run\s*$/m).length - 1, 1, 'only the ACE CENTRAL bridge may call google.script.run');
  assert.ok(page.includes("aceCentralInclude_('core/module_auth')"));
});
