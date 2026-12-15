// =====================================================================
// 🎯 เป้าคะแนนขั้นต่ำต่อวัน + 🏆 กิจกรรมเมื่อทำยอดถึงเป้า
// - แอดมินตั้ง "ยอดขั้นต่ำต่อวัน" (เพชร) ยอดรายวันที่ต่ำกว่าจะแสดงเป็นสีแดง ถึงแล้วเป็นสีเขียว
// - แอดมินเพิ่มกิจกรรม/รางวัลได้ แต่ละกิจกรรมมียอดที่ต้องทำในวันนั้น (ไม่กรอก = ใช้ยอดขั้นต่ำ)
// - VJ ดูกิจกรรมได้ในแท็บ "กิจกรรมเป้ารายวัน" รายละเอียดเปิดให้ดูเมื่อทำยอดถึงแล้ว
// - เก็บใน Script Properties (ข้อมูลไม่มาก ไม่ต้องสร้างชีตใหม่)
// =====================================================================
var ACE_DAILY_TARGET_PROPERTY_ = 'ACE_DAILY_TARGET_V1';
var ACE_DAILY_TARGET_MAX_ACTIVITIES_ = 30;
var ACE_DAILY_TARGET_MAX_VALUE_ = 1e9;

function aceDefaultDailyTarget_() {
  return { minDaily: 0, activities: [], updatedBy: '', updatedAt: '' };
}

/** ทำความสะอาด/ตรวจค่าที่ส่งมา คืน {error} หรือ {value} (แยกออกมาเพื่อทดสอบ) */
function aceNormalizeDailyTarget_(payload) {
  payload = payload || {};
  var toInt = function(v) { var n = Number(String(v === undefined || v === null ? '' : v).replace(/,/g, '').trim() || 0); return n; };
  var minDaily = toInt(payload.minDaily);
  if (!(minDaily >= 0) || Math.floor(minDaily) !== minDaily || minDaily > ACE_DAILY_TARGET_MAX_VALUE_) return { error: 'ยอดขั้นต่ำต่อวันต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป (0 = ปิด)' };
  var list = Array.isArray(payload.activities) ? payload.activities : [];
  if (list.length > ACE_DAILY_TARGET_MAX_ACTIVITIES_) return { error: 'เพิ่มกิจกรรมได้สูงสุด ' + ACE_DAILY_TARGET_MAX_ACTIVITIES_ + ' รายการ' };
  var activities = [];
  for (var i = 0; i < list.length; i++) {
    var a = list[i] || {};
    var title = cleanStr_(a.title).slice(0, 120);
    var detail = cleanStr_(a.detail).slice(0, 1000);
    if (!title && !detail) continue;
    if (!title) return { error: 'กิจกรรมที่ ' + (i + 1) + ': กรอกชื่อกิจกรรม' };
    var target = toInt(a.target);
    if (!(target >= 0) || Math.floor(target) !== target || target > ACE_DAILY_TARGET_MAX_VALUE_) return { error: 'กิจกรรม "' + title + '": ยอดที่ต้องทำต้องเป็นจำนวนเต็มตั้งแต่ 0 (0 = ใช้ยอดขั้นต่ำต่อวัน)' };
    var id = cleanStr_(a.id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || ('a' + Date.now().toString(36) + i);
    activities.push({ id: id, title: title, detail: detail, target: target });
  }
  return { value: { minDaily: minDaily, activities: activities } };
}

function aceReadDailyTarget_() {
  var s = aceDefaultDailyTarget_();
  try {
    var saved = JSON.parse(aceScriptProps_().getProperty(ACE_DAILY_TARGET_PROPERTY_) || '{}');
    var n = aceNormalizeDailyTarget_(saved);
    if (n.value) { s.minDaily = n.value.minDaily; s.activities = n.value.activities; }
    s.updatedBy = cleanStr_(saved.updatedBy); s.updatedAt = cleanStr_(saved.updatedAt);
  } catch (ignore) {}
  return s;
}

function getDailyTargetSettings(sessionToken, ipAddress) {
  return aceSafeEndpoint_('โหลดเป้ารายวัน', function() {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    var s = aceReadDailyTarget_();
    return { success: true, canEdit: auth.type === 'ADMIN', minDaily: s.minDaily, activities: s.activities, updatedBy: auth.type === 'ADMIN' ? s.updatedBy : '', updatedAt: s.updatedAt };
  });
}

function saveDailyTargetSettings(payload, sessionToken, ipAddress, deviceInfo) {
  return aceSafeEndpoint_('บันทึกเป้ารายวัน', function() {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    if (auth.type !== 'ADMIN') return { success: false, message: 'เฉพาะแอดมินเท่านั้นที่ตั้งเป้ารายวันได้' };
    var n = aceNormalizeDailyTarget_(payload);
    if (n.error) return { success: false, message: n.error };
    var before = aceReadDailyTarget_();
    var value = n.value;
    value.updatedBy = auth.session.userName;
    value.updatedAt = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm');
    aceScriptProps_().setProperty(ACE_DAILY_TARGET_PROPERTY_, JSON.stringify(value));
    writeLog_('ADMIN', auth.session.userName, 'DAILY_TARGET_UPDATED', 'ยอดขั้นต่ำต่อวัน ' + before.minDaily + ' → ' + value.minDaily + ' · กิจกรรม ' + before.activities.length + ' → ' + value.activities.length + ' รายการ', ipAddress, deviceInfo);
    return { success: true, message: 'บันทึกเป้ารายวันแล้ว', minDaily: value.minDaily, activities: value.activities, updatedBy: value.updatedBy, updatedAt: value.updatedAt, canEdit: true };
  });
}
