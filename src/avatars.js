// Aura Nest's animal avatars: 16 original chibi-style faces drawn as SVG, so they look the same on every
// phone and computer (emoji look different on each). A member's choice is still stored as the emoji key
// (🦊, 🐻, ...), so existing profiles keep their animal.

const INK = '#3B2A35';            // soft dark outline
const S = `stroke="${INK}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"`;

// ---------- shared parts ----------
// Big anime eyes: dark, a little colour at the bottom, two sparkles.
const eye = (x, y, iris = '#5B4A8B', r = 1) => `
  <ellipse cx="${x}" cy="${y}" rx="${6 * r}" ry="${7.6 * r}" fill="#2B2033"/>
  <ellipse cx="${x}" cy="${y + 3.2 * r}" rx="${4.6 * r}" ry="${3.6 * r}" fill="${iris}" opacity=".85"/>
  <circle cx="${x - 2.2 * r}" cy="${y - 2.8 * r}" r="${2.5 * r}" fill="#fff"/>
  <circle cx="${x + 2.4 * r}" cy="${y + 2.6 * r}" r="${1.1 * r}" fill="#fff"/>`;
const eyes = (y = 57, iris, gap = 13, r = 1) => eye(50 - gap, y, iris, r) + eye(50 + gap, y, iris, r);
const blush = (y = 66, gap = 21, c = '#FF8FA3') =>
  `<ellipse cx="${50 - gap}" cy="${y}" rx="5.5" ry="3.2" fill="${c}" opacity=".6"/><ellipse cx="${50 + gap}" cy="${y}" rx="5.5" ry="3.2" fill="${c}" opacity=".6"/>`;
const catMouth = (y = 68) => `<path d="M44.5 ${y} q2.75 3.2 5.5 0 q2.75 3.2 5.5 0" fill="none" ${S} stroke-width="2"/>`;
const smile = (y = 68, w = 6) => `<path d="M${50 - w} ${y} q${w} ${w * 0.9} ${w * 2} 0" fill="none" ${S} stroke-width="2"/>`;
const nose = (y = 63, c = INK, w = 3.4) => `<ellipse cx="50" cy="${y}" rx="${w}" ry="${w * 0.72}" fill="${c}"/>`;
const head = (fill, cy = 57, rx = 33, ry = 31) => `<ellipse cx="50" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" ${S}/>`;
const roundEars = (fill, inner, y = 30, gap = 25, r = 10) =>
  `<circle cx="${50 - gap}" cy="${y}" r="${r}" fill="${fill}" ${S}/><circle cx="${50 + gap}" cy="${y}" r="${r}" fill="${fill}" ${S}/>` +
  (inner ? `<circle cx="${50 - gap}" cy="${y + 1}" r="${r * 0.55}" fill="${inner}"/><circle cx="${50 + gap}" cy="${y + 1}" r="${r * 0.55}" fill="${inner}"/>` : '');
const pointyEars = (fill, inner, tip) => `
  <path d="M22 44 L24 14 L44 31 Z" fill="${fill}" ${S}/><path d="M78 44 L76 14 L56 31 Z" fill="${fill}" ${S}/>
  ${inner ? `<path d="M26 38 L27 21 L38 31 Z" fill="${inner}"/><path d="M74 38 L73 21 L62 31 Z" fill="${inner}"/>` : ''}
  ${tip ? `<path d="M24 14 L22.6 24 L31 21.5 Z" fill="${tip}"/><path d="M76 14 L77.4 24 L69 21.5 Z" fill="${tip}"/>` : ''}`;
const muzzle = (fill, cy = 67, rx = 13, ry = 9) => `<ellipse cx="50" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}"/>`;
const whiskers = y => `<g stroke="${INK}" stroke-width="1.4" stroke-linecap="round" opacity=".55">
  <path d="M20 ${y - 2} l-8 -2"/><path d="M20 ${y + 2} l-8 2"/><path d="M80 ${y - 2} l8 -2"/><path d="M80 ${y + 2} l8 2"/></g>`;

// ---------- the 16 animals ----------
const ANIMALS = {
  '🦊': ['Fox', () => pointyEars('#F28C38', '#FFE3C7', INK) + head('#F28C38') +
    `<path d="M24 62 Q36 58 50 66 Q64 58 76 62 Q72 84 50 88 Q28 84 24 62 Z" fill="#FFF4EA"/>` +
    eyes(55, '#C2601F') + blush(66) + nose(65) + catMouth(69)],
  '🐻': ['Bear', () => roundEars('#A8714A', '#E8C29B') + head('#A8714A') + muzzle('#E8C29B', 68, 14, 10) +
    eyes(55, '#6B3F22') + blush(64, 23) + nose(64, INK, 4) + smile(70, 4)],
  '🐰': ['Bunny', () =>
    `<ellipse cx="36" cy="20" rx="8.5" ry="20" fill="#FFF8F4" ${S} transform="rotate(-10 36 20)"/>
     <ellipse cx="64" cy="20" rx="8.5" ry="20" fill="#FFF8F4" ${S} transform="rotate(10 64 20)"/>
     <ellipse cx="36" cy="22" rx="4" ry="13" fill="#FFB8C6" transform="rotate(-10 36 22)"/>
     <ellipse cx="64" cy="22" rx="4" ry="13" fill="#FFB8C6" transform="rotate(10 64 22)"/>` +
    head('#FFF8F4', 60) + eyes(58, '#D9607A') + blush(68, 21) + nose(65, '#FF8FA3', 3) + catMouth(69)],
  '🐯': ['Tiger', () => roundEars('#F6A23A', '#FFE3C7', 30, 25, 9.5) + head('#F6A23A') +
    `<g fill="${INK}"><path d="M44 27 L50 37 L56 27 Z"/><path d="M38 29 l3 8 l2 -9 Z"/><path d="M62 29 l-3 8 l-2 -9 Z"/>
     <path d="M17 52 l10 3 l-10 3 Z"/><path d="M83 52 l-10 3 l10 3 Z"/><path d="M18 62 l9 1 l-8 4 Z"/><path d="M82 62 l-9 1 l8 4 Z"/></g>` +
    muzzle('#FFF4EA', 68, 14, 10) + eyes(54, '#B9741A') + blush(64, 22) + nose(64, '#E06A7A') + catMouth(68)],
  '🐼': ['Panda', () => roundEars('#2E2A33', null, 29, 25, 10) + head('#FFFFFF') +
    `<ellipse cx="37" cy="56" rx="9" ry="11" fill="#2E2A33" transform="rotate(20 37 56)"/>
     <ellipse cx="63" cy="56" rx="9" ry="11" fill="#2E2A33" transform="rotate(-20 63 56)"/>` +
    `<circle cx="37" cy="56" r="4.6" fill="#fff"/><circle cx="63" cy="56" r="4.6" fill="#fff"/>
     <circle cx="37.6" cy="56.6" r="3.2" fill="#2B2033"/><circle cx="62.4" cy="56.6" r="3.2" fill="#2B2033"/>
     <circle cx="36.4" cy="55" r="1.2" fill="#fff"/><circle cx="61.2" cy="55" r="1.2" fill="#fff"/>` +
    blush(68, 22) + nose(66, '#2E2A33', 3.4) + catMouth(70)],
  '🐨': ['Koala', () =>
    `<circle cx="22" cy="40" r="15" fill="#A9B3BD" ${S}/><circle cx="78" cy="40" r="15" fill="#A9B3BD" ${S}/>
     <circle cx="22" cy="41" r="9" fill="#F2E6EC"/><circle cx="78" cy="41" r="9" fill="#F2E6EC"/>` +
    head('#A9B3BD', 59, 30, 28) + eyes(56, '#4F5B70', 12, 0.9) + blush(66, 20) +
    `<ellipse cx="50" cy="65" rx="6.5" ry="8" fill="#3E3A48"/><ellipse cx="48" cy="62" rx="1.8" ry="2.4" fill="#fff" opacity=".5"/>` + smile(75, 3)],
  '🦉': ['Owl', () =>
    `<path d="M22 36 L19 16 L36 28 Z" fill="#9B6B43" ${S}/><path d="M78 36 L81 16 L64 28 Z" fill="#9B6B43" ${S}/>` +
    head('#9B6B43', 58) +
    `<circle cx="37" cy="54" r="12" fill="#FFF1DC"/><circle cx="63" cy="54" r="12" fill="#FFF1DC"/>` +
    eyes(54, '#E0A12A', 13, 0.95) +
    `<path d="M45.5 63 L54.5 63 L50 71 Z" fill="#F5A623" ${S} stroke-width="1.8"/>` +
    `<path d="M36 78 q4 -3 8 0 M46 80 q4 -3 8 0 M56 78 q4 -3 8 0" fill="none" stroke="#7A5232" stroke-width="1.8" stroke-linecap="round"/>` + blush(66, 25)],
  '🐧': ['Penguin', () => head('#2F3B52', 56, 32, 32) +
    `<path d="M50 36 C40 28 22 34 24 54 C25 72 38 84 50 84 C62 84 75 72 76 54 C78 34 60 28 50 36 Z" fill="#FFFFFF"/>` +
    eyes(56, '#3D6FB6', 12, 0.95) + blush(66, 19) +
    `<path d="M44 64 Q50 61 56 64 Q50 71 44 64 Z" fill="#F5A623" ${S} stroke-width="1.8"/>`],
  '🦄': ['Unicorn', () => pointyEars('#FFF8FC', '#FFC8DD') +
    `<path d="M50 4 L44 30 L56 30 Z" fill="#FFD66B" ${S}/><path d="M47 24 L54 20 M46 17 L52.5 13" stroke="${INK}" stroke-width="1.5" stroke-linecap="round"/>` +
    head('#FFF8FC') +
    `<path d="M28 34 Q32 22 44 28 Q48 22 56 28 Q64 20 72 32 Q66 34 62 40 Q56 34 50 40 Q44 34 38 41 Q34 36 28 34 Z" fill="#C9A7FF" ${S} stroke-width="2"/>
     <path d="M36 33 Q42 29 46 33 M54 33 Q60 28 66 33" fill="none" stroke="#FF9EC8" stroke-width="3" stroke-linecap="round"/>` +
    eyes(57, '#B06BE0') + blush(67) + catMouth(70)],
  '🐶': ['Puppy', () => head('#E2AE72') +
    `<path d="M24 32 C10 34 8 58 16 66 C22 68 28 56 30 44 Z" fill="#8E5A34" ${S}/>
     <path d="M76 32 C90 34 92 58 84 66 C78 68 72 56 70 44 Z" fill="#8E5A34" ${S}/>` +
    `<ellipse cx="62" cy="48" rx="9" ry="8" fill="#C98F55" opacity=".7"/>` +
    muzzle('#FFF4EA', 68, 14, 10) + eyes(55, '#7A4A22') + blush(65, 23) + nose(64, INK, 4.2) +
    `<path d="M47 71 q3 7 6 0 Z" fill="#FF7F93" ${S} stroke-width="1.6"/>` + smile(69, 4)],
  '🐱': ['Kitty', () => pointyEars('#C9CED8', '#FFC8D6') + head('#C9CED8') +
    `<g fill="#9EA5B3"><path d="M44 28 l6 8 l6 -8 Z"/><path d="M17 52 l8 2 l-8 3 Z"/><path d="M83 52 l-8 2 l8 3 Z"/></g>` +
    eyes(56, '#4FAE7F') + blush(66) + nose(63, '#FF8FA3', 2.8) + catMouth(66.5) + whiskers(63)],
  '🐸': ['Frog', () =>
    `<circle cx="32" cy="34" r="13" fill="#7CCB6B" ${S}/><circle cx="68" cy="34" r="13" fill="#7CCB6B" ${S}/>` +
    head('#7CCB6B', 60, 35, 28) +
    `<circle cx="32" cy="34" r="9" fill="#fff"/><circle cx="68" cy="34" r="9" fill="#fff"/>` +
    eye(32, 35, '#2F6B3A', 0.85) + eye(68, 35, '#2F6B3A', 0.85) +
    `<path d="M30 64 Q50 80 70 64" fill="none" ${S}/><path d="M38 68 Q50 76 62 68 Q50 72 38 68 Z" fill="#FF8FA3"/>` +
    blush(60, 24) + `<circle cx="45" cy="56" r="1.3" fill="${INK}"/><circle cx="55" cy="56" r="1.3" fill="${INK}"/>`],
  '🦁': ['Lion', () =>
    `<g fill="#D27D2D" ${S}>${Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2, x = 50 + Math.cos(a) * 33, y = 56 + Math.sin(a) * 32;
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="10"/>`;
    }).join('')}</g><circle cx="50" cy="56" r="33" fill="#D27D2D"/>` +
    roundEars('#F2B544', '#FFE3C7', 27, 21, 7.5) + head('#F2B544', 58, 29, 27) +
    muzzle('#FFF1D6', 68, 12, 8.5) + eyes(55, '#B5651D', 11.5, 0.9) + blush(64, 19) + nose(64, INK, 3.6) + catMouth(68)],
  '🐵': ['Monkey', () =>
    `<circle cx="17" cy="54" r="11" fill="#8B5A3C" ${S}/><circle cx="83" cy="54" r="11" fill="#8B5A3C" ${S}/>
     <circle cx="17" cy="54" r="6.5" fill="#F7C9A4"/><circle cx="83" cy="54" r="6.5" fill="#F7C9A4"/>` +
    head('#8B5A3C', 56, 30, 30) +
    `<path d="M50 44 C44 36 28 38 29 54 C30 70 38 80 50 80 C62 80 70 70 71 54 C72 38 56 36 50 44 Z" fill="#F7C9A4"/>` +
    eyes(55, '#6B3F22', 10.5, 0.9) + blush(66, 15) +
    `<circle cx="47.5" cy="64" r="1.3" fill="${INK}"/><circle cx="52.5" cy="64" r="1.3" fill="${INK}"/>` + smile(70, 5)],
  '🐢': ['Turtle', () =>
    `<path d="M20 50 C20 22 80 22 80 50 Z" fill="#5B9E4D" ${S}/>
     <path d="M36 30 l7 -3 l7 3 l0 8 l-7 3 l-7 -3 Z M50 30 l7 -3 l7 3 l0 8 l-7 3 l-7 -3 Z" fill="#7DBE5F" stroke="#3F7A35" stroke-width="1.5"/>` +
    head('#A8DA8C', 64, 28, 24) + eyes(62, '#3F7A35', 11, 0.85) + blush(71, 19) + smile(73, 4)],
  '🐳': ['Whale', () =>
    `<path d="M50 22 C46 12 40 12 37 15 M50 22 C54 12 60 12 63 15 M50 22 L50 10" fill="none" stroke="#7FC8F8" stroke-width="3.5" stroke-linecap="round"/>
     <circle cx="37" cy="15" r="2.6" fill="#7FC8F8"/><circle cx="63" cy="15" r="2.6" fill="#7FC8F8"/><circle cx="50" cy="9" r="2.6" fill="#7FC8F8"/>` +
    head('#5FA8E8', 58, 35, 30) +
    `<path d="M18 66 Q50 92 82 66 Q78 84 50 88 Q22 84 18 66 Z" fill="#DDF0FF"/>` +
    `<path d="M40 74 h20 M42 79 h16" stroke="#A9D4F5" stroke-width="2" stroke-linecap="round"/>` +
    eyes(56, '#2E6CB0') + blush(65, 22) + smile(66, 5)],
};

export const FACES = Object.keys(ANIMALS);

// Anime-style characters: portraits made for Aura Nest by the project's author (Google Gemini), in public/characters.
// Stored in a profile as "c:<name>", next to the animal emoji keys.
export const CHARACTERS = {
  'girl-bow': 'Girl with a bow', 'boy-hoodie': 'Boy in a hoodie', 'girl-puffs': 'Girl with curly puffs', 'boy-glasses': 'Boy with glasses',
  'teen-girl': 'Teen girl', 'mom-ponytail': 'Mom with a ponytail', 'mom-kurta': 'Mom in a kurta', 'mom-hijab': 'Mom in a hijab',
  'dad-sweater': 'Dad in a sweater', 'dad-beard': 'Dad with a beard', 'grandma': 'Grandma', 'grandpa': 'Grandpa',
};
export const CHARACTER_KEYS = Object.keys(CHARACTERS).map(k => `c:${k}`);
export const animalName = key => key?.startsWith('c:') ? CHARACTERS[key.slice(2)] ?? 'Character' : ANIMALS[key]?.[0] ?? 'Animal';

const cache = {};
// The SVG for an animal (by its emoji key). Sized 1em × 1em, so `font-size` sets its size like an emoji did.
export function animal(key) {
  if (key?.startsWith('c:') && CHARACTERS[key.slice(2)])
    return `<img class="char" src="/characters/${key.slice(2)}.webp" alt="${CHARACTERS[key.slice(2)]}" width="256" height="256" loading="lazy" decoding="async">`;
  const a = ANIMALS[key];
  if (!a) return key ?? '';
  return (cache[key] ??= `<svg class="animal" viewBox="0 0 100 100" width="1em" height="1em" role="img" aria-label="${a[0]}" xmlns="http://www.w3.org/2000/svg">${a[1]()}</svg>`);
}
