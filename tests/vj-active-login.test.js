const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const backend = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
const fn = name => backend.match(new RegExp('function ' + name + '\\([\\s\\S]*?\\n\\}\\n'))[0];

test('only an employment status of "Active" counts as active (trimmed, any case)', () => {
  const box = {};
  vm.runInNewContext('function cleanStr_(v){return v==null?"":String(v).trim();}' + fn('isActiveVjStatus_') + ';this.f=isActiveVjStatus_;', box);
  ['Active', 'active', '  ACTIVE ', 'Active\u00a0'.trim()].forEach(v => assert.equal(box.f(v), true, v));
  ['', null, undefined, 'Inactive', 'Resigned', 'ลาออก', 'Active (probation)', 'พักงาน'].forEach(v => assert.equal(box.f(v), false, String(v)));
});

test('VJ login and saved sessions are refused unless the status is Active; the login list shows only Active VJs', () => {
  const login = fn('verifyAndGetPersonalData');
  assert.match(login, /if \(!isActiveVjStatus_\(userProfile\.employmentStatus\)\) \{[\s\S]*?code: 'NOT_ACTIVE'[\s\S]*?บัญชีนี้ไม่ได้อยู่ในสถานะ Active กรุณาติดต่อแอดมิน/);
  // The check sits after both the new-login and the saved-session paths have resolved the profile.
  assert.ok(login.indexOf('isActiveVjStatus_(userProfile') > login.indexOf('requireSession_(sessionToken'));
  assert.match(fn('getVJListForLogin_'), /if \(!isActiveVjStatus_\(vjValues\[i\]\[statusIdx\]\)\) continue;/);
});
