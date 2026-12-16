'use strict';
// Finds USB drives and their hardware identity on Windows, macOS and Linux.
const { execFile } = require('child_process');
const crypto = require('crypto');
const path = require('path');

const run = (cmd, args) => new Promise(res =>
  execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024, timeout: 20000, windowsHide: true }, (e, out) => res(e ? '' : String(out))));

const winSerial = pnp => (String(pnp || '').split('\\').pop() || '').split('&')[0];

async function win() {
  const ps = "$ErrorActionPreference='SilentlyContinue';" +
    "Get-CimInstance Win32_DiskDrive | Where-Object {$_.InterfaceType -eq 'USB'} | ForEach-Object { $d=$_;" +
    "Get-CimAssociatedInstance -InputObject $d -ResultClassName Win32_DiskPartition | ForEach-Object {" +
    "Get-CimAssociatedInstance -InputObject $_ -ResultClassName Win32_LogicalDisk | ForEach-Object {" +
    "[pscustomobject]@{mount=($_.DeviceID+'\\');label=$_.VolumeName;vol=$_.VolumeSerialNumber;serial=$d.SerialNumber;pnp=$d.PNPDeviceID;model=$d.Model;size=$d.Size} } } } | ConvertTo-Json -Compress";
  const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
  let j = []; try { j = JSON.parse(out || '[]'); } catch (e) { /* none */ }
  if (!Array.isArray(j)) j = [j];
  return j.filter(Boolean).map(x => ({
    mount: x.mount, label: x.label, model: (x.model || '').trim(), size: x.size,
    serial: winSerial(x.pnp) || (x.serial || '').trim(), fallback: x.vol
  }));
}

async function mac() {
  const out = await run('system_profiler', ['SPUSBDataType', '-json']);
  let j; try { j = JSON.parse(out); } catch (e) { return []; }
  const res = [];
  const walk = items => (items || []).forEach(it => {
    (it.Media || []).forEach(m => (m.volumes || []).forEach(v => {
      if (v.mount_point) res.push({ mount: v.mount_point, label: v.name, model: it._name || '', size: m.size_in_bytes, serial: it.serial_num || '', vendor: it.vendor_id || '' });
    }));
    walk(it._items);
  });
  walk(j.SPUSBDataType || j.SPUSBHostDataType);
  return res;
}

async function linux() {
  const out = await run('lsblk', ['-J', '-b', '-o', 'NAME,TRAN,SERIAL,MODEL,VENDOR,SIZE,LABEL,UUID,MOUNTPOINT']);
  let j; try { j = JSON.parse(out); } catch (e) { return []; }
  const res = [];
  (j.blockdevices || []).forEach(d => {
    if (d.tran !== 'usb') return;
    const walk = n => {
      if (n.mountpoint && n.mountpoint !== '[SWAP]') res.push({
        mount: n.mountpoint, label: n.label, model: ((d.vendor || '') + ' ' + (d.model || '')).trim(),
        size: d.size, serial: (d.serial || '').trim(), vendor: (d.vendor || '').trim(), fallback: n.uuid });
      (n.children || []).forEach(walk);
    };
    walk(d);
  });
  return res;
}

function finish(x) {
  const serial = String(x.serial || '').trim(), fb = String(x.fallback || '').trim();
  let raw = '', strength = 'none';
  if (serial) { raw = ['usb', x.vendor || '', x.model || '', serial].join('|'); strength = 'hardware'; }
  else if (fb) { raw = 'vol|' + fb; strength = 'volume'; }
  const hw = raw ? crypto.createHash('sha256').update(raw).digest('hex') : '';
  return { mount: x.mount, label: x.label || '', model: x.model || '', size: Number(x.size) || 0, raw, hw, shortId: hw.slice(0, 8), strength };
}

async function listDrives() {
  let a = [];
  if (process.platform === 'win32') a = await win();
  else if (process.platform === 'darwin') a = await mac();
  else a = await linux();
  // Development only: treat plain folders as drives, e.g. PLOTLINE_DEMO_DRIVES=/tmp/a:/tmp/b
  (process.env.PLOTLINE_DEMO_DRIVES || '').split(path.delimiter).filter(Boolean).forEach(d =>
    a.push({ mount: path.resolve(d), label: path.basename(d), model: 'Demo folder (development only)', serial: 'demo-' + path.basename(d), vendor: 'demo', size: 0 }));
  const seen = new Set();
  return a.map(finish).filter(d => d.mount && !seen.has(d.mount) && seen.add(d.mount));
}

module.exports = { listDrives };
