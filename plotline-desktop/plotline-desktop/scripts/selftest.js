'use strict';
// Run with: npm test   (checks the vault crypto without Electron)
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const V = require('../lib/vault');

const mk = (name, serial) => { const mount = fs.mkdtempSync(path.join(os.tmpdir(), name)); const raw = 'usb|x|y|' + serial;
  return { mount, raw, hw: crypto.createHash('sha256').update(raw).digest('hex'), strength: 'hardware' }; };
const fail = async (p, code) => { try { await p; } catch (e) { assert.strictEqual(e.code, code, 'expected ' + code + ' got ' + e.code); return; } assert.fail('expected ' + code); };

(async () => {
  const d1 = mk('pl1-', 'AAA'), d2 = mk('pl2-', 'BBB'), profile = { id: 'p1', vaults: {} };
  const text = JSON.stringify({ secret: 'Priya Shah 98250' });

  await fail(V.create({ k: 'A', profileId: 'p1', drive: d1, passphrase: 'short', text }), 'WEAK_PASS');
  const c = await V.create({ k: 'A', profileId: 'p1', drive: d1, passphrase: 'correct horse battery', text });
  profile.vaults.A = { hw: d1.hw };
  assert.ok(/^([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/.test(c.recoveryKey), 'recovery key format');
  await fail(V.create({ k: 'A', profileId: 'p1', drive: d1, passphrase: 'correct horse battery', text }), 'DRIVE_USED');
  assert.ok(!fs.readFileSync(c.file, 'utf8').includes('Priya'), 'file must not contain plaintext');

  const o = await V.open({ k: 'A', profile, drive: d1, passphrase: 'correct horse battery' });
  assert.strictEqual(o.text, text);
  await fail(V.open({ k: 'A', profile, drive: d1, passphrase: 'wrong wrong wrong' }), 'BAD_PASSPHRASE');

  // copy the vault files to another stick: must not open
  fs.mkdirSync(path.join(d2.mount, 'PlotlineVault'), { recursive: true });
  fs.copyFileSync(c.file, V.fileOf(d2.mount, 'A'));
  await fail(V.open({ k: 'A', profile, drive: d2, passphrase: 'correct horse battery' }), 'WRONG_DRIVE');
  // even with the header edited to claim the new hardware, the key does not match
  const doc = JSON.parse(fs.readFileSync(V.fileOf(d2.mount, 'A'), 'utf8')); doc.hw = d2.hw; fs.writeFileSync(V.fileOf(d2.mount, 'A'), JSON.stringify(doc));
  await fail(V.open({ k: 'A', profile: { id: 'p1', vaults: { A: { hw: d2.hw } } }, drive: d2, passphrase: 'correct horse battery' }), 'BAD_PASSPHRASE');

  // save, change passphrase, rotate recovery
  const sess = { mk: o.mk, file: c.file, drive: d1 };
  V.save(sess, JSON.stringify({ secret: 'updated' }));
  await fail(V.changePassphrase(sess, 'nope nope nope', 'a brand new passphrase'), 'BAD_PASSPHRASE');
  await V.changePassphrase(sess, 'correct horse battery', 'a brand new passphrase');
  await fail(V.open({ k: 'A', profile, drive: d1, passphrase: 'correct horse battery' }), 'BAD_PASSPHRASE');
  assert.strictEqual((await V.open({ k: 'A', profile, drive: d1, passphrase: 'a brand new passphrase' })).text, JSON.stringify({ secret: 'updated' }));
  const oldRec = c.recoveryKey, newRec = await V.rotateRecovery(sess, 'a brand new passphrase');
  assert.notStrictEqual(oldRec, newRec);
  await fail(V.recover({ k: 'A', profile, drive: d1, recoveryKey: oldRec, newPass: 'another long passphrase' }), 'BAD_RECOVERY');

  // lost passphrase: recover with the key, onto the same drive
  const r = await V.recover({ k: 'A', profile, drive: d1, recoveryKey: newRec.toLowerCase(), newPass: 'another long passphrase' });
  assert.strictEqual(r.text, JSON.stringify({ secret: 'updated' }));
  assert.strictEqual((await V.open({ k: 'A', profile, drive: d1, passphrase: 'another long passphrase' })).text, r.text);

  // replacement drive: recover onto d2 re-binds the vault to the new hardware
  fs.copyFileSync(V.fileOf(d1.mount, 'A'), V.fileOf(d2.mount, 'A'));
  const r2 = await V.recover({ k: 'A', profile, drive: d2, recoveryKey: r.recoveryKey, newPass: 'replacement drive pass' });
  assert.strictEqual((await V.open({ k: 'A', profile: { id: 'p1', vaults: { A: { hw: d2.hw } } }, drive: d2, passphrase: 'replacement drive pass' })).text, r2.text);
  console.log('vault self-test passed');
})().catch(e => { console.error(e); process.exit(1); });
