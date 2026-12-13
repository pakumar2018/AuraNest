// Aura Nest. Parents create an account (name, email, password), confirm the email from a link, sign in, and
// set up two-step sign-in before they continue (services/auth.js, Amplify Gen 3). Their Nest then opens through
// the encrypted Nest service on the Gen 3 backend (services/gen3-transport.js).
// "Take a tour" runs the same screens on a made-up family in the browser: no sign-in, nothing saved.
import { FACES, CHARACTER_KEYS, animal, animalName } from './avatars.js';
import QRCode from 'qrcode';
import { createDoodle } from './doodle.js';
import { store, FAMILY, MESSAGES, ENTRIES, EVENTS, ANNOUNCE, RECAP } from './data/store.js';
import * as auth from './services/auth.js';
import { backend } from './services/backend.js';
import * as backup from './services/backup.js';
import * as tools from './services/family-tools.js';
import * as media from './services/media.js';
import { createCalls } from './services/calls.js';
import { createDrive } from './services/drive.js';
import { createGen3Transport } from './services/gen3-transport.js';
import { createNestService } from './services/nest-service.js';
import { browserKeystore } from './services/keystore.js';

// ---------- family data: comes from the encrypted Nest service (see data/store.js) ----------
const who = id => FAMILY.find(m => m.id === id) || { id, name: 'Someone', face: '🐣', c: '#999', role: 'kid' };
const NEST_NAME = () => store.nestName || 'Our Nest';
let savedSeason = 'auto'; try { savedSeason = localStorage.getItem('nest-season') || 'auto'; } catch {}
// The look: ✨ Anime (default) or Classic, chosen per person on this device (src/anime.css).
let look = 'anime'; try { look = localStorage.getItem('nest-look') === 'classic' ? 'classic' : 'anime'; } catch {}
// ---------- installable app (public/manifest.webmanifest, public/sw.js) ----------
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let installPrompt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });
addEventListener('appinstalled', () => { installPrompt = null; toast('Aura Nest is on your home screen 🪺'); });
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', e => { if (e.data?.type === 'aura-open') openFromNotification(e.data.url); });
}
const ios = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function installCard() {
  if (standalone()) return '<div class="card"><h3 style="font-size:17px">📲 The app</h3><p class="muted small" style="margin:4px 0 0">Aura Nest is installed on this device ✓</p></div>';
  const how = installPrompt ? '<button class="btn primary block" data-install="1" style="margin-top:8px">📲 Install Aura Nest</button>'
    : ios() ? '<p class="muted small" style="margin:6px 0 0">In Safari, tap <b>Share</b> <span aria-hidden="true">⬆️</span> then <b>Add to Home Screen</b>.</p>'
    : '<p class="muted small" style="margin:6px 0 0">In Chrome or Edge, use <b>Install app</b> in the address bar or the browser menu. On Android: menu ⋮ → <b>Install app</b>.</p>';
  return `<div class="card"><h3 style="font-size:17px">📲 Put Aura Nest on your home screen</h3>
    <p class="muted small" style="margin:4px 0 0">It opens full screen like any other app, with its own icon.${ios() ? ' On iPhone and iPad this is also how notifications work.' : ''}</p>${how}
    <p class="muted small" style="margin:8px 0 0">🔐 On iPhone and iPad the installed app counts as a new device, so you approve it once, like a new phone.</p></div>`;
}

// ---------- notifications (public/sw.js, server/notify.mjs) ----------
const VAPID_KEY = import.meta.env?.AURA_VAPID_PUBLIC_KEY || '';
const pushReady = () => !!VAPID_KEY && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const b64ToBytes = s => Uint8Array.from(atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function pushSubscription() { try { return await (await navigator.serviceWorker.ready).pushManager.getSubscription(); } catch { return null; } }
function notifyCard() {
  const tour = isTour(), on = state.pushOn;
  const body = tour ? '<p class="muted small" style="margin:6px 0 0">Not in the tour. In your own Nest, turn them on here.</p>'
    : !VAPID_KEY ? '<p class="muted small" style="margin:6px 0 0"><span class="chip me">Coming soon</span></p>'
    : ios() && !standalone() ? '<p class="muted small" style="margin:6px 0 0">On iPhone and iPad, first put Aura Nest on your home screen (above), then open it from there and turn notifications on.</p>'
    : !pushReady() ? '<p class="muted small" style="margin:6px 0 0">This browser can\'t show notifications.</p>'
    : Notification.permission === 'denied' ? '<p class="muted small" style="margin:6px 0 0">Notifications are blocked for Aura Nest in this browser\'s settings.</p>'
    : on ? '<p class="muted small" style="margin:6px 0 4px">On for this device ✓</p><button class="btn block" data-push="off">Turn off on this device</button>'
    : '<button class="btn primary block" data-push="on" style="margin-top:8px">🔔 Turn on notifications</button>';
  return `<div class="card"><h3 style="font-size:17px">🔔 Notifications</h3>
    <p class="muted small" style="margin:4px 0 0">"Someone got home safe ✅"${adultsOnly() ? '' : ' and "A parent asked where you are 📍"'}, even when Aura Nest is closed. They never show names or messages: those stay encrypted in the app.</p>${body}</div>`;
}
async function onPush(action, el) {
  const svc = store.service; el.disabled = true;
  try {
    if (action === 'on') {
      if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications weren\'t allowed.');
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_KEY) });
      await svc.call('savePush', sub.toJSON());
      state.pushOn = true; toast('🔔 Notifications on for this device');
    } else {
      const sub = await pushSubscription();
      if (sub) { await svc.call('removePush', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
      state.pushOn = false; toast('Notifications off for this device');
    }
    refreshView();
  } catch (e) { toast(e.message); if (el.isConnected) el.disabled = false; }
}
if (pushReady()) pushSubscription().then(s => { state.pushOn = !!s; });
// A tapped notification: "/?share=location" answers a parent's request, "/?go=home" shows Home.
function openFromNotification(url) {
  const q = new URL(url, location.origin).searchParams;
  if (state.screen !== 'app') return;
  if (q.get('go')) { state.tab = q.get('go') === 'home' ? 'home' : state.tab; render(); }
  state.toolsAt = 0; loadTools().then(refreshView); // loadTools answers an open location request
}
if (new URLSearchParams(location.search).has('share') || new URLSearchParams(location.search).has('go') || new URLSearchParams(location.search).has('source'))
  history.replaceState(null, '', location.pathname);

(function addSakura() {
  const s = document.createElement('div'); s.className = 'sakura'; s.setAttribute('aria-hidden', 'true');
  s.innerHTML = Array.from({ length: 14 }, (_, i) => `<i style="left:${(i * 7.3 + 3) % 100}%;animation-duration:${11 + (i * 3.7) % 9}s;animation-delay:-${(i * 2.9) % 14}s"></i>`).join('');
  document.body.prepend(s);
})();
// The tour ("made-up family") shows sample content; a real Nest shows only what really happened.
const isTour = () => state.trial;
// Events from the start of today onward (the Board and Home only list what's still coming).
const upcoming = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return EVENTS.filter(canSee).filter(e => e.at >= t); };
const noEvents = '<p class="muted small" style="margin:6px 0 2px">Nothing coming up. Add an event or reminder on the Board.</p>';
const state = { trial: false, season: savedSeason, me: null, tab: 'home', chat: 'family', jfilter: 'all', jsum: 'week', screen: 'welcome', ttt: Array(9).fill(''), game: null, store: 'drive' };
const isKid = () => who(state.me).role === 'kid';

const AI_CHAT = [{ from: 'ai', text: 'Hi! 🌙 I\'m your AI Friend. Only what you type here comes to me. Your family chats never do.' }];
const parentNames = () => FAMILY.filter(m => m.role === 'parent').map(m => m.name).join(' & ') || 'parents';

// ---------- helpers ----------
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const av = (m, cls = '', dot = false) => `<span class="av ${cls}${m.photo ? ' pic' : ''}" style="--c:${m.c}${m.photo ? `;background-image:url('${m.photo}')` : ''}">${m.photo ? '' : animal(m.face)}${dot && m.on ? '<span class="on"></span>' : ''}</span>`;
const VIS = { family: ['fam', '👨‍👩‍👧 Family'], parents: ['par', '👪 Parents only'], me: ['me', '🔒 Just me'] };
// "Just us two" Nests (no kids) say "Us both" where a family Nest says "Family".
const isCouple = () => store.service?.nest?.kind === 'couple';
// Grown-ups only: a "Just us two" Nest, or a family Nest whose kids haven't joined yet. Then the kid parts
// (Parents chat, Chores, Kid rules, kids' location) stay out of the way; "Add a kid" stays in a family Nest.
const hasKids = () => FAMILY.some(m => m.role !== 'parent');
const adultsOnly = () => isCouple() || !hasKids();
function kindLabels() { VIS.family[1] = adultsOnly() ? '💞 Us both' : '👨‍👩‍👧 Family'; }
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
  <defs><linearGradient id="lgSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:color-mix(in srgb, var(--night) 80%, black)"/><stop offset="1" style="stop-color:var(--night-2)"/></linearGradient>
  <radialGradient id="lgGlow" cx=".5" cy=".55" r=".5"><stop offset="0" stop-color="#FFD27A" stop-opacity=".7"/><stop offset="1" stop-color="#FFD27A" stop-opacity="0"/></radialGradient></defs>
  <rect x="1" y="1" width="62" height="62" rx="18" fill="url(#lgSky)"/>
  <circle cx="50" cy="13" r="5" fill="#F5D27A"/><circle cx="52.5" cy="11.5" r="4.4" style="fill:color-mix(in srgb, var(--night) 85%, black)"/>
  <circle cx="11" cy="12" r="1.2" fill="#fff"/><circle cx="19" cy="7" r=".9" fill="#fff"/><circle cx="40" cy="7" r="1" fill="#fff"/><circle cx="8" cy="24" r=".9" fill="#fff"/><circle cx="57" cy="26" r="1" fill="#fff"/>
  <circle cx="32" cy="34" r="22" fill="url(#lgGlow)"/>
  <circle cx="20.5" cy="35" r="8.5" fill="#8FC1EA"/><circle cx="43.5" cy="35" r="8.5" fill="#E06371"/>
  <circle cx="32" cy="30" r="10.5" fill="#F5C15A"/>
  <path d="M21.6 28.5 Q22 17.5 32 17.2 Q42 17.5 42.4 28.5 Z" style="fill:var(--hat)"/><rect x="21.2" y="25.6" width="21.6" height="4" rx="2" fill="#FFFCF7"/>
  <circle cx="32" cy="16.2" r="3.2" fill="#FFFCF7"/>
  <circle cx="28.3" cy="32" r="1.6" fill="#22304A"/><circle cx="35.7" cy="32" r="1.6" fill="#22304A"/><path d="M30.2 34.6 L32 37 L33.8 34.6 Z" fill="#E8833A"/>
  <circle cx="17.6" cy="34" r="1.4" fill="#22304A"/><circle cx="23" cy="34" r="1.4" fill="#22304A"/>
  <circle cx="41" cy="34" r="1.4" fill="#22304A"/><circle cx="46.4" cy="34" r="1.4" fill="#22304A"/>
  <path d="M8 40 Q32 36 56 40 Q54 57.5 32 58.5 Q10 57.5 8 40 Z" fill="#A8714A"/>
  <path d="M11 46 Q32 43 53 46 M14 52 Q32 50 50 52" stroke="#7E5134" stroke-width="2" fill="none" stroke-linecap="round"/>
  <path d="M6.5 41 Q9 36 14 39 Q18 35 23 38.5 Q27.5 35.5 32 38.5 Q36.5 35.5 41 38.5 Q46 35 50 39 Q55 36 57.5 41 Q32 45.5 6.5 41 Z" style="fill:var(--cap)"/>
</svg>`;

// ---------- seasons ----------
// "auto" follows the calendar (northern hemisphere): Dec–Feb winter, Mar–May spring, Jun–Aug summer, Sep–Nov autumn.
const SEASONS = [['auto', '🗓️', 'Auto'], ['winter', '❄️', 'Winter'], ['spring', '🌸', 'Spring'], ['summer', '☀️', 'Summer'], ['autumn', '🍂', 'Autumn']];
const season = () => state.season !== 'auto' ? state.season : ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'][new Date().getMonth()];
// The theme's icon only: Aura Nest has no weather or location data, so it shows no temperature.
const SEASON_ICON = { winter: '❄️', spring: '🌷', summer: '☀️', autumn: '🍁' };
const todayText = () => new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };

// Gentle falling bits: snow in winter, petals in spring, bubbles in summer, leaves in autumn.
// Positions come from a fixed seed so the layout doesn't jump on every redraw.
function snow(n, seed = 7) {
  let x = seed; const r = () => (x = (x * 9301 + 49297) % 233280) / 233280;
  const se = season(), kind = { winter: '', spring: 'petal', summer: 'bubble', autumn: 'leaf' }[se];
  const cols = { spring: ['#F7B8CD', '#FBD3E0', '#FFFFFF'], autumn: ['#D9783A', '#C4553B', '#E1A23A', '#9A5878'] }[se];
  if (se === 'summer') n = Math.round(n / 2);
  return `<div class="snow" aria-hidden="true">${Array.from({ length: n }, () =>
    `<i class="${kind}" style="left:${(r() * 100).toFixed(1)}%;--s:${(2 + r() * 4).toFixed(1)}px;--d:${(6 + r() * 8).toFixed(1)}s;--dl:-${(r() * 12).toFixed(1)}s;--x:${(r() * 40 - 20).toFixed(0)}px${cols ? ';--pc:' + cols[Math.floor(r() * cols.length)] : ''}"></i>`).join('')}</div>`;
}
const SCENES = {
  winter: { sky: ['#1F2B52', '#4C5F98'], night: true, back: '#C3D3EA', front: '#EEF4FB', tree: 'pine', treeC: '#1F4B4E', cap: '#F4F8FC', roof: '#5B3A29' },
  spring: { sky: ['#7FC0EA', '#D3EEF8'], back: '#9FD08A', front: '#CBE9B6', tree: 'round', treeC: '#F4A9C2', cap: null, roof: '#B25D4A', flowers: ['#F7B8CD', '#FFFFFF', '#F5C15A'] },
  summer: { sky: ['#3EA6DE', '#B5E3F6'], back: '#79C46F', front: '#A9DA7E', tree: 'round', treeC: '#3F9B55', cap: null, roof: '#B25D4A', flowers: ['#F5B22E', '#EE6650'] },
  autumn: { sky: ['#5E3F66', '#E39A62'], night: true, dusk: true, back: '#C9A46A', front: '#E9CC97', tree: 'round', treeC: '#D9783A', cap: null, roof: '#6B3B2A', leaves: true },
};
function scene() {
  const se = season(), c = SCENES[se];
  const trees = c.tree === 'pine'
    ? `<g fill="${c.treeC}"><path d="M36 128 l12 -34 l12 34 z"/><path d="M58 126 l9 -26 l9 26 z"/><path d="M146 124 l10 -28 l10 28 z"/></g>
       <g fill="#F4F8FC"><path d="M43 102 l5 -8 l5 8 q-5 2 -10 0z"/><path d="M63 106 l4 -6 l4 6 q-4 2 -8 0z"/><path d="M151 104 l5 -8 l5 8 q-5 2 -10 0z"/></g>`
    : `<g fill="#6B4A33"><rect x="46" y="104" width="5" height="24"/><rect x="66" y="110" width="4" height="18"/><rect x="154" y="104" width="4" height="22"/></g>
       <g fill="${c.treeC}"><circle cx="48" cy="100" r="15"/><circle cx="68" cy="106" r="11"/><circle cx="156" cy="100" r="13"/></g>
       <g fill="#fff" opacity=".35"><circle cx="43" cy="95" r="5"/><circle cx="151" cy="96" r="4"/></g>`;
  const sky = c.night
    ? `${c.dusk ? '<circle cx="300" cy="104" r="20" fill="#F5C15A" opacity=".9"/>' : '<circle cx="318" cy="34" r="26" fill="#F5D27A" opacity=".12"/><circle cx="318" cy="34" r="13" fill="#F5D27A"/><circle cx="324" cy="30" r="11" fill="#22305C"/>'}
       <g fill="#fff" opacity=".8"><circle cx="40" cy="26" r="1.2"/><circle cx="120" cy="14" r="1"/><circle cx="200" cy="30" r="1.3"/><circle cx="260" cy="12" r="1"/><circle cx="160" cy="52" r=".9"/></g>`
    : `<circle cx="318" cy="36" r="34" fill="#FFF3B0" opacity=".35"/><circle cx="318" cy="36" r="18" fill="#FFD95A"/>
       <g fill="#fff" opacity=".9"><path d="M60 44 q8 -14 22 -6 q12 -8 20 4 q10 2 6 10 h-50 q-8 -4 2 -8z"/><path d="M190 30 q6 -10 16 -4 q9 -6 15 3 q8 2 4 8 h-38 q-6 -3 3 -7z"/></g>`;
  const flowers = c.flowers ? `<g>${Array.from({ length: 16 }, (_, i) => `<circle cx="${12 + i * 22 + (i % 3) * 5}" cy="${166 + (i % 4) * 5}" r="2.4" fill="${c.flowers[i % c.flowers.length]}"/>`).join('')}</g>` : '';
  const glow = c.night ? `<circle cx="268" cy="132" r="34" fill="url(#scWin)"/>` : '';
  const capRoof = c.cap ? `<path d="M226 113 Q248 96 270 82 Q292 96 314 113 Q300 108 290 111 Q280 106 270 110 Q258 105 248 110 Q238 106 226 113 Z" fill="${c.cap}"/>` : '';
  const smoke = se === 'winter' || se === 'autumn' ? '<path d="M290 74 q-8 -10 2 -18 q10 -8 2 -18" stroke="#fff" stroke-opacity=".45" stroke-width="4" fill="none" stroke-linecap="round"/>' : '';
  return `<svg class="bg" viewBox="0 0 360 190" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs><linearGradient id="scSky-${se}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.sky[0]}"/><stop offset="1" stop-color="${c.sky[1]}"/></linearGradient>
  <radialGradient id="scWin" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#FFD27A" stop-opacity=".85"/><stop offset="1" stop-color="#FFD27A" stop-opacity="0"/></radialGradient></defs>
  <rect width="360" height="190" fill="url(#scSky-${se})"/>${sky}
  <path d="M0 132 Q70 104 150 124 T360 112 V190 H0 Z" fill="${c.back}"/>${trees}${glow}
  <path d="M282 92 v-14 h10 v20" fill="#5B3A29"/>${smoke}
  <rect x="236" y="110" width="68" height="44" rx="3" fill="#7A4B33"/>
  <path d="M228 112 L270 84 L312 112 Z" fill="${c.roof}"/>${capRoof}
  <rect x="248" y="122" width="18" height="16" rx="2" fill="${c.night ? '#FFD27A' : '#CFE9F7'}"/><path d="M257 122 v16 M248 130 h18" stroke="#7A4B33" stroke-width="2"/>
  <rect x="276" y="128" width="14" height="26" rx="2" fill="#4A2D20"/>
  <path d="M0 160 Q90 138 190 156 T360 150 V190 H0 Z" fill="${c.front}"/>${flowers}
</svg>`;
}
const seasonPicker = () => `<div class="seasons">${SEASONS.map(([k, i, l]) => `<button data-season="${k}" class="${state.season === k ? 'on' : ''}"><span>${i}</span>${l}</button>`).join('')}</div>`;

// ---------- screens ----------
function welcome() {
  return `<div class="welcome">${snow(40, 3)}
    <div class="hero">${LOGO.replace('class="logo"', 'style="width:112px;height:112px;filter:drop-shadow(0 10px 24px #0006)"')}</div>
    <h1>Aura Nest</h1>${A.notice ? `<p class="notice" role="status">${esc(A.notice)}</p>` : ''}
    <p class="tag">Every family has an aura.<br>Aura Nest gives it a safe home.</p>
    <div class="promise">
      <div>🔐 <span>End-to-end encrypted. Even we can't read it.</span></div>
      <div>🚫 <span>No ads, ever. No tracking: a kid's location is shared only if a parent turns it on.</span></div>
      <div>☁️ <span>Kept in your private Aura cloud, with backups to <u>your</u> Google Drive or this device</span></div>
    </div>
    <button class="btn primary block" data-go="register">Create an account</button>
    <button class="btn block" data-go="signin">Sign in</button>
    <p class="muted small">Your name, email and a password. We’ll send a link to confirm your email.</p>
    <p class="muted small">Kids sign in with a username and passphrase on a device a parent set up. No email needed. <button class="link kidlink" data-go="kid">Kid sign-in</button></p>
    <div class="or"><span>or</span></div>
    <p class="muted small tourlabel">👀 Take a tour</p>
    <div class="row2"><button class="btn trial-btn" data-go="trial">👨‍👩‍👧 Family with kids</button><button class="btn trial-btn" data-go="trial" data-couple="1">💞 Just us two</button></div>
    <p class="muted small">Trial mode with made-up people. Nothing is saved or sent.</p>
  </div>`;
}

function home() {
  const me = who(state.me);
  const today = upcoming().slice(0, 3);
  const r = ANNOUNCE.reacts;
  // Anime look: a painted scene for the season (public/scenes, made for Aura Nest by the author with Google Gemini).
  const painted = look === 'anime';
  return `<div class="scene${painted ? ' painted' : ''}">${painted ? `<img class="bg" src="/scenes/${season()}.webp" alt="" width="960" height="540" decoding="async">${season() === 'winter' ? snow(14) : ''}` : scene() + snow(22)}<div class="txt"><p>${todayText()} · ${SEASON_ICON[season()]}</p><h2>${greeting()}, ${esc(me.name)} ${me.photo ? '' : animal(me.face)}</h2></div></div>
  <div class="family-row">${FAMILY.map(m => `<div class="m">${av(m, '', true)}<span>${m.id === state.me ? 'You' : m.name}</span></div>`).join('')}</div>
  <div class="pad stack" style="margin-top:12px">
    <div class="tiles">
      <button class="tile" data-tab="calls"><span class="ic" style="background:#DDF5EF">📞</span>Call</button>
      <button class="tile" data-tab="journal"><span class="ic" style="background:#FBE3E1">📒</span>Journal</button>
      <button class="tile" data-tab="play"><span class="ic" style="background:#FFF0C7">🎮</span>Play</button>
      <button class="tile" data-tab="board"><span class="ic" style="background:#E8F2FF">📅</span>Board</button>
    </div>
    ${ANNOUNCE.text ? `<div class="card announce"><span class="pin">📌</span>
      <span class="chip fam">📣 From ${who(ANNOUNCE.by).name}</span>
      <p>${esc(ANNOUNCE.text)}</p>
      <div class="reacts">${Object.entries(r).map(([e, ids]) => `<button data-react="${e}" class="${ids.includes(state.me) ? 'mine' : ''}">${e} ${ids.length || ''}</button>`).join('')}</div>
    </div>` : ''}
    ${homeTools()}
    <div class="card">
      <div class="sec-title" style="margin-top:0"><h2>Coming up</h2><button class="link" data-tab="board">See all</button></div>
      ${today.length ? today.map(e => `<div class="today-item"><span class="when">${e.mon} ${e.d}</span><span class="what">${esc(e.title)}<br><span class="muted small">${esc(e.sub)}</span></span></div>`).join('') : noEvents}
    </div>
    ${homeRecap()}
  </div>`;
}

function chat() {
  const tabs = isKid() ? [['family', '👨‍👩‍👧 Family']] : adultsOnly() ? [['family', '💞 Us'], ['ai', '✨ AI Friend']] : [['family', '👨‍👩‍👧 Family'], ['parents', '👪 Parents'], ['ai', '✨ AI Friend']];
  if (adultsOnly() && state.chat === 'parents') state.chat = 'family';
  if (isKid() && state.chat !== 'family') state.chat = 'family';
  let body;
  if (state.chat === 'ai' && isTour()) {
    // The tour has no account, so it never calls the real AI and shows no made-up replies.
    return `<div class="pad" style="padding-top:6px"><div class="seg">${tabs.map(([k, l]) => `<button data-chat="${k}" class="${state.chat === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div class="pad"><div class="card tryai"><div class="big">✨</div><h3>Try AI Friend in your own Nest</h3>
      <p class="muted">Create an account and sign in to try it. Only what you type to AI Friend goes to the AI. Your family chats never do.</p>
      <button class="btn primary block" data-go="tryAi" data-to="register">Create an account</button>
      <button class="btn block" data-go="tryAi" data-to="signin">Sign in</button></div></div>`;
  }
  if (state.chat === 'ai') {
    body = `<div class="ai-note">✨ AI Friend chats go to the AI to get a reply. Family chats never do.</div>
      <div class="msgs">${AI_CHAT.map(m => m.from === 'ai'
        ? `<div class="msg ai"><span class="av sm" style="--c:#6FA8DC">✨</span><div class="bub"><div class="who" style="--c:#2763A8">AI Friend</div>${esc(m.text)}</div></div>`
        : bubble({ ...m, t: '' })).join('')}</div>`;
  } else {
    const list = MESSAGES.filter(m => m.vis === state.chat && canSee(m));
    body = `<div class="lockbar">🔐 End-to-end encrypted. Only ${state.chat === 'parents' ? esc(parentNames()) : adultsOnly() ? 'the two of you' : 'your family'} can read these.</div>
      <div class="msgs">${list.map(bubble).join('')}</div>`;
  }
  return `<div class="pad" style="padding-top:6px"><div class="seg">${tabs.map(([k, l]) => `<button data-chat="${k}" class="${state.chat === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
  ${body}
  <form class="composer" id="send">${state.chat === 'ai' ? '' : '<label class="circle" title="Send a photo or video" aria-label="Send a photo or video">📷<input type="file" id="chatMedia" accept="image/*,video/*" hidden></label>'}
    <input id="msgIn" placeholder="${state.chat === 'ai' ? 'Talk to your AI Friend…' : 'Message'}" autocomplete="off"><button class="circle go" title="Send">➤</button></form>`;
}
function bubble(m) {
  const p = who(m.from), mine = m.from === state.me;
  return `<div class="msg ${mine ? 'mine' : ''}">${av(p, 'sm')}<div class="bub">${mine ? '' : `<div class="who" style="--c:${p.c}">${p.name}</div>`}
    ${m.media ? mediaThumb(m.media, `m:${m.id}`) : ''}${esc(m.text)}${m.photo && !m.media ? `<div class="ph">${m.photo}</div>` : ''}${m.t ? `<div class="t">${m.t} ✓✓</div>` : ''}</div></div>`;
}

function calls() {
  const others = FAMILY.filter(m => m.id !== state.me);
  return `<div class="pad stack" style="padding-top:8px">
    ${FAMILY.length < 3 && !isTour() ? '' : `<button class="card bigcall" data-call="group" style="width:100%;text-align:left"><div class="stackav">${FAMILY.map(m => av(m, 'sm')).join('')}</div>
      <div><h3>Family call</h3><span class="small" style="font-weight:700">Everyone on video, up to 4</span></div></button>`}
    <div class="card" style="padding:4px 12px">
      ${others.map(m => `<div class="callrow">${av(m, '', true)}<div class="nm">${m.name}<small>${m.on ? 'Online now' : isTour() ? 'Last seen 2h ago' : ''}</small></div>
        <button class="callbtn" data-call="voice:${m.id}" title="Voice call">📞</button><button class="callbtn v" data-call="video:${m.id}" title="Video call">🎥</button></div>`).join('')}
    </div>
    ${isTour() ? `<div class="card"><h3 style="font-size:17px">Recent</h3>
      <div class="today-item"><span class="when">🎥</span><span class="what">Grandma's Nest call<br><span class="muted small">Sun · 24 min</span></span></div>
      <div class="today-item"><span class="when">📞</span><span class="what">Dad<br><span class="muted small">Yesterday · 6 min</span></span></div>
      <div class="today-item"><span class="when">↙️</span><span class="what" style="color:#E2483D">Missed: Anya<br><span class="muted small">Mon 3:12 PM</span></span></div>
    </div>` : `<div class="card"><h3 style="font-size:17px">Recent</h3><p class="muted small" style="margin:6px 0 2px">No calls yet. Only the people in your Nest can call you.</p></div>`}
    <p class="muted small" style="text-align:center">🔐 Calls go straight between your devices and are end-to-end encrypted.${isTour() ? (isKid() ? '' : ' Screen sharing is in the call menu.') : ' Allow the microphone and camera when your browser asks.'}</p>
  </div>`;
}

// ---------- family recap: AI writes it only when everyone says yes (src/services/recap.js) ----------
function recapTick() { // re-read now and then, so answers from other phones show up
  if (Date.now() - (state.recapAt || 0) < 8000) return;
  state.recapAt = Date.now();
  store.refreshRecap().then(refreshView);
}
const nameOf = id => esc(who(id)?.name || "Someone");
function homeRecap() {
  recapTick();
  const R = RECAP.info;
  if (!R) return '';
  if (R.done) return `<div class="card recap"><span class="chip ai">✨ Family recap</span><p>${esc(R.recap.data.summary)}</p>
    <p class="muted small" style="margin-top:8px">Made with everyone's yes, from the entries each of you chose.</p></div>`;
  if (!R.mine) return `<div class="card recap"><span class="chip ai">✨ Family recap</span>
    <p>${R.isMine ? 'You asked' : `${nameOf(R.recap.author)} asked`} for a family recap of this week. It only happens if everyone says yes.</p>
    <button class="btn block" data-tab="journal">Answer in Journal</button></div>`;
  return '';
}
function recapCard() {
  recapTick();
  const R = RECAP.info, kid = isKid();
  const chip = '<span class="chip ai">✨ Family recap</span>';
  if (!R) {
    if (kid) return '';
    return `<div class="card recap">${chip}
      <p>Once a week, AI can write a short, warm recap of your family's week. It only happens if <b>everyone</b> says yes, and each person picks which of their own Family entries it may read.</p>
      <button class="btn primary block" data-recap="start">Ask the family for this week's recap</button></div>`;
  }
  if (R.done) return `<div class="card recap">${chip}<p>${esc(R.recap.data.summary)}</p>
    <p class="muted small" style="margin-top:8px">🔐 Made with everyone's yes, from ${R.recap.data.entries || 0} entr${R.recap.data.entries === 1 ? 'y' : 'ies'} you chose. Saved encrypted for your family. The AI kept nothing.</p>
    ${kid ? '' : '<button class="btn block" data-recap="start" style="margin-top:8px">Ask for a new recap</button>'}</div>`;
  const people = R.people.map(p => {
    const c = p.answer === 'yes' ? `<span class="chip fam">✅ Yes${p.count ? ` · ${p.count} entr${p.count === 1 ? 'y' : 'ies'}` : ''}</span>` : p.answer === 'no' ? '<span class="chip me">❌ No</span>' : '<span class="chip">⏳ Waiting</span>';
    return `<div class="mem">${av(who(p.id), 'sm')}<span class="nm" style="font-size:15px">${p.id === state.me ? 'You' : nameOf(p.id)}</span>${c}</div>`;
  }).join('');
  let mine;
  if (!R.mine) {
    const picks = RECAP.choices.length
      ? RECAP.choices.map(e => `<label class="pickrow"><input type="checkbox" name="rc" value="${esc(e.id)}" checked> ${esc(e.data.title || e.data.note || 'Entry')} ${e.data.mood || ''}</label>`).join('')
      : '<p class="muted small">You have no Family entries from this week. You can still say yes.</p>';
    mine = `<div class="recap-ask"><b>${kid ? 'Can the AI read these to make the family recap?' : 'Which of your Family entries may the AI read?'}</b>
      <p class="muted small">${kid ? 'Untick anything you want to keep out. Saying no is okay too!' : 'Only what you tick. Your Parents-only and private entries are never included.'}</p>
      ${picks}<div class="btnrow"><button class="btn primary" data-recap="yes">${RECAP.choices.length ? 'Yes, use these ✨' : 'Yes ✨'}</button><button class="btn" data-recap="no">No thanks</button></div></div>`;
  } else mine = `<p class="muted small" style="margin:8px 0 0">You said ${R.mine.rec.answer === 'yes' ? 'yes' : 'no'}. <button class="link" data-recap="takeback">Change my answer</button></p>`;
  let next = '';
  if (R.someoneNo) next = `<p style="margin:10px 0 0">Someone said no, so there's no recap this time. That's okay 💛</p>`;
  else if (R.everyoneYes) next = R.isMine
    ? (isTour() ? `<p style="margin:10px 0 6px"><b>Everyone said yes!</b> Create an account and sign in to make real recaps.</p><button class="btn primary block" data-go="tryAi" data-to="register">Create an account</button>`
      : '<button class="btn primary block" data-recap="make" style="margin-top:10px">Everyone said yes: make the recap ✨</button>')
    : `<p style="margin:10px 0 0"><b>Everyone said yes!</b> Waiting for ${nameOf(R.recap.author)} to make it.</p>`;
  return `<div class="card recap">${chip}
    <p>${R.isMine ? 'You asked' : `${nameOf(R.recap.author)} asked`} for a recap of this week. The AI writes it only if everyone says yes.</p>
    <div class="recap-people">${people}</div>${mine}${next}
    ${R.isMine ? '<p class="small" style="margin:8px 0 0"><button class="link" data-recap="cancel">Cancel this recap</button></p>' : ''}</div>`;
}
async function onRecap(action, el) {
  const ids = [...document.querySelectorAll('input[name=rc]:checked')].map(x => x.value);
  const label = el.innerHTML; el.disabled = true; el.innerHTML = 'One moment…';
  try {
    await store.recap(action, ids);
    state.recapAt = Date.now(); refreshView();
    toast({ start: 'Asked the family ✨ Everyone answers in Journal.', yes: 'Thanks! You said yes 💛', no: 'Okay, you said no.', takeback: 'Answer taken back. You can answer again.', cancel: 'Recap cancelled.', make: 'Your family recap is ready ✨' }[action]);
  } catch (e) { toast(e.message); if (el.isConnected) { el.disabled = false; el.innerHTML = label; } }
}

// ---------- family tools: groceries & meals, check-ins, chores & stars, time capsules, kids' location ----------
// (src/services/family-tools.js). Read now and then so changes from other phones show up.
const T = { groceries: [], plan: null, checkins: [], capsules: [], chores: [], stars: {}, rules: [], locs: {} };
function toolsTick() {
  if (Date.now() - (state.toolsAt || 0) < 8000) return;
  state.toolsAt = Date.now();
  loadTools().then(refreshView);
}
async function loadTools() {
  const svc = store.service;
  if (!svc?.nest || svc.nest.pending) return;
  try {
    const [groceries, plan, checkins, capsules, chores, stars, rules] = await Promise.all([tools.groceries(svc), tools.mealPlan(svc),
      tools.recentCheckIns(svc), tools.capsules(svc), tools.chores(svc), tools.starsThisWeek(svc), svc.list('KidRule')]);
    const parent = svc.me.role === 'parent';
    const locs = parent ? await tools.kidLocations(svc) : {};
    const asks = parent ? Object.fromEntries(await Promise.all(kidsInNest().map(async k => [k.id, await tools.openAsk(svc, k.id)]))) : {};
    const myAsk = parent ? null : await tools.openAsk(svc);
    Object.assign(T, { groceries, plan, checkins, capsules, chores, stars, rules, locs, asks, myAsk });
    if (myAsk && rules.some(r => r.rec.rule === 'location' && r.rec.kidId === svc.me.id)) shareLocationTick(true);
  } catch { /* shown next time */ }
}
const reloadTools = async () => { state.toolsAt = Date.now(); await loadTools(); refreshView(); };
const locationOnFor = id => T.rules.some(r => r.rec.rule === 'location' && r.rec.kidId === id);
const ago = iso => { const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : when(new Date(iso)); };
const clock = iso => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const kidsInNest = () => FAMILY.filter(m => m.role !== 'parent');

// Kids' location: while a parent has it on and Aura Nest is open on the kid's phone, share every 2 minutes.
// Never in the tour, never on a parent's phone, and nothing at all while it's off.
function shareLocationTick(asked = false) {
  const svc = store.service;
  if (state.trial || state.screen !== 'app' || !svc?.nest || !isKid() || !locationOnFor(state.me) || !navigator.geolocation) return;
  if (asked && state.sharingAsk) return;
  state.sharingAsk = asked;
  navigator.geolocation.getCurrentPosition(
    p => { state.locErr = ''; tools.shareLocation(svc, p.coords).then(() => { if (asked) { T.myAsk = null; toast('📍 Shared where you are with your parents'); } }).catch(() => {}).finally(() => { state.sharingAsk = false; }); },
    e => { state.sharingAsk = false; state.locErr = e.code === 1 ? 'Location is blocked on this phone. Ask a parent to help turn it on.' : ''; },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
}
setInterval(shareLocationTick, 120000);

function homeTools() {
  toolsTick();
  const kid = isKid(), mine = T.stars[state.me];
  const places = tools.PLACES.slice(1).map(p => `<button class="pill" data-checkin="${esc(p)}">${esc(p)}</button>`).join('');
  const checkins = T.checkins.map(c => `<div class="today-item"><span class="when">${clock(c.createdAt)}</span><span class="what">${av(who(c.author), 'xs')} ${c.author === state.me ? 'You' : nameOf(c.author)} ${c.data.place === 'Home' ? 'got home safe' : `got to ${esc(c.data.place)}`} ✅</span></div>`).join('');
  const kidLocs = kid ? '' : kidsInNest().filter(k => locationOnFor(k.id)).map(k => {
    const l = T.locs[k.id];
    const ask = T.asks?.[k.id];
    return `<div class="today-item"><span class="when">📍</span><span class="what">${esc(k.name)}${l ? ` · seen ${ago(l.data.at)}${l.data.accuracy ? ` <span class="muted small">(±${l.data.accuracy} m)</span>` : ''}<br><a class="link" href="${tools.mapLink(l.data)}" target="_blank" rel="noopener noreferrer">Open on a map ↗</a>`
      : `<br><span class="muted small">Not shared yet. It shares while Aura Nest is open on ${esc(k.name)}'s phone.</span>`}
      <br>${ask ? `<span class="muted small">⏳ Asked ${ago(ask.createdAt)}. Waiting for ${esc(k.name)}'s phone.</span>` : `<button class="pill" data-askloc="${k.id}" style="margin-top:6px">📍 Where are you, ${esc(k.name)}?</button>`}</span></div>`;
  }).join('');
  return `${kid && mine?.stars ? `<div class="kidbanner"><span class="star">⭐</span><span>${mine.stars} star${mine.stars === 1 ? '' : 's'} this week! Great job, ${esc(who(state.me).name)}.</span></div>` : ''}
    ${kid && locationOnFor(state.me) ? `<div class="locbadge">📍 Your mom and dad can see where you are while Aura Nest is open.${state.locErr ? `<br><b>${esc(state.locErr)}</b>` : ''}</div>` : ''}
    <div class="card"><div class="sec-title" style="margin-top:0"><h2>Home safe</h2></div>
      <button class="btn primary block homesafe" data-checkin="Home">✅ I'm home safe</button>
      <div class="pills">${places}</div>
      ${checkins || '<p class="muted small" style="margin:8px 0 0">One tap tells your family you got there. No tracking, just a quick "I\'m here".</p>'}
    </div>
    ${kidLocs ? `<div class="card"><h3 style="font-size:17px">Where the kids are</h3>${kidLocs}<p class="muted small" style="margin:6px 0 0">🔐 Only parents see this, end-to-end encrypted. Turn it on or off in My Nest → Kid rules.</p></div>` : ''}`;
}

function boardTabs() {
  const tabs = [['cal', '📅 Calendar'], ['shop', '🛒 Shopping'], ...(adultsOnly() ? [] : [['chores', '⭐ Chores']]), ['caps', '💌 Letters']];
  if (adultsOnly() && state.boardTab === 'chores') state.boardTab = 'cal';
  return `<div class="pad" style="padding-top:6px"><div class="seg segs">${tabs.map(([k, l]) => `<button data-board="${k}" class="${state.boardTab === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
}

function shopping() {
  toolsTick();
  const list = T.groceries, plan = T.plan, parent = !isKid();
  const rows = list.map(i => `<div class="gitem ${i.done ? 'done' : ''}">
      <button class="tick" data-g="${i.done ? 'untick' : 'tick'}" data-id="${i.id}" aria-label="${i.done ? 'Not got' : 'Got it'}">${i.done ? '✅' : '⬜'}</button>
      <span class="nm">${esc(i.data.text)}<small>${i.done ? `Got it · ${i.done.author === state.me ? 'you' : nameOf(i.done.author)}` : `Added by ${i.author === state.me ? 'you' : nameOf(i.author)}`}</small></span>
      ${i.author === state.me && !i.done ? `<button class="x" data-g="del" data-id="${i.id}" aria-label="Remove">✕</button>` : ''}</div>`).join('');
  const busy = upcoming().filter(e => e.at - Date.now() < 7 * 864e5 && e.at.getHours() >= 15).map(e => e.at.toLocaleDateString('en', { weekday: 'short' }));
  const planCard = `<div class="card"><div class="sec-title" style="margin-top:0"><h2>This week's dinners</h2>${plan?.data.sample ? '<span class="chip">Sample</span>' : ''}</div>
    ${plan ? `<div class="meals">${plan.data.days.map(d => `<div><b>${d.day}</b><span>${esc(d.meal)}</span></div>`).join('')}</div>
      ${plan.data.shopping?.length ? `<button class="btn block" data-g="addplan" style="margin-top:10px">＋ Add ${plan.data.shopping.length} ingredients to the list</button>` : ''}` : '<p class="muted small">No plan yet.</p>'}
    ${parent ? (isTour() ? `<p class="muted small" style="margin:10px 0 6px">✨ AI can plan your week's dinners and the shopping. Create an account and sign in to try it.</p><button class="btn block" data-go="tryAi" data-to="register">Create an account</button>`
      : `<form id="fMeals" class="authform" style="margin-top:10px" novalidate>${field('Wishes for this week (optional)', 'name="wishes" placeholder="e.g. no mushrooms, one fish night, cheap"')}${errLine}
        <input type="hidden" name="busy" value="${[...new Set(busy)].join(',')}"><button class="btn primary block">✨ Plan this week's dinners with AI</button></form>
        <p class="muted small" style="margin:6px 0 0">The AI only gets how many of you there are, the kids' ages, which evenings are busy${busy.length ? ` (${[...new Set(busy)].join(', ')})` : ''} and your wishes. Never your calendar, list or chats.</p>`) : ''}
  </div>`;
  return `<div class="pad stack" style="padding-top:4px">
    <form class="card addrow" id="fGrocery" novalidate><input name="item" placeholder="We're out of… milk, eggs" autocomplete="off" maxlength="300"><button class="btn primary">Add</button>${errLine}</form>
    <div class="card">${rows || '<p class="muted small" style="margin:0">The list is empty. Add what you\'re out of and everyone sees it.</p>'}</div>
    ${planCard}</div>`;
}

function choresView() {
  toolsTick();
  const parent = !isKid();
  const starRows = FAMILY.filter(m => T.stars[m.id]).map(m => `<div class="mem">${av(m, 'sm')}<span class="nm" style="font-size:15px">${m.id === state.me ? 'You' : esc(m.name)}</span><span class="chip star">⭐ ${T.stars[m.id].stars}</span></div>`).join('');
  const rows = T.chores.filter(c => parent || c.data.forId === 'anyone' || c.data.forId === state.me).map(c => {
    const mineDone = c.doneBy.find(d => d.author === state.me), forMe = c.data.forId === 'anyone' || c.data.forId === state.me;
    const doneTxt = c.doneBy.length ? `Done by ${c.doneBy.map(d => d.author === state.me ? 'you' : nameOf(d.author)).join(', ')}` : '';
    return `<div class="gitem ${c.doneBy.length && c.data.forId !== 'anyone' ? 'done' : ''}">
      ${forMe ? `<button class="tick" data-c="${mineDone ? 'untick' : 'tick'}" data-id="${c.id}">${mineDone ? '✅' : '⬜'}</button>` : '<span class="tick">👀</span>'}
      <span class="nm">${esc(c.data.title)} <span class="stars">${'⭐'.repeat(c.data.stars)}</span><small>${c.data.forId === 'anyone' ? 'Anyone' : `For ${c.data.forId === state.me ? 'you' : nameOf(c.data.forId)}`} · ${tools.REPEATS[c.data.repeat]}${doneTxt ? ` · ${doneTxt}` : ''}</small></span>
      ${c.author === state.me ? `<button class="x" data-c="del" data-id="${c.id}" aria-label="Remove">✕</button>` : ''}</div>`;
  }).join('');
  const kids = kidsInNest();
  return `<div class="pad stack" style="padding-top:4px">
    <div class="card"><h3 style="font-size:17px">Stars this week</h3>${starRows || '<p class="muted small" style="margin:4px 0 0">No stars yet this week. Tick a chore to earn some!</p>'}
      <p class="muted small" style="margin:6px 0 0">⭐ Stars go into the family recap, for everyone who says yes to it.</p></div>
    <div class="card">${rows || '<p class="muted small" style="margin:0">No chores yet.</p>'}</div>
    ${parent ? `<form class="card authform" id="fChore" novalidate><h3 style="font-size:17px">＋ Add a chore</h3>
      ${field('Chore', 'name="title" required maxlength="60" placeholder="e.g. Feed the cat"')}
      <div class="row3"><label class="fld"><span>Stars</span><select name="stars">${[1, 2, 3, 4, 5].map(n => `<option value="${n}" ${n === 2 ? 'selected' : ''}>${'⭐'.repeat(n)}</option>`).join('')}</select></label>
      <label class="fld"><span>For</span><select name="forId"><option value="anyone">Anyone</option>${kids.map(k => `<option value="${k.id}">${esc(k.name)}</option>`).join('')}</select></label>
      <label class="fld"><span>How often</span><select name="repeat">${Object.entries(tools.REPEATS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label></div>
      ${errLine}<button class="btn primary block">Add chore</button></form>` : ''}</div>`;
}

function capsulesView() {
  toolsTick();
  const rows = T.capsules.map(c => {
    const mineToOpen = c.rec.forId === state.me || c.author === state.me;
    const day = new Date(c.rec.openOn + 'T12:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    return `<div class="capsule ${c.ready ? 'ready' : ''}"><span class="env">${c.ready ? '💌' : '🔒'}</span>
      <span class="nm"><b>${esc(c.data.title)}</b><small>For ${c.rec.forId === state.me ? 'you' : nameOf(c.rec.forId)} · from ${c.author === state.me ? 'you' : nameOf(c.author)} · ${c.ready ? 'ready to open' : `opens ${day}`}</small></span>
      ${c.ready && mineToOpen ? `<button class="btn primary" data-cap="open" data-id="${c.id}">Open</button>` : ''}</div>`;
  }).join('');
  return `<div class="pad stack" style="padding-top:4px">
    <div class="card"><h3 style="font-size:17px">💌 Time capsule letters</h3>
      <p class="muted small" style="margin:4px 0 10px">Write a letter today, for a day far away: a 10th birthday, a first day of school. It's locked twice: end-to-end encrypted, and sealed by Aura Nest until that day. Nobody can open it early, not even you.</p>
      ${rows || '<p class="muted small">No letters yet.</p>'}</div>
    ${isKid() ? '' : '<button class="btn primary block" data-cap="write">✍️ Write a time capsule letter</button>'}</div>`;
}

function openWriteCapsule() {
  const tomorrow = tools.localDay(new Date(Date.now() + 864e5));
  const w = sheet(`<h2>✍️ A letter for later</h2>
    <form class="authform" novalidate>
      <label class="fld"><span>For</span><select name="forId">${FAMILY.map(m => `<option value="${m.id}" ${m.role !== 'parent' ? 'selected' : ''}>${m.id === state.me ? 'Me' : esc(m.name)}</option>`).join('')}</select></label>
      ${field('Opens on', `name="openOn" type="date" min="${tomorrow}" required`, 'For example their 10th or 18th birthday.')}
      ${field('Title', 'name="title" maxlength="80" placeholder="For your 10th birthday 🎂"')}
      <label class="fld"><span>Your letter</span><textarea name="letter" rows="7" maxlength="20000" required placeholder="Dear…"></textarea></label>
      <p class="muted small">📷 Photos and videos in letters are coming soon.</p>${errLine}
      <div style="display:flex;gap:10px"><button type="button" class="btn" style="flex:1" data-close>Cancel</button><button class="btn primary" style="flex:2">Seal it 🔒</button></div></form>`);
  const f = w.querySelector('form');
  f.addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); busy(f, async () => {
    if (isTour()) throw new Error('Create an account and sign in to write real letters. The tour can\'t seal them.');
    const v = Object.fromEntries(new FormData(f));
    await tools.writeCapsule(store.service, v);
    w.remove(); await reloadTools(); toast(`Sealed until ${v.openOn} 🔒`);
  }); });
}
async function openCapsuleLetter(id, el) {
  const c = T.capsules.find(x => x.id === id); if (!c) return;
  el.disabled = true;
  try {
    const text = await tools.openCapsule(store.service, c);
    sheet(`<h2>💌 ${esc(c.data.title)}</h2><p class="muted small">From ${c.author === state.me ? 'you' : nameOf(c.author)}, written ${new Date(c.createdAt).toLocaleDateString()}</p>
      <div class="letter">${esc(text).replace(/\n/g, '<br>')}</div><button class="btn block" data-close>Close</button>`);
  } catch (e) { toast(e.message); } finally { if (el.isConnected) el.disabled = false; }
}

async function onTool(kind, action, id, el) {
  const svc = store.service;
  const label = el.innerHTML; el.disabled = true;
  try {
    if (kind === 'g') {
      const item = T.groceries.find(i => i.id === id);
      if (action === 'tick') await tools.tickItem(svc, item);
      if (action === 'untick') await tools.untickItem(svc, item);
      if (action === 'del') await tools.removeItem(svc, item);
      if (action === 'addplan') { const added = await tools.addItems(svc, T.plan.data.shopping.join(',')); toast(added.length ? `Added ${added.length} to the list 🛒` : 'They\'re all on the list already'); }
    }
    if (kind === 'c') {
      const chore = T.chores.find(c => c.id === id);
      if (action === 'tick') { await tools.tickChore(svc, chore); toast(`+${chore.data.stars} ⭐ Nice work!`); }
      if (action === 'untick') await tools.untickChore(svc, chore);
      if (action === 'del') await tools.removeChore(svc, chore);
    }
    if (kind === 'checkin') { await tools.checkIn(svc, action); toast(action === 'Home' ? 'Your family knows you\'re home safe ✅' : `Checked in: ${action} ✅`); }
    if (kind === 'askloc') {
      if (isTour()) throw new Error('In the tour nobody can answer. In your own Nest, their phone answers by itself while Aura Nest is open.');
      const r = await tools.askLocation(svc, id);
      toast(r.notified ? `Asked ${nameOf(id)} 📍 Their phone got a notification.` : `Asked ${nameOf(id)} 📍 It updates as soon as Aura Nest is open on their phone.`);
    }
    if (kind === 'loc') { await tools.setLocation(svc, id, action === 'on'); toast(action === 'on' ? `Location on. ${nameOf(id)} will see that it's on.` : 'Location sharing is off.'); }
    await reloadTools();
  } catch (e) { toast(e.message); }
  finally { if (el.isConnected) { el.disabled = false; el.innerHTML = label; } }
}

function kidRulesLocation() {
  const kids = kidsInNest();
  if (!kids.length) return '';
  return kids.map(k => { const on = locationOnFor(k.id); return `<div class="mem"><span class="nm" style="font-size:15px">📍 ${esc(k.name)}'s location for parents</span>
    <button class="chip ${on ? 'fam' : 'me'}" data-loc="${on ? 'off' : 'on'}" data-id="${k.id}">${on ? 'On · turn off' : 'Off · turn on'}</button></div>`; }).join('') +
    '<p class="muted small" style="margin:6px 0 0">📍 Shares while Aura Nest is open on their phone, every 2 minutes, end-to-end encrypted for parents only. They always see that it\'s on. Only the latest place is kept.</p>';
}

function journal() {
  const filters = [['all', 'Everyone'], ['mine', 'Mine'], ...FAMILY.filter(m => m.id !== state.me && !(isKid() && m.role === 'parent' && false)).map(m => [m.id, m.name])];
  const list = ENTRIES.filter(canSee).filter(e => state.jfilter === 'all' || (state.jfilter === 'mine' ? e.by === state.me : e.by === state.jfilter));
  return `<div class="pad stack" style="padding-top:8px">
    <div class="make">
      <button data-new="text"><span class="ic">✏️</span>Write</button><button data-new="photo"><span class="ic">📷</span>Photo</button>
      <button data-new="voice"><span class="ic">🎙️</span>Voice</button><button data-new="video"><span class="ic">🎬</span>Video</button>
    </div>
    ${recapCard()}
    <div class="seg" style="overflow-x:auto">${filters.map(([k, l]) => `<button data-jf="${k}" class="${state.jfilter === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${list.length ? list.map(entryCard).join('') : '<p class="muted" style="text-align:center;margin-top:30px">Nothing here yet 🌱</p>'}
  </div>`;
}
function entryCard(e) {
  const p = who(e.by);
  const thumb = e.kind === 'voice' ? `<div class="thumb" style="background:#F6EEFA">🎙️</div>`
    : e.kind === 'text' ? `<div class="thumb" style="background:#FFF3D6">✏️</div>`
    : e.media ? `<button class="thumb" data-media="e:${e.id}" aria-label="Open the ${e.media.kind}" style="background:#eee center/cover url('${e.media.thumb}')">${e.media.kind === 'video' ? '<span class="play">▶</span>' : ''}</button>`
    : e.photo ? `<div class="thumb" style="background:#eee center/cover url('${e.photo}')"></div>`
    : `<div class="thumb" style="background:${e.bg}">${e.thumb || '📷'}${e.kind === 'video' ? '<span style="position:absolute;font-size:20px">▶️</span>' : ''}</div>`;
  return `<div class="card entry" style="position:relative">${thumb}<div class="body">
    <div class="meta">${av(p, 'sm')} <b style="color:${p.c}">${p.id === state.me ? 'You' : p.name}</b> · ${e.when} · ${e.mood}</div>
    <h3>${esc(e.title)}</h3><p>${esc(e.note)}</p>
    ${e.kind === 'voice' ? `<div class="wave">${Array.from({ length: 34 }, (_, i) => `<i style="height:${6 + Math.round(Math.abs(Math.sin(i * 1.7)) * 16)}px"></i>`).join('')}<span class="small muted" style="margin-left:6px">${e.len}</span></div>` : ''}
    <div style="margin-top:6px">${visChip(e.vis)}</div></div></div>`;
}

function board() {
  state.boardTab ??= 'cal';
  if (adultsOnly() && state.boardTab === 'chores') state.boardTab = 'cal';
  if (state.boardTab !== 'cal') return boardTabs() + { shop: shopping, chores: choresView, caps: capsulesView }[state.boardTab]();
  return boardTabs() + calendarView();
}
function calendarView() {
  const evs = EVENTS.filter(canSee), now = new Date();
  state.cal ??= { y: now.getFullYear(), m: now.getMonth() };
  const { y, m } = state.cal;
  const lead = new Date(y, m, 1).getDay(), inMonth = new Date(y, m + 1, 0).getDate(), prevLast = new Date(y, m, 0).getDate();
  const isThisMonth = y === now.getFullYear() && m === now.getMonth();
  const days = [];
  for (let i = lead - 1; i >= 0; i--) days.push(`<div class="d out">${prevLast - i}</div>`);
  for (let d = 1; d <= inMonth; d++) {
    const dots = evs.filter(e => e.at.getFullYear() === y && e.at.getMonth() === m && e.at.getDate() === d).map(e => `<i style="background:${e.dot}"></i>`).join('');
    days.push(`<div class="d ${isThisMonth && d === now.getDate() ? 'today' : ''}">${d}${dots ? `<span class="dots">${dots}</span>` : ''}</div>`);
  }
  for (let i = 1; days.length % 7; i++) days.push(`<div class="d out">${i}</div>`);
  const title = new Date(y, m, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const soon = upcoming();
  return `<div class="pad stack" style="padding-top:8px">
    ${ANNOUNCE.text ? `<div class="card announce"><span class="pin">📌</span><span class="chip fam">📣 Announcement · ${esc(who(ANNOUNCE.by).name)}</span><p>${esc(ANNOUNCE.text)}</p></div>` : ''}
    <div class="card"><div class="sec-title" style="margin-top:0"><h2>${title}</h2><div class="calnav">${isThisMonth ? '' : '<button data-calnav="0">Today</button>'}<button data-calnav="-1" aria-label="Previous month">‹</button><button data-calnav="1" aria-label="Next month">›</button></div></div>
      <div class="cal">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(d => `<div class="dow">${d}</div>`).join('')}${days.join('')}</div></div>
    <div class="card"><h2 style="font-size:19px;margin-bottom:4px">Coming up</h2>
      ${soon.length ? soon.map(e => `<div class="ev"><div class="date">${e.mon}<b>${e.d}</b></div><div class="info"><b>${esc(e.title)}</b><br><span class="muted small">${esc(e.sub)}</span>${e.count ? `<div class="count">🎈 ${e.count}</div>` : ''}</div>${e.vis === 'parents' ? visChip('parents') : ''}</div>`).join('') : noEvents}
    </div>
    <div style="display:flex;gap:10px"><button class="btn primary" style="flex:1" data-new="event">＋ Event or reminder</button>${isKid() ? '' : '<button class="btn" style="flex:1" data-new="announce">📣 Announce</button>'}</div>
  </div>`;
}

function play() {
  if (state.game === 'ttt') return ttt();
  if (state.game === 'doodle') return doodle.view();
  return `<div class="pad stack" style="padding-top:8px">
    <div class="games">
      <button class="game" data-game="doodle" style="background:linear-gradient(135deg,#D94F5C,#8C6BB1)"><span class="ic">✏️</span><span><b>Doodle & Guess</b><br><small>AI picks a word, you draw, everyone guesses</small></span></button>
      <button class="game" data-game="ttt" style="background:linear-gradient(135deg,#4C7FB8,#6B5FB0)"><span class="ic">⭕</span><span><b>Tic-tac-toe</b><br><small>Play someone in your Nest</small></span></button>
      <button class="game" data-soon style="background:linear-gradient(135deg,#2F8F7A,#5FB39A)"><span class="ic">🃏</span><span><b>Memory match</b><br><small>2–4 players</small></span></button>
      <button class="game" data-soon style="background:linear-gradient(135deg,#E9A93C,#D9785A)"><span class="ic">🧠</span><span><b>Family trivia</b><br><small>Daily duel</small></span></button>
    </div>
    ${isTour() ? `<div class="card"><h3 style="font-size:17px">🏆 This week</h3>
      <div class="today-item"><span class="when">🥇</span><span class="what">Anya · 7 wins</span></div>
      <div class="today-item"><span class="when">🥈</span><span class="what">Dad · 5 wins</span></div>
      <div class="today-item"><span class="when">🥉</span><span class="what">Leo · 4 wins (and 1 very creative rule)</span></div>
    </div>` : `<div class="card"><h3 style="font-size:17px">🏆 This week</h3><p class="muted small" style="margin:6px 0 2px">No games yet this week. Start one above!</p></div>`}
  </div>`;
}
function ttt() {
  const win = tttWinner(state.ttt);
  const msg = win ? (win === 'X' ? 'You win! 🎉' : win === 'O' ? (FAMILY.find(m => m.id !== state.me)?.name || 'They') + ' wins!' : 'It\'s a tie 🤝') : 'Your turn: you are ✖️';
  return `<div class="pad" style="padding-top:8px"><button class="link" data-game="">‹ Games</button>
    <div class="card" style="margin-top:10px;text-align:center"><div style="display:flex;justify-content:center;align-items:center;gap:10px">${av(who(state.me), 'sm')}<b>vs</b>${av(FAMILY.find(m => m.id !== state.me) || who(state.me), 'sm')}</div>
    <h2 style="margin-top:8px">${msg}</h2>
    <div class="ttt">${state.ttt.map((v, i) => `<button data-cell="${i}" class="${v.toLowerCase()}">${v === 'X' ? '✖' : v === 'O' ? '○' : ''}</button>`).join('')}</div>
    <button class="btn" data-reset>New game</button></div></div>`;
}
function tttWinner(b) {
  for (const [a, c, d] of [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]]) if (b[a] && b[a] === b[c] && b[a] === b[d]) return b[a];
  return b.every(Boolean) ? 'tie' : '';
}
const COLORS = ['#D94F5C', '#E8833A', '#E0A03A', '#2F8F7A', '#6FA8DC', '#4C6FB8', '#8C6BB1', '#C76B98'];
function profileCard() {
  const me = who(state.me);
  return `<div class="card profile"><h3 style="font-size:17px;margin-bottom:10px">Your profile</h3>
    <div class="prof-top">${av(me, 'lg')}
      <div style="flex:1;min-width:0"><input id="profName" value="${esc(me.name)}" maxlength="24" aria-label="Your name">
        <div class="prof-btns"><label class="tb">📷 ${me.photo ? 'Change photo' : 'Use my photo'}<input id="profPhoto" type="file" accept="image/*" hidden></label>
        ${me.photo ? '<button class="tb" data-prof="nophoto">Use a character</button>' : ''}</div></div></div>
    <p class="muted small" style="margin:12px 0 6px">${me.photo ? 'Or pick a character instead' : 'Pick your character'}</p>
    <div class="chars">${CHARACTER_KEYS.map(f => `<button data-face="${f}" class="${!me.photo && me.face === f ? 'on' : ''}" aria-label="${animalName(f)}" title="${animalName(f)}">${animal(f)}</button>`).join('')}</div>
    <p class="muted small" style="margin:12px 0 6px">Or an animal</p>
    <div class="faces">${FACES.map(f => `<button data-face="${f}" class="${!me.photo && me.face === f ? 'on' : ''}" aria-label="${animalName(f)}" title="${animalName(f)}">${animal(f)}</button>`).join('')}</div>
    <p class="muted small" style="margin:12px 0 6px">Your colour</p>
    <div class="colors">${COLORS.map(c => `<button data-col="${c}" class="${me.c === c ? 'on' : ''}" style="background:${c}" aria-label="Colour"></button>`).join('')}</div>
    <p class="muted small" style="margin:10px 0 0">🔐 Your photo is encrypted on this device. Only your Nest can see it.</p>
  </div>`;
}
// Crop a photo to a square and shrink it, so profile pictures stay small.
function squarePhoto(file, size) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(img.width, img.height), c = document.createElement('canvas'); c.width = c.height = size;
      c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => rej(new Error('That photo could not be opened'));
    img.src = url;
  });
}
const saveProfile = patch => store.updateProfile(patch).then(() => toast('Profile saved 🔐')).catch(e => toast(e.message));

// ---------- where the Nest is saved: Aura cloud (live), Google Drive and this device (backups) ----------
const drive = createDrive();
function storageCard() {
  const tour = isTour(), d = state.drive || {};
  const driveBtns = tour ? '<span class="muted small">Not in the tour</span>'
    : !drive.available() ? '<span class="chip me">Coming soon</span>'
    : drive.connected() ? `<button class="tb" data-bk="drive-save">Back up now</button><button class="tb" data-bk="drive-restore">Restore</button><button class="tb" data-bk="drive-off">Disconnect</button>`
    : '<button class="tb" data-bk="drive-on">Connect Google Drive</button>';
  return `<div class="card"><h3 style="font-size:17px;margin-bottom:10px">Where your Nest is saved</h3><div class="saves">
    <div class="save"><span class="ic">🔐</span><div><b>Aura cloud</b> <span class="chip fam">On</span><p class="muted small">Your family's live copy, so everyone's phones stay in sync. End-to-end encrypted: we can't read it.</p></div></div>
    ${mediaChoice()}
    <div class="save"><span class="ic">🟢</span><div><b>My Google Drive</b>${d.last ? ` <span class="muted small">· last backup ${esc(when(d.last))}</span>` : ''}<p class="muted small">A locked backup in an “Aura Nest backups” folder in <b>your</b> Drive. Aura Nest can only see files it made.</p><div class="btnrow">${driveBtns}</div></div></div>
    <div class="save"><span class="ic">📱</span><div><b>This device</b><p class="muted small">A locked backup file on your phone or computer. Save it to Files, iCloud, a USB stick: anywhere you trust.</p><div class="btnrow"><button class="tb" data-bk="device-save">Save a backup</button><button class="tb" data-bk="device-restore">Restore from a file</button></div></div></div>
  </div><p class="muted small" style="margin:10px 0 0">🔑 Backups are locked with a passphrase you choose. Without it nobody can open them, not even us, so keep it somewhere safe.</p></div>`;
}
function safetyCard() {
  const codes = state.safety || [];
  return `<div class="card"><h3 style="font-size:17px">🔐 Safety codes</h3><p class="muted small" style="margin:4px 0 10px">Compare your code with each person, in person. If the numbers match on both phones, nobody is listening in.</p>
    ${codes.length ? codes.map(c => `<div class="mem" style="align-items:flex-start">${av(c.m, 'sm')}<span class="nm" style="font-size:15px">With ${esc(c.m.name)}<div class="safety" style="margin-top:6px">${esc(c.code)}</div></span></div>`).join('')
      : '<p class="muted small" style="margin:0">Your codes appear here once someone else has joined your Nest.</p>'}</div>`;
}
const passFields = (confirm = true) => field('Backup passphrase', 'name="pass" type="password" autocomplete="new-password" required', backup.PASSPHRASE_HINT[0].toUpperCase() + backup.PASSPHRASE_HINT.slice(1) + '.') +
  (confirm ? field('Type it again', 'name="pass2" type="password" autocomplete="new-password" required') : '');
const restoredText = r => [r.added ? `${r.added} item${r.added === 1 ? '' : 's'} put back` : 'Nothing was missing', r.alreadyThere ? `${r.alreadyThere} already there` : '', r.othersItems ? `${r.othersItems} by other members (they restore their own)` : '', r.failed ? `${r.failed} couldn’t be restored` : ''].filter(Boolean).join(' · ');

function openSaveBackup(where) {
  const w = sheet(`<h2>${where === 'drive' ? '🟢 Back up to Google Drive' : '📱 Save a backup'}</h2>
    <p class="muted">Everything you can see in your Nest, locked with a passphrase. You'll need the passphrase to restore it.</p>
    <form class="authform" novalidate>${passFields()}${errLine}
      <div style="display:flex;gap:10px"><button type="button" class="btn" style="flex:1" data-close>Cancel</button><button class="btn primary" style="flex:2">${where === 'drive' ? 'Save to my Drive' : 'Save backup'}</button></div></form>`);
  const f = w.querySelector('form');
  f.addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); busy(f, async () => {
    const v = Object.fromEntries(new FormData(f));
    if (v.pass !== v.pass2) throw new Error('The two passphrases don’t match.');
    const data = await backup.makeBackup(store.service);
    const text = await backup.lockBackup(data, v.pass), name = backup.backupFileName(NEST_NAME());
    if (where === 'drive') { await drive.upload(name, text); state.drive = { ...(state.drive || {}), last: Date.now() }; }
    else if ((await backup.saveToDevice(text, name)) === 'cancelled') return;
    w.remove(); refreshView(); toast(`Backup saved 🔑 ${backup.countItems(data)} items`);
  }); });
}

function openRestore(where) {
  const w = sheet(`<h2>↩️ Restore from a backup</h2>
    <p class="muted">This puts back <b>your own</b> posts and entries that are missing. Nothing is deleted, and other members restore theirs.</p>
    <form class="authform" novalidate>
      ${where === 'drive' ? '<div class="pick" data-files><p class="muted small">Looking in your Drive…</p></div>' : field('Backup file', 'name="file" type="file" accept=".auranest,application/json" required')}
      ${passFields(false)}${errLine}
      <div style="display:flex;gap:10px"><button type="button" class="btn" style="flex:1" data-close>Cancel</button><button class="btn primary" style="flex:2">Restore</button></div></form>`);
  const f = w.querySelector('form');
  if (where === 'drive') drive.list().then(files => {
    w.querySelector('[data-files]').innerHTML = files.length
      ? files.map((x, i) => `<label class="pickrow"><input type="radio" name="fileId" value="${esc(x.id)}" ${i ? '' : 'checked'}> ${esc(x.name)}</label>`).join('')
      : '<p class="muted small">No backups in your Drive yet.</p>';
  }).catch(e => showErr(w.querySelector('.sheet'), e.message));
  f.addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); busy(f, async () => {
    const v = new FormData(f);
    let text;
    if (where === 'drive') { if (!v.get('fileId')) throw new Error('Pick a backup first.'); text = await drive.download(v.get('fileId')); }
    else { const file = v.get('file'); if (!file?.size) throw new Error('Choose your backup file first.'); text = await file.text(); }
    const data = await backup.unlockBackup(text, v.get('pass'));
    const r = await backup.restoreBackup(store.service, data);
    await store.reload();
    w.remove(); refreshView(); toast(restoredText(r));
  }); });
}

async function onBackup(action, el) {
  if (action === 'device-save') return openSaveBackup('device');
  if (action === 'device-restore') return openRestore('device');
  if (action === 'drive-save') return openSaveBackup('drive');
  if (action === 'drive-restore') return openRestore('drive');
  if (action === 'drive-on') return busy(el, async () => { await drive.connect(); refreshView(); toast('Google Drive connected 🟢'); });
  if (action === 'drive-off') { await drive.disconnect(); refreshView(); toast('Google Drive disconnected'); }
}

function nest() {
  return `<div class="pad stack" style="padding-top:8px">
    ${profileCard()}
    <div class="card" style="text-align:center">${LOGO.replace('class="logo"', 'style="width:72px;height:72px"')}<h2>${NEST_NAME()}</h2><p class="muted small" style="margin:4px 0 0">${isCouple() ? '💞 Just us two' : '👨‍👩‍👧 Family'} · ${FAMILY.length} of ${maxMembers()} members</p></div>
    <div class="card"><h3 style="font-size:17px;margin-bottom:4px">Members</h3>
      ${FAMILY.map(m => `<div class="mem">${av(m)}<span class="nm">${m.name}${m.age ? ` <span class="muted small">(${m.age})</span>` : ''}</span><span class="chip ${m.role === 'parent' ? 'par' : 'fam'}">${m.role === 'parent' ? (adultsOnly() ? 'Partner' : 'Parent') : 'Kid'}</span></div>`).join('')}
      ${isKid() ? '' : familyButtons()}
    </div>
    ${isKid() ? '' : nestKindCard()}
    ${isKid() || isCouple() ? '' : kidsCard()}
    ${devicesCard()}
    ${installCard()}
    ${notifyCard()}
    ${isKid() ? '' : storageCard()}
    <div class="card"><h3 style="font-size:17px;margin-bottom:4px">Season look</h3><p class="muted small" style="margin:0 0 10px">Auto changes with the calendar. Everyone picks their own.</p>${seasonPicker()}</div>
    ${safetyCard()}
    ${isKid() || adultsOnly() ? '' : `<div class="card"><h3 style="font-size:17px">Kid rules</h3>
      <div class="mem"><span class="nm" style="font-size:15px">Kids see Family posts only</span><span class="chip fam">🔒 Built in</span></div>
      <div class="mem"><span class="nm" style="font-size:15px">Kids' journals visible to parents</span><span class="chip fam">🔒 Built in</span></div>
      <div class="mem"><span class="nm" style="font-size:15px">AI Friend for kids</span><span class="chip me">Off · coming with AI</span></div>
      ${kidRulesLocation()}
      <p class="muted small" style="margin:8px 0 0">🔒 Built-in rules are part of Aura Nest's security: the database and the encryption enforce them, so nobody can switch them off.</p></div>`}
    ${state.trial ? '<button class="btn block" data-go="welcome">Exit trial</button>' : '<button class="btn block" data-auth="signout">Sign out</button>'}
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
      feed = `<div class="grid4">${FAMILY.map(m => `<div class="vid" style="background:${tileBg(m)}"><span class="face">${animal(m.face)}</span><span class="lbl">${m.id === state.me ? 'You' : m.name}${m.id === state.me && !mic ? ' 🔇' : ''}</span></div>`).join('')}</div>`;
    } else if (mode === 'voice' && !cam) {
      feed = `<div class="voice">${av(other, 'ring')}<div style="font:600 15px var(--body);opacity:.8">Voice call · 00:42</div></div>`;
    } else {
      const big = swapped ? me : other, small = swapped ? other : me;
      feed = `<div class="vid" style="background:${tileBg(big)}"><span class="face">${sharing && big === me ? '🖥️' : animal(big.face)}</span></div>
        <div class="pip ${!cam && small === me ? 'off' : ''}" id="pip"><div class="vid" style="background:${tileBg(small)}"><span class="face">${sharing && small === me ? '🖥️' : animal(small.face)}</span></div></div>`;
    }
    el.innerHTML = `<div class="feed">${feed}
      <div class="head"><h3>${mode === 'group' ? esc(NEST_NAME()) : esc(other.name)}</h3><div class="e2e">🔐 End-to-end encrypted${mode === 'group' ? ` · ${FAMILY.length} people` : ' · 00:42'}</div></div>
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
// ---------- real calls (src/services/calls.js): phone to phone, end-to-end encrypted ----------
let callsApi = null, callEl = null, callTimer = null, ringStop = null;
const callUi = { muted: false, camOff: false };
// One call engine per signed-in device; none in the tour (the tour shows a pretend call screen).
function syncCalls() {
  const svc = store.service, real = state.screen === 'app' && !state.trial && svc?.nest && !svc.nest.pending;
  if (!real) { if (callsApi) { callsApi = null; store.useSignals(null); } return; }
  if (callsApi?.svc === svc) return;
  callsApi = createCalls(svc, { onChange: renderCall });
  callsApi.svc = svc;
  store.useSignals({
    handle: x => callsApi.handle(x),
    fast: () => { const c = callsApi?.current; return !!c && (c.status !== 'live' || [...c.peers.values()].some(p => p.state !== 'connected')); },
  });
}
async function startCall(spec) {
  syncCalls();
  const [kind, id] = spec.split(':');
  const to = kind === 'group' ? FAMILY.filter(m => m.id !== state.me).map(m => m.id).slice(0, 3) : [id];
  try { callUi.muted = false; callUi.camOff = false; await callsApi.start(kind === 'voice' ? 'voice' : 'video', to); }
  catch (e) { toast(e.message); }
}
function ring(on) {
  ringStop?.(); ringStop = null;
  if (!on) return;
  let ctx, t;
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const beep = () => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 660; g.gain.value = 0.08; o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.35);
      const o2 = ctx.createOscillator(); o2.frequency.value = 880; o2.connect(g); o2.start(ctx.currentTime + 0.45); o2.stop(ctx.currentTime + 0.8); };
    beep(); t = setInterval(beep, 2200);
  } catch { /* no sound */ }
  navigator.vibrate?.([400, 200, 400, 1200, 400, 200, 400]);
  ringStop = () => { clearInterval(t); ctx?.close?.(); navigator.vibrate?.(0); };
}
const clockOf = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function renderCall(c) {
  if (!c || c.status === 'ended') {
    ring(false); clearInterval(callTimer); callEl?.remove(); callEl = null;
    if (c?.note) toast(`${c.note}${c.startedAt ? ` · ${clockOf(Date.now() - c.startedAt)}` : ''}`);
    return;
  }
  ring(c.status === 'ringing');
  if (!callEl) { callEl = document.createElement('div'); callEl.className = 'call'; document.body.append(callEl); callEl.addEventListener('click', onCallClick); }
  const others = [...new Set([c.from, ...c.to])].filter(id => id !== state.me).map(who).filter(Boolean);
  const title = others.length > 1 ? esc(NEST_NAME()) : esc(others[0]?.name ?? 'Call');
  const video = c.kind === 'video', remotes = [...c.peers.values()].filter(p => p.stream);
  let feed, controls;
  if (c.status === 'ringing') {
    feed = `<div class="voice">${av(who(c.from), 'ring')}<div class="callwho">${esc(who(c.from)?.name ?? 'Someone')}</div><div class="callsub">${video ? '📹 Video call' : '📞 Voice call'}${c.to.length > 1 ? ' · family call' : ''}</div></div>`;
    controls = '<button data-cc="decline" class="end" title="Decline" aria-label="Decline">📞</button><button data-cc="accept" class="accept" title="Answer" aria-label="Answer">📞</button>';
  } else {
    const waiting = !remotes.length;
    if (video && !waiting) {
      feed = remotes.length === 1
        ? `<video class="remote" data-peer="${remotes[0].id}" autoplay playsinline></video><div class="pip"><video class="local" autoplay playsinline muted></video></div>`
        : `<div class="grid4">${remotes.map(p => `<div class="vid"><video class="remote" data-peer="${p.id}" autoplay playsinline></video><span class="lbl">${esc(who(p.id)?.name ?? '')}</span></div>`).join('')}<div class="vid"><video class="local" autoplay playsinline muted></video><span class="lbl">You</span></div></div>`;
    } else {
      feed = `<div class="voice">${others.map(m => av(m, waiting ? 'ring' : '')).join('')}<div class="callwho">${title}</div>
        <div class="callsub">${waiting ? (c.status === 'calling' ? 'Calling…' : 'Connecting…') : '<span class="timer">0:00</span>'}</div>
        ${video ? '<video class="local mini" autoplay playsinline muted></video>' : ''}${remotes.map(p => `<audio data-peer="${p.id}" autoplay></audio>`).join('')}</div>`;
    }
    controls = `<button data-cc="mic" class="${callUi.muted ? 'off' : ''}" title="Mute" aria-label="Mute">${callUi.muted ? '🔇' : '🎙️'}</button>
      ${video ? `<button data-cc="cam" class="${callUi.camOff ? 'off' : ''}" title="Camera" aria-label="Camera">${callUi.camOff ? '🚫' : '📹'}</button>` : ''}
      <button data-cc="end" class="end" title="Hang up" aria-label="Hang up">📞</button>`;
  }
  callEl.innerHTML = `<div class="feed">${feed}
    <div class="head"><h3>${c.status === 'ringing' ? '' : title}</h3><div class="e2e">🔐 End-to-end encrypted · phone to phone${c.note ? `<br>${esc(c.note)}` : ''}</div></div></div>
    <div class="controls">${controls}</div>`;
  callEl.querySelectorAll('[data-peer]').forEach(v => { const p = c.peers.get(v.dataset.peer); if (p?.stream) v.srcObject = p.stream; });
  callEl.querySelectorAll('video.local').forEach(v => { if (c.local) v.srcObject = c.local; });
  clearInterval(callTimer);
  callTimer = setInterval(() => { const t = callEl?.querySelector('.timer'); if (t && c.startedAt) t.textContent = clockOf(Date.now() - c.startedAt); }, 1000);
}
if (import.meta.env?.DEV) window.__aura = { renderCall }; // development only: lets the call screens be checked
function onCallClick(e) {
  const a = e.target.closest('[data-cc]')?.dataset.cc; if (!a || !callsApi) return;
  if (a === 'accept') callsApi.accept().catch(err => { toast(err.message); callsApi.decline().catch(() => {}); });
  if (a === 'decline') callsApi.decline().catch(() => {});
  if (a === 'end') callsApi.hangUp().catch(() => {});
  if (a === 'mic') { callUi.muted = !callUi.muted; callsApi.setMuted(callUi.muted); }
  if (a === 'cam') { callUi.camOff = !callUi.camOff; callsApi.setCamera(!callUi.camOff); }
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

// ---------- photos and videos (src/services/media.js) ----------
function mediaThumb(ref, id) {
  const ratio = ref.w && ref.h ? Math.max(0.6, Math.min(1.6, ref.w / ref.h)) : 1.33;
  return `<button class="ph media" data-media="${id}" style="aspect-ratio:${ratio}" aria-label="Open the ${ref.kind}"><img src="${ref.thumb}" alt="">
    ${ref.kind === 'video' ? `<span class="play">▶</span>${ref.seconds ? `<span class="dur">${Math.floor(ref.seconds / 60)}:${String(ref.seconds % 60).padStart(2, '0')}</span>` : ''}` : ''}</button>`;
}
function findMedia(id) {
  const [t, key] = [id.slice(0, 1), id.slice(2)];
  return t === 'm' ? MESSAGES.find(m => m.id === key)?.media : ENTRIES.find(e => e.id === key)?.media;
}
async function openViewer(id) {
  const ref = findMedia(id); if (!ref) return;
  const w = sheet(`<div class="viewer"><img src="${ref.thumb}" alt="" class="blur"><p class="muted small" style="text-align:center">🔐 Unlocking…</p></div>
    <button class="btn block" data-close style="margin-top:10px">Close</button>`);
  try {
    const url = await media.openMedia(store.service, ref, { drive });
    const v = w.querySelector('.viewer'); if (!v) return;
    v.innerHTML = ref.kind === 'video' ? `<video src="${url}" controls autoplay playsinline></video>` : `<img src="${url}" alt="">`;
  } catch (e) { const p = w.querySelector('.viewer p'); if (p) p.textContent = e.message; }
}
// Shrink and preview on the phone, then lock and upload to where this person keeps their photos.
async function pickMedia(file) {
  if (!file) return null;
  const prepared = await media.prepareMedia(file);
  return prepared;
}
// Lock and upload to where the Nest keeps its files. A full Aura cloud asks before removing the oldest ones.
async function uploadMedia(prepared) {
  let saved;
  try { saved = await media.saveMedia(store.service, prepared); }
  catch (e) {
    if (!e.full) throw e;
    if (!(await confirmPurge(e.full))) throw new Error('Not sent. Nothing was removed.');
    saved = await media.saveMedia(store.service, prepared, { purge: true });
  }
  const u = media.lastUsage;
  if (u && u.used / u.quota >= 0.9) setTimeout(() => toast(`Your Aura cloud is ${Math.round((u.used / u.quota) * 100)}% full. When it's full, the oldest photos and videos make room.`), 2500);
  state.mediaSet = null;
  return media.refOf(saved, prepared);
}
const sizeText = b => (b >= 1024 ** 3 ? `${+(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1024 ** 2))} MB`);
function confirmPurge(full) {
  return new Promise(resolve => {
    const since = full.oldest ? new Date(full.oldest).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    const w = sheet(`<h2>☁️ Your Aura cloud is full</h2>
      <p>Your Nest has used ${sizeText(full.used)} of its ${sizeText(full.quota)}. To send this, Aura Nest will <b>remove your ${full.removes === 1 ? 'oldest photo or video' : `${full.removes} oldest photos and videos`}</b>${since ? ` (from ${esc(since)})` : ''}. They can't be brought back.</p>
      <p class="muted small">To keep everything, the parent who made the Nest can switch to Google Drive in My Nest, or you can save backups first.</p>
      <div style="display:flex;gap:10px"><button class="btn" style="flex:1" data-pick="no">Don't send</button><button class="btn primary" style="flex:2" data-pick="yes">Remove oldest and send</button></div>`);
    w.addEventListener('click', e => { const p = e.target.closest('[data-pick]')?.dataset.pick; if (!p) return; w.remove(); resolve(p === 'yes'); });
    new MutationObserver((_, o) => { if (!w.isConnected) { o.disconnect(); resolve(false); } }).observe(document.body, { childList: true });
  });
}
function openSendMedia(prepared) {
  const w = sheet(`<h2>${prepared.kind === 'video' ? '🎬 Send a video' : '📷 Send a photo'}</h2>
    <div class="viewer"><img src="${prepared.thumb}" alt="">${prepared.kind === 'video' ? '<span class="play big">▶</span>' : ''}</div>
    <form class="authform" novalidate style="margin-top:10px">${field('Add a message (optional)', 'name="text" maxlength="500" autocomplete="off"')}${errLine}
      <p class="muted small" style="margin:0">🔐 Locked on this phone before it leaves, then saved where your Nest keeps its photos.</p>
      <div style="display:flex;gap:10px"><button type="button" class="btn" style="flex:1" data-close>Cancel</button><button class="btn primary" style="flex:2">Send</button></div></form>`);
  const f = w.querySelector('form');
  f.addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); busy(f, async () => {
    const ref = await uploadMedia(prepared);
    await store.sendMessage(state.chat, new FormData(f).get('text')?.toString().trim() || '', ref);
    w.remove(); toast(prepared.kind === 'video' ? 'Video sent 🎬' : 'Photo sent 📷');
  }); });
}
document.addEventListener('change', async e => {
  if (e.target.id !== 'chatMedia') return;
  const file = e.target.files?.[0]; e.target.value = '';
  try { const p = await pickMedia(file); if (p) openSendMedia(p); } catch (err) { toast(err.message); }
});
// Where the whole Nest's photos and videos are saved: the choice of the parent who made the Nest.
function mediaChoice() {
  const m = state.mediaSet;
  if (!m) { if (!state.mediaLoading && store.service?.nest) { state.mediaLoading = true; store.service.call('mediaSettings', { nestId: store.service.nest.id }).then(r => { state.mediaSet = r; }).catch(() => {}).finally(() => { state.mediaLoading = false; refreshView(); }); } return ''; }
  const pct = Math.min(100, Math.round((m.used / m.quota) * 100));
  const buttons = m.canChange ? `<div class="seg" style="margin-top:8px"><button data-mstore="aura" class="${m.store === 'aura' ? 'on' : ''}">🔐 Aura cloud</button><button data-mstore="drive" class="${m.store === 'drive' ? 'on' : ''}" ${m.driveAvailable && drive.mediaAvailable() ? '' : 'disabled'}>🟢 My Google Drive</button></div>
    ${m.driveAvailable && drive.mediaAvailable() ? '' : '<p class="muted small" style="margin:4px 0 0">Google Drive for photos is coming soon.</p>'}` : '';
  return `<div class="save"><span class="ic">🖼️</span><div><b>Photos and videos</b> <span class="chip ${m.store === 'drive' ? 'fam' : 'ai'}">${m.store === 'drive' ? 'Google Drive' : 'Aura cloud'}</span>
    <p class="muted small">${m.store === 'drive' ? 'Everyone\'s photos and videos go to the Google Drive of the parent who made the Nest, in an "Aura Nest photos" folder.'
      : `Everyone's photos and videos share ${sizeText(m.quota)} in the Aura cloud. When it's full, sending more asks first, then removes the oldest.`} Locked on the phone first, so the storage only holds scrambled files.</p>
    ${m.store === 'aura' ? `<div class="meter"><i style="width:${pct}%"></i></div><p class="muted small" style="margin:2px 0 0">${sizeText(m.used)} of ${sizeText(m.quota)} used</p>` : ''}
    ${buttons}${m.canChange ? '' : '<p class="muted small" style="margin:4px 0 0">The parent who made the Nest chooses this.</p>'}</div></div>`;
}
async function setMediaStore(storeName, el) {
  const svc = store.service; el.disabled = true;
  try {
    if (storeName === 'drive') {
      const code = await drive.nestCode();
      state.mediaSet = await svc.call('setMediaStore', { nestId: svc.nest.id, store: 'drive', code });
      toast('Photos and videos now go to your Google Drive 🟢');
    } else {
      state.mediaSet = await svc.call('setMediaStore', { nestId: svc.nest.id, store: 'aura' });
      toast('Photos and videos now go to your Aura cloud 🔐');
    }
    refreshView();
  } catch (e) { toast(e.message); if (el.isConnected) el.disabled = false; }
}

// ---------- new entry / event sheet ----------
function openSheet(kind) {
  const titles = { text: '✏️ Write', photo: '📷 Photo moment', voice: '🎙️ Voice note', video: '🎬 Short video', event: '📅 Event or reminder', announce: '📣 Announcement' };
  const opts = isKid() ? ['family', 'parents'] : adultsOnly() ? ['family', 'me'] : ['family', 'parents', 'me'];
  const desc = { family: adultsOnly() ? 'Both of you' : 'Everyone in the Nest, kids too', parents: 'Only ' + parentNames(), me: 'Only you. Not even family.' };
  const wrap = document.createElement('div'); wrap.className = 'sheet-wrap';
  const mediaBox = kind === 'photo' || kind === 'video' ? `<label class="card" id="shPick" style="height:170px;display:grid;place-items:center;font-size:44px;background:linear-gradient(135deg,${kind === 'video' ? '#C9F2D0,#9BE3F2' : '#FFD9A8,#FFB8C6'});cursor:pointer;overflow:hidden;padding:0;position:relative">${kind === 'video' ? '🎬' : '📷'}<span class="small" style="font-weight:700">${kind === 'video' ? `Pick or record a video (up to ${media.MAX_VIDEO_SECONDS} sec)` : 'Pick or take a photo'}</span><input id="shPhoto" type="file" accept="${kind === 'video' ? 'video/*' : 'image/*'}" hidden></label>` : '';
  const oldMedia = kind === 'photo' ? '<label class="card" id="shPick" style="height:170px;display:grid;place-items:center;font-size:44px;background:linear-gradient(135deg,#FFD9A8,#FFB8C6);cursor:pointer;overflow:hidden;padding:0">📷<span class="small" style="font-weight:700">Tap to take or pick a photo</span><input id="shPhoto" type="file" accept="image/*" hidden></label>'
    : kind === 'video' ? '<div class="card" style="height:150px;display:grid;place-items:center;font-size:44px;background:linear-gradient(135deg,#C9F2D0,#9BE3F2)">🎬<span class="small" style="font-weight:700">Record up to 60 seconds</span></div>'
    : kind === 'voice' ? '<div class="card" style="text-align:center"><button class="circle go" style="width:76px;height:76px;font-size:32px;margin:0 auto">🎙️</button><p class="muted small" style="margin:8px 0 0">Tap and talk. Words appear as text too.</p></div>' : '';
  const isEvent = kind === 'event', isAnn = kind === 'announce';
  wrap.innerHTML = `<div class="sheet"><h2>${titles[kind]}</h2>${mediaBox || oldMedia}
    ${isEvent ? `<input id="shTitle" class="card" style="width:100%;margin-top:10px" placeholder="What? e.g. Soccer practice" maxlength="80"><div style="display:flex;gap:8px;margin-top:10px"><input id="shDate" class="card" type="date" value="${new Date().toISOString().slice(0, 10)}" style="flex:1"><input id="shTime" class="card" type="time" value="10:00" style="flex:1"></div>
      <div class="seg" id="shRepeat" style="margin-top:10px">${['Once', 'Weekly', 'Monthly', '🎂 Yearly'].map((r, i) => `<button type="button" data-rep="${i}" class="${i ? '' : 'on'}">${r}</button>`).join('')}</div>`
      : `<textarea id="shText" maxlength="4000" placeholder="${isAnn ? 'Tell the whole family…' : isKid() ? 'What happened today? 🌈' : 'What do you want to remember?'}" style="margin-top:10px"></textarea>`}
    ${isEvent || isAnn ? '' : `<div class="moods">${['😊', '🤩', '😌', '😐', '😔', '😤'].map((m, i) => `<button data-mood class="${i === 0 ? 'on' : ''}">${m}</button>`).join('')}</div>`}
    ${isAnn ? '' : `<div class="vis">${opts.map((v, i) => `<label><input type="radio" name="vis" value="${v}" ${i === 0 ? 'checked' : ''}><span>${VIS[v][1]}<small>${desc[v]}</small></span></label>`).join('')}</div>`}
    ${isKid() && !isEvent ? '<p class="muted small">⭐ Your parents can always see your journal.</p>' : ''}
    <div style="display:flex;gap:10px;margin-top:6px"><button class="btn" style="flex:1" data-close>Cancel</button><button class="btn primary" style="flex:2" data-save>🔐 Save</button></div></div>`;
  wrap.addEventListener('click', e => {
    if (e.target === wrap || e.target.closest('[data-close]')) wrap.remove();
    const md = e.target.closest('[data-mood]'); if (md) { wrap.querySelectorAll('[data-mood]').forEach(b => b.classList.remove('on')); md.classList.add('on'); }
    const rp = e.target.closest('[data-rep]'); if (rp) wrap.querySelectorAll('[data-rep]').forEach(b => b.classList.toggle('on', b === rp));
    if (e.target.closest('[data-save]')) save();
  });
  let picked = null;
  wrap.querySelector('#shPhoto')?.addEventListener('change', async ev => {
    const f = ev.target.files[0]; if (!f) return;
    try { picked = await pickMedia(f); } catch (err) { return toast(err.message); }
    const pick = wrap.querySelector('#shPick');
    pick.innerHTML = `<img src="${picked.thumb}" alt="" style="width:100%;height:100%;object-fit:cover">${picked.kind === 'video' ? '<span class="play big">▶</span>' : ''}`;
  });
  async function save() {
    const vis = wrap.querySelector('input[name=vis]:checked')?.value || 'family';
    const text = wrap.querySelector('#shText')?.value.trim() || '';
    try {
      if (isAnn) { if (!text) return toast('Write something first'); await store.announce(text); }
      else if (isEvent) {
        const title = wrap.querySelector('#shTitle').value.trim(); if (!title) return toast('Give it a name');
        const at = `${wrap.querySelector('#shDate').value}T${wrap.querySelector('#shTime').value}`;
        const rep = ['', 'Every week', 'Every month', 'Every year'][+(wrap.querySelector('[data-rep].on')?.dataset.rep || 0)];
        const when = new Date(at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
        await store.saveEvent(vis, { at, title, repeat: rep, sub: [rep, when].filter(Boolean).join(' · '), dot: '#2F8F7A' });
      } else {
        if (!text && !picked) return toast(kind === 'video' ? 'Add a video or a few words' : 'Add a few words or a photo');
        const saveBtn = wrap.querySelector('[data-save]'); saveBtn.disabled = true; saveBtn.textContent = picked ? '🔐 Locking and uploading…' : '🔐 Saving…';
        let ref = null;
        try { ref = picked ? await uploadMedia(picked) : null; } catch (err) { saveBtn.disabled = false; saveBtn.textContent = '🔐 Save'; return toast(err.message); }
        const [first, ...rest] = text.split('\n');
        const mood = wrap.querySelector('[data-mood].on')?.textContent || '😊';
        await store.saveEntry(vis, kind, { title: first.slice(0, 80) || titles[kind].slice(2), note: rest.join('\n').trim() || (first.length > 80 ? first : ''), mood, ...(ref ? { media: ref } : {}), thumb: kind === 'photo' ? '📷' : kind === 'video' ? '🎬' : undefined, bg: 'linear-gradient(135deg,#FFD9A8,#FFB8C6)' });
      }
      wrap.remove(); toast('Encrypted on your device and saved 🔐');
    } catch (err) { toast(err.message); }
  }
  document.body.append(wrap);
}

// Photos are made smaller on the device before they're encrypted, to save space and data.

// ---------- sign-in ----------
// Is this build connected to a backend? The shareable preview file (PREVIEW=1) isn't: it only has the tour.
const live = (() => { try { backend(); return true; } catch { return false; } })();
const A = { email: '', resendAt: 0, needsBackup: false, setup: null, user: null, notice: '', paired: [] };
// The password typed at sign-in, kept in memory only until two-step setup has used it (so it isn't asked twice).
let setupPassword = null;
const RESEND_WAIT = 60e3; // the backend sends one verification email per address per minute
const isKidAccount = user => /@kids\.aura-nest\.invalid$/i.test(user?.email ?? '');
const firstName = user => String(user?.name ?? '').trim().split(/\s+/)[0] || 'there';
const lastName = user => String(user?.name ?? '').trim().split(/\s+/).slice(1).join(' ');
const deviceLabel = () => {
  const ua = navigator.userAgent;
  const b = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${b} on ${os}` : b;
};

const authFrame = (title, sub, body, after = '') => `<div class="welcome auth">${snow(30, 5)}
    <div class="hero sm">${LOGO.replace('class="logo"', 'style="width:72px;height:72px;filter:drop-shadow(0 8px 20px #0006)"')}</div>
    <h1>${title}</h1>${sub ? `<p class="tag">${sub}</p>` : ''}
    ${A.notice ? `<p class="notice" role="status">${esc(A.notice)}</p>` : ''}
    ${body ? `<div class="card authcard">${body}</div>` : ''}${after}
  </div>`;
const field = (label, attrs, hint = '') => `<label class="fld"><span>${label}</span><input ${attrs}>${hint ? `<small>${hint}</small>` : ''}</label>`;
const errLine = '<p class="err" role="alert" hidden></p>';
const codeInput = (name = 'code') => field('6-digit code', `name="${name}" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" required placeholder="123 456" class="code"`);

const AUTH = {
  loading: () => authFrame('Aura Nest', 'Checking sign-in…', ''),

  register: () => authFrame('Create an account', 'For parents. Kids join later on a device you pair.', `
    <form id="fRegister" class="authform" novalidate>
      <div class="row2">${field('First name', 'name="first" autocomplete="given-name" maxlength="50" required')}${field('Last name', 'name="last" autocomplete="family-name" maxlength="50" required')}</div>
      ${field('Email', `name="email" type="email" autocomplete="email" required value="${esc(A.email)}"`)}
      ${field('Password', 'name="password" type="password" autocomplete="new-password" minlength="8" required', 'At least 8 characters.')}
      ${errLine}<button class="btn primary block">Create my account</button>
    </form>
    <p class="small switch">Already have an account? <button class="link" data-go="signin">Sign in</button></p>`,
    '<button class="link back" data-go="welcome">‹ Back</button>'),

  checkEmail: () => {
    const wait = Math.max(0, Math.ceil((A.resendAt - Date.now()) / 1000));
    return authFrame('Check your email', '', `
      <p class="big">📬 We sent a link to <b>${esc(A.email)}</b>.</p>
      <p class="muted">Open it to confirm your email, then sign in here and set up two-step sign-in.</p>
      ${errLine}<button class="btn block" id="resendBtn" data-auth="resend" ${wait ? 'disabled' : ''}>${wait ? `Send it again in ${wait}s` : 'Send it again'}</button>
      <p class="small muted" style="margin-top:10px">Nothing yet? Look in your spam folder.</p>
      <p class="small switch">Already confirmed? <button class="link" data-go="signin">Sign in</button> · <button class="link" data-go="register">Use another email</button></p>`);
  },

  signin: () => authFrame('Sign in', 'Welcome back to your Nest.', `
    <form id="fSignin" class="authform" novalidate>
      ${field('Email', `name="email" type="email" autocomplete="username" required value="${esc(A.email)}"`)}
      ${field('Password', 'name="password" type="password" autocomplete="current-password" required')}
      ${errLine}<button class="btn primary block">Sign in</button>
    </form>
    <p class="small switch">New here? <button class="link" data-go="register">Create an account</button></p>`,
    '<button class="link back" data-go="welcome">‹ Back</button>'),

  code: () => authFrame('Two-step sign-in', A.needsBackup ? 'Use one of the backup codes you saved.' : 'Open your authenticator app and type the code for Aura Nest.', A.needsBackup ? `
    <form id="fBackup" class="authform" novalidate>
      ${field('Backup code', 'name="code" autocomplete="off" autocapitalize="off" spellcheck="false" required class="code"', 'Each backup code works once.')}
      ${errLine}<button class="btn primary block">Sign in</button>
    </form>
    <p class="small switch"><button class="link" data-auth="useApp">Use my authenticator app instead</button></p>` : `
    <form id="fCode" class="authform" novalidate>
      ${codeInput()}
      <label class="check"><input type="checkbox" name="trust"> Trust this device, so it asks less often</label>
      ${errLine}<button class="btn primary block">Continue</button>
    </form>
    <p class="small switch">Lost your phone? <button class="link" data-auth="useBackup">Use a backup code</button></p>`,
    '<button class="link back" data-go="signin">‹ Back</button>'),

  mfaSetup: () => {
    const s = A.setup ?? { step: 'password' };
    const out = '<button class="link back" data-auth="signout">Sign out</button>';
    if (s.step === 'password') return authFrame('Protect your Nest', 'Parents use two-step sign-in, so a stolen password alone can’t open your family’s Nest.', `
      <form id="fSetupPassword" class="authform" novalidate>
        ${field('Your password', 'name="password" type="password" autocomplete="current-password" required', 'To confirm it’s you.')}
        ${errLine}<button class="btn primary block">Set up two-step sign-in</button>
      </form>`, out);
    if (s.step === 'scan') return authFrame('Scan this code', 'Use an authenticator app on your phone, like Google Authenticator, Microsoft Authenticator or 1Password.', `
      <div class="qr">${s.qrSvg}</div>
      <details class="small"><summary>Can’t scan it? Type this key instead</summary><p class="secret">${esc(s.secret.replace(/(.{4})/g, '$1 ').trim())}</p></details>
      <form id="fSetupCode" class="authform" novalidate>
        ${codeInput()}${errLine}<button class="btn primary block">Turn on two-step sign-in</button>
      </form>`, out);
    return authFrame('Save your backup codes', 'If you lose your phone, each of these lets you sign in once. This is the only time we show them.', `
      <ol class="backup">${s.backupCodes.map(c => `<li>${esc(c)}</li>`).join('')}</ol>
      <div class="row2"><button class="btn" data-auth="copyCodes">📋 Copy</button><button class="btn" data-auth="saveCodes">⬇️ Download</button></div>
      <label class="check"><input type="checkbox" id="codesSaved"> I’ve saved my backup codes somewhere safe</label>
      ${errLine}<button class="btn primary block" data-auth="codesDone" id="codesDone" disabled>Continue to my Nest</button>`);
  },

  startNest: () => authFrame(`Hi ${esc(firstName(A.user))}!`, 'Let’s make your Nest. Who is it for?', `
    <form id="fStartNest" class="authform" novalidate>
      <div class="kinds">
        <label><input type="radio" name="kind" value="couple"><span><b>💞 Just us two</b><small>For a couple. Chat, journal, plans and letters for the two of you. No kid features.</small></span></label>
        <label><input type="radio" name="kind" value="family" checked><span><b>👨‍👩‍👧 Family with kids</b><small>Parents and up to 2 kids, with kid-safe sign-in, chores and stars, and kid rules.</small></span></label>
      </div>
      <p class="muted small" style="margin:0">You can change this later in My Nest.</p>
      <p class="kindq">Where should your photos and videos be saved?</p>
      <div class="kinds">
        <label><input type="radio" name="store" value="aura" checked><span><b>🔐 Aura cloud</b><small>Free, nothing to set up. 1 GB for your whole Nest; when it's full, the oldest make room (we ask first).</small></span></label>
        <label><input type="radio" name="store" value="drive" ${drive.mediaAvailable() ? '' : 'disabled'}><span><b>🟢 My Google Drive</b><small>${drive.mediaAvailable() ? 'Uses your own Google storage. One "Allow" in Google\'s window; Aura Nest only sees the files it saves.' : 'Coming soon.'}</small></span></label>
      </div>
      <p class="muted small" style="margin:0">Everything is locked on the phone first, so either place only keeps scrambled files.</p>
      ${field('Name your Nest', `name="name" maxlength="40" required value="${esc(lastName(A.user) ? `The ${lastName(A.user)} Nest` : 'Our Nest')}"`)}
      ${errLine}<button class="btn primary block">🔐 Create our Nest</button>
    </form>
    <p class="small switch">Did the other parent invite you? <button class="link" data-go="join">Join with a code</button></p>`, '<button class="link back" data-auth="signout">Sign out</button>'),

  join: () => authFrame('Join with a code', 'Type the 6-word invite code the other parent gave you. It works once, for 48 hours.', `
    <form id="fJoin" class="authform" novalidate>
      ${field('Invite code', 'name="code" autocomplete="off" autocapitalize="off" spellcheck="false" required placeholder="maple otter cocoa snowy pine robin"')}
      ${errLine}<button class="btn primary block">Join the Nest</button>
    </form>`, '<button class="link back" data-go="startNest">‹ Back</button>'),

  pending: () => authFrame('Waiting for approval', 'Waiting for approval from your other device.', `
    <p class="muted">On a device where you’re already signed in, open <b>My Nest › My devices</b> and tap <b>Approve</b>. This page checks by itself.</p>
    ${errLine}<button class="btn block" data-auth="retryNest">Check now</button>`, '<button class="link back" data-auth="signout">Sign out</button>'),

  keysPending: () => authFrame('Almost there', isKidAccount(A.user)
    ? 'Ask a parent to open Aura Nest on their phone. Your Nest unlocks here as soon as they do.'
    : 'Ask the parent who invited you to open Aura Nest. Your Nest unlocks here as soon as they do.', `
    <p class="muted">🔐 Your Nest’s keys come from their device, so nobody else, not even Aura Nest, can read your family’s things. This page checks by itself.</p>
    ${errLine}<button class="btn block" data-auth="retryNest">Check now</button>`, '<button class="link back" data-auth="signout">Sign out</button>'),

  kidSignin: () => authFrame('Kid sign-in', 'Type your username and your secret passphrase.', `
    ${A.paired.length > 1 ? `<div class="kidchips">${A.paired.map(u => `<button type="button" class="chip fam" data-kidname="${esc(u)}">🧒 ${esc(u)}</button>`).join('')}</div>` : ''}
    <form id="fKidSignin" class="authform" novalidate>
      ${field('Username', `name="username" autocomplete="username" autocapitalize="off" spellcheck="false" required value="${esc(A.paired.length === 1 ? A.paired[0] : '')}"`)}
      ${field('Passphrase', 'name="pass" type="password" autocomplete="current-password" required')}
      ${errLine}<button class="btn primary block">Sign in</button>
    </form>
    <p class="small switch">New kid on this device? <button class="link" data-go="kidSetup">Set up this device</button></p>`,
    '<button class="link back" data-go="welcome">‹ Back</button>'),

  kidSetup: () => authFrame('Set up this device', 'For a kid. A parent makes a code on their phone: My Nest › Add a kid.', `
    <div class="scan" id="scanBox" hidden><video playsinline muted></video><p class="small muted">Point the camera at the code on the parent’s phone.</p></div>
    <button class="btn block" type="button" data-auth="scan" id="scanBtn">📷 Scan the code</button>
    <form id="fKidSetup" class="authform" novalidate style="margin-top:12px">
      <label class="fld"><span>Or type the code</span><textarea name="code" rows="3" autocomplete="off" autocapitalize="off" spellcheck="false" required></textarea></label>
      ${field('Pick a passphrase', 'name="pass" type="password" autocomplete="new-password" required', '3 or more words only you know, like “purple tiger pancake”.')}
      ${field('Type it again', 'name="pass2" type="password" autocomplete="new-password" required')}
      ${errLine}<button class="btn primary block">Set up this device</button>
    </form>
    ${A.paired.length ? '<p class="small switch">Already set up? <button class="link" data-go="kidSignin">Kid sign-in</button></p>' : ''}`,
    '<button class="link back" data-go="welcome">‹ Back</button>'),
};

function go(screen, { notice = '' } = {}) { stopScan(); A.notice = notice; state.screen = screen; render(); scrollTo(0, 0); }
function showErr(scope, msg) { const p = scope?.querySelector('.err') ?? $('.authcard .err'); if (p) { p.textContent = msg; p.hidden = !msg; } else toast(msg); }

// Runs a form's or button's action with its button busy and any problem shown in the card.
async function busy(el, fn) {
  const btn = el.tagName === 'FORM' ? el.querySelector('button.primary') : el, scope = el.closest('.authcard, .sheet') ?? el;
  const label = btn?.innerHTML;
  showErr(scope, '');
  if (btn) { btn.disabled = true; btn.innerHTML = 'One moment…'; }
  try { await fn(); }
  catch (e) { if (scope.isConnected) showErr(scope, e.message); else toast(e.message); }
  finally { if (btn?.isConnected) { btn.disabled = false; btn.innerHTML = label; } }
}

const FORMS = {
  async fRegister(f) {
    const v = Object.fromEntries(new FormData(f));
    if (!v.first.trim() || !v.last.trim()) throw new Error('Please enter your first and last name.');
    if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) throw new Error('That email doesn’t look right.');
    if (v.password.length < 8) throw new Error('Use at least 8 characters for your password.');
    const { checkEmail } = await auth.register({ firstName: v.first, lastName: v.last, email: v.email, password: v.password });
    A.email = checkEmail; A.resendAt = Date.now() + RESEND_WAIT;
    go('checkEmail');
  },
  async fSignin(f) {
    const v = Object.fromEntries(new FormData(f));
    A.email = v.email.trim();
    if (!A.email || !v.password) throw new Error('Please enter your email and password.');
    let r;
    try { r = await auth.signIn(A.email, v.password); }
    catch (e) {
      // Not confirmed yet: the backend has just sent a new link.
      if (e.code === 'EMAIL_NOT_VERIFIED') { A.resendAt = Date.now() + RESEND_WAIT; go('checkEmail', { notice: 'Please confirm your email first. We’ve sent you a new link.' }); return; }
      throw e;
    }
    setupPassword = v.password;
    if (r.needsCode) { A.needsBackup = false; go('code'); return; }
    await afterSignIn();
  },
  async fCode(f) {
    const v = Object.fromEntries(new FormData(f));
    const code = v.code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) throw new Error('Type the 6 numbers your app shows.');
    await auth.enterCode(code, { trustDevice: !!v.trust });
    setupPassword = null;
    await afterSignIn();
  },
  async fBackup(f) {
    const code = String(new FormData(f).get('code')).trim();
    if (!code) throw new Error('Type one of your backup codes.');
    await auth.enterBackupCode(code);
    setupPassword = null;
    await afterSignIn({ notice: 'Signed in with a backup code. That code won’t work again.' });
  },
  async fSetupPassword(f) {
    const password = String(new FormData(f).get('password'));
    if (!password) throw new Error('Please enter your password.');
    await beginSetup(password);
  },
  async fSetupCode(f) {
    const code = String(new FormData(f).get('code')).replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) throw new Error('Type the 6 numbers your app shows.');
    await auth.finishMfaSetup(code);
    A.setup = { step: 'codes', backupCodes: A.setup.backupCodes };
    go('mfaSetup');
  },
  async fJoin(f) {
    const code = String(new FormData(f).get('code')).trim().toLowerCase().replace(/\s+/g, ' ');
    if (code.split(' ').length !== 6) throw new Error('The code is 6 words, like “maple otter cocoa snowy pine robin”.');
    const svc = await nestService();
    await svc.acceptInvite(code);
    await openMyNest('You’re in! 🎉');
  },
  async fKidSignin(f) {
    const v = Object.fromEntries(new FormData(f));
    if (!v.username.trim() || !v.pass) throw new Error('Type your username and passphrase.');
    try { await auth.kids.signIn(v.username, v.pass); }
    catch (e) { A.paired = await auth.kids.pairedKids(); throw e; } // a locked device forgets the sign-in
    await afterSignIn();
  },
  async fKidSetup(f) {
    const v = Object.fromEntries(new FormData(f));
    if (!v.code.trim()) throw new Error('Scan or type the code from the parent’s phone.');
    if (v.pass !== v.pass2) throw new Error('The two passphrases are different. Type them again.');
    await auth.kids.pair(v.code.replace(/\s+/g, ''), v.pass);
    stopScan();
    await afterSignIn();
  },
  async fStartNest(f) {
    const name = String(new FormData(f).get('name')).trim(), kind = new FormData(f).get('kind') === 'couple' ? 'couple' : 'family';
    if (!name) throw new Error('Give your Nest a name.');
    // Google Drive: Google's window first (it must open straight from the tap), then the Nest, then the link.
    const code = new FormData(f).get('store') === 'drive' ? await drive.nestCode() : null;
    const svc = await nestService();
    await svc.createNest({ name, kind, profile: { name: firstName(A.user), face: '🦊', c: '#D94F5C', on: true } });
    let notice = '';
    if (code) {
      try { await svc.call('setMediaStore', { nestId: svc.nest.id, store: 'drive', code }); notice = `Welcome to ${name} 🔐 Photos and videos go to your Google Drive.`; }
      catch (e) { notice = `Your Nest is ready. Google Drive didn't connect (${e.message}), so photos use the Aura cloud for now. You can connect it in My Nest.`; }
    }
    await enterNest(svc, notice);
  },
};
// Family tools' forms (see above).
FORMS.fGrocery = async f => {
  const v = f.item.value; if (!v.trim()) throw new Error('Type what you\'re out of first.');
  const added = await tools.addItems(store.service, v);
  f.item.value = ''; await reloadTools(); toast(added.length ? `Added to the list 🛒` : 'That\'s on the list already');
};
FORMS.fChore = async f => {
  const v = Object.fromEntries(new FormData(f));
  await tools.addChore(store.service, v); await reloadTools(); toast('Chore added ⭐');
};
FORMS.fMeals = async f => {
  const v = Object.fromEntries(new FormData(f));
  const parents = FAMILY.filter(m => m.role === 'parent').length, kidAges = kidsInNest().map(k => k.age).filter(Boolean);
  await tools.planMeals(store.service, { adults: parents, kidAges, busyDays: v.busy ? v.busy.split(',') : [], wishes: v.wishes });
  await reloadTools(); toast('Your week\'s dinners are planned 🍽️');
};


async function beginSetup(password) {
  try {
    const { qrLink, backupCodes } = await auth.startMfaSetup(password);
    const secret = new URL(qrLink).searchParams.get('secret') ?? '';
    A.setup = { step: 'scan', backupCodes, secret, qrSvg: await QRCode.toString(qrLink, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) };
    go('mfaSetup');
  } finally { setupPassword = null; }
}

// Signed in (and past the code step, if there was one): parents without two-step sign-in set it up first.
async function afterSignIn({ notice = '' } = {}) {
  const user = await auth.currentUser();
  if (!user) { setupPassword = null; go('signin', { notice: 'Please sign in.' }); return; }
  A.user = user;
  if (!isKidAccount(user) && user.twoFactorEnabled !== true) {
    if (setupPassword) { const p = setupPassword; A.setup = { step: 'password' }; state.screen = 'mfaSetup'; await beginSetup(p); }
    else { A.setup = { step: 'password' }; go('mfaSetup'); }
    return;
  }
  setupPassword = null;
  await openMyNest(notice);
}

let liveService = null;
async function nestService() {
  return (liveService ??= createNestService({ transport: await createGen3Transport({ backend: backend() }), keystore: browserKeystore, deviceLabel: deviceLabel() }));
}
async function openMyNest(notice = '') {
  const svc = await nestService();
  const [nestId] = await svc.myNests();
  if (!nestId) { go('startNest', { notice }); return; }
  await svc.openNest(nestId);
  // A new device of someone already in the Nest waits for one of their devices to approve it.
  if (svc.nest.pending) { if (state.screen !== 'pending') go('pending'); return; }
  // Just joined: the Nest's keys come from a parent's device the next time it opens Aura Nest.
  if (!svc.nest.keys.family) { if (state.screen !== 'keysPending') go('keysPending'); return; }
  await ensureProfile(svc);
  await enterNest(svc, notice);
}
// Someone who joined before the keys reached them names themselves now (the profile is encrypted).
async function ensureProfile(svc) {
  const mine = svc.nest.members.find(m => m.id === svc.me.id);
  if (!mine || mine.profile) return;
  const kid = isKidAccount(A.user), raw = kid ? String(A.user?.name ?? '').split(/[._-]/)[0] : firstName(A.user);
  const name = (raw.charAt(0).toUpperCase() + raw.slice(1)) || 'Me';
  await svc.setProfile({ name, face: kid ? '🐰' : '🐻' });
  await svc.refresh();
}
let lastMemberCount = 0;
async function enterNest(svc, notice = '') {
  await store.attach(svc);
  lastMemberCount = svc.nest.members.length; state.extrasAt = 0;
  Object.assign(state, { trial: false, me: svc.me.id, screen: 'app', tab: 'home', chat: 'family', jfilter: 'all', game: null });
  render(); scrollTo(0, 0);
  toast(notice || `Welcome to ${NEST_NAME()} 🔐`);
}

async function signOut() {
  try { await auth.logOut(); } catch (e) { toast(e.message); return; }
  location.replace('/'); // a fresh page: nothing of this account stays in memory
}

async function authAction(t) {
  const a = t.dataset.auth;
  if (a === 'resend') return busy(t, async () => {
    await auth.resendVerification(A.email);
    A.resendAt = Date.now() + RESEND_WAIT; go('checkEmail', { notice: 'Sent. The newest link is the one to use.' });
  });
  if (a === 'useBackup' || a === 'useApp') { A.needsBackup = a === 'useBackup'; go('code'); return; }
  if (a === 'copyCodes') { navigator.clipboard?.writeText(A.setup.backupCodes.join('\n')).then(() => toast('Copied')).catch(() => toast('Couldn’t copy. Write them down instead.')); return; }
  if (a === 'saveCodes') {
    const url = URL.createObjectURL(new Blob([`Aura Nest backup codes for ${A.user?.email ?? 'your account'}\nEach one signs you in once.\n\n${A.setup.backupCodes.join('\n')}\n`], { type: 'text/plain' }));
    Object.assign(document.createElement('a'), { href: url, download: 'aura-nest-backup-codes.txt' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000); return;
  }
  if (a === 'codesDone') return busy(t, async () => { A.setup = null; await afterSignIn({ notice: 'Two-step sign-in is on 🔐' }); });
  if (a === 'retryNest') return busy(t, async () => { await openMyNest(); });
  if (a === 'scan') { scanning ? stopScan() : startScan(); return; }
  if (a === 'signout') return signOut();
}

// On load: finish a sign-in from an emailed link, or pick up a session from before.
async function boot() {
  if (!live) { render(); return; }
  state.screen = 'loading'; render();
  try {
    const problem = auth.linkProblem(), confirmed = auth.justConfirmed();
    const user = await auth.currentUser();
    if (user) return await afterSignIn();
    if (problem) { go('signin', { notice: problem }); return; }
    if (confirmed) { go('signin', { notice: 'Your email is confirmed 🎉 Sign in to continue.' }); return; }
  } catch (e) { A.notice = e.message; }
  state.screen = 'welcome'; render();
}

// ---------- family: invites, kids, devices ----------
const MAX_MEMBERS = 4;
const maxMembers = () => isCouple() ? 2 : MAX_MEMBERS;
const nestFull = () => (store.service?.nest?.readers?.length ?? 0) >= maxMembers();
const when = ms => new Date(ms).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function familyButtons() {
  if (nestFull()) return `<p class="muted small" style="margin:10px 0 0">Your Nest is full (${maxMembers()} members).</p>`;
  if (isCouple()) return '<button class="btn block" data-fam="invite" style="margin-top:10px">＋ Invite your partner</button>';
  return `<div class="row2" style="margin-top:10px"><button class="btn" data-fam="invite">＋ Invite a parent</button><button class="btn" data-fam="addKid">＋ Add a kid</button></div>`;
}
function nestKindCard() {
  const svc = store.service, couple = isCouple(), canSwitch = svc?.nest?.rec?.owner === state.me;
  const hasKids = (svc?.nest?.readers ?? []).some(id => !svc.nest.parents.includes(id)) || (svc?.nest?.readers?.length ?? 0) > 2;
  return `<div class="card"><h3 style="font-size:17px">Who this Nest is for</h3>
    <div class="seg" style="margin-top:8px"><button data-kind="couple" class="${couple ? 'on' : ''}" ${couple || hasKids || !canSwitch ? 'disabled' : ''}>💞 Just us two</button><button data-kind="family" class="${couple ? '' : 'on'}" ${!couple || !canSwitch ? 'disabled' : ''}>👨‍👩‍👧 Family with kids</button></div>
    <p class="muted small" style="margin:8px 0 0">${couple ? 'Kid features are hidden. Switch to "Family with kids" any time to add kids.'
      : hasKids ? '"Just us two" is for two grown-ups, so it\'s not available while your Nest has kids or more people.' : 'Just the two of you? "Just us two" hides all the kid features.'}
      ${canSwitch ? '' : ' Only the parent who made the Nest can change this.'}</p></div>`;
}
function kidsCard() {
  const kids = state.kids ?? [];
  if (!kids.length) return '';
  return `<div class="card"><h3 style="font-size:17px;margin-bottom:4px">Kids’ devices</h3>
    ${kids.map(k => `<div class="mem"><span class="av sm" style="--c:#8C6BB1">🧒</span><span class="nm">${esc(k.name ?? k.username)}${k.name ? `<br><span class="muted small">${esc(k.username)}</span>` : ''}</span>
      <span class="chip ${k.paired ? 'fam' : 'me'}">${k.paired ? 'Set up' : 'Not set up'}</span>
      <button class="tb" data-fam="resetKid" data-kid="${esc(k.kidId)}" data-user="${esc(k.username)}">${k.paired ? 'Reset device' : 'New code'}</button></div>`).join('')}
    <p class="muted small" style="margin:8px 0 0">Lost or new tablet? Reset it: the old device stops working, and you set up the new one with a fresh code.</p></div>`;
}
function devicesCard() {
  const list = state.devices;
  if (!list) return `<div class="card"><h3 style="font-size:17px">My devices</h3><p class="muted small" style="margin:6px 0 0">Loading…</p></div>`;
  return `<div class="card"><h3 style="font-size:17px;margin-bottom:4px">My devices</h3>
    ${list.map(d => `<div class="mem dev"><span class="nm" style="font-size:15px">${d.thisDevice ? '📍 ' : '💻 '}${esc(d.label || 'A device')}${d.thisDevice ? ' <span class="muted small">(this device)</span>' : ''}<br><span class="muted small">Added ${esc(new Date(d.addedAt).toLocaleDateString())}</span></span>
      <span class="chip ${d.approved ? 'fam' : 'par'}">${d.approved ? 'Approved' : 'Waiting'}</span>
      ${d.approved ? '' : `<button class="tb" data-fam="approve" data-dev="${esc(d.deviceId)}">Approve</button>`}
      ${d.thisDevice ? '' : `<button class="tb" data-fam="removeDevice" data-dev="${esc(d.deviceId)}">Remove</button>`}</div>`).join('')}
    <p class="muted small" style="margin:8px 0 10px">A device you sign in on for the first time waits here until you approve it. Only approve devices you know are yours.</p>
    ${state.trial ? '' : '<button class="btn block" data-fam="everywhere">🚪 Sign out everywhere</button>'}</div>`;
}
async function loadExtras({ quiet = false } = {}) {
  const svc = store.service;
  if (!svc?.nest || svc.nest.pending) return;
  state.extrasAt = Date.now();
  const was = JSON.stringify([state.devices, state.kids]);
  try {
    [state.devices, state.kids] = await Promise.all([svc.myDevices(), svc.kids()]);
    // Real safety codes, from each pair of member keys (nest-crypto safetyCode).
    state.safety = await Promise.all(FAMILY.filter(m => m.id !== state.me && svc.nest.members.some(x => x.id === m.id && x.publicJwk))
      .map(async m => ({ m, code: await svc.safetyCodeWith(m.id) })));
  }
  catch (e) { if (!quiet) toast(e.message); return; }
  // Redraw only when something changed, so a background check doesn't interrupt typing.
  if (state.screen === 'app' && state.tab === 'nest' && JSON.stringify([state.devices, state.kids]) !== was) refreshView();
}
const reloadExtras = () => { state.extrasAt = 0; loadExtras(); };

// A bottom sheet in the app's style. sticky: only its own buttons close it (for a code shown once).
function sheet(html, { sticky = false } = {}) {
  const wrap = document.createElement('div'); wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet famsheet">${html}</div>`;
  // Closing redraws the screen: what the sheet changed (a new kid, a reset) shows at once.
  wrap.addEventListener('click', e => { if ((!sticky && e.target === wrap) || e.target.closest('[data-close]')) { wrap.remove(); refreshView(); } });
  document.body.append(wrap);
  wrap.querySelector('input')?.focus();
  return wrap;
}
const copy = (text, what = 'Copied') => navigator.clipboard?.writeText(text).then(() => toast(what)).catch(() => toast('Couldn’t copy. Select it and copy it instead.'));

function openInvite() {
  const w = sheet(`<h2>📨 Invite a parent</h2>
    <p class="muted">They create an account, turn on two-step sign-in, then choose <b>Join with a code</b> and type the code. Each code works once.</p>
    ${errLine}<div style="display:flex;gap:10px"><button class="btn" style="flex:1" data-close>Cancel</button><button class="btn primary" style="flex:2" data-make>Make an invite code</button></div>`);
  w.querySelector('[data-make]').addEventListener('click', e => busy(e.currentTarget, async () => {
    const code = await store.service.createInvite('parent');
    const expires = Date.now() + 48 * 3600e3;
    w.querySelector('.sheet').innerHTML = `<h2>📨 Your invite code</h2>
      <div class="safety invite">${esc(code)}</div>
      <p class="muted small" style="margin:10px 0">Expires ${esc(when(expires))} (in 48 hours). Share it in person or by a message only they see. It works once.</p>
      <div style="display:flex;gap:10px"><button class="btn" style="flex:1" data-copy>📋 Copy</button><button class="btn primary" style="flex:1" data-close>Done</button></div>`;
    w.querySelector('[data-copy]').addEventListener('click', () => copy(code));
  }));
}

function openAddKid() {
  const w = sheet(`<h2>🧒 Add a kid</h2>
    <form id="fAddKid" class="authform" novalidate>
      ${field('Pick a username', 'name="username" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="24" required placeholder="anya.sunny"', '3–24 letters, numbers, dots, dashes or underscores. It’s unique across Aura Nest, and your kid types it to sign in.')}
      ${errLine}<div style="display:flex;gap:10px"><button type="button" class="btn" style="flex:1" data-close>Cancel</button><button class="btn primary" style="flex:2">Make a setup code</button></div>
    </form>`);
  const f = w.querySelector('form');
  f.addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); busy(f, async () => {
    const username = String(new FormData(f).get('username')).trim().toLowerCase();
    if (!username) throw new Error('Pick a username first.');
    const login = await store.service.createKidLogin(username);
    w.remove(); await showPairing(login); reloadExtras();
  }); });
}

function openResetKid(kidId, username) {
  const w = sheet(`<h2>🔄 Reset ${esc(username)}’s device?</h2>
    <p class="muted">Their current device stops working right away, and you get a fresh code to set up the new one. Their posts stay in the Nest.</p>
    ${errLine}<div style="display:flex;gap:10px"><button class="btn" style="flex:1" data-close>Cancel</button><button class="btn primary" style="flex:2" data-go-reset>Reset device</button></div>`);
  w.querySelector('[data-go-reset]').addEventListener('click', e => busy(e.currentTarget, async () => {
    const login = await store.service.resetKidDevice(kidId);
    w.remove(); await showPairing(login); reloadExtras();
  }));
}

// The kid's sign-in as a QR code and a typed code, shown once: Aura Nest never stores it.
async function showPairing(login) {
  const code = auth.makePairingCode({ username: login.username, nestId: login.nestId, login: login.login });
  const qr = await QRCode.toString(code, { type: 'svg', margin: 1, errorCorrectionLevel: 'L' });
  const w = sheet(`<h2>📱 Set up ${esc(login.username)}’s device</h2>
    <ol class="steps"><li>On your kid’s device, open Aura Nest and tap <b>Kid sign-in</b>, then <b>Set up this device</b>.</li>
      <li>Scan this code (or type it).</li><li>Your kid picks a secret passphrase of 3 words.</li></ol>
    <div class="qr">${qr}</div>
    <details class="small"><summary>Type the code instead</summary><p class="secret">${esc(code)}</p><button class="tb" data-copy>📋 Copy the code</button></details>
    <p class="warn">⚠️ This code shows only once. Anyone who has it can set up a device as ${esc(login.username)}, so don’t send it around.</p>
    <button class="btn primary block" data-close>Done</button>`, { sticky: true });
  w.querySelector('[data-copy]').addEventListener('click', () => copy(code));
}

function openSignOutEverywhere() {
  const w = sheet(`<h2>🚪 Sign out everywhere?</h2>
    <p class="muted">Every device signed in to your account is signed out, this one too. Use it if a phone or computer was lost or stolen, then remove that device here when you’re back.</p>
    ${errLine}<div style="display:flex;gap:10px"><button class="btn" style="flex:1" data-close>Cancel</button><button class="btn primary" style="flex:2" data-everywhere>Sign out everywhere</button></div>`);
  w.querySelector('[data-everywhere]').addEventListener('click', e => busy(e.currentTarget, async () => {
    await auth.signOutEverywhere();
    location.replace('/');
  }));
}

function familyAction(t) {
  const d = t.dataset, svc = store.service;
  if (d.fam === 'invite') return openInvite();
  if (d.fam === 'addKid') return openAddKid();
  if (d.fam === 'resetKid') return openResetKid(d.kid, d.user);
  if (d.fam === 'everywhere') return openSignOutEverywhere();
  if (d.fam === 'approve') return busy(t, async () => { await svc.approveDevice(d.dev); toast('Approved. That device can open your Nest now 🔐'); reloadExtras(); });
  if (d.fam === 'removeDevice') return busy(t, async () => { await svc.removeDevice(d.dev); toast('Removed. If it was lost or stolen, also sign out everywhere.'); reloadExtras(); });
}

// ---------- scanning a kid's setup code (camera) ----------
let scanning = null;
async function startScan() {
  const box = $('#scanBox'), video = box?.querySelector('video');
  if (!video) return;
  if (!navigator.mediaDevices?.getUserMedia) { toast('This device can’t use its camera here. Type the code instead.'); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); }
  catch { toast('No camera, or it wasn’t allowed. Type the code instead.'); return; }
  const { default: jsQR } = await import('jsqr');
  scanning = { stream, stop: false };
  video.srcObject = stream; await video.play().catch(() => {});
  box.hidden = false; $('#scanBtn').textContent = 'Stop the camera';
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  const tick = () => {
    if (!scanning || scanning.stream !== stream) return;
    if (video.videoWidth) {
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0);
      const hit = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
      if (hit?.data) { const ta = $('#fKidSetup [name=code]'); if (ta) ta.value = hit.data; stopScan(); toast('Code scanned ✓ Now pick a passphrase.'); $('#fKidSetup [name=pass]')?.focus(); return; }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
function stopScan() {
  if (!scanning) return;
  scanning.stream.getTracks().forEach(tr => tr.stop());
  scanning = null;
  const box = $('#scanBox'); if (box) box.hidden = true;
  const b = $('#scanBtn'); if (b) b.textContent = '📷 Scan the code';
}

// ---------- shell ----------
const TABS = [['home', '🏡', 'Home'], ['chat', '💬', 'Chat'], ['calls', '📞', 'Calls'], ['journal', '📒', 'Journal'], ['board', '📅', 'Board'], ['play', '🎮', 'Play']];
const TITLES = { get home() { return NEST_NAME(); }, chat: 'Chat', calls: 'Calls', journal: 'Journal', board: 'Family Board', play: 'Play', nest: 'My Nest' };
function render() {
  document.body.dataset.season = season();
  document.body.classList.toggle('anime', look === 'anime');
  kindLabels();
  document.body.classList.toggle('kid', state.screen === 'app' && isKid());
  if (state.screen === 'welcome') { $('#app').innerHTML = welcome(); return; }
  if (AUTH[state.screen]) { $('#app').innerHTML = AUTH[state.screen](); $('.authcard input:not([type=checkbox])')?.focus(); return; }
  const me = who(state.me);
  const view = { home, chat, calls, journal, board, play, nest }[state.tab]();
  $('#app').innerHTML = `<div class="shell">
    <header class="top"><div class="brand">${LOGO}<div style="min-width:0"><h1>${TITLES[state.tab]}</h1><span class="e2e">🔐 Private · end-to-end encrypted</span></div></div>
      <button class="me-btn" id="meBtn">${av(me, 'sm')}${me.name} ▾</button></header>
    <div id="menu" class="menu hidden">${store.personas().length > 1 ? `<div class="hd">Try it as</div>
      ${FAMILY.map(m => `<button data-me="${m.id}" class="${m.id === state.me ? 'on' : ''}">${av(m, 'sm')}<span>${m.name}<small>${m.role === 'parent' ? (adultsOnly() ? 'Partner' : 'Parent') : 'Kid · ' + m.age}</small></span></button>`).join('')}` : ''}
      <div class="hd" style="margin-top:6px">Look</div><div class="seg looks" style="margin:0 4px 6px"><button data-look="anime" class="${look === 'anime' ? 'on' : ''}">✨ Anime</button><button data-look="classic" class="${look === 'classic' ? 'on' : ''}">📒 Classic</button></div>
      <div class="hd" style="margin-top:6px">Season</div><div style="padding:0 4px 4px">${seasonPicker()}</div><div class="hd" style="margin-top:6px">Nest</div><button data-tab="nest">🪺 My Nest & privacy</button></div>
    ${state.trial ? `<div class="trialbar"><span title="Made-up ${isCouple() ? 'couple' : 'family'}. Nothing is saved or sent.">👀 <b>Trial</b></span><button data-go="switch">Switch person</button><button data-go="trial" ${isCouple() ? '' : 'data-couple="1"'}>${isCouple() ? '👨‍👩‍👧 Family with kids' : '💞 Just us two'}</button><button data-go="welcome" aria-label="Exit the tour" title="Exit the tour">✕</button></div>` : ''}
    <main>${view}</main>
    <nav class="nav">${TABS.map(([k, i, l]) => `<button data-tab="${k}" class="${state.tab === k ? 'on' : ''}"><span class="ic">${i}</span>${l}</button>`).join('')}</nav>
  </div>`;
  if (state.tab === 'chat') { const m = document.querySelector('.msgs'); if (m) scrollTo(0, document.body.scrollHeight); }
  if (state.tab === 'play' && state.game === 'doodle') doodle.mount();
  if (state.tab === 'nest' && !state.extrasAt) loadExtras();
  syncCalls();
}
document.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  const d = t.dataset;
  if (doodle.click(t)) return;
  if (d.go === 'kid' || d.go === 'kidSignin' || d.go === 'kidSetup') {
    if (!live) { toast('Kid sign-in opens when Aura Nest goes live. Take the tour meanwhile 👀'); return; }
    auth.kids.pairedKids().then(p => { A.paired = p; go(d.go === 'kid' ? (p.length ? 'kidSignin' : 'kidSetup') : d.go); });
    return;
  }
  if (d.go === 'join' || d.go === 'startNest') { go(d.go); return; }
  if (d.kidname) { const u = $('#fKidSignin [name=username]'); if (u) { u.value = d.kidname; $('#fKidSignin [name=pass]').focus(); } return; }
  if (d.fam) { familyAction(t); return; }
  if (d.go === 'tryAi') { // from the tour: leave the made-up family, then register or sign in
    if (!live) { toast('Sign-in opens when Aura Nest goes live. Take the tour meanwhile 👀'); return; }
    doodle.reset(); state.trial = false; state.tab = 'home'; state.game = null; state.chat = 'family';
    A.needsBackup = false; go(t.dataset.to); return;
  }
  if (d.go === 'register' || d.go === 'signin') {
    if (!live) { toast('Sign-in opens when Aura Nest goes live. Take the tour meanwhile 👀'); return; }
    A.needsBackup = false; go(d.go); return;
  }
  if (d.auth) { authAction(t); return; }
  if (d.go === 'switch') { $('#menu').classList.remove('hidden'); return; }
  if (d.go === 'trial') {
    t.disabled = true; t.textContent = 'Opening your Nest… 🔐';
    const couple = !!d.couple;
    store.startDemo({ couple }).then(() => { state.extrasAt = 0; state.toolsAt = 0; state.recapAt = 0; state.trial = true; state.me = store.me; state.screen = 'app'; state.tab = 'home'; state.boardTab = 'cal'; state.chat = 'family'; render(); scrollTo(0, 0);
      toast(couple ? `Welcome to ${NEST_NAME()}! You're Sam. Tap Switch person to see it as Alex.` : `Welcome to ${NEST_NAME()}! You're Mom. Tap Switch person to see it as a kid.`); })
      .catch(err => { t.disabled = false; t.textContent = 'Try again'; toast(err.message); });
    return;
  }
  if (d.go === 'welcome') { doodle.reset(); A.notice = ''; state.trial = false; state.screen = 'welcome'; state.tab = 'home'; state.game = null; render(); scrollTo(0, 0); return; }
  if (t.id === 'meBtn') { $('#menu').classList.toggle('hidden'); return; }
  if (d.face) { saveProfile({ face: d.face, photo: null }); return; }
  if (d.col && t.closest('.colors')) { saveProfile({ c: d.col }); return; }
  if (d.prof === 'nophoto') { saveProfile({ photo: null }); return; }
  if (d.install) { installPrompt?.prompt(); installPrompt?.userChoice.finally(() => { installPrompt = null; refreshView(); }); return; }
  if (d.look) { look = d.look; try { localStorage.setItem('nest-look', look); } catch {} render(); $('#menu')?.classList.remove('hidden'); toast(look === 'anime' ? '✨ Anime look on' : '📒 Classic look on'); return; }
  if (d.season) { state.season = d.season; try { localStorage.setItem('nest-season', d.season); } catch {} const keep = !$('#menu')?.classList.contains('hidden'); render(); if (keep) $('#menu').classList.remove('hidden'); toast(d.season === 'auto' ? `Auto: it's ${season()} now` : `${SEASONS.find(x => x[0] === d.season)[1]} ${SEASONS.find(x => x[0] === d.season)[2]} look on`); return; }
  if (d.me) { doodle.reset(); state.extrasAt = 0; state.toolsAt = 0; state.recapAt = 0; store.use(d.me).then(() => { state.me = d.me; state.chat = 'family'; state.jfilter = 'all'; render(); toast(`Now viewing as ${who(d.me).name} (${who(d.me).role === 'kid' ? 'Kid' : 'Parent'})`); }); return; }
  if (d.tab != null && d.tab !== '') { doodle.reset(); if (d.tab === 'nest') state.extrasAt = 0; state.tab = d.tab; if (d.tab !== 'play') state.game = null; render(); scrollTo(0, 0); return; }
  if (d.chat) { state.chat = d.chat; render(); return; }
  if (d.jf) { state.jfilter = d.jf; render(); return; }
  if (d.sum) { state.jsum = d.sum; render(); return; }
  if (d.bk) { onBackup(d.bk, t); return; }
  if (d.recap) { onRecap(d.recap, t); return; }
  if (d.media) { openViewer(d.media); return; }
  if (d.mstore) { if (t.disabled || t.classList.contains('on')) return; setMediaStore(d.mstore, t); return; }
  if (d.kind) {
    t.disabled = true;
    store.service.setNestKind(d.kind).then(() => { refreshView(); toast(d.kind === 'couple' ? 'Now a "Just us two" Nest 💞' : 'Now a family Nest 👨‍👩‍👧'); })
      .catch(err => { toast(err.message); t.disabled = false; });
    return;
  }
  if (d.board) { state.boardTab = d.board; render(); scrollTo(0, 0); return; }
  if (d.g) { onTool('g', d.g, d.id, t); return; }
  if (d.c) { onTool('c', d.c, d.id, t); return; }
  if (d.checkin) { onTool('checkin', d.checkin, null, t); return; }
  if (d.askloc) { onTool('askloc', 'ask', d.askloc, t); return; }
  if (d.push) { onPush(d.push, t); return; }
  if (d.loc) { onTool('loc', d.loc, d.id, t); return; }
  if (d.cap === 'write') { openWriteCapsule(); return; }
  if (d.cap === 'open') { openCapsuleLetter(d.id, t); return; }
  if (d.calnav !== undefined) {
    const n = new Date(), c = state.cal ?? { y: n.getFullYear(), m: n.getMonth() };
    state.cal = +d.calnav === 0 ? { y: n.getFullYear(), m: n.getMonth() } : (({ y, m }) => ({ y: y + Math.floor((m + +d.calnav) / 12), m: ((m + +d.calnav) % 12 + 12) % 12 }))(c);
    render(); return;
  }
  if (d.call) { if (isTour()) openCall(d.call); else startCall(d.call); return; }
  if (d.new) { openSheet(d.new); return; }
  if (d.react) { store.react(d.react, !ANNOUNCE.reacts[d.react].includes(state.me)); return; }
  if ('game' in d) { doodle.reset(); state.game = d.game || null; render(); scrollTo(0, 0); return; }
  if ('soon' in d) { toast('Coming in the full app ✨'); return; }
  if (d.cell != null) {
    const i = +d.cell; if (state.ttt[i] || tttWinner(state.ttt)) return;
    state.ttt[i] = 'X'; render();
    if (!tttWinner(state.ttt)) setTimeout(() => { const free = state.ttt.map((v, j) => v ? -1 : j).filter(j => j >= 0); state.ttt[free[Math.floor(Math.random() * free.length)]] = 'O'; render(); }, 500);
    return;
  }
  if ('reset' in d) { state.ttt = Array(9).fill(''); render(); return; }
});
document.addEventListener('change', async e => {
  if (e.target.id === 'codesSaved') { $('#codesDone').disabled = !e.target.checked; return; }
  if (e.target.id === 'profPhoto' && e.target.files[0]) { try { saveProfile({ photo: await squarePhoto(e.target.files[0], 240) }); } catch (err) { toast(err.message); } return; }
  if (e.target.id === 'profName') { const v = e.target.value.trim(); if (v) saveProfile({ name: v }); return; } if (e.target.name === 'st') { state.store = e.target.value; toast('Storage choice saved'); } });
document.addEventListener('submit', e => {
  if (FORMS[e.target.id]) { e.preventDefault(); busy(e.target, () => FORMS[e.target.id](e.target)); return; }
  if (e.target.id === 'dgGuess') { e.preventDefault(); doodle.submit(e.target); return; }
  if (e.target.id !== 'send') return; e.preventDefault();
  const v = $('#msgIn').value.trim(); if (!v) return;
  $('#msgIn').value = '';
  if (state.chat === 'ai') {
    AI_CHAT.push({ from: state.me, text: v }); render();
    store.service.askAi(isKid() ? 'kidFriend' : 'friend', v, who(state.me).age).then(t => { AI_CHAT.push({ from: 'ai', text: t }); render(); }).catch(() => toast('AI Friend is resting. Try again soon.'));
  } else store.sendMessage(state.chat, v).catch(e => toast(e.message));
});
document.addEventListener('pointerdown', e => { const m = $('#menu'); if (m && !m.classList.contains('hidden') && !e.target.closest('#menu, #meBtn')) m.classList.add('hidden'); });

// Redraw after new data, keeping anything typed in the chat box.
function refreshView() {
  if (state.screen !== 'app' || (state.tab === 'play' && state.game) || document.querySelector('.sheet-wrap')) return;
  const inp = $('#msgIn'), typed = inp?.value, focused = document.activeElement === inp;
  render();
  if (typed && $('#msgIn')) { $('#msgIn').value = typed; if (focused) $('#msgIn').focus(); }
}
store.onChange(kind => { if (kind === 'tools') { state.toolsAt = Date.now(); loadTools().then(refreshView); } else refreshView(); });
const doodle = createDoodle({ FAMILY, who, state, av, esc, toast, render });
// The resend button counts down while "Check your email" is on screen.
setInterval(() => {
  const b = $('#resendBtn'); if (!b) return;
  const wait = Math.max(0, Math.ceil((A.resendAt - Date.now()) / 1000));
  b.disabled = wait > 0; if (!b.textContent.startsWith('One moment')) b.textContent = wait ? `Send it again in ${wait}s` : 'Send it again';
}, 1000);
// Every few seconds: a device waiting for approval or for its keys checks again, and a parent's device
// hands the Nest keys to anyone who has just joined (a new parent, a kid's new device).
let checking = false;
setInterval(async () => {
  if (!live || checking || document.hidden) return;
  checking = true;
  try {
    if (state.screen === 'pending' || state.screen === 'keysPending') await openMyNest();
    else if (state.screen === 'app' && !state.trial && liveService?.me?.role === 'parent') {
      const n = await liveService.memberCount();
      if (n !== lastMemberCount) {
        lastMemberCount = n;
        await liveService.openNest(liveService.nest.id);
        await store.attach(liveService);
        state.extrasAt = 0; refreshView();
      } else if (state.tab === 'nest') await loadExtras({ quiet: true }); // a device waiting for approval shows up
    }
  } catch (e) { console.warn('background check', e); }
  finally { checking = false; }
}, 8000);
boot();
