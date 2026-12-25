/* ROLL'EM — game controller */
(function () {
  'use strict';
  const E = window.RollemEngine;
  const MODES = window.ROLLEM_MODES || [{ id: 'all', name: 'Unlimited', icon: '🎲', desc: '' }];
  const topicOf = c => (window.ROLLEM_TOPIC_OVERRIDE || {})[c.id] || c.topic || (window.ROLLEM_TOPIC || {})[c.id] || 'misc';
  function catsForMode(mode, rating) {
    return window.ROLLEM_DATA.filter(c => {
      const t = topicOf(c);
      if (t === 'xmas') return !!window.ROLLEM_XMAS && (mode === 'xmas' || mode === 'all');
      if (mode === 'all') return rating === 'family' ? t !== 'after_dark' : true;
      if (mode === 'xmas') return ['christmas', 'winter', 'holiday', 'gift', 'cold', 'xmas_gift'].includes(c.id);
      return t === mode;
    });
  }
  let bank = E.buildBank(window.ROLLEM_DATA);
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const COLORS = ['#ff3d8b', '#4da3ff', '#2fc98f', '#ff9d00', '#a259ff', '#ff5a4f', '#14c4d9', '#e8c400', '#ff6fd8', '#6c7cff', '#3ddc84', '#ff8a5c'];
  const TIMERS = [10, 15, 20, 30, 45];
  const ROUNDS = [3, 5, 7, 10];
  const MULTS = [2, 3];
  const MAX_PLAYERS = 12;
  if (window.ROLLEM_XMAS) COLORS.splice(0, COLORS.length, '#e8213b', '#1fa463', '#f2a516', '#2f7dd1', '#b8325a', '#14a39b', '#d9661c', '#7b4fd1', '#c0283f', '#3f9e4b', '#e0b000', '#5a7fe0');

  // ---------- persistent prefs ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem('rollem.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('rollem.' + k, JSON.stringify(v)); } catch (e) {} }
  };
  const settings = Object.assign({ timer: 20, rounds: 5, mult: 2, judge: 'vote', mode: 'all', rating: 'pg13', theme: 'midnight', dice: 'classic', order: 'rotate', style: 'classic' }, store.get('settings', {}));
  // On Christmas Day the festive theme + Holly die take over (unless a non-default die was picked)
  const homeDice = () => (window.ROLLEM_XMAS && settings.dice === 'classic' ? 'holly' : settings.dice);
  if (window.RollemLooks) { RollemLooks.applyTheme(window.ROLLEM_XMAS ? 'xmas' : settings.theme); RollemLooks.applyDice(homeDice()); }

  // Low-end / reduced-motion devices get a lighter effects budget (fewer particles, no extra filters).
  const LITE = (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4) ||
    (navigator.deviceMemory > 0 && navigator.deviceMemory <= 3) ||
    (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (LITE) { document.body.classList.add('lite'); window.dispatchEvent(new Event('resize')); }

  // Prompt history persists across games so the same prompts don't keep coming back.
  let history = store.get('history', null);
  if (!history || !history.cats || !Array.isArray(history.letters)) history = E.newHistory();
  const saveHistory = () => store.set('history', history);

  // floating letter tiles behind the menus
  (function makeTiles() {
    const box = document.getElementById('tiles'); if (!box) return;
    // tiles drift up in fixed lanes along the left and right edges, evenly staggered,
    // so they never stack on each other or sit behind the logo / text in the middle
    const lanes = [1, 9, 83, 91, 4, 87, 12, 80], N = lanes.length, dur = 26;
    let html = '';
    for (let i = 0; i < N; i++) {
      const sz = 36 + (i % 3) * 8;
      html += `<span class="float-tile" style="left:${lanes[i]}%;--sz:${sz}px;--dur:${dur}s;--delay:${(-(i / N) * dur).toFixed(2)}s;--dx:${i % 2 ? -14 : 14}px;--r0:${(i % 2 ? -1 : 1) * 12}deg;--r1:${(i % 2 ? 1 : -1) * 25}deg;--op:0.3">${'RLMBOPESTW'[i % 10]}</span>`;
    }
    box.innerHTML = html;
  })();
  let setupNames = store.get('players', ['', '']);
  if (!Array.isArray(setupNames) || setupNames.length < 2) setupNames = ['', ''];
  let setupDice = store.get('playerDice', []);
  if (!Array.isArray(setupDice)) setupDice = [];
  const diceOf = i => setupDice[i] || homeDice();
  const L = () => window.RollemLooks;
  const diceChip = id => {
    const d = (L().DICE.find(x => x.id === id) || L().DICE[0]);
    const bg = d.pat === 4 ? `linear-gradient(145deg, ${L().hex(d.base.map(v => Math.min(1, v * 1.3)))}, ${L().hex(d.base)})`
      : `linear-gradient(145deg, ${L().hex(d.base.map(v => Math.min(1, v * 1.15)))}, ${L().hex(d.base2 || d.base)})`;
    const rim = d.pat === 4 ? `;box-shadow:inset 0 0 0 3px ${L().hex(d.base2)}, 0 4px 10px rgba(0,0,0,.3)` : '';
    return `<span class="die-chip" style="background:${bg};color:${L().hex(d.ink)}${rim}">A</span>`;
  };

  // ---------- game state ----------
  const G = {
    players: [], round: 1, order: [], turnPos: 0, used: new Set(), turn: null, log: [],
    roundStart: [], timer: null, answerState: 'lock', original: '', busy: false
  };
  const isFinal = () => G.round === settings.rounds;
  const mult = () => (isFinal() ? settings.mult : 1);
  const current = () => G.players[G.order[G.turnPos]];
  const isFO = () => settings.style === 'faceoff' && G.players.length >= 2;
  // who is answering right now: in Face-Off it's whoever buzzed (or is stealing)
  const answerer = () => (G.fo && G.fo.answering != null ? G.players[G.fo.answering] : current());

  // ---------- screens ----------
  let active = null;
  function show(id) {
    const next = document.getElementById(id);
    document.body.dataset.screen = id;
    if ((id === 'home' || id === 'custom') && window.RollemLooks && typeof settings !== 'undefined') RollemLooks.applyDice(homeDice());
    if (active === next) return;
    if (active) {
      const prev = active;
      prev.classList.add('leaving');
      prev.classList.remove('active');
      setTimeout(() => prev.classList.remove('leaving'), 450);
    }
    next.classList.add('active');
    next.querySelectorAll('.scroll').forEach(s => (s.scrollTop = 0));
    active = next;
  }

  let toastT;
  function toast(msg, ms) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms || 2200);
  }

  function avatar(p, size) {
    const initial = (p.name.trim()[0] || '?').toUpperCase();
    return `<span class="avatar ${size || ''}" style="--c:${p.color}">${esc(initial)}</span>`;
  }

  // ---------- sound toggle ----------
  const ICON_ON = '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>';
  const ICON_OFF = '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>';
  const ICON_MUSIC = '<svg viewBox="0 0 24 24"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/></svg>';
  function renderSound() {
    $('#soundToggle').innerHTML = Sound.enabled ? ICON_ON : ICON_OFF;
    $('#menuSound').textContent = Sound.enabled ? 'Sound effects: On' : 'Sound effects: Off';
    $('#musicToggle').innerHTML = ICON_MUSIC;
    $('#musicToggle').classList.toggle('off', !Sound.music);
    $('#musicToggle').setAttribute('aria-pressed', Sound.music);
    $('#menuMusic').textContent = Sound.music ? 'Music: On' : 'Music: Off';
  }
  function toggleMusic() { Sound.setMusic(!Sound.music); renderSound(); Sound.select(); if (Sound.music && G.timer) Sound.startMusic(); }
  $('#musicToggle').addEventListener('click', toggleMusic);
  $('#menuMusic').addEventListener('click', toggleMusic);
  function toggleSound() { Sound.setEnabled(!Sound.enabled); renderSound(); Sound.select(); }
  $('#soundToggle').addEventListener('click', toggleSound);
  $('#menuSound').addEventListener('click', toggleSound);

  // ---------- HOME ----------
  $('#playBtn').addEventListener('click', () => { Sound.select(); if (window.ROLLEM_XMAS) Sound.jingle(); renderModes(); show('modes'); });
  $('#customBtn').addEventListener('click', () => { Sound.select(); renderCustom(); show('custom'); });

  // ---------- MODES ----------
  const modeOf = id => MODES.find(m => m.id === id) || MODES[0];
  function renderModes() {
    if (!MODES.find(m => m.id === settings.mode)) settings.mode = 'all';
    $('#modeList').innerHTML = MODES.map((m, i) => {
      const n = catsForMode(m.id, m.id === 'all' ? settings.rating : 'pg13').length;
      return `<button class="mode-card ${m.id === 'all' ? 'featured' : ''}" data-mode="${m.id}" style="animation-delay:${i * 35}ms">
        <span class="m-icon" aria-hidden="true">${m.icon}</span>
        <span class="m-text"><span class="m-name">${esc(m.name)}${m.badge ? `<span class="badge">${m.badge}</span>` : ''}</span>
        <span class="m-desc">${esc(m.desc)}</span><span class="m-count">${n} categories</span></span>
      </button>`;
    }).join('');
  }
  $('#modeList').addEventListener('click', e => {
    const b = e.target.closest('[data-mode]'); if (!b) return;
    settings.mode = b.dataset.mode; store.set('settings', settings);
    Sound.select(); renderSetup(); show('setup');
  });

  // ---------- CUSTOMIZE ----------
  let glCustom = null;
  function renderCustom() {
    const L = window.RollemLooks; if (!L) return;
    if (!glCustom && window.Die3D) { glCustom = Die3D($('#customAir'), { maxDpr: LITE ? 1.25 : 2 }); if (glCustom.ok) glCustom.setFaces(['A', 'B', 'C', 'R', 'E', 'M']); }
    $('#diceGrid').innerHTML = L.DICE.map(d => `<button class="swatch" role="radio" aria-checked="${d.id === homeDice()}" data-dice="${d.id}">
      ${diceChip(d.id)}<span>${d.name}</span></button>`).join('');
    $('#themeGrid').innerHTML = L.THEMES.map(t => `<button class="swatch" role="radio" aria-checked="${t.id === settings.theme}" data-theme="${t.id}">
      <span class="theme-chip" style="background:radial-gradient(70% 90% at 25% 20%, rgba(${t.o1}), transparent 70%), radial-gradient(70% 90% at 85% 90%, rgba(${t.o2}), transparent 70%), linear-gradient(180deg, ${t.hi}, ${t.bg0})"></span><span>${t.name}</span></button>`).join('');
    $('#diceName').textContent = (L.DICE.find(d => d.id === homeDice()) || L.DICE[0]).name;
    $('#themeName').textContent = (L.THEMES.find(t => t.id === settings.theme) || L.THEMES[0]).name;
  }
  $('#diceGrid').addEventListener('click', e => {
    const b = e.target.closest('[data-dice]'); if (!b) return;
    settings.dice = b.dataset.dice; store.set('settings', settings);
    RollemLooks.applyDice(settings.dice); Sound.select(); renderCustom();
  });
  $('#themeGrid').addEventListener('click', e => {
    const b = e.target.closest('[data-theme]'); if (!b) return;
    settings.theme = b.dataset.theme; store.set('settings', settings);
    RollemLooks.applyTheme(settings.theme); Sound.select(); renderCustom();
  });
  $('#howBtn').addEventListener('click', () => { Sound.tap(); openModal('#howModal'); });
  $$('[data-back]').forEach(b => b.addEventListener('click', () => { Sound.tap(); show(b.dataset.back); }));

  function openModal(sel) { $(sel).hidden = false; }
  function closeModal(sel) { $(sel).hidden = true; }
  $$('[data-close]').forEach(b => b.addEventListener('click', () => {
    Sound.tap();
    const m = b.closest('.overlay'); m.hidden = true;
    if (m.id === 'menuModal') resumeTimer();
  }));
  $$('.overlay.modal').forEach(m => m.addEventListener('click', e => {
    if (e.target === m) { m.hidden = true; if (m.id === 'menuModal') resumeTimer(); }
  }));

  // ---------- SETUP ----------
  function renderChips(el, values, cur, label, key) {
    el.innerHTML = values.map(v => `<button class="chip" role="radio" aria-checked="${v === cur}" data-v="${v}">${label(v)}</button>`).join('');
    el.onclick = e => {
      const b = e.target.closest('.chip'); if (!b) return;
      const raw = b.dataset.v;
      settings[key] = isNaN(raw) ? raw : Number(raw); store.set('settings', settings); Sound.select();
      el.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-checked', c === b));
      if (key === 'judge') renderJudgeHint();
      if (key === 'style' || key === 'order') renderStyleHints();
    };
  }
  function renderPlayers(focusLast) {
    const list = $('#playerList');
    list.innerHTML = setupNames.map((n, i) => `
      <li class="player-row" style="animation-delay:${focusLast ? 0 : i * 40}ms">
        <span class="avatar" style="--c:${COLORS[i % COLORS.length]}">${esc((n.trim()[0] || String(i + 1)).toUpperCase())}</span>
        <input type="text" maxlength="12" value="${esc(n)}" placeholder="Player ${i + 1}" data-i="${i}" aria-label="Player ${i + 1} name" enterkeyhint="next" autocapitalize="words" autocomplete="off">
        <button class="pdie" data-pdie="${i}" aria-label="Choose dice for player ${i + 1}">${window.RollemLooks ? diceChip(diceOf(i)) : ''}</button>
        <button class="row-x" data-x="${i}" aria-label="Remove player ${i + 1}" ${setupNames.length <= 2 ? 'disabled' : ''}>
          <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </li>`).join('');
    $('#playerCount').textContent = `${setupNames.length} / ${MAX_PLAYERS}`;
    $('#addPlayer').disabled = setupNames.length >= MAX_PLAYERS;
    if (focusLast) { const ins = list.querySelectorAll('input'); ins[ins.length - 1].focus(); }
  }
  $('#playerList').addEventListener('input', e => {
    const i = Number(e.target.dataset.i); if (isNaN(i)) return;
    setupNames[i] = e.target.value;
    e.target.previousElementSibling.textContent = (e.target.value.trim()[0] || String(i + 1)).toUpperCase();
    store.set('players', setupNames);
    $('#setupError').textContent = '';
  });
  $('#playerList').addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const ins = $$('#playerList input'); const i = ins.indexOf(e.target);
    if (i < ins.length - 1) ins[i + 1].focus(); else e.target.blur();
  });
  $('#playerList').addEventListener('click', e => {
    const b = e.target.closest('[data-x]'); if (!b || setupNames.length <= 2) return;
    Sound.tap(); setupNames.splice(Number(b.dataset.x), 1); setupDice.splice(Number(b.dataset.x), 1); store.set('players', setupNames); store.set('playerDice', setupDice); renderPlayers();
  });
  let pickFor = -1;
  $('#playerList').addEventListener('click', e => {
    const b = e.target.closest('[data-pdie]'); if (!b || !window.RollemLooks) return;
    pickFor = Number(b.dataset.pdie);
    const name = (setupNames[pickFor] || '').trim() || `Player ${pickFor + 1}`;
    $('#diceTitle').textContent = `${name}'s dice`;
    $('#dicePickGrid').innerHTML = L().DICE.map(d => `<button class="swatch" role="radio" aria-checked="${d.id === diceOf(pickFor)}" data-pick="${d.id}">${diceChip(d.id)}<span>${d.name}</span></button>`).join('');
    Sound.tap(); openModal('#diceModal');
  });
  $('#dicePickGrid').addEventListener('click', e => {
    const b = e.target.closest('[data-pick]'); if (!b || pickFor < 0) return;
    setupDice[pickFor] = b.dataset.pick; store.set('playerDice', setupDice);
    Sound.select(); closeModal('#diceModal'); renderPlayers();
  });
  $('#addPlayer').addEventListener('click', () => {
    if (setupNames.length >= MAX_PLAYERS) return;
    Sound.tap(); setupNames.push(''); store.set('players', setupNames); renderPlayers(true);
  });
  function renderStyleHints() {
    $('#styleHint').textContent = settings.style === 'faceoff'
      ? 'Head-to-head buzzer battles on one phone. First to buzz answers; hit #1 to win, or your rival can steal with a higher answer.'
      : 'Take turns rolling and answering. Everyone gets their own letter.';
    $('#orderHint').textContent = settings.order === 'rotate'
      ? 'A different player goes first each round, so nobody always goes first or last.'
      : 'Players always go in the same order, top to bottom.';
  }
  function renderJudgeHint() {
    $('#judgeHint').textContent = settings.judge === 'strict'
      ? 'Only answers from our answer pool count: top 5 on the board, plus hundreds more valid answers for 5 pts. No arguing!'
      : 'If an answer isn’t in our pool, the next player decides whether it counts.';
  }
  function renderSetup() {
    renderPlayers();
    renderChips($('#timerChips'), TIMERS, settings.timer, v => v + 's', 'timer');
    renderChips($('#roundChips'), ROUNDS, settings.rounds, v => String(v), 'rounds');
    renderChips($('#multChips'), MULTS, settings.mult, v => (v === 2 ? '2× Double' : '3× Triple'), 'mult');
    renderChips($('#judgeChips'), ['vote', 'strict'], settings.judge, v => (v === 'vote' ? 'Player judges' : 'Strict: list only'), 'judge');
    renderChips($('#ratingChips'), ['pg13', 'family'], settings.rating, v => (v === 'pg13' ? 'PG-13' : 'Family'), 'rating');
    renderChips($('#styleChips'), ['classic', 'faceoff'], settings.style, v => (v === 'classic' ? '🎲 Classic' : '⚡ Face-Off'), 'style');
    renderChips($('#orderChips'), ['rotate', 'same'], settings.order, v => (v === 'rotate' ? 'Rotate first player' : 'Same order'), 'order');
    renderStyleHints();
    const m = modeOf(settings.mode);
    $('#setupMode').innerHTML = `<span aria-hidden="true">${m.icon}</span>${esc(m.name)}${m.badge ? `<span class="badge">${m.badge}</span>` : ''}`;
    $('#contentPanel').hidden = settings.mode !== 'all';
    renderJudgeHint();
    $('#setupError').textContent = '';
  }
  $('#startBtn').addEventListener('click', () => {
    const names = setupNames.map((n, i) => n.trim() || `Player ${i + 1}`);
    const lower = names.map(n => n.toLowerCase());
    if (lower.some((n, i) => lower.indexOf(n) !== i)) { $('#setupError').textContent = 'Every player needs a different name.'; Sound.buzz(); return; }
    Sound.select();
    newGame(names, names.map((_, i) => diceOf(i)));
  });

  // ---------- GAME FLOW ----------
  function newGame(names, dice) {
    const pool = catsForMode(settings.mode, settings.rating);
    bank = E.buildBank(pool.length ? pool : window.ROLLEM_DATA, { minPerLetter: settings.mode === 'all' ? 1 : 2 });
    G.players = names.map((name, i) => ({ name, dice: (dice && dice[i]) || settings.dice, color: COLORS[i % COLORS.length], score: 0, rerolls: 1, streak: 0, hits: 0, tops: 0 }));
    G.round = 1; G.used = new Set(); G.log = []; G.salt = Math.floor(Math.random() * 1e9);
    document.body.classList.remove('final-mode');
    startRound();
  }
  function roundOrder(round) {
    const n = G.players.length, shift = settings.order === 'rotate' ? (round - 1) % n : 0;
    return G.players.map((_, i) => (i + shift) % n);
  }
  // Face-Off pairings: with 3+ players everyone plays exactly twice per round (neighbours in a ring);
  // with 2 players they meet three times per round.
  function buildMatches(order) {
    const n = order.length;
    if (n === 2) return [[order[0], order[1]], [order[1], order[0]], [order[0], order[1]]];
    return order.map((p, i) => [p, order[(i + 1) % n]]);
  }
  const turnsThisRound = () => (G.matches ? G.matches.length : G.order.length);
  function startRound() {
    G.order = roundOrder(G.round);
    G.matches = isFO() ? buildMatches(G.order) : null;
    G.turnPos = 0;
    G.roundStart = G.players.map(p => p.score);
    if (isFinal() && settings.rounds > 1) {
      document.body.classList.add('final-mode');
      showSplash().then(beginTurn);
    } else beginTurn();
  }
  async function showSplash() {
    const sp = $('#splash');
    $('#splashKicker').textContent = 'Final round';
    $('#splashBig').innerHTML = settings.mult === 3 ? 'TRIPLE<br>POINTS' : 'DOUBLE<br>POINTS';
    $('#splashSub').textContent = settings.mult === 3 ? 'Every answer counts three times. Anyone can win.' : 'Every answer counts twice. Time for a comeback.';
    sp.hidden = false; sp.classList.remove('show'); void sp.offsetWidth; sp.classList.add('show');
    Sound.boom();
    setTimeout(() => FX.burst(window.innerWidth / 2, window.innerHeight * 0.45, 120, { speed: 14 }), 250);
    await sleep(2600);
    sp.hidden = true; sp.classList.remove('show');
  }

  function hud(scope) {
    const p = current();
    scope.querySelectorAll('[data-round]').forEach(el => {
      el.innerHTML = (isFinal() ? `<b>Final round · ${settings.mult}×</b>` : `Round <b>${G.round}</b> of ${settings.rounds}`) +
        `<span class="hud-mode">${modeOf(settings.mode).icon} ${esc(modeOf(settings.mode).name)}</span>`;
    });
    scope.querySelectorAll('[data-myscore]').forEach(el => (el.textContent = p.score + ' pts'));
  }

  // ---------- ROLL ----------
  const die = $('#die'), dieAir = $('#dieAir'), dieBtn = $('#dieBtn'), faces = $$('#die .face'), dieShadow = $('#dieBtn .die-shadow');
  let rolling = false;
  // WebGL dice (smooth rounded model); CSS cube stays as fallback
  const POSE = { x: 0.42, y: -0.58 };
  const glRoll = window.Die3D ? Die3D(dieAir, { maxDpr: LITE ? 1.25 : 1.6 }) : { ok: false };
  const glHero = window.Die3D ? Die3D($('#heroAir'), { maxDpr: LITE ? 1.25 : 1.75 }) : { ok: false };
  if (glHero.ok) glHero.setFaces(['R', 'O', 'L', 'E', 'M', '!']);
  let spinAnim = null, glowAnim = null;
  function spinProgress(k, keys) {
    for (let i = 1; i < keys.length; i++) {
      const [o1, p1] = keys[i - 1], [o2, p2] = keys[i];
      if (k <= o2) return p1 + (p2 - p1) * ((k - o1) / (o2 - o1));
    }
    return 1;
  }
  // adaptive quality: if frames run slow while the die is animating, render it at lower resolution
  let perfLast = 0, perfSum = 0, perfN = 0, degraded = LITE;
  function watchPerf(now) {
    if (degraded) return;
    const dt = now - perfLast; perfLast = now;
    if (dt <= 0 || dt > 200) return;
    perfSum += dt; perfN++;
    if (perfN >= 45) {
      if (perfSum / perfN > 21) {
        degraded = true;
        [glRoll, glHero, glCustom].forEach(d => d && d.ok && d.setMaxDpr(1));
        document.body.classList.add('lite');
      }
      perfSum = 0; perfN = 0;
    }
  }
  (function dieLoop(now) {
    requestAnimationFrame(dieLoop);
    if (document.hidden || !active) { perfLast = 0; return; }
    if (active.id === 'home' || active.id === 'roll') watchPerf(now); else perfLast = 0;
    if (active.id === 'custom' && glCustom && glCustom.ok) { glCustom.setPose(0.44 + 0.05 * Math.sin(now / 900), now / 1400); glCustom.draw(); }
    if (active.id === 'home' && glHero.ok) { glHero.setPose(0.44 + 0.05 * Math.sin(now / 900), now / 1600); glHero.draw(); }
    if (active.id === 'roll' && glRoll.ok) {
      if (spinAnim) {
        const k = Math.min(1, (now - spinAnim.t0) / spinAnim.D), p = spinProgress(k, spinAnim.keys);
        glRoll.setPose(POSE.x + 2 * Math.PI * spinAnim.kx * p, POSE.y + spinAnim.dir * 2 * Math.PI * spinAnim.ky * p);
      } else if (!die.classList.contains('landed')) {
        glRoll.setPose(POSE.x + 0.07 * Math.sin(now / 700), POSE.y + 0.14 * Math.sin(now / 1100));
      }
      if (glowAnim) { const g = Math.min(1, (now - glowAnim) / 350); glRoll.setGlow(g); if (g >= 1) glowAnim = null; }
      glRoll.draw();
    }
  })(performance.now());
  const setFaces = arr => { arr.forEach((c, i) => (faces[i].textContent = c)); if (glRoll.ok) glRoll.setFaces(arr); };
  function beginTurn() {
    G.fo = null;
    if (isFO()) return beginFaceoff();
    const p = current();
    if (window.RollemLooks) RollemLooks.applyDice(p.dice);
    $('#rollWho').innerHTML = `${avatar(p, 'lg')}<div class="name"><em>${esc(p.name)}</em>'s turn</div>`;
    $('#rollWho').style.animation = 'none'; void $('#rollWho').offsetWidth; $('#rollWho').style.animation = '';
    $('#rollSub').textContent = p.streak >= 1 ? `🔥 ${p.streak} board hit${p.streak > 1 ? 's' : ''} in a row. Keep it going!` : 'Pass the phone, then roll the die';
    hud($('#roll'));
    resetDie();
    show('roll');
  }
  function resetDie() {
    rolling = false;
    die.classList.remove('landed');
    spinAnim = null; glowAnim = null;
    if (glRoll.ok) glRoll.setGlow(0);
    [die, dieAir, dieShadow].forEach(el => el.getAnimations().forEach(a => a.cancel()));
    ['#shock1', '#shock2'].forEach(s => $(s).classList.remove('go'));
    $('#letterReveal').hidden = true;
    die.classList.add('idle'); dieAir.classList.add('bob'); $('#roll').classList.remove('rolling-now');
    setFaces('ROLLEM'.split(''));
    $('#tapHint').classList.remove('hide');
  }
  const randLetter = () => bank.dieLetters[Math.floor(Math.random() * bank.dieLetters.length)];
  const restart = (el) => { el.classList.remove('go'); void el.offsetWidth; el.classList.add('go'); };

  // tap the die, or flick upward anywhere on the stage (flick speed = throw height)
  let flick = null;
  const stageEl = $('.roll-stage');
  stageEl.addEventListener('pointerdown', e => { flick = { y: e.clientY, t: performance.now() }; });
  stageEl.addEventListener('pointerup', e => {
    if (!flick) return;
    const dy = flick.y - e.clientY, dt = Math.max(1, performance.now() - flick.t); flick = null;
    if (dy > 40 && dt < 600) roll(Math.min(1, dy / dt / 1.5));
  });
  dieBtn.addEventListener('click', () => roll(0.4));

  // ---------- throw styles ----------
  // path: o = time offset, x = fraction of width, y = fraction of throw height (negative = up),
  //       k = 'squash' (impact) / 'stretch' (launch). spin: [time, progress] (progress 1 = rolled face forward).
  const P = (o, x, y, k, s) => ({ o, x, y, k, s });
  const THROWS = [
    { id: 'classic', dur: 1, kx: [3, 4], ky: [2, 3],
      path: [P(0, 0, 0), P(0.06, 0, 0, 'squash', 0.9), P(0.23, 0, -1, 'stretch'), P(0.405, 0, 0), P(0.42, 0, 0, 'squash'), P(0.55, 0, -0.3), P(0.68, 0, 0, 'squash', 0.6), P(0.76, 0, -0.09), P(0.84, 0, 0, 'squash', 0.3), P(1, 0, 0)],
      spin: [[0, 0], [0.06, -0.012], [0.23, 0.45], [0.42, 0.76], [0.55, 0.87], [0.68, 0.95], [0.84, 0.995], [0.92, 1.004], [1, 1]],
      hits: [[0.42, 1], [0.68, 0.55], [0.84, 0.3]] },
    { id: 'moonshot', dur: 1.18, kx: [4, 5], ky: [3, 4], whoosh: 0.28,
      path: [P(0, 0, 0), P(0.06, 0, 0, 'squash', 1.1), P(0.28, 0, -1.35, 'stretch'), P(0.38, 0, -1.3), P(0.535, 0, 0), P(0.55, 0, 0, 'squash', 1.2), P(0.68, 0, -0.22), P(0.8, 0, 0, 'squash', 0.5), P(0.88, 0, -0.05), P(0.94, 0, 0, 'squash', 0.25), P(1, 0, 0)],
      spin: [[0, 0], [0.06, -0.012], [0.28, 0.5], [0.38, 0.58], [0.55, 0.86], [0.8, 0.975], [0.94, 1.004], [1, 1]],
      hits: [[0.55, 1], [0.8, 0.5], [0.94, 0.25]] },
    { id: 'skid', dur: 1.05, kx: [1, 2], ky: [3, 4],
      path: [P(0, 0, 0), P(0.05, 0, 0, 'squash', 0.8), P(0.18, -0.12, -0.5, 'stretch'), P(0.31, -0.2, 0), P(0.32, -0.2, 0, 'squash', 0.9), P(0.47, 0.04, -0.14), P(0.6, 0.13, 0, 'squash', 0.5), P(0.84, 0.02, 0), P(0.93, -0.012, 0), P(1, 0, 0)],
      spin: [[0, 0], [0.18, 0.3], [0.32, 0.6], [0.6, 0.86], [0.84, 0.985], [0.93, 1.006], [1, 1]],
      hits: [[0.32, 1], [0.6, 0.6], [0.72, 0.15], [0.84, 0.12]] },
    { id: 'ricochet', dur: 1.12, kx: [3, 4], ky: [2, 3],
      path: [P(0, 0, 0), P(0.05, 0, 0, 'squash', 0.9), P(0.2, -0.22, -0.85, 'stretch'), P(0.355, -0.3, 0), P(0.37, -0.3, 0, 'squash'), P(0.5, 0.02, -0.5), P(0.635, 0.27, 0), P(0.65, 0.27, 0, 'squash', 0.7), P(0.75, 0.13, -0.16), P(0.85, 0.03, 0, 'squash', 0.35), P(1, 0, 0)],
      spin: [[0, 0], [0.2, 0.38], [0.37, 0.66], [0.5, 0.78], [0.65, 0.92], [0.85, 0.996], [0.93, 1.004], [1, 1]],
      hits: [[0.37, 1], [0.65, 0.7], [0.85, 0.35]] },
    { id: 'spintop', dur: 1.15, kx: [1, 1], ky: [5, 6], whoosh: 0.22,
      path: [P(0, 0, 0), P(0.06, 0, 0, 'squash', 0.9), P(0.2, 0, -0.62, 'stretch'), P(0.42, 0, -0.68), P(0.62, 0, -0.64), P(0.745, 0, 0), P(0.76, 0, 0, 'squash', 1.4), P(0.85, 0, -0.07), P(0.92, 0, 0, 'squash', 0.3), P(1, 0, 0)],
      spin: [[0, 0], [0.2, 0.22], [0.62, 0.8], [0.76, 0.97], [0.92, 1.005], [1, 1]],
      hits: [[0.76, 1.15], [0.92, 0.3]] },
    { id: 'slowmo', dur: 1.2, kx: [2, 3], ky: [2, 2], whoosh: 0.2,
      path: [P(0, 0, 0), P(0.06, 0, 0, 'squash', 1), P(0.2, 0, -0.95, 'stretch'), P(0.58, 0.02, -1.02), P(0.695, 0, 0), P(0.71, 0, 0, 'squash', 1.3), P(0.8, 0, -0.12), P(0.9, 0, 0, 'squash', 0.35), P(1, 0, 0)],
      spin: [[0, 0], [0.2, 0.36], [0.58, 0.56], [0.71, 0.93], [0.9, 1.004], [1, 1]],
      hits: [[0.71, 1.2], [0.9, 0.35]] }
  ];
  let lastThrow = null;
  function pickThrow() {
    const forced = window.__rollemThrow && THROWS.find(t => t.id === window.__rollemThrow);
    if (forced) { lastThrow = forced.id; return forced; }
    const pool = THROWS.filter(t => t.id !== lastThrow);
    const t = pool[Math.floor(Math.random() * pool.length)];
    lastThrow = t.id;
    return t;
  }

  async function roll(power) {
    if (rolling) return;
    rolling = true;
    Sound.resume();
    const turn = E.pickTurn(bank, history, null, G.salt);
    E.recordTurn(history, turn); saveHistory();
    G.turn = turn;
    $('#tapHint').classList.add('hide');
    die.classList.remove('idle'); dieAir.classList.remove('bob'); $('#roll').classList.add('rolling-now');
    die.getAnimations().forEach(a => a.cancel());

    // Pick a throw style (never the same one twice in a row). Everything is transform-only (GPU compositor).
    const style = pickThrow();
    const D = Math.round((LITE ? 1500 : 1750) * style.dur);
    const H = Math.round(Math.min(window.innerHeight * (0.26 + 0.12 * (power || 0)), 380));
    const W = Math.min(window.innerWidth, 560);
    const pts = style.path;
    const up = 'cubic-bezier(.2,.75,.35,1)', down = 'cubic-bezier(.6,0,.85,.4)', glide = 'cubic-bezier(.45,0,.55,1)';
    const frames = pts.map((pt, i) => {
      const nx = pts[i + 1], x = Math.round((pt.x || 0) * W), y = Math.round((pt.y || 0) * H);
      const sc = pt.k === 'squash' ? `scale(${1 + 0.17 * (pt.s || 1)},${1 - 0.17 * (pt.s || 1)})` : pt.k === 'stretch' ? 'scale(.95,1.07)' : 'scale(1,1)';
      const f = { transform: `translate3d(${x}px,${pt.k === 'squash' ? Math.round(7 * (pt.s || 1)) : y}px,0) ${sc}`, offset: pt.o };
      if (nx) f.easing = Math.abs((nx.y || 0) - (pt.y || 0)) < 0.06 ? glide : (nx.y || 0) < (pt.y || 0) ? up : down;
      return f;
    });
    dieAir.animate(frames, { duration: D, fill: 'forwards' });
    const kx = style.kx[0] + Math.floor(Math.random() * (style.kx[1] - style.kx[0] + 1));
    const ky = style.ky[0] + Math.floor(Math.random() * (style.ky[1] - style.ky[0] + 1));
    const dir = Math.random() < 0.5 ? -1 : 1;
    const rot = p => `rotateX(${-20 + 360 * kx * p}deg) rotateY(${-32 + dir * 360 * ky * p}deg)`;
    spinAnim = { t0: performance.now(), D, kx, ky, dir, keys: style.spin };
    const spin = glRoll.ok ? { finished: sleep(D) } : die.animate(style.spin.map(([o, p]) => ({ transform: rot(p), offset: o })), { duration: D, fill: 'forwards' });
    dieShadow.animate(pts.map(pt => {
      const h = Math.max(0, -(pt.y || 0)), x = Math.round((pt.x || 0) * W);
      const sc = pt.k === 'squash' ? 1.12 : Math.max(0.3, 1 - 0.75 * h);
      return { transform: `translateX(calc(-50% + ${x}px)) scale(${sc.toFixed(2)})`, opacity: Math.max(0.3, 1 - 0.7 * h).toFixed(2), offset: pt.o };
    }), { duration: D, fill: 'forwards' });

    // sound synced to this style's bounces
    setTimeout(() => Sound.launch(), D * 0.05);
    if (style.whoosh) setTimeout(() => Sound.whoosh(), D * style.whoosh);
    style.hits.forEach(([o, st], k) => setTimeout(() => {
      Sound.clack(st);
      if (k === 0) { const sc = $('#roll'); sc.classList.remove('shake'); void sc.offsetWidth; sc.classList.add('shake'); }
    }, D * o));
    // letters flicker while airborne; lock the rolled letter on the front face once the spin is nearly done
    const lockAt = (style.spin.find(([, p]) => p >= 0.93) || [0.7])[0];
    const iv = setInterval(() => { setFaces(faces.map(() => randLetter())); Sound.rattle(); }, LITE ? 150 : 95);
    setTimeout(() => {
      clearInterval(iv);
      setFaces([turn.letter].concat(faces.slice(1).map(() => randLetter())));
    }, D * lockAt);

    await spin.finished.catch(() => {});
    spinAnim = null;
    if (glRoll.ok) glRoll.setPose(POSE.x, POSE.y);
    die.classList.add('landed');
    glowAnim = performance.now();
    Sound.land();
    restart($('#shock1')); restart($('#shock2')); restart($('#flash'));
    FX.at(dieBtn, 70, { speed: 12, lift: 3 });
    await sleep(380);
    // big "YOUR LETTER" reveal so the result is impossible to miss
    const lr = $('#letterReveal');
    $('#lrTile').textContent = turn.letter;
    lr.hidden = false; lr.classList.remove('out'); restart(lr);
    Sound.stinger(); if (window.ROLLEM_XMAS) Sound.jingle();
    setTimeout(() => FX.burst(window.innerWidth / 2, window.innerHeight * 0.46, 90, { speed: 13 }), 180);
    await sleep(1250);
    lr.classList.add('out');
    startAnswer();
    setTimeout(() => { lr.hidden = true; lr.classList.remove('go', 'out'); }, 400);
  }

  // ---------- ANSWER ----------
  const input = $('#answerInput'), lockBtn = $('#lockBtn'), fixNote = $('#fixNote');
  function startAnswer() {
    const p = answerer(), t = G.turn;
    $('#ansWho').innerHTML = `${avatar(p, 'sm')}<span>${esc(p.name)}</span>`;
    $('#ansLetter').textContent = t.letter;
    $('#ansPrompt').textContent = t.cat.prompt;
    const card = $('#promptCard'); card.classList.remove('enter'); void card.offsetWidth; card.classList.add('enter');
    input.value = ''; input.placeholder = `Starts with ${t.letter}…`;
    setAnswerState('lock');
    const rr = $('#rerollBtn');
    rr.disabled = p.rerolls < 1;
    rr.innerHTML = `<span class="rr-ico">↻</span><span class="rr-txt"> ${p.rerolls > 0 ? 'Reroll' : 'Used'}</span>`;
    rr.setAttribute('aria-label', p.rerolls > 0 ? 'Reroll letter (one per game)' : 'Reroll already used');
    const mb = $('#ansMult');
    if (G.fo && G.fo.banner) { mb.hidden = false; mb.textContent = G.fo.banner; }
    else if (mult() > 1) { mb.hidden = false; mb.textContent = `Final round · ${mult()}× points`; } else mb.hidden = true;
    rr.hidden = !!G.fo;
    const top = t.counts[0] * mult();
    $('#ansTeaserText').innerHTML = `The <b>#1</b> answer is worth up to <b>${top + 10 * mult()}</b> pts`;
    $('#ansScores').innerHTML = (G.fo ? [G.players[G.fo.bot], G.players[G.fo.top]] : ranked().map(x => x.p)).slice(0, 6).map(pl =>
      `<span class="as-chip ${pl === p ? 'me' : ''}" style="--c:${pl.color}">${avatar(pl, 'sm')}<b>${pl.score}</b></span>`).join('');
    show('answer');
    Sound.whoosh();
    startTimer(G.fo ? FO_TIME() : settings.timer, G.carry);
    G.carry = null;
    Sound.startMusic();
    setTimeout(() => { if (active && active.id === 'answer') input.focus({ preventScroll: true }); }, 380);
  }

  function setAnswerState(state, note, warn) {
    G.answerState = state;
    lockBtn.textContent = state === 'submit' ? 'Submit' : 'Lock it in';
    lockBtn.classList.toggle('submit-mode', state === 'submit');
    fixNote.classList.toggle('warn', !!warn);
    fixNote.innerHTML = note || '';
    if (state === 'lock') input.classList.remove('fixed');
  }

  // Tapping a button while the keyboard is open normally blurs the input first; the keyboard closes,
  // the layout shifts and the tap misses. Prevent the blur and act on pointerup instead -> one tap submits.
  function oneTap(btn, action) {
    let armed = false;
    btn.addEventListener('pointerdown', e => { if (document.activeElement === input) { e.preventDefault(); armed = true; } });
    btn.addEventListener('pointerup', e => { if (!armed) return; armed = false; e.preventDefault(); btn.dataset.skipClick = '1'; action(); });
    btn.addEventListener('pointercancel', () => (armed = false));
    btn.addEventListener('click', e => { if (btn.dataset.skipClick) { delete btn.dataset.skipClick; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  }
  const submitForm = () => { const f = $('#answerForm'); if (f.requestSubmit) f.requestSubmit(); else f.dispatchEvent(new Event('submit', { cancelable: true })); };
  oneTap(lockBtn, submitForm);

  input.addEventListener('input', () => {
    if (G.answerState === 'submit') setAnswerState('lock');
  });

  $('#answerForm').addEventListener('submit', e => {
    e.preventDefault();
    if (!G.timer) return;
    const val = input.value.trim().replace(/\s+/g, ' ');
    if (G.answerState === 'submit') return submitAnswer(val, false);
    if (!val) {
      input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake');
      Sound.tap(); toast('Type or say an answer first'); return;
    }
    const t = G.turn;
    const fix = E.suggest(t.entries, val);
    if (fix && fix.toLowerCase() !== val.toLowerCase()) {
      G.original = val;
      input.value = fix;
      input.classList.remove('fixed'); void input.offsetWidth; input.classList.add('fixed');
      setAnswerState('submit', `Autocorrected from “${esc(val)}” <button type="button" id="undoFix">Undo</button>`);
      Sound.fix();
      return;
    }
    if (!E.startsWithLetter(val, t.letter)) {
      setAnswerState('submit', `Heads up: that doesn't start with ${t.letter}. Tap Submit to send it anyway.`, true);
      Sound.tap();
      return;
    }
    submitAnswer(val, false);
  });
  fixNote.addEventListener('click', e => {
    if (e.target.id !== 'undoFix') return;
    input.value = G.original; input.classList.remove('fixed');
    setAnswerState('submit', 'Kept your spelling. Tap Submit when ready.');
    Sound.tap();
  });

  $('#rerollBtn').addEventListener('click', () => {
    const p = current();
    if (p.rerolls < 1 || !G.timer) return;
    p.rerolls--;
    G.carry = Math.max(5000, G.timer.left);
    stopTimer(); stopMic();
    input.blur();
    Sound.select();
    resetDie();
    show('roll');
    $('#rollSub').textContent = 'Reroll! The clock keeps your remaining time…';
    setTimeout(roll, 450);
  });

  // ---------- timer ----------
  const RING_C = 2 * Math.PI * 47, rtFg = $('#rtFg'), ansScr = $('#answer'), danger = $('#danger');
  rtFg.style.strokeDasharray = RING_C.toFixed(1);
  const rtHead = document.getElementById('rtHeadG');
  (function ticks() { // 40 tick marks just outside the ring
    let g = '';
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2, r1 = 53.5, r2 = i % 5 ? 56 : 58;
      g += `<line class="${i % 5 ? '' : 'major'}" x1="${(52 + r1 * Math.cos(a)).toFixed(2)}" y1="${(52 + r1 * Math.sin(a)).toFixed(2)}" x2="${(52 + r2 * Math.cos(a)).toFixed(2)}" y2="${(52 + r2 * Math.sin(a)).toFixed(2)}"/>`;
    }
    document.getElementById('rtTicks').innerHTML = g;
  })();
  const setHead = f => rtHead.setAttribute('transform', `rotate(${(f * 360).toFixed(1)} 52 52)`);
  let lastHue = -1;
  function setTimerColor(f) {
    // teal (160) -> gold (45) -> red (0) as time runs out
    const h = Math.round(f > 0.5 ? 45 + (f - 0.5) * 2 * 115 : f * 2 * 45);
    if (Math.abs(h - lastHue) < 3) return;
    lastHue = h;
    ansScr.style.setProperty('--tcol', `hsl(${h} 95% 58%)`);
  }
  function startTimer(secs, startMs) {
    stopTimer();
    const fill = $('#timerFill'), num = $('#timerNum'), ring = $('#ringTimer');
    const left = startMs ? Math.min(startMs, secs * 1000) : secs * 1000;
    const T = { total: secs * 1000, left, last: performance.now(), raf: 0, lastSec: Math.ceil(left / 1000), hot: false };
    G.timer = T;
    num.classList.remove('low'); ring.classList.remove('low'); danger.classList.remove('on');
    lastHue = -1; setTimerColor(left / T.total);
    num.textContent = T.lastSec;
    fill.style.transform = `scaleX(${left / T.total})`;
    rtFg.style.strokeDashoffset = (RING_C * (1 - left / T.total)).toFixed(1);
    setHead(left / T.total);
    function frame(now) {
      if (G.timer !== T) return;
      if (!pauses.size) {
        T.left -= now - T.last;
        const f = Math.max(0, T.left / T.total);
        const sec = Math.max(0, Math.ceil(T.left / 1000));
        if (sec !== T.lastSec) {
          T.lastSec = sec; num.textContent = sec;
          if (sec <= 5 && sec > 0) {
            if (!T.hot) { T.hot = true; num.classList.add('low'); ring.classList.add('low'); danger.classList.add('on'); Sound.intensify(); }
            Sound.heartbeat(); Sound.tick(true);
          } else if (sec > 0) {
            Sound.tick(false);
            num.classList.remove('bump'); void num.offsetWidth; num.classList.add('bump');
          }
        }
        fill.style.transform = `scaleX(${f})`;
        rtFg.style.strokeDashoffset = (RING_C * (1 - f)).toFixed(1);
        setHead(f);
        setTimerColor(f);
        if (T.left <= 0) { timeUp(); return; }
      }
      T.last = now;
      T.raf = requestAnimationFrame(frame);
    }
    T.raf = requestAnimationFrame(frame);
  }
  function stopTimer() {
    if (G.timer) cancelAnimationFrame(G.timer.raf);
    G.timer = null;
    danger.classList.remove('on'); $('#ringTimer').classList.remove('low');
    Sound.stopMusic();
  }
  const pauses = new Set();
  function pauseTimer(why) { pauses.add(why || 'menu'); if (G.timer) Sound.duck(true); }
  function resumeTimer(why) {
    pauses.delete(why || 'menu');
    if (G.timer && !pauses.size) { G.timer.last = performance.now(); if (!listening) Sound.duck(false); }
  }
  function timeUp() {
    Sound.timeup();
    const fl = document.createElement('div'); fl.className = 'timeup-flash'; fl.innerHTML = "<b>TIME'S UP!</b>";
    document.body.appendChild(fl); setTimeout(() => fl.remove(), 1100);
    let val = input.value.trim();
    const fix = val && G.turn && E.suggest(G.turn.entries, val);
    if (fix) val = fix;
    submitAnswer(val, true);
  }

  // ---------- voice input ----------
  // Uses the browser's speech recognizer. One reusable instance, explicit error handling,
  // music ducked while listening, and a keyboard-dictation fallback wherever the API fails.
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const micBtn = $('#micBtn');
  let rec = null, listening = false, heard = false, voiceErr = null, voiceLang = 'en-US', voiceBroken = false;
  function titleCase(s) { return s.replace(/[.,!?]+$/g, '').trim().replace(/\b\w/g, c => c.toUpperCase()); }
  function bestFromSpeech(alts) {
    const t = G.turn;
    for (const alt of alts) {
      const words = alt.replace(/[.,!?]/g, '').split(/\s+/).filter(Boolean);
      for (let len = words.length; len >= 1; len--) {
        for (let s = 0; s + len <= words.length; s++) {
          const e = E.findEntry(t.entries, words.slice(s, s + len).join(' '));
          if (e) return e.display;
        }
      }
    }
    for (const alt of alts) if (E.suggest(t.entries, alt)) return titleCase(alt);
    for (const alt of alts) {
      // "um, banana" -> keep the part starting with the letter
      const words = alt.split(/\s+/); const i = words.findIndex(w => E.startsWithLetter(w, t.letter));
      if (i >= 0) return titleCase(words.slice(i).join(' '));
    }
    return titleCase(alts[0] || '');
  }
  function dictationFallback(msg) {
    voiceBroken = true;
    input.focus();
    toast(msg || 'Voice isn’t available in this browser. Tap the 🎤 on your keyboard to dictate instead.', 4200);
  }
  function setListening(on) {
    listening = on;
    micBtn.classList.toggle('listening', on);
    micBtn.setAttribute('aria-pressed', on);
    Sound.duck(on || pauses.size > 0);
    if (on) input.placeholder = 'Listening… say your answer';
    else if (G.turn) input.placeholder = `Starts with ${G.turn.letter}…`;
  }
  function makeRec() {
    const r = new SR();
    r.lang = voiceLang;
    r.interimResults = true;
    r.maxAlternatives = 5;
    r.continuous = false;
    r.onstart = () => { heard = false; voiceErr = null; setListening(true); };
    r.onresult = ev => {
      let finalAlts = null, interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res.isFinal) finalAlts = Array.from(res).map(a => a.transcript.trim()).filter(Boolean);
        else interim += res[0].transcript;
      }
      if (finalAlts && finalAlts.length) {
        heard = true;
        input.value = bestFromSpeech(finalAlts);
        setAnswerState('lock');
        Sound.mic();
        try { r.stop(); } catch (e) {}
      } else if (interim) input.value = titleCase(interim);
    };
    r.onerror = ev => { voiceErr = ev.error; };
    r.onend = () => {
      setListening(false);
      const err = voiceErr; voiceErr = null;
      if (!err) { if (!heard) toast("Didn't catch that. Tap the mic and try again."); return; }
      if (err === 'aborted') return;
      if (err === 'no-speech') return toast("Didn't hear anything. Tap the mic and speak right away.");
      if (err === 'not-allowed') return toast('Microphone is blocked. Allow mic access for this site in your browser settings.', 4200);
      if (err === 'audio-capture') return toast('No microphone found. Check that no other app is using it.', 3600);
      if (err === 'language-not-supported' && voiceLang !== 'en') { voiceLang = 'en'; rec = null; return toast('Switched voice language. Tap the mic again.'); }
      // network / service-not-allowed / anything else: the browser's speech service is unavailable here
      rec = null;
      dictationFallback(err === 'network'
        ? 'Voice needs an internet connection. You can also tap the 🎤 on your keyboard to dictate.'
        : 'Voice isn’t supported here (common in home-screen apps). Tap the 🎤 on your keyboard to dictate.');
    };
    return r;
  }
  function stopMic() {
    if (rec && listening) { try { rec.abort(); } catch (e) {} }
    setListening(false);
  }
  micBtn.addEventListener('click', () => {
    if (!SR || voiceBroken) return dictationFallback();
    if (listening) { try { rec.stop(); } catch (e) {} return; }
    if (!rec) rec = makeRec();
    input.blur();
    try { rec.start(); }
    catch (e) {
      // InvalidStateError: a previous session is still closing; retry once with a fresh recognizer
      try { rec.abort(); } catch (_) {}
      rec = makeRec();
      setTimeout(() => { try { rec.start(); } catch (_) { dictationFallback(); } }, 300);
    }
  });

  // ---------- submit & reveal ----------
  async function submitAnswer(val, timedOut) {
    if (!G.timer) return;
    const T = G.timer;
    const timeLeft = Math.max(0, T.left);
    stopTimer(); stopMic();
    input.blur();
    const p = answerer(), t = G.turn;
    const verdict = E.judge(t.entries, t.letter, val, settings.judge === 'strict' || !!G.fo);
    if (timedOut && verdict.kind === 'blank') verdict.timeout = true;
    if (G.fo) return foAfterAnswer(val, verdict);
    await reveal(p, t, val, verdict, timeLeft, T.total);
  }

  function slotHTML(entry, count, i) {
    return `<li class="slot" data-i="${i}"><div class="slot-inner">
      <div class="slot-front"><span>${i + 1}</span></div>
      <div class="slot-back"><span class="ans">${esc(entry.display)}</span><span class="cnt">${count}</span></div>
    </div></li>`;
  }

  async function reveal(p, t, val, v, timeLeft, timeTotal) {
    const scr = $('#reveal');
    $('#revWho').innerHTML = `${avatar(p, 'sm')}<span>${esc(p.name)}</span>`;
    $('#revLetter').textContent = t.letter;
    $('#revPrompt').textContent = t.cat.prompt;
    const ya = $('#yourAnswer');
    ya.className = 'your-answer' + (val ? '' : ' empty');
    ya.innerHTML = `<small>${esc(p.name)} said</small>${val ? esc(val) : (v.timeout ? 'Out of time!' : 'No answer')}`;
    $('#board').innerHTML = t.entries.slice(0, 5).map((e, i) => slotHTML(e, t.counts[i], i)).join('');
    $('#verdict').innerHTML = '';
    scr.classList.remove('voting');
    $('#vote').hidden = true;
    const next = $('#nextBtn'); next.disabled = true; next.textContent = 'Next';
    show('reveal');
    Sound.drumroll(700);
    await sleep(750);

    const slots = $$('#board .slot');
    const open = (i, hit) => { slots[i].classList.add('open'); if (hit) slots[i].classList.add('hit'); Sound.flip(); };
    let accepted = false;

    if (v.kind === 'board') {
      open(v.rank, true);
      await sleep(480);
      if (v.rank === 0) Sound.top(); else Sound.ding();
      FX.at(slots[v.rank], v.rank === 0 ? 110 : 70, { speed: v.rank === 0 ? 13 : 10 });
    } else if (v.kind === 'valid') {
      Sound.ok();
      FX.at(ya, 30, { speed: 7, colors: ['#2fe3c0', '#ffffff', '#4da3ff'] });
    } else if (v.kind === 'vote') {
      const vq = $('#voteQ');
      const judge = G.players.length > 1 ? G.players[G.order[(G.turnPos + 1) % G.order.length]] : null;
      vq.innerHTML = `${judge ? `${avatar(judge, 'sm')}<br>Pass the phone to <b>${esc(judge.name)}</b>.<br>` : ''}Does <b>“${esc(val)}”</b> count as <b>${esc(t.cat.prompt.toLowerCase())}</b> starting with <b>${t.letter}</b>?<br><span class="muted">It's not on our list. Ask the table, then ${judge ? esc(judge.name) + ' taps' : 'tap'} the verdict.</span>`;
      $('#vote').hidden = false;
      scr.classList.add('voting');
      setTimeout(() => $('#vote').scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
      accepted = await new Promise(res => {
        $('#voteYes').onclick = () => res(true);
        $('#voteNo').onclick = () => res(false);
      });
      $('#vote').hidden = true;
      scr.classList.remove('voting');
      if (accepted) { Sound.ok(); FX.at(ya, 30, { speed: 7, colors: ['#2fe3c0', '#ffffff', '#4da3ff'] }); }
    }
    const good = v.kind === 'board' || v.kind === 'valid' || accepted;
    if (!good) {
      Sound.buzz();
      const s = document.createElement('div'); s.className = 'strike'; s.innerHTML = '<b>✕</b>';
      document.body.appendChild(s); setTimeout(() => s.remove(), 1000);
      scr.classList.remove('shake'); void scr.offsetWidth; scr.classList.add('shake');
    }

    // scoring
    const streakNext = v.kind === 'board' ? p.streak + 1 : 0;
    const sc = E.score({ kind: v.kind, rank: v.rank, counts: t.counts, timeLeft, timeTotal, multiplier: mult(), streak: streakNext, accepted });
    p.streak = streakNext;
    p.score += sc.total;
    if (v.kind === 'board') { p.hits++; if (v.rank === 0) p.tops++; }
    G.log.push({ player: p, round: G.round, letter: t.letter, prompt: t.cat.prompt, answer: val, kind: v.kind, rank: v.rank, pts: sc.total, timeUsed: timeTotal - timeLeft });

    // verdict
    let title, cls;
    if (v.kind === 'board') { title = v.rank === 0 ? 'TOP ANSWER!' : `#${v.rank + 1} ON THE BOARD!`; cls = 'good'; }
    else if (v.kind === 'valid') { title = 'GOOD ANSWER!'; cls = 'ok'; }
    else if (v.kind === 'vote') { title = accepted ? 'THE TABLE ALLOWS IT!' : 'THE TABLE SAYS NO'; cls = accepted ? 'ok' : 'bad'; }
    else if (v.kind === 'unlisted') { title = 'NOT ON OUR LIST'; cls = 'bad'; }
    else if (v.kind === 'wrongLetter') { title = `NOT A${'AEFHILMNORSX'.includes(t.letter) ? 'N' : ''} ${t.letter} WORD`; cls = 'bad'; }
    else { title = v.timeout ? "TIME'S UP!" : 'NO ANSWER'; cls = 'bad'; }
    const chips = [];
    if (sc.total) {
      chips.push(v.kind === 'board' ? `Survey ${sc.base}` : `Off-board ${sc.base}`);
      if (sc.speed) chips.push(`Speed +${sc.speed}`);
      if (sc.streak) chips.push(`🔥 Streak +${sc.streak}`);
      if (sc.multiplier > 1) chips.push(`×${sc.multiplier} Final`);
    }
    $('#verdict').innerHTML = `<div class="v-title ${cls}">${title}</div>
      <div class="v-pts">+<span id="ptsNum">0</span></div>
      ${chips.length ? `<div class="v-break">${chips.map(c => `<span>${c}</span>`).join('')}</div>` : ''}`;
    countUp($('#ptsNum'), 0, sc.total, 700);

    // reveal the rest of the board
    await sleep(good ? 700 : 500);
    for (let i = 0; i < slots.length; i++) {
      if (slots[i].classList.contains('open')) continue;
      open(i, false);
      await sleep(190);
    }
    await sleep(250);
    const last = G.turnPos >= turnsThisRound() - 1;
    next.textContent = last ? (G.round >= settings.rounds ? 'Final results' : 'Standings') : `Next: ${G.players[G.order[G.turnPos + 1]].name}`;
    next.disabled = false;
  }

  function countUp(el, from, to, ms, tickSound) {
    if (!el) return;
    const start = performance.now();
    let lastShown = from;
    function f(now) {
      const k = Math.min(1, (now - start) / ms), e = 1 - Math.pow(1 - k, 3);
      const v = Math.round(from + (to - from) * e);
      if (v !== lastShown) { lastShown = v; el.textContent = v; if (tickSound) Sound.count(); }
      if (k < 1) requestAnimationFrame(f);
    }
    if (to === from) { el.textContent = to; return; }
    requestAnimationFrame(f);
  }

  $('#nextBtn').addEventListener('click', () => {
    Sound.select();
    if (G.turnPos < turnsThisRound() - 1) { G.turnPos++; beginTurn(); return; }
    if (G.round >= settings.rounds) showResults();
    else showStandings();
  });

  // ---------- FACE-OFF ----------
  const FO_BONUS = 15, FO_MISS = 5;
  const FO_TIME = () => Math.max(8, Math.min(settings.timer, 12));
  let foTimers = [];
  const foLater = (fn, ms) => foTimers.push(setTimeout(fn, ms));
  function foClear() { foTimers.forEach(clearTimeout); foTimers = []; if (G.fo) G.fo.phase = 'done'; }
  const foScreen = $('#faceoff');
  function foSetPlayer(side, idx) {
    const p = G.players[idx], half = $(side === 'top' ? '#foTop' : '#foBot');
    half.style.setProperty('--pc', p.color);
    half.classList.remove('won', 'lost');
    $(side === 'top' ? '#foTopWho' : '#foBotWho').innerHTML = `${avatar(p, 'sm')}<span>${esc(p.name)}<small>${p.score} pts</small></span>`;
    $(side === 'top' ? '#foTopMsg' : '#foBotMsg').textContent = '';
  }
  function foMsg(idx, text, bad) {
    const side = idx === G.fo.top ? '#foTopMsg' : '#foBotMsg';
    const el = $(side); el.textContent = text; el.classList.toggle('bad', !!bad);
  }
  function beginFaceoff() {
    foClear();
    const [a, b] = G.matches[G.turnPos];
    const turn = E.pickTurn(bank, history, null, G.salt);
    E.recordTurn(history, turn); saveHistory();
    G.turn = turn;
    G.fo = { bot: a, top: b, phase: 'ready', early: {}, lockUntil: {}, answering: null, first: null, second: null, goAt: 0, banner: '' };
    foSetPlayer('bot', a); foSetPlayer('top', b);
    $$('#faceoff .buzz').forEach(x => x.classList.remove('locked'));
    $$('#faceoff .fo-tile').forEach(x => { x.textContent = '?'; x.className = 'fo-tile'; });
    $('#foPromptTop').textContent = $('#foPromptBot').textContent = 'Get ready…';
    $('#foPromptTop').classList.remove('show'); $('#foPromptBot').classList.remove('show');
    $('#foCount').textContent = '';
    foScreen.classList.add('waiting'); foScreen.classList.remove('live');
    show('faceoff');
    // suspense: letters flicker for a random 1.4–2.8 s so nobody can time the buzz
    foLater(() => {
      if (!G.fo || G.fo.phase !== 'ready') return;
      Sound.drumroll(1400);
      const tiles = $$('#faceoff .fo-tile'); tiles.forEach(x => x.classList.add('spin'));
      const iv = setInterval(() => { const l = randLetter(); tiles.forEach(x => (x.textContent = l)); Sound.rattle(); }, 85);
      foTimers.push(iv);
      foLater(() => { clearInterval(iv); foGo(); }, 1400 + Math.random() * 1400);
    }, 700);
  }
  function foGo() {
    const fo = G.fo; if (!fo || fo.phase !== 'ready') return;
    const t = G.turn;
    $$('#faceoff .fo-tile').forEach(tile => {
      tile.classList.remove('spin', 'land'); tile.textContent = t.letter; void tile.offsetWidth; tile.classList.add('land');
    });
    $('#foPromptTop').textContent = $('#foPromptBot').textContent = t.cat.prompt;
    $('#foPromptTop').classList.add('show'); $('#foPromptBot').classList.add('show');
    fo.phase = 'live'; fo.goAt = performance.now();
    // a false start locks that player out for 1 s after the letter lands
    [fo.top, fo.bot].forEach(i => {
      if (!fo.early[i]) return;
      fo.lockUntil[i] = fo.goAt + 1000;
      foLater(() => { if (G.fo !== fo || fo.phase !== 'live') return; $(i === fo.top ? '#buzzTop' : '#buzzBot').classList.remove('locked'); foMsg(i, ''); }, 1000);
    });
    foScreen.classList.remove('waiting'); foScreen.classList.add('live');
    Sound.stinger();
    // nobody buzzes within 10 s -> dead face-off
    let left = 10; $('#foCount').textContent = '';
    const cd = setInterval(() => {
      if (!G.fo || G.fo.phase !== 'live') return clearInterval(cd);
      left--; if (left <= 5) { $('#foCount').textContent = left; Sound.tick(true); }
      if (left <= 0) { clearInterval(cd); fo.phase = 'resolved'; Sound.timeup(); foReveal(null); }
    }, 1000);
    foTimers.push(cd);
  }
  function foBuzz(side, e) {
    if (e) e.preventDefault();
    const fo = G.fo; if (!fo || !active || active.id !== 'faceoff') return;
    const idx = side === 'top' ? fo.top : fo.bot, btn = side === 'top' ? $('#buzzTop') : $('#buzzBot');
    const now = performance.now();
    if (fo.phase === 'ready') {
      if (fo.early[idx]) return;
      fo.early[idx] = true;
      btn.classList.add('locked'); foMsg(idx, 'TOO EARLY! 1s penalty', true);
      Sound.buzz();
      return;
    }
    if (fo.phase !== 'live') return;
    if (fo.lockUntil[idx] && now < fo.lockUntil[idx]) { Sound.tap(); foMsg(idx, 'Locked…', true); return; }
    fo.phase = 'buzzed';
    $$('#faceoff .buzz').forEach(x => x.classList.add('locked'));
    btn.classList.remove('locked');
    const other = idx === fo.top ? fo.bot : fo.top;
    $(idx === fo.top ? '#foTop' : '#foBot').classList.add('won');
    $(idx === fo.top ? '#foBot' : '#foTop').classList.add('lost');
    foScreen.classList.remove('live');
    const rt = ((now - fo.goAt) / 1000).toFixed(2);
    foMsg(idx, `⚡ ${rt}s!`); foMsg(other, `${G.players[idx].name} buzzed first`);
    Sound.buzzIn(); FX.at(btn, 60, { speed: 11 });
    fo.first = { p: idx, rt };
    foLater(() => foHandoff(idx, `${G.players[idx].name}, take the phone!`, `Buzzed in ${rt}s · answer before the clock runs out`, 'buzz'), 900);
  }
  ['pointerdown'].forEach(ev => {
    $('#buzzTop').addEventListener(ev, e => foBuzz('top', e));
    $('#buzzBot').addEventListener(ev, e => foBuzz('bot', e));
  });
  async function foHandoff(idx, big, sub, kind, rank) {
    const fo = G.fo; if (!fo) return;
    fo.answering = idx; fo.kind = kind;
    fo.banner = kind === 'steal' ? `⚔️ Steal: beat #${rank + 1} to win the face-off` : kind === 'open' ? '🎯 Your shot: any board answer wins it' : '⚡ Face-Off: hit #1 to win outright';
    const sp = $('#splash');
    $('#splashKicker').textContent = kind === 'buzz' ? 'Face-Off' : kind === 'steal' ? 'Steal attempt' : 'Second chance';
    $('#splashBig').textContent = big;
    $('#splashSub').textContent = sub;
    sp.hidden = false; sp.classList.remove('show'); void sp.offsetWidth; sp.classList.add('show');
    Sound.whoosh();
    await sleep(1500);
    sp.hidden = true; sp.classList.remove('show');
    if (G.fo !== fo) return;
    startAnswer();
  }
  function foAfterAnswer(val, v) {
    const fo = G.fo;
    const rec = { p: fo.answering, val, v, board: v.kind === 'board', rank: v.kind === 'board' ? v.rank : 99 };
    const other = fo.answering === fo.top ? fo.bot : fo.top;
    if (fo.kind === 'buzz') {
      fo.first = Object.assign(fo.first || {}, rec);
      if (rec.board && rec.rank === 0) return foReveal(rec.p);
      const nm = G.players[other].name;
      if (rec.board) return foHandoff(other, `${nm}, steal it!`, `${G.players[rec.p].name} said “${v.entry.display}” (#${rec.rank + 1}). Name a HIGHER answer to steal the face-off.`, 'steal', rec.rank);
      return foHandoff(other, `${nm}, your shot!`, `${G.players[rec.p].name} missed. Any answer on the board wins it for you.`, 'open');
    }
    fo.second = rec;
    if (fo.kind === 'steal') return foReveal(rec.board && rec.rank < fo.first.rank ? rec.p : fo.first.p);
    return foReveal(rec.board ? rec.p : null);
  }
  async function foReveal(winner) {
    const fo = G.fo; if (!fo) return;
    fo.phase = 'resolved'; fo.answering = null;
    const t = G.turn, m = mult();
    const scores = {};
    const add = (i, n) => { scores[i] = (scores[i] || 0) + n; };
    const recs = [fo.first, fo.second].filter(r => r && r.v);
    recs.forEach(r => { if (r.board) add(r.p, t.counts[r.rank]); });
    if (fo.first && fo.first.v && !fo.first.board) add(fo.first.p, -FO_MISS);
    if (winner != null) add(winner, FO_BONUS);
    Object.keys(scores).forEach(i => {
      const pl = G.players[i], delta = scores[i] * m;
      pl.score = Math.max(0, pl.score + delta);
      scores[i] = delta;
    });
    recs.forEach(r => {
      const pl = G.players[r.p];
      if (r.board) { pl.hits++; if (r.rank === 0) pl.tops++; }
      G.log.push({ player: pl, round: G.round, letter: t.letter, prompt: t.cat.prompt, answer: r.val, kind: r.v.kind, rank: r.v.rank, pts: Math.max(0, scores[r.p] || 0), timeUsed: 99999 });
    });

    // reveal screen
    const scr = $('#reveal');
    const A = G.players[fo.bot], B = G.players[fo.top];
    $('#revWho').innerHTML = `${avatar(A, 'sm')}<span>${esc(A.name)} vs ${esc(B.name)}</span>`;
    $('#revLetter').textContent = t.letter;
    $('#revPrompt').textContent = t.cat.prompt;
    const line = r => {
      const pl = G.players[r.p];
      const tag = r.board ? `<span class="tagx hit">#${r.rank + 1}</span>` : `<span class="tagx miss">${r.v.kind === 'blank' ? 'no answer' : r.v.kind === 'wrongLetter' ? 'wrong letter' : 'not on board'}</span>`;
      return `<div class="fo-line"><b>${esc(pl.name)}:</b> ${r.val ? esc(r.val) : '—'} ${tag}</div>`;
    };
    const ya = $('#yourAnswer'); ya.className = 'your-answer';
    ya.innerHTML = `<small>Face-Off answers</small>${recs.length ? recs.map(line).join('') : '<div class="fo-line">Nobody buzzed in!</div>'}`;
    $('#board').innerHTML = t.entries.slice(0, 5).map((e, i) => slotHTML(e, t.counts[i], i)).join('');
    $('#verdict').innerHTML = ''; $('#vote').hidden = true; scr.classList.remove('voting');
    const next = $('#nextBtn'); next.disabled = true; next.textContent = 'Next';
    show('reveal');
    Sound.drumroll(600);
    await sleep(700);
    const slots = $$('#board .slot');
    for (const r of recs) {
      if (!r.board) continue;
      slots[r.rank].classList.add('open', r.p === winner ? 'hit' : 'hit2'); Sound.flip();
      await sleep(420);
      if (r.rank === 0) Sound.top(); else Sound.ding();
      FX.at(slots[r.rank], r.rank === 0 ? 100 : 60, { speed: 11 });
      await sleep(450);
    }
    if (winner == null) { Sound.buzz(); }
    const W = winner != null ? G.players[winner] : null;
    const chips = Object.keys(scores).map(i => `<span>${esc(G.players[i].name)} ${scores[i] >= 0 ? '+' : ''}${scores[i]}</span>`);
    if (m > 1) chips.push(`<span>×${m} Final</span>`);
    $('#verdict').innerHTML = `<div class="v-title ${W ? 'good' : 'bad'}">${W ? esc(W.name).toUpperCase() + ' WINS IT!' : 'NOBODY WINS'}</div>
      <div class="v-pts">${W ? '+<span id="ptsNum">0</span>' : '0'}</div>
      ${chips.length ? `<div class="v-break">${chips.join('')}</div>` : ''}`;
    if (W) { countUp($('#ptsNum'), 0, scores[winner] || 0, 700); FX.rain(60); }
    for (let i = 0; i < slots.length; i++) { if (!slots[i].classList.contains('open')) { slots[i].classList.add('open'); Sound.flip(); await sleep(170); } }
    await sleep(250);
    const last = G.turnPos >= turnsThisRound() - 1;
    if (last) next.textContent = G.round >= settings.rounds ? 'Final results' : 'Standings';
    else { const [a2, b2] = G.matches[G.turnPos + 1]; next.textContent = `Next: ${G.players[a2].name} vs ${G.players[b2].name}`; }
    next.disabled = false;
  }

  // ---------- STANDINGS ----------
  function ranked() { return G.players.map((p, i) => ({ p, i })).sort((a, b) => b.p.score - a.p.score || b.p.hits - a.p.hits || a.i - b.i); }
  function showStandings() {
    const before = G.players.map((p, i) => ({ i, s: G.roundStart[i] })).sort((a, b) => b.s - a.s || a.i - b.i).map(x => x.i);
    const now = ranked();
    const nextFinal = G.round + 1 === settings.rounds;
    $('#standTitle').textContent = `After round ${G.round}`;
    $('#standNext').textContent = nextFinal ? `Final round · ${settings.mult}×` : `Round ${G.round + 1}`;
    const nextOrder = roundOrder(G.round + 1);
    const nm = i => esc(G.players[i].name);
    $('#standSub').innerHTML = (isFO() ? `First face-off: <b>${nm(nextOrder[0])}</b> vs <b>${nm(nextOrder[1])}</b>` : `Next up: <b>${nm(nextOrder[0])}</b> rolls first`) +
      (nextFinal ? ' · every point counts ' + settings.mult + '×' : '');
    const list = $('#standList');
    const rankOf = sc => 1 + now.filter(x => x.p.score > sc).length;
    list.innerHTML = now.map(({ p, i }, r) => {
      const d = p.score - G.roundStart[i];
      const rk = rankOf(p.score), lead = rk === 1, tiedLead = lead && now.filter(x => x.p.score === p.score).length > 1;
      const sub = p.streak >= 2 ? `🔥 ${p.streak} in a row` : !lead ? `${now[0].p.score - p.score} behind` : tiedLead ? 'Tied for the lead' : 'In the lead';
      return `<li class="stand-row ${lead ? 'first' : ''}" data-i="${i}">
        <span class="stand-bar" style="--w:${now[0].p.score ? Math.round(100 * p.score / now[0].p.score) : 0}%;--c:${p.color}"></span>
        <span class="stand-rank ${rk <= 3 ? 'medal' : ''}">${rk <= 3 ? ['🥇', '🥈', '🥉'][rk - 1] : rk}</span>${avatar(p)}
        <span class="stand-name">${esc(p.name)}${lead ? '<span class="crown" aria-hidden="true">👑</span>' : ''}<small>${sub}</small></span>
        <span class="stand-right"><span class="stand-score" data-from="${G.roundStart[i]}" data-to="${p.score}">${G.roundStart[i]}</span>
        <span class="stand-delta ${d ? '' : 'zero'}">+${d}</span></span>
      </li>`;
    }).join('');
    const rl = G.log.filter(l => l.round === G.round);
    const best = rl.filter(l => l.pts > 0).sort((x, y) => y.pts - x.pts)[0];
    const tops = rl.filter(l => l.kind === 'board' && l.rank === 0).length, hits = rl.filter(l => l.kind === 'board').length;
    $('#standRecap').innerHTML = `<div class="recap-title">Round ${G.round} recap</div><div class="recap-grid">
      <div><span>⭐ Best answer</span><b>${best ? esc(best.answer) + ' · ' + best.pts : '—'}</b><small>${best ? esc(best.player.name) : 'Nobody scored'}</small></div>
      <div><span>🎯 Board hits</span><b>${hits} / ${rl.length}</b><small>${tops} top answer${tops === 1 ? '' : 's'}</small></div></div>`;
    show('standings');
    // FLIP: rows slide from their previous rank to the new one
    const rows = $$('#standList .stand-row');
    const h = rows[0] ? rows[0].offsetHeight + 10 : 0;
    rows.forEach((row, newIdx) => {
      const prevIdx = before.indexOf(Number(row.dataset.i));
      const dy = (prevIdx - newIdx) * h;
      row.animate([{ transform: `translateY(${dy}px)`, opacity: 0.6 }, { transform: 'translateY(0)', opacity: 1 }],
        { duration: 900, delay: 450 + newIdx * 40, easing: 'cubic-bezier(.34,1.3,.64,1)', fill: 'backwards' });
      const sc = row.querySelector('.stand-score');
      setTimeout(() => countUp(sc, Number(sc.dataset.from), Number(sc.dataset.to), 900, newIdx === 0), 350);
    });
    setTimeout(() => { const lead = rows[0]; if (lead && active.id === 'standings') FX.at(lead, 40, { speed: 8 }); }, 1400);
  }
  $('#standNext').addEventListener('click', () => { Sound.select(); G.round++; startRound(); });

  // ---------- RESULTS ----------
  function showResults() {
    stopTimer();
    const r = ranked();
    const top = r[0].p.score;
    const tiedTop = r.filter(x => x.p.score === top);
    const tied = tiedTop.filter(x => x.p.hits === r[0].p.hits);
    if (tied.length > 1) $('#winnerLine').innerHTML = `It's a <em>tie!</em><small>${tied.map(x => esc(x.p.name)).join(' & ')} share the win</small>`;
    else if (tiedTop.length > 1) $('#winnerLine').innerHTML = `<em>${esc(r[0].p.name)}</em> wins!<small>Tied on ${top}, won on board hits (${r[0].p.hits})</small>`;
    else $('#winnerLine').innerHTML = `<em>${esc(r[0].p.name)}</em> wins!`;
    const podiumOrder = [1, 0, 2];
    $('#podium').innerHTML = podiumOrder.map(k => {
      const x = r[k];
      if (!x) return '<div class="pod empty"></div>';
      return `<div class="pod p${k + 1}">${avatar(x.p, k === 0 ? 'lg' : '')}<div class="pod-name">${esc(x.p.name)}</div>
        <div class="pod-block"><span class="place">${k + 1}</span><span class="pts">${x.p.score}</span></div></div>`;
    }).join('');
    $('#restList').innerHTML = r.slice(3).map(({ p }, k) => `<li class="stand-row"><span class="stand-rank">${k + 4}</span>${avatar(p, 'sm')}<span class="stand-name">${esc(p.name)}</span><span class="stand-score">${p.score}</span></li>`).join('');

    // awards
    const awards = [];
    const best = G.log.filter(l => l.pts > 0).sort((a, b) => b.pts - a.pts)[0];
    if (best) awards.push({ k: 'Best turn', v: best.player.name, d: `“${best.answer}” · ${best.pts} pts` });
    const tops = G.players.slice().sort((a, b) => b.tops - a.tops)[0];
    if (tops && tops.tops > 0) awards.push({ k: 'Survey says', v: tops.name, d: `${tops.tops} top answer${tops.tops > 1 ? 's' : ''}` });
    const fast = G.log.filter(l => l.pts > 0).sort((a, b) => a.timeUsed - b.timeUsed)[0];
    if (fast) awards.push({ k: 'Fastest answer', v: fast.player.name, d: `${(fast.timeUsed / 1000).toFixed(1)}s · “${fast.answer}”` });
    if (settings.rounds > 1) {
      const fin = G.players.map((p, i) => ({ p, g: p.score - G.roundStart[i] })).sort((a, b) => b.g - a.g)[0];
      if (fin && fin.g > 0) awards.push({ k: 'Final round hero', v: fin.p.name, d: `+${fin.g} in the final` });
    }
    $('#awards').innerHTML = awards.slice(0, 4).map(a => `<div class="award"><div class="a-k">${a.k}</div><div class="a-v">${esc(a.v)}</div><div class="a-d">${esc(a.d)}</div></div>`).join('');
    document.body.classList.remove('final-mode');
    show('results');
    Sound.fanfare();
    setTimeout(() => FX.rain(110), 300);
    setTimeout(() => { const p1 = $('.pod.p1 .avatar'); if (p1) FX.at(p1, 90, { speed: 12 }); }, 1300);
  }
  $('#rematchBtn').addEventListener('click', () => { Sound.select(); FX.clear(); newGame(G.players.map(p => p.name), G.players.map(p => p.dice)); });
  $('#homeBtn').addEventListener('click', () => { Sound.tap(); FX.clear(); show('home'); });

  // ---------- menu ----------
  $$('[data-menu]').forEach(b => b.addEventListener('click', () => { Sound.tap(); pauseTimer('menu'); openModal('#menuModal'); }));
  function abortGame() { foClear(); abortGame2(); }
  function abortGame2() { closeModal('#menuModal'); pauses.clear(); stopTimer(); stopMic(); FX.clear(); document.body.classList.remove('final-mode'); }
  $('#restartBtn').addEventListener('click', () => { Sound.select(); abortGame(); newGame(G.players.map(p => p.name), G.players.map(p => p.dice)); });
  $('#changeModeBtn').addEventListener('click', () => { Sound.tap(); abortGame(); renderModes(); show('modes'); });
  $('#modeAgainBtn').addEventListener('click', () => { Sound.tap(); FX.clear(); renderModes(); show('modes'); });
  $('#quitBtn').addEventListener('click', () => { foClear(); });
  $('#quitBtn').addEventListener('click', () => {
    Sound.tap(); closeModal('#menuModal'); pauses.clear(); stopTimer(); stopMic(); FX.clear();
    document.body.classList.remove('final-mode'); show('home');
  });
  // pause the clock if the app is backgrounded mid-answer
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseTimer('hidden'); else resumeTimer('hidden'); });

  // ---------- keyboard-aware viewport ----------
  // iOS doesn't shrink the page when the keyboard opens; it scrolls the page up instead, which pushed
  // the timer off-screen. Pin the app to the *visible* viewport so the HUD stays on top, and switch to
  // a compact answer layout while the keyboard is up.
  const vv = window.visualViewport;
  let fullH = vv ? vv.height : window.innerHeight;
  function fitViewport() {
    if (!vv) return;
    const h = vv.height, top = vv.offsetTop;
    if (h > fullH) fullH = h;
    const app = document.getElementById('app');
    app.style.height = h + 'px';
    app.style.transform = top ? `translate3d(0, ${top}px, 0)` : '';
    document.body.classList.toggle('kb', fullH - h > 140);
  }
  if (vv) {
    vv.addEventListener('resize', fitViewport);
    vv.addEventListener('scroll', fitViewport);
    window.addEventListener('orientationchange', () => setTimeout(() => { fullH = vv.height; fitViewport(); }, 400));
  }
  input.addEventListener('focus', () => { setTimeout(() => { window.scrollTo(0, 0); fitViewport(); }, 60); setTimeout(fitViewport, 450); });
  input.addEventListener('blur', () => {
    // delay the layout change so a tap that caused the blur still lands on the button it was aimed at
    setTimeout(fitViewport, 260);
  });

  // ---------- boot ----------
  renderSound();
  { const pill = $('#catPill'); if (pill) pill.textContent = `${Math.floor(window.ROLLEM_DATA.length / 10) * 10}+ categories`; }
  if (!bank.dieLetters.length) toast('Prompt packs failed to load.', 5000);
  show('home');

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
  // expose for testing
  window.__rollem = { G, bank, settings };
})();
