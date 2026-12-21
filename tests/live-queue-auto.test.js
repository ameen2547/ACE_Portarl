// คิว LIVE อัตโนมัติตามทีม + วันทำงาน และการแทนคิวคนลา
const assert = require('node:assert/strict');
const test = require('node:test');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');

const IP = '1.1.1.1';
function portal() {
  const sim = createSim();
  seedPortal(sim, { vjCount: 4 });
  const roster = sim.sheets['vj mc all'];
  ['MC A', 'MC B', 'MC C'].forEach((n, i) => roster.appendRow(['Full ' + n, n, i === 2 ? 'Bravo' : 'Alpha', 'MC', '', i === 1 ? '20.00 - 23.00' : '10:00-18:00', '', '', '', String(5000 + i), '', '', 'Active', 'M00' + i]));
  const c = sim.context;
  const admin = c.getAdminDashboardData('Boss', '9999', 'DECEMBER 2026', IP, 'test', '', 'desktop', true);
  assert.equal(admin.success, true, admin.message);
  return { sim, c, token: admin.sessionToken };
}

test('shift text parsing', () => {
  const { c } = portal();
  assert.deepEqual({ ...c.aceQueueParseShift_('18:00-22:00') }, { start: '18:00', end: '22:00' });
  assert.deepEqual({ ...c.aceQueueParseShift_('20.00 – 02.00') }, { start: '20:00', end: '02:00' });
  assert.equal(c.aceQueueParseShift_('กะเช้า'), null);
});

test('pure plan skips leave, day off and people who already have a queue', () => {
  const { c } = portal();
  const roster = [{ stageName: 'A', team: 'T1', role: 'MC', shift: '10:00-18:00' }, { stageName: 'B', team: 'T1', role: 'VJ', shift: '-' }];
  const ctx = { leave: { [c.aceQueueKey_('A') + '|2026-12-22']: 'ลาป่วย' }, off: { [c.aceQueueKey_('A') + '|2026-12-23']: 'หยุด' }, shift: { [c.aceQueueKey_('B') + '|2026-12-21']: '19:00-21:00' } };
  const existing = [{ id: 'x', person: 'A', date: '2026-12-24', start: '01:00', end: '02:00', status: 'DRAFT' }];
  const plan = c.aceQueueAutoPlan_(roster, existing, ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'], ctx);
  const made = [...plan.create].map(q => q.person + '@' + q.date + ' ' + q.start + '-' + q.end + ' ' + q.room + ' ' + q.role);
  assert.deepEqual(made, ['A@2026-12-21 10:00-18:00 T1 MC', 'B@2026-12-21 19:00-21:00 T1 VJ']);
  const why = plan.skipped.map(s => s.person + '@' + s.date + ':' + s.reason.split(' ')[0]);
  assert.ok(why.includes('A@2026-12-22:ลา'));
  assert.ok(why.includes('A@2026-12-23:วันหยุด'));
  assert.ok(why.includes('A@2026-12-24:มีคิวแล้ว'));
  assert.ok(why.some(w => w.startsWith('B@2026-12-22:ไม่มีเวลากะ')));
});

test('admin generates per-team queues, rerun adds nothing, leave queues get replaced', () => {
  const { sim, c, token } = portal();
  const pv = c.autoGenerateLiveQueue({ startDate: '2026-12-21', endDate: '2026-12-22', teams: ['Alpha'], preview: true }, token, IP, 't');
  assert.equal(pv.success, true, pv.message);
  assert.ok(pv.create.length >= 4, 'MC A + MC B x 2 days');
  assert.ok(pv.create.every(q => q.team === 'Alpha' && q.room === 'Alpha'));
  assert.equal(c.getLiveQueue('2026-12-21', '2026-12-22', token, IP).queues.length, 0, 'preview writes nothing');
  const go = c.autoGenerateLiveQueue({ startDate: '2026-12-21', endDate: '2026-12-22', teams: ['Alpha'] }, token, IP, 't');
  assert.equal(go.success, true, go.message);
  assert.equal(go.created, pv.create.length);
  const again = c.autoGenerateLiveQueue({ startDate: '2026-12-21', endDate: '2026-12-22', teams: ['Alpha'] }, token, IP, 't');
  assert.equal(again.created, 0);
  // MC A หยุดวันที่ 22 หลังจัดคิวแล้ว
  const off = c.saveShiftSchedule({ mode: 'SET', stageNames: ['MC A'], startDate: '2026-12-22', endDate: '2026-12-22', shift: 'OFF' }, token, IP, 't');
  assert.equal(off.success, true, off.message);
  const fix = c.fixLeaveLiveQueues('2026-12-21', '2026-12-22', false, null, token, IP, 't');
  assert.equal(fix.success, true, fix.message);
  const item = fix.items.find(i => i.queue.person === 'MC A' && i.queue.date === '2026-12-22');
  assert.ok(item, 'MC A queue on the day off is listed');
  assert.ok(item.suggestions.length, 'someone free is suggested');
  const apply = c.fixLeaveLiveQueues('2026-12-21', '2026-12-22', true, { [item.queue.id]: item.suggestions[0].person }, token, IP, 't');
  assert.equal(apply.replaced, 1, apply.message);
  const after = c.getLiveQueue('2026-12-22', '2026-12-22', token, IP).queues;
  assert.equal(after.find(q => q.id === item.queue.id).status, 'REPLACED');
  assert.ok(after.some(q => q.replacesId === item.queue.id && q.person === item.suggestions[0].person));
});
