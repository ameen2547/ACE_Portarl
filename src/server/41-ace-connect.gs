/**
 * ACE Connect: short links for this system, made through the ACE Connect API.
 *
 * Script Properties: ACE_CONNECT_API_KEY (a key with links.create only) and, only if the address changes, ACE_CONNECT_URL.
 * Without them, or when ACE Connect does not answer, aceConnectShort_ returns '' and the caller keeps its normal link.
 * Never shorten a link that signs someone in (login QR, activation or invitation): a short link is easier to guess and is listed in ACE Connect.
 */
function aceConnectConfig_() {
  var props = PropertiesService.getScriptProperties();
  var site = String(props.getProperty('ACE_CONNECT_URL') || 'https://go.acecn.workers.dev').trim().replace(/\/+$/, '').replace(/\/api\/v1$/, '');
  var key = String(props.getProperty('ACE_CONNECT_API_KEY') || '').trim();
  return /^https:\/\/[^\s\/?#]+$/i.test(site) && key ? { site: site, key: key } : null;
}

/**
 * Returns the short link of longUrl, or ''.
 * @param {string} longUrl
 * @param {{ title: string, tags?: string[], days?: number }} options
 *   days: the link stops working after this many days.
 */
function aceConnectShort_(longUrl, options) {
  var config = aceConnectConfig_();
  if (!config || !/^https:\/\//i.test(String(longUrl || ''))) return '';
  var cache = CacheService.getScriptCache();
  try {
    // After a failure people get the normal link at once instead of waiting for ACE Connect every time.
    if (cache.get('ACE_CONNECT_PAUSED')) return '';
    var body = { url: longUrl, title: options.title, tags: options.tags || [] };
    if (options.days) body.expires_at = new Date(Date.now() + options.days * 86400000).toISOString();
    var response = UrlFetchApp.fetch(config.site + '/api/v1/links', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + config.key, 'Idempotency-Key': Utilities.getUuid() }, payload: JSON.stringify(body)
    });
    var reply = JSON.parse(response.getContentText() || '{}');
    var link = String(reply.data && reply.data.short_url || '');
    if (response.getResponseCode() !== 201 || !/^https?:\/\/[^\s"'<>]+$/i.test(link)) {
      throw new Error((reply.error && reply.error.code) || 'HTTP_' + response.getResponseCode());
    }
    return link;
  } catch (e) {
    cache.put('ACE_CONNECT_PAUSED', '1', 300);
    console.warn('ACE Connect: ' + (e.message || e));
    return '';
  }
}
