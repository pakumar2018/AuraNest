// An in-memory stand-in for the Amplify Gen 3 backend, for tests and offline development.
// It applies the same rules as the real one (migrations/ and server/): a record is returned only to its owner
// and its `readers`, only the owner can change or remove it, each member publishes one Member key per Nest,
// and acceptInvite / createKidLogin / resetKidDevice behave like server/nest-admin.mjs.
import { hashInviteCode } from './nest-service.js';
import { KID_USERNAME } from './rules.js';

const SHARED_MODELS = ['Message', 'Entry', 'Event', 'Announcement', 'Reaction', 'GameMove', 'Member', 'Recap', 'RecapConsent',
  'ListItem', 'ListDone', 'MealPlan', 'CheckIn', 'Capsule', 'Chore', 'ChoreDone', 'KidRule', 'Location', 'LocationAsk'];

export function createMemoryCloud({ mediaQuota = 1024 ** 3 } = {}) {
  const tables = {}, subs = [], kids = new Map(); // kids: username -> { kidId, parentId, nestId }
  // Time capsule keys stay with the "server" until the opening day. offsetDays lets tests and the tour move the clock.
  const capsuleKeys = new Map(), notified = [], media = new Map(); // media: the tour's pretend S3 bucket
  let offsetDays = 0;
  const today = (tz = 0) => new Date(Date.now() + offsetDays * 864e5 + tz * 60000).toISOString().slice(0, 10);
  const t = m => (tables[m] ||= new Map());
  const clone = x => JSON.parse(JSON.stringify(x));
  const canRead = (r, who) => r.owner === who || (r.readers || []).includes(who);
  let seq = 0, users = 0;

  function server(who) {
    const getNest = id => t('Nest').get(id) || (() => { throw new Error('Nest not found'); })();
    // Same as nest-admin: add someone to a Nest, then let them read the Nest's earlier shared records.
    function addReader(nestId, id, asParent) {
      const n = getNest(nestId);
      if (n.readers.includes(id)) return;
      if (n.readers.length >= 4) throw new Error('This Nest is full (4 members)');
      n.readers.push(id); if (asParent) n.parents.push(id);
      for (const m of SHARED_MODELS) for (const r of t(m).values()) {
        if (r.nestId !== nestId) continue;
        if (r.vis === 'family' || m === 'Member' || (asParent && r.vis === 'parents')) if (!r.readers.includes(id)) r.readers.push(id);
      }
    }
    return {
      me: () => who,
      async create(model, rec) {
        const r = { ...clone(rec), id: rec.id || `${model}-${++seq}`, owner: who, createdAt: new Date(Date.now() + seq).toISOString() };
        if (t(model).has(r.id)) throw new Error('Already exists');
        if (model === 'Member' && [...t('Member').values()].some(m => m.nestId === r.nestId && m.owner === who)) throw new Error('Already a member key for this Nest');
        if (model === 'Recap') { const n = getNest(r.nestId); if (!n.parents.includes(who) || r.vis !== 'family' || !n.readers.every(x => r.readers.includes(x))) throw new Error('Only a parent can start a family recap'); }
        if (model === 'RecapConsent') {
          if (r.vis !== 'family' || !r.recapId) throw new Error('Not allowed');
          if ([...t('RecapConsent').values()].some(c => c.nestId === r.nestId && c.owner === who && c.recapId === r.recapId)) throw new Error('Already answered');
        }
        // Family tools (migrations/20261212190000_family_tools.sql).
        const same = (m, f) => [...t(m).values()].some(x => x.nestId === r.nestId && f(x));
        if (['Chore', 'Capsule', 'KidRule', 'MealPlan'].includes(model) && !getNest(r.nestId).parents.includes(who)) throw new Error('Only parents can do that');
        if (model === 'ListDone' && (r.vis !== 'family' || !r.itemId || same('ListDone', x => x.itemId === r.itemId))) throw new Error('Already ticked');
        if (model === 'ChoreDone' && (r.vis !== 'family' || !r.choreId || !r.day || same('ChoreDone', x => x.owner === who && x.choreId === r.choreId && x.day === r.day))) throw new Error('Already ticked');
        if (model === 'Capsule' && (!r.openOn || !r.forId)) throw new Error('Not allowed');
        if (model === 'KidRule' && (r.vis !== 'family' || !r.kidId || !r.rule || same('KidRule', x => x.kidId === r.kidId && x.rule === r.rule))) throw new Error('Already on');
        if (model === 'Location' && r.vis !== 'parents') throw new Error('Not allowed');
        if (model === 'LocationAsk' && (r.vis !== 'family' || !r.kidId || !getNest(r.nestId).parents.includes(who))) throw new Error('Only parents can ask');
        t(model).set(r.id, r); seq++;
        for (const s of subs) if (s.model === model && s.nestId === r.nestId && canRead(r, s.who)) setTimeout(() => s.cb(clone(r)));
        return clone(r);
      },
      // Like the database's column grants: only the encrypted payload can change.
      async update(model, rec) {
        const r = t(model).get(rec.id);
        if (!r || r.owner !== who) throw new Error('Not allowed');
        r.payload = clone(rec.payload); return clone(r);
      },
      async remove(model, id) {
        const r = t(model).get(id);
        if (!r || r.owner !== who) throw new Error('Not allowed');
        t(model).delete(id);
      },
      async get(model, id) { const r = t(model).get(id); return r && canRead(r, who) ? clone(r) : null; },
      async list(model, nestId) { return [...t(model).values()].filter(r => r.nestId === nestId && canRead(r, who)).map(clone); },
      async listMine(model) { return [...t(model).values()].filter(r => canRead(r, who)).map(clone); },
      async kids(nestId) {
        const n = t('Nest').get(nestId);
        if (!n?.readers.includes(who)) return [];
        return [...kids.entries()].filter(([, k]) => k.nestId === nestId && (n.parents.includes(who) || k.kidId === who))
          .map(([username, k]) => ({ kidId: k.kidId, username }));
      },
      subscribe(model, nestId, cb) { const s = { model, nestId, cb, who }; subs.push(s); return () => subs.splice(subs.indexOf(s), 1); },
      async call(name, args) {
        if (name === 'acceptInvite') {
          const hash = await hashInviteCode(args.code);
          const inv = [...t('Invite').values()].find(i => i.codeHash === hash && !i.usedBy);
          if (!inv) throw new Error('That invite code is not valid');
          if (new Date(inv.expiresAt) < new Date()) throw new Error('That invite has expired. Ask for a new one.');
          addReader(inv.nestId, who, inv.role === 'parent'); inv.usedBy = who;
          return { nestId: inv.nestId, role: inv.role };
        }
        if (name === 'createKidLogin') {
          const n = getNest(args.nestId);
          if (!n.parents.includes(who)) throw new Error('Only a parent in this Nest can add a kid');
          const username = String(args.username ?? '').trim().toLowerCase();
          if (!KID_USERNAME.test(username)) throw new Error('Usernames are 3–24 letters, numbers, dots, dashes or underscores');
          if (kids.has(username)) throw new Error('That username is taken. Try another one.');
          const kid = `kid-${++users}`;
          addReader(n.id, kid, false);
          kids.set(username, { kidId: kid, parentId: who, nestId: n.id });
          return { nestId: n.id, kidId: kid, username, login: { email: `${kid}@kids.aura-nest.invalid`, password: `local-only-${users}` } };
        }
        if (name === 'resetKidDevice') {
          const n = getNest(args.nestId);
          if (!n.parents.includes(who)) throw new Error('Only a parent in this Nest can do that');
          const entry = [...kids.entries()].find(([, k]) => k.kidId === args.kidId && k.nestId === n.id);
          if (!entry) throw new Error('That kid is not in this Nest');
          for (const m of ['Member', 'Device', 'DeviceGrant']) for (const [id, r] of t(m)) if (r.nestId === n.id && r.owner === args.kidId) t(m).delete(id);
          for (const [id, r] of t('KeyEnvelope')) if (r.nestId === n.id && r.recipientId === args.kidId) t('KeyEnvelope').delete(id);
          return { nestId: n.id, kidId: args.kidId, username: entry[0], login: { email: `${args.kidId}@kids.aura-nest.invalid`, password: `local-only-reset-${++users}` } };
        }
        if (name === 'savePush' || name === 'removePush') return { on: name === 'savePush' };
        if (name.startsWith('media') && !['mediaPut', 'mediaGet'].includes(name) && !getNest(args.nestId).readers.includes(who)) throw new Error('Nest not found');
        if (name === 'mediaSettings' || name === 'setMediaStore') { // like server/media.mjs (no Google Drive in the tour)
          const n = getNest(args.nestId);
          if (name === 'setMediaStore') {
            if (n.owner !== who) throw new Error('Only the parent who made the Nest can change where photos are saved');
            if (args.store !== 'aura') throw new Error('Google Drive isn’t set up for this app yet.');
          }
          const used = [...media.values()].filter(m => m.nestId === n.id).reduce((t, m) => t + m.size, 0);
          return { store: 'aura', used, quota: mediaQuota, canChange: n.owner === who, driveAvailable: false, auraAvailable: true };
        }
        if (name === 'mediaUploadUrl') {
          const max = { photo: 10 * 1024 * 1024 + 64, video: 60 * 1024 * 1024 + 64 }[args.kind];
          if (!max || !(args.size > 0 && args.size <= max)) throw new Error('That file is too big');
          const mine = [...media.entries()].filter(([, m]) => m.nestId === args.nestId).sort((a, b) => a[1].at - b[1].at);
          let used = mine.reduce((t, [, m]) => t + m.size, 0);
          if (used + args.size > mediaQuota) {
            let free = mediaQuota - used; const drop = [];
            for (const e of mine) { if (free >= args.size) break; drop.push(e); free += e[1].size; }
            if (!args.purge) return { full: true, used, quota: mediaQuota, removes: drop.length, oldest: drop[0] ? new Date(drop[0][1].at).toISOString() : null };
            for (const [p, m] of drop) { media.delete(p); used -= m.size; }
          }
          const path = `nests/${args.nestId}/${globalThis.crypto.randomUUID()}`;
          media.set(path, { nestId: args.nestId, size: args.size, at: Date.now() + media.size, data: null });
          return { store: 'aura', path, url: `memory:${path}`, used: used + args.size, quota: mediaQuota };
        }
        if (name === 'mediaDownloadUrl') {
          if (!String(args.path).startsWith(`nests/${args.nestId}/`)) throw new Error('This photo or video can’t be opened.');
          if (!media.has(args.path)) throw new Error('This photo or video was removed to make space in your Aura cloud.');
          return { url: `memory:${args.path}` };
        }
        if (name === 'mediaPut') { const m = media.get(args.path); if (!m || m.data) throw new Error('Not allowed'); m.data = args.data; return {}; }
        if (name === 'mediaGet') { const m = media.get(args.path); if (!m?.data) throw new Error('Not found'); return { data: m.data }; }
        if (name === 'notify') { // what the server would send (server/notify.mjs); tests read cloud.notified
          const n = getNest(args.nestId);
          if (!n.readers.includes(who)) throw new Error('Nest not found');
          if (args.kind === 'askLocation') {
            if (!n.parents.includes(who)) throw new Error('Only parents can ask');
            if (![...t('KidRule').values()].some(r => r.nestId === n.id && r.kidId === args.kidId && r.rule === 'location')) throw new Error('Turn on location for this kid in Kid rules first');
          }
          const to = args.kind === 'askLocation' ? [args.kidId] : args.kind === 'call' ? args.to : n.readers.filter(id => id !== who);
          notified.push({ kind: args.kind, from: who, to }); return { sent: to.length };
        }
        if (name === 'sealCapsule') {
          const c = t('Capsule').get(args.capsuleId);
          if (!c || c.owner !== who) throw new Error('Only the parent who wrote this capsule can seal it');
          if (!(c.openOn > today(args.tz ?? 0))) throw new Error('Pick an opening day in the future');
          if (capsuleKeys.has(c.id)) throw new Error('This capsule is already sealed');
          capsuleKeys.set(c.id, { openOn: c.openOn, key: args.key, tz: args.tz ?? 0 }); return { sealed: true, openOn: c.openOn };
        }
        if (name === 'openCapsule') {
          const c = t('Capsule').get(args.capsuleId), k = capsuleKeys.get(args.capsuleId);
          if (!c || !canRead(c, who)) throw new Error('Capsule not found');
          if (!k) throw new Error('This capsule isn’t sealed yet');
          if (k.openOn > today(k.tz)) throw new Error(`Sealed until ${k.openOn} 🔒`);
          return { key: k.key };
        }
        if (name === 'askAi' && args.mode === 'meals') {
          const n = getNest(args.nestId);
          if (!n?.parents.includes(who)) throw new Error('Only parents can plan meals with AI');
          return 'Mon: Veggie pasta\nTue: Tacos\nWed: Sheet-pan chicken\nThu: Soup and grilled cheese\nFri: Pizza night\nSat: Stir-fry\nSun: Roast and veggies\nShopping: pasta, tortillas, chicken, tomatoes, cheese, bread, rice, broccoli';
        }
        if (name === 'askAi' && args.mode === 'summary') {
          const recap = t('Recap').get(args.recapId);
          if (!recap || recap.owner !== who) throw new Error('Only the parent who asked for this recap can make it');
          const yes = new Set([...t('RecapConsent').values()].filter(c => c.recapId === recap.id && c.answer === 'yes').map(c => c.owner));
          if (!getNest(recap.nestId).readers.every(id => yes.has(id))) throw new Error('Everyone in the Nest has to say yes first');
          return 'A lovely week together 💛 ' + String(args.text).split('\n').length + ' moments shared.';
        }
        if (name === 'askAi') return args.mode === 'kidFriend' ? 'That sounds fun! 🌟 Want to draw it or tell Mom and Dad about it?' : 'I hear you 💛 Want me to turn that into a journal entry? Tap 📒 and it stays private to you.';
        throw new Error('Unknown action ' + name);
      },
    };
  }
  return { server, tables, notified, media, moveClock: days => { offsetDays = days; } };
}

export const memoryKeystore = () => { const m = new Map(); return { get: async k => m.get(k), set: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); } }; };
