// Family recaps: made only with everyone's yes, only from the entries each member chose.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNestService } from '../src/services/nest-service.js';
import { createMemoryCloud, memoryKeystore } from '../src/services/memory-transport.js';
import * as recap from '../src/services/recap.js';

async function family() {
  const cloud = createMemoryCloud();
  const dev = who => createNestService({ transport: cloud.server(who), keystore: memoryKeystore() });
  const mom = dev('mom'), dad = dev('dad');
  await mom.createNest({ name: 'Test Nest', profile: { name: 'Mom' } });
  await dad.acceptInvite(await mom.createInvite('parent'));
  const k = await mom.createKidLogin('anya.test'); const kid = dev(k.kidId);
  await kid.openNest(k.nestId); await mom.openNest(mom.nest.id);
  for (const d of [dad, kid]) await d.openNest(mom.nest.id);
  await dad.setProfile({ name: 'Dad' }); await kid.setProfile({ name: 'Anya', age: 9 });
  for (const d of [mom, dad, kid]) await d.refresh();
  return { cloud, mom, dad, kid };
}
const entry = (d, vis, title) => d.send('Entry', { vis, kind: 'text', data: { kind: 'text', title } });

test('only a parent starts a recap, and nobody else can make it', async () => {
  const f = await family();
  await assert.rejects(recap.start(f.kid), /Only a parent/);
  await recap.start(f.mom);
  const c = await recap.current(f.dad);
  assert.equal(c.people.length, 3);
  assert.ok(!c.everyoneYes && !c.done && !c.isMine);
  await assert.rejects(recap.make(f.dad, c.recap, c.answers), /Only the parent who asked/);
  await assert.rejects(f.dad.askAi('summary', 'x', undefined, { recapId: c.recap.id }), /Only the parent who asked/);
});

test('no recap until everyone says yes; one no stops it', async () => {
  const f = await family();
  await recap.start(f.mom);
  let c = await recap.current(f.mom);
  await recap.answer(f.mom, c.recap, true, []);
  await recap.answer(f.dad, c.recap, true, []);
  c = await recap.current(f.mom);
  await assert.rejects(recap.make(f.mom, c.recap, c.answers), /Everyone in the Nest has to say yes/);
  await assert.rejects(f.mom.askAi('summary', 'x', undefined, { recapId: c.recap.id }), /Everyone in the Nest/, 'the server checks too');
  await recap.answer(f.kid, c.recap, false);
  c = await recap.current(f.mom);
  assert.ok(c.someoneNo && !c.everyoneYes);
  await assert.rejects(recap.answer(f.kid, c.recap, true), /Already answered/, 'one answer each');
  // The kid changes their mind.
  await recap.takeBack(f.kid, (await recap.current(f.kid)).mine);
  await recap.answer(f.kid, c.recap, true, []);
  c = await recap.current(f.mom);
  assert.ok(c.everyoneYes);
});

test('the AI gets only the entries each member picked, and the recap is saved encrypted', async () => {
  const f = await family();
  const picked = await entry(f.kid, 'family', 'My rainbow cat');
  await entry(f.kid, 'family', 'Not this one');
  const momPick = await entry(f.mom, 'family', 'Snow day');
  await entry(f.mom, 'me', 'Private worry');
  await entry(f.dad, 'parents', 'Gift plans');
  await recap.start(f.mom);
  let c = await recap.current(f.kid);
  assert.deepEqual((await recap.myChoices(f.kid, c.recap)).map(e => e.data.title).sort(), ['My rainbow cat', 'Not this one']);
  assert.deepEqual((await recap.myChoices(f.mom, c.recap)).map(e => e.data.title), ['Snow day'], 'only Family entries can be picked');
  await recap.answer(f.kid, c.recap, true, [picked.id, momPick.id]); // can't pick someone else's entry
  await recap.answer(f.mom, c.recap, true, [momPick.id]);
  await recap.answer(f.dad, c.recap, true, []);
  c = await recap.current(f.mom);
  assert.deepEqual(c.answers.find(a => a.author === f.kid.me.id).rec.entryIds, [picked.id]);
  assert.deepEqual(await recap.chosenText(f.mom, c.recap, c.answers), ['Anya: My rainbow cat', 'Mom: Snow day']);
  const summary = await recap.make(f.mom, c.recap, c.answers);
  assert.match(summary, /2 moments/);
  const seen = await recap.current(f.kid);
  assert.ok(seen.done);
  assert.equal(seen.recap.data.summary, summary);
  const stored = JSON.stringify([...f.cloud.tables.Recap.values()]);
  assert.ok(!stored.includes('moments'), 'the recap is end-to-end encrypted in the cloud');
});

test('kids and outsiders are held to the rules by the cloud too', async () => {
  const f = await family();
  await assert.rejects(f.kid.send('Recap', { vis: 'family', data: {} }), /Only a parent/);
  await assert.rejects(f.mom.send('Recap', { vis: 'parents', data: {} }), /Only a parent can start/);
  await assert.rejects(f.mom.send('RecapConsent', { vis: 'family', answer: 'yes', data: {} }), /Not allowed/);
});
