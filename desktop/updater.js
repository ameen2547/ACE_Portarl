// Checks GitHub Releases for a newer app version, shows what's new, and updates on request.
// Release tag format: desktop-v1.2.3. The release text is shown as the "what's new" list.
const { app, dialog, net, shell, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const REPO = 'ameen2547/ACE_Portarl';
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
let busy = false;
let skipped = null;

function assetName() {
  if (process.platform === 'win32') return 'ACE-Portal-Setup.exe';
  if (process.platform === 'darwin') return process.arch === 'arm64' ? 'ACE-Portal.dmg' : 'ACE-Portal-Mac-Intel.dmg';
  return null;
}

function newer(a, b) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

async function latestRelease() {
  const res = await net.fetch('https://api.github.com/repos/' + REPO + '/releases?per_page=20', { headers: { Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error('GitHub ' + res.status);
  const list = await res.json();
  return list.filter(r => !r.draft && !r.prerelease && /^desktop-v\d/.test(r.tag_name))
    .map(r => Object.assign(r, { version: r.tag_name.replace(/^desktop-v/, '') }))
    .sort((x, y) => (newer(x.version, y.version) ? -1 : 1))[0];
}

function notesText(body) {
  const t = String(body || '').replace(/\r/g, '').replace(/^#+\s*/gm, '').replace(/\*\*/g, '').trim();
  return t ? t.slice(0, 1500) : 'ปรับปรุงการทำงานและแก้ไขข้อผิดพลาด';
}

async function download(url, dest, win) {
  const res = await net.fetch(url);
  if (!res.ok) throw new Error('ดาวน์โหลดไม่สำเร็จ (' + res.status + ')');
  const total = Number(res.headers.get('content-length')) || 0;
  const out = fs.createWriteStream(dest);
  const reader = res.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    if (!out.write(Buffer.from(value))) await new Promise(r => out.once('drain', r));
    if (win && total) win.setProgressBar(got / total);
  }
  await new Promise((resolve, reject) => out.end(err => (err ? reject(err) : resolve())));
  if (win) win.setProgressBar(-1);
}

async function install(file) {
  if (process.platform === 'win32') {
    const current = process.env.PORTABLE_EXECUTABLE_FILE;
    if (!current) {
      // Installed app: run the new installer silently, then it starts the app again.
      spawn(file, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
      app.quit();
      return;
    }
    // Replace the running .exe after it exits, then start the new one.
    const script = path.join(app.getPath('temp'), 'ace-portal-update.cmd');
    fs.writeFileSync(script, [
      '@echo off',
      'set N=0',
      ':retry',
      'timeout /t 2 /nobreak >nul',
      'move /y "' + file + '" "' + current + '" >nul 2>&1 || (set /a N+=1 & if %N% lss 15 goto retry)',
      'start "" "' + current + '"',
      'del "%~f0"'
    ].join('\r\n'));
    spawn('cmd.exe', ['/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    app.quit();
  } else {
    await shell.openPath(file);
    await dialog.showMessageBox({
      type: 'info', buttons: ['ตกลง'],
      message: 'ดาวน์โหลดเวอร์ชันใหม่แล้ว',
      detail: 'ในหน้าต่างที่เปิดขึ้น ให้ลากไอคอน ACE Content Portal ไปที่โฟลเดอร์ Applications แล้วเลือก "แทนที่" (Replace)\n\nแอปจะปิดตัวเองตอนนี้ เปิดใหม่จาก Applications ได้เลย'
    });
    app.quit();
  }
}

async function check(manual) {
  if (busy) return;
  busy = true;
  const win = BrowserWindow.getAllWindows()[0];
  try {
    const rel = await latestRelease();
    const current = app.getVersion();
    if (!rel || !newer(rel.version, current)) {
      if (manual) dialog.showMessageBox(win, { type: 'info', buttons: ['ตกลง'], message: 'ใช้เวอร์ชันล่าสุดอยู่แล้ว', detail: 'เวอร์ชัน ' + current });
      return;
    }
    if (!manual && skipped === rel.version) return;
    const name = assetName();
    const asset = rel.assets.find(a => a.name === name);
    const r = await dialog.showMessageBox(win, {
      type: 'info',
      buttons: asset ? ['อัปเดตเลย', 'ไว้ทีหลัง'] : ['เปิดหน้าดาวน์โหลด', 'ไว้ทีหลัง'],
      defaultId: 0, cancelId: 1,
      title: 'มีอัปเดตใหม่',
      message: 'มีเวอร์ชันใหม่ ' + rel.version + ' (ตอนนี้ใช้ ' + current + ')',
      detail: 'มีอะไรใหม่:\n' + notesText(rel.body)
    });
    if (r.response !== 0) { skipped = rel.version; return; }
    if (!asset) { shell.openExternal(rel.html_url); return; }
    const dir = process.platform === 'win32' && process.env.PORTABLE_EXECUTABLE_DIR ? process.env.PORTABLE_EXECUTABLE_DIR : app.getPath('downloads');
    const dest = path.join(dir, process.platform === 'win32' ? 'ACE-Portal-update.exe' : name);
    await download(asset.browser_download_url, dest, win);
    await install(dest);
  } catch (e) {
    if (manual) dialog.showMessageBox(win, { type: 'warning', buttons: ['ตกลง'], message: 'ตรวจหาอัปเดตไม่สำเร็จ', detail: String(e && e.message || e) });
  } finally {
    busy = false;
  }
}

function start() {
  if (!app.isPackaged) return;
  setTimeout(() => check(false), 8000);
  setInterval(() => check(false), CHECK_EVERY_MS);
}

module.exports = { start, check };
