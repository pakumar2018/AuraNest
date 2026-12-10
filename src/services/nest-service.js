// The app's one door to the backend. Screens call this; it encrypts on the way out, decrypts on the way in,
// and works the same whether the transport is real Amplify (amplify-transport.js) or the in-memory
// stand-in used for tests and offline development (memory-transport.js).
import * as C from '../crypto/nest-crypto.js';

const FAMILY_MODELS = ['Message', 'Entry', 'Event', 'Announcement', 'Reaction', 'GameMove', 'Signal'];
const uuid = () => globalThis.crypto.randomUUID();
const WORDS = 'maple otter cocoa snowy pine robin acorn cozy berry fawn lantern meadow pebble willow sparrow cinnamon'.split(' ');

export async function hashInviteCode(code) {
  const norm = code.trim().toLowerCase().replace(/\s+/g, ' ');
  const h = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(norm));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * transport: { me(): ownerId, create(model, rec), update(model, rec), get(model, id), list(model, nestId),
 *              listMine(model), subscribe(model, nestId, cb) -> unsubscribe, call(name, args) }
 * keystore:  { get(key), set(key, value) }  (IndexedDB in the browser, a Map in tests)
 */
export function createNestService({ transport, keystore }) {
  const S = { me: null, nest: null };

  // ---------- this device's key pair ----------
  async function deviceKeys() {
    const id = transport.me(), slot = 'device:' + id;
    let k = await keystore.get(slot);
    if (!k) { k = await C.createDeviceKeys(); await keystore.set(slot, k); }
    return k;
  }

  // ---------- loading a Nest ----------
  async function load(nestId) {
    const id = transport.me();
    const rec = await transport.get('Nest', nestId);
    if (!rec) throw new Error('Nest not found');
    const parents = rec.parents.filter(Boolean), readers = rec.readers.filter(Boolean);
    const role = parents.includes(id) ? 'parent' : 'kid';
    const dk = await deviceKeys();
    S.me = { id, role, privateKey: dk.privateKey, publicJwk: dk.publicJwk };
    const memberRecs = await transport.list('Member', nestId);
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
    S.nest.name = (await open(rec.payload).catch(() => null))?.name ?? 'Our Nest';
    return S.nest;
  }
  const open = payload => C.decryptItem(typeof payload === 'string' ? JSON.parse(payload) : payload, { nest: S.nest, me: S.me });

  async function addMember(profile) {
    const dk = await deviceKeys(), id = transport.me(), mid = uuid();
    const payload = S.nest.keys.family ? await C.encryptItem({ id: mid, nest: S.nest, me: S.me, vis: 'family', data: profile }) : { pending: true, profile: null };
    await transport.create('Member', { id: mid, nestId: S.nest.id, role: S.me.role, publicJwk: dk.publicJwk, payload, readers: S.nest.readers });
  }

  // Wrap the Nest keys for members who don't have them from me yet. Runs on a parent's device whenever it loads.
  async function shareKeys() {
    if (S.me.role !== 'parent' || !S.nest.keys.family) return 0;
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

  return {
    get me() { return S.me; },
    get nest() { return S.nest; },
    deviceKeys,

    async myNests() { return (await transport.listMine('Nest')).map(n => n.id); },

    async createNest({ name, profile }) {
      const id = transport.me();
      const rec = await transport.create('Nest', { payload: { pending: true }, readers: [id], parents: [id] });
      await load(rec.id);
      const keys = await C.createNestKeys();
      for (const keyName of ['family', 'parents']) {
        const env = await C.wrapNestKey({ nestId: rec.id, name: keyName, key: keys[keyName], sender: S.me, recipient: S.me });
        await transport.create('KeyEnvelope', { ...env, readers: [id] });
      }
      S.nest.keys = keys;
      await transport.update('Nest', { id: rec.id, payload: await C.encryptItem({ id: rec.id, nest: S.nest, me: S.me, vis: 'family', data: { name } }) });
      await addMember(profile);
      return load(rec.id);
    },

    async openNest(nestId) {
      await load(nestId);
      if (!S.nest.members.some(m => m.id === S.me.id)) { await addMember(null); await load(nestId); }
      if (await shareKeys()) await load(nestId);
      // A member who joined before getting keys fills in their profile once the Family key arrives.
      return S.nest;
    },

    async setProfile(profile) {
      const mine = S.nest.members.find(m => m.id === S.me.id);
      const payload = await C.encryptItem({ id: mine.rec.id, nest: S.nest, me: S.me, vis: 'family', data: profile });
      await transport.update('Member', { id: mine.rec.id, payload });
      mine.profile = profile;
    },

    async createInvite(role = 'parent') {
      if (S.me.role !== 'parent') throw new Error('Only parents can invite');
      if (S.nest.readers.length >= 4) throw new Error('This Nest is full (4 members)');
      const r = globalThis.crypto.getRandomValues(new Uint8Array(4));
      const code = [...r].map(b => WORDS[b % WORDS.length]).join(' ');
      await transport.create('Invite', { nestId: S.nest.id, codeHash: await hashInviteCode(code), role,
        expiresAt: new Date(Date.now() + 48 * 3600e3).toISOString(), readers: S.nest.parents });
      return code;
    },
    async acceptInvite(code) { const r = await transport.call('acceptInvite', { code }); return this.openNest(r.nestId); },
    async createKidLogin() { return transport.call('createKidLogin', { nestId: S.nest.id }); },
    shareKeys,
    async refresh() { return load(S.nest.id); },

    // ---------- encrypted family records ----------
    async send(model, { vis = 'family', data, ...extra }) {
      if (!FAMILY_MODELS.includes(model)) throw new Error('Unknown record type ' + model);
      const id = uuid();
      const payload = await C.encryptItem({ id, nest: S.nest, me: S.me, vis, data });
      await transport.create(model, { id, nestId: S.nest.id, vis, payload, readers: readersFor(vis), ...extra });
      return { id, author: S.me.id, vis, data, ...extra };
    },
    async list(model) {
      const out = [];
      for (const r of await transport.list(model, S.nest.id)) {
        try { out.push({ id: r.id, author: r.owner, vis: r.vis, createdAt: r.createdAt, data: await open(r.payload), rec: r }); } catch { /* not for me */ }
      }
      return out.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    },
    subscribe(model, cb) {
      return transport.subscribe(model, S.nest.id, async r => {
        try { cb({ id: r.id, author: r.owner, vis: r.vis, createdAt: r.createdAt, data: await open(r.payload), rec: r }); } catch { /* not for me */ }
      });
    },
    async askAi(mode, text, age) { return transport.call('askAi', { mode, text, age }); },
    safetyCodeWith: memberId => C.safetyCode(S.me.publicJwk, S.nest.members.find(m => m.id === memberId).publicJwk),
  };
}
