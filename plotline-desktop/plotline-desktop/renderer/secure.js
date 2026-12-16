/* Secure drives (desktop build).
   Inquiry names, Payment A and Payment B are kept in three encrypted vaults, each on its own USB drive
   and bound to that drive's hardware ID. Encryption happens in the main process; this file only holds
   the data in memory while a drive is connected and wipes it when the drive is ejected or removed. */
const NT = window.native;
const VK = { N: 'Inquiry names', A: 'Payment A', B: 'Payment B' };
const DESC = {
  N: 'Names, phone numbers and emails of every inquiry and customer.',
  A: 'Payment A: agreed amounts, installment dates, payments received and their change history.',
  B: 'Payment B: agreed amounts, installment dates, payments received and their change history.'
};
const ERR = {
  WRONG_DRIVE: 'This is not the drive that was set up for this data.', BAD_PASSPHRASE: 'Wrong passphrase.',
  BAD_RECOVERY: 'That recovery key does not match this vault.', NO_VAULT: 'No vault was found on this drive.',
  DRIVE_USED: 'This drive is already used for another vault. Use a different drive.',
  NO_SERIAL: 'This drive has no hardware serial number. Tick the box to allow a weaker volume ID, or use another drive.',
  WEAK_PASS: 'Use a passphrase of at least 10 characters.', NO_DRIVE: 'That drive is no longer connected.',
  NO_PROFILE: 'Create a profile first.', EXISTS: 'Already set up.', LOCKED: 'The drive is locked.'
};
const errText = r => ERR[r.error] || ('Something went wrong. ' + (r.message || r.error || ''));
const fmtSize = n => n ? (n >= 1e12 ? (n / 1e12).toFixed(1) + ' TB' : (n / 1e9).toFixed(n >= 1e11 ? 0 : 1) + ' GB') : '';
let PROFILE = NT.profile, UID = 1, DRIVES = [];
const V = { N: { on: false }, A: { on: false }, B: { on: false } };

const ensureUid = () => { [...inquiries, ...customers].forEach(r => { if (!r.uid) r.uid = 'u' + (UID++); }); };
const auK = a => a.plan === 'B' ? 'B' : 'A';
const lockedPlan = () => ({ locked: true, agreed: 0, count: 0, freq: 'Monthly', start: '', note: '', rows: [] });
const getSecret = k => {
  ensureUid();
  if (k === 'N') { const f = r => ({ u: r.uid, name: r.name, phone: r.phone, email: r.email }); return { i: inquiries.map(f), c: customers.map(f) }; }
  return { p: customers.map(c => ({ u: c.uid, plan: c.plans[k], log: c.log.filter(l => l.plan === k) })), a: AUDIT.filter(a => auK(a) === k) };
};
const wipe = k => {
  if (k === 'N') { [...inquiries, ...customers].forEach(r => { r.name = 'Locked contact'; r.phone = ''; r.email = ''; }); }
  else {
    customers.forEach(c => { c.plans[k] = lockedPlan(); c.log = c.log.filter(l => l.plan !== k); });
    for (let j = AUDIT.length - 1; j >= 0; j--) if (auK(AUDIT[j]) === k) AUDIT.splice(j, 1);
  }
};
const restore = (k, s) => {
  if (k === 'N') {
    const m = new Map([...inquiries, ...customers].map(r => [r.uid, r]));
    [...s.i, ...s.c].forEach(x => { const r = m.get(x.u); if (r) { r.name = x.name; r.phone = x.phone; r.email = x.email; } });
  } else {
    const m = new Map(customers.map(c => [c.uid, c]));
    s.p.forEach(x => { const c = m.get(x.u); if (c) { c.plans[k] = x.plan; c.log.push(...x.log); } });
    AUDIT.push(...s.a); AUDIT.sort((a, b) => b.at.localeCompare(a.at));
  }
};
const isLocked = k => PROFILE && PROFILE.vaults[k] && !V[k].on;
const LKc = c => c.plans.A.locked || c.plans.B.locked;
const mk = (c, v) => LKc(c) ? `<span class='pill'>Locked</span>` : v;
const lockedPanel = k => `<div class='panel' style='margin-bottom:14px'><h3>Payment ${k}</h3><p class='hint'>Locked. The amounts, dates and payments for Payment ${k} are stored only on their own encrypted USB drive. Plug it in and unlock it to see them.</p><button class='ghost' data-sv='1'>Open Secure drives</button></div>`;
const lockBanner = ks => { const l = ks.filter(isLocked); return l.length ? `<p class='hint' style='color:var(--orange);margin:8px 0'>Locked: ${l.map(k => VK[k]).join(', ')}. Plug in and unlock the drive to include this data.</p>` : ''; };
const need = (...ks) => {
  const l = ks.filter(isLocked); if (!l.length) return true;
  $('#title').textContent = 'Drive needed'; $('#view').onclick = null; $('#view').onchange = null; $('#view').oninput = null;
  $('#view').innerHTML = `<div class='panel soon'><h3 style='justify-content:center'>Plug in the drive</h3><p>This needs the ${l.map(k => VK[k]).join(' and ')} drive${l.length > 1 ? 's' : ''}. Plug in and unlock ${l.length > 1 ? 'them' : 'it'} first.</p><button class='pri' data-sv='1'>Open Secure drives</button></div>`;
  return false;
};
const vStatus = () => {
  const el = $('#vs'); if (!el) return;
  el.innerHTML = `<div style='padding:8px 12px;font-size:12px;color:var(--muted)'>${PROFILE ? Object.keys(VK).map(k => { const c = PROFILE.vaults[k]; return `<div>${VK[k]}: <b style='color:${V[k].on ? 'var(--good)' : c ? 'var(--bad)' : 'var(--muted)'}'>${V[k].on ? 'Connected' : c ? 'Locked' : 'Not set up'}</b></div>`; }).join('') : 'Data is not secured yet'}</div>`;
};
const refresh = () => { const c = [...nav.children].find(b => b.classList.contains('on')); go(c ? c.textContent : 'Dashboard', c); };
const toast = t => {
  let m = $('#toast');
  if (!m) { m = document.createElement('div'); m.id = 'toast'; m.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:80;background:var(--sheet);-webkit-backdrop-filter:blur(30px);backdrop-filter:blur(30px);border:1px solid var(--glass-edge);border-radius:999px;padding:12px 20px;box-shadow:var(--shadow);font-weight:500'; document.body.append(m); }
  m.textContent = t; m.style.display = ''; clearTimeout(m._t); m._t = setTimeout(() => m.style.display = 'none', 6000);
};

async function syncOne(k) {
  const v = V[k]; if (!v.on) return;
  const txt = JSON.stringify(getSecret(k)); if (txt === v.lastText) return;
  const r = await NT.save({ k, text: txt }); if (r.ok) { v.lastText = txt; v.saved = stamp(); }
}
async function lockVault(k, final) {
  const v = V[k]; if (!v.on) return;
  if (final) { try { await syncOne(k); } catch (e) { /* ignore */ } }
  await NT.lock(k); wipe(k); V[k] = { on: false }; vStatus();
}
setInterval(async () => { for (const k of Object.keys(VK)) { try { await syncOne(k); } catch (e) { /* ignore */ } } }, 2000);

/* ---- Everything except the secrets is kept in the app's own data folder ---- */
const strip = () => {
  const cf = k => PROFILE && PROFILE.vaults && PROFILE.vaults[k];
  const inq = inquiries.map(r => { const o = { ...r }; if (cf('N')) { delete o.name; delete o.phone; delete o.email; } delete o.log; if (cf('A') || cf('B')) { delete o.due; delete o.dueDate; } return o; });
  const cus = customers.map(c => { const o = { ...c }; if (cf('N')) { delete o.name; delete o.phone; delete o.email; } o.plans = {}; ['A', 'B'].forEach(k => { if (!cf(k)) o.plans[k] = c.plans[k]; }); o.log = c.log.filter(l => !cf(l.plan)); delete o.msgLog; delete o.inqLog; return o; });
  return JSON.stringify({ inq, cus, props: PROPS, audit: AUDIT.filter(a => !cf(auK(a))), opt: OPT, tpl: TPL, btpl: BTPL, uid: UID });
};
function loadState() {
  const put = (a, s) => { a.length = 0; (s || []).forEach(x => a.push(x)); };
  let s = null; if (NT.state) { try { s = JSON.parse(NT.state); } catch (e) { s = null; } }
  if (s) {
    put(inquiries, s.inq); put(customers, s.cus); put(PROPS, s.props); put(AUDIT, s.audit);
    [[OPT, s.opt], [TPL, s.tpl], [BTPL, s.btpl]].forEach(([o, n]) => { if (n) { Object.keys(o).forEach(k => delete o[k]); Object.assign(o, n); } });
    UID = Math.max(UID, s.uid || 1);
  } else if (!NT.sample) { [inquiries, customers, PROPS, AUDIT, leads].forEach(a => { a.length = 0; }); }
  inquiries.forEach(r => { r.name = r.name || 'Locked contact'; r.phone = r.phone || ''; r.email = r.email || ''; r.visits = r.visits || []; r.flog = r.flog || []; r.log = r.log || []; });
  customers.forEach(c => { c.name = c.name || 'Locked contact'; c.phone = c.phone || ''; c.email = c.email || ''; c.plans = c.plans || {}; ['A', 'B'].forEach(k => { if (!c.plans[k]) c.plans[k] = lockedPlan(); }); c.log = c.log || []; });
}
let lastState = '';
setInterval(async () => { const s = strip(); if (s !== lastState) { const r = await NT.stateSave(s); if (r.ok) lastState = s; } }, 3000);

function bootVault() {
  loadState(); ensureUid();
  const sp = $('aside .spacer'); if (sp && !$('#vs')) sp.insertAdjacentHTML('beforebegin', "<div id='vs'></div>");
  if (PROFILE) Object.keys(PROFILE.vaults).forEach(k => wipe(k));
  NT.onRemoved(({ k, reason }) => { if (!V[k].on) return; wipe(k); V[k] = { on: false }; vStatus(); if (reason !== 'ejected') toast(`${VK[k]} locked: ${reason}.`); refresh(); });
  NT.onDrives(l => { DRIVES = l; if ($('#title').textContent === 'Secure drives') svView(); });
  NT.drives().then(r => { if (r.ok) DRIVES = r.drives; });
  vStatus();
}
document.addEventListener('click', e => { const b = e.target.closest('button'); if (b && b.dataset.sv) go('Secure drives'); });

/* ---- Dashboard uses real numbers ---- */
function chart(k) {
  const n = { '7D': 7, '30D': 30, '90D': 12 }[k], st = k === '90D' ? 7 : 1;
  const v = Array.from({ length: n }, (_, i) => { const e = addD(TODAY, -(n - 1 - i) * st), s = addD(e, -(st - 1)); return inquiries.filter(r => (r.added || '') >= s && (r.added || '') <= e).length; });
  const w = 640, h = 220, p = 26, m = Math.max(4, ...v) * 1.1, x = i => p + i * (w - 2 * p) / (v.length - 1), y = q => h - p - q / m * (h - 2 * p);
  const line = v.map((q, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(q).toFixed(1)).join('');
  let g = ''; for (let i = 0; i < 4; i++) { const yy = p + i * (h - 2 * p) / 3; g += `<line x1="${p}" x2="${w - p}" y1="${yy}" y2="${yy}" stroke="var(--line)"/><text x="0" y="${yy + 4}" font-size="11" fill="var(--muted)">${Math.round(m - i * m / 3)}</text>`; }
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="New inquiries over time">${g}<path d="${line}L${x(v.length - 1)} ${h - p}L${p} ${h - p}Z" fill="var(--chart)" opacity=".1"/><path d="${line}" fill="none" stroke="var(--chart)" stroke-width="2.5"/><circle cx="${x(v.length - 1)}" cy="${y(v.at(-1))}" r="4" fill="var(--chart2)"/></svg>`;
}
const _dash = dash;
dash = function () {
  const src = {}; inquiries.forEach(r => { const s = r.source || 'Other'; src[s] = (src[s] || 0) + 1; });
  srcs.length = 0; const tot = inquiries.length || 1;
  Object.entries(src).sort((a, b) => b[1] - a[1]).slice(0, 5).forEach(([n, c]) => srcs.push([n, Math.round(c / tot * 100)]));
  lst.length = 0; PROPS.map(p => [p.name, inquiries.filter(r => r.prop === p.name).length]).sort((a, b) => b[1] - a[1]).slice(0, 3).forEach(([n, c]) => lst.push([n, c + ' inquiries']));
  _dash();
  [...document.querySelectorAll('#view .panel h3')].forEach(h => { if (h.textContent.startsWith('Active campaigns')) h.parentElement.remove(); });
};

/* ---- Secure drives page ---- */
function svView() {
  $('#title').textContent = 'Secure drives';
  const admin = ROLE === 'Admin', pv = PROFILE && PROFILE.vaults;
  const card = k => {
    const c = pv && pv[k], on = V[k].on;
    return `<div class='panel'><h3>${VK[k]} drive ${on ? `<span class='pill live'>Connected</span>` : c ? `<span class='pill bad'>Locked</span>` : `<span class='pill'>Not set up</span>`}</h3><p class='hint'>${DESC[k]}</p>${c ? `<p class='hint'>Bound to ${esc(c.label || 'drive')}, hardware ID ${esc(c.shortId)}${c.strength === 'volume' ? ' (volume ID, weaker)' : ''}.</p>` : ''}${
      on ? `<p class='hint'>Last saved ${esc(V[k].saved || 'just now')} on ${esc(V[k].drv.label || V[k].drv.mount)}.</p><div class='orow' style='flex-wrap:wrap'><button class='ghost' data-ej='${k}'>Eject drive</button>${admin ? `<button class='ghost' data-cpw='${k}'>Change passphrase</button><button class='ghost' data-rk='${k}'>New recovery key</button>` : ''}</div>`
        : c ? `<div class='orow' style='flex-wrap:wrap'><button class='pri' data-un='${k}'>Plug in and unlock</button><button class='ghost' data-rc='${k}'>Forgot passphrase?</button></div>`
          : PROFILE ? (admin ? `<button class='pri' data-su='${k}'>Set up and encrypt</button>` : `<p class='hint'>Ask an admin to set up this drive.</p>`) : `<p class='hint'>Create a profile first.</p>`}</div>`;
  };
  const dl = DRIVES.length ? DRIVES.map(d => `<li><div class='dt'><b>USB</b></div><div style='flex:1'>${esc(d.label || d.model || 'USB drive')}<small>${esc(d.mount)} ${fmtSize(d.size)} ${esc(d.model)}. Hardware ID ${esc(d.shortId || 'none')} (${d.strength === 'hardware' ? 'serial number' : d.strength === 'volume' ? 'volume ID only' : 'no ID'})</small></div></li>`).join('') : `<li>No USB drives detected.</li>`;
  $('#view').innerHTML = `<div class='panel' style='margin-bottom:14px'><h3>Profile</h3>${PROFILE ? `<p>${esc(PROFILE.name)}, created ${esc(PROFILE.created)}.</p><p class='hint'>Inquiry names, Payment A and Payment B live on three separate drives. Each is encrypted with AES-256, locked with its own passphrase and tied to that drive\u2019s hardware ID. Eject a drive and its data disappears from the screen.</p>` : `<p class='hint'>Create a profile to protect inquiry names, Payment A and Payment B on three separate USB drives. Each drive is encrypted, locked with its own passphrase and tied to its hardware ID.</p>${admin ? `<div class='orow' style='max-width:460px'><input class='field' id='pfn' placeholder='Profile name'><button class='pri' data-cp='1'>Create profile</button></div><p class='ferr' id='pfe'></p>` : `<p class='hint'>Only an admin can create a profile.</p>`}`}</div>
 <div class='sg'>${['N', 'A', 'B'].map(card).join('')}</div>
 <div class='panel' style='margin-top:14px'><h3>Detected USB drives</h3><ul class='list'>${dl}</ul></div>
 <div class='panel' style='margin-top:14px'><h3>How this works</h3><p class='hint'>Data is encrypted with a random 256-bit key. That key is protected by your passphrase combined with the drive\u2019s hardware ID, so copying the files to another drive does not open them. A recovery key, shown once at setup, can open the vault if you forget the passphrase or the drive fails. Keep it away from the drive. Vaults lock when you eject or remove the drive, after 15 minutes of inactivity, when the screen locks, or when the computer sleeps.</p>${PROFILE && admin && Object.keys(PROFILE.vaults).every(k => V[k].on) ? `<button class='ghost' data-rp='1'>Remove profile</button>` : ''}</div>`;
  $('#view').onchange = null; $('#view').oninput = null;
  $('#view').onclick = async e => {
    const b = e.target.closest('button'); if (!b) return; const D = b.dataset;
    if (D.cp) { const n = $('#pfn').value.trim(); if (!n) return $('#pfe').textContent = 'Enter a profile name.'; const r = await NT.profileCreate(n); if (!r.ok) return $('#pfe').textContent = errText(r); PROFILE = r.profile; vStatus(); svView(); }
    else if (D.su) vModal('setup', D.su); else if (D.un) vModal('unlock', D.un); else if (D.rc) vModal('recover', D.rc);
    else if (D.cpw) vModal('change', D.cpw); else if (D.rk) vModal('rotate', D.rk);
    else if (D.ej) { await lockVault(D.ej, true); toast(VK[D.ej] + ' drive ejected. Its data is locked.'); svView(); }
    else if (D.rp) { if (D.armed) { await NT.profileRemove(); PROFILE = null; Object.keys(V).forEach(k => { V[k] = { on: false }; }); vStatus(); svView(); } else { D.armed = 1; b.textContent = 'Confirm: remove profile'; } }
  };
}

function showKey(key, done) {
  const m = modalEl(); m.onclick = null;
  m.innerHTML = `<div class='mbox' role='dialog' aria-label='Recovery key'><h3>Save your recovery key</h3><p>This key is the only way to open the data if you forget the passphrase or lose the drive. It is shown once.</p><div class='rk'>${esc(key)}</div><p class='hint'>Write it down or keep it in a password manager. Never store it on the same drive.</p><div class='bar2' style='justify-content:flex-start'><button class='ghost' id='kc'>Copy</button></div><label style='display:flex;gap:8px;align-items:center;font-weight:400;margin-top:12px'><input type='checkbox' id='ka'> I have saved this recovery key somewhere safe</label><div class='bar2'><button class='btn' id='kd' disabled>Done</button></div></div>`;
  $('#ka').onchange = e => { $('#kd').disabled = !e.target.checked; };
  $('#kc').onclick = () => { try { navigator.clipboard.writeText(key); toast('Recovery key copied.'); } catch (x) { /* ignore */ } };
  $('#kd').onclick = () => { m.remove(); if (done) done(); };
}

async function vModal(kind, k) {
  const m = modalEl(), close = () => m.remove(), withDrive = ['setup', 'unlock', 'recover'].includes(kind);
  const titles = { setup: 'Set up and encrypt', unlock: 'Plug in and unlock', recover: 'Recover with your recovery key', change: 'Change passphrase', rotate: 'New recovery key' };
  m.onclick = e => { if (e.target === m) close(); };
  m.innerHTML = `<div class='mbox'><h3>${titles[kind]}: ${VK[k]}</h3><p class='hint'>${withDrive ? 'Looking for drives...' : 'Loading...'}</p></div>`;
  let ds = []; if (withDrive) { const r = await NT.drives(); ds = r.ok ? r.drives : []; DRIVES = ds; }
  const weak = ds.some(d => d.strength === 'volume');
  const dl = ds.length ? `<label>Drive</label><div class='dlist'>${ds.map((d, i) => `<label class='drv'><input type='radio' name='dv' value='${i}' ${i ? '' : 'checked'}><span><b>${esc(d.label || d.model || 'USB drive')}</b><br><small>${esc(d.mount)} ${fmtSize(d.size)}<br>Hardware ID ${esc(d.shortId || 'none')}, ${d.strength === 'hardware' ? 'serial number' : d.strength === 'volume' ? 'volume ID only (weaker)' : 'no usable ID'}</small></span></label>`).join('')}</div>` : `<p class='hint'>No USB drive found. Plug one in and press Refresh drives.</p>`;
  const pw = (id, l) => `<label for='${id}'>${l}</label><input class='field' id='${id}' type='password' autocomplete='off'>`;
  const body = {
    setup: `${dl}${weak ? `<label style='display:flex;gap:8px;align-items:center;font-weight:400'><input type='checkbox' id='aw'> Allow drives without a serial number (weaker binding)</label>` : ''}${pw('p1', 'Passphrase')}${pw('p2', 'Repeat passphrase')}<p class='hint'>At least 10 characters. You will get a recovery key next.</p>`,
    unlock: `${dl}${pw('p1', 'Passphrase')}`,
    recover: `${dl}<label for='rk'>Recovery key</label><input class='field' id='rk' placeholder='XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX' autocomplete='off'>${pw('p1', 'New passphrase')}${pw('p2', 'Repeat new passphrase')}<p class='hint'>Use this if you forgot the passphrase, or after copying the vault files to a replacement drive. The vault is then tied to the drive you select.</p>`,
    change: `${pw('p0', 'Current passphrase')}${pw('p1', 'New passphrase')}${pw('p2', 'Repeat new passphrase')}`,
    rotate: `${pw('p0', 'Passphrase')}<p class='hint'>The old recovery key stops working.</p>`
  }[kind];
  m.innerHTML = `<div class='mbox' role='dialog' aria-label='${titles[kind]}'><h3>${titles[kind]}: ${VK[k]}</h3>${body}<p class='ferr' id='pe'></p><div class='bar2'>${withDrive ? `<button class='ghost' id='pr'>Refresh drives</button>` : ''}<button class='ghost' id='px'>Cancel</button><button class='btn' id='pg'>Continue</button></div></div>`;
  const val = id => ($('#' + id) || { value: '' }).value, pick = () => { const r = document.querySelector('[name=dv]:checked'); if (!r) throw 'Plug in a drive and select it first.'; return ds[+r.value]; };
  $('#px').onclick = close; if ($('#pr')) $('#pr').onclick = () => vModal(kind, k);
  $('#pg').onclick = async () => {
    const er = $('#pe'); er.textContent = '';
    try {
      if (['setup', 'recover', 'change'].includes(kind) && val('p1') !== val('p2')) throw 'The passphrases don\u2019t match.';
      let r;
      if (kind === 'setup') {
        const d = pick(), text = JSON.stringify(getSecret(k));
        r = await NT.setup({ k, mount: d.mount, passphrase: val('p1'), text, allowWeak: !!($('#aw') && $('#aw').checked) }); if (!r.ok) throw errText(r);
        PROFILE = r.profile; V[k] = { on: true, drv: r.drive, lastText: text, saved: stamp() }; vStatus();
        showKey(r.recoveryKey, () => { svView(); toast(VK[k] + ' drive encrypted and connected.'); });
      } else if (kind === 'unlock') {
        const d = pick(); r = await NT.unlock({ k, mount: d.mount, passphrase: val('p1') }); if (!r.ok) throw errText(r);
        restore(k, JSON.parse(r.text)); V[k] = { on: true, drv: r.drive, lastText: r.text, saved: 'just now' }; close(); vStatus(); svView(); toast(VK[k] + ' drive unlocked.');
      } else if (kind === 'recover') {
        const d = pick(); r = await NT.recover({ k, mount: d.mount, recoveryKey: val('rk'), newPass: val('p1') }); if (!r.ok) throw errText(r);
        PROFILE = r.profile; restore(k, JSON.parse(r.text)); V[k] = { on: true, drv: r.drive, lastText: r.text, saved: 'just now' }; vStatus();
        showKey(r.recoveryKey, () => { svView(); toast(VK[k] + ' recovered with a new passphrase.'); });
      } else if (kind === 'change') {
        r = await NT.changePass({ k, oldPass: val('p0'), newPass: val('p1') }); if (!r.ok) throw errText(r); close(); toast('Passphrase changed for ' + VK[k] + '.');
      } else {
        r = await NT.rotate({ k, passphrase: val('p0') }); if (!r.ok) throw errText(r); showKey(r.recoveryKey, () => toast('New recovery key created.'));
      }
    } catch (e) { er.textContent = typeof e === 'string' ? e : 'Something went wrong. ' + (e.message || ''); }
  };
}
