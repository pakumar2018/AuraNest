import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../src/crypto/nest-crypto.js';

// A Nest with two parents and two kids, set up the way the app does it.
async function makeNest() {
  const people = [['mom', 'parent'], ['dad', 'parent'], ['anya', 'kid'], ['leo', 'kid']];
  const devs = {};
  for (const [id, role] of people) devs[id] = { id, role, ...(await C.createDeviceKeys()) };
  const members = Object.values(devs).map(({ id, role, publicJwk }) => ({ id, role, publicJwk }));
  const created = await C.createNestKeys(); // made on Mom's phone
  const nestFor = {};
  for (const m of Object.values(devs)) {
    const keys = {};
    for (const name of m.role === 'parent' ? ['family', 'parents'] : ['family']) {
      const env = await C.wrapNestKey({ nestId: 'n1', name, key: created[name], sender: devs.mom, recipient: m });
      keys[name] = await C.unwrapNestKey(JSON.parse(JSON.stringify(env)), m, devs.mom.publicJwk); // through "the server"
    }
    nestFor[m.id] = { id: 'n1', members, keys };
  }
  return { devs, nestFor, created };
}
const roundTrip = x => JSON.parse(JSON.stringify(x));
const read = (item, who, s) => C.decryptItem(roundTrip(item), { nest: s.nestFor[who], me: s.devs[who] });

test('family items: everyone can read', async () => {
  const s = await makeNest();
  const item = await C.encryptItem({ id: 'm1', nest: s.nestFor.dad, me: s.devs.dad, vis: 'family', data: { text: 'Pancakes Saturday?' } });
  for (const who of ['mom', 'dad', 'anya', 'leo']) assert.equal((await read(item, who, s)).text, 'Pancakes Saturday?');
  assert.ok(!JSON.stringify(item).includes('Pancakes'), 'server never sees the text');
});

test('parents-only from a parent: kids cannot read it', async () => {
  const s = await makeNest();
  const item = await C.encryptItem({ id: 'm2', nest: s.nestFor.dad, me: s.devs.dad, vis: 'parents', data: { text: 'gift is in the garage' } });
  assert.equal((await read(item, 'mom', s)).text, 'gift is in the garage');
  await assert.rejects(read(item, 'anya', s));
  await assert.rejects(read(item, 'leo', s));
});

test('kids never receive the Parents key', async () => {
  const s = await makeNest();
  await assert.rejects(C.wrapNestKey({ nestId: 'n1', name: 'parents', key: s.created.parents, sender: s.devs.mom, recipient: s.devs.anya }));
  assert.equal(s.nestFor.anya.keys.parents, undefined);
});

test('a kid\'s parents-only entry: both parents and the kid can read it, the sibling cannot', async () => {
  const s = await makeNest();
  const item = await C.encryptItem({ id: 'e1', nest: s.nestFor.leo, me: s.devs.leo, vis: 'parents', data: { title: 'Dino dance' } });
  for (const who of ['mom', 'dad', 'leo']) assert.equal((await read(item, who, s)).title, 'Dino dance');
  await assert.rejects(read(item, 'anya', s));
});

test('kids have no "just me" option', async () => {
  const s = await makeNest();
  await assert.rejects(C.encryptItem({ id: 'e2', nest: s.nestFor.anya, me: s.devs.anya, vis: 'me', data: {} }));
});

test('"just me" from a parent: only the author', async () => {
  const s = await makeNest();
  const item = await C.encryptItem({ id: 'e3', nest: s.nestFor.mom, me: s.devs.mom, vis: 'me', data: { note: 'evening thoughts' } });
  assert.equal((await read(item, 'mom', s)).note, 'evening thoughts');
  for (const who of ['dad', 'anya', 'leo']) await assert.rejects(read(item, who, s));
});

test('the server cannot change who an item is for, its id, or its author', async () => {
  const s = await makeNest();
  const item = await C.encryptItem({ id: 'm3', nest: s.nestFor.dad, me: s.devs.dad, vis: 'parents', data: { text: 'secret' } });
  await assert.rejects(read({ ...item, vis: 'family' }, 'mom', s));
  await assert.rejects(read({ ...item, id: 'other' }, 'mom', s));
  await assert.rejects(read({ ...item, author: 'mom' }, 'mom', s));
  const flipped = roundTrip(item); flipped.ct = flipped.ct.slice(0, 10) + (flipped.ct[10] === 'A' ? 'B' : 'A') + flipped.ct.slice(11);
  await assert.rejects(read(flipped, 'mom', s));
});

test('photos and videos (binary) round-trip', async () => {
  const s = await makeNest();
  const bytes = new Uint8Array(50_000).map((_, i) => i % 251);
  const item = await C.encryptItem({ id: 'p1', nest: s.nestFor.mom, me: s.devs.mom, vis: 'family', data: bytes });
  assert.deepEqual(await read(item, 'leo', s), bytes);
});

test('safety code matches on both phones and differs for another pair', async () => {
  const s = await makeNest();
  const a = await C.safetyCode(s.devs.mom.publicJwk, s.devs.dad.publicJwk);
  assert.equal(a, await C.safetyCode(s.devs.dad.publicJwk, s.devs.mom.publicJwk));
  assert.match(a, /^\d{5}( \d{5}){5}$/);
  assert.notEqual(a, await C.safetyCode(s.devs.mom.publicJwk, s.devs.anya.publicJwk));
});

test('device key backup restores with the right passphrase only', async () => {
  const s = await makeNest();
  const backup = await C.backupDeviceKey(s.devs.dad.privateKey, 'snowman kevin 2026');
  await assert.rejects(C.restoreDeviceKey(roundTrip(backup), 'wrong passphrase!'));
  const restored = await C.restoreDeviceKey(roundTrip(backup), 'snowman kevin 2026');
  assert.deepEqual(restored.publicJwk, s.devs.dad.publicJwk);
  // The restored key can read Dad's "parents" items written by a kid.
  const item = await C.encryptItem({ id: 'e9', nest: s.nestFor.anya, me: s.devs.anya, vis: 'parents', data: { t: 'hi' } });
  assert.equal((await C.decryptItem(item, { nest: s.nestFor.dad, me: { ...s.devs.dad, privateKey: restored.privateKey } })).t, 'hi');
  await assert.rejects(C.backupDeviceKey(s.devs.dad.privateKey, 'short'));
});
