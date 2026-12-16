'use strict';
const { app, BrowserWindow, ipcMain, shell, powerMonitor, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { listDrives } = require('./lib/drives');
const vault = require('./lib/vault');

if (!app.requestSingleInstanceLock()) app.quit();

const file = n => path.join(app.getPath('userData'), n);
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
const writeAtomic = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.tmp'; fs.writeFileSync(tmp, t); fs.renameSync(tmp, f); };

let win = null, profile = null, lastDrives = '';
const sessions = {};           // vault key -> { mk, file, drive, mount }
const send = (c, d) => { if (win && !win.isDestroyed()) win.webContents.send(c, d); };
const saveProfile = () => writeAtomic(file('profile.json'), JSON.stringify(profile));

function lockVault(k, reason) {
  const s = sessions[k]; if (!s) return;
  s.mk.fill(0); delete sessions[k];
  send('vault:removed', { k, reason });
}
const lockAll = reason => Object.keys(sessions).forEach(k => lockVault(k, reason));

const wrap = fn => async (_e, a) => {
  try { return Object.assign({ ok: true }, await fn(a || {})); }
  catch (err) { return { ok: false, error: err.code || 'ERROR', message: err.code ? '' : String(err.message || err) }; }
};
const driveAt = async mount => { const d = (await listDrives()).find(x => x.mount === mount); if (!d) { const e = new Error('NO_DRIVE'); e.code = 'NO_DRIVE'; throw e; } return d; };
const need = () => { if (!profile) { const e = new Error('NO_PROFILE'); e.code = 'NO_PROFILE'; throw e; } };
const publicProfile = () => profile;

ipcMain.on('boot:get', e => {
  profile = readJSON(file('profile.json'), null);
  const sf = file('state.json');
  e.returnValue = { profile, state: fs.existsSync(sf) ? fs.readFileSync(sf, 'utf8') : null, sample: process.env.PLOTLINE_SAMPLE === '1' };
});
ipcMain.handle('state:save', wrap(({ text }) => { writeAtomic(file('state.json'), text); return {}; }));
ipcMain.handle('profile:create', wrap(({ name }) => {
  if (profile) throw Object.assign(new Error('EXISTS'), { code: 'EXISTS' });
  profile = { id: crypto.randomUUID(), name: String(name || 'Profile').slice(0, 60), created: new Date().toISOString().slice(0, 10), vaults: {} };
  saveProfile(); return { profile };
}));
ipcMain.handle('profile:remove', wrap(() => { lockAll('profile removed'); profile = null; try { fs.unlinkSync(file('profile.json')); } catch (e) { /* none */ } return {}; }));
ipcMain.handle('drives:list', wrap(async () => ({ drives: await listDrives() })));

ipcMain.handle('vault:setup', wrap(async ({ k, mount, passphrase, text, allowWeak }) => {
  need(); if (profile.vaults[k]) throw Object.assign(new Error('EXISTS'), { code: 'EXISTS' });
  const drive = await driveAt(mount);
  if (Object.values(profile.vaults).some(v => v.hw === drive.hw)) throw Object.assign(new Error('DRIVE_USED'), { code: 'DRIVE_USED' });
  const r = await vault.create({ k, profileId: profile.id, drive, passphrase, text, allowWeak });
  profile.vaults[k] = { hw: drive.hw, shortId: drive.shortId, label: drive.label || drive.model, strength: drive.strength, created: new Date().toISOString().slice(0, 10) };
  saveProfile(); sessions[k] = { mk: r.mk, file: r.file, drive };
  return { profile, recoveryKey: r.recoveryKey, drive: { label: drive.label, mount, shortId: drive.shortId } };
}));
ipcMain.handle('vault:unlock', wrap(async ({ k, mount, passphrase }) => {
  need(); const drive = await driveAt(mount);
  const r = await vault.open({ k, profile, drive, passphrase });
  sessions[k] = { mk: r.mk, file: r.file, drive };
  return { text: r.text, drive: { label: drive.label, mount, shortId: drive.shortId } };
}));
ipcMain.handle('vault:save', wrap(({ k, text }) => { const s = sessions[k]; if (!s) throw Object.assign(new Error('LOCKED'), { code: 'LOCKED' }); vault.save(s, text); return {}; }));
ipcMain.handle('vault:lock', wrap(({ k }) => { lockVault(k, 'ejected'); return {}; }));
ipcMain.handle('vault:changePass', wrap(async ({ k, oldPass, newPass }) => { const s = sessions[k]; if (!s) throw Object.assign(new Error('LOCKED'), { code: 'LOCKED' }); await vault.changePassphrase(s, oldPass, newPass); return {}; }));
ipcMain.handle('vault:rotate', wrap(async ({ k, passphrase }) => { const s = sessions[k]; if (!s) throw Object.assign(new Error('LOCKED'), { code: 'LOCKED' }); return { recoveryKey: await vault.rotateRecovery(s, passphrase) }; }));
ipcMain.handle('vault:recover', wrap(async ({ k, mount, recoveryKey, newPass }) => {
  need(); const drive = await driveAt(mount);
  const r = await vault.recover({ k, profile, drive, recoveryKey, newPass });
  profile.vaults[k] = Object.assign({}, profile.vaults[k], { hw: drive.hw, shortId: drive.shortId, label: drive.label || drive.model, strength: drive.strength });
  saveProfile(); sessions[k] = { mk: r.mk, file: r.file, drive };
  return { text: r.text, recoveryKey: r.recoveryKey, profile, drive: { label: drive.label, mount, shortId: drive.shortId } };
}));

// Lock a vault the moment its drive disappears, and tell the window when drives change.
async function watch() {
  for (const k of Object.keys(sessions)) if (!fs.existsSync(sessions[k].file)) lockVault(k, 'drive removed');
}
async function watchDrives() {
  const list = await listDrives(), sig = JSON.stringify(list.map(d => d.hw + d.mount));
  for (const k of Object.keys(sessions)) { const s = sessions[k]; if (!list.some(d => d.hw === s.drive.hw)) lockVault(k, 'drive removed'); }
  if (sig !== lastDrives) { lastDrives = sig; send('drives:changed', list); }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 880, minWidth: 980, minHeight: 640, title: 'Plotline', backgroundColor: '#F2F2F7',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: !app.isPackaged }
  });
  win.setContentProtection(true);                       // blocks screenshots and screen sharing of the window (Windows, macOS)
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^(https:|mailto:)/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.on('closed', () => { win = null; });
}

app.whenReady().then(() => {
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  createWindow();
  setInterval(watch, 1500);
  setInterval(() => watchDrives().catch(() => {}), 5000);
  setInterval(() => { if (powerMonitor.getSystemIdleTime() > 15 * 60) lockAll('idle for 15 minutes'); }, 30000);
  powerMonitor.on('lock-screen', () => lockAll('screen locked'));
  powerMonitor.on('suspend', () => lockAll('computer went to sleep'));
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('before-quit', () => lockAll('app closing'));
app.on('window-all-closed', () => { lockAll('app closing'); app.quit(); });
