// OFF / Holiday colouring: team work days come from Shift_Settings WORK_DAYS (1 = Monday ... 7 = Sunday).
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');
const frontendSource = require('./helpers/frontend-source.js');

const IP = '1.1.1.1';

function pure() {
  const src = frontendSource;
  const start = src.indexOf('var ACE_WD_MONTHS_');
  const end = src.indexOf('// ACE_WD_PURE_END');
  const ctx = {};
  vm.runInNewContext(src.slice(start, end), ctx);
  return ctx;
}

test('server parses WORK_DAYS per team and returns holidays', () => {
  const sim = createSim();
  seedPortal(sim);
  sim.addSheet('Shift_Settings', [['TEAM', 'WORK_START', 'WORK_END', 'WORK_DAYS'], ['Alpha', '10:00', '18:00', '1,2,3,4,5'], ['Bravo', '10:00', '18:00', '2-6'], ['Charlie', '10:00', '18:00', '']]);
  sim.addSheet('Calendar_Events', [['Event_ID', 'Date', 'End_Date', 'Time', 'Type', 'Title', 'Detail', 'Team', 'Created_By', 'Created_At'], ['e1', '2026-12-31', '2026-12-31', '', 'HOLIDAY', 'New year', '', '', 'Boss', '']]);
  const c = sim.context;
  assert.deepEqual(Array.from(c.aceParseWorkDays_('12345')), [1, 2, 3, 4, 5]);
  assert.deepEqual(Array.from(c.aceParseWorkDays_(6)), [6]);
  const admin = c.getAdminDashboardData('Boss', '9999', 'DECEMBER 2026', IP, 'test', '', 'desktop', true);
  const res = c.getWorkDayInfo('2026-12', admin.sessionToken, IP);
  assert.equal(res.success, true, res.message);
  assert.deepEqual(Array.from(res.teams.alpha), [1, 2, 3, 4, 5]);
  assert.deepEqual(Array.from(res.teams.bravo), [2, 3, 4, 5, 6]);
  assert.equal(res.teams.charlie, undefined);
  assert.equal(res.holidays.length, 1);
  assert.equal(c.getWorkDayInfo('2026-12', 'bad', IP).success, false);
});

test('client day type: holiday > OFF weekday > typed text', () => {
  const { aceWdDayType, aceWdMonthKey } = pure();
  assert.equal(aceWdMonthKey('DECEMBER 2026'), '2026-12');
  assert.equal(aceWdMonthKey('2026-01'), '2026-01');
  const info = { teams: { alpha: [1, 2, 3, 4, 5] }, holidays: [{ date: '2026-12-31', endDate: '2026-12-31', team: '' }] };
  assert.equal(aceWdDayType(info, 'Alpha', '2026-12', 5, ''), 'off');      // Saturday
  assert.equal(aceWdDayType(info, 'Alpha', '2026-12', 6, ''), 'off');      // Sunday
  assert.equal(aceWdDayType(info, 'Alpha', '2026-12', 7, ''), '');         // Monday
  assert.equal(aceWdDayType(info, 'Alpha', '2026-12', 31, ''), 'holiday');
  assert.equal(aceWdDayType(info, 'Bravo', '2026-12', 5, ''), '');         // no WORK_DAYS = every day
  assert.equal(aceWdDayType(null, '', '', 3, 'OFF'), 'off');
  assert.equal(aceWdDayType(null, '', '', 3, 'Holiday'), 'holiday');
  assert.equal(aceWdDayType(info, 'Alpha', '2026-11', 31, ''), '');        // November has 30 days
});
