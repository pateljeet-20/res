'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const boot = ipcRenderer.sendSync('boot:get');
const inv = (c, a) => ipcRenderer.invoke(c, a);
contextBridge.exposeInMainWorld('native', {
  profile: boot.profile, state: boot.state, sample: boot.sample, platform: process.platform,
  profileCreate: name => inv('profile:create', { name }),
  profileRemove: () => inv('profile:remove'),
  drives: () => inv('drives:list'),
  setup: a => inv('vault:setup', a),
  unlock: a => inv('vault:unlock', a),
  save: a => inv('vault:save', a),
  lock: k => inv('vault:lock', { k }),
  changePass: a => inv('vault:changePass', a),
  rotate: a => inv('vault:rotate', a),
  recover: a => inv('vault:recover', a),
  stateSave: text => inv('state:save', { text }),
  onRemoved: cb => ipcRenderer.on('vault:removed', (_e, d) => cb(d)),
  onDrives: cb => ipcRenderer.on('drives:changed', (_e, d) => cb(d))
});
