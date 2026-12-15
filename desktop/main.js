// ACE Content Portal desktop app: one window that opens the deployed web app.
// Change PORTAL_URL below if the /exec link changes (ACE_PORTAL_URL env var overrides it for testing).
const { app, BrowserWindow, shell, Menu, dialog } = require('electron');
const APP_START = Date.now();
const updater = require('./updater');

const PORTAL_URL = process.env.ACE_PORTAL_URL ||
  'https://script.google.com/macros/s/AKfycbykXi_svLi7BmHsHn4p8gUjuMp6qF5ZPfv0kdpTzV_YpHpg9IxuwPrzEAf-B3fNqY1C/exec';
// The web portal blocks desktop browsers and lets only this app in. It recognises the app by this
// query flag (and the UA token below). Older app versions send neither and see the "update" gate.
const APP_URL = PORTAL_URL + (PORTAL_URL.indexOf('?') < 0 ? '?' : '&') + 'aceapp=desktop';
function isPortalDeploymentUrl(url) {
  try {
    const base = new URL(PORTAL_URL);
    const target = new URL(url);
    return target.origin === base.origin && target.pathname === base.pathname;
  } catch (e) { return false; }
}
function isPortalContentUrl(url) {
  try {
    const target = new URL(url);
    return target.protocol === 'https:' && target.hostname === 'script.googleusercontent.com' && target.pathname.startsWith('/macros/');
  } catch (e) { return false; }
}
function isGoogleAuthUrl(url) {
  try {
    const target = new URL(url);
    return target.protocol === 'https:' && (target.hostname === 'accounts.google.com' || target.hostname === 'oauth2.googleapis.com');
  } catch (e) { return false; }
}
function portalTargetFromProtocol(raw) {
  try {
    const link = new URL(raw);
    if (link.protocol !== PROTOCOL + ':' || link.hostname !== 'open') return null;
    const target = link.searchParams.get('url');
    if (!target || !isPortalDeploymentUrl(target)) return null;
    const parsed = new URL(target);
    parsed.searchParams.set('aceapp', 'desktop');
    return parsed.toString();
  } catch (e) { return null; }
}
// Custom link (aceportal://open) so the "เปิดแอป" button on the web gate can launch this app.
const PROTOCOL = 'aceportal';

// Google sign-in refuses unknown embedded browsers, so look like normal Chrome.
const CHROME_UA = 'Mozilla/5.0 (' + (process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'Windows NT 10.0; Win64; x64') +
  ') AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + process.versions.chrome + ' Safari/537.36 ACEPortalDesktop/' + app.getVersion();

// Pages that stay inside the app window; anything else opens in the normal browser.
const IN_APP = /^https:\/\/([a-z0-9-]+\.)*(google\.com|googleusercontent\.com|gstatic\.com)(\/|$)/i;

// Splash shown instantly while the portal loads behind it (Apps Script pages take a few seconds).
function splashHtml() {
  let logo = '';
  try { logo = 'data:image/svg+xml;base64,' + require('fs').readFileSync(require('path').join(__dirname, 'assets', 'app-logo.svg')).toString('base64'); } catch (e) {}
  return 'data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><html><body style="margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;' +
    'background:radial-gradient(ellipse at 30% 10%,#4c1d95,#1e0b3a 50%,#0b0614);color:#ede9fe;font-family:Segoe UI,Tahoma,sans-serif;-webkit-app-region:drag">' +
    (logo ? '<img src="' + logo + '" style="width:110px;height:110px;border-radius:26px;box-shadow:0 0 40px rgba(139,92,246,.6);animation:p 1.4s ease-in-out infinite">' : '') +
    '<div style="margin-top:22px;font-size:15px;letter-spacing:.5px">กำลังโหลด ACE Content Portal...</div>' +
    '<style>@keyframes p{50%{transform:scale(1.06)}}</style></body></html>');
}
let mainWin = null;
let pendingPortalUrl = null;
function navigateToPortalTarget(url) {
  const target = portalTargetFromProtocol(url);
  if (!target) return false;
  if (!mainWin || mainWin.isDestroyed()) { pendingPortalUrl = target; return true; }
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.loadURL(target);
  mainWin.focus();
  return true;
}

// ⚡ Performance ของแอป: เวลาเปิด, หน่วยความจำ, CPU ส่งให้หน้าเว็บ (แผง เครื่องมือระบบ > Performance)
const perf = { startupMs: null, firstPaintMs: null, memoryMB: null, cpuPercent: null, version: app.getVersion(), platform: process.platform };
function sampleMetrics() {
  try {
    const m = app.getAppMetrics();
    perf.memoryMB = Math.round(m.reduce((s, p) => s + ((p.memory && p.memory.workingSetSize) || 0), 0) / 1024);
    perf.cpuPercent = Math.round(m.reduce((s, p) => s + ((p.cpu && p.cpu.percentCPUUsage) || 0), 0) * 10) / 10;
  } catch (e) {}
  return perf;
}
function pushMetrics() {
  const w = mainWin;
  if (!w || w.isDestroyed()) return;
  const code = 'window.__aceDesktopPerf=' + JSON.stringify(sampleMetrics()) + ';';
  try { w.webContents.mainFrame.framesInSubtree.forEach((f) => { try { f.executeJavaScript(code).catch(() => {}); } catch (e) {} }); } catch (e) {}
}
function showPerfDialog() {
  const p = sampleMetrics();
  const t = (ms) => ms == null ? '-' : (ms / 1000).toFixed(1) + ' วินาที';
  dialog.showMessageBox(mainWin || undefined, { type: 'info', title: 'ประสิทธิภาพแอป', message: 'ACE Portal ' + p.version,
    detail: 'เปิดแอปจนเห็นหน้า: ' + t(p.startupMs) + '\nโหลดหน้าเว็บเสร็จ: ' + t(p.firstPaintMs) + '\nหน่วยความจำรวม: ' + (p.memoryMB == null ? '-' : p.memoryMB + ' MB') + '\nCPU ตอนนี้: ' + (p.cpuPercent == null ? '-' : p.cpuPercent + '%') });
}

function createWindow() {
  const splash = new BrowserWindow({ width: 420, height: 320, frame: false, resizable: false, center: true, backgroundColor: '#1e0b3a', show: true, skipTaskbar: true });
  splash.loadURL(splashHtml());
  const win = mainWin = new BrowserWindow({
    width: 1280, height: 860, minWidth: 360, minHeight: 500, show: false, backgroundColor: '#1e0b3a',
    title: 'ACE Content Portal', autoHideMenuBar: true,
    webPreferences: { partition: 'persist:ace', contextIsolation: true, sandbox: true }
  });
  win.webContents.setUserAgent(CHROME_UA);
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Deep links to this portal stay in the existing app window, so a shared
    // page link never creates a second portal window or leaves the current app.
    if (isPortalDeploymentUrl(url) || isPortalContentUrl(url)) { win.loadURL(url); return { action: 'deny' }; }
    // Google sign-in and Drive pickers may use a popup, but cannot replace the portal window.
    if (isGoogleAuthUrl(url) || IN_APP.test(url)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true } };
    if (/^https?:|^mailto:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  const guardPortalNavigation = (ev, url) => {
    if (isPortalDeploymentUrl(url) || isPortalContentUrl(url) || isGoogleAuthUrl(url)) return;
    ev.preventDefault();
    if (/^https?:|^mailto:/i.test(url)) shell.openExternal(url);
  };
  win.webContents.on('will-navigate', guardPortalNavigation);
  win.webContents.on('will-redirect', guardPortalNavigation);
  // Show the portal as soon as its page (and the app frame inside it) has painted; never wait more than 12 s.
  let shown = false;
  const reveal = () => { if (shown || win.isDestroyed()) return; shown = true; perf.startupMs = Date.now() - APP_START; win.show(); if (!splash.isDestroyed()) splash.close(); };
  win.webContents.on('did-frame-finish-load', (ev, isMain) => { if (!isMain) setTimeout(reveal, 150); });
  win.webContents.once('did-finish-load', () => setTimeout(reveal, 2500));
  win.webContents.on('did-fail-load', reveal);
  win.webContents.on('did-frame-finish-load', () => { if (perf.firstPaintMs == null) perf.firstPaintMs = Date.now() - APP_START; setTimeout(pushMetrics, 500); });
  setTimeout(reveal, 12000);
  win.on('closed', () => { if (!splash.isDestroyed()) splash.close(); mainWin = null; });
  const initialUrl = pendingPortalUrl || APP_URL;
  pendingPortalUrl = null;
  win.loadURL(initialUrl);
}
// Keep loading at full speed even while the window is hidden behind the splash.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [require('path').resolve(process.argv[1])]);
else app.setAsDefaultProtocolClient(PROTOCOL);
// Mac delivers aceportal:// links here; just bring the window up.
app.on('open-url', (ev, url) => { ev.preventDefault(); if (!navigateToPortalTarget(url)) { const w = mainWin; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } } });

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', (event, argv) => {
  const protocolUrl = (argv || []).find((arg) => /^aceportal:\/\//i.test(arg));
  if (!protocolUrl || !navigateToPortalTarget(protocolUrl)) { const w = mainWin; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } }
});
const startupProtocolUrl = process.argv.find((arg) => /^aceportal:\/\//i.test(arg));
if (startupProtocolUrl) pendingPortalUrl = portalTargetFromProtocol(startupProtocolUrl);
app.whenReady().then(() => {
  const help = { label: 'ช่วยเหลือ', submenu: [
    { label: 'ตรวจหาอัปเดต…', click: () => updater.check(true) },
    { label: 'ประสิทธิภาพแอป…', click: showPerfDialog },
    { label: 'เวอร์ชัน ' + app.getVersion(), enabled: false }
  ] };
  if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }, help]));
  else Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'editMenu' }, { role: 'viewMenu' }, help]));
  createWindow();
  updater.start();
  setInterval(pushMetrics, 60000);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
