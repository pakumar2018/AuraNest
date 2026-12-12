// AI Friend, journal summaries and Doodle & Guess words, through the Amazon Bedrock integration.
// AI is opt-in and only ever sees the text a member chooses to send it. Family chats never come here, and
// nothing is stored: the text comes in, the answer goes out.
import { spendOne, UserError } from './nest-admin.mjs';

const MAX_INPUT = 2000, MAX_RECAP_INPUT = 6000; // characters

export const PROMPTS = {
  friend: () => `You are "AI Friend" inside Aura Nest, a private family app. Be warm, brief (2-4 sentences) and practical.
You are a supportive companion, not a therapist. If someone mentions self-harm, abuse, or being in danger, gently encourage them
to reach out to someone they trust and to local emergency services or a crisis line, and don't try to handle it alone.`,
  kidFriend: age => `You are a kind helper for a ${age ?? 8}-year-old in a family app. Use short, simple, cheerful sentences.
Never ask for or repeat personal details (full name, address, school, phone, passwords). Keep to kid-friendly topics.
If the child seems upset, unsafe, or mentions someone hurting them, tell them to talk to their mom, dad or another trusted grown-up right away.`,
  summary: () => `Summarise these family journal entries into a warm, short weekly recap for the whole family, kids included
(4 sentences max) with a few fitting emoji. Mention each person who wrote something by name. Only use what is written.
Do not guess at feelings or facts that aren't there, and leave out anything that sounds private or worrying.`,
  doodleWord: age => `Pick ONE simple, drawable, family-friendly word or two-word phrase for a ${age ?? 30}-year-old to draw in a guessing game.
${(age ?? 30) <= 7 ? 'Very easy: a common object or animal.' : (age ?? 30) <= 12 ? 'Medium difficulty.' : 'A bit tricky but still drawable.'}
Answer with the word only, lowercase, no punctuation.`,
};

// generate({ instructions, prompt, maxOutputTokens, temperature }) -> text. Injected so tests need no AWS.
export async function askAi(db, generate, caller, { mode, text, age, recapId }) {
  const prompt = PROMPTS[mode];
  if (!prompt) throw new UserError('Unknown AI mode');
  if (mode === 'summary') await checkEveryoneSaidYes(db, caller, recapId);
  const years = Number.isInteger(age) && age > 0 && age < 120 ? age : undefined;
  await spendOne(db, caller, 'ai', 'AI Friend is resting for today. Try again tomorrow 🌙');
  const answer = await generate({
    instructions: prompt(years),
    prompt: String(text || 'Pick a word.').slice(0, mode === 'summary' ? MAX_RECAP_INPUT : MAX_INPUT),
    maxOutputTokens: mode === 'doodleWord' ? 10 : mode === 'summary' ? 200 : 250,
    temperature: mode === 'doodleWord' ? 1 : 0.6,
  });
  return answer.trim();
}

// A family recap is made only for the parent who asked for it, and only once every member of the Nest has said
// yes to it. The entries themselves stay encrypted in the database; the parent's device sends the AI the text of
// the entries each member chose, and nothing is stored here.
const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
export async function checkEveryoneSaidYes(db, caller, recapId) {
  if (typeof recapId !== 'string' || !/^[0-9a-f-]{36}$/i.test(recapId)) throw new UserError('Start a family recap first');
  const recap = ok(await db.from('records').select('id, nest_id, owner_id').eq('id', recapId).eq('model', 'Recap').maybeSingle());
  if (!recap || recap.owner_id !== caller) throw new UserError('Only the parent who asked for this recap can make it');
  const nest = ok(await db.from('nests').select('readers').eq('id', recap.nest_id).maybeSingle());
  const answers = ok(await db.from('records').select('owner_id, fields').eq('model', 'RecapConsent').eq('nest_id', recap.nest_id).eq('fields->>recapId', recapId));
  const yes = new Set(answers.filter(a => a.fields?.answer === 'yes').map(a => a.owner_id));
  if (!nest || !nest.readers.every(id => yes.has(id))) throw new UserError('Everyone in the Nest has to say yes first');
}
