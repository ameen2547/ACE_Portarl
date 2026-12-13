/**
 * ACE Content - Web App Backend Script
 * ระบบตรวจสอบข้อมูล VJ/MC & Admin + IP/Device Tracking + Access Control + Dynamic Version Update Management
 */

var ACE_APP_ICON_URL_ = 'https://i.postimg.cc/brCBjNLY/424dd7460a4a5bc4c2f6af9bf82404f6.png';

function doGet(e) {
  try {
    // The HTML page contains no Apps Script template tags; serve it as plain HTML
    // to avoid unnecessary template evaluation inside the sandboxed iframe.
    var output = HtmlService.createHtmlOutputFromFile('index')
      .setTitle('ACE Content Portal')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1.0, viewport-fit=cover');
    // ไอคอน + โหมดเต็มจอเมื่อเพิ่มลงหน้าจอหลักบนมือถือ (Apps Script อนุญาตเฉพาะ meta บางตัว จึงลองทีละตัว)
    try { output.setFaviconUrl(ACE_APP_ICON_URL_); } catch (ignoreIcon) {}
    try { output.addMetaTag('mobile-web-app-capable', 'yes'); } catch (ignoreMeta1) {}
    try { output.addMetaTag('apple-mobile-web-app-capable', 'yes'); } catch (ignoreMeta2) {}
    return output;
  } catch (error) {
    aceLog_('Web app rendering failed: ' + error.toString());
    return HtmlService.createHtmlOutput('ไม่สามารถโหลดระบบได้ในขณะนี้ กรุณาติดต่อผู้ดูแลระบบ');
  }
}

/**
 * Translate bounded interface copy that is not yet in the client dictionary.
 * This endpoint is intentionally limited to short UI strings and never logs input.
 * User records, chat, announcements, and table cell values must not be sent here.
 */
function translatePortalUiBatch(texts, targetLanguage) {
  var language = String(targetLanguage || '').toLowerCase();
  if (language !== 'en' && language !== 'zh') return { success: false, translations: {} };
  if (!Array.isArray(texts) || texts.length > 120) return { success: false, translations: {} };

  var normalized = [];
  var totalLength = 0;
  for (var i = 0; i < texts.length; i++) {
    var value = String(texts[i] == null ? '' : texts[i]).trim();
    if (!value || value.length > 180 || !/[\u0E00-\u0E7F]/.test(value)) continue;
    totalLength += value.length;
    if (totalLength > 9000) return { success: false, translations: {} };
    normalized.push(value);
  }

  var translations = {};
  var pending = [];
  var cache = CacheService.getScriptCache();
  normalized.forEach(function(value) {
    var key = 'ace_ui_i18n_' + language + '_' + Utilities.base64EncodeWebSafe(
      Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8)
    ).slice(0, 32);
    var cached = cache.get(key);
    if (cached !== null) translations[value] = cached;
    else pending.push({ source: value, key: key });
  });

  // This endpoint is reachable before login, so cap uncached translation-service
  // calls per hour to stop anonymous callers from exhausting the LanguageApp quota.
  if (pending.length && !reservePortalUiTranslationQuota_(cache)) pending = [];
  if (pending.length) {
    // One HTML translation request reduces service overhead while preserving
    // string boundaries. Escaping prevents UI text from becoming markup.
    var html = pending.map(function(item, index) {
      var escaped = item.source.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return '<span data-ace-i18n="' + index + '">' + escaped + '</span>';
    }).join('\n');
    try {
      var translatedHtml = LanguageApp.translate(html, 'th', language, { contentType: 'html' });
      var matches = Object.create(null);
      var pattern = /<span\s+data-ace-i18n="(\d+)"[^>]*>([\s\S]*?)<\/span>/gi;
      var match;
      while ((match = pattern.exec(translatedHtml)) !== null) {
        matches[Number(match[1])] = match[2]
          .replace(/<br\s*\/?\s*>/gi, '\n')
          .replace(/<[^>]*>/g, '')
          .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
      }
      pending.forEach(function(item, index) {
        var result = matches[index];
        if (!result) return;
        translations[item.source] = result;
        cache.put(item.key, result, 21600);
      });
    } catch (ignore) {
      // Dictionary translations remain available if the translation service is unavailable.
    }
  }
  return { success: true, translations: translations };
}

var ACE_UI_TRANSLATION_HOURLY_LIMIT_ = 60;
function reservePortalUiTranslationQuota_(cache) {
  var key = 'ace_ui_i18n_quota_' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMddHH');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(2000)) return false;
  try {
    var used = Number(cache.get(key)) || 0;
    if (used >= ACE_UI_TRANSLATION_HOURLY_LIMIT_) return false;
    cache.put(key, String(used + 1), 3700);
    return true;
  } finally {
    lock.releaseLock();
  }
}


/** หน้ากั้นบนคอมใช้กับ /exec เท่านั้น: บอก client ว่ากำลังเปิดผ่าน /dev (ทดสอบ) หรือไม่ */
function aceGetDeploymentMode() {
  var url = '';
  try { url = String(ScriptApp.getService().getUrl() || ''); } catch (e) {}
  return { dev: /\/dev(\?|$)/.test(url) };
}
