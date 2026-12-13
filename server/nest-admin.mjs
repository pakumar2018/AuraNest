// Server-side actions that members can't do for themselves: joining a Nest with an invite code, and creating a
// kid's sign-in. They run as service_role (no row level security), so every check is made here, in code.
// The family's content stays encrypted throughout: this only changes who the database may send it to.
import { randomBytes } from 'node:crypto';
import { hashInviteCode } from '../src/services/nest-service.js';
import { KID_USERNAME } from '../src/services/rules.js';

export const MAX_MEMBERS = 4;
export const LIMITS = { ai: Number(process.env.AI_DAILY_LIMIT ?? 40), invite: 20, push: 60, media: 200 };
const SHARED_MODELS = ['Member', 'Message', 'Entry', 'Event', 'Announcement', 'Reaction', 'GameMove', 'Recap', 'RecapConsent',
  'ListItem', 'ListDone', 'MealPlan', 'CheckIn', 'Capsule', 'Chore', 'ChoreDone', 'KidRule', 'Location'];
const PAGE = 1000;

export class UserError extends Error {}
const fail = msg => { throw new UserError(msg); };
const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

// A daily counter per person (usage_counters). Throws once today's limit is reached.
export async function spendOne(db, userId, kind, message) {
  const day = new Date().toISOString().slice(0, 10);
  const row = check(await db.from('usage_counters').select('count').eq('user_id', userId).eq('kind', kind).eq('day', day).maybeSingle());
  if ((row?.count ?? 0) >= LIMITS[kind]) fail(message);
  check(await db.from('usage_counters').upsert({ user_id: userId, kind, day, count: (row?.count ?? 0) + 1 }, { onConflict: 'user_id,kind,day' }));
}

async function getNest(db, nestId) {
  return check(await db.from('nests').select('*').eq('id', nestId).maybeSingle()) ?? fail('Nest not found');
}

// Add someone to a Nest, then let them read its earlier shared records: Family ones (and Parents ones for a
// new parent). The records stay encrypted; the new member gets the keys from a parent's device.
export async function addReader(db, nestId, who, asParent) {
  const nest = await getNest(db, nestId);
  if (nest.readers.includes(who)) return nest;
  if (nest.readers.length >= MAX_MEMBERS) fail(`This Nest is full (${MAX_MEMBERS} members)`);
  check(await db.from('nests').update({
    readers: [...nest.readers, who], parents: asParent ? [...nest.parents, who] : nest.parents,
  }).eq('id', nestId));
  for (let from = 0; ; from += PAGE) {
    const rows = check(await db.from('records').select('id, model, vis, readers').eq('nest_id', nestId).in('model', SHARED_MODELS).order('seq').range(from, from + PAGE - 1));
    for (const r of rows) {
      const share = r.model === 'Member' || r.vis === 'family' || (asParent && r.vis === 'parents');
      if (share && !r.readers.includes(who)) check(await db.from('records').update({ readers: [...r.readers, who] }).eq('id', r.id));
    }
    if (rows.length < PAGE) return nest;
  }
}

export async function acceptInvite(db, isMfaOn, caller, { code }) {
  if (typeof code !== 'string' || !code.trim()) fail('Type the invite code');
  await spendOne(db, caller, 'invite', 'Too many invite attempts today. Try again tomorrow.');
  const invites = check(await db.from('records').select('*').eq('model', 'Invite').eq('fields->>codeHash', await hashInviteCode(code)));
  const inv = invites.find(i => !i.fields?.usedBy) ?? fail('That invite code is not valid');
  if (new Date(inv.fields.expiresAt) < new Date()) fail('That invite has expired. Ask for a new one.');
  const role = inv.fields.role === 'parent' ? 'parent' : 'kid';
  if (role === 'parent') await requireMfa(isMfaOn, caller);
  await addReader(db, inv.nest_id, caller, role === 'parent');
  check(await db.from('records').update({ fields: { ...inv.fields, usedBy: caller } }).eq('id', inv.id));
  // The new member's device now adds their Member record (with their public key), and a parent's device
  // wraps the Nest keys for them.
  return { nestId: inv.nest_id, role };
}

// Parents' accounts must have two-step sign-in (MFA) on before they can change who is in the Nest.
export async function requireMfa(isMfaOn, caller) {
  if (!(await isMfaOn(caller))) fail('Turn on two-step sign-in (an authenticator app) first: Settings → Security.');
}

async function requireParent(db, nestId, caller) {
  const nest = await getNest(db, nestId);
  if (!nest.parents.includes(caller)) fail('Only a parent in this Nest can do that');
  return nest;
}

// Kids have no email: a parent picks a unique username, and the server makes an internal sign-in with a long
// random password. That sign-in is shown once, as a pairing code, and lives only on the kid's paired device,
// locked with the kid's passphrase (src/services/kid-login.js). The kid stays linked to the parent who added
// them (public.dependents), who can re-pair or reset them.
export async function createKidLogin(db, auth, caller, { nestId, username }) {
  await requireMfa(auth.isMfaOn, caller);
  const nest = await getNest(db, nestId);
  if (!nest.parents.includes(caller)) fail('Only a parent in this Nest can add a kid');
  if (nest.readers.length >= MAX_MEMBERS) fail(`This Nest is full (${MAX_MEMBERS} members)`);
  const name = String(username ?? '').trim().toLowerCase();
  if (!KID_USERNAME.test(name)) fail('Usernames are 3–24 letters, numbers, dots, dashes or underscores');
  if (check(await db.from('dependents').select('kid_id').eq('username', name).maybeSingle())) fail('That username is taken. Try another one.');
  const email = `kid-${randomBytes(8).toString('hex')}@kids.aura-nest.invalid`;
  const password = randomBytes(24).toString('base64url');
  // Marked verified: the address is internal and receives no mail, and parents' accounts need verification.
  const kidId = await auth.createUser({ email, password, name, data: { emailVerified: true } });
  const saved = await db.from('dependents').insert({ kid_id: kidId, username: name, parent_id: caller, nest_id: nest.id });
  if (saved.error) { await auth.deleteUser(kidId).catch(() => {}); fail('That username is taken. Try another one.'); }
  await addReader(db, nest.id, kidId, false);
  return { nestId: nest.id, kidId, username: name, login: { email, password } };
}

// A kid's device was lost or replaced: a new random password (the old pairing stops working), every session
// signed out, and the kid's old device key removed so the new device can become theirs.
export async function resetKidDevice(db, auth, caller, { nestId, kidId }) {
  await requireMfa(auth.isMfaOn, caller);
  await requireParent(db, nestId, caller);
  const kid = check(await db.from('dependents').select('*').eq('kid_id', kidId).eq('nest_id', nestId).maybeSingle()) ?? fail('That kid is not in this Nest');
  const password = randomBytes(24).toString('base64url');
  const email = await auth.resetPassword(kidId, password);
  for (const model of ['Member', 'Device', 'DeviceGrant']) check(await db.from('records').delete().eq('nest_id', nestId).eq('model', model).eq('owner_id', kidId));
  check(await db.from('records').delete().eq('nest_id', nestId).eq('model', 'KeyEnvelope').eq('fields->>recipientId', kidId));
  return { nestId, kidId, username: kid.username, login: { email, password } };
}
