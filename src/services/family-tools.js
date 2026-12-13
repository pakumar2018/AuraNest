// Family tools: grocery list and meal plan, "Home safe" check-ins, time capsule letters, chores and stars, and
// kids' location for parents. Everything is end-to-end encrypted with the rest of the Nest (nest-service send);
// the database rules are in migrations/20261212190000_family_tools.sql.
import { b64, unb64 } from '../crypto/nest-crypto.js';

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder(), dec = new TextDecoder();
const DAY = 864e5;
const byTime = (a, b) => new Date(a.createdAt) - new Date(b.createdAt);
export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const tidy = s => String(s ?? '').replace(/\s+/g, ' ').trim();

// ---------- grocery list ----------
// Anyone adds ("milk, eggs" adds two). Anyone ticks an item once; whoever ticked can untick.
// Ticked items stay visible for a day, then drop off the list.
export async function groceries(svc) {
  const [items, dones] = await Promise.all([svc.list('ListItem'), svc.list('ListDone')]);
  const done = Object.fromEntries(dones.map(d => [d.rec.itemId, d]));
  return items.sort(byTime)
    .map(i => ({ ...i, done: done[i.id] ?? null }))
    .filter(i => !i.done || Date.now() - new Date(i.done.createdAt) < DAY)
    .sort((a, b) => !!a.done - !!b.done);
}
export function splitItems(text) {
  return [...new Set(String(text).split(/[,\n;]+/).map(tidy).filter(Boolean).map(s => s.slice(0, 60)))].slice(0, 30);
}
const sameThing = t => t.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim(); // "Milk 🥛" = "milk"
export async function addItems(svc, text) {
  const have = new Set((await groceries(svc)).filter(i => !i.done).map(i => sameThing(i.data.text)));
  const added = [];
  for (const t of splitItems(text)) {
    if (have.has(sameThing(t))) continue;
    added.push(await svc.send('ListItem', { vis: 'family', data: { text: t } })); have.add(sameThing(t));
  }
  return added;
}
export const tickItem = (svc, item) => svc.send('ListDone', { vis: 'family', itemId: item.id, data: {} });
export async function untickItem(svc, item) {
  if (item.done?.author !== svc.me.id) throw new Error('Only the person who ticked it can untick it');
  await svc.remove('ListDone', item.done.id);
}
export async function removeItem(svc, item) {
  if (item.author !== svc.me.id) throw new Error('Only the person who added it can remove it');
  await svc.remove('ListItem', item.id);
}

// ---------- meal plan (AI, parents only) ----------
// The AI is told only: how many grown-ups and kids (and kids' ages), which evenings are busy, and the wishes
// the parent typed. It never sees calendar event names, the grocery list or anything else in the Nest.
export function mealPrompt({ adults, kidAges = [], busyDays = [], wishes = '' }) {
  return [
    `Family: ${adults} grown-up${adults === 1 ? '' : 's'}${kidAges.length ? `, kids aged ${kidAges.join(', ')}` : ''}.`,
    `Busy evenings: ${busyDays.length ? busyDays.join(', ') : 'none'}.`,
    `Wishes: ${tidy(wishes).slice(0, 300) || 'none'}.`,
  ].join('\n');
}
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export function parseMeals(text) {
  const days = [], seen = new Set();
  let shopping = [];
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/^[\s*•-]+/, '').trim();
    const m = line.match(/^([A-Za-z]{3})[a-z]*\s*:\s*(.+)$/);
    if (!m) continue;
    const key = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    if (key === 'Sho') shopping = splitItems(m[2]).slice(0, 20);
    else if (DAYS.includes(key) && !seen.has(key)) { seen.add(key); days.push({ day: key, meal: tidy(m[2]).slice(0, 80) }); }
  }
  if (days.length < 3) throw new Error('The AI’s plan didn’t come out right. Try again in a moment.');
  return { days: DAYS.map(d => days.find(x => x.day === d)).filter(Boolean), shopping };
}
export async function planMeals(svc, input) {
  if (svc.me.role !== 'parent') throw new Error('Only parents can plan meals with AI');
  const plan = parseMeals(await svc.askAi('meals', mealPrompt(input), undefined, { nestId: svc.nest.id }));
  const old = (await svc.list('MealPlan')).filter(p => p.author === svc.me.id);
  const saved = await svc.send('MealPlan', { vis: 'family', data: { ...plan, made: new Date().toISOString() } });
  for (const p of old) await svc.remove('MealPlan', p.id).catch(() => {});
  return saved;
}
export async function mealPlan(svc) {
  return (await svc.list('MealPlan')).sort(byTime).pop() ?? null;
}

// ---------- "Home safe" check-ins ----------
export const PLACES = ['Home', 'School', 'Work', 'Practice', 'Grandma’s'];
export async function checkIn(svc, place = 'Home') {
  const c = await svc.send('CheckIn', { vis: 'family', data: { place: tidy(place).slice(0, 40) || 'Home' } });
  await svc.call('notify', { nestId: svc.nest.id, kind: 'checkin' }).catch(() => {}); // a notification is a bonus
  return c;
}
// Each person's latest check-in from the last 12 hours.
export async function recentCheckIns(svc) {
  const latest = {};
  for (const c of (await svc.list('CheckIn')).sort(byTime)) if (Date.now() - new Date(c.createdAt) < 12 * 3600e3) latest[c.author] = c;
  return Object.values(latest).sort(byTime).reverse();
}

// ---------- time capsule letters ----------
// Locked twice: the family's end-to-end encryption (the server can't read it), and inside that a key the server
// keeps until the opening day (nobody can open it early). See server/capsules.mjs.
async function sealText(text) {
  const key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text));
  return { key: b64(await subtle.exportKey('raw', key)), sealed: { iv: b64(iv), ct: b64(ct) } };
}
async function openText(sealed, key) {
  const k = await subtle.importKey('raw', unb64(key), 'AES-GCM', false, ['decrypt']);
  return dec.decode(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(sealed.iv) }, k, unb64(sealed.ct)));
}
export async function writeCapsule(svc, { forId, openOn, title, letter }, { today = localDay() } = {}) {
  if (svc.me.role !== 'parent') throw new Error('Only parents can write time capsules');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(openOn ?? '') || openOn <= today) throw new Error('Pick an opening day in the future');
  if (!svc.nest.readers.includes(forId)) throw new Error('Pick who it’s for');
  if (!tidy(letter)) throw new Error('Write your letter first');
  const { key, sealed } = await sealText(String(letter).slice(0, 20000));
  const cap = await svc.send('Capsule', { vis: 'family', openOn, forId, data: { title: tidy(title).slice(0, 80) || 'A letter for you', sealed } });
  try { await svc.call('sealCapsule', { capsuleId: cap.id, key, tz: -new Date().getTimezoneOffset() }); }
  catch (e) { await svc.remove('Capsule', cap.id).catch(() => {}); throw e; }
  return cap;
}
export async function capsules(svc) {
  return (await svc.list('Capsule')).sort((a, b) => a.rec.openOn.localeCompare(b.rec.openOn))
    .map(c => ({ ...c, ready: c.rec.openOn <= localDay() }));
}
export async function openCapsule(svc, cap) {
  const { key } = await svc.call('openCapsule', { capsuleId: cap.id });
  return openText(cap.data.sealed, key);
}
export const deleteCapsule = (svc, cap) => svc.remove('Capsule', cap.id);

// ---------- chores and stars ----------
export const REPEATS = { daily: 'Every day', weekly: 'Once a week', once: 'Just once' };
const weekStart = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
export async function addChore(svc, { title, stars = 1, forId = 'anyone', repeat = 'daily' }) {
  if (svc.me.role !== 'parent') throw new Error('Only parents can add chores');
  if (!tidy(title)) throw new Error('What’s the chore?');
  return svc.send('Chore', { vis: 'family', data: { title: tidy(title).slice(0, 60), stars: Math.min(5, Math.max(1, Number(stars) || 1)), forId, repeat: REPEATS[repeat] ? repeat : 'daily' } });
}
// The chores, each with whether it's done for now (today, this week, or ever), and who did it.
export async function chores(svc) {
  const [list, dones] = await Promise.all([svc.list('Chore'), svc.list('ChoreDone')]);
  const today = localDay(), week = weekStart();
  return list.sort(byTime).map(c => {
    const mine = dones.filter(d => d.rec.choreId === c.id);
    const current = mine.filter(d => c.data.repeat === 'once' || (c.data.repeat === 'weekly' ? new Date(d.createdAt) >= week : d.rec.day === today));
    return { ...c, doneBy: current };
  });
}
export async function tickChore(svc, chore) {
  if (chore.data.forId !== 'anyone' && chore.data.forId !== svc.me.id) throw new Error('This chore is for someone else');
  return svc.send('ChoreDone', { vis: 'family', choreId: chore.id, day: localDay(), data: {} });
}
export async function untickChore(svc, chore) {
  const mine = chore.doneBy.find(d => d.author === svc.me.id);
  if (mine) await svc.remove('ChoreDone', mine.id);
}
export const removeChore = (svc, chore) => svc.remove('Chore', chore.id);
// Stars earned this week, per person, with the chores they did.
export async function starsThisWeek(svc) {
  const [list, dones] = await Promise.all([svc.list('Chore'), svc.list('ChoreDone')]);
  const chore = Object.fromEntries(list.map(c => [c.id, c])), week = weekStart(), out = {};
  for (const d of dones) {
    const c = chore[d.rec.choreId];
    if (!c || new Date(d.createdAt) < week) continue;
    const o = (out[d.author] ||= { stars: 0, chores: [] });
    o.stars += c.data.stars; if (!o.chores.includes(c.data.title)) o.chores.push(c.data.title);
  }
  return out;
}

// ---------- kids' location, for parents ----------
// A parent turns it on for one kid (a KidRule). While it's on and the kid's Aura Nest is open, the kid's phone
// shares where it is every few minutes, end-to-end encrypted for parents only. Only the latest one is kept.
// The kid always sees that it's on. A web app can't track in the background: when the app is closed, nothing is sent.
export async function locationOn(svc, kidId = svc.me.id) {
  return (await svc.list('KidRule')).find(r => r.rec.kidId === kidId && r.rec.rule === 'location') ?? null;
}
export async function setLocation(svc, kidId, on) {
  if (svc.me.role !== 'parent') throw new Error('Only parents can change this');
  const rule = await locationOn(svc, kidId);
  if (on && !rule) await svc.send('KidRule', { vis: 'family', kidId, rule: 'location', data: {} });
  if (!on && rule) {
    if (rule.author !== svc.me.id) throw new Error('The other parent turned this on, so they can turn it off');
    await svc.remove('KidRule', rule.id);
  }
}
export async function shareLocation(svc, { latitude, longitude, accuracy }) {
  if (!(await locationOn(svc))) return null;
  const round = n => Math.round(n * 1e5) / 1e5; // about 1 metre
  const old = (await svc.list('Location')).filter(l => l.author === svc.me.id);
  const loc = await svc.send('Location', { vis: 'parents', data: { lat: round(latitude), lng: round(longitude), accuracy: Math.round(accuracy || 0), at: new Date().toISOString() } });
  for (const l of old) await svc.remove('Location', l.id).catch(() => {});
  return loc;
}
// A parent asks a kid's phone where it is. If the kid's Aura Nest is open it answers by itself; if not, the
// kid gets a notification and one tap shares it (browsers don't let web apps read location in the background).
export async function askLocation(svc, kidId) {
  if (svc.me.role !== 'parent') throw new Error('Only parents can ask');
  if (!(await locationOn(svc, kidId))) throw new Error('Turn on location for this kid in Kid rules first');
  const ask = await svc.send('LocationAsk', { vis: 'family', kidId, data: { at: new Date().toISOString() } });
  const r = await svc.call('notify', { nestId: svc.nest.id, kind: 'askLocation', kidId }).catch(() => ({ sent: 0 }));
  return { ask, notified: r.sent > 0 };
}
// The newest request for a kid that the kid hasn't answered yet (no location shared since), or null.
export async function openAsk(svc, kidId = svc.me.id) {
  const [asks, locs] = await Promise.all([svc.list('LocationAsk'), svc.list('Location')]);
  const ask = asks.filter(a => a.rec.kidId === kidId && Date.now() - new Date(a.createdAt) < 3600e3).sort(byTime).pop();
  if (!ask) return null;
  const answered = locs.some(l => l.author === kidId && new Date(l.createdAt) >= new Date(ask.createdAt)); // both cloud times
  return answered ? null : ask;
}
export async function kidLocations(svc) {
  const latest = {};
  for (const l of (await svc.list('Location')).sort(byTime)) latest[l.author] = l;
  return latest;
}
export const mapLink = ({ lat, lng }) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
