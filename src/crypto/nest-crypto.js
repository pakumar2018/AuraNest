// Aura Nest end-to-end encryption. Everything is encrypted on the device before it is saved or sent,
// so AWS, Google Drive and Aura's developers only ever store scrambled bytes.
//
// Keys
// - Each member has a device key pair (ECDH P-256). The private key never leaves the device, except
//   inside a passphrase-locked backup that only the member can open.
// - Each Nest has two shared keys (AES-256-GCM): FAMILY (everyone, kids too) and PARENTS (parents only).
//   A shared key is handed to a member by wrapping it for their public key. Kids never get PARENTS.
// - Each item (message, journal entry, photo, event...) gets its own random content key. That key is
//   wrapped for whoever may read the item:
//     family  -> FAMILY key
//     parents -> PARENTS key (written by a parent), or each parent's public key + the author (written by a kid,
//                who has no PARENTS key: this is how parents can always read their kids' journals)
//     me      -> the author's own public key only
// - Item id, Nest id and visibility are bound to the ciphertext (AES-GCM additional data), so the server
//   can't move an item to another Nest or quietly change who it is "for".
//
// Works in browsers and in Node 20+ (globalThis.crypto.subtle).

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder(), dec = new TextDecoder();
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
export const VERSION = 1;

// ---------- base64url ----------
export const b64 = buf => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const rand = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
const aad = parts => enc.encode(JSON.stringify(parts));

// ---------- device keys ----------
export async function createDeviceKeys() {
  const kp = await subtle.generateKey(ECDH, true, ['deriveBits']);
  return { privateKey: kp.privateKey, publicKey: kp.publicKey, publicJwk: await exportPublic(kp.publicKey) };
}
export async function exportPublic(key) {
  const { kty, crv, x, y } = await subtle.exportKey('jwk', key);
  return { kty, crv, x, y };
}
export const importPublic = jwk => subtle.importKey('jwk', jwk, ECDH, true, []);

// A key that wraps for one (sender, recipient) pair: ECDH shared secret -> HKDF-SHA256 -> AES-GCM key.
async function pairKey(myPrivate, theirPublicJwk, info) {
  const bits = await subtle.deriveBits({ name: 'ECDH', public: await importPublic(theirPublicJwk) }, myPrivate, 256);
  const hk = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('aura-nest/' + info) }, hk,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// ---------- AES-GCM helpers ----------
const newAesKey = () => subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
const rawKey = async key => new Uint8Array(await subtle.exportKey('raw', key));
const aesFromRaw = raw => subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
async function seal(key, bytes, extra) {
  const iv = rand(12);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: extra }, key, bytes);
  return { iv: b64(iv), ct: b64(ct) };
}
async function open(key, box, extra) {
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv), additionalData: extra }, key, unb64(box.ct)));
}

// ---------- Nest keys ----------
// The Nest creator makes both keys, then hands them out with wrapNestKey as members join.
export async function createNestKeys() { return { family: await newAesKey(), parents: await newAesKey() }; }

// Wrap a Nest key (name: 'family' | 'parents') for one member. Returns an envelope safe to store on the server.
export async function wrapNestKey({ nestId, name, version = 1, key, sender, recipient }) {
  if (name === 'parents' && recipient.role !== 'parent') throw new Error('The Parents key is only for parents');
  const k = await pairKey(sender.privateKey, recipient.publicJwk, 'nest-key');
  const box = await seal(k, await rawKey(key), aad(['nest-key', nestId, name, version, sender.id, recipient.id]));
  return { nestId, name, version, senderId: sender.id, recipientId: recipient.id, ...box };
}
export async function unwrapNestKey(env, me, senderPublicJwk) {
  const k = await pairKey(me.privateKey, senderPublicJwk, 'nest-key');
  return aesFromRaw(await open(k, env, aad(['nest-key', env.nestId, env.name, env.version, env.senderId, env.recipientId])));
}

// ---------- items ----------
// me: { id, role, privateKey, publicJwk }; nest: { id, members: [{ id, role, publicJwk }], keys: { family, parents? } }
export async function encryptItem({ id, nest, me, vis, data }) {
  if (!['family', 'parents', 'me'].includes(vis)) throw new Error('Unknown visibility ' + vis);
  if (vis === 'me' && me.role === 'kid') throw new Error('Kids share with Family or Parents');
  const cek = await newAesKey(), raw = await rawKey(cek);
  const bytes = data instanceof Uint8Array ? data : enc.encode(JSON.stringify(data));
  const body = await seal(cek, bytes, aad(['item', nest.id, id, vis, me.id]));
  const wraps = [];
  const wrapSym = async (name, key) => wraps.push({ to: name, ...(await seal(key, raw, aad(['cek', nest.id, id, vis, name]))) });
  const wrapFor = async m => {
    const k = await pairKey(me.privateKey, m.publicJwk, 'cek');
    wraps.push({ to: 'member:' + m.id, ...(await seal(k, raw, aad(['cek', nest.id, id, vis, 'member:' + m.id, me.id]))) });
  };
  if (vis === 'family') await wrapSym('family', nest.keys.family);
  else if (vis === 'parents' && me.role === 'parent') await wrapSym('parents', nest.keys.parents);
  else if (vis === 'parents') { for (const m of nest.members.filter(m => m.role === 'parent')) await wrapFor(m); await wrapFor(me); }
  else await wrapFor(me);
  return { v: VERSION, id, nestId: nest.id, author: me.id, vis, binary: data instanceof Uint8Array, ...body, wraps };
}

// Returns the item's data, or throws if this member may not read it.
export async function decryptItem(item, { nest, me }) {
  let raw;
  for (const w of item.wraps) {
    try {
      if ((w.to === 'family' || w.to === 'parents') && nest.keys[w.to]) {
        raw = await open(nest.keys[w.to], w, aad(['cek', item.nestId, item.id, item.vis, w.to]));
      } else if (w.to === 'member:' + me.id) {
        const author = nest.members.find(m => m.id === item.author);
        if (!author) continue;
        const k = await pairKey(me.privateKey, author.publicJwk, 'cek');
        raw = await open(k, w, aad(['cek', item.nestId, item.id, item.vis, w.to, item.author]));
      }
    } catch { /* not for us, or tampered: try the next wrap */ }
    if (raw) break;
  }
  if (!raw) throw new Error('No key for this item');
  const bytes = await open(await aesFromRaw(raw), item, aad(['item', item.nestId, item.id, item.vis, item.author]));
  return item.binary ? bytes : JSON.parse(dec.decode(bytes));
}

// ---------- safety code ----------
// Same 30 digits on both phones when nobody is in the middle. Compare them in person or on a call.
export async function safetyCode(a, b) {
  const key = async j => enc.encode(j.x + '.' + j.y);
  const [p, q] = [await key(a), await key(b)].sort((m, n) => (b64(m) < b64(n) ? -1 : 1));
  const h = new Uint8Array(await subtle.digest('SHA-256', new Uint8Array([...p, 0, ...q])));
  let digits = '';
  for (let i = 0; i < 6; i++) digits += String(((h[i * 5] << 24 >>> 0) + (h[i * 5 + 1] << 16) + (h[i * 5 + 2] << 8) + h[i * 5 + 3]) % 100000).padStart(5, '0');
  return digits.match(/.{5}/g).join(' ');
}

// ---------- approving a new device ----------
// A member's identity key (the "member key" used everywhere above) lives on their approved devices only.
// A new phone or browser makes its own device key pair and waits. One of the member's approved devices then
// wraps the member key for that device's public key: without this grant, a new device that signed in with
// a stolen password (and MFA code) still can't open anything. Bound to user, device and Nest.
export async function grantDevice({ nestId, userId, deviceId, member, devicePublicJwk }) {
  const k = await pairKey(member.privateKey, devicePublicJwk, 'device-grant');
  const jwk = await subtle.exportKey('jwk', member.privateKey);
  return { v: VERSION, nestId, userId, deviceId, ...(await seal(k, enc.encode(JSON.stringify(jwk)), aad(['device-grant', nestId, userId, deviceId]))) };
}
export async function openDeviceGrant(grant, { devicePrivateKey, memberPublicJwk }) {
  const k = await pairKey(devicePrivateKey, memberPublicJwk, 'device-grant');
  const jwk = JSON.parse(dec.decode(await open(k, grant, aad(['device-grant', grant.nestId, grant.userId, grant.deviceId]))));
  const privateKey = await subtle.importKey('jwk', jwk, ECDH, true, ['deriveBits']);
  const publicJwk = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
  if (publicJwk.x !== memberPublicJwk.x || publicJwk.y !== memberPublicJwk.y) throw new Error('This approval is not for this member');
  return { privateKey, publicJwk };
}

// ---------- passphrase lock (kids' sign-in on a paired device) ----------
// Locks a small secret (a kid's sign-in) with a passphrase, on the device only. Nothing here is sent anywhere.
export async function lockWithPassphrase(value, passphrase, label) {
  const salt = rand(16);
  return { v: VERSION, kdf: 'PBKDF2-SHA256', rounds: PBKDF2_ROUNDS, salt: b64(salt),
    ...(await seal(await passKey(passphrase, salt), enc.encode(JSON.stringify(value)), aad(['lock', label]))) };
}
export async function unlockWithPassphrase(box, passphrase, label) {
  return JSON.parse(dec.decode(await open(await passKey(passphrase, unb64(box.salt)), box, aad(['lock', label]))));
}

// ---------- passphrase backup of the device key (to restore on a new phone) ----------
const PBKDF2_ROUNDS = 600_000;
async function passKey(passphrase, salt) {
  const base = await subtle.importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ROUNDS }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function backupDeviceKey(privateKey, passphrase) {
  if (passphrase.length < 10) throw new Error('Use a recovery passphrase of at least 10 characters');
  const salt = rand(16), jwk = await subtle.exportKey('jwk', privateKey);
  return { v: VERSION, kdf: 'PBKDF2-SHA256', rounds: PBKDF2_ROUNDS, salt: b64(salt), ...(await seal(await passKey(passphrase, salt), enc.encode(JSON.stringify(jwk)), aad(['backup']))) };
}
export async function restoreDeviceKey(backup, passphrase) {
  const jwk = JSON.parse(dec.decode(await open(await passKey(passphrase, unb64(backup.salt)), backup, aad(['backup']))));
  const privateKey = await subtle.importKey('jwk', jwk, ECDH, true, ['deriveBits']);
  const { d, key_ops, ext, ...pub } = jwk;
  return { privateKey, publicJwk: { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y } };
}
