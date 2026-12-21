// Aura Nest's avatars: anime-style character portraits (no animal faces).
// A member's choice is stored in their profile as "c:<name>". Profiles saved before the animal faces were
// removed still hold an emoji key (🦊, 🐻, ...); those now show a default character instead.

// Anime-style characters: portraits made for Aura Nest by the project's author (Google Gemini), in public/characters.
// Stored in a profile as "c:<name>", next to the animal emoji keys.
export const CHARACTERS = {
  'girl-bow': 'Girl with a bow', 'boy-hoodie': 'Boy in a hoodie', 'girl-puffs': 'Girl with curly puffs', 'boy-glasses': 'Boy with glasses',
  'teen-girl': 'Teen girl', 'mom-ponytail': 'Mom with a ponytail', 'mom-kurta': 'Mom in a kurta', 'mom-hijab': 'Mom in a hijab',
  'dad-sweater': 'Dad in a sweater', 'dad-beard': 'Dad with a beard', 'grandma': 'Grandma', 'grandpa': 'Grandpa',
};
export const CHARACTER_KEYS = Object.keys(CHARACTERS).map(k => `c:${k}`);
// The default character for anyone without a valid one (older animal profiles, missing profiles).
export const defaultFace = role => role === 'kid' ? 'c:girl-bow' : 'c:mom-ponytail';
const valid = key => key?.startsWith('c:') && CHARACTERS[key.slice(2)] ? key : null;

export const animalName = (key, role) => CHARACTERS[(valid(key) ?? defaultFace(role)).slice(2)];

// The portrait for a member's face key (role picks the default when the key is not a character).
export function animal(key, role) {
  const k = (valid(key) ?? defaultFace(role)).slice(2);
  return `<img class="char" src="/characters/${k}.webp" alt="${CHARACTERS[k]}" width="256" height="256" loading="lazy" decoding="async">`;
}
