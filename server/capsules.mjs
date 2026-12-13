// Time capsule letters: sealed until a date.
// The letter is locked twice. The outer lock is the family's end-to-end encryption, so this server can't read it.
// The inner lock is a random key that the parent's device hands to this server when sealing; the server gives it
// back only on or after the opening date. Neither lock alone opens a letter: the server never has the family's
// keys, and the family can't open it early because the server keeps the inner key until the day.
import { UserError } from './nest-admin.mjs';

const fail = msg => { throw new UserError(msg); };
const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
const UUID = /^[0-9a-f-]{36}$/i, DAY = /^\d{4}-\d{2}-\d{2}$/;
// "Today" in the family's time zone: tz is the device's offset from UTC in minutes (Toronto in winter: -300).
export const today = (tz = 0) => new Date(Date.now() + tz * 60000).toISOString().slice(0, 10);
const tzOf = tz => (Number.isInteger(tz) && tz >= -720 && tz <= 840 ? tz : 0);

async function capsule(db, capsuleId) {
  if (typeof capsuleId !== 'string' || !UUID.test(capsuleId)) fail('Capsule not found');
  return check(await db.from('records').select('id, nest_id, owner_id, readers, fields').eq('id', capsuleId).eq('model', 'Capsule').maybeSingle())
    ?? fail('Capsule not found');
}

// The parent who wrote the capsule hands over its inner key, once.
export async function sealCapsule(db, caller, { capsuleId, key, tz }) {
  const c = await capsule(db, capsuleId);
  if (c.owner_id !== caller) fail('Only the parent who wrote this capsule can seal it');
  if (typeof key !== 'string' || key.length < 40 || key.length > 200) fail('That key doesn’t look right');
  const openOn = c.fields?.openOn;
  if (!DAY.test(openOn ?? '') || openOn <= today(tzOf(tz))) fail('Pick an opening day in the future');
  if (check(await db.from('capsule_keys').select('capsule_id').eq('capsule_id', c.id).maybeSingle())) fail('This capsule is already sealed');
  const { error } = await db.from('capsule_keys').insert({ capsule_id: c.id, nest_id: c.nest_id, open_on: openOn, key, tz_minutes: tzOf(tz) });
  if (error) fail('This capsule is already sealed');
  return { sealed: true, openOn };
}

// Anyone the capsule is addressed to gets the inner key, from the opening day on.
export async function openCapsule(db, caller, { capsuleId }) {
  const c = await capsule(db, capsuleId);
  if (c.owner_id !== caller && !c.readers.includes(caller)) fail('Capsule not found');
  const row = check(await db.from('capsule_keys').select('open_on, key, tz_minutes').eq('capsule_id', c.id).maybeSingle()) ?? fail('This capsule isn’t sealed yet');
  if (String(row.open_on).slice(0, 10) > today(row.tz_minutes ?? 0)) fail(`Sealed until ${String(row.open_on).slice(0, 10)} 🔒`);
  return { key: row.key };
}
