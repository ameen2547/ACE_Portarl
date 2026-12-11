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
    const api = context[Object.keys(context).find(k => /PublicApi_$/.test(k) && k.startsWith(id === 'tiktok' ? 'tk' : id))]();
    Object.keys(api).forEach(name => assert.equal(typeof context[api[name]], 'function', `${id}: ${name} -> ${api[name]} missing`));
  });

  test(`module ${id}: page uses the ACE CENTRAL login and bridge`, () => {
    const page = read(`modules/${id}/index.html`);
    const source = read(`modules/${id}/${id}.gs`);
    assert.ok(page.includes("aceCentralInclude_('core/module_auth')"));
    assert.equal(page.split(/^\s*google\.script\.run\s*$/m).length - 1, 1, 'only the bridge may call google.script.run');
    assert.ok(!/openById\(|function doGet\(/.test(source));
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
