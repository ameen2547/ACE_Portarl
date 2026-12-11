"""Port ameen2547/ace-tracking-system into modules/tracking.
Usage: python3 scripts/port/port_tracking.py <ace-tracking-system checkout> modules/tracking
"""
import os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import portlib

PAGES = ['moshi', 'view_data', 'weekly_tab', 'daily_summary', 'VJ_Bonus', 'MC_W', 'kpi_vj_data', 'KPI_data']

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
code = open(os.path.join(src, 'Code.gs'), encoding='utf-8-sig').read()
original_code = code

# Entry points and the old Admin_Users login are replaced by ACE CENTRAL.
for fn in ('doGet', 'doPost', 'verifyAdminAccess', 'verifyAdminPasscode', 'logoutAdminSession'):
    code = portlib.drop_function(code, fn)

# Workbook = ACE CENTRAL "tracking" workbook (the project was bound to it).
code = code.replace('SpreadsheetApp.getActiveSpreadsheet()', "aceCentralOpen_('tracking')")
# Templates/includes live under modules/tracking/.
code = re.sub(r"function include\(filename\) \{\n  return HtmlService\.createHtmlOutputFromFile\(filename\)",
              "function include(filename) {\n  return HtmlService.createHtmlOutputFromFile('modules/tracking/' + filename)", code)
code = re.sub(r"HtmlService\.createHtmlOutputFromFile\('VJ_Bonus'\)", "HtmlService.createHtmlOutputFromFile('modules/tracking/VJ_Bonus')", code)
# Admin session = ACE CENTRAL session for this request (see trackingCall).
code = re.sub(r"function getAdminSession_\(token\) \{.*?\n\}\n",
              "function getAdminSession_(token) {\n"
              "  // ACE CENTRAL: the verified shared-login session for this request (see trackingCall).\n"
              "  return TRK_CENTRAL_SESSION_;\n"
              "}\n", code, count=1, flags=re.S)
code = code.replace("function createAdminSession_(", "var TRK_CENTRAL_SESSION_ = null;\n\nfunction createAdminSession_(", 1)

# Expose only non-private functions that a page actually references, so trigger
# and spreadsheet-menu helpers (autoResetDailyData, setupDailyResetTrigger, ...)
# cannot be run from the browser.
pages_text = ''.join(open(os.path.join(src, f), encoding='utf-8-sig').read() for f in os.listdir(src) if f.endswith('.html'))
public_names = sorted(set(n for n in re.findall(r'^function ([A-Za-z0-9_$]+)\(', code, flags=re.M)
                          if not n.endswith('_') and n not in ('onOpen', 'include')
                          and re.search(r'\b' + re.escape(n) + r'\b', pages_text)))
code, rename = portlib.rename_top_level(code, 'trk')
code = code.replace('TRK_TRK_CENTRAL_SESSION_', 'TRK_CENTRAL_SESSION_')
api_lines = ',\n'.join("    %s: '%s'" % (n, rename[n]) for n in public_names)

central = '''

/** Everything the original web app exposed to the browser (non-private functions). */
function trkPublicApi_() {
  return {
%s
  };
}

/** Single browser entry point for module "tracking": trackingCall(sessionToken, method, args). */
function trackingCall(sessionToken, method, args) {
  const check = aceCentralValidateSession(sessionToken, 'tracking', '');
  if (!check.success) return { success: false, __aceCentralError: true, code: check.code || 'AUTH', message: check.message };
  const name = String(method || '');
  const api = trkPublicApi_();
  if (!Object.prototype.hasOwnProperty.call(api, name)) return { success: false, __aceCentralError: true, code: 'NOT_FOUND', message: 'ไม่พบคำสั่ง ' + name };
  TRK_CENTRAL_SESSION_ = {
    username: String(check.user.name || '').trim().toLowerCase(),
    displayName: String(check.user.name || 'Admin'),
    role: check.user.role === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'ADMIN',
    createdAt: Date.now()
  };
  const callArgs = Array.isArray(args) ? args.slice(0, 12) : [];
  return globalThis[api[name]].apply(null, callArgs);
}
''' % api_lines
header = '''/**
 * ACE CENTRAL module "tracking" — ACE Tracking System (dashboards, TV, weekly,
 * daily, VJ bonus, MC schedule/bonus, KPI).
 * Ported from ameen2547/ace-tracking-system by scripts/port/port_tracking.py:
 * names prefixed trk/TRK_, doGet/doPost and the Admin_Users login removed,
 * workbook from aceCentralOpen_('tracking'), browser access only through
 * trackingCall(), which maps the ACE CENTRAL login to the original admin session.
 */
'''
open(os.path.join(out, 'tracking.gs'), 'w', encoding='utf-8').write(header + code.strip() + central)

# ---- client ----
BRIDGE = '''<script>
  window.ACE_CENTRAL_PAGE = { moduleId: 'tracking', appUrl: <?!= JSON.stringify(appUrl) ?> };
</script>
<?!= aceCentralInclude_('core/module_auth') ?>
<script>
  // ACE CENTRAL bridge: replace google.script.run with a runner that sends every
  // call through trackingCall(sessionToken, method, args). Existing page code and
  // the shared auth_gate status bridge keep using google.script.run unchanged.
  (function() {
    if (!(window.google && google.script && google.script.run) || google.script.run.__aceCentralBridge) return;
    var realRun = google.script.run;
    function makeRunner(onSuccess, onFailure, userObject) {
      var base = {
        __aceCentralBridge: true,
        withSuccessHandler: function(fn) { return makeRunner(fn, onFailure, userObject); },
        withFailureHandler: function(fn) { return makeRunner(onSuccess, fn, userObject); },
        withUserObject: function(obj) { return makeRunner(onSuccess, onFailure, obj); }
      };
      return new Proxy(base, { get: function(target, name) {
        if (name in target) return target[name];
        if (typeof name !== 'string') return undefined;
        return function() {
          var args = Array.prototype.slice.call(arguments);
          realRun
            .withSuccessHandler(function(res) {
              if (res && res.__aceCentralError) {
                var err = new Error(res.message || 'ไม่มีสิทธิ์ใช้งาน');
                if (onFailure) onFailure(err, userObject); else console.error(err);
                return;
              }
              if (onSuccess) onSuccess(res, userObject);
            })
            .withFailureHandler(function(err) { if (onFailure) onFailure(err, userObject); else console.error(err); })
            .trackingCall(AceCentral.token(), name, args);
        };
      }});
    }
    var runner = makeRunner(null, null, undefined);
    try { google.script.run = runner; } catch (ignore) {}
    if (google.script.run !== runner) Object.defineProperty(google.script, 'run', { configurable: true, get: function() { return runner; } });
  })();
</script>
'''
for page in PAGES:
    h = portlib.Html(open(os.path.join(src, page + '.html'), encoding='utf-8-sig').read())
    h.text = re.sub(r"<\?!=\s*include\('auth_gate'\);?\s*\?>", lambda m: BRIDGE + "<?!= trkInclude_('auth_gate'); ?>", h.text)
    assert 'trkInclude_' in h.text, page
    # Links between tracking pages stay inside the module.
    h.text = h.text.replace("?page=", "?module=tracking&page=")
    h.text = h.text.replace('<?= ScriptApp.getService().getUrl() ?>"', '<?= ScriptApp.getService().getUrl() ?>?module=tracking"')
    open(os.path.join(out, page + '.html'), 'w', encoding='utf-8').write(h.text)

gate = portlib.Html(open(os.path.join(src, 'auth_gate.html'), encoding='utf-8-sig').read())
gate.rep("link.href = window.ACE_WEB_APP_URL + (page ? '?page=' + encodeURIComponent(page) : '');",
         "link.href = window.ACE_WEB_APP_URL + '?module=tracking' + (page ? '&page=' + encodeURIComponent(page) : '');")
gate.rep("""'<button id="ace-shared-logout" class="ace-menu-link ace-shared-logout is-hidden" type="button" onclick="window.logoutACEAdminSession_()">🔒 ออกจากระบบ</button>'""",
         """'<button id="ace-shared-logout" class="ace-menu-link ace-shared-logout is-hidden" type="button" onclick="window.logoutACEAdminSession_()">🏠 กลับหน้าหลัก ACE CENTRAL</button>'""")
gate.sub(r"gateElement\.innerHTML = '<form class=\"ace-auth-card\">.*?</form>';",
         "gateElement.innerHTML = '<form class=\"ace-auth-card\"><h1>ACE Tracking · ACE CENTRAL</h1><p>ใช้บัญชีเดียวกับหน้าหลัก ACE CENTRAL</p><input name=\"username\" type=\"hidden\"><input name=\"passcode\" type=\"hidden\"><div class=\"ace-auth-error\" role=\"alert\">กำลังตรวจสอบการเข้าสู่ระบบ...</div><button type=\"submit\">ไปหน้าเข้าสู่ระบบ ACE CENTRAL</button></form>';")
gate.rep("    usernameElement.focus();\n", "")
gate.sub(r"function submitLogin_\(event\) \{.*?\n  \}\n",
         "function submitLogin_(event) {\n    event.preventDefault();\n    if (window.AceCentral) AceCentral.goToPortal();\n  }\n")
gate.rep("try { cachedToken = sessionStorage.getItem(SESSION_KEY) || ''; } catch (error) {}",
         "cachedToken = (window.AceCentral && AceCentral.token()) || '';")
gate.rep("""    if (!cachedToken) {
      currentToken = '';
      return;
    }""", """    if (!cachedToken) {
      currentToken = '';
      setStatus_('ยังไม่ได้เข้าสู่ระบบ ACE CENTRAL');
      return;
    }""")
gate.sub(r"window\.logoutACEAdminSession_ = function \(\) \{.*?\n  \};\n",
         "window.logoutACEAdminSession_ = function () {\n    if (window.AceCentral) AceCentral.goToPortal();\n  };\n")
open(os.path.join(out, 'auth_gate.html'), 'w', encoding='utf-8').write(gate.text)
print('public api: %d functions' % len(public_names))
