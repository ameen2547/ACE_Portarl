// =====================================================================
// 🧠 ACE OPERATIONS HUB V2.1 · Smart KPI & Predictive Analytics Engine
// (Master Prompt หัวข้อ 21 · Phase 1 / P0)
//
// หลักการ:
// - อ่านข้อมูลเดิมแบบ read-only ผ่าน getAllMonthData_ (ชีตรายเดือน + KPI_Targets
//   + vj mc all) ไม่เขียน ไม่สร้างชีต ไม่แก้สูตร KPI เดิม
// - ค่าว่าง / "-" = ไม่มีข้อมูล (null) ไม่ใช่ 0 · "0" ที่กรอกจริง = ยอดศูนย์จริง
// - วันปัจจุบัน (partial day) ไม่นับเป็นวันปิดยอด เพื่อไม่ให้อัตราเฉลี่ยต่ำเกินจริง
// - ไม่มีเป้าใน KPI_Targets = target N/A (ไม่ใช้ค่า default 100,000 ของหน้าเดิม)
// - ทุกผลลัพธ์แนบ meta: scope, period, unit, source, ruleVersion, snapshotAt
// - เปิด/ปิดด้วย Feature Flag ใน Script Property ACE_SMART_KPI_FLAG_V1
// =====================================================================
var ACE_SMART_KPI_FLAG_PROPERTY_ = 'ACE_SMART_KPI_FLAG_V1';
var ACE_SMART_KPI_RULE_VERSION_ = 'smart-kpi-1.0 (calendar-day pace)';
var ACE_SMART_KPI_ACCESS_VIEWS_ = ['smartKpi', 'overall', 'team', 'individual', 'kpiReport', 'staffReport'];

function aceSmartKpiReadFlag_() {
  var flag = { enabled: true, missingTargetMode: 'na', updatedBy: '', updatedAt: '' };
  try {
    var saved = JSON.parse(aceScriptProps_().getProperty(ACE_SMART_KPI_FLAG_PROPERTY_) || '{}');
    if (saved && saved.enabled === false) flag.enabled = false;
    if (saved && saved.missingTargetMode === 'legacy') flag.missingTargetMode = 'legacy';
    flag.updatedBy = cleanStr_(saved && saved.updatedBy);
    flag.updatedAt = cleanStr_(saved && saved.updatedAt);
  } catch (ignore) {}
  return flag;
}

function aceSmartKpiAccess_(sessionToken, ipAddress) {
  var auth = aceRequireAnySession_(sessionToken, ipAddress);
  if (!auth.success) return auth;
  if (auth.type !== 'ADMIN') return { success: false, message: 'Smart KPI เปิดให้เฉพาะแอดมิน' };
  if (auth.isSuperAdmin) return auth;
  var views = (auth.policy && auth.policy.custom) ? (auth.policy.allowedViews || []) : ACE_SMART_KPI_ACCESS_VIEWS_;
  var ok = ACE_SMART_KPI_ACCESS_VIEWS_.some(function(v) { return views.indexOf(v) >= 0; });
  if (!ok) return { success: false, message: 'บัญชีนี้ไม่มีสิทธิ์ดู Smart KPI' };
  return auth;
}

/** แปลงชื่อชีตเดือน (DECEMBER 2026 / ธันวาคม 2569 / 2026-12) เป็น {year, month} */
function aceSmartKpiMonthKey_(sheetName) {
  var name = cleanStr_(sheetName).toLowerCase().replace(/\./g, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  var en = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  var th = [['มกราคม', 'มค'], ['กุมภาพันธ์', 'กพ'], ['มีนาคม', 'มีค'], ['เมษายน', 'เมย'], ['พฤษภาคม', 'พค'], ['มิถุนายน', 'มิย'], ['กรกฎาคม', 'กค'], ['สิงหาคม', 'สค'], ['กันยายน', 'กย'], ['ตุลาคม', 'ตค'], ['พฤศจิกายน', 'พย'], ['ธันวาคม', 'ธค']];
  var year = 0, month = 0, m;
  if ((m = name.match(/^(\d{4}) (\d{1,2})$/))) { year = +m[1]; month = +m[2]; }
  else if ((m = name.match(/^(\d{1,2}) (\d{4})$/))) { year = +m[2]; month = +m[1]; }
  else {
    var parts = name.split(' ');
    var yearPart = parts.filter(function(p) { return /^\d{4}$/.test(p); })[0];
    var wordPart = parts.filter(function(p) { return !/^\d{4}$/.test(p); })[0] || '';
    year = +(yearPart || 0);
    for (var i = 0; i < 12; i++) {
      if (wordPart.indexOf(en[i]) === 0 || th[i].indexOf(wordPart) >= 0) { month = i + 1; break; }
    }
  }
  if (year > 2400) year -= 543;
  if (!year || month < 1 || month > 12) return null;
  return { year: year, month: month };
}

function aceSmartKpiParseDay_(raw) {
  var s = cleanStr_(raw);
  if (s === '' || s === '-' || s === '—' || /^n\/?a$/i.test(s)) return null;
  var n = parseDiamondVal_(s);
  if (!isFinite(n)) return null;
  if (n === 0 && !/^[\s0.,]+$/.test(s.replace(/[฿$💎]/g, ''))) return null; // ข้อความที่อ่านไม่ได้ ≠ ยอด 0
  return n;
}

function aceSmartKpiQuantile_(sorted, q) {
  if (!sorted.length) return null;
  var pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function aceSmartKpiRound_(n, digits) {
  if (n === null || n === undefined || !isFinite(n)) return null;
  var f = Math.pow(10, digits || 0);
  return Math.round(n * f) / f;
}

/**
 * ACE_SMART_KPI_PURE: คำนวณทั้งหมดจากข้อมูลที่อ่านมาแล้ว (ไม่มี I/O จึงทดสอบได้)
 * people: [{vjName, team, role, employmentStatus, target|null, daily:[raw x31], workDays, leaveDays}]
 * opts: {daysInMonth, closedDays, currentDay(0 ถ้าไม่ใช่เดือนปัจจุบัน), prevPeople(optional)}
 */
function aceSmartKpiCompute_(people, opts) {
  var D = opts.daysInMonth, closed = Math.max(0, Math.min(D, opts.closedDays)), today = opts.currentDay || 0;
  var remainingDays = Math.max(0, D - closed); // รวมวันนี้ (ถ้ายังไม่ปิด)
  var elapsedRatio = D > 0 ? closed / D : 0;
  var rows = people.map(function(p) {
    var values = [];
    for (var d = 0; d < D; d++) values.push(aceSmartKpiParseDay_(p.daily[d]));
    var closedVals = values.slice(0, closed);
    var known = closedVals.filter(function(v) { return v !== null; });
    var missingDays = [], zeroDays = [], streak = 0, maxZeroStreak = 0, currentZeroStreak = 0;
    closedVals.forEach(function(v, i) {
      if (v === null) missingDays.push(i + 1);
      if (v === 0) { zeroDays.push(i + 1); streak++; maxZeroStreak = Math.max(maxZeroStreak, streak); } else if (v !== null) streak = 0;
    });
    for (var k = closedVals.length - 1; k >= 0; k--) { if (closedVals[k] === 0) currentZeroStreak++; else if (closedVals[k] !== null) break; }
    var todayVal = today ? values[today - 1] : null;
    var actualClosed = known.reduce(function(s, v) { return s + v; }, 0);
    var actual = actualClosed + (todayVal || 0);
    var target = (p.target === null || p.target === undefined || !(p.target > 0)) ? null : p.target;
    var expected = target === null ? null : target * elapsedRatio;
    var sorted = known.slice().sort(function(a, b) { return a - b; });
    var avg = known.length ? actualClosed / known.length : null;
    var last7 = known.slice(-7);
    var avg7 = last7.length ? last7.reduce(function(s, v) { return s + v; }, 0) / last7.length : null;
    var futureDays = Math.max(0, D - closed - (today ? 1 : 0));
    var todayRemain = today ? 1 : 0; // วันนี้ใช้ยอดจริงที่มีอยู่ + ส่วนที่คาดว่าจะทำเพิ่มไม่ได้ประเมิน
    function fc(rate) { return rate === null ? null : actual + rate * futureDays + (todayRemain && todayVal === null ? rate : 0); }
    var forecast = { conservative: fc(aceSmartKpiQuantile_(sorted, 0.25)), base: fc(avg7 !== null && avg !== null ? (avg * 0.5 + avg7 * 0.5) : avg), optimistic: fc(aceSmartKpiQuantile_(sorted, 0.75)) };
    var coverage = closed ? known.length / closed : null;
    var achievement = target === null ? null : actual / target * 100;
    var pace = expected ? actual / expected * 100 : null;
    var gap = target === null ? null : Math.max(0, target - actual);
    var requiredDaily = target === null ? null : (remainingDays > 0 ? gap / remainingDays : (gap > 0 ? Infinity : 0));
    var provisional = closed === 0 || coverage === null || coverage < 0.8;
    var risk = 'na', reasons = [];
    if (target !== null) {
      if (actual >= target) risk = 'achieved';
      else if (closed === 0) risk = 'na';
      else {
        var fb = forecast.base === null ? 0 : forecast.base;
        if (pace >= 100 && fb >= target) risk = 'ontrack';
        else if (pace >= 85 || fb >= target * 0.95) risk = 'watch';
        else if (pace >= 60 || fb >= target * 0.75) risk = 'atrisk';
        else risk = 'critical';
        if (pace < 100) reasons.push('ยอดตามเวลา ' + Math.round(pace) + '%');
        if (forecast.base !== null && forecast.base < target) reasons.push('คาดการณ์สิ้นเดือน ' + Math.round(forecast.base / target * 100) + '% ของเป้า');
        if (avg !== null && requiredDaily !== Infinity && requiredDaily > avg * 1.5 && remainingDays > 0) reasons.push('ต้องทำเพิ่มวันละ ' + Math.round(requiredDaily).toLocaleString() + ' (สูงกว่าค่าเฉลี่ย ' + Math.round(requiredDaily / Math.max(avg, 1) * 100) + '%)');
      }
    }
    if (currentZeroStreak >= 3) reasons.push('ยอด 0 ติดกัน ' + currentZeroStreak + ' วันล่าสุด');
    if (missingDays.length) reasons.push('ไม่มีข้อมูล ' + missingDays.length + ' วัน');
    var activeDays = known.filter(function(v) { return v > 0; }).length;
    return {
      vjName: p.vjName, team: p.team || 'ไม่ระบุทีม', role: p.role || '-', employmentStatus: p.employmentStatus || '',
      target: target, actual: actual, actualClosed: actualClosed, todayActual: todayVal, expectedToDate: aceSmartKpiRound_(expected),
      achievementPct: aceSmartKpiRound_(achievement, 1), pacePct: aceSmartKpiRound_(pace, 1), gap: gap,
      requiredDaily: requiredDaily === Infinity ? null : aceSmartKpiRound_(requiredDaily), requiredImpossible: requiredDaily === Infinity,
      avgDaily: aceSmartKpiRound_(avg), avg7: aceSmartKpiRound_(avg7), activeDays: activeDays, knownDays: known.length,
      coveragePct: coverage === null ? null : aceSmartKpiRound_(coverage * 100, 1), consistencyPct: closed ? aceSmartKpiRound_(activeDays / closed * 100, 1) : null,
      forecast: { conservative: aceSmartKpiRound_(forecast.conservative), base: aceSmartKpiRound_(forecast.base), optimistic: aceSmartKpiRound_(forecast.optimistic) },
      forecastPct: target === null || forecast.base === null ? null : aceSmartKpiRound_(forecast.base / target * 100, 1),
      missingDays: missingDays, zeroDays: zeroDays, maxZeroStreak: maxZeroStreak, currentZeroStreak: currentZeroStreak,
      workDays: cleanStr_(p.workDays), leaveDays: cleanStr_(p.leaveDays), provisional: provisional, risk: risk, riskReasons: reasons,
      daily: values
    };
  });

  // Productivity score (0-100): 50% ความสำเร็จเทียบเป้า (สูงสุด 150%) + 30% ค่าเฉลี่ยต่อวันทำงานเทียบอันดับ + 20% ความสม่ำเสมอ
  var avgActive = rows.map(function(r) { return r.activeDays ? r.actualClosed / r.activeDays : 0; });
  var sortedAvg = avgActive.slice().sort(function(a, b) { return a - b; });
  rows.forEach(function(r, i) {
    var pctRank = sortedAvg.length > 1 ? sortedAvg.lastIndexOf(avgActive[i]) / (sortedAvg.length - 1) : 1;
    var ach = r.achievementPct === null ? null : Math.min(150, r.achievementPct) / 150;
    var cons = r.consistencyPct === null ? 0 : r.consistencyPct / 100;
    r.avgPerActiveDay = aceSmartKpiRound_(avgActive[i]);
    r.productivityScore = aceSmartKpiRound_(ach === null ? (pctRank * 0.6 + cons * 0.4) * 100 : (ach * 0.5 + pctRank * 0.3 + cons * 0.2) * 100, 1);
    r.productivityBasis = ach === null ? 'ไม่มีเป้า: 60% ค่าเฉลี่ย + 40% ความสม่ำเสมอ' : 'มาตรฐาน';
  });
  var ranking = rows.slice().sort(function(a, b) { return b.productivityScore - a.productivityScore || b.actual - a.actual; });
  ranking.forEach(function(r, i) { r.productivityRank = i + 1; });

  // Team & org summaries (denominator ชัดเจน: person-days ของคนในทีม)
  var teams = {};
  rows.forEach(function(r) {
    var t = teams[r.team] || (teams[r.team] = { team: r.team, people: 0, actual: 0, target: 0, targetPeople: 0, expected: 0, forecastBase: 0, missingCells: 0, closedCells: 0, risk: { achieved: 0, ontrack: 0, watch: 0, atrisk: 0, critical: 0, na: 0 } });
    t.people++; t.actual += r.actual; t.risk[r.risk]++;
    if (r.target !== null) { t.target += r.target; t.targetPeople++; t.expected += r.expectedToDate || 0; }
    t.forecastBase += r.forecast.base !== null ? r.forecast.base : r.actual;
    t.missingCells += r.missingDays.length; t.closedCells += closed;
  });
  var orgActual = rows.reduce(function(s, r) { return s + r.actual; }, 0);
  var teamList = Object.keys(teams).map(function(k) {
    var t = teams[k];
    t.achievementPct = t.target ? aceSmartKpiRound_(t.actual / t.target * 100, 1) : null;
    t.pacePct = t.expected ? aceSmartKpiRound_(t.actual / t.expected * 100, 1) : null;
    t.forecastPct = t.target ? aceSmartKpiRound_(t.forecastBase / t.target * 100, 1) : null;
    t.sharePct = orgActual ? aceSmartKpiRound_(t.actual / orgActual * 100, 1) : 0;
    t.coveragePct = t.closedCells ? aceSmartKpiRound_((1 - t.missingCells / t.closedCells) * 100, 1) : null;
    t.forecastBase = aceSmartKpiRound_(t.forecastBase); t.expected = aceSmartKpiRound_(t.expected);
    return t;
  }).sort(function(a, b) { return b.actual - a.actual; });

  // Contribution: Pareto (Top 20% ทำยอดกี่ %)
  var byActual = rows.slice().sort(function(a, b) { return b.actual - a.actual; });
  var topN = Math.max(1, Math.ceil(byActual.length * 0.2));
  var topShare = orgActual ? byActual.slice(0, topN).reduce(function(s, r) { return s + r.actual; }, 0) / orgActual * 100 : 0;
  var cumulative = 0;
  var contribution = byActual.map(function(r) { cumulative += r.actual; return { vjName: r.vjName, team: r.team, actual: r.actual, sharePct: orgActual ? aceSmartKpiRound_(r.actual / orgActual * 100, 2) : 0, cumulativePct: orgActual ? aceSmartKpiRound_(cumulative / orgActual * 100, 1) : 0 }; });

  // Trend: เทียบเดือนก่อน ณ วันเดียวกัน (Month-to-date)
  var trend = null;
  if (opts.prevPeople && opts.prevPeople.length) {
    var cut = Math.min(closed + (today ? 1 : 0), 31);
    var prevMap = {};
    opts.prevPeople.forEach(function(p) {
      var sum = 0, any = false;
      for (var d = 0; d < cut; d++) { var v = aceSmartKpiParseDay_(p.daily[d]); if (v !== null) { sum += v; any = true; } }
      prevMap[cleanStr_(p.vjName).toLowerCase() + '|' + cleanStr_(p.team).toLowerCase()] = any ? sum : null;
    });
    var prevTotal = Object.keys(prevMap).reduce(function(s, k) { return s + (prevMap[k] || 0); }, 0);
    rows.forEach(function(r) {
      var pv = prevMap[cleanStr_(r.vjName).toLowerCase() + '|' + cleanStr_(r.team).toLowerCase()];
      r.prevMtd = pv === undefined ? null : pv;
      r.momPct = pv ? aceSmartKpiRound_((r.actual - pv) / pv * 100, 1) : null;
    });
    trend = { dayCut: cut, prevMtdTotal: prevTotal, currentMtdTotal: orgActual, momPct: prevTotal ? aceSmartKpiRound_((orgActual - prevTotal) / prevTotal * 100, 1) : null };
  }
  var orgDaily = [];
  for (var dd = 0; dd < D; dd++) {
    var sumD = 0, anyD = false;
    rows.forEach(function(r) { if (r.daily[dd] !== null) { sumD += r.daily[dd]; anyD = true; } });
    orgDaily.push(anyD ? sumD : null);
  }

  var withTarget = rows.filter(function(r) { return r.target !== null; });
  var orgTarget = withTarget.reduce(function(s, r) { return s + r.target; }, 0);
  var orgExpected = withTarget.reduce(function(s, r) { return s + (r.expectedToDate || 0); }, 0);
  var orgActualWithTarget = withTarget.reduce(function(s, r) { return s + r.actual; }, 0);
  var sumF = function(key) { return rows.reduce(function(s, r) { return s + (r.forecast[key] !== null ? r.forecast[key] : r.actual); }, 0); };
  var riskCount = { achieved: 0, ontrack: 0, watch: 0, atrisk: 0, critical: 0, na: 0 };
  rows.forEach(function(r) { riskCount[r.risk]++; });
  var missingPeople = rows.filter(function(r) { return r.missingDays.length; }).length;
  var org = {
    people: rows.length, peopleWithTarget: withTarget.length, actual: orgActual, target: orgTarget,
    expectedToDate: aceSmartKpiRound_(orgExpected),
    achievementPct: orgTarget ? aceSmartKpiRound_(orgActualWithTarget / orgTarget * 100, 1) : null,
    pacePct: orgExpected ? aceSmartKpiRound_(orgActualWithTarget / orgExpected * 100, 1) : null,
    gap: orgTarget ? Math.max(0, orgTarget - orgActualWithTarget) : null,
    requiredDaily: orgTarget && remainingDays ? aceSmartKpiRound_(Math.max(0, orgTarget - orgActualWithTarget) / remainingDays) : null,
    forecast: { conservative: aceSmartKpiRound_(sumF('conservative')), base: aceSmartKpiRound_(sumF('base')), optimistic: aceSmartKpiRound_(sumF('optimistic')) },
    risk: riskCount, missingPeople: missingPeople, top20SharePct: aceSmartKpiRound_(topShare, 1), top20Count: topN,
    zeroStreakPeople: rows.filter(function(r) { return r.currentZeroStreak >= 3; }).length,
    noTargetPeople: rows.length - withTarget.length, daily: orgDaily
  };
  org.forecastPct = orgTarget ? aceSmartKpiRound_(org.forecast.base / orgTarget * 100, 1) : null;
  return { rows: rows, teams: teamList, org: org, contribution: contribution, trend: trend, closedDays: closed, remainingDays: remainingDays, daysInMonth: D, currentDay: today };
}
// ACE_SMART_KPI_PURE_END

function aceSmartKpiPeriod_(monthName, now) {
  var key = aceSmartKpiMonthKey_(monthName);
  if (!key) return null;
  var daysInMonth = new Date(key.year, key.month, 0).getDate();
  var bkk = Utilities.formatDate(now || new Date(), 'Asia/Bangkok', 'yyyy-MM-dd').split('-').map(Number);
  var cmp = (key.year - bkk[0]) * 12 + (key.month - bkk[1]);
  var closed = cmp < 0 ? daysInMonth : (cmp > 0 ? 0 : bkk[2] - 1);
  return { year: key.year, month: key.month, daysInMonth: daysInMonth, closedDays: closed, currentDay: cmp === 0 ? bkk[2] : 0, state: cmp < 0 ? 'closed' : (cmp > 0 ? 'future' : 'current') };
}

var ACE_SMART_KPI_LEGACY_DEFAULT_TARGET_ = 100000; // ค่าเดียวกับหน้าเดิม (getAllMonthData_)

function aceSmartKpiPeople_(month, ss, filterAuth, missingTargetMode) {
  var data = getAllMonthData_(month, { spreadsheet: ss });
  if (!data || data.success === false) return { error: data && data.message ? data.message : 'อ่านข้อมูลเดือนไม่สำเร็จ' };
  var kpiMap = getKPIMap_(month, ss);
  var list = (data.list || []).filter(function(item) {
    if (!filterAuth || filterAuth.isSuperAdmin || !filterAuth.policy) return true;
    return adminTeamAllowed_(filterAuth.policy, item.team) && adminVjAllowed_(filterAuth.policy, item.vjName, item.team);
  });
  return {
    people: list.map(function(item) {
      var key = cleanStr_(item.vjName).toLowerCase();
      return { vjName: item.vjName, team: item.team, role: item.role, employmentStatus: item.employmentStatus, target: kpiMap[key] !== undefined ? kpiMap[key] : (missingTargetMode === 'legacy' ? ACE_SMART_KPI_LEGACY_DEFAULT_TARGET_ : null), targetIsDefault: kpiMap[key] === undefined, daily: item.dailyEarnings || [], workDays: item.workDays, leaveDays: item.leaveDays, legacyCurrent: item.currentDiamond };
    })
  };
}

function aceSmartKpiPrevMonth_(month, ss) {
  var key = aceSmartKpiMonthKey_(month);
  if (!key) return '';
  var py = key.month === 1 ? key.year - 1 : key.year, pm = key.month === 1 ? 12 : key.month - 1;
  var months = getAvailableMonths_(ss);
  for (var i = 0; i < months.length; i++) {
    var k = aceSmartKpiMonthKey_(months[i]);
    if (k && k.year === py && k.month === pm) return months[i];
  }
  return '';
}

/** RPC: วิเคราะห์ Smart KPI ของเดือนที่เลือก (read-only) */
function getSmartKpiAnalytics(selectedMonth, sessionToken, ipAddress) {
  return aceSafeEndpoint_('วิเคราะห์ Smart KPI', function() {
    var auth = aceSmartKpiAccess_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var flag = aceSmartKpiReadFlag_();
    if (!flag.enabled && !auth.isSuperAdmin) return { success: false, disabled: true, message: 'Smart KPI ถูกปิดชั่วคราวโดย Super Admin' };
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var months = getAvailableMonths_(ss);
    var month = cleanStr_(selectedMonth) || months[0] || '';
    if (!month || months.indexOf(month) < 0) return { success: false, message: 'ไม่พบชีตประจำเดือน: ' + (month || '-') };
    var period = aceSmartKpiPeriod_(month);
    if (!period) return { success: false, message: 'อ่านเดือน/ปีจากชื่อชีตไม่ได้: ' + month };
    var cur = aceSmartKpiPeople_(month, ss, auth, flag.missingTargetMode);
    if (cur.error) return { success: false, message: cur.error };
    var prevMonth = aceSmartKpiPrevMonth_(month, ss);
    var prev = prevMonth ? aceSmartKpiPeople_(prevMonth, ss, auth, flag.missingTargetMode) : null;
    var result = aceSmartKpiCompute_(cur.people, { daysInMonth: period.daysInMonth, closedDays: period.closedDays, currentDay: period.currentDay, prevPeople: prev && !prev.error ? prev.people : null });
    // Data parity: ยอดรวมรายวันเทียบกับคอลัมน์ Monthly ของหน้าเดิม (ไม่แก้ค่าเดิม แค่รายงาน)
    var parity = cur.people.map(function(p, i) {
      var row = result.rows[i];
      var full = row.daily.reduce(function(s, v) { return s + (v || 0); }, 0);
      return { vjName: p.vjName, team: p.team, legacyMonthly: p.legacyCurrent, dailySum: full, diff: (p.legacyCurrent || 0) - full };
    }).filter(function(x) { return Math.abs(x.diff) > 0.5; });
    return {
      success: true, flag: flag, canToggle: !!auth.isSuperAdmin, months: months, month: month, prevMonth: prevMonth,
      meta: {
        scope: auth.isSuperAdmin || !(auth.policy && auth.policy.custom && auth.policy.allowedTeams && auth.policy.allowedTeams.length) ? 'ทั้งองค์กร' : 'ทีมที่มีสิทธิ์: ' + auth.policy.allowedTeams.join(', '),
        period: month + ' (' + period.daysInMonth + ' วัน · ' + (period.state === 'current' ? 'ปิดยอดแล้ว ' + period.closedDays + ' วัน + วันนี้ยังไม่ปิด' : period.state === 'closed' ? 'ปิดเดือนแล้ว' : 'ยังไม่เริ่ม') + ')',
        unit: 'เพชร (Diamonds)', source: 'ชีต "' + month + '" คอลัมน์รายวัน + KPI_Targets (อ่านอย่างเดียว)',
        ruleVersion: ACE_SMART_KPI_RULE_VERSION_ + (flag.missingTargetMode === 'legacy' ? ' · ไม่มีเป้า=100,000' : ' · ไม่มีเป้า=N/A'), snapshotAt: Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss'),
        timezone: 'Asia/Bangkok', state: period.state, provisional: result.org.missingPeople > 0 || period.state === 'current'
      },
      result: result, parity: parity.slice(0, 200), parityCount: parity.length
    };
  });
}

/** RPC: Super Admin เปิด/ปิด Smart KPI (Feature Flag) */
function setSmartKpiFeatureFlag(enabled, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('ตั้งค่า Smart KPI', function() {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (!auth.isSuperAdmin) return { success: false, message: 'เฉพาะ Super Admin เท่านั้น' };
    var current = aceSmartKpiReadFlag_();
    var opts = (enabled && typeof enabled === 'object') ? enabled : { enabled: !!enabled };
    var value = { enabled: opts.enabled === undefined ? current.enabled : !!opts.enabled, missingTargetMode: opts.missingTargetMode === 'legacy' ? 'legacy' : (opts.missingTargetMode === 'na' ? 'na' : current.missingTargetMode), updatedBy: auth.session.userName, updatedAt: Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm') };
    aceScriptProps_().setProperty(ACE_SMART_KPI_FLAG_PROPERTY_, JSON.stringify(value));
    writeLog_('ADMIN', auth.session.userName, 'SMART_KPI_FLAG', 'Smart KPI ' + (value.enabled ? 'เปิด' : 'ปิด') + ' · ไม่มีเป้า=' + (value.missingTargetMode === 'legacy' ? '100,000' : 'N/A'), ipAddress, deviceInfo);
    return { success: true, flag: value };
  });
}
