// The Gen 3 transport (browser) and the API (server/), without AWS: a fake Data API stands in for the backend.
// Row level security itself is checked against real Postgres by scripts/check-rls.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeDataApi } from './helpers/fake-data-api.js';
import { createGen3Transport, toRecordRow, fromRecordRow } from '../src/services/gen3-transport.js';
import { createApp } from '../server/app.mjs';
import { hashInviteCode } from '../src/services/nest-service.js';

const fakeBackend = (api, userId) => ({
  auth: { getSession: async () => ({ data: { session: { user: { id: userId }, access_token: `token-${userId}` } } }) },
  from: t => api.from(t),
});

test('records map to rows and back without losing anything', () => {
  const rec = { id: 'r1', nestId: 'n1', vis: 'family', payload: { ct: 'x' }, readers: ['a', 'b'], channel: 'family', kind: 'photo' };
  const row = toRecordRow('Message', rec);
  assert.deepEqual(row, { id: 'r1', model: 'Message', nest_id: 'n1', readers: ['a', 'b'], vis: 'family', payload: { ct: 'x' }, fields: { channel: 'family', kind: 'photo' } });
  const back = fromRecordRow({ ...row, owner_id: 'a', created_at: 't', seq: 7 });
  assert.deepEqual(back, { channel: 'family', kind: 'photo', id: 'r1', nestId: 'n1', owner: 'a', readers: ['a', 'b'], vis: 'family', payload: { ct: 'x' }, createdAt: 't', seq: 7 });
});

test('the transport creates, reads, lists and updates through the Data API', async () => {
  const api = createFakeDataApi({ defaults: { nests: { owner_id: 'mom' }, records: { owner_id: 'mom' } } });
  const t = await createGen3Transport({ backend: fakeBackend(api, 'mom') });
  assert.equal(t.me(), 'mom');
  const nest = await t.create('Nest', { payload: { pending: true }, readers: ['mom'], parents: ['mom'] });
  assert.equal(nest.owner, 'mom');
  assert.deepEqual((await t.get('Nest', nest.id)).parents, ['mom']);
  await t.create('Message', { id: 'm1', nestId: nest.id, vis: 'family', payload: { n: 1 }, readers: ['mom'], channel: 'family' });
  await t.create('Message', { id: 'm2', nestId: nest.id, vis: 'family', payload: { n: 2 }, readers: ['mom'], channel: 'family' });
  await t.create('Entry', { id: 'e1', nestId: nest.id, vis: 'me', payload: {}, readers: ['mom'], kind: 'text' });
  assert.deepEqual((await t.list('Message', nest.id)).map(r => [r.id, r.channel]), [['m1', 'family'], ['m2', 'family']]);
  assert.equal(await t.get('Message', 'e1'), null, 'get checks the record type');
  await t.update('Message', { id: 'm1', payload: { n: 'edited' } });
  assert.deepEqual((await t.get('Message', 'm1')).payload, { n: 'edited' });
  assert.deepEqual((await t.listMine('Nest')).map(n => n.id), [nest.id]);
});

test('the transport lists a Nest\'s kids from dependents', async () => {
  const api = createFakeDataApi();
  for (const row of [
    { kid_id: 'k1', username: 'anya.sunny', nest_id: 'n1', parent_id: 'mom', created_at: '1' },
    { kid_id: 'k2', username: 'leo.sunny', nest_id: 'n1', parent_id: 'mom', created_at: '2' },
    { kid_id: 'k3', username: 'other.kid', nest_id: 'n2', parent_id: 'x', created_at: '3' },
  ]) await api.from('dependents').insert(row);
  const t = await createGen3Transport({ backend: fakeBackend(api, 'mom') });
  assert.deepEqual(await t.kids('n1'), [{ kidId: 'k1', username: 'anya.sunny' }, { kidId: 'k2', username: 'leo.sunny' }]);
});

test('subscribe delivers only records newer than when it started', async () => {
  const api = createFakeDataApi({ defaults: { records: { owner_id: 'mom', fields: {} } } });
  const t = await createGen3Transport({ backend: fakeBackend(api, 'mom'), pollMs: 10 });
  await t.create('Message', { id: 'old', nestId: 'n1', vis: 'family', payload: {}, readers: ['mom'] });
  const got = [];
  const stop = t.subscribe('Message', 'n1', r => got.push(r.id));
  await new Promise(r => setTimeout(r, 30));
  await t.create('Message', { id: 'new', nestId: 'n1', vis: 'family', payload: {}, readers: ['mom'] });
  await t.create('Entry', { id: 'other-type', nestId: 'n1', vis: 'family', payload: {}, readers: ['mom'] });
  await new Promise(r => setTimeout(r, 60));
  stop();
  assert.deepEqual(got, ['new']);
});

// ---------- the API ----------
async function api(deps) {
  const server = createApp(deps).listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, body, token) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  return { call, close: () => server.close() };
}

async function world() {
  const db = createFakeDataApi();
  db.rows('nests').push({ id: 'n1', owner_id: 'mom', readers: ['mom'], parents: ['mom'], payload: {} });
  db.rows('records').push(
    { id: 'm-fam', seq: 1, model: 'Message', nest_id: 'n1', owner_id: 'mom', readers: ['mom'], vis: 'family', fields: {} },
    { id: 'm-par', seq: 2, model: 'Message', nest_id: 'n1', owner_id: 'mom', readers: ['mom'], vis: 'parents', fields: {} },
    { id: 'm-me', seq: 3, model: 'Entry', nest_id: 'n1', owner_id: 'mom', readers: ['mom'], vis: 'me', fields: {} },
    { id: 'key', seq: 4, model: 'KeyEnvelope', nest_id: 'n1', owner_id: 'mom', readers: ['mom'], vis: null, fields: {} },
  );
  const invite = async (code, role, hoursLeft = 48) => db.rows('records').push({ id: 'inv-' + code, seq: 10, model: 'Invite', nest_id: 'n1', owner_id: 'mom', readers: ['mom'], vis: null,
    fields: { codeHash: await hashInviteCode(code), role, expiresAt: new Date(Date.now() + hoursLeft * 3600e3).toISOString() } });
  let kids = 0;
  const created = [], resets = [], mfa = new Set(['mom', 'dad']);
  const deps = {
    whoIs: async token => (token.startsWith('token-') ? token.slice(6) : null),
    db: async () => db,
    auth: {
      isMfaOn: async id => mfa.has(id),
      createUser: async input => { created.push(input); return `kid${++kids}`; },
      deleteUser: async () => {},
      resetPassword: async (id, pw) => { resets.push([id, pw]); return `${id}@kids.aura-nest.invalid`; },
    },
    generate: async ({ instructions }) => (instructions.includes('word only') ? ' kite ' : 'Hello!'),
  };
  return { db, invite, created, resets, mfa, ...(await api(deps)) };
}
const readersOf = (db, id) => db.rows('records').find(r => r.id === id).readers;
const pick = r => ({ id: r.id, created_at: r.created_at, seq: r.seq }); // fake-only columns

test('the API needs a signed-in member', async () => {
  const w = await world();
  try {
    assert.equal((await w.call('/api/askAi', { mode: 'friend', text: 'hi' })).status, 401);
    assert.equal((await w.call('/api/askAi', { mode: 'friend', text: 'hi' }, 'forged')).status, 401);
  } finally { w.close(); }
});

test('accepting an invite adds a parent and shares Family and Parents history, never "Just me"', async () => {
  const w = await world();
  try {
    await w.invite('maple otter cocoa snowy pine robin', 'parent');
    const r = await w.call('/api/acceptInvite', { code: '  Maple otter  cocoa snowy pine robin ' }, 'token-dad');
    assert.deepEqual(r.result, { nestId: 'n1', role: 'parent' });
    const nest = w.db.rows('nests')[0];
    assert.deepEqual([nest.readers, nest.parents], [['mom', 'dad'], ['mom', 'dad']]);
    assert.ok(readersOf(w.db, 'm-fam').includes('dad') && readersOf(w.db, 'm-par').includes('dad'));
    assert.ok(!readersOf(w.db, 'm-me').includes('dad'), '"Just me" stays private');
    assert.ok(!readersOf(w.db, 'key').includes('dad'), 'key envelopes are addressed one by one');
    const again = await w.call('/api/acceptInvite', { code: 'maple otter cocoa snowy pine robin' }, 'token-eve');
    assert.deepEqual([again.status, again.error], [400, 'That invite code is not valid']);
  } finally { w.close(); }
});

test('a kid joining by invite gets Family history only', async () => {
  const w = await world();
  try {
    await w.invite('acorn cozy berry fawn lantern meadow', 'kid');
    assert.equal((await w.call('/api/acceptInvite', { code: 'acorn cozy berry fawn lantern meadow' }, 'token-kid')).result.role, 'kid');
    assert.ok(readersOf(w.db, 'm-fam').includes('kid'));
    assert.ok(!readersOf(w.db, 'm-par').includes('kid'), 'kids never get Parents-only records');
    assert.deepEqual(w.db.rows('nests')[0].parents, ['mom']);
  } finally { w.close(); }
});

test('expired invites are refused, and guessing codes is capped per day', async () => {
  const w = await world();
  try {
    await w.invite('pebble willow sparrow cinnamon maple otter', 'parent', -1);
    assert.match((await w.call('/api/acceptInvite', { code: 'pebble willow sparrow cinnamon maple otter' }, 'token-dad')).error, /expired/);
    for (let i = 0; i < 20; i++) await w.call('/api/acceptInvite', { code: 'wrong guess ' + i }, 'token-eve'); // 20 allowed a day
    assert.match((await w.call('/api/acceptInvite', { code: 'wrong guess' }, 'token-eve')).error, /Too many invite attempts/);
  } finally { w.close(); }
});

test('only parents with two-step sign-in add kids; usernames are unique; a Nest holds 4', async () => {
  const w = await world();
  try {
    assert.match((await w.call('/api/createKidLogin', { nestId: 'n1', username: 'anya.sunny' }, 'token-eve')).error, /two-step|Only a parent/);
    w.mfa.delete('mom');
    assert.match((await w.call('/api/createKidLogin', { nestId: 'n1', username: 'anya.sunny' }, 'token-mom')).error, /two-step sign-in/);
    w.mfa.add('mom');
    assert.match((await w.call('/api/createKidLogin', { nestId: 'n1', username: 'no spaces!' }, 'token-mom')).error, /Usernames are/);
    const kid = (await w.call('/api/createKidLogin', { nestId: 'n1', username: 'Anya.Sunny' }, 'token-mom')).result;
    assert.deepEqual([kid.kidId, kid.username], ['kid1', 'anya.sunny']);
    assert.match(kid.login.email, /@kids\.aura-nest\.invalid$/);
    assert.ok(kid.login.password.length >= 24);
    assert.deepEqual(w.created[0].data, { emailVerified: true }, 'kids can sign in without an email to confirm');
    assert.deepEqual(w.db.rows('dependents')[0], { kid_id: 'kid1', username: 'anya.sunny', parent_id: 'mom', nest_id: 'n1', ...pick(w.db.rows('dependents')[0]) });
    assert.ok(readersOf(w.db, 'm-fam').includes('kid1') && !readersOf(w.db, 'm-par').includes('kid1'));
    assert.match((await w.call('/api/createKidLogin', { nestId: 'n1', username: 'anya.sunny' }, 'token-mom')).error, /taken/);
    await w.call('/api/createKidLogin', { nestId: 'n1', username: 'leo.sunny' }, 'token-mom');
    await w.call('/api/createKidLogin', { nestId: 'n1', username: 'third.kid' }, 'token-mom');
    assert.match((await w.call('/api/createKidLogin', { nestId: 'n1', username: 'fourth.kid' }, 'token-mom')).error, /full/);
  } finally { w.close(); }
});

test('a parent resets a kid\'s device: new password, old device key removed', async () => {
  const w = await world();
  try {
    const kid = (await w.call('/api/createKidLogin', { nestId: 'n1', username: 'leo.sunny' }, 'token-mom')).result;
    w.db.rows('records').push(
      { id: 'kid-member', seq: 20, model: 'Member', nest_id: 'n1', owner_id: kid.kidId, readers: ['mom', kid.kidId], fields: {} },
      { id: 'kid-key', seq: 21, model: 'KeyEnvelope', nest_id: 'n1', owner_id: 'mom', readers: ['mom', kid.kidId], fields: { recipientId: kid.kidId } },
      { id: 'kid-post', seq: 22, model: 'Message', nest_id: 'n1', owner_id: kid.kidId, readers: ['mom', kid.kidId], vis: 'family', fields: {} },
    );
    assert.match((await w.call('/api/resetKidDevice', { nestId: 'n1', kidId: kid.kidId }, 'token-eve')).error, /two-step|Only a parent/);
    const r = (await w.call('/api/resetKidDevice', { nestId: 'n1', kidId: kid.kidId }, 'token-mom')).result;
    assert.equal(r.username, 'leo.sunny');
    assert.notEqual(r.login.password, kid.login.password);
    assert.deepEqual(w.resets.map(x => x[0]), [kid.kidId]);
    const left = w.db.rows('records').map(x => x.id);
    assert.ok(!left.includes('kid-member') && !left.includes('kid-key'), 'old device key and its envelopes are gone');
    assert.ok(left.includes('kid-post'), 'the kid\'s posts stay');
    assert.match((await w.call('/api/resetKidDevice', { nestId: 'n1', kidId: 'mom' }, 'token-mom')).error, /not in this Nest/);
  } finally { w.close(); }
});

test('joining as a parent needs two-step sign-in', async () => {
  const w = await world();
  try {
    await w.invite('willow sparrow cinnamon maple otter cocoa', 'parent');
    assert.match((await w.call('/api/acceptInvite', { code: 'willow sparrow cinnamon maple otter cocoa' }, 'token-gran')).error, /two-step sign-in/);
    w.mfa.add('gran');
    assert.equal((await w.call('/api/acceptInvite', { code: 'willow sparrow cinnamon maple otter cocoa' }, 'token-gran')).result.role, 'parent');
  } finally { w.close(); }
});

test('AI answers, refuses unknown modes, and rests after the daily limit', async () => {
  const w = await world();
  try {
    assert.equal((await w.call('/api/askAi', { mode: 'doodleWord', age: 7 }, 'token-mom')).result, 'kite');
    assert.equal((await w.call('/api/askAi', { mode: 'hack', text: 'x' }, 'token-mom')).error, 'Unknown AI mode');
    for (let i = 1; i < 40; i++) await w.call('/api/askAi', { mode: 'friend', text: 'hi' }, 'token-mom');
    assert.match((await w.call('/api/askAi', { mode: 'friend', text: 'hi' }, 'token-mom')).error, /resting/);
    assert.equal((await w.call('/api/askAi', { mode: 'friend', text: 'hi' }, 'token-dad')).result, 'Hello!', 'the limit is per person');
  } finally { w.close(); }
});

test('the server makes a family recap only for its parent, once everyone said yes', async () => {
  const w = await world();
  try {
    const R = '11111111-2222-3333-4444-555555555555';
    w.db.rows('nests')[0].readers = ['mom', 'dad', 'kid1'];
    w.db.rows('records').push({ id: R, seq: 30, model: 'Recap', nest_id: 'n1', owner_id: 'mom', readers: ['mom', 'dad', 'kid1'], vis: 'family', fields: {} });
    const yes = (who, answer = 'yes') => w.db.rows('records').push({ id: 'c-' + who, seq: 31, model: 'RecapConsent', nest_id: 'n1', owner_id: who, readers: ['mom', 'dad', 'kid1'], vis: 'family', fields: { recapId: R, answer, entryIds: [] } });
    const ask = (token, recapId = R) => w.call('/api/askAi', { mode: 'summary', text: 'Anya: rainbow cat', recapId }, token);
    assert.match((await ask('token-mom', null)).error, /Start a family recap/);
    yes('mom'); yes('dad');
    assert.match((await ask('token-mom')).error, /Everyone in the Nest has to say yes/);
    yes('kid1', 'no');
    assert.match((await ask('token-mom')).error, /Everyone in the Nest has to say yes/);
    w.db.rows('records').find(r => r.id === 'c-kid1').fields.answer = 'yes';
    assert.match((await ask('token-dad')).error, /Only the parent who asked/);
    assert.equal((await ask('token-mom')).result, 'Hello!');
  } finally { w.close(); }
});

test('the server keeps a time capsule key until its day, and plans meals only for parents', async () => {
  const w = await world();
  try {
    const C = '22222222-3333-4444-5555-666666666666', later = '2099-01-01';
    w.db.rows('nests')[0].readers = ['mom', 'kid1'];
    w.db.rows('records').push({ id: C, seq: 40, model: 'Capsule', nest_id: 'n1', owner_id: 'mom', readers: ['mom', 'kid1'], vis: 'family', fields: { openOn: later, forId: 'kid1' } });
    const key = 'k'.repeat(43);
    assert.match((await w.call('/api/openCapsule', { capsuleId: C }, 'token-kid1')).error, /isn’t sealed yet/);
    assert.match((await w.call('/api/sealCapsule', { capsuleId: C, key }, 'token-kid1')).error, /Only the parent who wrote/);
    assert.equal((await w.call('/api/sealCapsule', { capsuleId: C, key }, 'token-mom')).result.sealed, true);
    assert.match((await w.call('/api/sealCapsule', { capsuleId: C, key }, 'token-mom')).error, /already sealed/);
    assert.match((await w.call('/api/openCapsule', { capsuleId: C }, 'token-kid1')).error, /Sealed until 2099-01-01/);
    assert.match((await w.call('/api/openCapsule', { capsuleId: C }, 'token-dad')).error, /Capsule not found/);
    w.db.rows('capsule_keys')[0].open_on = '2020-01-01';
    assert.equal((await w.call('/api/openCapsule', { capsuleId: C }, 'token-kid1')).result.key, key);
    assert.match((await w.call('/api/askAi', { mode: 'meals', text: 'x', nestId: 'n1' }, 'token-kid1')).error, /Open your Nest first|Only parents/);
  } finally { w.close(); }
});

test('notifications: only real push services, short general messages, and only to the right people', async () => {
  const { pushHostOk, savePush, notify, MESSAGES } = await import('../server/notify.mjs');
  assert.ok(pushHostOk('https://fcm.googleapis.com/fcm/send/abc'));
  assert.ok(pushHostOk('https://web.push.apple.com/QK1'));
  assert.ok(!pushHostOk('https://evil.example/fcm.googleapis.com'));
  assert.ok(!pushHostOk('http://fcm.googleapis.com/x'));
  assert.ok(!pushHostOk('https://fcm.googleapis.com:8443/x'));
  for (const m of Object.values(MESSAGES)) assert.ok(m.body.length < 80 && !/\$\{/.test(m.body));
  const w = await world();
  try {
    w.db.rows('nests')[0].readers = ['mom', 'dad', 'kid1']; w.db.rows('nests')[0].parents = ['mom', 'dad'];
    const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
    await assert.rejects(savePush(w.db, 'kid1', { endpoint: 'https://evil.example/x', keys }), /aren’t supported/);
    await savePush(w.db, 'kid1', { endpoint: 'https://fcm.googleapis.com/fcm/send/kid', keys });
    await savePush(w.db, 'dad', { endpoint: 'https://web.push.apple.com/dad', keys });
    const sent = [], push = { send: async (sub, body) => { sent.push([sub.endpoint, JSON.parse(body).tag]); } };
    await assert.rejects(notify(w.db, push, 'mom', { nestId: 'n1', kind: 'askLocation', kidId: 'kid1' }), /Kid rules first/);
    w.db.rows('records').push({ id: 'rule1', seq: 50, model: 'KidRule', nest_id: 'n1', owner_id: 'mom', readers: ['mom', 'dad', 'kid1'], vis: 'family', fields: { kidId: 'kid1', rule: 'location' } });
    await assert.rejects(notify(w.db, push, 'kid1', { nestId: 'n1', kind: 'askLocation', kidId: 'kid1' }), /Only parents/);
    await assert.rejects(notify(w.db, push, 'mom', { nestId: 'n1', kind: 'askLocation', kidId: 'dad' }), /Pick one of your kids/);
    await assert.rejects(notify(w.db, push, 'stranger', { nestId: 'n1', kind: 'checkin' }), /Nest not found/);
    assert.deepEqual(await notify(w.db, push, 'mom', { nestId: 'n1', kind: 'askLocation', kidId: 'kid1' }), { sent: 1 });
    assert.deepEqual(sent, [['https://fcm.googleapis.com/fcm/send/kid', 'ask-location']]);
    await notify(w.db, push, 'kid1', { nestId: 'n1', kind: 'checkin' });
    assert.deepEqual(sent.at(-1), ['https://web.push.apple.com/dad', 'checkin'], 'everyone else, not the sender');
    const gone = { send: async () => { const e = new Error('gone'); e.statusCode = 410; throw e; } };
    await notify(w.db, gone, 'mom', { nestId: 'n1', kind: 'askLocation', kidId: 'kid1' });
    assert.ok(!w.db.rows('push_subscriptions').some(s => s.endpoint.endsWith('/kid')), 'a dead subscription is cleaned up');
  } finally { w.close(); }
});
