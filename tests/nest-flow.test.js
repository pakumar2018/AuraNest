// The whole family flow, run against the in-memory backend that applies the same rules as the real server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNestService } from '../src/services/nest-service.js';
import { createMemoryCloud, memoryKeystore } from '../src/services/memory-transport.js';

const device = (cloud, who) => createNestService({ transport: cloud.server(who), keystore: memoryKeystore() });

async function family() {
  const cloud = createMemoryCloud();
  const mom = device(cloud, 'mom::mom');
  await mom.createNest({ name: 'The Sunny Nest', profile: { name: 'Mom', face: '🦊' } });
  // Mom posts before anyone else joins: later members should still see Family posts.
  await mom.send('Message', { vis: 'family', channel: 'family', data: { text: 'Welcome to our Nest!' } });

  const code = await mom.createInvite('parent');
  const dad = device(cloud, 'dad::dad');
  await dad.acceptInvite(code);
  const anyaLogin = await mom.createKidLogin(), leoLogin = await mom.createKidLogin();
  const anya = device(cloud, anyaLogin.kidId), leo = device(cloud, leoLogin.kidId);
  await anya.openNest(anyaLogin.nestId); await leo.openNest(leoLogin.nestId);

  // Mom's phone hands out the keys to the new members, then everyone reloads.
  await mom.openNest(mom.nest.id);
  for (const d of [dad, anya, leo]) await d.openNest(mom.nest.id);
  await dad.setProfile({ name: 'Dad', face: '🐻' }); await anya.setProfile({ name: 'Anya', face: '🐰', age: 9 }); await leo.setProfile({ name: 'Leo', face: '🐯', age: 6 });
  return { cloud, mom, dad, anya, leo, code };
}
const texts = async (d, model = 'Message') => (await d.list(model)).map(x => x.data.text ?? x.data.title);

test('a Nest with two parents and two kids gets the right keys', async () => {
  const f = await family();
  assert.equal(f.mom.nest.name, 'The Sunny Nest');
  assert.equal(f.dad.me.role, 'parent'); assert.equal(f.anya.me.role, 'kid');
  assert.ok(f.dad.nest.keys.family && f.dad.nest.keys.parents);
  assert.ok(f.anya.nest.keys.family); assert.equal(f.anya.nest.keys.parents, undefined);
  await f.mom.refresh();
  assert.deepEqual(f.mom.nest.members.map(m => m.profile?.name).sort(), ['Anya', 'Dad', 'Leo', 'Mom']);
});

test('late joiners can read earlier Family posts', async () => {
  const f = await family();
  for (const d of [f.dad, f.anya, f.leo]) assert.deepEqual(await texts(d), ['Welcome to our Nest!']);
});

test('parents-only chat never reaches the kids, not even encrypted', async () => {
  const f = await family();
  await f.dad.send('Message', { vis: 'parents', channel: 'parents', data: { text: 'Gift is in the garage' } });
  assert.ok((await texts(f.mom)).includes('Gift is in the garage'));
  assert.ok(!(await texts(f.anya)).includes('Gift is in the garage'));
  const raw = await f.cloud.server(f.anya.me.id).list('Message', f.mom.nest.id);
  assert.ok(raw.every(r => r.vis !== 'parents'), 'server does not send it to kids');
});

test('a kid\'s Parents-only journal: both parents can read it, the sibling cannot', async () => {
  const f = await family();
  await f.leo.send('Entry', { vis: 'parents', kind: 'video', data: { title: 'Dino dance' } });
  assert.deepEqual(await texts(f.mom, 'Entry'), ['Dino dance']);
  assert.deepEqual(await texts(f.dad, 'Entry'), ['Dino dance']);
  assert.deepEqual(await texts(f.leo, 'Entry'), ['Dino dance']);
  assert.deepEqual(await texts(f.anya, 'Entry'), []);
  await assert.rejects(f.anya.send('Entry', { vis: 'me', kind: 'text', data: { title: 'secret' } }), /Kids share/);
});

test('"Just me" stays with its author', async () => {
  const f = await family();
  await f.mom.send('Entry', { vis: 'me', kind: 'voice', data: { title: 'Evening thoughts' } });
  assert.deepEqual(await texts(f.mom, 'Entry'), ['Evening thoughts']);
  for (const d of [f.dad, f.anya, f.leo]) assert.deepEqual(await texts(d, 'Entry'), []);
});

test('new messages arrive live, already decrypted', async () => {
  const f = await family();
  const got = new Promise(res => f.anya.subscribe('Message', res));
  await f.leo.send('Message', { vis: 'family', channel: 'family', data: { text: '🥞🦖' } });
  assert.equal((await got).data.text, '🥞🦖');
});

test('invites are single-use, kids cannot invite, and a Nest holds 4', async () => {
  const f = await family();
  const stranger = device(f.cloud, 'eve::eve');
  await assert.rejects(stranger.acceptInvite(f.code), /not valid/);
  await assert.rejects(f.anya.createInvite('parent'), /Only parents/);
  await assert.rejects(f.mom.createInvite('parent'), /full/);
  await assert.rejects(f.anya.createKidLogin(), /Only a parent/);
});

test('the server stores no readable family content', async () => {
  const f = await family();
  await f.mom.send('Event', { vis: 'family', data: { title: 'Pancake Saturday', at: '2026-12-14T09:00' } });
  const dump = JSON.stringify([...Object.values(f.cloud.tables)].map(t => [...t.values()]));
  for (const word of ['Pancake', 'Sunny Nest', 'Welcome to our Nest', 'Anya', '🦊']) assert.ok(!dump.includes(word), word + ' leaked');
});
