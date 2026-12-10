// Doodle & Guess: one person draws, everyone else guesses. The AI picks a secret word for each drawer,
// matched to their age, and everyone gets a turn. In this preview the other players are simulated.

const WORDS = {
  easy: ['snowman', 'mitten', 'cat', 'fish', 'sun', 'house', 'tree', 'star', 'apple', 'hat'],
  medium: ['penguin', 'igloo', 'sled', 'scarf', 'reindeer', 'cookie', 'rocket', 'umbrella', 'pizza', 'dinosaur'],
  hard: ['hot cocoa', 'fireplace', 'snow globe', 'ice skates', 'gingerbread house', 'northern lights'],
};
const TIPS = {
  snowman: 'Three circles stacked, biggest at the bottom. Add a carrot nose!', mitten: 'Draw your hand shape with the thumb out, no fingers.',
  'hot cocoa': 'A mug with steam swirls and tiny marshmallows on top.', fireplace: 'A brick box with flames inside and stockings hanging.',
  'snow globe': 'A big circle on a little base with a tiny scene inside.', 'ice skates': 'A boot shape with a long flat blade under it.',
  'gingerbread house': 'A house with icing zig-zags and candy dots.', 'northern lights': 'Wavy ribbons across a night sky over trees.',
  penguin: 'An egg shape, white tummy, little flippers and orange feet.', igloo: 'Half a circle made of bricks with a round door.',
};
const COLORS = ['#22304A', '#D94F5C', '#E8833A', '#F2B544', '#2F8F7A', '#6FA8DC', '#8C6BB1', '#8E5A36'];

// Simple ready-made sketches the simulated players "draw", in a 400 x 300 box.
const ring = (cx, cy, r, n = 28) => Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos(i / n * Math.PI * 2), cy + r * Math.sin(i / n * Math.PI * 2)]);
const SKETCHES = {
  snowman: [{ c: '#22304A', w: 4, p: ring(200, 225, 55) }, { c: '#22304A', w: 4, p: ring(200, 135, 40) }, { c: '#22304A', w: 4, p: ring(200, 70, 28, 22) },
    { c: '#22304A', w: 7, p: [[190, 64], [191, 65]] }, { c: '#22304A', w: 7, p: [[210, 64], [211, 65]] }, { c: '#E8833A', w: 5, p: [[200, 76], [228, 80], [200, 84]] },
    { c: '#D94F5C', w: 9, p: [[176, 102], [224, 102], [230, 126]] }, { c: '#8E5A36', w: 4, p: [[162, 130], [110, 100], [96, 88]] }, { c: '#8E5A36', w: 4, p: [[238, 130], [290, 104], [304, 92]] }],
  fish: [{ c: '#6FA8DC', w: 5, p: [[110, 150], [170, 95], [250, 105], [300, 150], [250, 195], [170, 205], [110, 150]] }, { c: '#6FA8DC', w: 5, p: [[300, 150], [350, 110], [345, 190], [300, 150]] },
    { c: '#22304A', w: 9, p: [[150, 138], [151, 139]] }, { c: '#8C6BB1', w: 4, p: [[200, 120], [215, 150], [200, 180]] }, { c: '#6FA8DC', w: 3, p: ring(80, 100, 8, 12) }, { c: '#6FA8DC', w: 3, p: ring(60, 70, 6, 12) }],
  sun: [{ c: '#F2B544', w: 6, p: ring(200, 150, 50) }, ...Array.from({ length: 10 }, (_, i) => { const a = i / 10 * Math.PI * 2; return { c: '#E8833A', w: 5, p: [[200 + 66 * Math.cos(a), 150 + 66 * Math.sin(a)], [200 + 100 * Math.cos(a), 150 + 100 * Math.sin(a)]] }; }),
    { c: '#22304A', w: 7, p: [[182, 140], [183, 141]] }, { c: '#22304A', w: 7, p: [[218, 140], [219, 141]] }, { c: '#22304A', w: 4, p: [[178, 164], [200, 178], [222, 164]] }],
  house: [{ c: '#8E5A36', w: 5, p: [[120, 140], [120, 260], [280, 260], [280, 140]] }, { c: '#D94F5C', w: 6, p: [[100, 145], [200, 60], [300, 145]] },
    { c: '#22304A', w: 4, p: [[180, 260], [180, 200], [220, 200], [220, 260]] }, { c: '#F2B544', w: 4, p: [[140, 165], [170, 165], [170, 190], [140, 190], [140, 165]] },
    { c: '#F2B544', w: 4, p: [[230, 165], [260, 165], [260, 190], [230, 190], [230, 165]] }, { c: '#8E5A36', w: 5, p: [[245, 105], [245, 70], [262, 70], [262, 118]] }],
};
const WRONG = ['a ball?', 'is it a cloud?', 'a bird!', 'ummm… a potato? 🥔', 'a balloon?', 'a face?', 'pizza!!', 'a planet?'];

export function createDoodle(ctx) {
  const { FAMILY, who, state, av, esc, toast, render } = ctx;
  const dg = { phase: 'lobby', turn: 0, order: [], scores: {}, strokes: [], color: COLORS[0], size: 6, eraser: false, timers: [], feed: [], got: new Set(), time: 60, word: '' };
  const level = m => (m.role === 'kid' ? (m.age <= 7 ? 'easy' : 'medium') : 'hard');
  const drawer = () => who(dg.order[dg.turn]);
  const iDraw = () => dg.order[dg.turn] === state.me;
  const norm = s => s.toLowerCase().replace(/[^a-z ]/g, '').trim();

  function stop() { dg.timers.forEach(clearInterval); dg.timers.forEach(clearTimeout); dg.timers = []; }
  function newGame() {
    stop();
    dg.order = [state.me, ...FAMILY.map(m => m.id).filter(id => id !== state.me)];
    dg.scores = Object.fromEntries(dg.order.map(id => [id, 0])); dg.turn = 0; startTurn();
  }
  function startTurn() {
    stop();
    const d = drawer();
    // The AI's pick: a word sized to the drawer's age. Simulated players draw one of the ready-made sketches.
    if (iDraw()) { const list = WORDS[level(d)]; dg.word = list[Math.floor(Math.random() * list.length)]; }
    else dg.word = ['snowman', 'fish', 'sun', 'house'][(dg.turn - 1) % 4];
    dg.phase = 'play'; dg.strokes = []; dg.feed = []; dg.got = new Set(); dg.time = 60; dg.started = false; dg.hint = false;
    render();
  }
  function endTurn() { stop(); dg.phase = 'reveal'; render(); }

  // ---------- views ----------
  function view() {
    const back = '<button class="link" data-game="">‹ Games</button>';
    if (dg.phase === 'lobby') return `<div class="pad" style="padding-top:8px">${back}
      <div class="card" style="margin-top:10px;text-align:center">
        <div style="font-size:54px">✏️🤔</div><h2 style="font-size:26px">Doodle & Guess</h2>
        <p class="muted" style="margin:6px 0 14px">One person draws, everyone else guesses! <b>✨ AI whispers a secret word</b> to the artist, easy for little ones and trickier for grown-ups. Everyone gets a turn to draw.</p>
        <div class="turns">${FAMILY.map(m => `<div class="t">${av(m, 'sm')}${m.id === state.me ? 'You' : m.name}<b>${m.role === 'kid' ? (m.age <= 7 ? 'Easy' : 'Medium') : 'Tricky'}</b></div>`).join('')}</div>
        <button class="btn primary block" data-dg="start">Start game ❄️</button>
        <p class="muted small" style="margin:10px 0 0">Guess fast for more points. The artist gets points for every right guess.</p>
      </div></div>`;
    if (dg.phase === 'done') {
      const ranked = [...dg.order].sort((a, b) => dg.scores[b] - dg.scores[a]);
      return `<div class="pad" style="padding-top:8px">${back}<div class="card" style="margin-top:10px;text-align:center">
        <div style="font-size:54px">🏆</div><h2 style="font-size:26px">${esc(who(ranked[0]).id === state.me ? 'You win!' : who(ranked[0]).name + ' wins!')}</h2>
        <div class="podium">${ranked.map((id, i) => `<div>${['🥇', '🥈', '🥉', '🎖️'][i]} ${av(who(id), 'sm')} ${id === state.me ? 'You' : who(id).name}<b>${dg.scores[id]}</b></div>`).join('')}</div>
        <button class="btn primary block" data-dg="start">Play again</button></div></div>`;
    }
    const d = drawer(), turns = `<div class="turns">${dg.order.map((id, i) => `<div class="t ${i === dg.turn ? 'now' : ''}">${av(who(id), 'sm')}${i === dg.turn ? '✏️ ' : ''}${id === state.me ? 'You' : who(id).name}<b>${dg.scores[id]} pts</b></div>`).join('')}</div>`;
    if (dg.phase === 'reveal') {
      const last = dg.turn === dg.order.length - 1, nx = !last && who(dg.order[dg.turn + 1]);
      return `<div class="pad" style="padding-top:8px">${back}${turns}<div class="card" style="text-align:center">
        <p class="muted" style="margin:0">${iDraw() ? 'You drew' : esc(d.name) + ' drew'}</p><div class="reveal-word">${esc(dg.word)}</div>
        <p style="margin:4px 0 12px;font-weight:700">${dg.got.size ? `${[...dg.got].map(id => id === state.me ? 'You' : who(id).name).join(', ')} guessed it! 🎉` : 'Nobody got it this time ❄️'}</p>
        <div class="canvas-wrap"><canvas id="dgCanvas"></canvas></div>
        <button class="btn primary block" style="margin-top:14px" data-dg="next">${last ? 'See who won 🏆' : `Next: ${nx.id === state.me ? 'your' : esc(nx.name) + '\'s'} turn to draw ✏️`}</button></div></div>`;
    }
    const top = `<div class="dg-top">${av(d, 'sm')}<b>${iDraw() ? 'Your turn to draw!' : esc(d.name) + ' is drawing…'}</b><span class="timer" id="dgTime">${dg.time}s</span></div>`;
    const secret = iDraw()
      ? `<div class="secret" style="margin-top:10px"><span style="font-size:26px">✨</span><div><small>AI picked your word · only you can see it</small><span class="w">${esc(dg.word)}</span>${dg.hint ? `<small style="margin-top:4px">💡 ${esc(TIPS[dg.word] || 'Start with the biggest shape, then add the small details.')}</small>` : ''}</div>${dg.hint ? '' : '<button class="hint" data-dg="hint">💡 Tip</button>'}</div>`
      : `<div class="blanks" id="dgBlanks">${blanks()}</div><p class="muted small" style="text-align:center;margin:0">${dg.word.length} letters · letters appear as time runs out</p>`;
    const tools = iDraw() ? `<div class="tools">${COLORS.map(c => `<button class="sw ${dg.color === c && !dg.eraser ? 'on' : ''}" style="background:${c}" data-dg="color:${c}" aria-label="Colour"></button>`).join('')}
      <button class="tb ${dg.size === 4 ? 'on' : ''}" data-dg="size:4">Thin</button><button class="tb ${dg.size === 10 ? 'on' : ''}" data-dg="size:10">Thick</button>
      <button class="tb ${dg.eraser ? 'on' : ''}" data-dg="eraser">🧽 Eraser</button><button class="tb" data-dg="undo">↶ Undo</button><button class="tb" data-dg="clear">🗑️ Clear</button></div>` : '';
    const guess = iDraw() || dg.got.has(state.me) ? '' : `<form class="guessbar" id="dgGuess"><input id="dgIn" placeholder="Type your guess…" autocomplete="off" enterkeyhint="send"><button class="circle go">➤</button></form>`;
    return `<div class="pad" style="padding-top:8px">${back}${turns}<div class="card">${top}${secret}
      <div class="canvas-wrap"><canvas id="dgCanvas"></canvas>${iDraw() ? '' : `<span class="watching">👀 Watching ${esc(d.name)}</span>`}</div>${tools}${guess}
      <div class="feed" id="dgFeed">${dg.feed.join('')}</div></div></div>`;
  }
  function blanks() {
    const show = dg.time <= 15 ? 2 : dg.time <= 30 ? 1 : 0;
    return [...dg.word].map((ch, i) => ch === ' ' ? '&nbsp;' : (i < show ? ch.toUpperCase() : '_')).join(' ');
  }

  // ---------- canvas ----------
  let cv, g, scale = 1;
  function paint() {
    if (!g) return;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); g.setTransform(scale, 0, 0, scale, 0, 0);
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const s of dg.strokes) {
      if (!s.p.length) continue;
      g.strokeStyle = s.c; g.lineWidth = s.w; g.beginPath(); g.moveTo(...s.p[0]);
      s.p.forEach(pt => g.lineTo(...pt)); if (s.p.length === 1) g.lineTo(s.p[0][0] + .1, s.p[0][1]); g.stroke();
    }
  }
  function mount() {
    cv = document.getElementById('dgCanvas'); if (!cv) { g = null; return; }
    const r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); scale = cv.width / 400; g = cv.getContext('2d');
    if (dg.phase === 'reveal' && !dg.strokes.length && SKETCHES[dg.word]) dg.strokes = SKETCHES[dg.word].map(s => ({ ...s }));
    paint();
    if (dg.phase !== 'play') return;
    if (iDraw()) {
      let cur = null;
      const at = e => { const b = cv.getBoundingClientRect(); return [(e.clientX - b.left) / b.width * 400, (e.clientY - b.top) / b.height * 300]; };
      cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); cur = { c: dg.eraser ? '#FFFFFF' : dg.color, w: dg.eraser ? 24 : dg.size, p: [at(e)] }; dg.strokes.push(cur); paint(); };
      cv.onpointermove = e => { if (cur) { cur.p.push(at(e)); paint(); } };
      cv.onpointerup = cv.onpointercancel = () => { cur = null; };
    }
    if (!dg.started) { dg.started = true; run(); }
  }

  // ---------- the clock, simulated drawing and simulated guesses ----------
  function addFeed(html) { dg.feed.push(`<div>${html}</div>`); const f = document.getElementById('dgFeed'); if (f) { f.insertAdjacentHTML('beforeend', `<div>${html}</div>`); f.scrollTop = f.scrollHeight; } }
  function correct(id) {
    if (dg.got.has(id)) return;
    dg.got.add(id); const pts = 10 + Math.ceil(dg.time / 6);
    dg.scores[id] += pts; dg.scores[dg.order[dg.turn]] += 5;
    addFeed(`${av(who(id), 'sm')}<span class="ok">${id === state.me ? 'You' : esc(who(id).name)} guessed it! +${pts}</span>`);
    if (dg.got.size === dg.order.length - 1) setTimeout(endTurn, 900);
  }
  function run() {
    const guessers = dg.order.filter(id => id !== dg.order[dg.turn] && id !== state.me);
    const plan = [];
    guessers.forEach((id, i) => {
      plan.push({ at: 6 + i * 4 + Math.floor(Math.random() * 4), id, text: WRONG[(dg.turn * 3 + i) % WRONG.length] });
      if (who(id).age !== 6 || Math.random() < .6) plan.push({ at: 16 + i * 7 + Math.floor(Math.random() * 8), id, ok: true });
    });
    // A simulated artist draws its sketch a little at a time.
    if (!iDraw()) {
      const src = SKETCHES[dg.word]; let si = 0, pi = 0;
      dg.timers.push(setInterval(() => {
        if (si >= src.length) return;
        if (pi === 0) dg.strokes.push({ c: src[si].c, w: src[si].w, p: [] });
        dg.strokes[dg.strokes.length - 1].p.push(src[si].p[pi++]);
        if (pi >= src[si].p.length) { si++; pi = 0; }
        paint();
      }, 70));
    }
    let elapsed = 0;
    dg.timers.push(setInterval(() => {
      elapsed++; dg.time--;
      const t = document.getElementById('dgTime'); if (t) { t.textContent = dg.time + 's'; t.classList.toggle('low', dg.time <= 10); }
      const b = document.getElementById('dgBlanks'); if (b) b.innerHTML = blanks();
      for (const p of plan) if (p.at === elapsed) p.ok ? correct(p.id) : addFeed(`${av(who(p.id), 'sm')}<span>${esc(who(p.id).name)}: ${esc(p.text)}</span>`);
      if (dg.time <= 0) endTurn();
    }, 1000));
  }

  // ---------- input ----------
  function click(t) {
    const a = t.dataset.dg; if (!a) return false;
    if (a === 'start') newGame();
    else if (a === 'next') { if (dg.turn === dg.order.length - 1) { dg.phase = 'done'; render(); } else { dg.turn++; startTurn(); } }
    else if (a === 'hint') { dg.hint = true; render(); }
    else if (a.startsWith('color:')) { dg.color = a.slice(6); dg.eraser = false; syncTools(); }
    else if (a.startsWith('size:')) { dg.size = +a.slice(5); dg.eraser = false; syncTools(); }
    else if (a === 'eraser') { dg.eraser = true; syncTools(); }
    else if (a === 'undo') { dg.strokes.pop(); paint(); }
    else if (a === 'clear') { dg.strokes = []; paint(); }
    return true;
  }
  function syncTools() {
    document.querySelectorAll('.tools [data-dg]').forEach(b => {
      const a = b.dataset.dg;
      b.classList.toggle('on', a === 'eraser' ? dg.eraser : !dg.eraser && (a === 'color:' + dg.color || a === 'size:' + dg.size));
    });
  }
  function submit(form) {
    const inp = form.querySelector('#dgIn'), v = norm(inp.value); inp.value = ''; if (!v) return;
    if (v === norm(dg.word)) { correct(state.me); form.remove(); toast('You got it! 🎉'); }
    else if (norm(dg.word).includes(v) && v.length >= 3) addFeed(`${av(who(state.me), 'sm')}<span>You: ${esc(v)} <b style="color:#E8833A">· so close!</b></span>`);
    else addFeed(`${av(who(state.me), 'sm')}<span>You: ${esc(v)}</span>`);
  }
  function reset() { stop(); dg.phase = 'lobby'; }
  return { view, mount, click, submit, stop, reset };
}
