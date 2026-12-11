// ACE Content Portal desktop app: one window that opens the deployed web app.
// Change PORTAL_URL below if the /exec link changes (ACE_PORTAL_URL env var overrides it for testing).
const { app, BrowserWindow, shell, Menu } = require('electron');

const PORTAL_URL = process.env.ACE_PORTAL_URL ||
  'https://script.google.com/macros/s/AKfycbykXi_svLi7BmHsHn4p8gUjuMp6qF5ZPfv0kdpTzV_YpHpg9IxuwPrzEAf-B3fNqY1C/exec';

// Google sign-in refuses unknown embedded browsers, so look like normal Chrome.
const CHROME_UA = 'Mozilla/5.0 (' + (process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'Windows NT 10.0; Win64; x64') +
  ') AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + process.versions.chrome + ' Safari/537.36';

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
  win.loadURL(PORTAL_URL);
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
app.whenReady().then(() => {
  if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]));
  else Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'editMenu' }, { role: 'viewMenu' }]));
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
