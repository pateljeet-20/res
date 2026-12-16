'use strict';
// Encrypted vault stored on a USB drive.
//  - data is encrypted with a random 256-bit master key (AES-256-GCM)
//  - the master key is wrapped twice: with scrypt(passphrase) mixed with the drive's hardware ID,
//    and with a recovery key (not tied to the drive, so a replacement drive can be set up)
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

const DIR = 'PlotlineVault';
const N = 2 ** 15;
const MIN_PASS = 10;
const E = code => Object.assign(new Error(code), { code });
const b = x => Buffer.from(x).toString('base64');
const ub = s => Buffer.from(s, 'base64');
const aad = (k, p) => Buffer.from(k + '|' + p);

const hk = (ikm, salt, info) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, 32));
const pwKey = async (pass, salt, raw) =>
  hk(await scrypt(String(pass).normalize('NFKC'), salt, 32, { N, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }), Buffer.from(raw), 'plotline/passphrase');

function encrypt(key, plain, a) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(a);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return { iv: b(iv), ct: b(ct), tag: b(c.getAuthTag()) };
}
function decrypt(key, o, a) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, ub(o.iv));
  d.setAAD(a); d.setAuthTag(ub(o.tag));
  return Buffer.concat([d.update(ub(o.ct)), d.final()]);
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32(buf) { let bits = 0, v = 0, out = ''; for (const x of buf) { v = (v << 8) | x; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } } return out; }
function unb32(s) { let bits = 0, v = 0; const out = []; for (const ch of String(s).toUpperCase().replace(/[^A-Z2-7]/g, '')) { v = (v << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); }
const fmtRec = buf => b32(buf).match(/.{1,4}/g).join('-');
const fileOf = (mount, k) => path.join(mount, DIR, 'vault-' + k + '.json');
function writeAtomic(f, t) { const tmp = f + '.tmp'; fs.writeFileSync(tmp, t); fs.renameSync(tmp, f); }

async function build({ k, profileId, drive, mk, rec, passphrase, text }) {
  const salt = crypto.randomBytes(16), rsalt = crypto.randomBytes(16), a = aad(k, profileId);
  return {
    v: 2, vault: k, profile: profileId, hw: drive.hw, kdf: { n: N, r: 8, p: 1, salt: b(salt) }, rsalt: b(rsalt),
    wp: encrypt(await pwKey(passphrase, salt, drive.raw), mk, a),
    wr: encrypt(hk(rec, rsalt, 'plotline/recovery'), mk, a),
    data: encrypt(mk, Buffer.from(text, 'utf8'), a), updated: new Date().toISOString()
  };
}

async function create({ k, profileId, drive, passphrase, text, allowWeak }) {
  if (String(passphrase).length < MIN_PASS) throw E('WEAK_PASS');
  if (drive.strength === 'none' || (drive.strength === 'volume' && !allowWeak)) throw E('NO_SERIAL');
  const file = fileOf(drive.mount, k);
  if (fs.existsSync(file)) throw E('DRIVE_USED');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const mk = crypto.randomBytes(32), rec = crypto.randomBytes(20);
  writeAtomic(file, JSON.stringify(await build({ k, profileId, drive, mk, rec, passphrase, text })));
  return { mk, file, recoveryKey: fmtRec(rec) };
}

function readDoc(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw E('NO_VAULT'); } }

async function open({ k, profile, drive, passphrase }) {
  const file = fileOf(drive.mount, k), doc = readDoc(file), meta = profile.vaults[k];
  if (!meta || doc.vault !== k || doc.profile !== profile.id || doc.hw !== drive.hw || meta.hw !== drive.hw) throw E('WRONG_DRIVE');
  let mk;
  try { mk = decrypt(await pwKey(passphrase, ub(doc.kdf.salt), drive.raw), doc.wp, aad(k, doc.profile)); } catch (e) { throw E('BAD_PASSPHRASE'); }
  return { mk, file, text: decrypt(mk, doc.data, aad(k, doc.profile)).toString('utf8') };
}

function save(sess, text) {
  if (!fs.existsSync(sess.file)) throw E('NO_VAULT');
  const doc = readDoc(sess.file);
  doc.data = encrypt(sess.mk, Buffer.from(text, 'utf8'), aad(doc.vault, doc.profile));
  doc.updated = new Date().toISOString();
  writeAtomic(sess.file, JSON.stringify(doc));
}

async function verify(sess, passphrase) {
  const doc = readDoc(sess.file);
  try { decrypt(await pwKey(passphrase, ub(doc.kdf.salt), sess.drive.raw), doc.wp, aad(doc.vault, doc.profile)); } catch (e) { throw E('BAD_PASSPHRASE'); }
  return doc;
}

async function changePassphrase(sess, oldPass, newPass) {
  if (String(newPass).length < MIN_PASS) throw E('WEAK_PASS');
  const doc = await verify(sess, oldPass), salt = crypto.randomBytes(16);
  doc.kdf.salt = b(salt);
  doc.wp = encrypt(await pwKey(newPass, salt, sess.drive.raw), sess.mk, aad(doc.vault, doc.profile));
  writeAtomic(sess.file, JSON.stringify(doc));
}

async function rotateRecovery(sess, passphrase) {
  const doc = await verify(sess, passphrase), rec = crypto.randomBytes(20), rsalt = crypto.randomBytes(16);
  doc.rsalt = b(rsalt);
  doc.wr = encrypt(hk(rec, rsalt, 'plotline/recovery'), sess.mk, aad(doc.vault, doc.profile));
  writeAtomic(sess.file, JSON.stringify(doc));
  return fmtRec(rec);
}

// Forgot the passphrase, or the vault files were copied to a replacement drive.
async function recover({ k, profile, drive, recoveryKey, newPass }) {
  if (String(newPass).length < MIN_PASS) throw E('WEAK_PASS');
  if (drive.strength === 'none') throw E('NO_SERIAL');
  const file = fileOf(drive.mount, k), doc = readDoc(file);
  if (doc.vault !== k || doc.profile !== profile.id) throw E('WRONG_DRIVE');
  let mk;
  try { mk = decrypt(hk(unb32(recoveryKey), ub(doc.rsalt), 'plotline/recovery'), doc.wr, aad(k, doc.profile)); } catch (e) { throw E('BAD_RECOVERY'); }
  const text = decrypt(mk, doc.data, aad(k, doc.profile)).toString('utf8');
  const rec = crypto.randomBytes(20);
  writeAtomic(file, JSON.stringify(await build({ k, profileId: doc.profile, drive, mk, rec, passphrase: newPass, text })));
  return { mk, file, text, recoveryKey: fmtRec(rec) };
}

module.exports = { create, open, save, changePassphrase, rotateRecovery, recover, fileOf, MIN_PASS };
