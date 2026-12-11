// Kids' sign-in on a paired device: a username and a passphrase, and it works on that device only.
//
// When a parent adds a kid (or resets the kid's device), the server makes a sign-in with a long random password.
// The parent's phone shows it once as a pairing code (a QR code). The kid's device locks that sign-in with the
// kid's passphrase and keeps it here, on the device. Nothing guessable is ever sent over the internet: the
// passphrase is checked on the device, so on any other device the username and passphrase do nothing.
// After 5 wrong passphrases the device forgets the sign-in, and a parent re-pairs it.
import * as C from '../crypto/nest-crypto.js';
import { kidPassphraseOk, KID_PASSPHRASE_WORDS } from './rules.js';

export const MAX_TRIES = 5;
const INDEX = 'kid-logins';
const slot = username => 'kid-login:' + username;
const norm = u => String(u ?? '').trim().toLowerCase();

// On the parent's phone: what goes into the QR code.
export const makePairingCode = ({ username, nestId, login }) =>
  btoa(JSON.stringify({ u: username, n: nestId, e: login.email, p: login.password })).replace(/=+$/, '');
const readPairingCode = code => {
  try { const { u, n, e, p } = JSON.parse(atob(String(code).trim())); if (u && e && p) return { username: u, nestId: n, login: { email: e, password: p } }; } catch {}
  throw new Error('That pairing code doesn’t look right. Ask a parent to show it again.');
};

/**
 * keystore: { get, set, delete } on this device (IndexedDB in the browser).
 * signIn: (login) => signs this device in with { email, password } (Gen 3 auth).
 */
export function createKidLogins({ keystore, signIn }) {
  const list = async () => (await keystore.get(INDEX)) ?? [];
  const forget = async username => {
    await keystore.delete?.(slot(username));
    await keystore.set(INDEX, (await list()).filter(u => u !== username));
  };

  return {
    // Kids paired on this device (a shared family tablet can hold more than one).
    pairedKids: list,

    // On the kid's device, once: the parent scans/types the pairing code, the kid picks a passphrase.
    async pair(pairingCode, passphrase) {
      const { username, nestId, login } = readPairingCode(pairingCode);
      if (!kidPassphraseOk(passphrase)) throw new Error(`Pick a passphrase of at least ${KID_PASSPHRASE_WORDS} words, like “purple tiger pancake”.`);
      await signIn(login); // proves the pairing code works before keeping it
      await keystore.set(slot(username), { nestId, tries: 0, box: await C.lockWithPassphrase(login, passphrase.trim(), username) });
      const all = await list();
      if (!all.includes(username)) await keystore.set(INDEX, [...all, username]);
      return { username, nestId };
    },

    // Every day: the kid's username and passphrase, on this device.
    async signIn(username, passphrase) {
      const name = norm(username), saved = await keystore.get(slot(name));
      if (!saved) throw new Error('This device isn’t set up for that username. Ask a parent to pair it.');
      let login;
      try { login = await C.unlockWithPassphrase(saved.box, String(passphrase ?? '').trim(), name); }
      catch {
        const tries = saved.tries + 1;
        if (tries >= MAX_TRIES) { await forget(name); throw new Error('Too many wrong tries, so this device is locked. Ask a parent to pair it again.'); }
        await keystore.set(slot(name), { ...saved, tries });
        throw new Error(`That passphrase isn’t right. ${MAX_TRIES - tries} ${MAX_TRIES - tries === 1 ? 'try' : 'tries'} left.`);
      }
      if (saved.tries) await keystore.set(slot(name), { ...saved, tries: 0 });
      try { await signIn(login); }
      catch (e) {
        // A parent reset this kid's device elsewhere: the old sign-in no longer works.
        if (/email or password/i.test(e.message)) { await forget(name); throw new Error('This device was unpaired by a parent. Ask them to pair it again.'); }
        throw e;
      }
      return { username: name, nestId: saved.nestId };
    },

    forget: async username => forget(norm(username)),
  };
}
