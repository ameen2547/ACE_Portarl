// VJ work schedule: admins set shifts / days off in the app; VJs see them in the shift calendar.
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
  const cal = c.getShiftCalendar('2026-12', admin.sessionToken, IP);
  assert.equal(cal.success, true, cal.message);
  return { c, token: admin.sessionToken, people: cal.people };
}

test('admin sets a shift for chosen weekdays, then marks a day off, then clears', () => {
  const { c, token, people } = portal();
  const a = people[0].stageName, b = people[1].stageName;
  // 2026-12-07 is a Monday; Mon+Wed only within 7..13 -> 7 and 9
  let res = c.saveShiftSchedule({ mode: 'SET', stageNames: [a, b], startDate: '2026-12-07', endDate: '2026-12-13', weekdays: [1, 3], shift: '18:00-22:00', note: 'event' }, token, IP, 't');
  assert.equal(res.success, true, res.message);
  assert.equal(res.changed, 4);
  let cal = c.getShiftCalendar('2026-12', token, IP);
  const on7 = cal.changes['2026-12-07'].filter(e => e.name === a)[0];
  assert.equal(on7.shift, '18:00-22:00');
  assert.ok(!cal.changes['2026-12-08'] || !cal.changes['2026-12-08'].some(e => e.name === a));
  // overwrite the 7th with OFF: one row, not two
  res = c.saveShiftSchedule({ mode: 'SET', stageNames: [a], startDate: '2026-12-07', shift: 'OFF' }, token, IP, 't');
  assert.equal(res.success, true, res.message);
  cal = c.getShiftCalendar('2026-12', token, IP);
  const rows7 = cal.changes['2026-12-07'].filter(e => e.name === a);
  assert.equal(rows7.length, 1);
  assert.equal(rows7[0].kind, 'OFF');
  res = c.saveShiftSchedule({ mode: 'CLEAR', stageNames: [a, b], startDate: '2026-12-01', endDate: '2026-12-31' }, token, IP, 't');
  assert.equal(res.success, true, res.message);
  assert.equal(res.changed, 4);
  cal = c.getShiftCalendar('2026-12', token, IP);
  assert.ok(!Object.values(cal.changes).some(list => list.some(e => e.name === a || e.name === b)));
});

test('bad input and non-admins are refused', () => {
  const { c, token, people } = portal();
  const a = people[0].stageName;
  assert.equal(c.saveShiftSchedule({ mode: 'SET', stageNames: [], startDate: '2026-12-01', shift: 'x' }, token, IP, 't').success, false);
  assert.equal(c.saveShiftSchedule({ mode: 'SET', stageNames: [a], startDate: '2026-12-05', endDate: '2026-12-01', shift: 'x' }, token, IP, 't').success, false);
  assert.equal(c.saveShiftSchedule({ mode: 'SET', stageNames: [a], startDate: '2026-01-01', endDate: '2026-12-31', shift: 'x' }, token, IP, 't').success, false);
  assert.equal(c.saveShiftSchedule({ mode: 'SET', stageNames: [a], startDate: '2026-12-01', shift: '=HYPERLINK(1)' }, token, IP, 't').success, false);
  assert.equal(c.saveShiftSchedule({ mode: 'SET', stageNames: ['Nobody Here'], startDate: '2026-12-01', shift: 'A' }, token, IP, 't').success, false);
  assert.equal(c.saveShiftSchedule({ mode: 'SET', stageNames: [a], startDate: '2026-12-01', shift: 'A' }, 'bad', IP, 't').success, false);
});
