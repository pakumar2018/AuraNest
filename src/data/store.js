// Turns the encrypted Nest service into the simple lists the screens draw from.
// Demo mode: a made-up family on the in-memory backend, so every message really is encrypted, filtered by the
// "server" and decrypted on the device, just like the real app. Switching person switches device.
import { createNestService } from '../services/nest-service.js';
import { createMemoryCloud, memoryKeystore } from '../services/memory-transport.js';
import * as recaps from '../services/recap.js';
import * as tools from '../services/family-tools.js';

export const FAMILY = [], MESSAGES = [], ENTRIES = [], EVENTS = [], ANNOUNCE = { by: null, text: '', id: null, reacts: {} };
// The family recap being worked on (src/services/recap.js), and my Family entries I can pick for it.
export const RECAP = { info: null, choices: [] };
const PALETTE = ['#D94F5C', '#6FA8DC', '#8C6BB1', '#E0A03A'];
const REACTS = ['👍', '❤️', '😂'];
let services = {}, svc = null, unsubs = [], onChange = () => {};
let signals = null; // calls.js on this device: { handle(signal), fast() }

const clear = a => { a.splice(0, a.length); return a; };
const time = iso => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayLabel = iso => { const d = new Date(iso), t = new Date(); return d.toDateString() === t.toDateString() ? 'Today' : d.toLocaleDateString([], { weekday: 'short' }); };

function toMessage(x) { return { id: x.id, from: x.author, vis: x.vis, t: x.data.t || time(x.createdAt), text: x.data.text, photo: x.data.photo, media: x.data.media }; }
function toEntry(x) { return { id: x.id, by: x.author, vis: x.vis, when: x.data.when || dayLabel(x.createdAt), kind: x.rec?.kind || x.data.kind || 'text', ...x.data }; }
function toEvent(x) {
  const d = new Date(x.data.at);
  return { id: x.id, vis: x.vis, d: d.getDate(), mon: d.toLocaleString('en', { month: 'short' }).toUpperCase(), title: x.data.title, sub: x.data.sub || '', dot: x.data.dot || '#2F8F7A', count: x.data.count, at: d };
}

async function loadRecap() {
  try {
    RECAP.info = await recaps.current(svc);
    RECAP.choices = RECAP.info && !RECAP.info.mine && !RECAP.info.done ? await recaps.myChoices(svc, RECAP.info.recap) : [];
  } catch { RECAP.info = null; RECAP.choices = []; }
}
async function reload() {
  const n = svc.nest;
  clear(FAMILY).push(...n.members.map((m, i) => ({ id: m.id, role: m.role, name: m.profile?.name || 'New member', face: m.profile?.face || (m.role === 'kid' ? 'c:girl-bow' : 'c:dad-sweater'), c: m.profile?.c || PALETTE[i % 4], age: m.profile?.age, on: !!m.profile?.on, photo: m.profile?.photo || null })));
  clear(MESSAGES).push(...(await svc.list('Message')).map(toMessage));
  clear(ENTRIES).push(...(await svc.list('Entry')).map(toEntry).reverse());
  clear(EVENTS).push(...(await svc.list('Event')).map(toEvent).sort((a, b) => a.at - b.at));
  const ann = (await svc.list('Announcement')).pop();
  Object.assign(ANNOUNCE, { id: ann?.id || null, by: ann?.author || null, text: ann?.data.text || '', reacts: Object.fromEntries(REACTS.map(e => [e, []])) });
  if (ann) for (const r of await svc.list('Reaction')) if (r.rec.targetId === ann.id) applyReaction(r);
  await loadRecap();
}
function applyReaction(r) {
  const list = ANNOUNCE.reacts[r.data.emoji]; if (!list) return;
  const i = list.indexOf(r.author);
  if (r.data.on && i < 0) list.push(r.author); else if (!r.data.on && i >= 0) list.splice(i, 1);
}
function live() {
  unsubs.forEach(u => u()); unsubs = [];
  // Family tools that change from other phones: re-read them (main.js), and answer a location request at once.
  for (const m of ['LocationAsk', 'CheckIn', 'ListItem', 'ListDone', 'ChoreDone', 'Location']) unsubs.push(svc.subscribe(m, () => onChange('tools')));
  // Call signals: looked for every 3 s, every 0.7 s while a call is ringing or being set up. A ring from the last
  // minute is picked up too (for example after tapping the call notification).
  if (signals) {
    const handle = x => signals?.handle(x).catch(e => console.warn('call signal', e));
    unsubs.push(svc.subscribe('Signal', handle, { every: () => (signals?.fast() ? 700 : 3000) }));
    svc.list('Signal').then(list => list.filter(x => Date.now() - new Date(x.createdAt) < 60_000).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)).forEach(handle)).catch(() => {});
  }
  unsubs.push(svc.subscribe('Message', x => { if (!MESSAGES.some(m => m.id === x.id)) { MESSAGES.push(toMessage(x)); onChange('chat'); } }));
  unsubs.push(svc.subscribe('Entry', x => { if (!ENTRIES.some(e => e.id === x.id)) { ENTRIES.unshift(toEntry(x)); onChange('journal'); } }));
  unsubs.push(svc.subscribe('Event', x => { if (!EVENTS.some(e => e.id === x.id)) { EVENTS.push(toEvent(x)); EVENTS.sort((a, b) => a.at - b.at); onChange('board'); } }));
  unsubs.push(svc.subscribe('Announcement', x => { Object.assign(ANNOUNCE, { id: x.id, by: x.author, text: x.data.text, reacts: Object.fromEntries(REACTS.map(e => [e, []])) }); onChange('home'); }));
  for (const m of ['Recap', 'RecapConsent']) unsubs.push(svc.subscribe(m, () => loadRecap().then(() => onChange('recap'))));
  unsubs.push(svc.subscribe('Reaction', x => { if (x.rec.targetId === ANNOUNCE.id) { applyReaction(x); onChange('home'); } }));
}

export const store = {
  get me() { return svc?.me?.id; },
  get nestName() { return svc?.nest?.name; },
  get service() { return svc; },
  onChange(fn) { onChange = fn; },
  personas: () => Object.keys(services),

  // ---------- demo family ----------
  async startDemo({ couple = false } = {}) {
    const cloud = createMemoryCloud(), dev = who => createNestService({ transport: cloud.server(who), keystore: memoryKeystore() });
    if (couple) return this.startCoupleDemo(cloud, dev);
    const mom = dev('mom::mom'), dad = dev('dad::dad');
    await mom.createNest({ name: 'The Sunny Nest', profile: { name: 'Mom', face: 'c:mom-ponytail', c: '#D94F5C', on: true } });
    await dad.acceptInvite(await mom.createInvite('parent'));
    const a = await mom.createKidLogin('anya.sunny'), l = await mom.createKidLogin('leo.sunny');
    const anya = dev(a.kidId), leo = dev(l.kidId);
    await anya.openNest(a.nestId); await leo.openNest(l.nestId); await mom.openNest(mom.nest.id);
    for (const d of [dad, anya, leo]) await d.openNest(mom.nest.id);
    await dad.setProfile({ name: 'Dad', face: 'c:dad-sweater', c: '#6FA8DC' });
    await anya.setProfile({ name: 'Anya', face: 'c:girl-bow', c: '#8C6BB1', age: 9, on: true });
    await leo.setProfile({ name: 'Leo', face: 'c:boy-hoodie', c: '#E0A03A', age: 6 });
    const say = (d, vis, text, t, photo) => d.send('Message', { vis, channel: vis, data: { text, t, photo } });
    await say(dad, 'family', 'Good morning Nest! ☀️ Who wants pancakes on Saturday?', '8:02 AM');
    await say(anya, 'family', 'MEEEE 🥞🥞🥞', '8:05 AM'); await say(leo, 'family', '🥞🦖', '8:06 AM');
    await say(mom, 'family', 'Look what Anya painted at school today!', '12:40 PM', '🎨');
    await say(anya, 'family', 'It is a rainbow cat 🌈🐱', '12:43 PM');
    await say(dad, 'parents', 'Anya\'s birthday gift arrived. Hiding it in the garage 🎁🤫', '1:15 PM');
    await say(mom, 'parents', 'Perfect. Party planning tonight after bedtime?', '1:16 PM');
    const entry = (d, vis, kind, data) => d.send('Entry', { vis, kind, data: { kind, ...data } });
    const dadPark = await entry(dad, 'family', 'photo', { when: 'Sun', title: 'Sunday park day', note: 'First snow of the season! Snowman named Kevin.', thumb: '⛄', bg: 'linear-gradient(135deg,#DDEBFF,#F2E9FF)', mood: '😊' });
    await entry(dad, 'parents', 'text', { when: 'Yesterday', title: 'Planning the summer trip', note: 'Banff or Halifax? Need to book by February.', mood: '🤔' });
    await entry(leo, 'parents', 'video', { when: 'Yesterday', title: 'Dino dance', note: 'Leo\'s new dinosaur dance (for Mom & Dad only).', thumb: '🦖', bg: 'linear-gradient(135deg,#C9F2D0,#9BE3F2)', mood: '😂', len: '0:18' });
    await entry(mom, 'me', 'voice', { when: 'Today', title: 'Evening thoughts', note: 'Long day at work. The kids made me laugh at dinner.', len: '1:24', mood: '😌' });
    const anyaCat = await entry(anya, 'family', 'photo', { when: 'Today', title: 'My rainbow cat', note: 'I used 7 colours. Ms. Patel said it was the best one!', thumb: '🐱', bg: 'linear-gradient(135deg,#FFD9A8,#FFB8C6)', mood: '🤩' });
    const ev = (d, vis, at, title, sub, dot, count) => d.send('Event', { vis, data: { at, title, sub, dot, count } });
    // Dated from today, so the tour always has something coming up.
    const day = (n, h) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d.toISOString(); };
    await ev(mom, 'family', day(0, 18), 'Soccer practice', 'Anya · 6:00 PM', '#2F8F7A');
    await ev(dad, 'family', day(2, 9), 'Pancake breakfast 🥞', 'Everyone · 9:00 AM', '#F2B544');
    await ev(mom, 'family', day(3, 16), 'Dentist', 'Leo · 4:00 PM', '#6FA8DC');
    await ev(dad, 'parents', day(6, 20), 'Plan Anya\'s surprise party', 'Parents only · 8:00 PM', '#D94F5C');
    await ev(mom, 'family', day(9, 12), '🎂 Grandma\'s birthday', 'Every year · call her!', '#8C6BB1', 'in 9 days');
    await ev(mom, 'family', day(13, 19), '🎉 Family movie night', 'Everyone · 7:00 PM', '#2F8F7A', 'in 13 days');
    const ann = await dad.send('Announcement', { vis: 'family', data: { text: 'Grandparents are visiting this weekend! Rooms tidy by Friday please 🧹😄' } });
    for (const [d, emoji] of [[mom, '👍'], [anya, '👍'], [leo, '❤️']]) await d.send('Reaction', { vis: 'family', targetId: ann.id, data: { emoji, on: true } });
    // Mom asked for this week's family recap: Dad and Anya said yes, Mom and Leo haven't answered yet.
    await recaps.start(mom);
    const asked = (await recaps.current(dad)).recap;
    await recaps.answer(dad, asked, true, [dadPark.id]);
    await recaps.answer(anya, asked, true, [anyaCat.id]);
    // Family tools: a grocery list, a meal plan, check-ins, chores, two time capsules, Leo's location for parents.
    await tools.addItems(anya, 'Milk 🥛, strawberries'); await tools.addItems(dad, 'eggs, pancake mix, maple syrup');
    const eggs = (await tools.groceries(mom)).find(i => i.data.text === 'eggs'); await tools.tickItem(mom, eggs);
    await mom.send('MealPlan', { vis: 'family', data: { sample: true, made: new Date().toISOString(), shopping: [], days: [
      ['Mon', 'Veggie pasta bake'], ['Tue', 'Taco night 🌮'], ['Wed', 'Sheet-pan chicken (20 min)'], ['Thu', 'Tomato soup & grilled cheese'],
      ['Fri', 'Homemade pizza 🍕'], ['Sat', 'Pancake brunch, then stir-fry'], ['Sun', 'Roast chicken & veggies']].map(([day, meal]) => ({ day, meal })) } });
    await tools.checkIn(dad, 'Work'); await tools.checkIn(anya, 'School'); await tools.checkIn(anya, 'Home');
    await tools.addChore(mom, { title: 'Feed the cat 🐱', stars: 2, forId: anya.me.id, repeat: 'daily' });
    await tools.addChore(mom, { title: 'Tidy your room', stars: 3, repeat: 'weekly' });
    await tools.addChore(dad, { title: 'Water the plants 🪴', stars: 1, forId: leo.me.id, repeat: 'daily' });
    const [cat] = await tools.chores(anya); await tools.tickChore(anya, cat);
    const inDays = n => tools.localDay(new Date(Date.now() + n * 864e5));
    await tools.writeCapsule(mom, { forId: anya.me.id, openOn: inDays(200), title: 'For your 10th birthday 🎂',
      letter: 'Dear Anya, this is a letter from your 9-year-old summer.' });
    cloud.moveClock(-1); // so the tour can show a capsule that opens today
    await tools.writeCapsule(dad, { forId: leo.me.id, openOn: inDays(0), title: 'For Leo, open today 🦖',
      letter: 'Hi Leo! Today you learned to ride your bike all by yourself. I was SO proud. Love, Dad 🚲' }, { today: inDays(-1) });
    cloud.moveClock(0);
    await tools.setLocation(mom, leo.me.id, true);
    await tools.shareLocation(leo, { latitude: 43.6465, longitude: -79.4637, accuracy: 15 });
    services = { [mom.me.id]: mom, [dad.me.id]: dad, [anya.me.id]: anya, [leo.me.id]: leo };
    return this.use(mom.me.id);
  },

  // The couple tour: Sam and Alex, a "Just us two" Nest with no kid features.
  async startCoupleDemo(cloud, dev) {
    const sam = dev('sam::sam'), alex = dev('alex::alex');
    await sam.createNest({ name: 'Sam & Alex', kind: 'couple', profile: { name: 'Sam', face: 'c:mom-kurta', c: '#8C6BB1', on: true } });
    await alex.acceptInvite(await sam.createInvite('parent'));
    await sam.openNest(sam.nest.id); await alex.openNest(sam.nest.id);
    await alex.setProfile({ name: 'Alex', face: 'c:dad-beard', c: '#2F8F7A' });
    const say = (d, text, t) => d.send('Message', { vis: 'family', channel: 'family', data: { text, t } });
    await say(alex, 'Landed! ✈️ Coffee at the usual place tomorrow?', '7:42 AM');
    await say(sam, 'Yes please ☕ I missed you', '7:44 AM');
    await say(alex, 'Also: we\'re out of oat milk again 😅', '7:45 AM');
    const entry = (d, vis, kind, data) => d.send('Entry', { vis, kind, data: { kind, ...data } });
    const walk = await entry(sam, 'family', 'photo', { when: 'Sun', title: 'First snow walk', note: 'Hot chocolate by the lake. Best Sunday in ages.', thumb: '❄️', bg: 'linear-gradient(135deg,#DDEBFF,#F3E8FF)', mood: '🤩' });
    await entry(alex, 'family', 'text', { when: 'Yesterday', title: 'Big presentation done', note: 'It went well! Celebrating with dumplings 🥟', mood: '😌' });
    await entry(sam, 'me', 'text', { when: 'Today', title: 'Anniversary idea', note: 'Book the cabin for March. Keep it secret!', mood: '😊' });
    const day = (n, h) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d.toISOString(); };
    const ev = (d, at, title, sub, dot, count) => d.send('Event', { vis: 'family', data: { at, title, sub, dot, count } });
    await ev(sam, day(1, 19), 'Date night 🍝', 'Both of us · 7:00 PM', '#D94F5C');
    await ev(alex, day(3, 9), 'Dentist', 'Alex · 9:00 AM', '#6FA8DC');
    await ev(sam, day(20, 18), 'Our anniversary 💞', 'Every year', '#8C6BB1', 'in 20 days');
    await tools.addItems(alex, 'oat milk, coffee beans, dumplings'); await tools.addItems(sam, 'flowers 💐');
    await sam.send('MealPlan', { vis: 'family', data: { sample: true, made: new Date().toISOString(), shopping: [], days: [
      ['Mon', 'Miso salmon & rice'], ['Tue', 'Leftover salmon bowls'], ['Wed', 'Veggie curry (20 min)'], ['Thu', 'Dumpling soup 🥟'],
      ['Fri', 'Date night out 🍝'], ['Sat', 'Homemade ramen'], ['Sun', 'Roast veggies & halloumi']].map(([d, meal]) => ({ day: d, meal })) } });
    await tools.checkIn(alex, 'Work'); await tools.checkIn(sam, 'Home');
    const inDays = n => tools.localDay(new Date(Date.now() + n * 864e5));
    await tools.writeCapsule(sam, { forId: alex.me.id, openOn: inDays(20), title: 'For our anniversary 💞', letter: 'Alex, a letter for our day.' });
    await recaps.start(sam);
    const asked = (await recaps.current(alex)).recap;
    await recaps.answer(alex, asked, true, []);
    void walk;
    services = { [sam.me.id]: sam, [alex.me.id]: alex };
    return this.use(sam.me.id);
  },

  // Switch whose device we're looking at (demo), or attach a real signed-in device (live).
  async use(id) { svc = services[id]; await svc.refresh(); await reload(); live(); return svc; },
  async attach(service) { services = { [service.me.id]: service }; svc = service; await reload(); live(); },
  // Re-read everything from the cloud (after a restore).
  async reload() { await svc.refresh(); await reload(); },

  // ---------- writes (all encrypted by the service) ----------
  // Name, avatar, colour or own photo. Saved inside the member's encrypted profile, so only the Nest sees it.
  async updateProfile(patch) {
    const mine = svc.nest.members.find(m => m.id === svc.me.id);
    await svc.setProfile({ ...(mine.profile || {}), ...patch });
    await reload(); onChange('profile');
  },
  sendMessage: (vis, text, media) => svc.send('Message', { vis, channel: vis, data: media ? { text, media } : { text } }),
  saveEntry: (vis, kind, data) => svc.send('Entry', { vis, kind, data: { kind, ...data } }),
  saveEvent: (vis, data) => svc.send('Event', { vis, data }),
  announce: text => svc.send('Announcement', { vis: 'family', data: { text } }),
  // Family recaps (src/services/recap.js); each one re-reads the recap afterwards.
  refreshRecap: loadRecap,
  // main.js hands over its call engine for this device (none in the tour).
  useSignals(s) { signals = s; if (svc) live(); },
  async recap(action, entryIds = []) {
    const c = RECAP.info;
    if (action === 'start') await recaps.start(svc);
    else if (action === 'yes' || action === 'no') await recaps.answer(svc, c.recap, action === 'yes', entryIds);
    else if (action === 'takeback') await recaps.takeBack(svc, c.mine);
    else if (action === 'cancel') await recaps.cancel(svc, c.recap);
    else if (action === 'make') await recaps.make(svc, c.recap, c.answers);
    await loadRecap();
  },
  react: (emoji, on) => ANNOUNCE.id && svc.send('Reaction', { vis: 'family', targetId: ANNOUNCE.id, data: { emoji, on } }),
};
