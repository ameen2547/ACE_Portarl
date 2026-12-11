// Live coach: fan list per VJ + script library (seeded from the Thai script doc, admin-editable).
const assert = require('node:assert/strict');
const test = require('node:test');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');

const IP = '1.1.1.1';
function portal() {
  const sim = createSim();
  seedPortal(sim);
  const c = sim.context;
  const admin = c.getAdminDashboardData('Boss', '9999', 'DECEMBER 2026', IP, 'test', '', 'desktop', true);
  assert.equal(admin.success, true, admin.message);
  return { c, token: admin.sessionToken };
}

test('script library serves the seed until an admin edits, then the sheet', () => {
  const { c, token } = portal();
  const first = c.getLiveCoachData('', token, IP);
  assert.equal(first.success, true, first.message);
  assert.equal(first.customScripts, false);
  assert.ok(first.scripts.length >= 30);
  assert.ok(first.scripts.some(s => s.id === 'S01' && /ราชินี/.test(s.body)));
  const saved = c.saveLiveScript('SAVE', { category: 'ทดสอบ', title: 'ใหม่', body: 'สวัสดีค่ะ' }, token, IP, 'test');
  assert.equal(saved.success, true, saved.message);
  const after = c.getLiveCoachData('', token, IP);
  assert.equal(after.customScripts, true);
  assert.equal(after.scripts.length, first.scripts.length + 1);
  assert.equal(c.saveLiveScript('SAVE', { category: '', title: 'x', body: 'y' }, token, IP, 'test').success, false);
});

test('fans: add, duplicate check, mark contacted, delete', () => {
  const { c, token } = portal();
  const add = c.saveLiveFan('SAVE', { platformId: '@fan1', name: 'พี่หนึ่ง', level: 'ใหม่', owner: 'VJ A', team: '' }, token, IP, 'test');
  assert.equal(add.success, true, add.message);
  assert.equal(c.saveLiveFan('SAVE', { platformId: 'FAN1', owner: 'VJ A' }, token, IP, 'test').success, false);
  assert.equal(c.saveLiveFan('SAVE', { platformId: 'x', level: 'มั่ว', owner: 'VJ A' }, token, IP, 'test').success, false);
  let data = c.getLiveCoachData('VJ A', token, IP);
  assert.equal(data.fans.length, 1);
  assert.equal(data.fans[0].platformId, 'fan1');
  const id = data.fans[0].id;
  assert.equal(c.saveLiveFan('CONTACT', { id }, token, IP, 'test').success, true);
  data = c.getLiveCoachData('VJ A', token, IP);
  assert.match(data.fans[0].lastContact, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(c.saveLiveFan('DELETE', { id }, token, IP, 'test').success, true);
  assert.equal(c.getLiveCoachData('VJ A', token, IP).fans.length, 0);
});

test('a VJ only sees their own fans', () => {
  const { c } = portal();
  const fans = [{ id: '1', owner: 'Mint' }, { id: '2', owner: 'Other' }];
  const mine = c.aceFilterFansForViewer_(fans, { type: 'VJ', session: { userName: 'mint' } });
  assert.deepEqual(Array.from(mine, f => f.id), ['1']);
  assert.equal(c.saveLiveScript('SAVE', {}, 'bad-token', IP, 'test').success, false);
});
