// Family recaps with everyone's yes.
//
// 1. A parent asks for a recap of the last 7 days (a Recap record, sent to the whole Nest).
// 2. Each member answers for themselves (a RecapConsent): yes, with the Family journal entries of theirs the AI may
//    read, or no. Nobody can answer for anyone else, kids included, and an answer can be taken back.
// 3. Once every member has said yes, the parent's device sends the AI only those chosen entries. The server checks
//    the answers again before it calls the AI (server/ai.mjs), and the AI keeps nothing.
// 4. The recap is saved end-to-end encrypted, for the family only.
import { starsThisWeek } from './family-tools.js';

const DAYS = 7;
const recent = (x, from) => new Date(x.createdAt) >= new Date(from);

// The recap being worked on: the newest one from the last two weeks, with everyone's answers.
export async function current(svc) {
  const recaps = (await svc.list('Recap')).filter(r => Date.now() - new Date(r.createdAt) < 14 * 864e5);
  const recap = recaps.pop();
  if (!recap) return null;
  const answers = (await svc.list('RecapConsent')).filter(a => a.rec.recapId === recap.id);
  return { recap, answers, ...status(svc, recap, answers) };
}

export function status(svc, recap, answers) {
  const by = Object.fromEntries(answers.map(a => [a.author, a]));
  const people = svc.nest.readers.map(id => ({ id, answer: by[id]?.rec.answer ?? null, count: by[id]?.rec.entryIds?.length ?? 0 }));
  return {
    people,
    mine: by[svc.me.id] ?? null,
    everyoneYes: people.every(p => p.answer === 'yes'),
    someoneNo: people.some(p => p.answer === 'no'),
    done: !!recap.data?.summary,
    isMine: recap.author === svc.me.id,
  };
}

export async function start(svc) {
  if (svc.me.role !== 'parent') throw new Error('Only a parent can start a family recap');
  const to = new Date(), from = new Date(to - DAYS * 864e5);
  return svc.send('Recap', { vis: 'family', from: from.toISOString(), to: to.toISOString(), data: { summary: null } });
}

// My Family journal entries from the recap's days: the ones I can choose from.
export async function myChoices(svc, recap) {
  return (await svc.list('Entry')).filter(e => e.author === svc.me.id && e.vis === 'family' && recent(e, recap.rec.from));
}

export async function answer(svc, recap, yes, entryIds = []) {
  const mine = new Set((await myChoices(svc, recap)).map(e => e.id));
  const chosen = yes ? entryIds.filter(id => mine.has(id)) : [];
  return svc.send('RecapConsent', { vis: 'family', recapId: recap.id, answer: yes ? 'yes' : 'no', entryIds: chosen, data: {} });
}

export const takeBack = (svc, mine) => svc.remove('RecapConsent', mine.id);
export const cancel = (svc, recap) => svc.remove('Recap', recap.id);

// The text the AI gets: only entries each member chose, written by that member, shared with the Family.
export async function chosenText(svc, recap, answers) {
  const names = Object.fromEntries(svc.nest.members.map(m => [m.id, m.profile?.name || 'Someone']));
  const entries = await svc.list('Entry');
  const lines = [];
  for (const a of answers) {
    if (a.rec.answer !== 'yes') continue;
    const ids = new Set(a.rec.entryIds || []);
    for (const e of entries) {
      if (!ids.has(e.id) || e.author !== a.author || e.vis !== 'family' || !recent(e, recap.rec.from)) continue;
      lines.push(`${names[a.author]}: ${[e.data.title, e.data.note].filter(Boolean).join(' — ')}${e.data.mood ? ' ' + e.data.mood : ''}`);
    }
  }
  // Chores and stars count too, for the members who said yes (they're on the family's chore board already).
  const stars = await starsThisWeek(svc);
  for (const a of answers) {
    const s = a.rec.answer === 'yes' && stars[a.author];
    if (s?.stars) lines.push(`${names[a.author]} earned ${s.stars} star${s.stars === 1 ? '' : 's'} for chores (${s.chores.join(', ')})`);
  }
  return lines;
}

export async function make(svc, recap, answers) {
  const s = status(svc, recap, answers);
  if (!s.isMine) throw new Error('Only the parent who asked for this recap can make it');
  if (!s.everyoneYes) throw new Error('Everyone in the Nest has to say yes first');
  const lines = await chosenText(svc, recap, answers);
  const summary = lines.length
    ? await svc.askAi('summary', lines.join('\n'), undefined, { recapId: recap.id })
    : 'Everyone said yes, but nobody picked an entry this week. Write a few and try again next week 🌱';
  await svc.edit('Recap', recap, { summary, entries: lines.length, madeAt: new Date().toISOString() });
  return summary;
}
