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
  const anyaLogin = await mom.createKidLogin('anya.sunny'), leoLogin = await mom.createKidLogin('leo.sunny');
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
  await assert.rejects(f.anya.createKidLogin('sneaky'), /Only a parent/);
});

test('the server stores no readable family content', async () => {
  const f = await family();
  await f.mom.send('Event', { vis: 'family', data: { title: 'Pancake Saturday', at: '2026-12-14T09:00' } });
  const dump = JSON.stringify([...Object.values(f.cloud.tables)].map(t => [...t.values()]));
  for (const word of ['Pancake', 'Sunny Nest', 'Welcome to our Nest', 'Anya', '🦊']) assert.ok(!dump.includes(word), word + ' leaked');
});

// ---------- devices ----------
test('a new device of an existing member can open nothing until one of their devices approves it', async () => {
  const f = await family();
  await f.dad.send('Message', { vis: 'parents', channel: 'parents', data: { text: 'Gift is in the garage' } });
  await f.dad.send('Entry', { vis: 'me', kind: 'text', data: { title: 'Dad only' } });

  // Someone signs in as Dad on a new laptop (password + MFA code are not enough).
  const laptop = createNestService({ transport: f.cloud.server(f.dad.me.id), keystore: memoryKeystore(), deviceLabel: 'Laptop' });
  const n = await laptop.openNest(f.mom.nest.id);
  assert.equal(n.pending, true);
  assert.deepEqual(n.keys, {});
  await assert.rejects(laptop.list('Message'), /waiting for approval/);
  await assert.rejects(laptop.createInvite('parent'), /waiting for approval/);

  // Dad's phone sees it waiting and approves it.
  const waiting = (await f.dad.myDevices()).filter(d => !d.approved);
  assert.deepEqual(waiting.map(d => d.label), ['Laptop']);
  await f.dad.approveDevice(waiting[0].deviceId);

  await laptop.openNest(f.mom.nest.id);
  assert.equal(laptop.nest.pending, undefined);
  assert.ok((await texts(laptop)).includes('Gift is in the garage'));
  assert.deepEqual(await texts(laptop, 'Entry'), ['Dad only'], '"Just me" entries come along too');
  assert.ok((await f.dad.myDevices()).every(d => d.approved));
});

test('nobody can slip in a second member key, and approvals from anyone else are ignored', async () => {
  const f = await family();
  const dadAccount = f.cloud.server(f.dad.me.id);
  await assert.rejects(dadAccount.create('Member', { nestId: f.mom.nest.id, role: 'parent', publicJwk: { x: 'evil', y: 'evil' }, payload: {}, readers: f.mom.nest.readers }), /Already a member key/);

  const laptop = createNestService({ transport: dadAccount, keystore: memoryKeystore(), deviceLabel: 'Laptop' });
  await laptop.openNest(f.mom.nest.id);
  // Mom "approves" Dad's laptop with her own key: the laptop must not accept it.
  const d = (await f.cloud.server(f.mom.me.id).list('Device', f.mom.nest.id)).find(x => x.label === 'Laptop');
  const { grantDevice } = await import('../src/crypto/nest-crypto.js');
  const fake = await grantDevice({ nestId: f.mom.nest.id, userId: f.dad.me.id, deviceId: d.deviceId, member: f.mom.me, devicePublicJwk: d.publicJwk });
  const { nestId, ...fields } = fake;
  await f.cloud.server(f.mom.me.id).create('DeviceGrant', { nestId, ...fields, readers: [f.dad.me.id] });
  assert.equal((await laptop.openNest(f.mom.nest.id)).pending, true);
});

test('a removed device loses its approval', async () => {
  const f = await family();
  const laptop = createNestService({ transport: f.cloud.server(f.dad.me.id), keystore: memoryKeystore(), deviceLabel: 'Laptop' });
  await laptop.openNest(f.mom.nest.id);
  const id = (await f.dad.myDevices()).find(d => d.label === 'Laptop').deviceId;
  await f.dad.approveDevice(id);
  await f.dad.removeDevice(id);
  assert.deepEqual((await f.dad.myDevices()).map(d => d.label), ['This device']);
  await assert.rejects(f.dad.removeDevice((await f.dad.thisDevice()).deviceId), /using/);
});

test('a parent re-pairs a kid onto a new device', async () => {
  const f = await family();
  const leoId = f.leo.me.id;
  const fresh = await f.mom.resetKidDevice(leoId);
  assert.equal(fresh.username, 'leo.sunny');
  // The new tablet becomes Leo's device, gets the Family key from a parent, and reads Family posts.
  const tablet = createNestService({ transport: f.cloud.server(leoId), keystore: memoryKeystore() });
  assert.equal((await tablet.openNest(f.mom.nest.id)).pending, undefined);
  await f.mom.openNest(f.mom.nest.id);
  await tablet.openNest(f.mom.nest.id);
  assert.deepEqual(await texts(tablet), ['Welcome to our Nest!']);
  await assert.rejects(f.anya.resetKidDevice(leoId), /Only a parent|waiting/);
});

test('parents see their kids and whether each device is set up', async () => {
  const f = await family();
  await f.mom.refresh();
  const before = await f.mom.kids();
  assert.deepEqual(before.map(k => [k.username, k.paired, k.name]), [['anya.sunny', true, 'Anya'], ['leo.sunny', true, 'Leo']]);
  assert.deepEqual(await f.anya.kids(), [], 'kids get no list');
  const count = await f.mom.memberCount();
  await f.mom.resetKidDevice(f.leo.me.id);
  assert.equal(await f.mom.memberCount(), count - 1);
  assert.deepEqual((await f.dad.kids()).map(k => [k.username, k.paired]), [['anya.sunny', true], ['leo.sunny', false]]);
});

test('kid usernames are checked and unique', async () => {
  const f = await family();
  await assert.rejects(f.dad.createKidLogin('Anya.Sunny'), /taken/);
  await assert.rejects(f.dad.createKidLogin('a'), /Usernames are/);
});
