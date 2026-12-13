// Notifications (Web Push) and "Where are you?".
//
// A device that allows notifications gives us its browser's push address (savePush). When something happens,
// the app asks this server to tell the others (notify), and the server sends a short, general message through
// the browser's push service (Apple, Google, Mozilla or Microsoft). Push messages are encrypted for the device
// on the way, and they never carry names or family content: those stay end-to-end encrypted in the app, which
// shows the details when it's opened.
import { UserError, spendOne } from './nest-admin.mjs';

const fail = msg => { throw new UserError(msg); };
const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

// Only the browsers' own push services, so this server can't be pointed at anything else.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];
export function pushHostOk(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some(h => h.test(u.hostname));
  } catch { return false; }
}

const MAX_DEVICES = 5;
export async function savePush(db, caller, { endpoint, keys } = {}) {
  if (typeof endpoint !== 'string' || endpoint.length > 1000 || !pushHostOk(endpoint)) fail('This browser’s notifications aren’t supported');
  const p256dh = keys?.p256dh, auth = keys?.auth;
  if (typeof p256dh !== 'string' || !/^[A-Za-z0-9_-]{60,200}$/.test(p256dh) || typeof auth !== 'string' || !/^[A-Za-z0-9_-]{10,100}$/.test(auth)) fail('This browser’s notifications aren’t supported');
  check(await db.from('push_subscriptions').delete().eq('endpoint', endpoint));
  check(await db.from('push_subscriptions').insert({ endpoint, user_id: caller, p256dh, auth }));
  // Keep each person's newest few devices.
  const mine = check(await db.from('push_subscriptions').select('endpoint, created_at').eq('user_id', caller).order('created_at', { ascending: false }));
  for (const old of mine.slice(MAX_DEVICES)) check(await db.from('push_subscriptions').delete().eq('endpoint', old.endpoint));
  return { on: true };
}
export async function removePush(db, caller, { endpoint } = {}) {
  if (typeof endpoint === 'string') check(await db.from('push_subscriptions').delete().eq('endpoint', endpoint).eq('user_id', caller));
  return { on: false };
}

// The only messages there are. Short and general on purpose.
export const MESSAGES = {
  checkin: { title: '✅ Home safe', body: 'Someone in your Nest just checked in. Tap to see who.', url: '/?go=home', tag: 'checkin' },
  askLocation: { title: '📍 Where are you?', body: 'A parent asked where you are. Tap to share.', url: '/?share=location', tag: 'ask-location' },
  call: { title: '📞 Incoming call', body: 'Someone in your Nest is calling. Tap to answer.', url: '/?go=calls', tag: 'call' },
};

export async function notify(db, push, caller, { nestId, kind, kidId, to: callTo } = {}) {
  const msg = MESSAGES[kind] ?? fail('Unknown notification');
  if (typeof nestId !== 'string' || nestId.length > 64) fail('Nest not found');
  const nest = check(await db.from('nests').select('readers, parents').eq('id', nestId).maybeSingle());
  if (!nest?.readers.includes(caller)) fail('Nest not found');
  let to;
  if (kind === 'checkin') to = nest.readers.filter(id => id !== caller);
  if (kind === 'call') {
    if (!Array.isArray(callTo) || !callTo.length || callTo.length > 3 || !callTo.every(id => id !== caller && nest.readers.includes(id))) fail('Pick who to call');
    to = callTo;
  }
  if (kind === 'askLocation') {
    if (!nest.parents.includes(caller)) fail('Only parents can ask');
    if (!nest.readers.includes(kidId) || nest.parents.includes(kidId)) fail('Pick one of your kids');
    const rules = check(await db.from('records').select('fields').eq('model', 'KidRule').eq('nest_id', nestId).eq('fields->>kidId', kidId));
    if (!rules.some(r => r.fields?.rule === 'location')) fail('Turn on location for this kid in Kid rules first');
    to = [kidId];
  }
  await spendOne(db, caller, 'push', 'That’s a lot of notifications today. Try again tomorrow.');
  if (!push || !to.length) return { sent: 0 };
  const subs = check(await db.from('push_subscriptions').select('endpoint, p256dh, auth').in('user_id', to));
  let sent = 0;
  for (const s of subs) {
    try { await push.send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg)); sent++; }
    catch (e) { if (e?.statusCode === 404 || e?.statusCode === 410) check(await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint)); }
  }
  return { sent };
}

// Web Push with this environment's VAPID keys (VAPID_PUBLIC_KEY, and VAPID_PRIVATE_KEY as an Amplify secret).
// Without them, notifications are simply off.
export async function webPush() {
  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return null;
  const { default: wp } = await import('web-push');
  wp.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:hello@aura-nest.invalid', pub, priv);
  return { send: (sub, payload) => wp.sendNotification(sub, payload, { TTL: 3600, urgency: 'high' }) };
}
