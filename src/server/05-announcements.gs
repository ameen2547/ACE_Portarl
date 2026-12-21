// ------------------------------------------
// 📢 ANNOUNCEMENTS MODULE
// ------------------------------------------

function getOrCreateAnnouncementSheets_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var annSheet = aceSheetByName_(ss, 'Announcements');
  if (!annSheet) {
    annSheet = aceInsertSheet_(ss, 'Announcements');
    annSheet.appendRow(['ID', 'Timestamp', 'Month_Year', 'Title', 'Content', 'Image_Url', 'Is_Important', 'Require_Ack', 'Created_By', 'Status']);
    annSheet.getRange(1, 1, 1, 10).setFontWeight('bold').setBackground('#e2e8f0');
    annSheet.setFrozenRows(1);
  }
  var readSheet = aceSheetByName_(ss, 'Announcement_Reads');
  if (!readSheet) {
    readSheet = aceInsertSheet_(ss, 'Announcement_Reads');
    readSheet.appendRow(['ID', 'Announcement_ID', 'User_Name', 'User_Type', 'Read_Timestamp', 'Acknowledged', 'Month_Year']);
    readSheet.getRange(1, 1, 1, 7).setFontWeight('bold').setBackground('#e2e8f0');
    readSheet.setFrozenRows(1);
  }
  return { annSheet: annSheet, readSheet: readSheet };
}

function getAnnouncementSchedule_(announcementId, allProperties) {
  try {
    var properties = allProperties || aceScriptProps_().getProperties();
    var raw = properties['ACE_ANN_SCHEDULE_' + announcementId];
    return raw ? JSON.parse(raw) : {};
  } catch (err) {
    return {};
  }
}

function parseAnnouncementDateTime_(value) {
  if (!value) return '';
  if (value instanceof Date && !isNaN(value.getTime())) return value;
  var text = cleanStr_(value).replace('T', ' ');
  if (!text) return '';
  try {
    return Utilities.parseDate(text, 'Asia/Bangkok', text.length === 16 ? 'yyyy-MM-dd HH:mm' : 'yyyy-MM-dd HH:mm:ss');
  } catch (err) {
    throw new Error('รูปแบบวันเวลาไม่ถูกต้อง กรุณาเลือกวันและเวลาใหม่');
  }
}

function createAnnouncement(data, adminName, ipAddress, deviceInfo, sessionToken) {
  try {
    var auth = requireAdminSubview_(sessionToken, ipAddress, 'annCreate', 'annCreate.create');
    if (!auth.success) return auth;
    adminName = auth.session.userName;
    if (!data || typeof data !== 'object') return { success: false, message: 'ข้อมูลประกาศไม่ถูกต้อง' };
    if (cleanStr_(data.title).length > 200 || cleanStr_(data.content).length > 5000) return { success: false, message: 'หัวข้อหรือเนื้อหาประกาศยาวเกินกำหนด' };

    var sheets = getOrCreateAnnouncementSheets_();
    var id = 'ANN_' + new Date().getTime();
    var now = new Date();
    var nowStr = Utilities.formatDate(now, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    var monthYearStr = Utilities.formatDate(now, 'Asia/Bangkok', 'MMMM yyyy').toUpperCase();

    var startsAt = parseAnnouncementDateTime_(data.startsAt);
    var endsAt = parseAnnouncementDateTime_(data.endsAt);
    if (startsAt && endsAt && endsAt.getTime() <= startsAt.getTime()) {
      throw new Error('เวลาปิดประกาศต้องอยู่หลังเวลาเริ่มประกาศ');
    }

    var imageUrl = cleanStr_(data.imageUrl);
    if (imageUrl && !/^https:\/\//i.test(imageUrl)) throw new Error('ลิงก์รูปภาพต้องขึ้นต้นด้วย https://');
    if (data.imageBase64 && data.imageBase64.indexOf('data:image') === 0) {
      try {
        if (data.imageBase64.length > 6000000) throw new Error('ไฟล์ภาพต้องมีขนาดไม่เกิน 4 MB');
        var imageParts = data.imageBase64.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
        if (!imageParts) throw new Error('ไฟล์รูปภาพไม่ถูกต้อง');
        var targetFolder = DriveApp.getFolderById(aceResourceId_('backgroundFolder'));
        var mimeType = imageParts[1].toLowerCase();
        var extension = mimeType.split('/')[1].replace('jpeg', 'jpg');
        var blob = Utilities.newBlob(Utilities.base64Decode(imageParts[2]), mimeType, id + '.' + extension);
        var file = targetFolder.createFile(blob);
        file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
        imageUrl = 'https://drive.google.com/uc?export=view&id=' + file.getId();
      } catch (errImg) {
        throw new Error('อัปโหลดรูปภาพไม่สำเร็จ: ' + errImg.message);
      }
    }

    sheets.annSheet.appendRow([
      id,
      nowStr,
      monthYearStr,
      cleanStr_(data.title),
      cleanStr_(data.content),
      imageUrl,
      data.isImportant ? 'YES' : 'NO',
      data.requireAck ? 'YES' : 'NO',
      adminName || 'Admin',
      'ACTIVE'
    ]);
    aceTouchSheet_(sheets.annSheet);
    if (startsAt || endsAt) {
      aceScriptProps_().setProperty('ACE_ANN_SCHEDULE_' + id, JSON.stringify({
        startsAt: startsAt ? startsAt.getTime() : 0,
        endsAt: endsAt ? endsAt.getTime() : 0
      }));
    }

    if (!startsAt || startsAt.getTime() <= Date.now()) { try { aceLineNotifyAnnouncement_(data.title, data.content); aceLineFlush_(); } catch (lineErr) { aceCaptureServerError_(lineErr); } }
    writeLog_('ADMIN', adminName, 'CREATE_ANNOUNCEMENT', 'สร้างประกาศข่าวสาร: ' + data.title, ipAddress, deviceInfo);
    return { success: true, id: id, message: 'สร้างประกาศข่าวสารเรียบร้อยแล้ว' };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: err.toString() };
  }
}

function getActiveAnnouncements_(userName, userType) {
  try {
    var sheets = getOrCreateAnnouncementSheets_();
    // ทุกการเปิดแดชบอร์ดเรียกฟังก์ชันนี้: อ่านผ่านแคช (ล้างเมื่อสร้างประกาศ/กดอ่าน)
    var annData = getCachedSheetValues_(sheets.annSheet, 'announcements', 0, 300);
    if (annData.length <= 1) return { success: true, list: [] };

    var readsData = getCachedSheetValues_(sheets.readSheet, 'announcement_reads', 0, 300);
    var readMap = Object.create(null);
    for (var r = 1; r < readsData.length; r++) {
      if (cleanStr_(readsData[r][2]).toLowerCase() === cleanStr_(userName).toLowerCase()) {
        var aId = cleanStr_(readsData[r][1]);
        var readKey = aId + '|' + (cleanStr_(readsData[r][3]).toUpperCase() || 'VJ');
        readMap[readKey] = {
          read: true,
          acknowledged: cleanStr_(readsData[r][5]) === 'YES'
        };
      }
    }

    var list = [];
    var now = new Date();
    var scheduleProperties = aceScriptProps_().getProperties();
    for (var i = annData.length - 1; i >= 1; i--) {
      var row = annData[i];
      if (cleanStr_(row[9]) !== 'ACTIVE') continue;
      var annId = cleanStr_(row[0]);
      var schedule = getAnnouncementSchedule_(annId, scheduleProperties);
      var startAt = Number(schedule.startsAt) || 0;
      var endAt = Number(schedule.endsAt) || 0;
      if (startAt && startAt > now.getTime()) continue;
      if (endAt && endAt <= now.getTime()) continue;
      var userReadInfo = readMap[annId + '|' + cleanStr_(userType || 'VJ').toUpperCase()] || { read: false, acknowledged: false };

      list.push({
        id: annId,
        timestamp: row[1] instanceof Date ? Utilities.formatDate(row[1], 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss') : cleanStr_(row[1]),
        monthYear: cleanStr_(row[2]),
        title: cleanStr_(row[3]),
        content: cleanStr_(row[4]),
        imageUrl: cleanStr_(row[5]),
        startsAt: startAt ? Utilities.formatDate(new Date(startAt), 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm") : '',
        endsAt: endAt ? Utilities.formatDate(new Date(endAt), 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm") : '',
        isImportant: cleanStr_(row[6]) === 'YES',
        requireAck: cleanStr_(row[7]) === 'YES',
        createdBy: cleanStr_(row[8]),
        isRead: userReadInfo.read,
        isAcknowledged: userReadInfo.acknowledged
      });
    }
    return { success: true, list: list };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: err.toString() };
  }
}

function recordAnnouncementRead(announcementId, userName, userType, acknowledged, sessionToken, ipAddress) {
  try {
    var auth = requireSession_(sessionToken, null, ipAddress);
    if (!auth.success) return auth;
    if (auth.session.userType !== 'ADMIN' && auth.session.userType !== 'VJ') return { success: false, message: 'ไม่มีสิทธิ์บันทึกการรับทราบ' };
    userName = auth.session.userName;
    userType = auth.session.userType;
    announcementId = cleanStr_(announcementId);
    if (!announcementId) return { success: false, message: 'ไม่พบรายการประกาศ' };
    var sheets = getOrCreateAnnouncementSheets_();
    var now = new Date();
    var nowStr = Utilities.formatDate(now, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    var monthYearStr = Utilities.formatDate(now, 'Asia/Bangkok', 'MMMM yyyy').toUpperCase();

    var readsData = sheets.readSheet.getDataRange().getValues();
    var targetRow = -1;
    for (var i = 1; i < readsData.length; i++) {
      var existingUserType = cleanStr_(readsData[i][3]).toUpperCase() || 'VJ';
      if (cleanStr_(readsData[i][1]) === announcementId && cleanStr_(readsData[i][2]).toLowerCase() === cleanStr_(userName).toLowerCase() && existingUserType === cleanStr_(userType || 'VJ').toUpperCase()) {
        targetRow = i + 1;
        break;
      }
    }

    if (targetRow > 1) {
      if (acknowledged) {
        sheets.readSheet.getRange(targetRow, 6).setValue('YES');
        sheets.readSheet.getRange(targetRow, 5).setValue(nowStr);
      }
    } else {
      var readId = 'READ_' + new Date().getTime();
      sheets.readSheet.appendRow([
        readId,
        announcementId,
        userName,
        userType || 'VJ',
        nowStr,
        acknowledged ? 'YES' : 'NO',
        monthYearStr
      ]);
    }
    aceTouchSheet_(sheets.readSheet);
    return { success: true };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: err.toString() };
  }
}

function getAnnouncementStats_() {
  try {
    var sheets = getOrCreateAnnouncementSheets_();
    // ใช้แคชเดียวกับ getActiveAnnouncements_ (ล้างทันทีเมื่อสร้างประกาศ/มีคนกดอ่าน)
    var annData = getCachedSheetValues_(sheets.annSheet, 'announcements', 0, 300);
    if (annData.length <= 1) return { success: true, stats: [], totalAnnouncements: 0, totalViews: 0 };
    var readData = getCachedSheetValues_(sheets.readSheet, 'announcement_reads', 0, 300);

    var readsByAnn = {};
    for (var r = 1; r < readData.length; r++) {
      var annId = cleanStr_(readData[r][1]);
      if (!readsByAnn[annId]) readsByAnn[annId] = [];
      readsByAnn[annId].push({
        userName: cleanStr_(readData[r][2]),
        userType: cleanStr_(readData[r][3]),
        timestamp: readData[r][4] instanceof Date ? Utilities.formatDate(readData[r][4], 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss') : cleanStr_(readData[r][4]),
        acknowledged: cleanStr_(readData[r][5]) === 'YES'
      });
    }

    var stats = [];
    var totalViews = 0;
    var scheduleProperties = aceScriptProps_().getProperties();

    for (var i = annData.length - 1; i >= 1; i--) {
      var row = annData[i];
      var id = cleanStr_(row[0]);
      var schedule = getAnnouncementSchedule_(id, scheduleProperties);
      var nowMs = Date.now();
      var startsAtMs = Number(schedule.startsAt) || 0;
      var endsAtMs = Number(schedule.endsAt) || 0;
      var effectiveStatus = endsAtMs && endsAtMs <= nowMs ? 'EXPIRED' : (startsAtMs && startsAtMs > nowMs ? 'SCHEDULED' : cleanStr_(row[9]));
      var reads = readsByAnn[id] || [];
      var viewCount = reads.length;
      var ackCount = reads.filter(function(m) { return m.acknowledged; }).length;
      totalViews += viewCount;

      stats.push({
        id: id,
        timestamp: row[1] instanceof Date ? Utilities.formatDate(row[1], 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss') : cleanStr_(row[1]),
        monthYear: cleanStr_(row[2]),
        title: cleanStr_(row[3]),
        content: cleanStr_(row[4]),
        imageUrl: cleanStr_(row[5]),
        startsAt: schedule.startsAt ? Utilities.formatDate(new Date(Number(schedule.startsAt)), 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm") : '',
        endsAt: schedule.endsAt ? Utilities.formatDate(new Date(Number(schedule.endsAt)), 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm") : '',
        isImportant: cleanStr_(row[6]) === 'YES',
        requireAck: cleanStr_(row[7]) === 'YES',
        createdBy: cleanStr_(row[8]),
        status: effectiveStatus,
        viewCount: viewCount,
        ackCount: ackCount,
        readersList: reads
      });
    }

    return {
      success: true,
      stats: stats,
      totalAnnouncements: stats.length,
      totalViews: totalViews
    };
  } catch (err) {
    aceCaptureServerError_(err); return { success: false, message: err.toString() };
  }
}

