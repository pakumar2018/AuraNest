// Aura Nest, look-and-feel preview. Everything here runs on made-up demo data in the browser:
// no sign-in, no network, nothing saved. The real app wires these screens to Amplify (see amplify/).
import { ART_PAGES } from './art-pages.js';

// ---------- demo family ----------
const FAMILY = [
  { id: 'mom', name: 'Mom', role: 'parent', face: '🦊', c: '#FF6B57', on: true },
  { id: 'dad', name: 'Dad', role: 'parent', face: '🐻', c: '#5AA8F5', on: false },
  { id: 'anya', name: 'Anya', role: 'kid', age: 9, face: '🐰', c: '#C65BCF', on: true },
  { id: 'leo', name: 'Leo', role: 'kid', age: 6, face: '🐯', c: '#FFB020', on: false },
];
const who = id => FAMILY.find(m => m.id === id);
const NEST = 'The Sunny Nest';

const state = { me: 'mom', tab: 'home', chat: 'family', jfilter: 'all', jsum: 'week', screen: 'welcome', color: '#FF6B57', fills: {}, ttt: Array(9).fill(''), page: 'house', game: null, store: 'drive' };
const isKid = () => who(state.me).role === 'kid';

// vis: family | parents | me (me = only the author)
let MESSAGES = [
  { from: 'dad', vis: 'family', t: '8:02 AM', text: 'Good morning Nest! ☀️ Who wants pancakes on Saturday?' },
  { from: 'anya', vis: 'family', t: '8:05 AM', text: 'MEEEE 🥞🥞🥞' },
  { from: 'leo', vis: 'family', t: '8:06 AM', text: '🥞🦖' },
  { from: 'mom', vis: 'family', t: '12:40 PM', text: 'Look what Anya painted at school today!', photo: '🎨' },
  { from: 'anya', vis: 'family', t: '12:43 PM', text: 'It is a rainbow cat 🌈🐱' },
  { from: 'dad', vis: 'parents', t: '1:15 PM', text: 'Anya\'s birthday gift arrived. Hiding it in the garage 🎁🤫' },
  { from: 'mom', vis: 'parents', t: '1:16 PM', text: 'Perfect. Party planning tonight after bedtime?' },
];
const AI_CHAT = [
  { from: 'ai', text: 'Hi Mom! 🌙 Long day? I\'m here if you want to talk it through.' },
  { from: 'mom', text: 'Busy at work, but proud of Anya\'s painting today.' },
  { from: 'ai', text: 'That\'s lovely 💛 Want me to save that as a journal moment? You could add the photo from the family chat.' },
];
let ENTRIES = [
  { by: 'anya', kind: 'photo', vis: 'family', when: 'Today', title: 'My rainbow cat', note: 'I used 7 colours. Ms. Patel said it was the best one!', thumb: '🐱', bg: 'linear-gradient(135deg,#FFD9A8,#FFB8C6)', mood: '🤩' },
  { by: 'mom', kind: 'voice', vis: 'me', when: 'Today', title: 'Evening thoughts', note: 'Long day at work. The kids made me laugh at dinner.', len: '1:24', mood: '😌' },
  { by: 'leo', kind: 'video', vis: 'parents', when: 'Yesterday', title: 'Dino dance', note: 'Leo\'s new dinosaur dance (for Mom & Dad only).', thumb: '🦖', bg: 'linear-gradient(135deg,#C9F2D0,#9BE3F2)', mood: '😂', len: '0:18' },
  { by: 'dad', kind: 'text', vis: 'parents', when: 'Yesterday', title: 'Planning the summer trip', note: 'Banff or Halifax? Need to book by February.', mood: '🤔' },
  { by: 'dad', kind: 'photo', vis: 'family', when: 'Sun', title: 'Sunday park day', note: 'First snow of the season! Snowman named Kevin.', thumb: '⛄', bg: 'linear-gradient(135deg,#DDEBFF,#F2E9FF)', mood: '😊' },
];
const EVENTS = [
  { d: 12, mon: 'DEC', title: 'Soccer practice', sub: 'Anya · 10:00 AM', vis: 'family', dot: '#22B39B' },
  { d: 14, mon: 'DEC', title: 'Pancake Saturday 🥞', sub: 'Everyone · 9:00 AM', vis: 'family', dot: '#FFC23D' },
  { d: 15, mon: 'DEC', title: 'Dentist', sub: 'Leo · 4:00 PM', vis: 'family', dot: '#5AA8F5' },
  { d: 18, mon: 'DEC', title: 'Plan Anya\'s surprise party', sub: 'Parents only · 8:30 PM', vis: 'parents', dot: '#FF6B57' },
  { d: 21, mon: 'DEC', title: '🎂 Grandma\'s birthday', sub: 'Every year · call her!', vis: 'family', dot: '#C65BCF', count: 'in 11 days' },
  { d: 25, mon: 'DEC', title: '🎄 Christmas', sub: 'Every year', vis: 'family', dot: '#22B39B', count: 'in 15 days' },
];
const ANNOUNCE = { by: 'dad', text: 'Grandparents are visiting this weekend! Rooms tidy by Friday please 🧹😄', reacts: { '👍': ['mom', 'anya'], '❤️': ['leo'], '😂': [] } };

// ---------- helpers ----------
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const av = (m, cls = '', dot = false) => `<span class="av ${cls}" style="--c:${m.c}">${m.face}${dot && m.on ? '<span class="on"></span>' : ''}</span>`;
const VIS = { family: ['fam', '👨‍👩‍👧 Family'], parents: ['par', '👪 Parents only'], me: ['me', '🔒 Just me'] };
const visChip = v => `<span class="chip ${VIS[v][0]}">${VIS[v][1]}</span>`;
// What may this person see? Kids see Family items only (plus their own). "Just me" is the author's alone.
const canSee = item => {
  const author = item.from || item.by;
  if (item.vis === 'me') return author === state.me;
  if (item.vis === 'parents') return !isKid() || author === state.me;
  return true;
};
function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

const LOGO = `<svg class="logo" viewBox="0 0 64 64" aria-hidden="true">
  <circle cx="22" cy="28" r="10" fill="#FF6B57"/><circle cx="32" cy="22" r="11" fill="#FFC23D"/><circle cx="43" cy="28" r="10" fill="#22B39B"/>
  <circle cx="19" cy="26" r="1.8" fill="#3A2846"/><circle cx="25" cy="26" r="1.8" fill="#3A2846"/>
  <circle cx="29" cy="20" r="1.8" fill="#3A2846"/><circle cx="35" cy="20" r="1.8" fill="#3A2846"/>
  <circle cx="40" cy="26" r="1.8" fill="#3A2846"/><circle cx="46" cy="26" r="1.8" fill="#3A2846"/>
  <path d="M30 25 l2 3 l2 -3 z" fill="#FF8B3D"/>
  <path d="M6 32 Q32 26 58 32 Q56 52 32 54 Q8 52 6 32 Z" fill="#B97A4E"/>
  <path d="M8 34 Q32 30 56 34 M10 40 Q32 37 54 40 M14 46 Q32 44 50 46" stroke="#8E5A36" stroke-width="2" fill="none" stroke-linecap="round"/>
</svg>`;

// ---------- screens ----------
function welcome() {
  return `<div class="welcome">
    <div class="hero">${LOGO.replace('class="logo"', 'style="width:170px;height:170px"')}</div>
    <h1>Aura Nest</h1>
    <p class="tag">Your family's private space.<br>Just you and your people.</p>
    <div class="promise">
      <div>🔐 <span>End-to-end encrypted. Even we can't read it.</span></div>
      <div>🚫 No ads. No tracking. Ever.</div>
      <div>☁️ <span>Saved where <u>you</u> choose: Drive, Aura cloud or this device</span></div>
    </div>
    <button class="btn primary block" data-go="enter">Continue with Google</button>
    <button class="btn block" data-go="enter">Continue with email</button>
    <p class="muted small">Preview with a made-up family. Nothing is saved or sent.</p>
    <p class="muted small">Kids join with a picture + PIN that a parent sets up. No email needed.</p>
  </div>`;
}

function home() {
  const me = who(state.me);
  const today = EVENTS.filter(canSee).slice(0, 3);
  const r = ANNOUNCE.reacts;
  return `${isKid() ? `<div class="kidbanner"><span class="star">⭐</span><span>Hi ${me.name}! You have 2 stars this week. Draw something today?</span></div>` : ''}
  <div class="hello"><p class="muted" style="margin:10px 0 0">Wednesday, December 10</p><h2>Good evening, ${me.name} ${me.face}</h2></div>
  <div class="family-row">${FAMILY.map(m => `<div class="m">${av(m, '', true)}<span>${m.id === state.me ? 'You' : m.name}</span></div>`).join('')}</div>
  <div class="pad stack" style="margin-top:12px">
    <div class="tiles">
      <button class="tile" data-tab="calls"><span class="ic" style="background:#DDF5EF">📞</span>Call</button>
      <button class="tile" data-tab="journal"><span class="ic" style="background:#FFE6DF">📒</span>Journal</button>
      <button class="tile" data-tab="play"><span class="ic" style="background:#FFF0C7">🎨</span>Play</button>
      <button class="tile" data-tab="board"><span class="ic" style="background:#E8F2FF">📅</span>Board</button>
    </div>
    <div class="card announce"><span class="pin">📌</span>
      <span class="chip fam">📣 From ${who(ANNOUNCE.by).name}</span>
      <p>${esc(ANNOUNCE.text)}</p>
      <div class="reacts">${Object.entries(r).map(([e, ids]) => `<button data-react="${e}" class="${ids.includes(state.me) ? 'mine' : ''}">${e} ${ids.length || ''}</button>`).join('')}</div>
    </div>
    <div class="card">
      <div class="sec-title" style="margin-top:0"><h2>Coming up</h2><button class="link" data-tab="board">See all</button></div>
      ${today.map(e => `<div class="today-item"><span class="when">${e.mon} ${e.d}</span><span class="what">${esc(e.title)}<br><span class="muted small">${esc(e.sub)}</span></span></div>`).join('')}
    </div>
    ${isKid() ? '' : `<div class="card recap"><span class="chip ai">✨ AI recap · this week</span>
      <p>A busy, happy week: Anya's rainbow cat was the star 🎨, the first snowman (Kevin ⛄) on Sunday, and Leo learned a dino dance. Work felt heavy on Tuesday, so take Saturday slow 🥞</p>
      <p class="muted small" style="margin-top:8px">Made on request from <b>your</b> entries only. Opt-in.</p></div>`}
  </div>`;
}

function chat() {
  const tabs = isKid() ? [['family', '👨‍👩‍👧 Family']] : [['family', '👨‍👩‍👧 Family'], ['parents', '👪 Parents'], ['ai', '✨ AI Friend']];
  if (isKid() && state.chat !== 'family') state.chat = 'family';
  let body;
  if (state.chat === 'ai') {
    body = `<div class="ai-note">✨ AI Friend chats go to the AI to get a reply. Family chats never do.</div>
      <div class="msgs">${AI_CHAT.map(m => m.from === 'ai'
        ? `<div class="msg ai"><span class="av sm" style="--c:#5AA8F5">✨</span><div class="bub"><div class="who" style="--c:#2763A8">AI Friend</div>${esc(m.text)}</div></div>`
        : bubble({ ...m, t: '' })).join('')}</div>`;
  } else {
    const list = MESSAGES.filter(m => m.vis === state.chat && canSee(m));
    body = `<div class="lockbar">🔐 End-to-end encrypted. Only ${state.chat === 'parents' ? 'Mom & Dad' : 'your family'} can read these.</div>
      <div class="msgs">${list.map(bubble).join('')}</div>`;
  }
  return `<div class="pad" style="padding-top:6px"><div class="seg">${tabs.map(([k, l]) => `<button data-chat="${k}" class="${state.chat === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
  ${body}
  <form class="composer" id="send"><button type="button" class="circle" title="Photo or video">📷</button><button type="button" class="circle" title="Voice note">🎙️</button>
    <input id="msgIn" placeholder="${state.chat === 'ai' ? 'Talk to your AI Friend…' : 'Message'}" autocomplete="off"><button class="circle go" title="Send">➤</button></form>`;
}
function bubble(m) {
  const p = who(m.from), mine = m.from === state.me;
  return `<div class="msg ${mine ? 'mine' : ''}">${av(p, 'sm')}<div class="bub">${mine ? '' : `<div class="who" style="--c:${p.c}">${p.name}</div>`}
    ${esc(m.text)}${m.photo ? `<div class="ph">${m.photo}</div>` : ''}${m.t ? `<div class="t">${m.t} ✓✓</div>` : ''}</div></div>`;
}

function calls() {
  const others = FAMILY.filter(m => m.id !== state.me);
  return `<div class="pad stack" style="padding-top:8px">
    <button class="card bigcall" data-call="group" style="width:100%;text-align:left"><div class="stackav">${FAMILY.map(m => av(m, 'sm')).join('')}</div>
      <div><h3>Family call</h3><span class="small" style="font-weight:700">Everyone on video, up to 4</span></div></button>
    <div class="card" style="padding:4px 12px">
      ${others.map(m => `<div class="callrow">${av(m, '', true)}<div class="nm">${m.name}<small>${m.on ? 'Online now' : 'Last seen 2h ago'}</small></div>
        <button class="callbtn" data-call="voice:${m.id}" title="Voice call">📞</button><button class="callbtn v" data-call="video:${m.id}" title="Video call">🎥</button></div>`).join('')}
    </div>
    <div class="card"><h3 style="font-size:17px">Recent</h3>
      <div class="today-item"><span class="when">🎥</span><span class="what">Grandma's Nest call<br><span class="muted small">Sun · 24 min</span></span></div>
      <div class="today-item"><span class="when">📞</span><span class="what">Dad<br><span class="muted small">Yesterday · 6 min</span></span></div>
      <div class="today-item"><span class="when">↙️</span><span class="what" style="color:#E2483D">Missed: Anya<br><span class="muted small">Mon 3:12 PM</span></span></div>
    </div>
    <p class="muted small" style="text-align:center">🔐 Calls go straight between your devices and are end-to-end encrypted.${isKid() ? '' : ' Screen sharing is in the call menu.'}</p>
  </div>`;
}

function journal() {
  const filters = [['all', 'Everyone'], ['mine', 'Mine'], ...FAMILY.filter(m => m.id !== state.me && !(isKid() && m.role === 'parent' && false)).map(m => [m.id, m.name])];
  const list = ENTRIES.filter(canSee).filter(e => state.jfilter === 'all' || (state.jfilter === 'mine' ? e.by === state.me : e.by === state.jfilter));
  const sums = { day: 'Today was gentle: Anya\'s painting made everyone smile, and you found 10 quiet minutes in the evening. 🌙', week: 'A busy, happy week 🎨⛄🦖. Highlights: the rainbow cat, the first snowman, and Leo\'s dino dance. Tuesday felt heavy at work.', month: 'December so far: 14 entries, mostly 😊 and 🤩. Big themes: snow days, school art, and holiday plans.', year: '2026 in your Nest: 212 moments, 38 calls with Grandma, 3 trips, 1 snowman named Kevin. Make it a keepsake book?' };
  return `<div class="pad stack" style="padding-top:8px">
    <div class="make">
      <button data-new="text"><span class="ic">✏️</span>Write</button><button data-new="photo"><span class="ic">📷</span>Photo</button>
      <button data-new="voice"><span class="ic">🎙️</span>Voice</button><button data-new="video"><span class="ic">🎬</span>Video</button>
    </div>
    ${isKid() ? '' : `<div class="card recap"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><span class="chip ai">✨ Summary</span>
      <div class="seg" style="flex:1;max-width:260px">${['day', 'week', 'month', 'year'].map(k => `<button data-sum="${k}" class="${state.jsum === k ? 'on' : ''}" style="padding:5px 6px;font-size:13px">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div></div>
      <p>${sums[state.jsum]}</p></div>`}
    <div class="seg" style="overflow-x:auto">${filters.map(([k, l]) => `<button data-jf="${k}" class="${state.jfilter === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${list.length ? list.map(entryCard).join('') : '<p class="muted" style="text-align:center;margin-top:30px">Nothing here yet 🌱</p>'}
  </div>`;
}
function entryCard(e) {
  const p = who(e.by);
  const thumb = e.kind === 'voice' ? `<div class="thumb" style="background:#F6EEFA">🎙️</div>`
    : e.kind === 'text' ? `<div class="thumb" style="background:#FFF3D6">✏️</div>`
    : `<div class="thumb" style="background:${e.bg}">${e.thumb}${e.kind === 'video' ? '<span style="position:absolute;font-size:20px">▶️</span>' : ''}</div>`;
  return `<div class="card entry" style="position:relative">${thumb}<div class="body">
    <div class="meta">${av(p, 'sm')} <b style="color:${p.c}">${p.id === state.me ? 'You' : p.name}</b> · ${e.when} · ${e.mood}</div>
    <h3>${esc(e.title)}</h3><p>${esc(e.note)}</p>
    ${e.kind === 'voice' ? `<div class="wave">${Array.from({ length: 34 }, (_, i) => `<i style="height:${6 + Math.round(Math.abs(Math.sin(i * 1.7)) * 16)}px"></i>`).join('')}<span class="small muted" style="margin-left:6px">${e.len}</span></div>` : ''}
    <div style="margin-top:6px">${visChip(e.vis)}</div></div></div>`;
}

function board() {
  const evs = EVENTS.filter(canSee);
  const days = [];
  for (let i = 0; i < 1; i++) days.push(`<div class="d out">30</div>`);
  for (let d = 1; d <= 31; d++) {
    const dots = evs.filter(e => e.d === d).map(e => `<i style="background:${e.dot}"></i>`).join('');
    days.push(`<div class="d ${d === 10 ? 'today' : ''}">${d}${dots ? `<span class="dots">${dots}</span>` : ''}</div>`);
  }
  for (let i = 1; i <= 3; i++) days.push(`<div class="d out">${i}</div>`);
  return `<div class="pad stack" style="padding-top:8px">
    <div class="card announce"><span class="pin">📌</span><span class="chip fam">📣 Announcement · ${who(ANNOUNCE.by).name}</span><p>${esc(ANNOUNCE.text)}</p></div>
    <div class="card"><div class="sec-title" style="margin-top:0"><h2>December 2026</h2><span class="muted small">‹ ›</span></div>
      <div class="cal">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(d => `<div class="dow">${d}</div>`).join('')}${days.join('')}</div></div>
    <div class="card"><h2 style="font-size:19px;margin-bottom:4px">Coming up</h2>
      ${evs.map(e => `<div class="ev"><div class="date">${e.mon}<b>${e.d}</b></div><div class="info"><b>${esc(e.title)}</b><br><span class="muted small">${esc(e.sub)}</span>${e.count ? `<div class="count">🎈 ${e.count}</div>` : ''}</div>${e.vis === 'parents' ? visChip('parents') : ''}</div>`).join('')}
    </div>
    <div style="display:flex;gap:10px"><button class="btn primary" style="flex:1" data-new="event">＋ Event or reminder</button>${isKid() ? '' : '<button class="btn" style="flex:1" data-new="announce">📣 Announce</button>'}</div>
  </div>`;
}

function play() {
  if (state.game === 'ttt') return ttt();
  if (state.game === 'color') return colorDuo();
  return `<div class="pad stack" style="padding-top:8px">
    <div class="games">
      <button class="game" data-game="color" style="background:linear-gradient(135deg,#FF8B6A,#FF6B9A)"><span class="ic">🎨</span><span><b>Color Duo</b><br><small>Colour a picture together, live</small></span></button>
      <button class="game" data-game="ttt" style="background:linear-gradient(135deg,#5AA8F5,#7C6CF2)"><span class="ic">⭕</span><span><b>Tic-tac-toe</b><br><small>Play Anya · she's online</small></span></button>
      <button class="game" data-soon style="background:linear-gradient(135deg,#22B39B,#7BD389)"><span class="ic">🃏</span><span><b>Memory match</b><br><small>2–4 players</small></span></button>
      <button class="game" data-soon style="background:linear-gradient(135deg,#FFC23D,#FF9A3D)"><span class="ic">🧠</span><span><b>Family trivia</b><br><small>Daily duel</small></span></button>
    </div>
    <div class="card"><h3 style="font-size:17px">🏆 This week</h3>
      <div class="today-item"><span class="when">🥇</span><span class="what">Anya · 7 wins</span></div>
      <div class="today-item"><span class="when">🥈</span><span class="what">Dad · 5 wins</span></div>
      <div class="today-item"><span class="when">🥉</span><span class="what">Leo · 4 wins (and 1 very creative rule)</span></div>
    </div>
  </div>`;
}
function ttt() {
  const win = tttWinner(state.ttt);
  const msg = win ? (win === 'X' ? 'You win! 🎉' : win === 'O' ? 'Anya wins! 🐰' : 'It\'s a tie 🤝') : 'Your turn: you are ✖️';
  return `<div class="pad" style="padding-top:8px"><button class="link" data-game="">‹ Games</button>
    <div class="card" style="margin-top:10px;text-align:center"><div style="display:flex;justify-content:center;align-items:center;gap:10px">${av(who(state.me), 'sm')}<b>vs</b>${av(who('anya'), 'sm')}</div>
    <h2 style="margin-top:8px">${msg}</h2>
    <div class="ttt">${state.ttt.map((v, i) => `<button data-cell="${i}" class="${v.toLowerCase()}">${v === 'X' ? '✖' : v === 'O' ? '○' : ''}</button>`).join('')}</div>
    <button class="btn" data-reset>New game</button></div></div>`;
}
function tttWinner(b) {
  for (const [a, c, d] of [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]]) if (b[a] && b[a] === b[c] && b[a] === b[d]) return b[a];
  return b.every(Boolean) ? 'tie' : '';
}
const PALETTE = ['#FF6B57', '#FF9A3D', '#FFC23D', '#9BD34F', '#22B39B', '#5AA8F5', '#7C6CF2', '#C65BCF', '#FF7AB6', '#8E5A36', '#FFFFFF', '#3A2846'];
function colorDuo() {
  const pg = ART_PAGES[state.page];
  return `<div class="pad" style="padding-top:8px"><button class="link" data-game="">‹ Games</button>
    <div class="card colorpage" style="margin-top:10px">
      <div class="seg" style="margin-bottom:12px">${Object.entries(ART_PAGES).map(([k, p]) => `<button data-page="${k}" class="${state.page === k ? 'on' : ''}">${p.name}</button>`).join('')}</div>
      <svg viewBox="0 0 300 300" id="art" stroke="#3A2846" stroke-width="2.2" stroke-linejoin="round" fill="white">${pg.svg}</svg>
      <div class="palette">${PALETTE.map(c => `<button data-col="${c}" class="${state.color === c ? 'on' : ''}" style="background:${c}"></button>`).join('')}</div>
      <p class="muted small" style="text-align:center;margin:0">🐰 Anya is colouring with you. Every colour shows on both screens.</p>
    </div></div>`;
}

function nest() {
  return `<div class="pad stack" style="padding-top:8px">
    <div class="card" style="text-align:center">${LOGO.replace('class="logo"', 'style="width:72px;height:72px"')}<h2>${NEST}</h2><p class="muted small" style="margin:4px 0 0">Created by Mom · 4 of 4 members</p></div>
    <div class="card"><h3 style="font-size:17px;margin-bottom:4px">Members</h3>
      ${FAMILY.map(m => `<div class="mem">${av(m)}<span class="nm">${m.name}${m.age ? ` <span class="muted small">(${m.age})</span>` : ''}</span><span class="chip ${m.role === 'parent' ? 'par' : 'fam'}">${m.role === 'parent' ? 'Parent' : 'Kid'}</span></div>`).join('')}
      ${isKid() ? '' : '<button class="btn block" style="margin-top:10px" data-soon>＋ Invite (Nest is full at 4)</button>'}
    </div>
    ${isKid() ? '' : `<div class="card"><h3 style="font-size:17px;margin-bottom:10px">Where your Nest is saved</h3><div class="store">
      ${[['drive', '🟢', 'My Google Drive', 'In an "Aura Nest" folder you own. Aura only sees files it made.'], ['cloud', '🔐', 'Aura Private Cloud', 'Private AWS storage, just for your Nest.'], ['device', '📱', 'This device only', 'Most private. Remember to back up.']]
        .map(([k, i, t, s]) => `<label><input type="radio" name="st" value="${k}" ${state.store === k ? 'checked' : ''}><span class="ic">${i}</span><span><b>${t}</b><br><span class="muted small">${s}</span></span></label>`).join('')}
      </div><p class="muted small" style="margin:10px 0 0">Everything is encrypted on your device <b>before</b> it's saved, wherever you pick.</p></div>`}
    <div class="card"><h3 style="font-size:17px">🔐 Safety code</h3><p class="muted small" style="margin:4px 0 10px">Compare this with ${isKid() ? 'Mom' : 'Dad'} in person. If it matches, nobody is listening in.</p>
      <div class="safety">48213 90571 33628<br>17045 66219 80134</div></div>
    ${isKid() ? '' : `<div class="card"><h3 style="font-size:17px">Kid rules</h3>
      <div class="mem"><span class="nm" style="font-size:15px">Kids see Family posts only</span><span class="chip fam">On</span></div>
      <div class="mem"><span class="nm" style="font-size:15px">Kids' journals visible to parents</span><span class="chip fam">Always</span></div>
      <div class="mem"><span class="nm" style="font-size:15px">AI Friend for kids</span><span class="chip me">Off</span></div></div>`}
    <button class="btn block" data-go="welcome">Sign out</button>
  </div>`;
}

// ---------- call screen ----------
function openCall(kind) {
  const [mode, id] = kind.split(':');
  const me = who(state.me), other = id ? who(id) : null;
  const el = document.createElement('div'); el.className = 'call';
  let cam = mode !== 'voice', mic = true, sharing = false, swapped = false;
  const tileBg = m => `linear-gradient(160deg, ${m.c}, color-mix(in srgb, ${m.c} 45%, #1B1424))`;
  const draw = () => {
    let feed;
    if (mode === 'group') {
      feed = `<div class="grid4">${FAMILY.map(m => `<div class="vid" style="background:${tileBg(m)}"><span class="face">${m.face}</span><span class="lbl">${m.id === state.me ? 'You' : m.name}${m.id === state.me && !mic ? ' 🔇' : ''}</span></div>`).join('')}</div>`;
    } else if (mode === 'voice' && !cam) {
      feed = `<div class="voice">${av(other, 'ring')}<div style="font:600 15px var(--body);opacity:.8">Voice call · 00:42</div></div>`;
    } else {
      const big = swapped ? me : other, small = swapped ? other : me;
      feed = `<div class="vid" style="background:${tileBg(big)}"><span class="face">${sharing && big === me ? '🖥️' : big.face}</span></div>
        <div class="pip ${!cam && small === me ? 'off' : ''}" id="pip"><div class="vid" style="background:${tileBg(small)}"><span class="face">${sharing && small === me ? '🖥️' : small.face}</span></div></div>`;
    }
    el.innerHTML = `<div class="feed">${feed}
      <div class="head"><h3>${mode === 'group' ? NEST : other.name}</h3><div class="e2e">🔐 End-to-end encrypted${mode === 'group' ? ' · 4 people' : ' · 00:42'}</div></div>
      ${sharing ? '<div class="sharebar">🖥️ You are sharing your screen · Stop</div>' : ''}</div>
      <div class="controls">
        <button data-c="mic" class="${mic ? '' : 'off'}" title="Mute">${mic ? '🎙️' : '🔇'}</button>
        <button data-c="cam" class="${cam ? '' : 'off'}" title="Camera">${cam ? '📹' : '🚫'}</button>
        ${mode !== 'voice' || cam ? '<button data-c="flip" title="Switch camera">🔄</button>' : '<button data-c="spk" title="Speaker">🔊</button>'}
        ${isKid() ? '' : '<button data-c="share" title="Share screen">🖥️</button>'}
        <button data-c="end" class="end" title="End call">📞</button>
      </div>`;
    const pip = el.querySelector('#pip');
    if (pip) dragPip(pip, () => { swapped = !swapped; draw(); });
  };
  el.addEventListener('click', e => {
    const c = e.target.closest('[data-c]')?.dataset.c; if (!c) return;
    if (c === 'end') { el.remove(); toast('Call ended · 00:42'); return; }
    if (c === 'mic') mic = !mic;
    if (c === 'cam') cam = !cam;
    if (c === 'share') { sharing = !sharing; if (sharing) cam = true; }
    if (c === 'flip') toast('Switched to back camera');
    if (c === 'spk') toast('Speaker on');
    draw();
  });
  document.body.append(el); draw();
}
// Drag the small preview to any corner; a tap (no drag) swaps the two videos, like WhatsApp.
function dragPip(pip, onTap) {
  let sx, sy, ox, oy, moved = false;
  pip.addEventListener('pointerdown', e => {
    pip.setPointerCapture(e.pointerId); moved = false;
    const r = pip.getBoundingClientRect(); sx = e.clientX; sy = e.clientY; ox = r.left; oy = r.top;
    pip.style.right = 'auto'; pip.style.left = ox + 'px'; pip.style.top = oy + 'px';
  });
  pip.addEventListener('pointermove', e => {
    if (sx == null) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
    pip.style.left = ox + dx + 'px'; pip.style.top = oy + dy + 'px';
  });
  pip.addEventListener('pointerup', () => {
    sx = null;
    if (!moved) return onTap();
    const r = pip.getBoundingClientRect(), W = innerWidth, H = innerHeight;
    pip.style.transition = 'left .2s, top .2s';
    pip.style.left = (r.left + r.width / 2 < W / 2 ? 14 : W - r.width - 14) + 'px';
    pip.style.top = (r.top + r.height / 2 < H / 2 ? 96 : H - r.height - 120) + 'px';
    setTimeout(() => (pip.style.transition = ''), 220);
  });
}

// ---------- new entry / event sheet ----------
function openSheet(kind) {
  const titles = { text: '✏️ Write', photo: '📷 Photo moment', voice: '🎙️ Voice note', video: '🎬 Short video', event: '📅 Event or reminder', announce: '📣 Announcement' };
  const opts = isKid() ? ['family', 'parents'] : ['family', 'parents', 'me'];
  const desc = { family: 'Everyone in the Nest, kids too', parents: 'Only Mom & Dad', me: 'Only you. Not even family.' };
  const wrap = document.createElement('div'); wrap.className = 'sheet-wrap';
  const media = kind === 'photo' ? '<div class="card" style="height:150px;display:grid;place-items:center;font-size:44px;background:linear-gradient(135deg,#FFD9A8,#FFB8C6)">📷<span class="small" style="font-weight:700">Tap to take or pick a photo</span></div>'
    : kind === 'video' ? '<div class="card" style="height:150px;display:grid;place-items:center;font-size:44px;background:linear-gradient(135deg,#C9F2D0,#9BE3F2)">🎬<span class="small" style="font-weight:700">Record up to 60 seconds</span></div>'
    : kind === 'voice' ? '<div class="card" style="text-align:center"><button class="circle go" style="width:76px;height:76px;font-size:32px;margin:0 auto">🎙️</button><p class="muted small" style="margin:8px 0 0">Tap and talk. Words appear as text too.</p></div>' : '';
  const isEvent = kind === 'event', isAnn = kind === 'announce';
  wrap.innerHTML = `<div class="sheet"><h2>${titles[kind]}</h2>${media}
    ${isEvent ? `<input class="card" style="width:100%;margin-top:10px" placeholder="What? e.g. Soccer practice"><div style="display:flex;gap:8px;margin-top:10px"><input class="card" type="date" value="2026-12-12" style="flex:1"><input class="card" type="time" value="10:00" style="flex:1"></div>
      <div class="seg" style="margin-top:10px"><button class="on">Once</button><button>Weekly</button><button>Monthly</button><button>🎂 Yearly</button></div>`
      : `<textarea placeholder="${isAnn ? 'Tell the whole family…' : isKid() ? 'What happened today? 🌈' : 'What do you want to remember?'}" style="margin-top:10px"></textarea>`}
    ${isEvent || isAnn ? '' : `<div class="moods">${['😊', '🤩', '😌', '😐', '😔', '😤'].map((m, i) => `<button data-mood class="${i === 0 ? 'on' : ''}">${m}</button>`).join('')}</div>`}
    ${isAnn ? '' : `<div class="vis">${opts.map((v, i) => `<label><input type="radio" name="vis" ${i === 0 ? 'checked' : ''}><span>${VIS[v][1]}<small>${desc[v]}</small></span></label>`).join('')}</div>`}
    ${isKid() && !isEvent ? '<p class="muted small">⭐ Mom & Dad can always see your journal.</p>' : ''}
    <div style="display:flex;gap:10px;margin-top:6px"><button class="btn" style="flex:1" data-close>Cancel</button><button class="btn primary" style="flex:2" data-save>🔐 Save</button></div></div>`;
  wrap.addEventListener('click', e => {
    if (e.target === wrap || e.target.closest('[data-close]')) wrap.remove();
    const md = e.target.closest('[data-mood]'); if (md) { wrap.querySelectorAll('[data-mood]').forEach(b => b.classList.remove('on')); md.classList.add('on'); }
    if (e.target.closest('[data-save]')) { wrap.remove(); toast('Encrypted on your device and saved 🔐'); }
  });
  document.body.append(wrap);
}

// ---------- shell ----------
const TABS = [['home', '🏡', 'Home'], ['chat', '💬', 'Chat'], ['calls', '📞', 'Calls'], ['journal', '📒', 'Journal'], ['board', '📅', 'Board'], ['play', '🎨', 'Play']];
const TITLES = { home: NEST, chat: 'Chat', calls: 'Calls', journal: 'Journal', board: 'Family Board', play: 'Play', nest: 'My Nest' };
function render() {
  document.body.classList.toggle('kid', state.screen !== 'welcome' && isKid());
  if (state.screen === 'welcome') { $('#app').innerHTML = welcome(); return; }
  const me = who(state.me);
  const view = { home, chat, calls, journal, board, play, nest }[state.tab]();
  $('#app').innerHTML = `<div class="shell">
    <header class="top"><div class="brand">${LOGO}<div style="min-width:0"><h1>${TITLES[state.tab]}</h1><span class="e2e">🔐 Private · end-to-end encrypted</span></div></div>
      <button class="me-btn" id="meBtn">${av(me, 'sm')}${me.name} ▾</button></header>
    <div id="menu" class="menu hidden"><div class="hd">Preview as</div>
      ${FAMILY.map(m => `<button data-me="${m.id}" class="${m.id === state.me ? 'on' : ''}">${av(m, 'sm')}<span>${m.name}<small>${m.role === 'parent' ? 'Parent' : 'Kid · ' + m.age}</small></span></button>`).join('')}
      <div class="hd" style="margin-top:6px">Nest</div><button data-tab="nest">🪺 My Nest & privacy</button></div>
    <main>${view}</main>
    <nav class="nav">${TABS.map(([k, i, l]) => `<button data-tab="${k}" class="${state.tab === k ? 'on' : ''}"><span class="ic">${i}</span>${l}</button>`).join('')}</nav>
  </div>`;
  if (state.tab === 'chat') { const m = document.querySelector('.msgs'); if (m) scrollTo(0, document.body.scrollHeight); }
  if (state.tab === 'play' && state.game === 'color') paintArt();
}
function paintArt() {
  const key = state.page;
  document.querySelectorAll('#art [data-r]').forEach(el => { el.setAttribute('fill', state.fills[key]?.[el.dataset.r] || 'white'); });
}

document.addEventListener('click', e => {
  const t = e.target.closest('button, [data-r]'); if (!t) return;
  const d = t.dataset;
  if (d.go === 'enter') { state.screen = 'app'; state.tab = 'home'; render(); toast('Welcome to The Sunny Nest 🪺'); return; }
  if (d.go === 'welcome') { state.screen = 'welcome'; render(); scrollTo(0, 0); return; }
  if (t.id === 'meBtn') { $('#menu').classList.toggle('hidden'); return; }
  if (d.me) { state.me = d.me; state.chat = 'family'; state.jfilter = 'all'; render(); toast(`Now viewing as ${who(d.me).name} (${who(d.me).role === 'kid' ? 'Kid' : 'Parent'})`); return; }
  if (d.tab != null && d.tab !== '') { state.tab = d.tab; if (d.tab !== 'play') state.game = null; render(); scrollTo(0, 0); return; }
  if (d.chat) { state.chat = d.chat; render(); return; }
  if (d.jf) { state.jfilter = d.jf; render(); return; }
  if (d.sum) { state.jsum = d.sum; render(); return; }
  if (d.call) { openCall(d.call); return; }
  if (d.new) { openSheet(d.new); return; }
  if (d.react) { const ids = ANNOUNCE.reacts[d.react]; const i = ids.indexOf(state.me); i < 0 ? ids.push(state.me) : ids.splice(i, 1); render(); return; }
  if ('game' in d) { state.game = d.game || null; render(); scrollTo(0, 0); return; }
  if ('soon' in d) { toast('Coming in the full app ✨'); return; }
  if (d.cell != null) {
    const i = +d.cell; if (state.ttt[i] || tttWinner(state.ttt)) return;
    state.ttt[i] = 'X'; render();
    if (!tttWinner(state.ttt)) setTimeout(() => { const free = state.ttt.map((v, j) => v ? -1 : j).filter(j => j >= 0); state.ttt[free[Math.floor(Math.random() * free.length)]] = 'O'; render(); }, 500);
    return;
  }
  if ('reset' in d) { state.ttt = Array(9).fill(''); render(); return; }
  if (d.page) { state.page = d.page; render(); return; }
  if (d.col) { state.color = d.col; document.querySelectorAll('[data-col]').forEach(b => b.classList.toggle('on', b === t)); return; }
  if (d.r) { (state.fills[state.page] ||= {})[d.r] = state.color; t.setAttribute('fill', state.color); return; }
});
document.addEventListener('change', e => { if (e.target.name === 'st') { state.store = e.target.value; toast('Storage choice saved'); } });
document.addEventListener('submit', e => {
  if (e.target.id !== 'send') return; e.preventDefault();
  const v = $('#msgIn').value.trim(); if (!v) return;
  if (state.chat === 'ai') { AI_CHAT.push({ from: state.me, text: v }, { from: 'ai', text: 'I hear you 💛 Tell me more, or tap 📒 to turn this into a journal entry.' }); }
  else MESSAGES.push({ from: state.me, vis: state.chat, t: 'now', text: v });
  render();
});
document.addEventListener('pointerdown', e => { const m = $('#menu'); if (m && !m.classList.contains('hidden') && !e.target.closest('#menu, #meBtn')) m.classList.add('hidden'); });

render();
