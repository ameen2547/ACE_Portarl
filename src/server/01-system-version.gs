// ------------------------------------------
// 🚀 DYNAMIC SYSTEM VERSION & UPDATE RELEASE INFO
// ------------------------------------------

function getOrCreateSystemVersionSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = aceSheetByName_(ss, 'System_Updates');
  if (!sheet) {
    sheet = aceInsertSheet_(ss, 'System_Updates');
    sheet.appendRow(['Version', 'Title', 'Changelog', 'Updated_At', 'Updated_By']);
    sheet.getRange(1, 1, 1, 5).setFontWeight('bold').setBackground('#e0e7ff');
    sheet.setFrozenRows(1);

    var nowStr = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    var defaultLogs = '📢 ปรับปรุงระบบป๊อปอัปแจ้งเตือนประกาศข่าวสาร เพิ่มปุ่มยืนยันรับทราบก่อนปิด\n⚙️ เพิ่มหน้าจัดการเวอร์ชันระบบ สามารถแก้ไขรายละเอียดการอัปเดตผ่านหน้าเว็บได้ทันที\n🔔 เพิ่มป๊อปอัปแจ้งเตือนอัปเดตระบบ แสดงเวอร์ชัน วันที่ และเวลาอัปเดตล่าสุด\n🔒 เพิ่มคอลัมน์ชื่อทีมในหน้าระงับสิทธิ์การใช้งาน (Lock ID / IP Address)\n📈 เพิ่มระบบเปรียบเทียบ KPI ยอดเพชรแบบ Month-over-Month';
    sheet.appendRow(['v2.6.0', 'ACE Content Portal - อัปเดตระบบเวอร์ชัน 2.6.0', defaultLogs, nowStr, 'System Admin']);
  }
  return sheet;
}

function aceSystemVersionFromRow_(lastRow) {
  var changelogText = cleanStr_(lastRow[2]);
  var changelogArr = changelogText ? changelogText.split('\n').filter(function(line) { return line.trim() !== ''; }) : [];
  return {
    success: true,
    version: cleanStr_(lastRow[0]) || 'v2.6.0',
    title: cleanStr_(lastRow[1]) || 'ACE Content Portal - อัปเดตระบบ',
    changelog: changelogArr,
    changelogRaw: changelogText,
    updatedAt: lastRow[3] ? (lastRow[3] instanceof Date ? Utilities.formatDate(lastRow[3], 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss') : cleanStr_(lastRow[3])) : '-',
    updatedBy: cleanStr_(lastRow[4]) || '-'
  };
}

function getSystemVersionInfo() {
  try {
    // Public read endpoint: do not create or modify sheets as a side effect.
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = aceSheetByName_(ss, 'System_Updates');
    if (!sheet) throw new Error('System_Updates sheet does not exist');
    // ทุกการเข้าสู่ระบบเรียกฟังก์ชันนี้: ใช้แคชที่ผูกกับรุ่นของชีต และอ่านเฉพาะแถวล่าสุด
    var cachedInfo = aceCachedJsonForSheet_(sheet, 'system_version', 3600, function() {
      var last = sheet.getLastRow();
      if (last < 2) return null;
      var lastRowValues = sheet.getRange(last, 1, 1, 5).getValues()[0];
      return aceSystemVersionFromRow_(lastRowValues);
    });
    if (cachedInfo) return cachedInfo;
  } catch (err) {
    aceLog_('Error reading system version info: ' + err.toString());
  }
  return {
    success: true,
    version: 'v2.6.0',
    title: 'ACE Content Portal - อัปเดตระบบ',
    changelog: ['ปรับปรุงประสิทธิภาพการทำงานของระบบ'],
    changelogRaw: 'ปรับปรุงประสิทธิภาพการทำงานของระบบ',
    updatedAt: Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss'),
    updatedBy: 'Admin'
  };
}

function saveSystemVersionInfo(version, title, changelogText, adminName, ipAddress, deviceInfo, sessionToken) {
  try {
    var auth = requireSession_(sessionToken, 'ADMIN', ipAddress);
    if (!auth.success) return auth;
    adminName = auth.session.userName;
    var sheet = getOrCreateSystemVersionSheet_();
    var nowStr = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    var cleanVer = cleanStr_(version);
    var cleanTitleStr = cleanStr_(title);
    var cleanChangelog = cleanStr_(changelogText);
    var admin = adminName || 'Admin';

    if (!cleanVer || !cleanTitleStr) {
      return { success: false, message: 'โปรดระบุเลขเวอร์ชันและหัวข้อการอัปเดต' };
    }

    sheet.appendRow([cleanVer, cleanTitleStr, cleanChangelog, nowStr, admin]);
    aceTouchSheet_(sheet);
    writeLog_('ADMIN', admin, 'UPDATE_SYSTEM_VERSION', 'อัปเดตเวอร์ชันระบบเป็น ' + cleanVer + ' (' + cleanTitleStr + ')', ipAddress, deviceInfo);

    return {
      success: true,
      message: '🚀 บันทึกและตั้งค่าเวอร์ชันระบบ ' + cleanVer + ' เรียบร้อยแล้ว',
      versionInfo: getSystemVersionInfo()
    };
  } catch (err) {
    aceLog_('System version update failed: ' + err.toString());
    return { success: false, message: 'เกิดข้อผิดพลาดในการบันทึกเวอร์ชัน' };
  }
}

