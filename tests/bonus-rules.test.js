// 🎁 กฎโบนัส: ตั้งกฎ → คำนวณดูก่อน → เพิ่มเข้างวด
const assert = require('node:assert/strict');
const test = require('node:test');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');

const IP = '1.1.1.1';
// ยอดจำลอง: VJ1..VJ6 = 1,000..6,000 เพชร · เป้าของ VJ2 = 1,600 (125%), VJ4 = 4,000 (100%), VJ6 ไม่มีเป้า
function portal() {
  const sim = createSim();
  seedPortal(sim, { vjCount: 6 });
  sim.sheets.KPI_Targets.rows.splice(1, 99, ['VJ2', 1600, 'DECEMBER 2026'], ['VJ4', 4000, 'DECEMBER 2026']);
  const c = sim.context;
  const admin = (n, p) => c.getAdminDashboardData(n, p, 'DECEMBER 2026', IP, 'test', '', 'desktop', true).sessionToken;
  const p = { sim, c, boss: admin('Boss', '9999'), ops: admin('Ops', '8888'), vj1: c.verifyAndGetPersonalData('VJ1', '1001', 'DECEMBER 2026', IP, 'test', '', 'mobile', 'E0001').sessionToken };
  p.period = c.saveHubRecord('payroll', { kind: 'PERIOD', period: '2026-12' }, p.boss, IP, 't').record;
  return p;
}
// min/amount = ทางลัดของกฎที่มีขั้นเดียว
const rule = ({ min = '5000', amount = '500', ...o }) => Object.assign({ name: 'กฎ', metric: 'DIAMONDS', pay: 'FIXED', team: '', on: true, steps: [{ min, amount }] }, o);
const steps = (...list) => list.map(([min, amount]) => ({ min: String(min), amount: String(amount) }));
const save = (p, rules, combine) => { const r = p.c.saveBonusRules({ rev: p.c.aceBonusReadRules_().rev, combine: combine || 'BEST', rules }, p.boss, IP, 't'); assert.equal(r.success, true, r.message); return r.rules; };
const preview = (p, token) => p.c.previewBonusRules(p.period.id, token || p.boss, IP);
const amounts = (res) => { assert.equal(res.success, true, res.message); return Object.fromEntries(Array.from(res.rows, (r) => [r.person, r.amountMinor / 100])); };
const apply = (p, persons, version, token) => p.c.applyBonusRules(p.period.id, persons, version, token || p.boss, IP, 't');
const lines = (p) => p.c.listHubRecords('payroll', { periodId: p.period.id }, p.boss, IP).records.filter((r) => r.kind === 'KPI_BONUS' && r.status === 'LINE');

test('each condition: diamonds, % of target (missing target never matches), rank', () => {
  const p = portal();
  save(p, [rule({ min: '5,000' })]);
  assert.deepEqual(amounts(preview(p)), { VJ5: 500, VJ6: 500 });
  save(p, [rule({ metric: 'TARGET_PCT', min: '100' })]);
  const pct = preview(p);
  assert.deepEqual(amounts(pct), { VJ2: 500, VJ4: 500 });
  assert.equal(pct.noTarget, 4);
  save(p, [rule({ metric: 'RANK', min: '2' })]);
  assert.deepEqual(amounts(preview(p)), { VJ5: 500, VJ6: 500 });
});

test('per-1,000 pay, team filter, disabled rule, best vs sum', () => {
  const p = portal();
  const rules = [rule({ name: 'A', min: '1000', pay: 'PER_1000', amount: '10.50' }), rule({ name: 'B', min: '4000', amount: '50' }), rule({ name: 'off', min: '1', amount: '9999', on: false })];
  save(p, rules, 'BEST');
  assert.deepEqual(amounts(preview(p)), { VJ1: 10.5, VJ2: 21, VJ3: 31.5, VJ4: 50, VJ5: 52.5, VJ6: 63 });
  save(p, rules, 'SUM');
  assert.equal(amounts(preview(p)).VJ6, 113);
  save(p, [rule({ metric: 'RANK', min: '1', team: 'bravo' })]);
  assert.deepEqual(amounts(preview(p)), { VJ1: 500 }, 'rank is within the chosen team');
});

test('tiers: only the highest tier reached pays, boundary included, any input order', () => {
  const p = portal();
  save(p, [rule({ name: 'ยอด', steps: steps([5000, 900], [2000, 100], [4000, 400]) })]);
  const res = preview(p);
  assert.deepEqual(amounts(res), { VJ2: 100, VJ3: 100, VJ4: 400, VJ5: 900, VJ6: 900 });
  assert.deepEqual(Array.from(res.rows.find((r) => r.person === 'VJ4').rules), ['ยอด (ขั้น 2)']);
  save(p, [rule({ metric: 'TARGET_PCT', steps: steps([100, 300], [120, 800]) })]);
  assert.deepEqual(amounts(preview(p)), { VJ2: 800, VJ4: 300 });
  save(p, [rule({ metric: 'RANK', steps: steps([1, 3000], [3, 1000]) })]);
  assert.deepEqual(amounts(preview(p)), { VJ6: 3000, VJ5: 1000, VJ4: 1000 });
});

test('tier rates: whole total at the reached rate vs each band at its own rate', () => {
  const p = portal();
  const s = steps([0, 10], [2000, 20], [5000, 30]);
  save(p, [rule({ pay: 'PROGRESSIVE', steps: s })]);
  // VJ6: 2,000×10 + 3,000×20 + 1,000×30 ต่อพัน = 20 + 60 + 30
  assert.deepEqual(amounts(preview(p)), { VJ1: 10, VJ2: 20, VJ3: 40, VJ4: 60, VJ5: 80, VJ6: 110 });
  save(p, [rule({ pay: 'PER_1000', steps: steps([1000, 10], [5000, 30]) })]);
  assert.deepEqual(amounts(preview(p)), { VJ1: 10, VJ2: 20, VJ3: 30, VJ4: 40, VJ5: 150, VJ6: 180 });
});

test('ties share a rank and zero diamonds never ranks', () => {
  const { c } = portal();
  const rows = c.aceBonusCompute_([['a', 9], ['b', 9], ['c', 5], ['d', 0]].map(([name, diamonds]) => ({ name, team: 'T', diamonds, target: null })), { combine: 'BEST', rules: [{ name: 'r', metric: 'RANK', steps: [{ min: 2, amountMinor: 100 }], pay: 'FIXED', team: '', on: true }] });
  assert.deepEqual(Array.from(rows, (r) => r.amountMinor), [100, 100, 0, 0]);
  const four = c.aceBonusCompute_([{ name: 'd', team: 'T', diamonds: 0, target: 0 }], { combine: 'BEST', rules: [{ name: 'r', metric: 'RANK', steps: [{ min: 9, amountMinor: 100 }], pay: 'FIXED', team: '', on: true }, { name: 't', metric: 'TARGET_PCT', steps: [{ min: 1, amountMinor: 100 }], pay: 'FIXED', team: '', on: true }] });
  assert.equal(four[0].amountMinor, 0);
});

test('preview saves nothing; apply adds only chosen people and re-running replaces instead of duplicating', () => {
  const p = portal();
  save(p, [rule({})]);
  const first = preview(p);
  assert.equal(lines(p).length, 0);
  assert.equal(apply(p, ['VJ5', 'VJ1'], first.version).added, 1, 'VJ1 does not qualify, so it is ignored');
  assert.deepEqual(Array.from(lines(p), (r) => r.person), ['VJ5']);
  const same = apply(p, ['VJ5'], preview(p).version);
  assert.deepEqual([same.added, same.updated, same.removed], [0, 0, 0]);
  save(p, [rule({ amount: '700' })]);
  assert.equal(apply(p, ['VJ5', 'VJ6'], first.version).stale, true, 'old preview is refused after rules change');
  const second = preview(p);
  assert.equal(second.previous, 1);
  const r2 = apply(p, ['VJ5', 'VJ6'], second.version);
  assert.deepEqual([r2.added, r2.updated, r2.removed], [1, 1, 0]);
  assert.deepEqual(Array.from(lines(p), (r) => r.amountMinor), [70000, 70000]);
  assert.equal(apply(p, [], preview(p).version).removed, 2);
  assert.equal(lines(p).length, 0);
});

test('manual and hand-edited bonuses are flagged and never overwritten', () => {
  const p = portal();
  save(p, [rule({})]);
  p.c.saveHubRecord('payroll', { kind: 'KPI_BONUS', person: 'VJ6', amount: '99', periodId: p.period.id }, p.boss, IP, 't');
  assert.equal(preview(p).rows.find((r) => r.person === 'VJ6').manualMinor, 9900);
  apply(p, ['VJ5'], preview(p).version);
  const auto = lines(p).find((r) => r.person === 'VJ5');
  const edited = p.c.saveHubRecord('payroll', { id: auto.id, rev: auto.rev, kind: 'KPI_BONUS', person: 'VJ5', amount: '1', periodId: p.period.id }, p.boss, IP, 't');
  assert.equal(edited.success, true, edited.message);
  const pv = preview(p);
  assert.equal(pv.rows.find((r) => r.person === 'VJ5').manualMinor, 100);
  assert.equal(apply(p, [], pv.version).removed, 0);
  assert.equal(lines(p).length, 2);
});

test('permissions, closed period, switch off, missing month and missing rules are refused', () => {
  const p = portal();
  assert.match(preview(p).message, /ยังไม่มีกฎ/);
  save(p, [rule({})]);
  assert.equal(p.c.saveBonusRules({ rev: 1, combine: 'BEST', rules: [] }, p.ops, IP, 't').success, false);
  for (const token of [p.ops, p.vj1]) {
    assert.equal(preview(p, token).success, false);
    assert.equal(apply(p, ['VJ5'], 'x', token).success, false);
  }
  assert.equal(p.c.getBonusOverview('', p.vj1, IP).rules, undefined, 'VJ does not receive the rules');
  p.c.setHubRoles('Ops', ['HR'], p.boss, IP, 't');
  assert.equal(preview(p, p.ops).success, true);
  p.c.setBonusAccess({ enabled: false, groups: ['HR'], admins: [] }, p.boss, IP, 't');
  assert.match(preview(p).message, /ปิดอยู่/);
  p.c.setBonusAccess({ enabled: true, groups: ['FINANCE'], admins: [] }, p.boss, IP, 't');
  assert.equal(preview(p, p.ops).success, false, 'HR that cannot see bonus cannot calculate it');
  const other = p.c.saveHubRecord('payroll', { kind: 'PERIOD', period: '2025-01' }, p.boss, IP, 't').record;
  assert.match(p.c.previewBonusRules(other.id, p.boss, IP).message, /ไม่พบชีต/);
  const v = preview(p).version;
  p.c.actHubRecord(p.period.id, 'REVIEW', {}, p.boss, IP, 't');
  assert.match(apply(p, ['VJ5'], v).message, /ไม่ได้เปิดแก้ไข/);
});

test('the largest allowed rule set fits in one Script Property (9 KB in UTF-8)', () => {
  const p = portal(), th = 'ก'.repeat(40);
  save(p, Array.from({ length: 10 }, () => rule({ name: th, team: th, pay: 'PROGRESSIVE', steps: steps(...Array.from({ length: 10 }, (_, i) => [1000000000 + i, 999999.99])) })));
  assert.ok(Buffer.byteLength(p.sim.props.get('ACE_BONUS_RULES_V1')) < 9000);
});

test('bad rules and stale edits are refused with a clear message', () => {
  const p = portal();
  const bad = (o, re) => assert.match(p.c.saveBonusRules({ rev: 0, combine: 'BEST', rules: [rule(o)] }, p.boss, IP, 't').message, re);
  bad({ name: '' }, /ชื่อกฎ/); bad({ min: '0' }, /มากกว่า 0/); bad({ min: 'abc' }, /ตัวเลข/); bad({ amount: '-5' }, /จำนวนเงิน/); bad({ metric: 'X' }, /เงื่อนไข/); bad({ metric: 'RANK', min: '1.5' }, /จำนวนเต็ม/);
  bad({ steps: [] }, /อย่างน้อย 1 ขั้น/); bad({ steps: steps([1, 5], [1, 6]) }, /ซ้ำ/); bad({ steps: steps([1, 5], [2, 4]) }, /ไม่น้อยกว่า/); bad({ metric: 'RANK', steps: steps([1, 5], [3, 9]) }, /ไม่น้อยกว่า/);
  bad({ metric: 'RANK', pay: 'PROGRESSIVE' }, /ยอดเพชรเท่านั้น/); bad({ steps: Array(11).fill({ min: '1', amount: '1' }) }, /สูงสุด 10 ขั้น/);
  assert.equal(p.c.saveBonusRules({ rev: 0, combine: 'BEST', rules: Array(11).fill(rule({})) }, p.boss, IP, 't').success, false);
  save(p, [rule({})]);
  assert.equal(p.c.saveBonusRules({ rev: 0, combine: 'BEST', rules: [] }, p.boss, IP, 't').stale, true);
});
