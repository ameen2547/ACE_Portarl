"""Port ameen2547/ace-live-tracking-mc into modules/live.
Usage: python3 scripts/port/port_live.py <ace-live-tracking-mc checkout> modules/live
"""
import os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import portlib

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
code = open(os.path.join(src, 'Code.gs'), encoding='utf-8').read()
html = portlib.Html(open(os.path.join(src, 'Index.html'), encoding='utf-8').read())

# The source has raw line breaks inside some quoted strings (a syntax error
# in Apps Script); restore them as \\n escapes.
code = portlib.escape_newlines_in_strings(code)
for fn in ('doGet', 'loginUser'):
    code = portlib.drop_function(code, fn)
code = re.sub(r"// Spreadsheet ID.*\nvar SPREADSHEET_ID = .*\n", '', code)
code = code.replace('SpreadsheetApp.openById(SPREADSHEET_ID)', "aceCentralOpen_('tracking')")
assert 'SPREADSHEET_ID' not in code and 'openById' not in code
code, rename = portlib.rename_top_level(code, 'live')

public = sorted(n for n in portlib.client_calls(html.text) if n not in ('loginUser',))
api = {n: rename[n] for n in public}
injections = {
    'deleteKPITarget': [(1, 'role')],
    'createGoogleDocReport': [(1, 'name')],
    'saveKPITarget': [(0, 'payload:updatedBy')],
    'saveBulkKPITargets': [(0, 'payload:updatedBy')],
}
header = '''/**
 * ACE CENTRAL module "live" — ACE LIVE MC (daily diamond entry by team).
 * Ported from ameen2547/ace-live-tracking-mc by scripts/port/port_live.py:
 * names prefixed live/LIVE_, doGet/loginUser removed, workbook from
 * aceCentralOpen_('tracking'), browser access only through liveCall().
 */
'''
open(os.path.join(out, 'live.gs'), 'w', encoding='utf-8').write(
    header + code.strip() + portlib.dispatcher('live', 'live', 'liveCall', api, injections))

# ---- client ----
html.text = html.text.replace('google.script.run', 'liveRun()')
html.rep('<div id="loginOverlay"\n    class="fixed', '<div id="loginOverlay"\n    class="hidden fixed')
html.sub(r"function checkLoginSession\(\) \{.*?\n    \}\n",
         "function checkLoginSession() {\n"
         "      // ACE CENTRAL: the shared login replaces the old Admin_Users login screen.\n"
         "      AceCentral.ready(function(user) {\n"
         "        loggedUserInfo = { username: user.name, name: user.name, role: user.role };\n"
         "        var nameNode = document.getElementById('userNameDisplay');\n"
         "        if (nameNode) nameNode.textContent = user.name;\n"
         "        showMainApp(loggedUserInfo);\n"
         "      });\n"
         "    }\n")
html.sub(r"function logout\(\) \{.*?\n    \}\n", "function logout() {\n      AceCentral.goToPortal();\n    }\n")
status = "if (typeof showToast === 'function') showToast(err.message, 'error');"
html.rep('\n  <script>\n    let currentVJs = [];', '\n' + portlib.bridge('live', 'liveRun', 'liveCall', status) + '  <script>\n    let currentVJs = [];')
open(os.path.join(out, 'index.html'), 'w', encoding='utf-8').write(html.text)
print('public api:', ', '.join(public))
