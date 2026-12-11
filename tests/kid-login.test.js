// Kids' sign-in on a paired device, and approving a new device: crypto + device-side logic, no backend needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../src/crypto/nest-crypto.js';
import { createKidLogins, makePairingCode, MAX_TRIES } from '../src/services/kid-login.js';
import { memoryKeystore } from '../src/services/memory-transport.js';

function tablet(validPassword) {
  const signedIn = [];
  const kids = createKidLogins({
    keystore: memoryKeystore(),
    signIn: async login => { if (login.password !== validPassword.current) throw new Error('That email or password is not right.'); signedIn.push(login.email); },
  });
  return { kids, signedIn };
}
const code = pw => makePairingCode({ username: 'anya.sunny', nestId: 'n1', login: { email: 'kid-1@kids.aura-nest.invalid', password: pw } });

test('a paired kid signs in with username + passphrase on that device only', async () => {
  const pw = { current: 'long-random-secret' };
  const t = tablet(pw), other = tablet(pw);
  await assert.rejects(t.kids.pair(code(pw.current), 'tiger pancake'), /at least 3 words/);
  assert.deepEqual(await t.kids.pair(code(pw.current), 'purple tiger pancake'), { username: 'anya.sunny', nestId: 'n1' });
  assert.deepEqual(await t.kids.pairedKids(), ['anya.sunny']);
  assert.deepEqual(await t.kids.signIn('Anya.Sunny', 'purple tiger pancake'), { username: 'anya.sunny', nestId: 'n1' });
  await assert.rejects(other.kids.signIn('anya.sunny', 'purple tiger pancake'), /isn’t set up/, 'another device has nothing to unlock');
});

test('wrong passphrases lock the device after 5 tries', async () => {
  const pw = { current: 'long-random-secret' };
  const t = tablet(pw);
  await t.kids.pair(code(pw.current), 'purple tiger pancake');
  for (let i = 1; i < MAX_TRIES; i++) await assert.rejects(t.kids.signIn('anya.sunny', 'green tiger pancake'), /tr(y|ies) left/);
  await assert.rejects(t.kids.signIn('anya.sunny', 'green tiger pancake'), /locked/);
  await assert.rejects(t.kids.signIn('anya.sunny', 'purple tiger pancake'), /isn’t set up/);
});

test('a right passphrase resets the count, and a parent reset unpairs the old device', async () => {
  const pw = { current: 'long-random-secret' };
  const t = tablet(pw);
  await t.kids.pair(code(pw.current), 'purple tiger pancake');
  await assert.rejects(t.kids.signIn('anya.sunny', 'nope nope nope'), /4 tries left/);
  await t.kids.signIn('anya.sunny', 'purple tiger pancake');
  await assert.rejects(t.kids.signIn('anya.sunny', 'nope nope nope'), /4 tries left/);
  pw.current = 'rotated-by-parent';
  await assert.rejects(t.kids.signIn('anya.sunny', 'purple tiger pancake'), /unpaired by a parent/);
  assert.deepEqual(await t.kids.pairedKids(), []);
});

test('the stored sign-in is locked: no password in what the device keeps', async () => {
  const pw = { current: 'long-random-secret' };
  const store = memoryKeystore(); const kids = createKidLogins({ keystore: store, signIn: async () => {} });
  await kids.pair(code(pw.current), 'purple tiger pancake');
  assert.ok(!JSON.stringify(await store.get('kid-login:anya.sunny')).includes('long-random-secret'));
});

test('a device grant opens only on the device it was made for, and only as that member', async () => {
  const member = await C.createDeviceKeys(), laptop = await C.createDeviceKeys(), other = await C.createDeviceKeys();
  const grant = JSON.parse(JSON.stringify(await C.grantDevice({ nestId: 'n1', userId: 'dad', deviceId: 'd2', member, devicePublicJwk: laptop.publicJwk })));
  const key = await C.openDeviceGrant(grant, { devicePrivateKey: laptop.privateKey, memberPublicJwk: member.publicJwk });
  assert.equal(key.publicJwk.x, member.publicJwk.x);
  await assert.rejects(C.openDeviceGrant(grant, { devicePrivateKey: other.privateKey, memberPublicJwk: member.publicJwk }));
  await assert.rejects(C.openDeviceGrant({ ...grant, deviceId: 'd3' }, { devicePrivateKey: laptop.privateKey, memberPublicJwk: member.publicJwk }), undefined, 'bound to the device id');
});
