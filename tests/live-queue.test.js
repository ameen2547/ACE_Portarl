// ACE Operations Hub V2.1 · Phase 2 · MC/VJ LIVE queue, conflicts, replacement, confirmation
const assert = require('node:assert/strict');
const test = require('node:test');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');
const frontendSource = require('./helpers/frontend-source.js');

const IP = '1.1.1.1';
function portal() {
  const sim = createSim();
  seedPortal(sim, { vjCount: 12 });
  const roster = sim.sheets['vj mc all'];
  // MC 3 คน (คอลัมน์ Role = MC)
  ['MC A', 'MC B', 'MC C'].forEach((n, i) => roster.appendRow(['Full ' + n, n, i === 2 ? 'Bravo' : 'Alpha', 'MC', '', '10:00-18:00', '', '', '', String(5000 + i), '', '', 'Active', 'M00' + i]));
  const c = sim.context;
  const admin = c.getAdminDashboardData('Boss', '9999', 'DECEMBER 2026', IP, 'test', '', 'desktop', true);
  assert.equal(admin.success, true, admin.message);
  return { sim, c, token: admin.sessionToken };
}
const base = { date: '2026-12-21', room: 'Room 1', start: '20:00', end: '23:00', role: 'MC' };

test('overlap rule: startA < endB AND startB < endA; back-to-back is fine; overnight works', () => {
  const { c } = portal();
  const q = (date, start, end) => ({ date, start, end });
  assert.equal(c.aceQueueOverlap_(q('2026-12-21', '20:00', '22:00'), q('2026-12-21', '21:00', '23:00')), true);
  assert.equal(c.aceQueueOverlap_(q('2026-12-21', '20:00', '22:00'), q('2026-12-21', '22:00', '23:00')), false);
  assert.equal(c.aceQueueOverlap_(q('2026-12-21', '23:00', '02:00'), q('2026-12-22', '01:00', '03:00')), true, 'overnight queue spills into next business date');
  assert.equal(c.aceQueueOverlap_(q('2026-12-21', '23:00', '02:00'), q('2026-12-22', '02:00', '04:00')), false);
});

test('save creates a DRAFT, refuses the same person twice and the same room+role without force', () => {
  const { c, token } = portal();
  const a = c.saveLiveQueue({ ...base, person: 'MC A' }, token, IP, 't');
  assert.equal(a.success, true, a.message);
  assert.equal(a.queue.status, 'DRAFT');
  assert.equal(a.queue.team, 'Alpha');
  const dup = c.saveLiveQueue({ ...base, room: 'Room 2', start: '21:00', end: '22:00', person: 'MC A' }, token, IP, 't');
  assert.equal(dup.success, false);
  assert.equal(dup.conflicts[0].code, 'PERSON_OVERLAP');
  const room = c.saveLiveQueue({ ...base, person: 'MC B' }, token, IP, 't');
  assert.equal(room.success, false);
  assert.equal(room.conflicts[0].code, 'ROOM_OVERLAP');
  assert.equal(c.saveLiveQueue({ ...base, person: 'MC B', force: true }, token, IP, 't').success, true, 'room overlap can be forced');
  assert.equal(c.saveLiveQueue({ ...base, person: 'Nobody' }, token, IP, 't').success, false);
  assert.equal(c.saveLiveQueue({ ...base, person: 'MC C' }, 'bad', IP, 't').success, false);
});

test('approved leave blocks the queue', () => {
  const { sim, c, token } = portal();
  sim.addSheet('Leave_Requests', [c.ACE_LEAVE_HEADERS_.slice(), ['L1', '2026-12-01', 'M001', 'MC B', 'Alpha', 'LEAVE', 'ลาป่วย', '2026-12-21', '2026-12-21', '', '', '', 'ไม่สบาย', 'APPROVED', 'Boss', '', '']]);
  const r = c.saveLiveQueue({ ...base, room: 'Room 9', person: 'MC B' }, token, IP, 't');
  assert.equal(r.success, false);
  assert.ok(r.conflicts.some((x) => x.code === 'LEAVE'));
});

test('replacement keeps history, suggestions explain why, statuses follow the allowed flow', () => {
  const { c, token } = portal();
  const a = c.saveLiveQueue({ ...base, person: 'MC A' }, token, IP, 't').queue;
  const sug = c.suggestLiveQueuePeople({ ...base, team: 'Alpha', excludePerson: 'MC A', replacesId: a.id }, token, IP);
  assert.equal(sug.success, true, sug.message);
  assert.equal(sug.suggestions[0].person, 'MC B', 'same team ranks first');
  assert.ok(sug.suggestions[0].reasons.length >= 2);
  assert.equal(c.replaceLiveQueue(a.id, 'MC B', '', token, IP, 't').success, false, 'reason required');
  const rep = c.replaceLiveQueue(a.id, 'MC B', 'ป่วย', token, IP, 't');
  assert.equal(rep.success, true, rep.message);
  assert.equal(rep.replaced.status, 'REPLACED');
  assert.equal(rep.queue.replacesId, a.id);
  const list = c.getLiveQueue('2026-12-21', '2026-12-21', token, IP);
  assert.equal(list.queues.length, 2, 'old row is kept');
  const id = rep.queue.id;
  assert.equal(c.setLiveQueueStatus([id], 'WORKED', '', token, IP, 't').updated.length, 0, 'DRAFT cannot jump to WORKED');
  assert.equal(c.setLiveQueueStatus([id], 'PUBLISHED', '', token, IP, 't').updated.length, 1);
  assert.equal(c.setLiveQueueStatus([id], 'WORKED', '', token, IP, 't').updated.length, 1);
  const noReason = c.confirmLiveQueue([id], '', token, IP, 't');
  assert.equal(noReason.confirmed.length, 0, 'missing scan needs an exception reason');
  const ok = c.confirmLiveQueue([id], 'สแกนเสีย หัวหน้ายืนยัน', token, IP, 't');
  assert.equal(ok.confirmed.length, 1, JSON.stringify(ok.skipped));
  assert.equal(c.setLiveQueueStatus([id], 'WORKED', '', token, IP, 't').updated.length, 0, 'undo confirmation needs a reason');
  assert.equal(c.setLiveQueueStatus([id], 'LOCKED', '', token, IP, 't').updated.length, 1);
  assert.equal(c.setLiveQueueStatus([id], 'WORKED', 'x', token, IP, 't').updated.length, 0, 'locked is final');
});

test('client module is wired into menus', () => {
  assert.match(frontendSource, /function openAceLiveQueue\(/);
  assert.match(frontendSource, /'liveQueue'/);
});
