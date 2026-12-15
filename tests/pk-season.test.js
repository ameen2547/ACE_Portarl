// PK competition (ACE STAR LEGACY S6): admin manages, VJs read, standings computed from finished matches.
const assert = require('node:assert/strict');
const test = require('node:test');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');

const IP = '1.1.1.1';
const MONTH = 'DECEMBER 2026';
function portal() {
  const sim = createSim();
  seedPortal(sim);
  const c = sim.context;
  const admin = c.getAdminDashboardData('Boss', '9999', MONTH, IP, 'test', '', 'desktop', true);
  assert.equal(admin.success, true, admin.message);
  const vj = c.verifyAndGetPersonalData('VJ5', '1005', MONTH, IP, 'test', '', 'desktop', 'E0005');
  assert.equal(vj.success, true, vj.message);
  return { c, admin: admin.sessionToken, vj: vj.sessionToken };
}
const players = [{ id: 'p1', name: 'VJ5', team: 'A' }, { id: 'p2', name: 'Mint', team: 'B' }, { id: 'p3', name: 'Ploy', team: 'A' }];

test('admin saves season; standings rank by points then diamonds', () => {
  const { c, admin } = portal();
  const res = c.savePkSeason({
    status: 'running', startDate: '2026-12-20', endDate: '2027-01-20', scoring: { win: 3, draw: 1, loss: 0 },
    rules: [{ title: 'PK 5 นาที', detail: 'นับเพชร' }, { title: '', detail: '' }], participants: players,
    matches: [
      { a: 'p1', b: 'p2', scoreA: '1,000', scoreB: 500, status: 'done', date: '2026-12-21', time: '20:00' },
      { a: 'p2', b: 'p3', scoreA: 300, scoreB: 300, status: 'done', date: '2026-12-20' },
      { a: 'p1', b: 'p3', status: 'upcoming', date: '2026-12-22' }
    ]
  }, admin, IP, 't');
  assert.equal(res.success, true, res.message);
  assert.equal(res.season.rules.length, 1);
  assert.equal(res.season.matches[0].date, '2026-12-20');
  const got = c.getPkSeason(admin, IP);
  assert.equal(got.canEdit, true);
  assert.equal(JSON.stringify(got.standings.map(r => [r.name, r.points])), JSON.stringify([['VJ5', 3], ['Mint', 1], ['Ploy', 1]]));
});

test('invalid input is refused', () => {
  const { c, admin } = portal();
  assert.equal(c.savePkSeason({ participants: [{ name: 'A' }, { name: 'a' }] }, admin, IP, 't').success, false);
  assert.equal(c.savePkSeason({ participants: players, matches: [{ a: 'p1', b: 'p1' }] }, admin, IP, 't').success, false);
  assert.equal(c.savePkSeason({ participants: players, matches: [{ a: 'p1', b: 'p2', status: 'done' }] }, admin, IP, 't').success, false);
  assert.equal(c.savePkSeason({ startDate: '2026-12-20', endDate: '2026-12-01' }, admin, IP, 't').success, false);
});

test('VJ cannot edit and sees nothing while the season is a draft', () => {
  const { c, admin, vj } = portal();
  assert.equal(c.savePkSeason({ participants: players }, admin, IP, 't').success, true);
  const draft = c.getPkSeason(vj, IP);
  assert.equal(draft.hidden, true);
  assert.equal(draft.season.participants, undefined);
  assert.equal(c.savePkSeason({ status: 'open' }, vj, IP, 't').success, false);
  assert.equal(c.savePkSeason({ status: 'open', participants: players }, admin, IP, 't').success, true);
  const open = c.getPkSeason(vj, IP);
  assert.equal(open.canEdit, false);
  assert.equal(open.season.participants.length, 3);
  assert.equal(c.getPkSeason('bad', IP).success, false);
});

test('large seasons are split across several script properties', () => {
  const { c, admin } = portal();
  const many = Array.from({ length: 200 }, (_, i) => ({ id: 'p' + i, name: 'Player ' + i, note: 'x'.repeat(150) }));
  assert.equal(c.savePkSeason({ participants: many }, admin, IP, 't').success, true);
  assert.equal(c.getPkSeason(admin, IP).season.participants.length, 200);
  assert.equal(c.savePkSeason({ participants: players }, admin, IP, 't').success, true);
  assert.equal(c.getPkSeason(admin, IP).season.participants.length, 3);
});

test('theme and operations items: validated, and ops hidden from VJs', () => {
  const { c, admin, vj } = portal();
  const res = c.savePkSeason({ status: 'open', theme: { primary: '#123ABC', secondary: 'red', banner: 'javascript:alert(1)', logo: 'https://x.test/logo.png' },
    ops: [{ title: 'ตั้งค่า OBS', category: 'obs', line: 'sub', status: 'blocked', owner: 'Don', link: 'http://insecure' }, { title: '' }, { title: 'x', category: 'nope', status: 'nope' }] }, admin, IP, 't');
  assert.equal(res.success, true, res.message);
  const s = c.getPkSeason(admin, IP).season;
  assert.equal(s.theme.primary, '#123abc');
  assert.equal(s.theme.secondary, '#c026d3');
  assert.equal(s.theme.banner, '');
  assert.equal(s.theme.logo, 'https://x.test/logo.png');
  assert.equal(s.ops.length, 2);
  assert.equal(s.ops[0].link, '');
  assert.equal(s.ops[1].category + s.ops[1].status, 'planpending');
  const v = c.getPkSeason(vj, IP).season;
  assert.equal(v.ops.length, 0);
  assert.equal(v.theme.primary, '#123abc');
});
