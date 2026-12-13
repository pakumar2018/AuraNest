// Photos and videos: locked on the phone, stored as scrambled bytes, opened only with the key in the message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNestService } from '../src/services/nest-service.js';
import { createMemoryCloud, memoryKeystore } from '../src/services/memory-transport.js';
import { saveMedia, openMedia, lockBytes, unlockBytes, LIMITS } from '../src/services/media.js';
import { createDrive } from '../src/services/drive.js';

async function two() {
  const cloud = createMemoryCloud();
  const dev = who => createNestService({ transport: cloud.server(who), keystore: memoryKeystore() });
  const mom = dev('mom'), dad = dev('dad');
  await mom.createNest({ name: 'Test Nest', profile: { name: 'Mom' } });
  await dad.acceptInvite(await mom.createInvite('parent'));
  await mom.openNest(mom.nest.id); await dad.openNest(mom.nest.id);
  return { cloud, mom, dad };
}
const photo = (n = 5000) => ({ kind: 'photo', mime: 'image/webp', bytes: Uint8Array.from({ length: n }, (_, i) => (i * 7) % 251) });

test('locking: a fresh key per file, and a wrong key fails', async () => {
  const a = await lockBytes(new TextEncoder().encode('hello')), b = await lockBytes(new TextEncoder().encode('hello'));
  assert.notEqual(a.key, b.key);
  assert.equal(new TextDecoder().decode(await unlockBytes(a.cipher, a.key, a.iv)), 'hello');
  await assert.rejects(unlockBytes(a.cipher, b.key, a.iv));
});

test('Aura cloud: the bucket only ever holds scrambled bytes, and the family opens them', async () => {
  const f = await two();
  const ref = await saveMedia(f.mom, photo());
  assert.equal(ref.store, 'aura');
  assert.match(ref.path, new RegExp(`^nests/${f.mom.nest.id}/[0-9a-f-]{36}$`));
  const stored = Buffer.from(f.cloud.media.get(ref.path).data, 'base64');
  assert.notDeepEqual(new Uint8Array(stored.subarray(0, 100)), photo().bytes.subarray(0, 100), 'scrambled');
  assert.deepEqual(await openMedia(f.dad, ref, { asUrl: false }), photo().bytes);
  await assert.rejects(f.dad.call('mediaPut', { path: ref.path, data: 'AAAA' }), /Not allowed/, 'nobody overwrites a file');
  await assert.rejects(f.dad.call('mediaDownloadUrl', { nestId: f.mom.nest.id, path: 'nests/other-nest/x' }), /can’t be opened/);
});

test('limits: too big is refused before anything is uploaded', async () => {
  const f = await two();
  await assert.rejects(saveMedia(f.mom, { kind: 'photo', mime: 'image/webp', bytes: new Uint8Array(LIMITS.photo + 1) }), /too big/);
  await assert.rejects(saveMedia(f.mom, { kind: 'doc', mime: 'x', bytes: new Uint8Array(4) }), /Only photos and videos/);
  assert.equal(f.cloud.media.size, 0);
});

test('Aura cloud full: asks first, then removes the oldest files to make room', async () => {
  const cloud = createMemoryCloud({ mediaQuota: 20_000 });
  const dev = who => createNestService({ transport: cloud.server(who), keystore: memoryKeystore() });
  const mom = dev('mom'), dad = dev('dad');
  await mom.createNest({ name: 'Test Nest', profile: { name: 'Mom' } });
  await dad.acceptInvite(await mom.createInvite('parent'));
  await mom.openNest(mom.nest.id); await dad.openNest(mom.nest.id);
  const first = await saveMedia(mom, photo(8000)), second = await saveMedia(dad, photo(8000));
  let err;
  try { await saveMedia(mom, photo(8000)); } catch (e) { err = e; }
  assert.ok(err?.full, 'a full cloud asks first');
  assert.equal(err.full.removes, 1);
  assert.equal(cloud.media.size, 2, 'nothing removed without a yes');
  const third = await saveMedia(mom, photo(8000), { purge: true });
  await assert.rejects(openMedia(dad, first, { asUrl: false }), /removed to make space/);
  assert.deepEqual(await openMedia(dad, second, { asUrl: false }), photo(8000).bytes);
  assert.deepEqual(await openMedia(dad, third, { asUrl: false }), photo(8000).bytes);
  const set = await mom.call('mediaSettings', { nestId: mom.nest.id });
  assert.deepEqual([set.store, set.canChange, set.quota], ['aura', true, 20_000]);
  assert.equal((await dad.call('mediaSettings', { nestId: mom.nest.id })).canChange, false, 'only the parent who made the Nest chooses');
  await assert.rejects(dad.call('setMediaStore', { nestId: mom.nest.id, store: 'aura' }), /parent who made the Nest/);
});

test('Google Drive files open for the family with the public key, no Google sign-in', async () => {
  const f = await two();
  const sealed = await lockBytes(photo().bytes);
  const fetchImpl = async url => { assert.match(url, /files\/file1234567\?alt=media&key=public-api-key/); return { ok: true, arrayBuffer: async () => sealed.cipher.buffer.slice(0) }; };
  const drive = createDrive({ clientId: 'cid', apiKey: 'public-api-key', fetchImpl });
  const ref = { kind: 'photo', mime: 'image/webp', store: 'drive', fileId: 'file1234567', key: sealed.key, iv: sealed.iv };
  assert.deepEqual(await openMedia(f.dad, ref, { drive, asUrl: false }), photo().bytes);
});
