#!/usr/bin/env node
// Estimate server time of the main data calls by counting Apps Script service
// calls in a simulator (see tests/helpers/gas-sim.js for the latency model).
//   node scripts/bench-data.cjs            print a table for the current code.gs
//   node scripts/bench-data.cjs --json     print JSON (used to compare versions)
//   node scripts/bench-data.cjs --source old/code.gs   measure another build
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createSim, seedPortal } = require('../tests/helpers/gas-sim.js');

function arg(name) { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; }
const sourcePath = arg('--source');
const source = sourcePath ? fs.readFileSync(path.resolve(sourcePath), 'utf8') : undefined;

function run() {
  const sim = createSim({ source });
  seedPortal(sim);
  const c = sim.context;
  const ip = '1.1.1.1';
  const admin = c.getAdminDashboardData('Boss', '9999', 'DECEMBER 2026', ip, 'bench', '', 'desktop', true);
  const vj = c.verifyAndGetPersonalData('VJ5', '1005', 'DECEMBER 2026', ip, 'bench', '', 'desktop', 'E0005');
  if (!admin.success || !vj.success) throw new Error('login failed: ' + (admin.message || vj.message));
  const dropDataCache = () => { Array.from(sim.cache.keys()).forEach(k => { if (k.indexOf('ACE_SESSION_') !== 0) sim.cache.delete(k); }); };
  const scenarios = [
    ['admin: เปิดแดชบอร์ด (กลับเข้าเว็บ)', () => c.getAdminDashboardData('', '', 'DECEMBER 2026', ip, 'bench', admin.sessionToken, 'desktop', true)],
    ['admin: ข้อมูลเสริม (เข้า-ออกงาน/ประกาศ)', () => c.getAdminDashboardExtras(admin.sessionToken, ip, 'DECEMBER 2026')],
    ['admin: อันดับ VJ', () => c.getMonthlyVjRanking('DECEMBER 2026', admin.sessionToken, ip)],
    ['vj: เปิดแดชบอร์ด (กลับเข้าเว็บ)', () => c.verifyAndGetPersonalData('', '', 'DECEMBER 2026', ip, 'bench', vj.sessionToken, 'desktop', '')],
    ['vj: อันดับ VJ', () => c.getMonthlyVjRanking('DECEMBER 2026', vj.sessionToken, ip)],
    ['vj: ปฏิทินกะ', () => c.getShiftCalendar('2026-12', vj.sessionToken, ip)],
    ['vj: คำขอลาของฉัน', () => c.getMyLeaveRequests(vj.sessionToken, ip)],
    ['vj: โปรไฟล์ของฉัน', () => c.getMyProfile(vj.sessionToken, ip)],
    ['vj: กระดิ่งแจ้งเตือน', () => c.getMyNotifications(vj.sessionToken, ip)],
    ['admin: กระดิ่งแจ้งเตือน', () => c.getMyNotifications(admin.sessionToken, ip)]
  ];
  const results = [];
  scenarios.forEach(([name, fn]) => {
    dropDataCache();
    sim.newExecution(); sim.reset();
    const r1 = fn();
    if (!r1 || r1.success === false) throw new Error(name + ': ' + (r1 && r1.message));
    const cold = sim.snapshot();
    sim.newExecution(); sim.reset();
    fn();
    const warm = sim.snapshot();
    results.push({ name, cold, warm });
  });
  return results;
}

// เข้าสู่ระบบด้วยรหัสผ่าน: แคชว่าง vs หลังหน้าเข้าสู่ระบบอุ่นแคชไว้ (warmPortalCache)
function runLogins() {
  const out = [];
  [['vj: เข้าสู่ระบบ', c => c.verifyAndGetPersonalData('VJ5', '1005', 'DECEMBER 2026', '1.1.1.1', 'bench', '', 'desktop', 'E0005')],
   ['admin: เข้าสู่ระบบ', c => c.getAdminDashboardData('Boss', '9999', 'DECEMBER 2026', '1.1.1.1', 'bench', '', 'desktop', true)]].forEach(([name, fn]) => {
    const row = { name };
    [false, true].forEach(warm => {
      const sim = createSim({ source });
      seedPortal(sim);
      fn(sim.context);
      Array.from(sim.cache.keys()).forEach(k => { if (k.indexOf('ACE_SESSION_') !== 0) sim.cache.delete(k); });
      sim.newExecution(); sim.reset();
      if (warm && typeof sim.context.warmPortalCache === 'function') { sim.context.warmPortalCache('DECEMBER 2026'); sim.newExecution(); sim.reset(); }
      if (!fn(sim.context).success) throw new Error(name + ' failed');
      row[warm ? 'warm' : 'cold'] = sim.snapshot();
    });
    out.push(row);
  });
  return out;
}

const results = run();
const logins = runLogins();
if (process.argv.includes('--json')) { console.log(JSON.stringify({ results, logins }, null, 2)); process.exit(0); }
const pad = (s, n) => String(s).padEnd(n);
console.log(pad('การเรียก', 42) + pad('อ่านชีต(เย็น)', 14) + pad('ms(เย็น)', 10) + pad('อ่านชีต(อุ่น)', 14) + 'ms(อุ่น)');
results.forEach(r => console.log(pad(r.name, 42) + pad(r.cold.sheetRead + '+' + r.cold.sheetMeta, 14) + pad(r.cold.estimatedMs, 10) + pad(r.warm.sheetRead + '+' + r.warm.sheetMeta, 14) + r.warm.estimatedMs));
console.log('');
console.log(pad('เข้าสู่ระบบ', 42) + pad('แคชว่าง ms', 14) + 'หลังอุ่นแคช ms');
logins.forEach(r => console.log(pad(r.name, 42) + pad(r.cold.estimatedMs, 14) + r.warm.estimatedMs));
