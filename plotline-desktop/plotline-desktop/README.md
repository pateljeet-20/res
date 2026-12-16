# Plotline Desktop

A real estate marketing CRM for sales and marketing teams: inquiries, follow-ups, customers with Payment A and Payment B installment plans, WhatsApp and email messaging, properties with generated unit lists, and analytics.

The sensitive data is kept apart from everything else. **Inquiry names**, **Payment A** and **Payment B** are stored in three encrypted vaults, each on its own USB drive. Remove a drive and that data disappears from the screen and cannot be read.

## Run it

Requires Node.js 20 or newer.

```bash
npm install
npm start
```

The first launch starts empty. To look around with sample data instead:

```bash
PLOTLINE_SAMPLE=1 npm start          # Windows PowerShell: $env:PLOTLINE_SAMPLE=1; npm start
```

Everything except the three vaults is saved in the app's own data folder (`state.json` and `profile.json` in Electron's userData directory).

## Install a build

Push a tag such as `v1.0.0` (or run the workflow by hand). GitHub Actions builds a Windows installer, a macOS dmg and a Linux AppImage and attaches them as workflow artifacts. To build locally: `npm run dist`.

## Put it on GitHub

```bash
git init
git add .
git commit -m "Plotline Desktop"
git branch -M main
git remote add origin https://github.com/<you>/plotline-desktop.git
git push -u origin main
```

## Securing data on USB drives

1. Open **Secure drives** and create a profile (admin only).
2. For each of the three vaults choose **Set up and encrypt**, pick a blank USB drive and choose a passphrase of at least 10 characters.
3. Write down the **recovery key** shown at the end. It is shown once.
4. From then on, each time the app starts the vaults are locked. Plug in the drive, choose **Plug in and unlock** and enter the passphrase.

How it is protected:

| Layer | What it does |
|---|---|
| AES-256-GCM | Encrypts the vault. The file on the drive contains no readable data. |
| Random master key | Wrapped twice, so the passphrase can change without re-encrypting the data. |
| scrypt + hardware ID | The passphrase key is mixed with the drive's USB serial number (volume ID as a weaker fallback). Copying the vault files to another drive does not open them. |
| Recovery key | A separate wrap of the master key, not tied to the drive. It opens the vault if the passphrase is forgotten, or on a replacement drive, and it re-binds the vault to the new drive. |
| Auto-lock | The key is wiped from memory when the drive is removed (checked every 1.5 s), when you eject, after 15 minutes idle, when the screen locks or when the computer sleeps. |
| Hardened window | Context isolation, sandbox, strict content security policy, no navigation, screen-capture protection on Windows and macOS, DevTools disabled in packaged builds. |

**Admins** can change a vault's passphrase and create a new recovery key. Anyone with the passphrase can unlock.

### Limits to be aware of

- A drive's serial number can be read, and with administrator rights on a compromised computer can be spoofed. For very high security, also use a hardware-encrypted drive (for example IronKey or a BitLocker To Go / VeraCrypt volume).
- Some cheap USB sticks report no serial number. The app then offers a weaker binding to the volume ID, and you have to opt in.
- While a drive is connected and unlocked, its data is in memory. Malware running as you could read it.
- Anyone who holds the **recovery key** can open that vault. Store it on paper or in a password manager, never on the same drive.
- If you lose the passphrase and the recovery key, the data cannot be recovered.
- Free-text notes inside follow-up logs and inquiry details (property, stage, source) are not in the vaults. Only names, phone numbers, emails and payment data are.

## Developing without USB drives

Treat plain folders as drives (development only, never for real data):

```bash
PLOTLINE_DEMO_DRIVES=/tmp/drive1:/tmp/drive2:/tmp/drive3 npm start
```

`npm test` runs a self-test of the vault cryptography: wrong passphrase, wrong drive, copied files, passphrase change, recovery key rotation and recovery onto a replacement drive.

## Project layout

```
main.js            Electron main process: windows, USB watching, vault sessions, auto-lock
preload.js         The small, safe bridge between the window and the main process
lib/drives.js      USB drive and hardware ID detection (Windows, macOS, Linux)
lib/vault.js       Vault encryption, passphrase change, recovery
renderer/          The app interface (index.html) and the secure-drives screen (secure.js)
scripts/selftest.js
```

## Status

This is a first working version. There is no database or multi-user sync: data lives on one computer. Next steps worth considering: a code-signed installer, an encrypted backup export, and storing the non-secret data in SQLite.
