// =====================================================================
// 📈 สรุปการใช้งานระบบ (อ่านจากชีต Logs)
// - ใช้ในแผง "สุขภาพระบบ" (Super Admin) และหัวข้อ "การใช้งานระบบ" ในรายงานอีเมล
// - อ่านเฉพาะแถวท้ายชีต (ล่าสุด) ไม่เกิน ACE_USAGE_MAX_ROWS_ เพื่อไม่ให้ช้า
// =====================================================================
var ACE_USAGE_MAX_ROWS_ = 20000;
var ACE_USAGE_CACHE_SECONDS_ = 300;

function aceUsageLogRows_(startKey, endKey) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, 'Logs') || aceSheetByName_(ss, 'LOGS') || aceSheetByName_(ss, 'logs');
  if (!sheet) return { rows: [], truncated: false };
  var last = sheet.getLastRow();
  if (last < 2) return { rows: [], truncated: false };
  var count = Math.min(last - 1, ACE_USAGE_MAX_ROWS_);
  var values = sheet.getRange(last - count + 1, 1, count, 7).getDisplayValues();
  var rows = values.filter(function(r) { var d = String(r[0]).slice(0, 10); return d >= startKey && d <= endKey; });
  var oldest = count ? String(values[0][0]).slice(0, 10) : '';
  return { rows: rows, truncated: count < last - 1 && oldest > startKey };
}

function aceUsageDevice_(info) {
  var s = String(info || '').toLowerCase();
  if (!s || s === '-') return 'ไม่ระบุ';
  if (/iphone|android|mobile|ipad|tablet/.test(s)) return 'มือถือ/แท็บเล็ต';
  if (/electron|desktop app|ace-portal/.test(s)) return 'แอปเดสก์ท็อป';
  return 'คอมพิวเตอร์ (เบราว์เซอร์)';
}

/** สรุปการใช้งานช่วง startKey..endKey (yyyy-MM-dd) */
function aceUsageSummary_(startKey, endKey) {
  var data = aceUsageLogRows_(startKey, endKey);
  var users = {}, actions = {}, pages = {}, hours = [], days = {}, devices = {}, perUser = {};
  for (var h = 0; h < 24; h++) hours.push(0);
  var logins = 0, failed = 0;
  data.rows.forEach(function(r) {
    var type = String(r[1] || 'SYSTEM').toUpperCase(), name = String(r[2] || '-'), action = String(r[3] || '-'), day = String(r[0]).slice(0, 10);
    if (type === 'SYSTEM' || name === '-') { actions[action] = (actions[action] || 0) + 1; return; }
    var key = type + '|' + name;
    users[key] = type;
    perUser[key] = (perUser[key] || 0) + 1;
    actions[action] = (actions[action] || 0) + 1;
    if (!days[day]) days[day] = {};
    days[day][key] = 1;
    var hour = Number(String(r[0]).slice(11, 13));
    if (hour >= 0 && hour < 24) hours[hour]++;
    if (action === 'LOGIN_SUCCESS') { logins++; var dev = aceUsageDevice_(r[6]); devices[dev] = (devices[dev] || 0) + 1; }
    if (action === 'LOGIN_FAILED') failed++;
    if (action === 'UI_ACTIVITY' || action === 'USER_ACTIVITY') {
      var page = String(r[4] || '').split(' · ')[0].trim();
      if (page) pages[page] = (pages[page] || 0) + 1;
    }
  });
  var top = function(obj, n) { return Object.keys(obj).map(function(k) { return { name: k, count: obj[k] }; }).sort(function(a, b) { return b.count - a.count; }).slice(0, n); };
  var byType = {};
  Object.keys(users).forEach(function(k) { byType[users[k]] = (byType[users[k]] || 0) + 1; });
  var dayList = Object.keys(days).sort().map(function(d) { return { day: d, users: Object.keys(days[d]).length }; });
  var avgDaily = dayList.length ? Math.round(dayList.reduce(function(s, d) { return s + d.users; }, 0) / dayList.length * 10) / 10 : 0;
  var peak = hours.indexOf(Math.max.apply(null, hours));
  return {
    available: true, start: startKey, end: endKey, truncated: data.truncated,
    events: data.rows.length, activeUsers: Object.keys(users).length, byType: byType,
    logins: logins, failedLogins: failed, avgDailyUsers: avgDaily, peakHour: data.rows.length ? peak : null,
    hours: hours, days: dayList, devices: top(devices, 5),
    topActions: top(actions, 10), topPages: top(pages, 10),
    topUsers: top(perUser, 10).map(function(u) { var p = u.name.split('|'); return { type: p[0], name: p.slice(1).join('|'), count: u.count }; })
  };
}

/** หัวข้อในรายงานอีเมล */
function aceBuildUsageSection_(period) {
  return aceUsageSummary_(period.start, period.end);
}

/** แผงสุขภาพระบบ: สรุปการใช้งานย้อนหลัง N วัน (1–90) */
function getUsageStatsForAdmin(days, sessionToken, ipAddress) {
  return aceSafeEndpoint_('สรุปการใช้งาน', function() {
    var auth = requireSuperAdminSession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var n = Math.max(1, Math.min(90, Math.floor(Number(days) || 7)));
    var cacheKey = 'ACE_USAGE_STATS_' + n;
    var cache = CacheService.getScriptCache();
    var hit = cache.get(cacheKey);
    if (hit) { try { return JSON.parse(hit); } catch (ignore) {} }
    var todayKey = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
    var startKey = Utilities.formatDate(new Date(Date.now() - (n - 1) * 86400000), 'Asia/Bangkok', 'yyyy-MM-dd');
    var out = aceUsageSummary_(startKey, todayKey);
    out.success = true; out.rangeDays = n;
    out.generatedAt = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm');
    try { cache.put(cacheKey, JSON.stringify(out), ACE_USAGE_CACHE_SECONDS_); } catch (ignore) {}
    return out;
  });
}
