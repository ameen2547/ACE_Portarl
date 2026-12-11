import re, sys, os
src_dir, out_dir = sys.argv[1], sys.argv[2]
os.makedirs(out_dir, exist_ok=True)
code = open(os.path.join(src_dir, 'Code.gs'), encoding='utf-8').read()
lines = code.split('\n')

def drop_function(lines, name):
    start = next(i for i, l in enumerate(lines) if re.match(r'function %s\(' % re.escape(name), l))
    end = next(i for i in range(start, len(lines)) if lines[i] == '}')
    return lines[:start] + lines[end + 1:]

for fn in ('doGet', 'checkLogin'):
    lines = drop_function(lines, fn)
code = '\n'.join(lines)

# Spreadsheet comes from the ACE CENTRAL registry.
code = re.sub(r"function getSpreadsheet\(\) \{.*?\n\}\n",
              "function getSpreadsheet() {\n  return aceCentralOpen_('userMapping');\n}\n", code, count=1, flags=re.S)
code = re.sub(r"const SPREADSHEET_ID = .*\n", "", code, count=1)
code = re.sub(r"^ \* Google Sheet ID: .*\n", "", code, count=1, flags=re.M)

funcs = re.findall(r'^function ([A-Za-z0-9_]+)\(', code, flags=re.M)
consts = re.findall(r'^const ([A-Z0-9_]+) =', code, flags=re.M)
rename = {}
for f in funcs:
    base = f[:-1] if f.endswith('_') else f
    rename[f] = 'tk' + base[0].upper() + base[1:] + '_'
for c in consts:
    rename[c] = 'TK_' + c
for old in sorted(rename, key=len, reverse=True):
    code = re.sub(r'(?<![\w.$])' + re.escape(old) + r'\b', rename[old], code)

public = ['getDataVersion','saveGameRoundRecords','getGameReportGroups','getGameGroupSessionDetails','getGameRoundReport',
          'getGameSessionReport','getMcaDashboardReport','getMcaCreatorSessionReport','getLogData','logClientEvent',
          'getUploaderList','getVjAndTeamData','getUserData','processParsedExcelData','getGiftDetailsForVj',
          'getGiftAnalyticsSummary','getGiftSendDetails','processBulkUpload','deleteUser','bulkMoveUsers']
for p in public:
    assert p in rename, p
api = ',\n'.join("    %s: '%s'" % (p, rename[p]) for p in public)

header = '''/**
 * ACE CENTRAL module "tiktok" — TikTok User Management.
 * Ported from ameen2547/tiktok-user-management (Code.gs) by scripts in the
 * ACE CENTRAL migration: functions/constants are prefixed tk / TK_ so they
 * cannot collide with other modules, doGet/checkLogin were removed, and the
 * browser reaches these functions only through tiktokCall(), which checks the
 * shared ACE CENTRAL login first.
 */
'''
dispatcher = '''

/** Public names the module page may call, mapped to the private implementations above. */
function tkPublicApi_() {
  return {
%s
  };
}

// Arguments that carry the acting user. They are replaced with the verified
// session user so the browser cannot log or upload under another name.
var TK_USER_ARG_INDEX_ = { saveGameRoundRecords: 1, processParsedExcelData: 3, processBulkUpload: 5, deleteUser: 2, bulkMoveUsers: 2 };

/** Single browser entry point for the tiktok module: tiktokCall(sessionToken, method, args). */
function tiktokCall(sessionToken, method, args) {
  var check = aceCentralValidateSession(sessionToken, 'tiktok', '');
  if (!check.success) return { success: false, __aceCentralError: true, code: check.code || 'AUTH', message: check.message };
  var name = String(method || '');
  var api = tkPublicApi_();
  if (!Object.prototype.hasOwnProperty.call(api, name)) return { success: false, __aceCentralError: true, code: 'NOT_FOUND', message: 'ไม่พบคำสั่ง ' + name };
  var callArgs = Array.isArray(args) ? args.slice(0, 10) : [];
  var user = { username: check.user.name, displayName: check.user.name, role: check.user.role };
  if (Object.prototype.hasOwnProperty.call(TK_USER_ARG_INDEX_, name)) {
    var index = TK_USER_ARG_INDEX_[name];
    while (callArgs.length <= index) callArgs.push(undefined);
    callArgs[index] = user;
  }
  if (name === 'logClientEvent') { callArgs[0] = user.role; callArgs[1] = user.displayName; }
  return globalThis[api[name]].apply(null, callArgs);
}
''' % api
open(os.path.join(out_dir, 'tiktok.gs'), 'w', encoding='utf-8').write(header + code.rstrip() + dispatcher)

# ---------- client ----------
html = open(os.path.join(src_dir, 'Index.html'), encoding='utf-8').read()
def rep(a, b, count=1):
    global html
    n = html.count(a)
    assert n == count, (a[:70], n)
    html = html.replace(a, b)
n_runs = html.count('google.script.run')
html = html.replace('google.script.run', 'tkRun()')
rep("var currentUser = JSON.parse(localStorage.getItem('app_user') || 'null');", "var currentUser = null; // set from the ACE CENTRAL session")
rep('<div id="login-modal" class="fixed inset-0', '<div id="login-modal" class="hidden fixed inset-0')
rep("""      } else {
        document.getElementById('login-modal').classList.remove('hidden');""", """      } else {""")
rep("""        localStorage.removeItem('app_user');
        currentUser = null;
        checkAuthStatus();
        showStatusModal('info',""", """        AceCentral.goToPortal();
        return;
        showStatusModal('info',""")
# start the app once the shared login is confirmed
m = re.search(r"\n(\s*)checkAuthStatus\(\);\n", html[html.index('window.onload = function() {'):])
assert m
start = html.index('window.onload = function() {') + m.start()
indent = m.group(1)
html = html[:start] + "\n%sAceCentral.ready(function(user) { currentUser = { username: user.name, displayName: user.name, role: user.role }; checkAuthStatus(); });\n" % indent + html[start + len(m.group(0)):]

bridge = '''  <div id="aceCentralAuthMessage" class="hidden fixed top-0 inset-x-0 z-[60] bg-rose-600 text-white text-sm font-bold text-center px-4 py-3"></div>
  <script>
    window.ACE_CENTRAL_PAGE = { moduleId: 'tiktok', appUrl: <?!= JSON.stringify(appUrl) ?> };
  </script>
  <?!= aceCentralInclude_('core/module_auth') ?>
  <script>
    // ACE CENTRAL bridge: same chain API as google.script.run, but every call goes
    // through tiktokCall(sessionToken, method, args) so the server checks the shared login.
    function tkRun() {
      var onSuccess = null, onFailure = null, userObject;
      var base = {
        withSuccessHandler: function(fn) { onSuccess = fn; return runner; },
        withFailureHandler: function(fn) { onFailure = fn; return runner; },
        withUserObject: function(obj) { userObject = obj; return runner; }
      };
      var runner = new Proxy(base, { get: function(target, name) {
        if (name in target) return target[name];
        return function() {
          var args = Array.prototype.slice.call(arguments);
          google.script.run
            .withSuccessHandler(function(res) {
              if (res && res.__aceCentralError) {
                var err = new Error(res.message || 'ไม่มีสิทธิ์ใช้งาน');
                if (onFailure) onFailure(err, userObject);
                else if (typeof showStatusModal === 'function') showStatusModal('error', 'ACE CENTRAL', err.message);
                return;
              }
              if (onSuccess) onSuccess(res, userObject);
            })
            .withFailureHandler(function(err) { if (onFailure) onFailure(err, userObject); else console.error(err); })
            .tiktokCall(AceCentral.token(), String(name), args);
        };
      }});
      return runner;
    }
  </script>
'''
rep('  <script>\n    var currentLang', bridge + '  <script>\n    var currentLang')
open(os.path.join(out_dir, 'index.html'), 'w', encoding='utf-8').write(html)
print('renamed', len(rename), 'runs', n_runs)
