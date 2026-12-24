// ------------------------------------------
// 📜 บันทึกการยอมรับนโยบายความเป็นส่วนตัว + ข้อกำหนดการใช้งาน
// หน้าเว็บเรียกหลังเข้าสู่ระบบสำเร็จ เมื่อผู้ใช้ติ๊กยอมรับฉบับนั้นครั้งแรกบนเครื่องนั้น
// เก็บใน Logs และ Audit_Log (ชื่อผู้ใช้อ่านจาก session ไม่เชื่อค่าจากหน้าเว็บ)
// ------------------------------------------

/** payload: { version, language } */
function recordLegalAcceptance(payload, sessionToken, ipAddress, deviceInfo) {
  try {
    var auth = aceRequireAnySession_(sessionToken, ipAddress);
    if (!auth.success) return auth;
    payload = payload || {};
    var version = cleanStr_(payload.version);
    if (!/^\d{1,3}(\.\d{1,3}){0,2}$/.test(version)) return { success: false, message: 'เลขฉบับนโยบายไม่ถูกต้อง' };
    var language = ['th', 'en', 'zh'].indexOf(payload.language) >= 0 ? payload.language : 'th';
    writeLog_(auth.type, auth.session.userName, 'LEGAL_ACCEPTED',
      'รับทราบนโยบายความเป็นส่วนตัวและยอมรับข้อกำหนดการใช้งาน ฉบับ ' + version + ' · ภาษา ' + language,
      cleanStr_(ipAddress).slice(0, 60), cleanStr_(deviceInfo).slice(0, 200));
    return { success: true, version: version };
  } catch (err) {
    aceCaptureServerError_(err);
    return { success: false, message: 'บันทึกการยอมรับไม่สำเร็จ' };
  }
}
