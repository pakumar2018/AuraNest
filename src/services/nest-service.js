// The app's one door to the backend. Screens call this; it encrypts on the way out, decrypts on the way in,
// and works the same whether the transport is the real Amplify Gen 3 backend (gen3-transport.js) or the
// in-memory stand-in used for tests and offline development (memory-transport.js).
//
// Devices: each member has ONE identity key (the "member key") per Nest, published once in their Member
// record. Each phone or browser also has its own device key. The first device makes the member key; any
// later device has to be approved by one of the member's approved devices, which hands it the member key
// (a DeviceGrant). Until then the new device can sign in but can't open anything.
import * as C from '../crypto/nest-crypto.js';

const FAMILY_MODELS = ['Message', 'Entry', 'Event', 'Announcement', 'Reaction', 'GameMove', 'Signal', 'Recap', 'RecapConsent',
  'ListItem', 'ListDone', 'MealPlan', 'CheckIn', 'Capsule', 'Chore', 'ChoreDone', 'KidRule', 'Location', 'LocationAsk'];
const uuid = () => globalThis.crypto.randomUUID();
const WORDS = 'maple otter cocoa snowy pine robin acorn cozy berry fawn lantern meadow pebble willow sparrow cinnamon'.split(' ');

export async function hashInviteCode(code) {
  const norm = code.trim().toLowerCase().replace(/\s+/g, ' ');
  const h = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(norm));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * transport: { me(): userId, create(model, rec), update(model, rec), remove(model, id), get(model, id),
 *              list(model, nestId), listMine(model), subscribe(model, nestId, cb) -> unsubscribe, call(name, args),
 *              kids(nestId) -> [{ kidId, username }] (the kids' sign-ins a parent can see) }
 * keystore:  { get(key), set(key, value), delete?(key) }  (IndexedDB in the browser, a Map in tests)
 * deviceLabel: a short, generic name for this device ("Chrome on Windows"), shown in the device list.
 */
export function createNestService({ transport, keystore, deviceLabel = 'This device' }) {
  const S = { me: null, nest: null };

  // ---------- this device and this member ----------
  async function thisDevice() {
    const slot = 'devkey:' + transport.me();
    let d = await keystore.get(slot);
    if (!d) { const k = await C.createDeviceKeys(); d = { deviceId: uuid(), privateKey: k.privateKey, publicJwk: k.publicJwk }; await keystore.set(slot, d); }
    return d;
  }
  const memberSlot = nestId => `member:${transport.me()}:${nestId}`;

  async function ensureDeviceRecord(nestId, nest, device) {
    const id = transport.me();
    const mine = (await transport.list('Device', nestId)).find(d => d.owner === id && d.deviceId === device.deviceId);
    if (mine) return mine;
    return transport.create('Device', { nestId, deviceId: device.deviceId, publicJwk: device.publicJwk, label: deviceLabel,
      readers: [...new Set([...nest.parents, id])] });
  }

  // A new device looks for an approval its member's other device left for it.
  async function claimGrant(nestId, myMember, device) {
    const id = transport.me();
    for (const g of await transport.list('DeviceGrant', nestId)) {
      if (g.owner !== id || g.deviceId !== device.deviceId) continue;
      try {
        const key = await C.openDeviceGrant(g, { devicePrivateKey: device.privateKey, memberPublicJwk: myMember.publicJwk });
        await keystore.set(memberSlot(nestId), key);
        return key;
      } catch { /* not a real approval: ignore it */ }
    }
    return null;
  }

  // ---------- loading a Nest ----------
  async function load(nestId) {
    const id = transport.me();
    const rec = await transport.get('Nest', nestId);
    if (!rec) throw new Error('Nest not found');
    const parents = rec.parents.filter(Boolean), readers = rec.readers.filter(Boolean);
    const role = parents.includes(id) ? 'parent' : 'kid';
    const memberRecs = await transport.list('Member', nestId);
    const myMember = memberRecs.find(m => m.owner === id);
    const device = await thisDevice();

    let member = await keystore.get(memberSlot(nestId));
    if (!member && myMember) member = await claimGrant(nestId, myMember, device);
    if (!member && myMember) {
      // A new device for someone who is already in the Nest: it waits until one of their devices approves it.
      await ensureDeviceRecord(nestId, { parents }, device);
      S.me = { id, role, deviceId: device.deviceId, pending: true };
      S.nest = { id: nestId, rec, readers, parents, members: [], keys: {}, pending: true };
      return S.nest;
    }
    if (!member) { member = await C.createDeviceKeys(); await keystore.set(memberSlot(nestId), { privateKey: member.privateKey, publicJwk: member.publicJwk }); }

    S.me = { id, role, privateKey: member.privateKey, publicJwk: member.publicJwk, deviceId: device.deviceId, pending: false };
    const members = memberRecs.map(m => ({ id: m.owner, role: m.role, publicJwk: m.publicJwk, rec: m }));
    S.nest = { id: nestId, rec, readers, parents, members, keys: {} };
    // Unwrap the Nest keys that were wrapped for me.
    for (const env of await transport.list('KeyEnvelope', nestId)) {
      if (env.recipientId !== id || S.nest.keys[env.name]) continue;
      const sender = members.find(m => m.id === env.senderId);
      if (!sender) continue;
      try { S.nest.keys[env.name] = await C.unwrapNestKey(env, S.me, sender.publicJwk); } catch { /* skip a bad envelope */ }
    }
    // Profiles (name, avatar, colour, age) are encrypted with the Family key.
    for (const m of members) m.profile = await open(m.rec.payload).catch(() => null);
    const info = await open(rec.payload).catch(() => null);
    S.nest.name = info?.name ?? 'Our Nest';
    // "couple": just two grown-ups, no kids. "family": parents and kids (the default, also for older Nests).
    S.nest.kind = info?.kind === 'couple' ? 'couple' : 'family';
    return S.nest;
  }
  const open = payload => C.decryptItem(typeof payload === 'string' ? JSON.parse(payload) : payload, { nest: S.nest, me: S.me });
  const ready = () => { if (!S.nest || S.nest.pending) throw new Error('This device is waiting for approval from one of your other devices'); };

  async function addMember(profile) {
    const id = transport.me(), mid = uuid(), device = await thisDevice();
    const payload = S.nest.keys.family ? await C.encryptItem({ id: mid, nest: S.nest, me: S.me, vis: 'family', data: profile }) : { pending: true, profile: null };
    // deviceId: the device that made this member key, so the device list can show it as approved.
    await transport.create('Member', { id: mid, nestId: S.nest.id, role: S.me.role, publicJwk: S.me.publicJwk, deviceId: device.deviceId, payload, readers: S.nest.readers });
    await ensureDeviceRecord(S.nest.id, S.nest, device);
  }

  // Wrap the Nest keys for members who don't have them from me yet. Runs on a parent's device whenever it loads.
  async function shareKeys() {
    if (S.me.pending || S.me.role !== 'parent' || !S.nest.keys.family) return 0;
    const sent = new Set((await transport.list('KeyEnvelope', S.nest.id)).filter(e => e.senderId === S.me.id).map(e => e.recipientId + '/' + e.name));
    let n = 0;
    for (const m of S.nest.members) {
      for (const name of m.role === 'parent' ? ['family', 'parents'] : ['family']) {
        if (sent.has(m.id + '/' + name) || !S.nest.keys[name]) continue;
        const env = await C.wrapNestKey({ nestId: S.nest.id, name, key: S.nest.keys[name], sender: S.me, recipient: m });
        await transport.create('KeyEnvelope', { ...env, readers: [m.id, S.me.id] });
        n++;
      }
    }
    return n;
  }

  // Who the server may send a record to. Kids are never listed on parents-only records (except their own).
  function readersFor(vis) {
    if (vis === 'family') return S.nest.readers;
    if (vis === 'parents') return [...new Set([...S.nest.parents, S.me.id])];
    return [S.me.id];
  }

  // ---------- my devices ----------
  async function myDevices() {
    const id = transport.me(), here = (await thisDevice()).deviceId;
    const mine = (await transport.list('Member', S.nest.id)).find(m => m.owner === id);
    const granted = new Set((await transport.list('DeviceGrant', S.nest.id)).filter(g => g.owner === id).map(g => g.deviceId));
    return (await transport.list('Device', S.nest.id)).filter(d => d.owner === id).map(d => ({
      recordId: d.id, deviceId: d.deviceId, label: d.label, addedAt: d.createdAt, thisDevice: d.deviceId === here,
      approved: d.deviceId === mine?.deviceId || granted.has(d.deviceId) || (d.deviceId === here && !S.me.pending),
    }));
  }

  return {
    get me() { return S.me; },
    get nest() { return S.nest; },
    thisDevice,

    async myNests() { return (await transport.listMine('Nest')).map(n => n.id); },

    async createNest({ name, profile, kind = 'family' }) {
      const id = transport.me();
      const rec = await transport.create('Nest', { payload: { pending: true }, readers: [id], parents: [id] });
      await load(rec.id);
      const keys = await C.createNestKeys();
      for (const keyName of ['family', 'parents']) {
        const env = await C.wrapNestKey({ nestId: rec.id, name: keyName, key: keys[keyName], sender: S.me, recipient: S.me });
        await transport.create('KeyEnvelope', { ...env, readers: [id] });
      }
      S.nest.keys = keys;
      await transport.update('Nest', { id: rec.id, payload: await C.encryptItem({ id: rec.id, nest: S.nest, me: S.me, vis: 'family', data: { name, kind: kind === 'couple' ? 'couple' : 'family' } }) });
      await addMember(profile);
      return load(rec.id);
    },

    // Opens a Nest on this device. If this device still needs approval, the result has `pending: true`.
    async openNest(nestId) {
      await load(nestId);
      if (S.nest.pending) return S.nest;
      if (!S.nest.members.some(m => m.id === S.me.id)) { await addMember(null); await load(nestId); }
      if (await shareKeys()) await load(nestId);
      // A member who joined before getting keys fills in their profile once the Family key arrives.
      return S.nest;
    },

    async setProfile(profile) {
      ready();
      const mine = S.nest.members.find(m => m.id === S.me.id);
      const payload = await C.encryptItem({ id: mine.rec.id, nest: S.nest, me: S.me, vis: 'family', data: profile });
      await transport.update('Member', { id: mine.rec.id, payload });
      mine.profile = profile;
    },

    // ---------- devices ----------
    myDevices,
    // Approve one of my own devices that is waiting: hand it my member key, wrapped for that device only.
    async approveDevice(deviceId) {
      ready();
      const d = (await transport.list('Device', S.nest.id)).find(x => x.owner === S.me.id && x.deviceId === deviceId);
      if (!d) throw new Error('That device is not one of yours');
      const grant = await C.grantDevice({ nestId: S.nest.id, userId: S.me.id, deviceId, member: S.me, devicePublicJwk: d.publicJwk });
      const { nestId, ...fields } = grant;
      await transport.create('DeviceGrant', { nestId, ...fields, readers: [S.me.id] });
    },
    // Take away a device's approval (and drop it from the list). Use auth.signOutEverywhere() as well for a
    // lost or stolen device.
    async removeDevice(deviceId) {
      if (deviceId === (await thisDevice()).deviceId) throw new Error('You can’t remove the device you’re using');
      const id = transport.me();
      for (const model of ['DeviceGrant', 'Device']) {
        for (const r of await transport.list(model, S.nest.id)) if (r.owner === id && r.deviceId === deviceId) await transport.remove(model, r.id);
      }
    },

    // ---------- invites and kids ----------
    // Just us two, or Family with kids. A Nest with kids (or more than two people) can't become "Just us two".
    async setNestKind(kind) {
      ready();
      if (S.me.role !== 'parent') throw new Error('Only parents can change this');
      if (!['couple', 'family'].includes(kind)) throw new Error('Unknown Nest type');
      if (S.nest.rec.owner !== S.me.id) throw new Error('Only the parent who made the Nest can change this');
      if (kind === 'couple' && (S.nest.readers.length > 2 || S.nest.readers.some(id => !S.nest.parents.includes(id))))
        throw new Error('"Just us two" is for two grown-ups. Your Nest has kids or more people in it.');
      await transport.update('Nest', { id: S.nest.id, payload: await C.encryptItem({ id: S.nest.id, nest: S.nest, me: S.me, vis: 'family', data: { name: S.nest.name, kind } }) });
      S.nest.kind = kind;
    },

    async createInvite(role = 'parent') {
      ready();
      if (S.me.role !== 'parent') throw new Error('Only parents can invite');
      if (S.nest.readers.length >= 4) throw new Error('This Nest is full (4 members)');
      if (S.nest.kind === 'couple' && S.nest.readers.length >= 2) throw new Error('A "Just us two" Nest has room for two. Switch it to "Family with kids" to add more.');
      const r = globalThis.crypto.getRandomValues(new Uint8Array(6)); // 6 words: about 16.7 million codes
      const code = [...r].map(b => WORDS[b % WORDS.length]).join(' ');
      await transport.create('Invite', { nestId: S.nest.id, codeHash: await hashInviteCode(code), role,
        expiresAt: new Date(Date.now() + 48 * 3600e3).toISOString(), readers: S.nest.parents });
      return code;
    },
    async acceptInvite(code) { const r = await transport.call('acceptInvite', { code }); return this.openNest(r.nestId); },
    // Add a kid with a username of the parent's choosing. Returns the sign-in to pair onto the kid's device
    // once (src/services/kid-login.js); Aura Nest never stores it.
    async createKidLogin(username) {
      ready();
      if (S.nest.kind === 'couple') throw new Error('Switch your Nest to "Family with kids" first');
      return transport.call('createKidLogin', { nestId: S.nest.id, username }); },
    // A kid's device was lost or replaced: a fresh sign-in to pair onto the new device. The old one stops working.
    async resetKidDevice(kidId) { ready(); return transport.call('resetKidDevice', { nestId: S.nest.id, kidId }); },
    // Parents: the Nest's kids by username, and whether each has a device set up (a member key) right now.
    // A kid whose device was reset shows as not set up until the new device is paired.
    async kids() {
      if (S.me?.role !== 'parent') return [];
      const keyed = new Set((await transport.list('Member', S.nest.id)).map(m => m.owner));
      return (await transport.kids(S.nest.id)).map(k => ({ ...k, paired: keyed.has(k.kidId),
        name: S.nest.members.find(m => m.id === k.kidId)?.profile?.name ?? null }));
    },
    // How many members have published a key: a parent's device re-opens the Nest when this changes, to hand
    // the Nest keys to whoever just joined.
    async memberCount() { return (await transport.list('Member', S.nest.id)).length; },
    shareKeys,
    async refresh() { return load(S.nest.id); },

    // ---------- encrypted family records ----------
    // id: only when restoring a backup, to put an item back under its original id (sealed into its encryption).
    async send(model, { id: keepId, vis = 'family', data, ...extra }) {
      ready();
      if (!FAMILY_MODELS.includes(model)) throw new Error('Unknown record type ' + model);
      const id = typeof keepId === 'string' && /^[0-9a-f-]{36}$/i.test(keepId) ? keepId : uuid();
      const payload = await C.encryptItem({ id, nest: S.nest, me: S.me, vis, data });
      await transport.create(model, { id, nestId: S.nest.id, vis, payload, readers: readersFor(vis), ...extra });
      return { id, author: S.me.id, vis, data, ...extra };
    },
    async list(model) {
      ready();
      const out = [];
      for (const r of await transport.list(model, S.nest.id)) {
        try { out.push({ id: r.id, author: r.owner, vis: r.vis, createdAt: r.createdAt, data: await open(r.payload), rec: r }); } catch { /* not for me */ }
      }
      return out.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    },
    // opts.every: how often to look for new ones (ms, or a function giving ms), where the transport polls.
    subscribe(model, cb, opts) {
      ready();
      return transport.subscribe(model, S.nest.id, async r => {
        try { cb({ id: r.id, author: r.owner, vis: r.vis, createdAt: r.createdAt, data: await open(r.payload), rec: r }); } catch { /* not for me */ }
      }, opts);
    },
    // Re-encrypt one of my own records with new content (same id, same audience).
    async edit(model, item, data) {
      ready();
      const payload = await C.encryptItem({ id: item.id, nest: S.nest, me: S.me, vis: item.vis, data });
      await transport.update(model, { id: item.id, payload });
    },
    async remove(model, id) { ready(); return transport.remove(model, id); },
    // Time capsules (server/capsules.mjs).
    async call(name, args) { if (!['sealCapsule', 'openCapsule', 'savePush', 'removePush', 'notify', 'mediaSettings', 'setMediaStore', 'mediaUploadUrl', 'mediaFinish', 'mediaDownloadUrl', 'mediaPut', 'mediaGet'].includes(name)) throw new Error('Unknown action'); return transport.call(name, args); },
    async askAi(mode, text, age, extra = {}) { return transport.call('askAi', { mode, text, age, ...extra }); },
    safetyCodeWith: memberId => C.safetyCode(S.me.publicJwk, S.nest.members.find(m => m.id === memberId).publicJwk),
  };
}
