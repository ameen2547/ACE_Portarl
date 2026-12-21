// ACE Operations Hub V2.1 · Phase 3–6: workflow, HR docs, payroll prep, recruitment, assets, uniforms, budget, notifications, health
const assert = require('node:assert/strict');
const test = require('node:test');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');
const frontendSource = require('./helpers/frontend-source.js');

const IP = '1.1.1.1';
function portal() {
  const sim = createSim();
  seedPortal(sim, { vjCount: 6 });
  const c = sim.context;
  const boss = c.getAdminDashboardData('Boss', '9999', 'DECEMBER 2026', IP, 'test', '', 'desktop', true);
  assert.equal(boss.success, true, boss.message);
  const ops = c.getAdminDashboardData('Ops', '8888', 'DECEMBER 2026', IP, 'test', '', 'desktop', true);
  assert.equal(ops.success, true, ops.message);
  const vj = c.verifyAndGetPersonalData('VJ1', '1001', 'DECEMBER 2026', IP, 'test', '', 'mobile', 'E0001');
  assert.equal(vj.success, true, vj.message);
  return { sim, c, boss: boss.sessionToken, ops: ops.sessionToken, vj: vj.sessionToken };
}

test('request workflow: submit → step approvals → approved; self-approval, wrong role and stale edits are refused', () => {
  const { c, boss, ops, vj } = portal();
  const draft = c.saveHubRecord('requests', { kind: 'OT', date: '2026-12-21', hours: '2', detail: 'งานอีเวนต์' }, vj, IP, 't');
  assert.equal(draft.success, true, draft.message);
  const r = draft.record;
  assert.equal(r.status, 'DRAFT');
  assert.equal(c.saveHubRecord('requests', { id: r.id, rev: r.rev - 1, kind: 'OT', hours: '3' }, vj, IP, 't').stale, true);
  const sub = c.actHubRecord(r.id, 'SUBMIT', {}, vj, IP, 't');
  assert.equal(sub.success, true, sub.message);
  assert.deepEqual(Array.from(sub.record.data.steps), ['TEAM_LEAD', 'HR']);
  assert.equal(c.actHubRecord(r.id, 'APPROVE', {}, vj, IP, 't').success, false, 'requester cannot approve');
  const s1 = c.actHubRecord(r.id, 'APPROVE', {}, ops, IP, 't');
  assert.equal(s1.success, true, s1.message);
  assert.equal(s1.record.status, 'IN_REVIEW');
  assert.equal(c.actHubRecord(r.id, 'APPROVE', {}, ops, IP, 't').success, false, 'Ops has no HR role');
  assert.equal(c.setHubRoles('Ops', ['HR'], ops, IP, 't').success, false, 'only Super Admin sets roles');
  assert.equal(c.setHubRoles('Ops', ['HR'], boss, IP, 't').success, true);
  assert.equal(c.actHubRecord(r.id, 'APPROVE', {}, ops, IP, 't').success, false, 'same person cannot approve two steps');
  const s2 = c.actHubRecord(r.id, 'APPROVE', {}, boss, IP, 't');
  assert.equal(s2.record.status, 'APPROVED');
  const inbox = c.listHubRecords('requests', { inbox: true }, boss, IP);
  assert.equal(inbox.records.length, 0);
  const notes = c.getHubNotifications(vj, IP);
  assert.ok(notes.items.some((n) => /อนุมัติ/.test(n.title)));
  assert.equal(c.markHubNotificationsRead([], vj, IP).marked >= 1, true);
  assert.equal(c.getHubNotifications(vj, IP).unread, 0);
});

test('reject/return need a reason; admin cannot approve own request', () => {
  const { c, boss, ops } = portal();
  const r = c.saveHubRecord('requests', { kind: 'GENERAL', title: 'ขอโต๊ะ' }, ops, IP, 't').record;
  c.actHubRecord(r.id, 'SUBMIT', {}, ops, IP, 't');
  assert.match(c.actHubRecord(r.id, 'APPROVE', {}, ops, IP, 't').message, /ตัวเอง/);
  assert.equal(c.actHubRecord(r.id, 'RETURN', {}, boss, IP, 't').success, false);
  assert.equal(c.actHubRecord(r.id, 'RETURN', { reason: 'แนบรูป' }, boss, IP, 't').record.status, 'RETURNED');
});

test('purchase request reserves budget, cannot exceed it, and one person approves one step only', () => {
  const { c, boss, ops, vj } = portal();
  c.setHubRoles('Boss', ['FINANCE'], boss, IP, 't');
  assert.equal(c.saveHubRecord('budget', { code: 'MKT', amount: '1000', title: 'การตลาด' }, boss, IP, 't').success, true);
  assert.equal(c.saveHubRecord('budget', { code: 'mkt', amount: '5' }, boss, IP, 't').success, false, 'duplicate code');
  const mk = (amt) => { const r = c.saveHubRecord('requests', { kind: 'PURCHASE', amount: amt, budgetCode: 'MKT', title: 'ไฟ' }, vj, IP, 't').record; c.actHubRecord(r.id, 'SUBMIT', {}, vj, IP, 't'); assert.equal(c.actHubRecord(r.id, 'APPROVE', {}, ops, IP, 't').success, true); return [r, c.actHubRecord(r.id, 'APPROVE', {}, boss, IP, 't')]; };
  const [, first] = mk('800');
  assert.equal(first.success, true, first.message);
  assert.equal(first.record.status, 'APPROVED');
  const [r2, second] = mk('300');
  assert.equal(second.success, false);
  assert.match(second.message, /งบ/);
  const b = c.listHubRecords('budget', {}, boss, IP).budgets.find((x) => x.code === 'MKT');
  assert.equal(b.reservedMinor, 80000);
  assert.equal(b.pendingMinor, 30000);
  assert.equal(c.actHubRecord(r2.id, 'APPROVE', {}, ops, IP, 't').success, false, 'Ops already approved step 1');
});

test('payroll: period flow, import is idempotent, own slip only after publish, deductions are negative', () => {
  const { c, boss, ops, vj } = portal();
  c.setHubRoles('Ops', ['HR'], boss, IP, 't');
  c.setHubRoles('Boss', ['FINANCE'], boss, IP, 't');
  const p = c.saveHubRecord('payroll', { kind: 'PERIOD', period: '2026-12' }, ops, IP, 't').record;
  assert.equal(c.saveHubRecord('payroll', { kind: 'PERIOD', period: '2026-12' }, ops, IP, 't').success, false);
  const csv = 'ชื่อ,หมวด,จำนวนเงิน,หมายเหตุ\nVJ1,SALARY,15000,เงินเดือน\nVJ1,DEDUCTION,500.50,ประกันสังคม\nVJ2,KPI_BONUS,1000,\nNobody,SALARY,1,\nVJ1,SALARY,15000,เงินเดือน';
  const imp = c.importHubPayLines(p.id, csv, ops, IP, 't');
  assert.equal(imp.added, 3, JSON.stringify(imp));
  assert.equal(imp.skipped.length, 2);
  assert.equal(c.importHubPayLines(p.id, csv, ops, IP, 't').added, 0, 're-import adds nothing');
  const list = c.listHubRecords('payroll', { periodId: p.id }, ops, IP);
  const vj1 = list.summary.people.find((x) => x.person === 'VJ1');
  assert.equal(vj1.netMinor, 1500000 - 50050);
  assert.equal(c.listHubRecords('payroll', {}, vj, IP).records.length, 0, 'VJ sees nothing before publish');
  assert.equal(c.actHubRecord(p.id, 'APPROVE', {}, boss, IP, 't').success, false, 'must review first');
  assert.equal(c.actHubRecord(p.id, 'REVIEW', {}, ops, IP, 't').record.status, 'REVIEW');
  assert.equal(c.actHubRecord(p.id, 'APPROVE', {}, boss, IP, 't').record.status, 'APPROVED');
  c.actHubRecord(p.id, 'PUBLISH', {}, boss, IP, 't');
  const mine = c.listHubRecords('payroll', {}, vj, IP).records;
  assert.equal(mine.length, 2);
  assert.ok(mine.every((x) => x.person === 'VJ1'));
  assert.equal(c.actHubRecord(p.id, 'LOCK', {}, boss, IP, 't').record.status, 'LOCKED');
  assert.equal(c.importHubPayLines(p.id, 'VJ3,SALARY,1,', ops, IP, 't').success, false, 'locked period');
  const slipNote = c.getHubNotifications(vj, IP).items.find((n) => /สลิป/.test(n.title));
  assert.ok(slipNote && !/\d{3}/.test(slipNote.title.replace('2026-12', '')), 'notification has no money amount');
});

test('HR document: issue, acknowledge, appeal, resolve', () => {
  const { c, boss, vj } = portal();
  const d = c.saveHubRecord('hrdocs', { kind: 'WARNING', person: 'VJ1', title: 'มาสาย 3 ครั้ง', detail: 'ธ.ค.' }, boss, IP, 't').record;
  assert.equal(d.status, 'ISSUED');
  assert.ok(d.data.verifyCode);
  assert.equal(c.listHubRecords('hrdocs', {}, vj, IP).records.length, 1);
  assert.equal(c.actHubRecord(d.id, 'ACK', {}, vj, IP, 't').record.status, 'ACKNOWLEDGED');
  assert.equal(c.actHubRecord(d.id, 'APPEAL', {}, vj, IP, 't').success, false);
  assert.equal(c.actHubRecord(d.id, 'APPEAL', { reason: 'รถเสีย มีหลักฐาน' }, vj, IP, 't').record.status, 'APPEALED');
  assert.equal(c.actHubRecord(d.id, 'RESOLVE', { reason: 'ยกเลิกใบเตือน' }, boss, IP, 't').record.status, 'WITHDRAWN');
});

test('assets, uniforms stock never negative, recruitment decisions need a reason, health report', () => {
  const { c, boss } = portal();
  const a = c.saveHubRecord('assets', { title: 'ไมค์ Shure', assetCode: 'MIC-01' }, boss, IP, 't').record;
  assert.equal(c.saveHubRecord('assets', { title: 'x', assetCode: 'mic-01' }, boss, IP, 't').success, false);
  assert.equal(c.actHubRecord(a.id, 'ASSIGN', { person: 'VJ2' }, boss, IP, 't').record.status, 'ASSIGNED');
  assert.equal(c.actHubRecord(a.id, 'ASSIGN', { person: 'VJ3' }, boss, IP, 't').success, false);
  assert.equal(c.actHubRecord(a.id, 'RETURN', {}, boss, IP, 't').record.status, 'AVAILABLE');
  const u = c.saveHubRecord('uniforms', { title: 'ชุดม่วง', size: 'M', qty: 2 }, boss, IP, 't').record;
  assert.equal(c.actHubRecord(u.id, 'CHECKOUT', { person: 'VJ1', qty: 3 }, boss, IP, 't').success, false);
  assert.equal(c.actHubRecord(u.id, 'CHECKOUT', { person: 'VJ1', qty: 2 }, boss, IP, 't').success, true);
  assert.equal(c.actHubRecord(u.id, 'REMOVE_STOCK', { qty: 1, reason: 'ชำรุด' }, boss, IP, 't').success, false);
  assert.equal(c.actHubRecord(u.id, 'RETURN', { person: 'VJ1', qty: 1, lost: true }, boss, IP, 't').record.data.stock, 1);
  const cand = c.saveHubRecord('recruitment', { title: 'น้องเอ', position: 'VJ', score: 80 }, boss, IP, 't').record;
  assert.equal(c.actHubRecord(cand.id, 'STAGE', { to: 'HIRED' }, boss, IP, 't').success, false);
  assert.equal(c.actHubRecord(cand.id, 'STAGE', { to: 'AUDITION' }, boss, IP, 't').record.status, 'AUDITION');
  const h = c.getHubHealth(boss, IP);
  assert.equal(h.success, true, h.message);
  assert.equal(h.byModule.assets.total, 1);
});

test('VJ cannot manage modules or see others', () => {
  const { c, vj } = portal();
  assert.equal(c.saveHubRecord('assets', { title: 'x' }, vj, IP, 't').success, false);
  assert.equal(c.getHubHealth(vj, IP).success, false);
  assert.equal(c.saveHubRecord('requests', { kind: 'GENERAL' }, 'bad', IP, 't').success, false);
});

test('client module is wired into menus', () => {
  assert.match(frontendSource, /function openAceOpsHub\(/);
  assert.match(frontendSource, /'opsHub'/);
});
