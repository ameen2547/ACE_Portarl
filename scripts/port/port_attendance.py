"""Port ameen2547/ACE-ATD_PORTRAL into modules/attendance.
Usage: python3 scripts/port/port_attendance.py <ACE-ATD_PORTRAL checkout> modules/attendance
"""
import os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import portlib

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
code = open(os.path.join(src, 'Code.gs'), encoding='utf-8-sig').read()
html = portlib.Html(open(os.path.join(src, 'Index.html'), encoding='utf-8-sig').read())

# Logins are replaced by the ACE CENTRAL login.
for fn in ('doGet', 'loginEmployee', 'loginAdmin', 'logoutUser'):
    code = portlib.drop_function(code, fn)

# Attendance database = ACE CENTRAL "attendance" workbook.
code = re.sub(r"function getDatabase\(\) \{.*?\n\}\n",
              "function getDatabase() {\n  return aceCentralOpen_('attendance');\n}\n", code, count=1, flags=re.S)
# Roster source workbook ('vj mc all' with employee passwords/status).
code = code.replace(
    "const SOURCE_SPREADSHEET_ID = PropertiesService.getScriptProperties().getProperty('SOURCE_SPREADSHEET_ID') || '';",
    "const SOURCE_SPREADSHEET_ID = PropertiesService.getScriptProperties().getProperty('ACE_SHEET_ATTENDANCE_ROSTER') || PropertiesService.getScriptProperties().getProperty('SOURCE_SPREADSHEET_ID') || '';")
assert "getProperty('ACE_SHEET_ATTENDANCE_ROSTER')" in code

# Sessions come from ACE CENTRAL (set per request by attendanceCall).
code = re.sub(r"function getAuthenticatedSession_\(clientUser\) \{.*?\n\}\n",
              "function getAuthenticatedSession_(clientUser) {\n"
              "  // ACE CENTRAL: the verified shared-login session for this request (see attendanceCall).\n"
              "  return ATD_CENTRAL_SESSION_;\n"
              "}\n", code, count=1, flags=re.S)
code = code.replace("function createAuthSession_(user) {", "var ATD_CENTRAL_SESSION_ = null;\n\nfunction createAuthSession_(user) {", 1)

code, rename = portlib.rename_top_level(code, 'atd')
assert 'ATD_ATD_CENTRAL_SESSION_' in code
code = code.replace('ATD_ATD_CENTRAL_SESSION_', 'ATD_CENTRAL_SESSION_')

drop = {'loginEmployee', 'loginAdmin', 'logoutUser', 'getEmployeeLoginNameOptions'}
public = sorted(n for n in portlib.client_calls(html.text) if n not in drop)
missing = [n for n in public if n not in rename]
assert not missing, missing
api_lines = ',\n'.join("    %s: '%s'" % (n, rename[n]) for n in public)

central = r'''

/**
 * ACE CENTRAL identity -> Work Attendance session.
 * Admin sessions map to Admin / Super Admin. VJ/MC sessions map to the
 * employee row with the same Stage Name in this module's 'vj mc all' roster.
 */
function atdCentralProfile_(central) {
  if (central.type === 'ADMIN') {
    return { username: central.name, name: central.name, role: central.role === 'SUPER_ADMIN' ? 'Super Admin' : 'Admin', idTikTok: '', userType: 'Admin' };
  }
  const ss = atdGetDatabase_();
  const sheet = ss.getSheetByName('vj mc all');
  if (!sheet) return null;
  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(h => String(h).trim().toUpperCase());
  const col = name => headers.indexOf(name);
  const idx = { name: col('NAME'), stgeName: col('STGE NAME'), team: col('TEAM'), role: col('ROLE'), workStart: col('WORK START'), idTikTok: col('IDTIKTOK'), shift: col('SHIFT'), status: col('STATUS'), empStatus: col('EMPLOYMENT_STATUS'), employeeId: col('EMPLOYEE ID') };
  const wanted = String(central.name || '').trim().toLowerCase();
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const stge = String(row[idx.stgeName] || row[idx.name] || '').trim();
    if (!stge || stge.toLowerCase() !== wanted) continue;
    if (idx.empStatus >= 0 && String(row[idx.empStatus]).trim() === 'Resigned') return { blocked: 'บัญชีนี้พ้นสภาพการทำงานแล้ว (Resigned) กรุณาติดต่อผู้ดูแลระบบ' };
    if (idx.status >= 0 && String(row[idx.status]).trim() === 'Locked') return { blocked: 'บัญชีนี้ถูกล็อคในระบบเวลาเข้างาน กรุณาติดต่อผู้ดูแลระบบ' };
    const team = row[idx.team] ? String(row[idx.team]).trim() : 'DEFAULT';
    const shift = atdGetTeamShiftConfig_(ss, team);
    return {
      name: row[idx.name] || stge, stgeName: stge, username: stge,
      employeeId: idx.employeeId >= 0 ? String(row[idx.employeeId] || '') : '',
      team: team, role: row[idx.role] || 'Employee',
      workStart: shift.workStart || atdFormatDateOrTime_(row[idx.workStart]) || '08:30:00',
      workEnd: shift.workEnd || '17:30:00', lateThreshold: shift.lateThreshold || '08:45:00',
      idTikTok: row[idx.idTikTok] || '', shift: row[idx.shift] || 'กะปกติ', userType: 'Employee'
    };
  }
  return { blocked: 'ไม่พบ Stage Name "' + central.name + '" ในรายชื่อพนักงานของระบบเวลาเข้างาน' };
}

function atdPublicApi_() {
  return {
%s
  };
}

/** Single browser entry point for module "attendance": attendanceCall(sessionToken, method, args). */
function attendanceCall(sessionToken, method, args) {
  const check = aceCentralValidateSession(sessionToken, 'attendance', '');
  if (!check.success) return { success: false, __aceCentralError: true, code: check.code || 'AUTH', message: check.message };
  const name = String(method || '');
  const api = atdPublicApi_();
  if (name !== 'getCentralUser' && !Object.prototype.hasOwnProperty.call(api, name)) return { success: false, __aceCentralError: true, code: 'NOT_FOUND', message: 'ไม่พบคำสั่ง ' + name };
  const profile = atdCentralProfile_(check.user);
  if (!profile || profile.blocked) return { success: false, __aceCentralError: true, code: 'NO_PROFILE', message: (profile && profile.blocked) || 'ไม่พบข้อมูลผู้ใช้ในระบบเวลาเข้างาน' };
  ATD_CENTRAL_SESSION_ = {
    userType: profile.userType, username: profile.username || profile.stgeName || profile.name,
    name: profile.name || profile.stgeName || profile.username, stgeName: profile.stgeName || '',
    team: profile.team || '', role: profile.role || '', issuedAt: Date.now()
  };
  profile.sessionToken = 'ace-central';
  if (name === 'getCentralUser') return { success: true, user: profile };
  const callArgs = Array.isArray(args) ? args.slice(0, 12) : [];
  return globalThis[api[name]].apply(null, callArgs);
}
''' % api_lines

header = '''/**
 * ACE CENTRAL module "attendance" — ACE Work Attendance.
 * Ported from ameen2547/ACE-ATD_PORTRAL by scripts/port/port_attendance.py:
 * names prefixed atd/ATD_, own logins removed (ACE CENTRAL login is used and
 * mapped to Admin / Super Admin / Employee), database from
 * aceCentralOpen_('attendance'), browser access only through attendanceCall().
 */
'''
open(os.path.join(out, 'attendance.gs'), 'w', encoding='utf-8').write(header + code.strip() + central)

# ---- client ----
html.text = html.text.replace('google.script.run', 'atdRun()')
html.rep('<section id="view-login" class="auth-container">', '<section id="view-login" class="auth-container d-none">')
html.rep("      loadEmployeeLoginNameOptions();\n      setupActivityListeners();", "      startAceCentralSession_();\n      setupActivityListeners();")
html.sub(r"function executeAutoLogout\(\) \{.*?\n    \}\n", "function executeAutoLogout() {\n      AceCentral.goToPortal();\n    }\n")
html.sub(r"function confirmLogout\(\) \{.*?\n    \}\n",
         "function confirmLogout() {\n      showModalConfirm('กลับหน้าหลัก?', 'ออกจากระบบเวลาเข้างานและกลับไปหน้า ACE CENTRAL', function() { AceCentral.goToPortal(); });\n    }\n")
start_fn = '''
    // ACE CENTRAL: open the right dashboard for the shared-login user.
    function startAceCentralSession_() {
      AceCentral.ready(function() {
        atdRun().withSuccessHandler(function(res) {
          if (!res || !res.success) return;
          currentUser = res.user;
          setupUserProfileUI();
          if (currentUser.userType === 'Employee') { showView('view-emp-dashboard'); loadEmployeeDashboardData(); }
          else { showView('view-admin-analytics'); loadAnalyticsDashboard(); }
        }).withFailureHandler(function(err) {
          var box = document.getElementById('aceCentralAuthMessage');
          if (box) { box.textContent = err && err.message ? err.message : String(err); box.classList.remove('hidden'); box.style.display = 'block'; }
        }).getCentralUser();
      });
    }
'''
html.rep("\n    function fetchClientIp() {", start_fn + "\n    function fetchClientIp() {")
status = "if (typeof showModalAlert === 'function') showModalAlert('ACE CENTRAL', err.message, 'error');"
first_inline = html.text.index('  <script>\n', html.text.index('html2pdf.bundle.min.js'))
html.text = html.text[:first_inline] + portlib.bridge('attendance', 'atdRun', 'attendanceCall', status) + html.text[first_inline:]
open(os.path.join(out, 'index.html'), 'w', encoding='utf-8').write(html.text)
print('public api (%d):' % len(public), ', '.join(public))
