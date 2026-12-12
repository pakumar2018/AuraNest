// Grocery list and meal plan, "Home safe", time capsules, chores and stars, kids' location.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNestService } from '../src/services/nest-service.js';
import { createMemoryCloud, memoryKeystore } from '../src/services/memory-transport.js';
import * as T from '../src/services/family-tools.js';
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
const inDays = n => T.localDay(new Date(Date.now() + n * 864e5));

test('grocery list: anyone adds, duplicates are skipped, one tick per item', async () => {
  const f = await family();
  assert.deepEqual(T.splitItems('milk, eggs\nmilk ; bread '), ['milk', 'eggs', 'bread']);
  await T.addItems(f.kid, 'Milk 🥛, eggs');
  assert.equal((await T.addItems(f.mom, 'milk, bananas')).length, 1, 'milk is already on the list');
  let list = await T.groceries(f.dad);
  assert.deepEqual(list.map(i => i.data.text), ['Milk 🥛', 'eggs', 'bananas']);
  await T.tickItem(f.dad, list[0]);
  await assert.rejects(T.tickItem(f.mom, list[0]), /Already ticked/);
  list = await T.groceries(f.mom);
  assert.equal(list.at(-1).data.text, 'Milk 🥛', 'ticked items go to the bottom');
  await assert.rejects(T.untickItem(f.mom, list.at(-1)), /Only the person who ticked/);
  await T.untickItem(f.dad, (await T.groceries(f.dad)).at(-1));
  assert.ok((await T.groceries(f.dad)).every(i => !i.done));
  await assert.rejects(T.removeItem(f.mom, list.find(i => i.data.text === 'eggs')), /Only the person who added/);
});

test('meal plan: parents only, the AI gets no event names, and the plan parses', async () => {
  const f = await family();
  const p = T.mealPrompt({ adults: 2, kidAges: [9], busyDays: ['Mon', 'Wed'], wishes: ' no   mushrooms ' });
  assert.equal(p, 'Family: 2 grown-ups, kids aged 9.\nBusy evenings: Mon, Wed.\nWishes: no mushrooms.');
  const parsed = T.parseMeals('Here you go!\n- Monday: Tacos\nTue: Soup\nWed: Pasta\nShopping: tortillas, beans, pasta\nThu: Rice bowls');
  assert.deepEqual(parsed.days.map(d => d.day), ['Mon', 'Tue', 'Wed', 'Thu']);
  assert.deepEqual(parsed.shopping, ['tortillas', 'beans', 'pasta']);
  assert.throws(() => T.parseMeals('Sorry, I cannot help'), /didn’t come out right/);
  await assert.rejects(T.planMeals(f.kid, { adults: 2 }), /Only parents/);
  await assert.rejects(f.kid.askAi('meals', 'x', undefined, { nestId: f.mom.nest.id }), /Only parents/, 'the server checks too');
  await T.planMeals(f.mom, { adults: 2, kidAges: [9] });
  await T.planMeals(f.mom, { adults: 2, kidAges: [9] });
  assert.equal((await f.dad.list('MealPlan')).length, 1, 'a new plan replaces the old one');
  assert.equal((await T.mealPlan(f.kid)).data.days.length, 7);
});

test('"Home safe": each person\'s latest check-in', async () => {
  const f = await family();
  await T.checkIn(f.kid, 'School'); await T.checkIn(f.kid); await T.checkIn(f.dad, 'Work');
  const latest = await T.recentCheckIns(f.mom);
  assert.deepEqual(latest.map(c => [c.author, c.data.place]), [[f.dad.me.id, 'Work'], [f.kid.me.id, 'Home']]);
});

test('time capsules open only on their day, and the server never has the whole key', async () => {
  const f = await family();
  await assert.rejects(T.writeCapsule(f.kid, { forId: f.kid.me.id, openOn: inDays(5), letter: 'hi' }), /Only parents/);
  await assert.rejects(T.writeCapsule(f.mom, { forId: f.kid.me.id, openOn: T.localDay(), letter: 'hi' }), /future/);
  const cap = await T.writeCapsule(f.mom, { forId: f.kid.me.id, openOn: inDays(3), title: 'For your 10th', letter: 'We love you, Anya 💛' });
  const stored = JSON.stringify([...f.cloud.tables.Capsule.values()]);
  assert.ok(!stored.includes('We love you'), 'the letter is encrypted in the cloud');
  let [c] = await T.capsules(f.kid);
  assert.equal(c.data.title, 'For your 10th');
  assert.ok(!c.ready);
  await assert.rejects(T.openCapsule(f.kid, c), /Sealed until/);
  assert.ok(!JSON.stringify(c.data).includes('We love you'), 'the family\'s keys alone don\'t open it');
  await assert.rejects(f.mom.call('sealCapsule', { capsuleId: cap.id, key: 'x'.repeat(44) }), /already sealed/);
  f.cloud.moveClock(3);
  assert.equal(await T.openCapsule(f.kid, c), 'We love you, Anya 💛');
  await assert.rejects(f.kid.call('deleteEverything', {}), /Unknown action/);
});

test('chores: parents add, kids tick once a day, stars add up and go into the recap', async () => {
  const f = await family();
  await assert.rejects(T.addChore(f.kid, { title: 'Eat cake' }), /Only parents/);
  await T.addChore(f.mom, { title: 'Feed the cat', stars: 2, forId: f.kid.me.id, repeat: 'daily' });
  await T.addChore(f.mom, { title: 'Tidy room', stars: 9, repeat: 'weekly' });
  let [cat, room] = await T.chores(f.kid);
  assert.equal(room.data.stars, 5, 'at most 5 stars');
  await assert.rejects(T.tickChore(f.dad, cat), /for someone else/);
  await T.tickChore(f.kid, cat); await T.tickChore(f.kid, room);
  await assert.rejects(T.tickChore(f.kid, cat), /Already ticked/);
  [cat] = await T.chores(f.kid);
  assert.equal(cat.doneBy.length, 1);
  assert.deepEqual(await T.starsThisWeek(f.mom), { [f.kid.me.id]: { stars: 7, chores: ['Feed the cat', 'Tidy room'] } });
  await recap.start(f.mom);
  const r = (await recap.current(f.mom)).recap;
  for (const d of [f.mom, f.dad]) await recap.answer(d, r, true, []);
  await recap.answer(f.kid, r, true, []);
  const c = await recap.current(f.mom);
  assert.deepEqual(await recap.chosenText(f.mom, c.recap, c.answers), ['Anya earned 7 stars for chores (Feed the cat, Tidy room)']);
  await T.untickChore(f.kid, (await T.chores(f.kid))[0]);
  assert.equal((await T.starsThisWeek(f.kid))[f.kid.me.id].stars, 5);
});

test('kids\' location: off until a parent turns it on, parents-only, latest only', async () => {
  const f = await family();
  const here = { latitude: 43.6532123, longitude: -79.3831843, accuracy: 12.4 };
  assert.equal(await T.shareLocation(f.kid, here), null, 'nothing is shared while it\'s off');
  await assert.rejects(T.setLocation(f.kid, f.kid.me.id, true), /Only parents/);
  await T.setLocation(f.mom, f.kid.me.id, true);
  assert.ok(await T.locationOn(f.kid), 'the kid can see it is on');
  await T.shareLocation(f.kid, here); await T.shareLocation(f.kid, { ...here, latitude: 43.66 });
  const seen = await T.kidLocations(f.dad);
  assert.deepEqual([seen[f.kid.me.id].data.lat, seen[f.kid.me.id].data.lng, seen[f.kid.me.id].data.accuracy], [43.66, -79.38318, 12]);
  assert.equal((await f.dad.list('Location')).length, 1, 'only the latest is kept');
  await f.kid.send('Message', { vis: 'family', channel: 'family', data: { text: 'x' } });
  const stored = [...f.cloud.tables.Location.values()][0];
  assert.deepEqual(stored.readers.sort(), [f.dad.me.id, f.kid.me.id, f.mom.me.id].sort(), 'parents and the kid only');
  await assert.rejects(f.kid.send('Location', { vis: 'family', data: {} }), /Not allowed/);
  await assert.rejects(T.setLocation(f.dad, f.kid.me.id, false), /other parent/);
  await T.setLocation(f.mom, f.kid.me.id, false);
  assert.equal(await T.shareLocation(f.kid, here), null);
  assert.match(T.mapLink({ lat: 43.66, lng: -79.38 }), /openstreetmap\.org\/\?mlat=43\.66&mlon=-79\.38/);
});
