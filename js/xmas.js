/* ROLL'EM — Christmas Day theme. Switches itself on only on December 25 (device's local date).
   Test any day with ?xmas=1, or force it off with ?xmas=0. */
(function () {
  'use strict';
  let q = null;
  try { q = new URLSearchParams(location.search).get('xmas'); } catch (e) {}
  const d = new Date();
  const on = q === '1' || (q !== '0' && d.getMonth() === 11 && d.getDate() === 25);
  window.ROLLEM_XMAS = on;
  if (!on) return;
  document.body.classList.add('xmas');

  // festive palette, die and mode
  if (window.RollemLooks) {
    RollemLooks.THEMES.unshift({ id: 'xmas', name: 'Christmas', bg0: '#07170f', bg1: '#0e2a1b', hi: '#8a1222', lo: '#0c3b22', o1: '225,30,55,.5', o2: '30,170,90,.42', o3: '255,215,120,.26' });
    RollemLooks.DICE.unshift({ id: 'holly', name: 'Holly', base: [0.76, 0.06, 0.12], base2: [0.04, 0.44, 0.2], ink: [1, 0.97, 0.9], ink2: [1, 0.84, 0.32], pat: 4, spec: 0.85, shin: 80 });
  }
  if (window.ROLLEM_MODES) {
    ROLLEM_MODES.splice(1, 0, { id: 'xmas', name: 'Christmas Special', icon: '🎄', desc: 'Trees, Santa, stockings, cocoa and carols', badge: 'TODAY ONLY' });
  }

  const lite = (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4) || (navigator.deviceMemory > 0 && navigator.deviceMemory <= 3) ||
    (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // snowfall (CSS transforms only)
  const snow = document.createElement('div');
  snow.id = 'snow'; snow.setAttribute('aria-hidden', 'true');
  const N = lite ? 14 : 34;
  let html = '';
  for (let i = 0; i < N; i++) {
    const big = Math.random() < 0.12, sz = big ? 12 + Math.random() * 10 : 4 + Math.random() * 5;
    html += `<span class="flake${big ? ' big' : ''}" style="left:${(Math.random() * 100).toFixed(1)}%;--sz:${sz.toFixed(1)}px;--dur:${(9 + Math.random() * 10).toFixed(1)}s;--delay:${(-Math.random() * 18).toFixed(1)}s;--dx:${Math.round(Math.random() * 80 - 40)}px;--op:${(0.3 + Math.random() * 0.3).toFixed(2)}">${big ? '❄' : ''}</span>`;
  }
  snow.innerHTML = html;

  // light garland across the top
  const g = document.createElement('div');
  g.id = 'xmasLights'; g.setAttribute('aria-hidden', 'true');
  const W = 400, n = 13, colors = ['#ff3b4e', '#3ddc84', '#ffd23c', '#4da3ff', '#ff8a1e'];
  let path = 'M0 4', bulbs = '';
  for (let i = 0; i < n; i++) {
    const x0 = (i / n) * W, x1 = ((i + 1) / n) * W, mx = (x0 + x1) / 2;
    path += ` Q ${mx.toFixed(1)} 20 ${x1.toFixed(1)} 4`;
    const c = colors[i % colors.length];
    bulbs += `<g class="bulb" style="--bc:${c};animation-delay:${(i % 3) * 0.4}s"><rect x="${(mx - 1.6).toFixed(1)}" y="10.5" width="3.2" height="3" rx="0.6" fill="#2a2a2a"/><ellipse cx="${mx.toFixed(1)}" cy="17.5" rx="3.6" ry="5" fill="${c}"/></g>`;
  }
  g.innerHTML = `<svg viewBox="0 0 ${W} 26" preserveAspectRatio="none"><path d="${path}" fill="none" stroke="#173b25" stroke-width="1.6"/>${bulbs}</svg>`;

  const anchor = document.getElementById('app');
  anchor.parentNode.insertBefore(g, anchor);
  anchor.parentNode.insertBefore(snow, anchor.nextSibling);

  // home decorations: greeting ribbon + Santa hat on the logo
  const hero = document.querySelector('.home-hero');
  if (hero) {
    const rib = document.createElement('div');
    rib.className = 'xmas-ribbon';
    rib.innerHTML = '<span>🎄</span> Merry Christmas! <span>🎁</span>';
    const logo = hero.querySelector('.logo');
    hero.insertBefore(rib, logo);
    const first = logo && logo.querySelector('.ch');
    if (first) {
      const hat = document.createElement('span'); hat.className = 'xmas-hat'; hat.setAttribute('aria-hidden', 'true');
      hat.innerHTML = '<svg viewBox="0 0 100 80"><defs><linearGradient id="hatR" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff5a6a"/><stop offset=".55" stop-color="#d0122f"/><stop offset="1" stop-color="#8e0a20"/></linearGradient><linearGradient id="hatW" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#d9dde8"/></linearGradient></defs>' +
        '<path d="M14 62 C 22 30, 46 10, 70 12 C 84 13, 92 22, 94 34 C 86 26, 74 24, 66 30 C 60 40, 60 52, 62 62 Z" fill="url(#hatR)"/>' +
        '<path d="M30 50 C 38 32, 52 22, 66 20" stroke="rgba(255,255,255,.35)" stroke-width="4" fill="none" stroke-linecap="round"/>' +
        '<rect x="6" y="56" width="66" height="18" rx="9" fill="url(#hatW)"/><circle cx="92" cy="38" r="9" fill="url(#hatW)"/></svg>';
      first.appendChild(hat);
    }
  }
  const tag = document.querySelector('.tagline');
  if (tag) tag.innerHTML = 'Roll a letter. <b>Beat the clock.</b> Hit the board.';
  const kick = document.querySelector('.lr-kicker');
  if (kick) kick.textContent = '🎁 Your letter';
})();
