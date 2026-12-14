
// ============================================================
// ⚡ ตรวจสอบ performance (เซิร์ฟเวอร์ · หน้าเว็บ · แอปเดสก์ท็อป)
// เก็บสถิติแบบรวมยอดรายชั่วโมงใน CacheService (เก็บได้สูงสุด 6 ชม.) ไม่เขียนชีต
// จึงไม่เพิ่มภาระกับไฟล์ข้อมูล
// ============================================================
var ACE_PERF_HOURS_ = 6;
var ACE_PERF_MAX_KEYS_ = 80;
var ACE_PERF_SLOW_MS_ = 3000;

function acePerfHourKey_(prefix, date) {
  return prefix + Utilities.formatDate(date || new Date(), 'Asia/Bangkok', 'yyyyMMddHH');
}

function acePerfAdd_(bucket, name, ms, failed) {
  name = String(name || '?').slice(0, 60);
  ms = Math.max(0, Math.min(600000, Number(ms) || 0));
  var row = bucket[name];
  if (!row) {
    if (Object.keys(bucket).length >= ACE_PERF_MAX_KEYS_) return;
    row = bucket[name] = { n: 0, ms: 0, max: 0, err: 0, slow: 0 };
  }
  row.n++; row.ms += ms; if (ms > row.max) row.max = ms;
  if (failed) row.err++;
  if (ms >= ACE_PERF_SLOW_MS_) row.slow++;
}

function acePerfUpdate_(key, mutate) {
  try {
    var cache = CacheService.getScriptCache();
    var raw = cache.get(key), data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch (ignore) { data = {}; }
    mutate(data);
    var text = JSON.stringify(data);
    if (text.length < 90000) cache.put(key, text, ACE_PERF_HOURS_ * 3600);
  } catch (ignore) {}
}

/** บันทึกเวลาทำงานของฟังก์ชันฝั่งเซิร์ฟเวอร์ (เรียกจาก aceSafeEndpoint_) */
function aceRecordServerPerf_(label, ms, failed) {
  // ค่าปกติสุ่มเก็บ 1 ใน 3 (ถ่วงน้ำหนัก x3) เพื่อลดการเขียนแคช ส่วนที่ช้า/ผิดพลาดเก็บทุกครั้ง
  var weight = 1;
  if (!failed && ms < ACE_PERF_SLOW_MS_) {
    if (Math.random() > 1 / 3) return;
    weight = 3;
  }
  acePerfUpdate_(acePerfHourKey_('ACE_PERF_S_'), function(data) {
    for (var i = 0; i < weight; i++) acePerfAdd_(data, label, ms, failed && i === 0);
  });
}

/** หน้าเว็บ/แอปส่งสรุป performance มาเป็นระยะ (ต้องมีเซสชันที่ยังใช้งานได้) */
function aceReportClientPerf(sessionToken, payload) {
  try {
    if (!sessionToken || !readSession_(sessionToken)) return { success: false };
    if (!payload || typeof payload !== 'object') return { success: false };
    var platform = ['web', 'mobile', 'app'].indexOf(String(payload.platform)) >= 0 ? String(payload.platform) : 'web';
    acePerfUpdate_(acePerfHourKey_('ACE_PERF_C_'), function(data) {
      data.calls = data.calls || {};
      data.page = data.page || {};
      data.platforms = data.platforms || {};
      data.platforms[platform] = (data.platforms[platform] || 0) + 1;
      var calls = payload.calls && typeof payload.calls === 'object' ? payload.calls : {};
      Object.keys(calls).slice(0, ACE_PERF_MAX_KEYS_).forEach(function(fn) {
        var c = calls[fn] || {}, n = Math.min(500, Math.max(0, Math.floor(Number(c.n) || 0)));
        if (!n) return;
        var row = data.calls[fn];
        if (!row) {
          if (Object.keys(data.calls).length >= ACE_PERF_MAX_KEYS_) return;
          row = data.calls[String(fn).slice(0, 60)] = { n: 0, ms: 0, max: 0, err: 0, slow: 0 };
        }
        row.n += n;
        row.ms += Math.min(n * 600000, Math.max(0, Number(c.ms) || 0));
        row.max = Math.max(row.max, Math.min(600000, Number(c.max) || 0));
        row.err += Math.min(n, Math.max(0, Math.floor(Number(c.err) || 0)));
        row.slow += Math.min(n, Math.max(0, Math.floor(Number(c.slow) || 0)));
      });
      var metric = function(key, value) {
        value = Number(value);
        if (!isFinite(value) || value < 0 || value > 600000) return;
        acePerfAdd_(data.page, platform + ':' + key, value, false);
      };
      var p = payload.page || {};
      ['load', 'domReady', 'firstData', 'longTaskMs', 'heapMB'].forEach(function(k) { if (p[k] !== undefined && p[k] !== null) metric(k, p[k]); });
      var a = payload.app || {};
      ['startupMs', 'firstPaintMs', 'memoryMB', 'cpuPercent'].forEach(function(k) { if (a[k] !== undefined && a[k] !== null) metric(k, a[k]); });
      if (a.version) data.appVersions = (function(v) { v[String(a.version).slice(0, 20)] = (v[String(a.version).slice(0, 20)] || 0) + 1; return v; })(data.appVersions || {});
    });
    return { success: true };
  } catch (err) {
    return { success: false };
  }
}

function acePerfMerge_(target, source) {
  Object.keys(source || {}).forEach(function(k) {
    var s = source[k], t = target[k] || (target[k] = { n: 0, ms: 0, max: 0, err: 0, slow: 0 });
    t.n += s.n || 0; t.ms += s.ms || 0; t.max = Math.max(t.max, s.max || 0); t.err += s.err || 0; t.slow += s.slow || 0;
  });
  return target;
}

function acePerfRows_(map) {
  return Object.keys(map).map(function(k) {
    var r = map[k];
    return { name: k, count: r.n, avgMs: r.n ? Math.round(r.ms / r.n) : 0, maxMs: Math.round(r.max), errors: r.err, slow: r.slow };
  }).sort(function(a, b) { return b.avgMs * b.count - a.avgMs * a.count; });
}

/** วัดความเร็วบริการหลักของ Apps Script ตอนนี้ */
function acePerfProbe_() {
  var probes = [];
  var time = function(label, work) {
    var t = Date.now(), ok = true, note = '';
    try { note = work() || ''; } catch (err) { ok = false; note = aceErrorText_ ? aceErrorText_(err) : String(err); }
    probes.push({ label: label, ms: Date.now() - t, ok: ok, note: String(note) });
  };
  time('เปิดไฟล์ Google Sheets', function() { var ss = SpreadsheetApp.getActiveSpreadsheet(); return ss ? ss.getSheets().length + ' ชีต' : ''; });
  time('อ่าน/เขียนแคช', function() { var c = CacheService.getScriptCache(); c.put('ACE_PERF_PROBE', '1', 30); c.get('ACE_PERF_PROBE'); return ''; });
  time('อ่าน Script Properties', function() { return Object.keys(PropertiesService.getScriptProperties().getProperties()).length + ' ค่า'; });
  time('ขอ Lock', function() { var l = LockService.getScriptLock(); if (l.tryLock(5000)) { l.releaseLock(); return 'ได้'; } return 'รอนาน'; });
  return probes;
}

function getPerformanceReportForAdmin(sessionToken, ipAddress) {
  return aceSafeEndpoint_('ตรวจ performance', function() {
    var auth = requireSuperAdminSession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var cache = CacheService.getScriptCache(), now = new Date(), keys = [], hours = [];
    for (var h = ACE_PERF_HOURS_ - 1; h >= 0; h--) {
      var d = new Date(now.getTime() - h * 3600000);
      hours.push(Utilities.formatDate(d, 'Asia/Bangkok', 'HH:00'));
      keys.push(acePerfHourKey_('ACE_PERF_S_', d), acePerfHourKey_('ACE_PERF_C_', d));
    }
    var got = cache.getAll(keys), server = {}, calls = {}, page = {}, platforms = {}, versions = {}, timeline = [];
    for (var i = 0; i < hours.length; i++) {
      var s = {}, c = {};
      try { s = JSON.parse(got[keys[i * 2]] || '{}'); } catch (ignore) {}
      try { c = JSON.parse(got[keys[i * 2 + 1]] || '{}'); } catch (ignore) {}
      acePerfMerge_(server, s);
      acePerfMerge_(calls, c.calls);
      acePerfMerge_(page, c.page);
      Object.keys(c.platforms || {}).forEach(function(k) { platforms[k] = (platforms[k] || 0) + c.platforms[k]; });
      Object.keys(c.appVersions || {}).forEach(function(k) { versions[k] = (versions[k] || 0) + c.appVersions[k]; });
      var hs = acePerfMerge_({}, s), sum = { n: 0, ms: 0 }, hc = acePerfMerge_({}, c.calls), csum = { n: 0, ms: 0 };
      Object.keys(hs).forEach(function(k) { sum.n += hs[k].n; sum.ms += hs[k].ms; });
      Object.keys(hc).forEach(function(k) { csum.n += hc[k].n; csum.ms += hc[k].ms; });
      timeline.push({ hour: hours[i], serverCalls: sum.n, serverAvgMs: sum.n ? Math.round(sum.ms / sum.n) : 0, clientCalls: csum.n, clientAvgMs: csum.n ? Math.round(csum.ms / csum.n) : 0 });
    }
    return {
      success: true,
      generatedAt: Utilities.formatDate(now, 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss'),
      windowHours: ACE_PERF_HOURS_,
      slowMs: ACE_PERF_SLOW_MS_,
      probes: acePerfProbe_(),
      server: acePerfRows_(server).slice(0, 40),
      calls: acePerfRows_(calls).slice(0, 40),
      page: acePerfRows_(page),
      platforms: platforms,
      appVersions: versions,
      timeline: timeline
    };
  });
}

function clearPerformanceStatsForAdmin(sessionToken, ipAddress) {
  return aceSafeEndpoint_('ล้างสถิติ performance', function() {
    var auth = requireSuperAdminSession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var keys = [], now = Date.now();
    for (var h = 0; h < ACE_PERF_HOURS_ + 1; h++) {
      var d = new Date(now - h * 3600000);
      keys.push(acePerfHourKey_('ACE_PERF_S_', d), acePerfHourKey_('ACE_PERF_C_', d));
    }
    CacheService.getScriptCache().removeAll(keys);
    return { success: true };
  });
}
