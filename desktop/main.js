// ACE Content Portal desktop app: one window that opens the deployed web app.
// Change PORTAL_URL below if the /exec link changes (ACE_PORTAL_URL env var overrides it for testing).
const { app, BrowserWindow, shell, Menu } = require('electron');
const updater = require('./updater');

const PORTAL_URL = process.env.ACE_PORTAL_URL ||
  'https://script.google.com/macros/s/AKfycbykXi_svLi7BmHsHn4p8gUjuMp6qF5ZPfv0kdpTzV_YpHpg9IxuwPrzEAf-B3fNqY1C/exec';
// The web portal blocks desktop browsers and lets only this app in. It recognises the app by this
// query flag (and the UA token below). Older app versions send neither and see the "update" gate.
const APP_URL = PORTAL_URL + (PORTAL_URL.indexOf('?') < 0 ? '?' : '&') + 'aceapp=desktop';
// Custom link (aceportal://open) so the "เปิดแอป" button on the web gate can launch this app.
const PROTOCOL = 'aceportal';

// Google sign-in refuses unknown embedded browsers, so look like normal Chrome.
const CHROME_UA = 'Mozilla/5.0 (' + (process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'Windows NT 10.0; Win64; x64') +
  ') AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + process.versions.chrome + ' Safari/537.36 ACEPortalDesktop/' + app.getVersion();

// Pages that stay inside the app window; anything else opens in the normal browser.
const IN_APP = /^https:\/\/([a-z0-9-]+\.)*(google\.com|googleusercontent\.com|gstatic\.com)(\/|$)/i;

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 360, minHeight: 500,
    title: 'ACE Content Portal', autoHideMenuBar: true,
    webPreferences: { partition: 'persist:ace', contextIsolation: true, sandbox: true }
  });
  win.webContents.setUserAgent(CHROME_UA);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (IN_APP.test(url)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true } };
    if (/^https?:|^mailto:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (ev, url) => {
    if (!IN_APP.test(url)) { ev.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); }
  });
  win.loadURL(APP_URL);
}

if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [require('path').resolve(process.argv[1])]);
else app.setAsDefaultProtocolClient(PROTOCOL);
// Mac delivers aceportal:// links here; just bring the window up.
app.on('open-url', (ev) => { ev.preventDefault(); const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
app.whenReady().then(() => {
  const help = { label: 'ช่วยเหลือ', submenu: [
    { label: 'ตรวจหาอัปเดต…', click: () => updater.check(true) },
    { label: 'เวอร์ชัน ' + app.getVersion(), enabled: false }
  ] };
  if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }, help]));
  else Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'editMenu' }, { role: 'viewMenu' }, help]));
  createWindow();
  updater.start();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
