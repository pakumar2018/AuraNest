// Backups a family keeps where THEY trust: this device, or their own Google Drive (drive.js).
//
// The Aura cloud stays the live, shared copy (it's end-to-end encrypted too). A backup is a second copy:
// everything this member can read in their Nest, locked with a passphrase they choose (PBKDF2 + AES-GCM,
// nest-crypto.js). Without the passphrase the file is unreadable: to us, to AWS, and to Google.
//
// Restoring puts back the person's OWN items that are missing from the Nest (the database only lets
// people add items under their own name), so each member restores what they wrote.
import * as C from '../crypto/nest-crypto.js';
import { kidPassphraseOk, KID_PASSPHRASE_WORDS } from './rules.js';

export const BACKUP_MODELS = ['Entry', 'Message', 'Event', 'Announcement', 'Reaction'];
const EXTRA_FIELDS = ['channel', 'kind', 'targetId'];
const LABEL = 'aura-nest-backup';

export const passphraseOk = kidPassphraseOk;
export const PASSPHRASE_HINT = `at least ${KID_PASSPHRASE_WORDS} words, like “maple river lantern”`;

// Everything this member can read, decrypted on this device, ready to lock.
export async function makeBackup(svc) {
  const items = {};
  for (const model of BACKUP_MODELS) {
    items[model] = (await svc.list(model)).map(x => ({
      id: x.id, author: x.author, vis: x.vis, createdAt: x.createdAt, data: x.data,
      ...Object.fromEntries(EXTRA_FIELDS.filter(k => x.rec?.[k] !== undefined).map(k => [k, x.rec[k]])),
    }));
  }
  return { format: LABEL, v: 1, nestId: svc.nest.id, nestName: svc.nest.name, savedBy: svc.me.id, savedAt: new Date().toISOString(), items };
}
export const countItems = backup => Object.values(backup.items).reduce((n, list) => n + list.length, 0);
export const backupFileName = (nestName, at = new Date()) =>
  `${String(nestName || 'Aura Nest').replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'Aura Nest'} backup ${at.toISOString().slice(0, 10)}.auranest`;

// The file's contents: the backup, locked with the passphrase.
export async function lockBackup(backup, passphrase) {
  if (!passphraseOk(passphrase)) throw new Error(`Pick a passphrase of ${PASSPHRASE_HINT}.`);
  return JSON.stringify({ format: LABEL + '-locked', v: 1, box: await C.lockWithPassphrase(backup, passphrase.trim(), LABEL) });
}
export async function unlockBackup(text, passphrase) {
  let file;
  try { file = JSON.parse(text); } catch { file = null; }
  if (file?.format !== LABEL + '-locked' || !file.box) throw new Error('That isn’t an Aura Nest backup file.');
  try { return await C.unlockWithPassphrase(file.box, String(passphrase ?? '').trim(), LABEL); }
  catch { throw new Error('That passphrase doesn’t open this backup.'); }
}

// Put back this member's own items that are missing. Returns what happened, for the screen to explain.
export async function restoreBackup(svc, backup) {
  if (backup?.format !== LABEL) throw new Error('That isn’t an Aura Nest backup file.');
  if (backup.nestId !== svc.nest.id) throw new Error('This backup is from a different Nest.');
  const result = { added: 0, alreadyThere: 0, othersItems: 0, failed: 0 };
  for (const model of BACKUP_MODELS) {
    const have = new Set((await svc.list(model)).map(x => x.id));
    for (const item of backup.items[model] ?? []) {
      if (have.has(item.id)) { result.alreadyThere++; continue; }
      if (item.author !== svc.me.id) { result.othersItems++; continue; }
      const { id, vis, data, author, createdAt, ...extra } = item;
      try { await svc.send(model, { id, vis, data, ...extra }); result.added++; } catch { result.failed++; }
    }
  }
  return result;
}

// Save the file on this device. Phones get the Share menu (Files, Google Drive, iCloud, email, ...);
// computers get a normal download.
export async function saveToDevice(text, name) {
  const file = new File([text], name, { type: 'application/json' });
  const phone = globalThis.matchMedia?.('(pointer: coarse)').matches;
  if (phone && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Aura Nest backup' }); return 'shared'; }
    catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return 'downloaded';
}
