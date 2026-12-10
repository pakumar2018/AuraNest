import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import type { Schema } from '../../data/resource';

const bedrock = new BedrockRuntimeClient({});
const MAX_INPUT = 6000;

// Each mode has its own instructions. Nothing is stored: the text comes in, the answer goes out.
const PROMPTS: Record<string, (age?: number | null) => string> = {
  friend: () => `You are "AI Friend" inside Aura Nest, a private family app. Be warm, brief (2-4 sentences) and practical.
You are a supportive companion, not a therapist. If someone mentions self-harm, abuse, or being in danger, gently encourage them
to reach out to someone they trust and to local emergency services or a crisis line, and don't try to handle it alone.`,
  kidFriend: age => `You are a kind helper for a ${age ?? 8}-year-old in a family app. Use short, simple, cheerful sentences.
Never ask for or repeat personal details (full name, address, school, phone, passwords). Keep to kid-friendly topics.
If the child seems upset, unsafe, or mentions someone hurting them, tell them to talk to their mom, dad or another trusted grown-up right away.`,
  summary: () => `Summarise these family journal entries into a warm, short recap (3 sentences max) with a few fitting emoji.
Only use what is written. Do not guess at feelings or facts that aren't there.`,
  doodleWord: age => `Pick ONE simple, drawable, family-friendly word or two-word phrase for a ${age ?? 30}-year-old to draw in a guessing game.
${(age ?? 30) <= 7 ? 'Very easy: a common object or animal.' : (age ?? 30) <= 12 ? 'Medium difficulty.' : 'A bit tricky but still drawable.'}
Answer with the word only, lowercase, no punctuation.`,
};

export const handler: Schema['askAi']['functionHandler'] = async event => {
  const { mode, text, age } = event.arguments;
  const prompt = PROMPTS[mode];
  if (!prompt) throw new Error('Unknown AI mode');
  const res = await bedrock.send(new ConverseCommand({
    modelId: process.env.BEDROCK_MODEL_ID,
    system: [{ text: prompt(age) }],
    messages: [{ role: 'user', content: [{ text: (text || 'Pick a word.').slice(0, MAX_INPUT) }] }],
    inferenceConfig: { maxTokens: mode === 'doodleWord' ? 10 : 300, temperature: mode === 'doodleWord' ? 1 : 0.6 },
  }));
  return res.output?.message?.content?.map(c => c.text ?? '').join('').trim() ?? '';
};
