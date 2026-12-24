// 🎁 โบนัสอัตโนมัติรายเดือน + ตัวสร้างขั้นบันได
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');
const frontendSource = require('./helpers/frontend-source.js');

const IP = '1.1.1.1';
function portal() {
  const triggers = [];
  const chain = (handler) => { const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, inTimezone: () => b, create: () => triggers.push({ getHandlerFunction: () => handler }) }; return b; };
  const sim = createSim({ extra: { ScriptApp: { getService: () => ({ getUrl: () => 'https://x/exec' }), getProjectTriggers: () => triggers.slice(), deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1), newTrigger: chain } } });
  seedPortal(sim, { vjCount: 6 });
  const c = sim.context;
  const admin = (n, p) => c.getAdminDashboardData(n, p, 'DECEMBER 2026', IP, 'test', '', 'desktop', true).sessionToken;
  const p = { sim, c, triggers, boss: admin('Boss', '9999'), ops: admin('Ops', '8888') };
  const r = c.saveBonusRules({ rev: 0, combine: 'BEST', rules: [{ name: 'ยอด', metric: 'DIAMONDS', pay: 'FIXED', team: '', on: true, steps: [{ min: '4000', amount: '100' }, { min: '6000', amount: '300' }] }] }, p.boss, IP, 't');
  assert.equal(r.success, true, r.message);
  return p;
}
const enable = (p, day = 3) => { const r = p.c.saveBonusAuto({ enabled: true, day }, p.boss, IP, 't'); assert.equal(r.success, true, r.message); };
const period = (p) => p.c.listHubRecords('payroll', { kind: 'PERIOD' }, p.boss, IP).records[0];
const lines = (p) => Array.from(p.c.listHubRecords('payroll', { kind: 'KPI_BONUS', status: 'LINE' }, p.boss, IP).records, (r) => [r.person, r.amountMinor / 100]).sort();

test('off by default; only Super Admin can switch it on; the trigger is installed once and removed', () => {
  const p = portal();
  assert.equal(p.c.aceBonusRunAuto_('2027-01-05').ran, false);
  assert.equal(p.c.saveBonusAuto({ enabled: true, day: 3 }, p.ops, IP, 't').success, false);
  assert.equal(p.c.saveBonusAuto({ enabled: true, day: 31 }, p.boss, IP, 't').success, false);
  const mine = () => p.triggers.filter((t) => t.getHandlerFunction() === 'runAceBonusAuto').length;
  enable(p); enable(p);
  assert.equal(mine(), 1);
  p.c.saveBonusAuto({ enabled: false, day: 3 }, p.boss, IP, 't');
  assert.equal(mine(), 0);
});

test('waits for the chosen day, creates the period, adds once, leaves it open for review', () => {
  const p = portal(); enable(p, 3);
  assert.equal(p.c.aceBonusRunAuto_('2027-01-02').ran, false);
  assert.equal(period(p), undefined);
  assert.equal(p.c.aceBonusRunAuto_('2027-01-03').ran, true);
  assert.equal(period(p).data.period, '2026-12');
  assert.equal(period(p).status, 'OPEN');
  assert.deepEqual(lines(p), [['VJ4', 100], ['VJ5', 100], ['VJ6', 300]]);
  assert.equal(p.c.aceBonusRunAuto_('2027-01-04').ran, false);
  assert.equal(lines(p).length, 3);
  const notes = p.c.getHubNotifications(p.boss, IP).items.filter((n) => n.type === 'BONUS_AUTO');
  assert.equal(notes.length, 1);
  assert.doesNotMatch(notes[0].title, /300|บาท/);
  assert.equal(p.c.getHubNotifications(p.ops, IP).items.filter((n) => n.type === 'BONUS_AUTO').length, 0, 'admin without bonus access is not told');
});

test('skips manual bonuses and people who are not Active', () => {
  const p = portal();
  p.sim.sheets['vj mc all'].rows[5][12] = 'Suspended'; // VJ5
  p.c.aceTouchSheet_(p.sim.sheets['vj mc all']);
  const per = p.c.saveHubRecord('payroll', { kind: 'PERIOD', period: '2026-12' }, p.boss, IP, 't').record;
  p.c.saveHubRecord('payroll', { kind: 'KPI_BONUS', person: 'VJ6', amount: '9', periodId: per.id }, p.boss, IP, 't');
  enable(p);
  assert.match(p.c.aceBonusRunAuto_('2027-01-03').message, /ข้าม 2 คน/);
  assert.deepEqual(lines(p), [['VJ4', 100], ['VJ6', 9]]);
});

test('never overrides people: reviewed period and already-applied bonuses are left alone', () => {
  const a = portal(); enable(a);
  const per = a.c.saveHubRecord('payroll', { kind: 'PERIOD', period: '2026-12' }, a.boss, IP, 't').record;
  const pv = a.c.previewBonusRules(per.id, a.boss, IP);
  a.c.applyBonusRules(per.id, ['VJ6'], pv.version, a.boss, IP, 't');
  a.c.aceBonusRunAuto_('2027-01-03');
  assert.deepEqual(lines(a), [['VJ6', 300]]);
  const b = portal(); enable(b);
  const per2 = b.c.saveHubRecord('payroll', { kind: 'PERIOD', period: '2026-12' }, b.boss, IP, 't').record;
  b.c.actHubRecord(per2.id, 'REVIEW', {}, b.boss, IP, 't');
  b.c.aceBonusRunAuto_('2027-01-03');
  assert.equal(lines(b).length, 0);
});

test('missing last-day totals or a switched-off bonus system: nothing is written, retried next day', () => {
  const p = portal(); enable(p);
  const sheet = p.sim.sheets['DECEMBER 2026'], saved = sheet.rows.map((r) => r[36]);
  sheet.rows.slice(1).forEach((r) => { r[36] = ''; }); p.c.aceTouchSheet_(sheet);
  assert.match(p.c.aceBonusRunAuto_('2027-01-03').message, /วันสุดท้าย/);
  assert.equal(period(p), undefined, 'no empty period is left behind');
  sheet.rows.forEach((r, i) => { r[36] = saved[i]; }); p.c.aceTouchSheet_(sheet);
  p.c.setBonusAccess({ enabled: false, groups: [], admins: [] }, p.boss, IP, 't');
  assert.match(p.c.aceBonusRunAuto_('2027-01-04').message, /ปิดอยู่/);
  assert.equal(period(p), undefined);
  p.c.setBonusAccess({ enabled: true, groups: [], admins: [] }, p.boss, IP, 't');
  assert.equal(p.c.aceBonusRunAuto_('2027-01-05').ran, true);
});

test('tier generator fills steps and explains bad input', () => {
  const src = frontendSource.match(/function aceBonusGenerate_\([\s\S]*?\n    }\n/)[0];
  const ctx = vm.createContext({}); vm.runInContext(src, ctx);
  const run = (g, metric = 'DIAMONDS') => JSON.parse(JSON.stringify(ctx.aceBonusGenerate_(g, metric)));
  assert.deepEqual(run({ min: '100,000', minStep: '50000', amount: '500', amountStep: '250.5', count: '3' }), [{ min: '100000', amount: '500' }, { min: '150000', amount: '750.5' }, { min: '200000', amount: '1001' }]);
  assert.deepEqual(run({ min: '5', minStep: '2', amount: '100', amountStep: '100', count: '3' }, 'RANK').map((s) => s.min), ['5', '3', '1']);
  assert.match(run({ min: '5', minStep: '2', amount: '1', amountStep: '1', count: '4' }, 'RANK'), /ต่ำกว่า 1/);
  assert.match(run({ min: '1' }), /ครบทุกช่อง/);
  assert.match(run({ min: '1', minStep: '1', amount: '1', amountStep: '1', count: '11' }), /1–10/);
});
