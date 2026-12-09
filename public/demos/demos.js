/* ==========================================================================
   Banana Studio · NB 3 Capabilities Playground — demos.js
   Plain ESM, zero deps, zero CDN, zero build step.

   0 utilities · 1 shell · 2 demo 01 multi-biome sprite platformer (13 NB 3 sheets)
   3 demo 02 relighter · 4 demo 03 5-scene layer lab + live SVG studio
   5 demo 04 parallax · 6 boot

   Every demo is a factory: createX(root) → { mount(progress), start(), stop(), onKey(e, down) }.
   mount() loads assets once; start()/stop() own the demo's rAF loop so only
   the visible tab spends frames.
   ========================================================================== */

// ═══ 0 · Utilities ═══════════════════════════════════════════════════════════
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
const approach = (v, target, step) => (v < target ? Math.min(target, v + step) : Math.max(target, v - step));
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
const fmtInt = (n) => Math.round(n).toLocaleString('en-US');

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash3 = (a, b, c) => { const s = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453; return s - Math.floor(s); };

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** High-quality downscale (halving steps) of a source rect into a new canvas. */
function resample(src, sx, sy, sw, sh, dw, dh) {
  dw = Math.max(1, Math.round(dw)); dh = Math.max(1, Math.round(dh));
  let cur = src, cx = sx, cy = sy, cw = sw, ch = sh;
  while (cw / 2 >= dw && ch / 2 >= dh) {
    const c = makeCanvas(cw / 2, ch / 2);
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(cur, cx, cy, cw, ch, 0, 0, c.width, c.height);
    cur = c; cx = 0; cy = 0; cw = c.width; ch = c.height;
  }
  const out = makeCanvas(dw, dh);
  const g = out.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(cur, cx, cy, cw, ch, 0, 0, dw, dh);
  return out;
}

/** Alpha bounding box of a source rect (in source px). Downsampled scan drops stray pixels. */
function alphaBounds(img, sx, sy, sw, sh, threshold = 40, scale = 0.25) {
  const w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
  const c = makeCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > threshold) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return { x: sx, y: sy, w: sw, h: sh };
  const fx = sw / w, fy = sh / h;
  const X0 = Math.max(0, Math.floor((x0 - 1) * fx)), Y0 = Math.max(0, Math.floor((y0 - 1) * fy));
  const X1 = Math.min(sw, Math.ceil((x1 + 2) * fx)), Y1 = Math.min(sh, Math.ceil((y1 + 2) * fy));
  return { x: sx + X0, y: sy + Y0, w: X1 - X0, h: Y1 - Y0 };
}

/** Low-res alpha map for pixel-accurate hit testing. */
function alphaMap(img, w, h) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const a = new Uint8Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
  return { w, h, a, at(u, v) { if (u < 0 || v < 0 || u >= 1 || v >= 1) return 0; return a[Math.floor(v * h) * w + Math.floor(u * w)]; } };
}

// ── Assets: every file is tried by candidate list (.jpg → .png …); never throws.
const ASSET_ROOT = '/demos/assets/';
const assetCache = new Map();

function placeholder(label, w = 1600, h = 900, alpha = false) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  if (!alpha) { g.fillStyle = '#121318'; g.fillRect(0, 0, w, h); }
  g.strokeStyle = 'rgba(239,254,75,0.10)';
  g.lineWidth = 18;
  for (let x = -h; x < w; x += 64) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + h, 0); g.stroke(); }
  g.fillStyle = 'rgba(245,245,240,0.6)';
  g.font = `600 ${Math.round(h / 22)}px "JetBrains Mono", monospace`;
  g.textAlign = 'center';
  g.fillText(`missing · ${label}`, w / 2, h / 2);
  return c;
}

function loadImage(candidates) {
  const list = Array.isArray(candidates) ? candidates : [candidates];
  const key = list.join('|');
  if (!assetCache.has(key)) {
    assetCache.set(key, (async () => {
      for (const name of list) {
        const img = new Image();
        img.decoding = 'async';
        img.src = ASSET_ROOT + name;
        try {
          await img.decode();
          return { img, name, src: img.src, w: img.naturalWidth, h: img.naturalHeight, missing: false };
        } catch { /* try next candidate */ }
      }
      const alpha = list[0].endsWith('.png');
      const img = placeholder(list[0], 1600, 900, alpha);
      return { img, name: list[0], src: img.toDataURL(), w: img.width, h: img.height, missing: true };
    })());
  }
  return assetCache.get(key);
}

async function loadAssets(spec, onProgress) {
  const keys = Object.keys(spec);
  let done = 0;
  const out = {};
  await Promise.all(keys.map(async (k) => {
    out[k] = await loadImage(spec[k]);
    onProgress?.(++done / keys.length);
  }));
  const missing = keys.filter((k) => out[k].missing).map((k) => out[k].name);
  if (missing.length) toast(`Missing ${missing.join(', ')} · showing placeholder`, 'warn');
  return out;
}

function bindAssetImages(root, assets) {
  for (const img of $$('img[data-asset]', root)) {
    const a = assets[img.dataset.asset];
    if (a) img.src = a.src;
  }
}

function toast(msg, kind = '') {
  const host = $('#toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast${kind ? ` toast--${kind}` : ''}`;
  el.textContent = msg;
  host.append(el);
  setTimeout(() => { el.classList.add('is-out'); setTimeout(() => el.remove(), 300); }, 2200);
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.append(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};

/** Range input → live output + filled track. */
function bindRange(input, format, onInput) {
  const out = input.parentElement.querySelector('output');
  const sync = () => {
    const p = ((input.value - input.min) / (input.max - input.min)) * 100;
    input.style.setProperty('--p', `${p}%`);
    if (out) out.textContent = format(+input.value);
  };
  input.addEventListener('input', () => { sync(); onInput(+input.value); });
  sync();
  return sync;
}

const setPressed = (btn, on) => btn.setAttribute('aria-pressed', String(!!on));

// ═══ 1 · Shell ═══════════════════════════════════════════════════════════════
const Shell = (() => {
  const demos = new Map();
  const order = ['sprite', 'relight', 'layers', 'parallax'];
  let active = null;
  const loader = $('#loader'), loaderBar = $('#loader-bar'), loaderLabel = $('#loader-label');

  function register(id, factory, label) {
    demos.set(id, { id, factory, label, el: $(`.demo[data-demo="${id}"]`), inst: null, ready: null, loaded: false });
  }

  function showLoader(d) {
    if (d.loaded) { loader.classList.add('is-done'); return; }
    loader.hidden = false;
    loader.classList.remove('is-done');
    loaderLabel.textContent = d.label;
    loaderBar.style.transform = 'scaleX(0)';
  }

  function moveInk() {
    const tab = $(`.tab[data-tab="${active}"]`);
    const ink = $('.tabs__ink');
    if (!tab || !ink) return;
    ink.style.setProperty('--x', `${tab.offsetLeft}px`);
    ink.style.setProperty('--w', `${tab.offsetWidth}px`);
  }

  async function activate(id) {
    if (!demos.has(id)) id = order[0];
    if (active === id) return;
    const prev = active && demos.get(active);
    if (prev) { prev.inst?.stop(); prev.el.removeAttribute('data-active'); }
    active = id;
    const d = demos.get(id);
    d.el.setAttribute('data-active', '');
    for (const t of $$('.tab')) t.setAttribute('aria-selected', String(t.dataset.tab === id));
    moveInk();
    try { history.replaceState(null, '', `#${id}`); } catch { /* file:// */ }

    showLoader(d);
    if (!d.inst) {
      d.inst = d.factory(d.el);
      d.ready = d.inst.mount((p) => { if (active === id) loaderBar.style.transform = `scaleX(${p})`; })
        .then(() => { d.loaded = true; })
        .catch((err) => { d.loaded = true; console.warn(`[demos] ${id} failed to mount`, err); toast(`Demo ${id} failed to load`, 'warn'); });
    }
    await d.ready;
    if (active !== id) return;
    loader.classList.add('is-done');
    d.inst.start();
    preloadOthers();
  }

  let preloaded = false;
  function preloadOthers() {
    if (preloaded) return;
    preloaded = true;
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 600));
    idle(() => Object.values(ASSET_SPECS).forEach((spec) => Object.values(spec).forEach((c) => loadImage(c))));
  }

  function toggleCamera(force) {
    const on = force ?? !document.documentElement.hasAttribute('data-camera');
    document.documentElement.toggleAttribute('data-camera', on);
    setPressed($('#btn-camera'), on);
    store.set('nb3demos.camera', on);
    requestAnimationFrame(moveInk);
  }

  function isTyping(t) {
    return t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && t.type !== 'range') || t.isContentEditable);
  }

  function init() {
    for (const t of $$('.tab')) t.addEventListener('click', () => activate(t.dataset.tab));
    $('#btn-camera').addEventListener('click', () => toggleCamera());
    toggleCamera(store.get('nb3demos.camera', false));
    new ResizeObserver(moveInk).observe($('.tabs'));
    document.fonts?.ready.then(moveInk);

    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (!e.repeat && /^[1-4]$/.test(e.key)) { activate(order[+e.key - 1]); return; }
      if (!e.repeat && e.key.toLowerCase() === 'c') { toggleCamera(); return; }
      demos.get(active)?.inst?.onKey?.(e, true);
    });
    window.addEventListener('keyup', (e) => {
      if (isTyping(e.target)) return;
      demos.get(active)?.inst?.onKey?.(e, false);
    });
    window.addEventListener('hashchange', () => activate(location.hash.slice(1)));
    window.addEventListener('blur', () => demos.get(active)?.inst?.onBlur?.());

    startFpsMeter();
    // ?debug exposes demo instances for headless QA (window.__nb3.get('sprite').debug()).
    if (new URLSearchParams(location.search).has('debug')) window.__nb3 = { get: (id) => demos.get(id)?.inst };
    activate(location.hash.slice(1) || order[0]);
  }

  function startFpsMeter() {
    const el = $('#fps');
    let frames = 0, t0 = performance.now();
    const tick = (now) => {
      frames++;
      if (now - t0 >= 500) {
        el.textContent = `${Math.round((frames * 1000) / (now - t0))} FPS`;
        frames = 0; t0 = now;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  return { register, init };
})();

const ASSET_SPECS = {
  sprite: {
    run: ['game_hero_run.png'],
    idle: ['game_hero_idle.png'],
    attack: ['game_hero_attack.png'],
    dash: ['game_hero_dash.png'],
    jump: ['game_hero_jump.png'],
    mech: ['game_enemy_mech.png'],
    boss: ['game_boss_mecha.png'],
    boom: ['game_fx_explosion.png'],
    props: ['game_props_sheet.png'],
    orb: ['game_powerup_orb.png'],
    platform: ['game_platform_tile.png'],
    coin: ['game_banana_coin.png'],
    drone: ['game_drone_enemy.png'],
    sky1: ['game_bg_sky.jpg'],
    mid1: ['game_bg_mid.png'],
    fg1: ['game_b1_fg.png'],
    sky2: ['game_b2_sky.jpg'],
    mid2: ['game_b2_mid.png'],
    sky3: ['game_b3_sky.jpg'],
    mid3: ['game_b3_mid.png'],
  },
  relight: {
    relight_albedo: ['relight_albedo.jpg', 'relight_albedo.png'],
    relight_depth: ['relight_depth.jpg', 'relight_depth.png'],
    relight_normal: ['relight_normal.jpg', 'relight_normal.png'],
  },
  layers: {
    master: ['iso_scene_day.jpg'],
    bg: ['iso_layer_bg.jpg'],
    relight: ['iso_scene_night.jpg'],
    arch: ['iso_layer_arch.png'],
    monk: ['iso_layer_monk.png'],
    lantern: ['iso_layer_lantern.png'],
    fox: ['iso_layer_fox.png'],
    sakura: ['iso_layer_sakura.png'],
  },
  parallax: {
    para_z_scene: ['para_z_scene.jpg', 'para_z_scene.png'],
    para_z_mid: ['para_z_mid.png', 'para_z_mid.webp'],
    para_z_near: ['para_z_near.png', 'para_z_near.webp'],
  },
};

// ═══ 2 · Demo 01 — Multi-biome action platformer from NB 3 RGBA sprite sheets ═
/**
 * Splits a horizontal NB 3 sprite sheet into n frames along alpha-empty column
 * gaps. The narrowest gaps merge first, so stray sparks stay with their frame and
 * a slash arc that crosses the nominal cell edge is never cut. Falls back to equal
 * cells when the sheet has fewer islands than frames. Per frame: the alpha trim
 * { x, y, w, h } in source px, the alpha centroid (cx, cy), and the centroid and
 * area of neon-yellow pixels (the courier's hoodie) so hero frames from five
 * different sheets share one anchor and one on-screen scale.
 */
function sliceSheet(img, n, thr = 40, scale = 0.25) {
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
  const w = Math.max(1, Math.round(W * scale)), h = Math.max(1, Math.round(H * scale));
  const c = makeCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const cols = new Uint32Array(w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > thr) cols[x]++;
  let runs = [];
  for (let x = 0, s = -1; x <= w; x++) {
    const on = x < w && cols[x] > 0;
    if (on && s < 0) s = x;
    else if (!on && s >= 0) { runs.push([s, x]); s = -1; }
  }
  while (runs.length > n) {
    let bi = 0, bg = Infinity;
    for (let i = 0; i < runs.length - 1; i++) { const gap = runs[i + 1][0] - runs[i][1]; if (gap < bg) { bg = gap; bi = i; } }
    runs.splice(bi, 2, [runs[bi][0], runs[bi + 1][1]]);
  }
  if (runs.length < n) runs = Array.from({ length: n }, (_, i) => [Math.floor((i * w) / n), Math.floor(((i + 1) * w) / n)]);
  const f = 1 / scale;
  return runs.map(([c0, c1]) => {
    let x0 = c1, x1 = c0 - 1, y0 = h, y1 = -1, m = 0, mx = 0, my = 0, ya = 0, yx = 0;
    for (let y = 0; y < h; y++) {
      for (let x = c0; x < c1; x++) {
        const i = (y * w + x) * 4;
        if (d[i + 3] <= thr) continue;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        m++; mx += x; my += y;
        if (d[i] > 170 && d[i + 1] > 190 && d[i + 2] < 140) { ya++; yx += x; }
      }
    }
    if (x1 < 0) { x0 = c0; x1 = c1 - 1; y0 = 0; y1 = h - 1; }
    const X0 = Math.max(0, Math.floor((x0 - 1) * f)), Y0 = Math.max(0, Math.floor((y0 - 1) * f));
    const X1 = Math.min(W, Math.ceil((x1 + 2) * f)), Y1 = Math.min(H, Math.ceil((y1 + 2) * f));
    return {
      x: X0, y: Y0, w: X1 - X0, h: Y1 - Y0,
      cell: { x: Math.floor(c0 * f), w: Math.min(W, Math.ceil(c1 * f)) - Math.floor(c0 * f), h: H },
      cx: m ? (mx / m + 0.5) * f : (X0 + X1) / 2,
      cy: m ? (my / m + 0.5) * f : (Y0 + Y1) / 2,
      yx: ya > 8 ? (yx / ya + 0.5) * f : null,
      yArea: ya * f * f,
    };
  });
}

function tintCanvas(src, color) {
  const c = makeCanvas(src.width, src.height), g = c.getContext('2d');
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = color;
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

function radialGlow(rgb, size = 128) {
  const c = makeCanvas(size, size), g = c.getContext('2d'), r = size / 2;
  const rg = g.createRadialGradient(r, r, 0, r, r, r);
  rg.addColorStop(0, `rgba(${rgb},0.9)`); rg.addColorStop(0.35, `rgba(${rgb},0.28)`); rg.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = rg; g.fillRect(0, 0, size, size);
  return c;
}

const GAME_SHEETS = [
  { key: 'run', label: 'Hero Run', n: 4, fps: 12, anim: 'hero_run' },
  { key: 'idle', label: 'Hero Idle', n: 4, fps: 6, anim: 'hero_idle' },
  { key: 'attack', label: 'Plasma Slash', n: 4, fps: 16, anim: 'hero_slash' },
  { key: 'dash', label: 'Cyber Dash', n: 3, fps: 10, anim: 'hero_dash' },
  { key: 'mech', label: 'Walker Mech', n: 4, fps: 8, anim: 'mech_walk' },
  { key: 'boss', label: 'Shogun Boss', n: 2, fps: 2, anim: 'boss_hover_charge' },
  { key: 'boom', label: 'Explosion VFX', n: 4, fps: 16, anim: 'fx_explosion' },
  { key: 'props', label: 'World Props', n: 4, fps: 1.5, anim: 'prop', names: ['vending_machine', 'neon_lamppost', 'jump_pad', 'cargo_crates'], tags: ['VENDING', 'LAMPPOST', 'JUMP-PAD', 'CRATES'] },
  { key: 'orb', label: 'Powerup Orb', n: 3, fps: 8, anim: 'powerup_orb' },
  { key: 'platform', label: 'Catwalk Platform', n: 1, fps: 1, anim: 'catwalk_platform' },
];
const GAME_SHEET = Object.fromEntries(GAME_SHEETS.map((s) => [s.key, s]));
const HERO_SHEETS = new Set(['run', 'idle', 'attack', 'dash']);

const GAME_BIOMES = [
  {
    name: 'Neo-Tokyo Rooftops', sky: 'sky1', mid: 'mid1', fg: 'fg1', weather: 'rain',
    neon: ['#EFFE4B', '#5CE1E6', '#FF4FD8'], win: ['#FFD27A', '#5CE1E6'], body: ['#17181f', '#08080b'], lip: '#1d1f27', haze: '6,6,8',
  },
  {
    name: 'Cyber-Kyoto Twilight', sky: 'sky2', mid: 'mid2', fg: null, weather: 'sakura',
    neon: ['#FF4FD8', '#FF8A3D', '#FFD27A'], win: ['#FF9A4D', '#FF5C7A'], body: ['#22161f', '#0c070b'], lip: '#2c1c27', haze: '22,8,18',
  },
  {
    name: 'Orbital Sky-Rail', sky: 'sky3', mid: 'mid3', fg: null, weather: 'stars',
    neon: ['#5CE1E6', '#8A7DFF', '#EFFE4B'], win: ['#9BE8FF', '#5CE1E6'], body: ['#141b26', '#05070c'], lip: '#1b2433', haze: '4,8,18',
  },
];

function createSpriteGame(root) {
  const canvas = $('#game-canvas', root);
  const ctx = canvas.getContext('2d', { alpha: false });

  // World units: the view is always VIEW_H tall; width follows the aspect.
  const VIEW_H = 540;
  const GRAV = 2300, JUMP_V = 860, DJUMP_V = 760, PAD_V = 1160, MAX_RUN = 460, MAX_BACK = 260;
  const HERO_H = 106, HERO_HW = 21, HERO_BOX_H = 90;
  const COIN_W = 46, DRONE_W = 96, MECH_H = 116, BOSS_H = 214, ORB_H = 62, CATWALK_W = 320, BOOM_BASE = 200;
  const PROP_SIZE = [{ h: 124 }, { h: 200 }, { w: 108 }, { h: 78 }];
  const DASH_V = 1150, DASH_T = 0.34, DASH_BOOST = 0.24, SLASH_T = 0.26, SLASH_REACH = 128;
  const BOSS_HP = 16, POWER_T = 8, M_PER_UNIT = 0.05;
  const BIOME_EVERY = 600 / M_PER_UNIT, BOSS_FIRST = 350 / M_PER_UNIT, BOSS_EVERY = 900 / M_PER_UNIT;

  const hud = {
    score: $('#hud-score', root), combo: $('#hud-combo', root), dist: $('#hud-dist', root), speed: $('#hud-speed', root),
    kills: $('#hud-kills', root), best: $('#hud-best', root), bar: $('#hud-combo-bar', root),
    power: $('#hud-power', root), powerT: $('#hud-power-t', root), powerBar: $('#hud-power-bar', root),
  };
  const ui = {
    auto: $('#g-auto', root), pause: $('#g-pause', root), boxes: $('#g-boxes', root), restart: $('#g-restart', root),
    inspectorBtn: $('#g-inspector', root), pilot: $('#pilot', root), biomes: $$('#g-biomes button', root),
    autoBiome: $('#g-autobiome', root), bossBtn: $('#g-boss', root),
    bossbar: $('#bossbar', root), bossHp: $('#bossbar-hp', root), bossFill: $('#bossbar-fill', root), bossLag: $('#bossbar-lag', root),
    banner: $('#game-banner', root), bannerK: $('#game-banner-k', root), bannerT: $('#game-banner-t', root),
    inspector: $('#inspector', root), pills: $('#insp-pills', root), sheetName: $('#insp-sheet-name', root),
    sheet: $('#insp-sheet', root), frames: $('#insp-frames', root), sprites: $('#insp-sprites', root),
    json: $('#insp-json', root), atlasMeta: $('#insp-atlas-meta', root), sheetMeta: $('#insp-sheet-meta', root),
    exportBtn: $('#insp-export', root), copyBtn: $('#insp-copy', root),
  };

  let A = null;
  const meta = {}; // sheet key → frames in source px (trim + anchors)
  const spr = {};  // sheet key → prescaled frames { c, ax, ay, w, h, left, top }
  const grad = { body: [], haze: [] };
  const bgCache = { sky: [], mid: [], fg1: null };
  let lastInspDraw = 0;
  let k = 1, dpr = 1, viewW = 960;
  let running = false, raf = 0, last = 0, paused = false;
  let auto = true, showBoxes = false, inspectorOpen = true, autoBiome = true;
  let biome = 0;
  const input = { left: false, right: false, jumpQueued: false, jumpHeld: false, slashQueued: false, dashQueued: false };
  let best = store.get('nb3demos.best', 0);
  let S = null;
  let atlas = null;
  const insp = {
    ctx: null, small: null, s: 1, ox: 0, oy: 0, sheet: '', follow: true, followUntil: 0,
    frameEls: [], pillEls: {}, followEl: null, spriteEls: {}, lastFrame: -2, coinFlash: 0,
    thumbs: {}, cache: new Map(),
  };
  const hudCache = {};

  // ── World ────────────────────────────────────────────────────────────────
  function newWorld() {
    const first = { kind: 'roof', x: -700, w: 1900, top: 430, hue: 0, seed: 11 };
    return {
      t: 0, camX: -220, shake: 0, flash: 0, flashRGB: '255,59,48', hitstop: 0,
      hero: {
        x: 0, y: 430, vx: 0, vy: 0, onGround: true, ground: first, jumps: 0, anim: 0, hurt: 0, inv: 0,
        coyote: 0, buffer: 0, face: 1, squash: 0, trail: [], ghosts: [], action: null, actT: 0,
        cdSlash: 0, cdDash: 0, slashId: 0, sheet: 'idle', frame: 0,
      },
      roofs: [first], cats: [], crates: [], pads: [], decor: [],
      coins: [], orbs: [], drones: [], mechs: [], bolts: [], booms: [], particles: [], texts: [], weather: [],
      boss: null, nextBossX: BOSS_FIRST, nextBiomeX: BIOME_EVERY,
      score: 0, combo: 1, comboT: 0, coins_n: 0, kills: 0, power: 0, reboots: 0, hits: 0,
      rng: mulberry32(20261209), autoSpeed: 370, showDash: 4.5,
      lastProp: -1, lastPropT: 0, biomePrev: biome, biomeT: 1,
    };
  }

  function genNext() {
    const r = S.rng, lastP = S.roofs[S.roofs.length - 1];
    const diff = clamp(lastP.x / 40000, 0, 1);
    const v = S.autoSpeed;
    const bridge = lastP.x > 1200 && r() < 0.26;
    const gap = bridge ? 380 + r() * 100 : 95 + r() * (60 + 70 * diff);
    const w = 560 + r() * (520 - 140 * diff);
    const top = clamp(lastP.top + (r() * 2 - 1) * 70, 360, 470);
    const p = { kind: 'roof', x: lastP.x + lastP.w + gap, w, top, hue: Math.floor(r() * 3), seed: Math.floor(r() * 1e6) };

    if (bridge) {
      // A floating NB 3 catwalk spans the wide gap; bananas line its deck.
      const c = { kind: 'cat', x: lastP.x + lastP.w + 30, w: gap - 60, top: Math.min(lastP.top, top) - 104 - r() * 14, phase: r() * 6 };
      S.cats.push(c);
      for (let x = c.x + 70; x < c.x + c.w - 30; x += 58) S.coins.push({ x, y: c.top - 56, taken: false, phase: x * 0.01 });
    } else if (r() < 0.75) {
      // Arc of bananas tracing the auto-pilot's jump over the gap.
      const jx = lastP.x + lastP.w - HERO_HW - v * 0.05;
      for (let i = 0; i < 5; i++) {
        const t = 0.12 + i * 0.11;
        S.coins.push({ x: jx + v * t, y: lastP.top - (JUMP_V * t - 0.5 * GRAV * t * t) - 56, taken: false, phase: r() * 6 });
      }
    }
    S.roofs.push(p);
    populate(p, diff, v);
  }

  function populate(p, diff, v) {
    const r = S.rng, at = (a, b) => p.x + p.w * (a + r() * (b - a));
    // Background props stand on the roof, behind the action.
    const nDecor = r() < 0.55 ? 1 : r() < 0.6 ? 2 : 0;
    for (let i = 0; i < nDecor; i++) S.decor.push({ x: at(0.06, 0.94), top: p.top, kind: r() < 0.5 ? 0 : 1, phase: r() * 6 });

    const early = p.x < 900;
    let featureEnd = p.x + 60;
    const f = r();
    if (!early && f < 0.3) {
      const x = at(0.2, 0.34), cw = 64;
      S.crates.push({ kind: 'crate', x: x - cw / 2, w: cw, top: p.top - PROP_SIZE[3].h + 8, bottom: p.top, cx: x });
      featureEnd = x + 60;
    } else if (!early && f < 0.52 && p.w > 760) {
      const x = at(0.14, 0.24);
      S.pads.push({ x, top: p.top, squash: 0 });
      for (let i = 0; i < 6; i++) {
        const t = 0.16 + i * 0.15;
        S.coins.push({ x: x + v * t, y: p.top - (PAD_V * t - 0.5 * GRAV * t * t) - 56, taken: false, phase: r() * 6 });
      }
      featureEnd = x + v * 1.05;
    }

    let enemy = false;
    if (!early && !S.boss) {
      const from = Math.max(featureEnd + 160, p.x + p.w * 0.45), room = p.x + p.w - 120 - from;
      if (room > 0) {
        const x = from + r() * room;
        if (p.w > 640 && r() < 0.42 + 0.3 * diff) {
          S.mechs.push({ x, top: p.top, dir: -1, min: Math.max(p.x + 50, featureEnd + 40), max: p.x + p.w - 50, phase: r() * 4, alive: true, plan: r() < 0.75 ? 'slash' : 'stomp' });
          enemy = true;
        } else if (r() < 0.55 + 0.3 * diff) {
          const plan = r() < 0.5 ? 'slash' : 'stomp';
          S.drones.push({ x0: x, x, baseY: p.top - 64, y: p.top - 64, phase: r() * 6, alive: true, dead: 0, rot: 0, vy: 0, plan });
          if (plan === 'stomp') {
            const jx = x - DRONE_W / 2 - HERO_HW - v * 0.15;
            for (let i = 0; i < 3; i++) {
              const t = 0.26 + i * 0.12;
              S.coins.push({ x: jx + v * t, y: p.top - (JUMP_V * t - 0.5 * GRAV * t * t) - 56, taken: false, phase: r() * 6 });
            }
          }
          enemy = true;
        }
      }
    }
    if (!S.power && !S.orbs.length && !early && r() < 0.16) {
      S.orbs.push({ x: at(0.4, 0.5), y: p.top - 76, phase: r() * 6, taken: false });
    } else if (!enemy && r() < 0.6) {
      const n = 3 + Math.floor(r() * 3);
      const sx = Math.max(featureEnd + 40, p.x + 140) + r() * Math.max(0, p.w * 0.5 - n * 52);
      for (let i = 0; i < n; i++) if (sx + i * 52 < p.x + p.w - 40) S.coins.push({ x: sx + i * 52, y: p.top - 56, taken: false, phase: i * 0.5 });
    }
  }

  /** The surface directly under x whose top is at or below y (roofs, catwalks, crates). */
  function surfaceUnder(x, y = -Infinity) {
    let best = null;
    for (const list of [S.roofs, S.cats, S.crates]) {
      for (const s of list) {
        if (x + 16 > s.x && x - 16 < s.x + s.w && s.top >= y - 6 && (!best || s.top < best.top)) best = s;
      }
    }
    return best;
  }

  // ── Particles & feedback ─────────────────────────────────────────────────
  function burst(x, y, n, colors, speed = 380, kind = 'spark') {
    for (let i = 0; i < n; i++) {
      if (S.particles.length > 480) break;
      const a = Math.random() * Math.PI * 2, sp = speed * (0.35 + Math.random() * 0.65);
      S.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 120, life: 0, max: 0.45 + Math.random() * 0.4, size: 3 + Math.random() * 4, color: colors[i % colors.length], kind });
    }
  }
  function ring(x, y, color, size = 46) { S.particles.push({ x, y, vx: 0, vy: 0, life: 0, max: 0.35, size, color, kind: 'ring' }); }
  function floatText(x, y, txt, color = '#EFFE4B') { S.texts.push({ x, y, txt, color, life: 0, max: 0.9 }); }
  function boom(x, y, size = 0.7) {
    S.booms.push({ x, y, t: 0, size, rot: (Math.random() - 0.5) * 0.5 });
    burst(x, y, 16, ['#FF4FD8', '#5CE1E6', '#FFB020', '#FFFFFF'], 420 * size + 120);
    ring(x, y, '#FF4FD8', 60 * size + 20);
  }
  function hitstop(t = 0.055, shake = 0.14) { S.hitstop = Math.max(S.hitstop, t); S.shake = Math.max(S.shake, shake); }
  function bumpScore() {
    hud.score.classList.remove('is-bump');
    void hud.score.offsetWidth;
    hud.score.classList.add('is-bump');
  }
  /** Combo-scaled points (×2 while Overclock is active). */
  function addScore(base, x, y, label, color = '#EFFE4B') {
    S.combo = S.comboT > 0 ? Math.min(8, S.combo + 1) : 1;
    S.comboT = 2;
    const pts = base * S.combo * (S.power > 0 ? 2 : 1);
    S.score += pts;
    floatText(x, y, `${label ? `${label} ` : ''}+${pts}${S.combo > 1 ? ` ×${S.combo}` : ''}`, color);
    bumpScore();
    return pts;
  }

  function banner(kicker, title, tone = '') {
    ui.bannerK.textContent = kicker;
    ui.bannerT.textContent = title;
    ui.banner.dataset.tone = tone;
    const playCss = canvas.clientWidth - (inspectorOpen ? ui.inspector.offsetWidth + 40 : 0);
    ui.banner.style.left = `${Math.round(playCss / 2)}px`;
    ui.banner.classList.remove('is-on');
    void ui.banner.offsetWidth;
    ui.banner.classList.add('is-on');
  }

  // ── Biomes & weather ─────────────────────────────────────────────────────
  function setBiome(i, announce = true) {
    i = ((i % 3) + 3) % 3;
    if (S) S.nextBiomeX = S.hero.x + BIOME_EVERY;
    ui.biomes.forEach((b) => b.setAttribute('aria-checked', String(+b.dataset.biome === i)));
    if (i === biome) return;
    if (S) { S.biomePrev = biome; S.biomeT = 0; }
    biome = i;
    if (S) seedWeather();
    if (announce) banner('Entering', GAME_BIOMES[i].name);
  }

  function spawnWeather(kind, anywhere) {
    const r = Math.random;
    if (kind === 'rain') return { x: r() * (viewW + 260), y: anywhere ? r() * VIEW_H : -40 - r() * 60, v: 900 + r() * 500, len: 16 + r() * 24, z: 0.5 + r() * 0.8 };
    if (kind === 'sakura') return { x: r() * (viewW + 160), y: anywhere ? r() * VIEW_H : -20, v: 34 + r() * 46, s: 3 + r() * 4, rot: r() * 6, vr: (r() - 0.5) * 4, sway: r() * 6, z: 0.6 + r() * 0.8, c: r() < 0.5 ? '#FFB7D9' : '#FF8FC8' };
    return { x: anywhere ? r() * viewW : viewW + r() * 240, y: r() * VIEW_H * 0.8, v: 420 + r() * 1100, len: 18 + r() * 110, z: 0.3 + r() * 0.7, c: r() < 0.72 ? '#9BE8FF' : '#FFFFFF' };
  }
  function seedWeather() {
    const kind = GAME_BIOMES[biome].weather;
    const n = kind === 'rain' ? 150 : kind === 'sakura' ? 64 : 84;
    S.weather = Array.from({ length: n }, () => spawnWeather(kind, true));
  }
  function updateWeather(dt, camDX) {
    const kind = GAME_BIOMES[biome].weather;
    for (let i = 0; i < S.weather.length; i++) {
      const w = S.weather[i];
      if (kind === 'rain') {
        w.y += w.v * w.z * dt;
        w.x -= (w.v * 0.3 * dt + camDX * 0.7) * w.z;
        if (w.y > VIEW_H + 30 || w.x < -40) S.weather[i] = spawnWeather(kind, false);
      } else if (kind === 'sakura') {
        w.y += w.v * dt;
        w.x -= 26 * dt + camDX * 0.55 * w.z - Math.sin(S.t * 1.6 + w.sway) * 18 * dt;
        w.rot += w.vr * dt;
        if (w.y > VIEW_H + 20 || w.x < -30) S.weather[i] = spawnWeather(kind, false);
      } else {
        w.x -= w.v * w.z * dt + camDX * 0.35;
        if (w.x + w.len < -20) S.weather[i] = spawnWeather(kind, false);
      }
    }
  }

  // ── Hero actions ─────────────────────────────────────────────────────────
  function trySlash(h) {
    if (h.cdSlash > 0 || h.action === 'dash') return false;
    h.action = 'attack'; h.actT = 0; h.slashId++;
    h.cdSlash = S.power > 0 ? 0.2 : 0.38;
    burst(h.x + h.face * 40, h.y - 70, 8, ['#5CE1E6', '#FFFFFF', '#9BE8FF'], 260);
    return true;
  }
  function tryDash(h) {
    if (h.cdDash > 0) return false;
    if (!auto) h.face = input.left && !input.right ? -1 : input.right ? 1 : h.face;
    h.action = 'dash'; h.actT = 0; h.cdDash = 0.75; h.vy = 0;
    h.inv = Math.max(h.inv, DASH_T + 0.12);
    burst(h.x - h.face * 10, h.y - 6, 12, ['#5CE1E6', '#FFFFFF', '#9BE8FF'], 300);
    ring(h.x, h.y - 40, '#5CE1E6', 38);
    return true;
  }
  function takeHit(h, dir = -1) {
    if (h.inv > 0 || h.hurt > 0) return;
    if (S.power > 0) {
      h.inv = 0.45;
      ring(h.x, h.y - 50, '#5CE1E6', 70);
      burst(h.x, h.y - 50, 14, ['#5CE1E6', '#FFFFFF'], 300);
      floatText(h.x, h.y - 130, 'SHIELD', '#5CE1E6');
      S.shake = Math.max(S.shake, 0.12);
      return;
    }
    S.hits++;
    h.hurt = 1.4; h.inv = 1.4; h.vx = 180 * dir; h.vy = -440; h.onGround = false; h.action = null;
    S.combo = 1; S.comboT = 0; S.shake = 0.4; S.flash = 0.35; S.flashRGB = '255,59,48';
    burst(h.x, h.y - 60, 16, ['#FF3B30', '#FF8A80', '#FFFFFF'], 320);
    floatText(h.x, h.y - 130, 'HULL HIT', '#FF6B60');
  }
  function launch(h, pad) {
    h.vy = -PAD_V; h.onGround = false; h.jumps = 1; h.ground = null;
    pad.squash = 1;
    ring(pad.x, pad.top - 10, '#B6FF3B', 64);
    burst(pad.x, pad.top - 8, 20, ['#B6FF3B', '#EFFE4B', '#FFFFFF'], 420);
    floatText(pad.x, pad.top - 120, 'BOOST', '#B6FF3B');
    S.lastProp = 2; S.lastPropT = 1.2;
  }

  function killDrone(d, label) {
    d.alive = false; d.vy = -300;
    S.kills++;
    boom(d.x, d.y, 0.65);
    addScore(250, d.x, d.y - 40, label, '#FF4FD8');
    hitstop();
  }
  function killMech(m, label) {
    m.alive = false;
    S.kills++;
    boom(m.x, m.top - 56, 0.9);
    burst(m.x, m.top - 50, 14, ['#FF3B30', '#8a8f9c', '#FFB020'], 380);
    addScore(400, m.x, m.top - 140, label, '#FF4FD8');
    hitstop(0.07, 0.2);
  }

  // ── Boss: Shogun War-Drone ───────────────────────────────────────────────
  function playWidth() { return viewW - (inspectorOpen ? inspectorUnits() : 0); }

  function spawnBoss() {
    if (!S || S.boss) return;
    S.boss = { state: 'enter', t: 0, hp: BOSS_HP, lag: 1, x: S.camX + viewW + 260, y: 70, cycle: 0, frame: 0, flash: 0, slashHit: -1, aimX: 0, aimY: 0, wait: 1.3, boomT: 0 };
    banner('Warning', 'Shogun War-Drone inbound', 'boss');
    S.flash = 0.25; S.flashRGB = '255,79,216';
  }

  function damageBoss(n, x, y) {
    const B = S.boss;
    if (!B || B.state === 'dying' || B.state === 'enter') return;
    B.hp = Math.max(0, B.hp - n);
    B.flash = 1;
    boom(x, y, 0.75);
    S.score += 150 * n * (S.power > 0 ? 2 : 1);
    floatText(x, y - 50, `HIT −${n}`, '#FF4FD8');
    bumpScore();
    hitstop(0.07, 0.22);
    if (B.hp <= 0) {
      B.state = 'dying'; B.t = 0;
      for (const b of S.bolts) burst(b.x, b.y, 6, ['#FF4FD8', '#FFFFFF'], 200);
      S.bolts.length = 0;
    }
  }

  function fireBolts(B, h) {
    const volley = B.hp <= BOSS_HP / 2 ? 3 : 1;
    const ox = B.x - 74, oy = B.y + 16;
    const plan = volley > 1 ? 'dash' : (() => { const r = Math.random(); return r < 0.55 ? 'reflect' : r < 0.85 ? 'dash' : 'jump'; })();
    for (let i = 0; i < volley; i++) {
      const ty = B.aimY + (i - (volley - 1) / 2) * 64, tx = h.x;
      const dx = tx - ox, dy = ty - oy, L = Math.hypot(dx, dy) || 1;
      S.bolts.push({ x: ox, y: oy, vx: (dx / L) * 470, vy: (dy / L) * 470, t: 0, reflected: false, plan, handled: false });
    }
    burst(ox, oy, 12, ['#FF4FD8', '#FFFFFF'], 260);
    ring(ox, oy, '#FF4FD8', 40);
  }

  function updateBoss(dt, h, dashing) {
    const B = S.boss;
    if (!B) return;
    B.t += dt;
    B.flash = Math.max(0, B.flash - dt * 4);
    B.lag = damp(B.lag, B.hp / BOSS_HP, 2.5, dt);
    const homeX = S.camX + playWidth() * 0.76, homeY = 196 + Math.sin(S.t * 1.7) * 14;
    const home = (rate) => { B.x = damp(B.x, homeX, rate, dt); B.y = damp(B.y, homeY, rate, dt); };
    switch (B.state) {
      case 'enter':
        home(2.6); B.frame = 0;
        if (B.t > 1.5) { B.state = 'hover'; B.t = 0; }
        break;
      case 'hover':
        home(6); B.frame = 0;
        if (B.t > B.wait) {
          B.t = 0;
          if (B.cycle > 0 && B.cycle % 3 === 2) { B.state = 'swoop'; B.slashHit = -1; }
          else B.state = 'charge';
        }
        break;
      case 'charge':
        home(6); B.frame = 1;
        if (B.t < 0.6) { B.aimX = h.x; B.aimY = h.y - 50; }
        if (B.t > 0.8) { fireBolts(B, h); B.state = 'hover'; B.t = 0; B.cycle++; B.wait = 1.0 + Math.random() * 0.6; }
        break;
      case 'swoop': {
        if (B.t < 1.4) { B.x = damp(B.x, h.x + 178, 7, dt); B.y = damp(B.y, h.y - 92, 7, dt); }
        else home(5);
        B.frame = B.t > 0.95 && B.t < 1.4 ? 1 : 0;
        if (B.t > 2.0) { B.state = 'hover'; B.t = 0; B.cycle++; B.wait = 0.9 + Math.random() * 0.5; }
        if (!dashing && Math.abs(B.x - h.x) < 70 + HERO_HW && Math.abs(B.y - (h.y - 45)) < 80) takeHit(h, -1);
        break;
      }
      case 'dying':
        B.y += 46 * dt; B.frame = 0;
        B.boomT -= dt;
        if (B.boomT <= 0) {
          B.boomT = 0.11;
          boom(B.x + (Math.random() - 0.5) * 170, B.y + (Math.random() - 0.5) * 170, 0.55 + Math.random() * 0.4);
          S.shake = Math.max(S.shake, 0.2);
        }
        if (B.t > 1.8) {
          boom(B.x, B.y, 1.6);
          boom(B.x - 60, B.y + 40, 1.1);
          const bonus = 1000 * (S.power > 0 ? 2 : 1);
          S.score += bonus; S.kills++;
          floatText(B.x, B.y - 150, `SHOGUN DOWN +${bonus}`, '#EFFE4B');
          bumpScore();
          banner('Boss defeated', `Shogun down · +${bonus} bonus`, 'win');
          S.flash = 0.3; S.flashRGB = '239,254,75';
          hitstop(0.12, 0.5);
          S.boss = null;
          S.nextBossX = h.x + BOSS_EVERY;
        }
        break;
    }
  }

  // ── Auto-pilot: reads every hazard a beat ahead, so the attract mode plays like a trailer.
  function threatAhead(h, range) {
    const x0 = h.x, x1 = h.x + range;
    if (S.bolts.length || (S.boss && S.boss.state === 'swoop')) return true;
    const near = (x) => x > x0 && x < x1;
    return S.mechs.some((m) => m.alive && near(m.x)) || S.drones.some((d) => d.alive && near(d.x)) ||
      S.crates.some((c) => near(c.x)) || S.pads.some((p) => near(p.x));
  }

  function autoPilot(h, dt) {
    const v = Math.max(h.vx, 200), front = h.x + HERO_HW;
    const g = h.onGround ? h.ground : null;

    // 1 · Boss plasma: reflect it with the katana, phase through with a dash, or hop it.
    for (const b of S.bolts) {
      if (b.reflected || b.handled) continue;
      const dx = b.x - front;
      if (dx < -30 || dx > 240) continue;
      const py = b.y + (b.vy * Math.max(0, dx)) / Math.max(200, h.vx - b.vx);
      if (py < h.y - HERO_BOX_H - 30 || py > h.y + 24) continue;
      if (b.plan === 'reflect' && dx < 150 && trySlash(h)) { b.handled = true; return; }
      if ((b.plan === 'dash' || dx < 90) && dx < 175 && tryDash(h)) { b.handled = true; return; }
      if ((b.plan === 'jump' || dx < 120) && h.onGround) { input.jumpQueued = true; b.handled = true; return; }
    }
    // 2 · Boss swoop: slice it while it is in reach.
    const B = S.boss;
    if (B && B.state === 'swoop' && B.t > 0.35 && B.x - 80 - front < 118 && B.x + 80 > h.x && trySlash(h)) return;
    // 3 · Katana safety net: anything about to touch the courier gets sliced
    //     (unless we are already dropping onto it for a stomp).
    const lead = Math.max(0, h.vx) * 0.12;
    const inReach = (x0, y0, x1, y1) => x0 < front + lead + 104 && x1 > h.x - 24 && y1 > h.y - 132 && y0 < h.y + 8;
    for (const m of S.mechs) {
      if (m.alive && inReach(m.x - 36, m.top - 104, m.x + 36, m.top) && !(h.vy > 0 && h.y < m.top - 100) && trySlash(h)) return;
    }
    for (const d of S.drones) {
      if (d.alive && inReach(d.x - 40, d.y - 22, d.x + 40, d.y + 22) && !(d.plan === 'stomp' && h.vy > 0 && h.y < d.y - 16) && (d.plan === 'slash' || d.x - DRONE_W / 2 - front < 40) && trySlash(h)) return;
    }
    // 4 · Walker mechs on our floor: if the katana is cooling down, hop them.
    for (const m of S.mechs) {
      if (!m.alive || Math.abs(m.top - h.y) > 30) continue;
      const gap = m.x - 34 - front;
      if (h.onGround && h.cdSlash > 0.12 && gap > v * 0.08 && gap < v * 0.2) { input.jumpQueued = true; return; }
    }
    // 5 · Patrol drones planned for a stomp: time the jump.
    for (const d of S.drones) {
      if (!d.alive || d.plan !== 'stomp') continue;
      const gap = d.x - DRONE_W / 2 - front;
      if (h.onGround && gap > v * 0.1 && gap < v * 0.19) { input.jumpQueued = true; return; }
    }
    // 5 · Cargo crates: hop them.
    if (h.onGround) {
      for (const c of S.crates) {
        const gap = c.x - front;
        if (h.y > c.top + 4 && gap > -8 && gap < v * 0.2) { input.jumpQueued = true; return; }
      }
      // Blocked by anything solid (slow while we should be sprinting) → hop it.
      S.stuckT = h.vx < 60 ? (S.stuckT || 0) + dt : 0;
      if (S.stuckT > 0.2) { S.stuckT = 0; input.jumpQueued = true; return; }
    }
    // 6 · Edges of rooftops and catwalks (crate tops just step down).
    if (g && g.kind !== 'crate') {
      if (g.x + g.w - front < v * 0.05 + 6) { input.jumpQueued = true; return; }
    } else if (!h.onGround && h.vy > 60 && h.jumps < 2) {
      if (!surfaceUnder(h.x + 30, h.y)) {
        const next = [...S.roofs, ...S.cats].filter((p) => p.x > h.x - 10).sort((a, b) => a.x - b.x)[0];
        if (next && h.y > next.top - 40) input.jumpQueued = true;
      }
    }
    // 7 · Show-off dash on long, clear rooftops.
    S.showDash -= dt;
    if (S.showDash <= 0 && g && g.kind === 'roof' && g.x + g.w - h.x > 580 && !threatAhead(h, 520) && tryDash(h)) {
      S.showDash = 5 + Math.random() * 4;
    }
  }

  // ── Update ───────────────────────────────────────────────────────────────
  function update(dt) {
    if (S.hitstop > 0) { S.hitstop -= dt; return; }
    S.t += dt;
    const h = S.hero;
    S.autoSpeed = Math.min(480, 370 + S.t * 1.1);
    S.power = Math.max(0, S.power - dt);
    S.biomeT = Math.min(1, S.biomeT + dt / 0.9);
    S.lastPropT = Math.max(0, S.lastPropT - dt);
    h.cdSlash -= dt; h.cdDash -= dt;
    h.inv = Math.max(0, h.inv - dt);
    if (auto) autoPilot(h, dt);

    // Actions
    if (input.slashQueued) { input.slashQueued = false; trySlash(h); }
    if (input.dashQueued) { input.dashQueued = false; tryDash(h); }
    if (h.action) {
      h.actT += dt;
      if (h.actT >= (h.action === 'dash' ? DASH_T : SLASH_T)) h.action = null;
    }
    const dashing = h.action === 'dash';
    const boosting = dashing && h.actT < DASH_BOOST;

    // Horizontal
    let target = auto ? S.autoSpeed : (input.right ? MAX_RUN : 0) - (input.left ? MAX_BACK : 0);
    if (h.action === 'attack' && h.onGround) target *= 0.6;
    if (dashing) h.vx = h.face * (boosting ? DASH_V : DASH_V * 0.42);
    else {
      h.vx = approach(h.vx, target, (h.onGround ? 1900 : 1100) * dt);
      if (!h.action) { if (h.vx > 10) h.face = 1; else if (h.vx < -10) h.face = -1; }
    }

    // Jump (buffered + coyote time, double jump; cancels a dash)
    if (input.jumpQueued) { h.buffer = 0.12; input.jumpQueued = false; }
    h.buffer -= dt; h.coyote -= dt;
    if (h.buffer > 0) {
      if (h.onGround || h.coyote > 0) {
        h.vy = -JUMP_V; h.onGround = false; h.coyote = 0; h.jumps = 1; h.buffer = 0;
        if (dashing) h.action = null;
        burst(h.x, h.y, 8, ['#8a8f9c', '#5d616c'], 140, 'dust');
      } else if (h.jumps < 2) {
        h.vy = -DJUMP_V; h.jumps = 2; h.buffer = 0;
        if (dashing) h.action = null;
        ring(h.x, h.y - 20, '#5CE1E6');
        burst(h.x, h.y - 10, 10, ['#5CE1E6', '#EFFE4B'], 220);
      }
    }
    if (!auto && !input.jumpHeld && h.vy < -320 && h.jumps === 1 && !h.padBoost) h.vy = -320; // variable height

    if (h.action === 'dash' && h.actT < DASH_BOOST) h.vy = 0;
    else h.vy = Math.min(1500, h.vy + GRAV * dt);
    const prevX = h.x, prevY = h.y, wasGround = h.onGround, landV = h.vy;
    h.x += h.vx * dt;
    h.y += h.vy * dt;

    // Surfaces: land on roofs, crates and one-way catwalks; roofs and crates are solid.
    h.onGround = false;
    let ground = null;
    const near = (s) => s.x < h.x + 420 && s.x + s.w > h.x - 420;
    for (const list of [S.roofs, S.crates, S.cats]) {
      for (const s of list) {
        if (!near(s)) continue;
        if (h.x + 16 > s.x && h.x - 16 < s.x + s.w && prevY <= s.top + 2 && h.y >= s.top && h.vy >= 0 && (!ground || s.top < ground.top)) ground = s;
      }
    }
    if (ground) {
      if (landV > 900) { burst(h.x, ground.top, 6, ['#8a8f9c', '#5d616c'], 160, 'dust'); h.squash = 1; }
      else if (!wasGround) h.squash = 0.6;
      if (!wasGround && ground.kind === 'crate') { S.lastProp = 3; S.lastPropT = 1; }
      h.y = ground.top; h.vy = 0; h.onGround = true; h.jumps = 0; h.ground = ground; h.padBoost = false;
    }
    for (const list of [S.roofs, S.crates]) {
      for (const s of list) {
        if (!near(s)) continue;
        const bottom = s.bottom ?? Infinity;
        if (h.y > s.top + 6 && h.y - HERO_BOX_H < bottom) {
          if (prevX + HERO_HW <= s.x + 3 && h.x + HERO_HW > s.x) { h.x = s.x - HERO_HW; if (h.vx > 0) h.vx = 0; }
          else if (prevX - HERO_HW >= s.x + s.w - 3 && h.x - HERO_HW < s.x + s.w) { h.x = s.x + s.w + HERO_HW; if (h.vx < 0) h.vx = 0; }
        }
      }
    }
    if (wasGround && !h.onGround && h.vy >= 0) h.coyote = 0.1;
    h.squash = Math.max(0, h.squash - dt * 5);
    h.hurt = Math.max(0, h.hurt - dt);

    // Jump-pads fire the moment the courier steps on them.
    if (h.onGround && h.ground?.kind === 'roof') {
      for (const pd of S.pads) if (Math.abs(pd.x - h.x) < 44 && Math.abs(pd.top - h.y) < 1) { launch(h, pd); h.padBoost = true; break; }
    }
    for (const pd of S.pads) pd.squash = Math.max(0, pd.squash - dt * 3);

    // Animation state → which NB 3 sheet and frame is on screen right now.
    if (h.action === 'dash') { h.sheet = 'dash'; h.frame = h.actT < 0.08 ? 0 : h.actT < DASH_BOOST ? 1 : 2; }
    else if (h.action === 'attack') { h.sheet = 'attack'; h.frame = Math.min(3, Math.floor((h.actT / SLASH_T) * 4)); }
    else if (!h.onGround) { h.sheet = 'jump'; h.frame = 0; }
    else if (Math.abs(h.vx) < 18) { h.sheet = 'idle'; h.frame = Math.floor(S.t * 6) % 4; }
    else { h.anim += dt * 12 * clamp(Math.abs(h.vx) / 400, 0.4, 1.4); h.sheet = 'run'; h.frame = Math.floor(h.anim) % 4; }
    h.trail.unshift({ x: h.x, y: h.y });
    if (h.trail.length > 6) h.trail.length = 6;
    if (dashing) h.ghosts.push({ x: h.x, y: h.y, frame: h.frame, face: h.face, t: 0 });
    for (const gh of h.ghosts) gh.t += dt;
    h.ghosts = h.ghosts.filter((gh) => gh.t < 0.26);

    // Fell into a gap → reboot on the next rooftop.
    if (h.y > VIEW_H + 180) {
      const next = S.roofs.find((p) => p.x + p.w > h.x + 60) || S.roofs[S.roofs.length - 1];
      h.x = Math.max(next.x + 70, h.x); h.y = next.top - 300; h.vy = 0; h.action = null;
      h.vx = auto ? S.autoSpeed * 0.6 : 0; h.hurt = 1.2; h.inv = 1.2;
      S.combo = 1; S.comboT = 0; S.shake = 0.35; S.reboots++;
      floatText(h.x, next.top - 340, 'REBOOT', '#5CE1E6');
    }

    // Plasma katana: live hitbox during the arc frames.
    if (h.action === 'attack' && h.actT > SLASH_T * 0.15 && h.actT < SLASH_T * 0.78) {
      const x0 = h.face > 0 ? h.x - 12 : h.x - SLASH_REACH, x1 = x0 + SLASH_REACH + 12, y0 = h.y - 132, y1 = h.y + 8;
      const hit = (ax0, ay0, ax1, ay1) => ax1 > x0 && ax0 < x1 && ay1 > y0 && ay0 < y1;
      for (const d of S.drones) if (d.alive && hit(d.x - 40, d.y - 22, d.x + 40, d.y + 22)) killDrone(d, 'SLICE');
      for (const m of S.mechs) if (m.alive && hit(m.x - 36, m.top - 104, m.x + 36, m.top)) killMech(m, 'SLICE');
      for (const b of S.bolts) {
        if (b.reflected || !hit(b.x - 20, b.y - 20, b.x + 20, b.y + 20)) continue;
        const B = S.boss;
        const tx = B ? B.x : b.x + 600, ty = B ? B.y : b.y - 120, L = Math.hypot(tx - b.x, ty - b.y) || 1;
        b.reflected = true; b.vx = ((tx - b.x) / L) * 1150; b.vy = ((ty - b.y) / L) * 1150;
        ring(b.x, b.y, '#5CE1E6', 54);
        burst(b.x, b.y, 14, ['#5CE1E6', '#FFFFFF'], 360);
        floatText(b.x, b.y - 40, 'REFLECT', '#5CE1E6');
        hitstop(0.05, 0.12);
      }
      const B = S.boss;
      if (B && B.state !== 'enter' && B.state !== 'dying' && B.slashHit !== h.slashId && hit(B.x - 92, B.y - 100, B.x + 92, B.y + 100)) {
        B.slashHit = h.slashId;
        damageBoss(1, B.x - 50, h.y - 70);
      }
    }

    // Bananas
    S.comboT = Math.max(0, S.comboT - dt);
    if (S.comboT === 0) S.combo = 1;
    for (const c of S.coins) {
      if (c.taken) continue;
      const cy = c.y + Math.sin(S.t * 3 + c.phase) * 5;
      if (Math.abs(c.x - h.x) < HERO_HW + 20 && cy > h.y - HERO_BOX_H - 20 && cy < h.y + 14) {
        c.taken = true;
        S.coins_n++;
        addScore(100, c.x, cy - 30, '');
        burst(c.x, cy, 18, ['#EFFE4B', '#F6FF8A', '#FFFFFF', '#5CE1E6'], 360);
        ring(c.x, cy, '#EFFE4B');
        insp.coinFlash = 0.18;
      }
    }

    // Overclock orbs
    for (const o of S.orbs) {
      if (o.taken) continue;
      const oy = o.y + Math.sin(S.t * 2.6 + o.phase) * 6;
      if (Math.abs(o.x - h.x) < HERO_HW + 28 && oy > h.y - HERO_BOX_H - 30 && oy < h.y + 24) {
        o.taken = true;
        S.power = POWER_T;
        ring(o.x, oy, '#5CE1E6', 90);
        burst(o.x, oy, 26, ['#5CE1E6', '#EFFE4B', '#FFFFFF'], 460);
        floatText(o.x, oy - 50, 'OVERCLOCK · SHIELD · 2×', '#5CE1E6');
        S.flash = 0.18; S.flashRGB = '92,225,230';
      }
    }

    // Drones: stomp from above, slice, or take a hit.
    for (const d of S.drones) {
      if (!d.alive) { d.dead += dt; d.vy += GRAV * 0.6 * dt; d.y += d.vy * dt; d.rot += dt * 6; continue; }
      d.y = d.baseY + Math.sin(S.t * 2.4 + d.phase) * 10;
      d.x = d.x0 + Math.sin(S.t * 0.9 + d.phase) * 18;
      const dx = Math.abs(d.x - h.x), top = d.y - 18;
      if (dx < DRONE_W / 2 - 8 + HERO_HW && h.y > top && h.y - HERO_BOX_H < d.y + 18) {
        if (h.vy > 80 && prevY <= top + 14) {
          h.vy = -720; h.jumps = 1;
          killDrone(d, 'STOMP');
        } else if (!dashing) takeHit(h, h.x < d.x ? -1 : 1);
      }
    }

    // Walker mechs patrol their rooftop.
    for (const m of S.mechs) {
      if (!m.alive) continue;
      if (Math.abs(m.x - h.x) > viewW * 1.3) continue;
      m.phase += dt;
      m.x += m.dir * 62 * dt;
      if (m.x < m.min) { m.x = m.min; m.dir = 1; } else if (m.x > m.max) { m.x = m.max; m.dir = -1; }
      const mTop = m.top - 104;
      if (Math.abs(m.x - h.x) < 34 + HERO_HW && h.y > mTop && h.y - HERO_BOX_H < m.top) {
        if (h.vy > 80 && prevY <= mTop + 16) { h.vy = -720; h.jumps = 1; killMech(m, 'STOMP'); }
        else if (!dashing) takeHit(h, h.x < m.x ? -1 : 1);
      }
    }

    // Boss + plasma bolts
    updateBoss(dt, h, dashing);
    for (const b of S.bolts) {
      b.t += dt; b.x += b.vx * dt; b.y += b.vy * dt;
      if (!b.reflected) {
        if (Math.abs(b.x - h.x) < HERO_HW + 14 && b.y > h.y - HERO_BOX_H - 10 && b.y < h.y + 8) {
          if (dashing) { if (!b.phased) { b.phased = true; floatText(h.x, h.y - 120, 'PHASE', '#9BE8FF'); } }
          else if (h.inv <= 0) { takeHit(h, -1); b.dead = true; burst(b.x, b.y, 10, ['#FF4FD8', '#FFFFFF'], 260); }
        }
      } else if (S.boss && Math.abs(b.x - S.boss.x) < 95 && Math.abs(b.y - S.boss.y) < 100) {
        b.dead = true;
        damageBoss(2, b.x, b.y);
      }
    }

    // Explosions, particles & texts
    for (const bm of S.booms) bm.t += dt;
    S.booms = S.booms.filter((bm) => bm.t < 4 / 15);
    for (let i = S.particles.length - 1; i >= 0; i--) {
      const p = S.particles[i];
      p.life += dt;
      if (p.life >= p.max) { S.particles[i] = S.particles[S.particles.length - 1]; S.particles.pop(); continue; }
      if (p.kind !== 'ring') { p.vy += (p.kind === 'dust' ? 300 : 900) * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.985; }
    }
    for (let i = S.texts.length - 1; i >= 0; i--) {
      const t = S.texts[i];
      t.life += dt; t.y -= 60 * dt;
      if (t.life >= t.max) S.texts.splice(i, 1);
    }

    // Camera (keeps the hero at 32% of the uncovered play area)
    const camPrev = S.camX;
    S.camX = damp(S.camX, h.x - playWidth() * 0.32, 7, dt);
    S.shake = Math.max(0, S.shake - dt);
    S.flash = Math.max(0, S.flash - dt);
    updateWeather(dt, S.camX - camPrev);

    // Progression: a new biome every 600 m, the boss at 350 m (then every 900 m).
    if (autoBiome && h.x > S.nextBiomeX) setBiome(biome + 1);
    if (!S.boss && h.x > S.nextBossX) spawnBoss();

    // Stream the level
    while (S.roofs[S.roofs.length - 1].x < S.camX + viewW + 900) genNext();
    const cut = S.camX - 500;
    while (S.roofs.length > 2 && S.roofs[0].x + S.roofs[0].w < cut) S.roofs.shift();
    S.cats = S.cats.filter((c) => c.x + c.w > cut);
    S.crates = S.crates.filter((c) => c.x + c.w > cut);
    S.pads = S.pads.filter((p) => p.x > cut);
    S.decor = S.decor.filter((d) => d.x > cut);
    S.coins = S.coins.filter((c) => c.x > cut && !c.taken);
    S.orbs = S.orbs.filter((o) => o.x > cut && !o.taken);
    S.drones = S.drones.filter((d) => d.x > cut && d.dead < 1.2);
    S.mechs = S.mechs.filter((m) => m.x > cut && m.alive);
    S.bolts = S.bolts.filter((b) => !b.dead && b.t < 4 && b.x > S.camX - 200 && b.x < S.camX + viewW + 400 && b.y > -200 && b.y < VIEW_H + 200);

    if (S.score > best) best = S.score;
  }

  function inspectorUnits() {
    const cssH = canvas.clientHeight || 1;
    return ((ui.inspector.offsetWidth + 40) / cssH) * VIEW_H;
  }

  // ── Render (Pre-baked 1:1 mirrored strips for zero per-frame rescaling) ───
  function buildMirroredStrip(img, targetH) {
    const h = Math.max(1, Math.round(targetH));
    const iw = img.naturalWidth || img.width || 16;
    const ih = img.naturalHeight || img.height || 9;
    const w = Math.max(1, Math.round((h * iw) / ih));
    const c = makeCanvas(w * 2, h);
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, w, h);
    g.save();
    g.translate(w * 2, 0);
    g.scale(-1, 1);
    g.drawImage(img, 0, 0, w, h);
    g.restore();
    return { c, w: w * 2, h };
  }

  function drawTiledStrip(strip, offsetPx, y) {
    if (!strip) return;
    const period = strip.w;
    let x = -(((offsetPx % period) + period) % period);
    const W = canvas.width;
    const iy = Math.round(y);
    while (x < W) {
      ctx.drawImage(strip.c, Math.round(x), iy);
      x += period;
    }
  }

  /** Draws a prescaled frame with its anchor at (x, y) in world units. */
  function drawFrame(fr, x, y, face = 1, alpha = 1, sx = 1, sy = 1) {
    if (!fr) return;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(x, y);
    if (face !== 1 || sx !== 1 || sy !== 1) ctx.scale(face * sx, sy);
    ctx.drawImage(fr.c, -fr.ax / k, -fr.ay / k, fr.c.width / k, fr.c.height / k);
    ctx.restore();
  }
  function glow(img, x, y, size, alpha) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    ctx.drawImage(img, x - size / 2, y - size / 2, size, size);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawBackdrop(i, alpha) {
    const H = canvas.height;
    ctx.globalAlpha = alpha;
    drawTiledStrip(bgCache.sky[i], S.camX * 0.06 * k, 0);
    const midStrip = bgCache.mid[i];
    if (midStrip) drawTiledStrip(midStrip, S.camX * 0.28 * k, H - midStrip.h + H * 0.02);
    ctx.fillStyle = grad.haze[i];
    ctx.fillRect(0, 0, canvas.width, H);
    ctx.globalAlpha = 1;
  }
  function biomeWeight(i) {
    const e = easeInOutSine(S.biomeT);
    return i === biome ? e + (i === S.biomePrev ? 1 - e : 0) : i === S.biomePrev ? 1 - e : 0;
  }

  function render() {
    const h = S.hero;
    const W = canvas.width, H = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#060608';
    ctx.fillRect(0, 0, W, H);
    const e = easeInOutSine(S.biomeT);
    if (e < 1 && S.biomePrev !== biome) drawBackdrop(S.biomePrev, 1);
    drawBackdrop(biome, S.biomePrev !== biome ? e : 1);

    const sx = S.shake > 0 ? (Math.random() - 0.5) * 14 * S.shake * k : 0;
    const sy = S.shake > 0 ? (Math.random() - 0.5) * 14 * S.shake * k : 0;
    ctx.setTransform(k, 0, 0, k, -S.camX * k + sx, sy);
    const x0 = S.camX - 80, x1 = S.camX + viewW + 80;
    const vis = (x, pad = 0) => x > x0 - pad && x < x1 + pad;

    for (const p of S.roofs) if (p.x < x1 && p.x + p.w > x0) drawRooftop(p, x0, x1);
    for (const d of S.decor) if (vis(d.x, 80)) drawDecor(d);
    for (const c of S.cats) if (c.x < x1 && c.x + c.w > x0) drawCatwalk(c);
    for (const c of S.crates) if (vis(c.cx, 60)) drawFrame(spr.props[3], c.cx, c.bottom + 3);
    for (const pd of S.pads) if (vis(pd.x, 60)) drawPad(pd);

    // Bananas
    for (const c of S.coins) {
      if (c.taken || !vis(c.x)) continue;
      const cy = c.y + Math.sin(S.t * 3 + c.phase) * 5;
      glow(spr.glowY, c.x, cy, 120, 0.5 + 0.2 * Math.sin(S.t * 5 + c.phase));
      ctx.save(); ctx.translate(c.x, cy); ctx.rotate(Math.sin(S.t * 2 + c.phase) * 0.18);
      drawFrame(spr.coin[0], 0, 0);
      ctx.restore();
    }
    // Overclock orbs
    for (const o of S.orbs) {
      if (o.taken || !vis(o.x)) continue;
      const oy = o.y + Math.sin(S.t * 2.6 + o.phase) * 6;
      glow(spr.glowC, o.x, oy, 150, 0.55 + 0.25 * Math.sin(S.t * 6));
      drawFrame(spr.orb[Math.floor(S.t * 8 + o.phase) % 3], o.x, oy);
    }

    if (S.boss) drawBoss(S.boss);

    // Drones
    for (const d of S.drones) {
      if (!vis(d.x, 80)) continue;
      ctx.save();
      ctx.globalAlpha = d.alive ? 1 : Math.max(0, 1 - d.dead / 1.0);
      if (d.alive) {
        const p = surfaceUnder(d.x, d.y);
        if (p) {
          ctx.fillStyle = 'rgba(255,59,48,0.14)';
          const sweep = Math.sin(S.t * 3 + d.phase) * 16;
          ctx.beginPath(); ctx.moveTo(d.x - 10, d.y + 8); ctx.lineTo(d.x + 10, d.y + 8);
          ctx.lineTo(d.x + 34 + sweep, p.top); ctx.lineTo(d.x - 34 + sweep, p.top); ctx.closePath(); ctx.fill();
        }
      }
      ctx.translate(d.x, d.y); ctx.rotate(d.rot);
      drawFrame(spr.drone[0], 0, 0);
      if (d.alive) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.55 + 0.35 * Math.sin(S.t * 10 + d.phase);
        ctx.drawImage(spr.glowR, -DRONE_W * 0.38 - 18, -18, 36, 36);
      }
      ctx.restore();
    }

    // Walker mechs
    for (const m of S.mechs) {
      if (!m.alive || !vis(m.x, 80)) continue;
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      ctx.beginPath(); ctx.ellipse(m.x, m.top - 1, 34, 5, 0, 0, Math.PI * 2); ctx.fill();
      drawFrame(spr.mech[Math.floor(m.phase * 8) % 4], m.x, m.top + 3, m.dir < 0 ? 1 : -1);
    }

    // Hero shadow
    const under = surfaceUnder(h.x, h.y);
    if (under) {
      const lift = clamp((under.top - h.y) / 220, 0, 1);
      ctx.fillStyle = `rgba(0,0,0,${0.45 * (1 - lift)})`;
      ctx.beginPath(); ctx.ellipse(h.x, under.top - 1, 26 * (1 - lift * 0.5), 5, 0, 0, Math.PI * 2); ctx.fill();
    }

    // Dash afterimages (cyan-tinted NB 3 dash frames), double-jump trail, then the courier.
    if (h.ghosts.length) {
      ctx.globalCompositeOperation = 'lighter';
      for (const gh of h.ghosts) drawFrame(spr.dashTint[gh.frame], gh.x, gh.y, gh.face, 0.5 * (1 - gh.t / 0.26));
      ctx.globalCompositeOperation = 'source-over';
    }
    if (h.sheet === 'jump' && h.jumps === 2) {
      for (let i = 2; i < h.trail.length; i += 2) drawHero(h.trail[i].x, h.trail[i].y, 0.16 * (1 - i / 6));
    }
    const blink = h.hurt > 0 && Math.floor(h.hurt * 16) % 2 === 0;
    if (!blink) drawHero(h.x, h.y, 1);
    if (h.action === 'attack' && h.frame >= 1 && h.frame <= 2) glow(spr.glowC, h.x + h.face * 70, h.y - 62, 190, 0.35);
    if (S.power > 0) drawShield(h);

    // Plasma bolts
    for (const b of S.bolts) {
      const col = b.reflected ? '92,225,230' : '255,79,216';
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = `rgba(${col},0.5)`;
      ctx.lineWidth = 10; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(b.x - b.vx * 0.07, b.y - b.vy * 0.07); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.drawImage(b.reflected ? spr.glowC : spr.glowM, b.x - 40, b.y - 40, 80, 80);
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath(); ctx.arc(b.x, b.y, 6, 0, Math.PI * 2); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }

    // NB 3 explosion VFX (4 frames)
    for (const bm of S.booms) {
      const f = Math.min(3, Math.floor(bm.t * 15));
      if (f < 2) glow(spr.glowM, bm.x, bm.y, 260 * bm.size, 0.6 - f * 0.25);
      ctx.save(); ctx.translate(bm.x, bm.y); ctx.rotate(bm.rot);
      drawFrame(spr.boom[f], 0, 0, 1, 1, bm.size, bm.size);
      ctx.restore();
    }

    // Particles
    ctx.globalCompositeOperation = 'lighter';
    for (const p of S.particles) {
      const a = 1 - p.life / p.max;
      if (p.kind === 'ring') {
        ctx.globalAlpha = a; ctx.strokeStyle = p.color; ctx.lineWidth = 3 * a + 0.5;
        ctx.beginPath(); ctx.arc(p.x, p.y, 10 + (p.life / p.max) * p.size, 0, Math.PI * 2); ctx.stroke();
      } else if (p.kind === 'dust') {
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = a * 0.5; ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(0.5, p.size * (1.5 - a * 0.5)), 0, Math.PI * 2); ctx.fill();
        ctx.globalCompositeOperation = 'lighter';
      } else {
        ctx.globalAlpha = a; ctx.fillStyle = p.color;
        const s = p.size * a + 1;
        ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
      }
    }
    ctx.globalCompositeOperation = 'source-over';

    // Floating score text
    ctx.textAlign = 'center';
    ctx.font = '700 20px "JetBrains Mono", monospace';
    for (const t of S.texts) {
      ctx.globalAlpha = 1 - t.life / t.max;
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillText(t.txt, t.x + 1.5, t.y + 1.5);
      ctx.fillStyle = t.color; ctx.fillText(t.txt, t.x, t.y);
    }
    ctx.globalAlpha = 1;

    if (showBoxes) drawHitboxes(x0, x1);

    // Near-lens foreground (Neo-Tokyo cables + railings) and per-biome weather.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const fgA = biomeWeight(0);
    if (fgA > 0.01 && bgCache.fg1) { ctx.globalAlpha = fgA; drawTiledStrip(bgCache.fg1, S.camX * 1.45 * k, 0); ctx.globalAlpha = 1; }
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawWeather();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (S.flash > 0) { ctx.fillStyle = `rgba(${S.flashRGB},${S.flash * 0.35})`; ctx.fillRect(0, 0, W, H); }
    if (e < 1 && S.biomePrev !== biome) { ctx.fillStyle = `rgba(245,245,240,${(1 - e) * 0.22 * Math.sin(e * Math.PI)})`; ctx.fillRect(0, 0, W, H); }
    if (paused) {
      ctx.fillStyle = 'rgba(6,6,8,0.55)'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#F5F5F0'; ctx.textAlign = 'center';
      ctx.font = `700 ${Math.round(42 * k)}px "Space Grotesk", sans-serif`;
      ctx.fillText('PAUSED', (W - (inspectorOpen ? inspectorUnits() * k : 0)) / 2, H / 2);
    }
  }

  function heroFrame(sheet, frame) { return sheet === 'jump' ? spr.jump[0] : spr[sheet]?.[frame]; }
  function drawHero(x, y, alpha) {
    const h = S.hero, sq = h.squash;
    drawFrame(heroFrame(h.sheet, h.frame), x, y, h.face, alpha, 1 + 0.08 * sq, 1 - 0.12 * sq);
  }

  function drawShield(h) {
    const fading = S.power < 2 && Math.floor(S.power * 8) % 2 === 0;
    const cx = h.x, cy = h.y - 50, a = fading ? 0.35 : 0.85;
    glow(spr.glowC, cx, cy, 190, 0.38 * a);
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = `rgba(92,225,230,${0.75 * a})`;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([16, 9]);
    ctx.lineDashOffset = -S.t * 60;
    ctx.beginPath(); ctx.ellipse(cx, cy, 58, 68, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = `rgba(239,254,75,${0.35 * a})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.ellipse(cx, cy, 64, 74, S.t * 0.8, 0.2, 2.2); ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawBoss(B) {
    const fr = spr.boss[B.frame];
    const dying = B.state === 'dying';
    const alpha = dying ? Math.max(0, 1 - Math.max(0, B.t - 1.2) / 0.6) : 1;
    const roof = surfaceUnder(B.x, B.y);
    if (roof && !dying) {
      const lift = clamp((roof.top - B.y) / 360, 0, 1);
      ctx.fillStyle = `rgba(0,0,0,${0.32 * (1 - lift * 0.6)})`;
      ctx.beginPath(); ctx.ellipse(B.x, roof.top - 1, 92 * (1 - lift * 0.4), 8, 0, 0, Math.PI * 2); ctx.fill();
    }
    glow(spr.glowM, B.x + 10, B.y + 90, 160, 0.35 + 0.15 * Math.sin(S.t * 20));
    if (B.state === 'charge') {
      const ox = B.x - 74, oy = B.y + 16, p = clamp(B.t / 0.8, 0, 1);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = `rgba(255,79,216,${0.25 + 0.55 * p * (0.6 + 0.4 * Math.sin(S.t * 30))})`;
      ctx.lineWidth = 2; ctx.setLineDash([10, 8]); ctx.lineDashOffset = -S.t * 120;
      ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(B.aimX, B.aimY); ctx.stroke();
      ctx.restore();
      glow(spr.glowM, ox, oy, 60 + 120 * p, 0.9);
    }
    ctx.save();
    ctx.translate(B.x, B.y);
    ctx.rotate(dying ? B.t * 0.35 : Math.sin(S.t * 1.3) * 0.035);
    drawFrame(fr, 0, 0, 1, alpha);
    if (B.flash > 0) { ctx.globalCompositeOperation = 'lighter'; drawFrame(spr.bossFlash[B.frame], 0, 0, 1, B.flash * 0.8); }
    ctx.restore();
  }

  function drawRooftop(p, x0, x1) {
    const B = GAME_BIOMES[biome], top = p.top, neon = B.neon[p.hue];
    ctx.fillStyle = grad.body[biome];
    ctx.fillRect(p.x, top, p.w, VIEW_H - top + 40);
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fillRect(p.x, top, 2, VIEW_H - top + 40);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(p.x + p.w - 3, top, 3, VIEW_H - top + 40);
    if (biome === 2) {
      ctx.fillStyle = 'rgba(155,232,255,0.06)';
      for (let y = top + 52; y < VIEW_H; y += 48) ctx.fillRect(p.x, y, p.w, 1.5);
    }

    // Windows (deterministic per rooftop, culled to the view)
    const c0 = Math.max(0, Math.floor((x0 - p.x - 22) / 34)), c1 = Math.min(Math.floor((p.w - 40) / 34), Math.ceil((x1 - p.x) / 34));
    for (let row = 0; row < 5; row++) {
      const wy = top + 30 + row * 30;
      if (wy > VIEW_H) break;
      for (let col = c0; col <= c1; col++) {
        const r = hash3(p.seed, col, row);
        if (r < 0.58) continue;
        const flick = r > 0.97 ? 0.4 + 0.6 * (Math.sin(S.t * 9 + col) > 0) : 1;
        ctx.globalAlpha = (0.2 + (r - 0.58) * 1.1) * flick;
        ctx.fillStyle = r > 0.9 ? B.win[1] : B.win[0];
        ctx.fillRect(p.x + 22 + col * 34, wy, 16, 11);
      }
    }
    ctx.globalAlpha = 1;

    // Procedural rooftop clutter
    const props = 1 + (p.seed % 3);
    for (let i = 0; i < props; i++) {
      const px = p.x + 60 + hash3(p.seed, i, 7) * (p.w - 160);
      if (px < x0 - 60 || px > x1) continue;
      const kind = (p.seed + i) % 3;
      ctx.fillStyle = '#17181f';
      if (kind === 0) { ctx.fillRect(px, top - 26, 46, 26); ctx.fillStyle = '#22242c'; ctx.fillRect(px + 6, top - 20, 34, 3); ctx.fillRect(px + 6, top - 13, 34, 3); }
      else if (kind === 1) { ctx.fillRect(px + 20, top - 70, 3, 70); ctx.fillStyle = neon; ctx.globalAlpha = 0.5 + 0.5 * Math.sin(S.t * 4 + i); ctx.fillRect(px + 18, top - 74, 7, 5); ctx.globalAlpha = 1; }
      else ctx.fillRect(px, top - 16, 70, 16);
    }

    // Lip + neon edge
    ctx.fillStyle = B.lip;
    ctx.fillRect(p.x - 6, top - 7, p.w + 12, 9);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.16; ctx.fillStyle = neon;
    ctx.fillRect(p.x - 6, top - 13, p.w + 12, 8);
    ctx.globalAlpha = 0.95;
    ctx.fillRect(p.x - 6, top - 7, p.w + 12, 2);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawDecor(d) {
    const fr = spr.props[d.kind];
    drawFrame(fr, d.x, d.top + 3, 1, 0.94);
    if (d.kind === 1) glow(spr.glowY, d.x + fr.left + fr.w * 0.8, d.top + fr.top + fr.h * 0.07, 120, 0.4 + 0.12 * Math.sin(S.t * 3 + d.phase));
    else glow(spr.glowC, d.x, d.top - fr.h * 0.55, 150, 0.16);
  }

  function drawCatwalk(c) {
    const fr = spr.platform[0];
    for (let i = 0; i < 4; i++) {
      const tx = c.x + c.w * (0.14 + i * 0.24);
      glow(spr.glowC, tx, c.top + fr.h * 0.9, 46 + 10 * Math.sin(S.t * 18 + i + c.phase), 0.55);
    }
    drawFrame(fr, c.x, c.top - 3, 1, 1, c.w / fr.w, 1);
  }

  function drawPad(pd) {
    const fr = spr.props[2], sq = pd.squash;
    const pulse = 0.35 + 0.25 * Math.sin(S.t * 6 + pd.x);
    glow(spr.glowL, pd.x, pd.top - 6, 140 + 80 * sq, pulse + sq * 0.5);
    drawFrame(fr, pd.x, pd.top + 3, 1, 1, 1 + 0.16 * sq, 1 - 0.38 * sq);
    // Upward chevrons hint the boost.
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = '#B6FF3B';
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 3; i++) {
      const ph = (S.t * 1.6 + i / 3) % 1, y = pd.top - 24 - ph * 54;
      ctx.globalAlpha = (1 - ph) * 0.7;
      ctx.beginPath(); ctx.moveTo(pd.x - 13, y + 7); ctx.lineTo(pd.x, y); ctx.lineTo(pd.x + 13, y + 7); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawWeather() {
    const kind = GAME_BIOMES[biome].weather;
    const a = biomeWeight(biome);
    if (kind === 'rain') {
      ctx.strokeStyle = 'rgba(160,220,255,0.38)';
      ctx.lineWidth = 1.3;
      ctx.globalAlpha = a;
      ctx.beginPath();
      for (const w of S.weather) { ctx.moveTo(w.x, w.y); ctx.lineTo(w.x + w.len * 0.3, w.y - w.len); }
      ctx.stroke();
    } else if (kind === 'sakura') {
      for (const w of S.weather) {
        ctx.globalAlpha = a * 0.85;
        ctx.fillStyle = w.c;
        ctx.save(); ctx.translate(w.x, w.y); ctx.rotate(w.rot);
        ctx.beginPath(); ctx.ellipse(0, 0, w.s, w.s * 0.55, 0, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    } else {
      ctx.globalCompositeOperation = 'lighter';
      for (const w of S.weather) {
        ctx.globalAlpha = a * w.z * 0.7;
        ctx.fillStyle = w.c;
        ctx.fillRect(w.x, w.y, w.len, 1.4);
        ctx.fillRect(w.x - 1, w.y - 0.6, 2.6, 2.6);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.globalAlpha = 1;
  }

  function drawHitboxes(x0, x1) {
    const h = S.hero;
    const vis = (x) => x > x0 && x < x1;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = h.inv > 0 ? 'rgba(92,225,230,0.5)' : '#5CE1E6';
    ctx.strokeRect(h.x - HERO_HW, h.y - HERO_BOX_H, HERO_HW * 2, HERO_BOX_H);
    if (h.action === 'attack') {
      const sx0 = h.face > 0 ? h.x - 12 : h.x - SLASH_REACH;
      ctx.fillStyle = 'rgba(92,225,230,0.12)';
      ctx.fillRect(sx0, h.y - 132, SLASH_REACH + 12, 140);
      ctx.strokeRect(sx0, h.y - 132, SLASH_REACH + 12, 140);
    }
    ctx.strokeStyle = '#EFFE4B';
    for (const c of S.coins) if (!c.taken && vis(c.x)) { ctx.beginPath(); ctx.arc(c.x, c.y + Math.sin(S.t * 3 + c.phase) * 5, 20, 0, Math.PI * 2); ctx.stroke(); }
    ctx.strokeStyle = '#FF3B30';
    for (const d of S.drones) if (d.alive && vis(d.x)) ctx.strokeRect(d.x - DRONE_W / 2 + 8, d.y - 18, DRONE_W - 16, 36);
    for (const m of S.mechs) if (m.alive && vis(m.x)) ctx.strokeRect(m.x - 34, m.top - 104, 68, 104);
    for (const b of S.bolts) { ctx.beginPath(); ctx.arc(b.x, b.y, 16, 0, Math.PI * 2); ctx.stroke(); }
    if (S.boss) { ctx.strokeStyle = '#FF4FD8'; ctx.strokeRect(S.boss.x - 92, S.boss.y - 100, 184, 200); }
    ctx.strokeStyle = '#B6FF3B';
    for (const pd of S.pads) if (vis(pd.x)) ctx.strokeRect(pd.x - 44, pd.top - 14, 88, 14);
    ctx.strokeStyle = '#5CE1E6';
    for (const o of S.orbs) if (!o.taken && vis(o.x)) { ctx.beginPath(); ctx.arc(o.x, o.y, 28, 0, Math.PI * 2); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    for (const p of S.roofs) if (p.x < x1 && p.x + p.w > x0) ctx.strokeRect(p.x, p.top, p.w, 6);
    for (const c of S.cats) if (c.x < x1 && c.x + c.w > x0) ctx.strokeRect(c.x, c.top, c.w, 6);
    ctx.strokeStyle = '#FFB020';
    for (const c of S.crates) if (vis(c.cx)) ctx.strokeRect(c.x, c.top, c.w, c.bottom - c.top);
    ctx.setLineDash([]);
  }

  // ── HUD ──────────────────────────────────────────────────────────────────
  function setText(key, el, v) { if (hudCache[key] !== v) { hudCache[key] = v; el.textContent = v; } }
  function setStyle(key, el, prop, v) { if (hudCache[key] !== v) { hudCache[key] = v; el.style[prop] = v; } }
  function updateHUD() {
    setText('score', hud.score, String(S.score).padStart(6, '0'));
    setText('combo', hud.combo, `×${S.combo}`);
    setText('dist', hud.dist, `${fmtInt(Math.max(0, S.hero.x) * M_PER_UNIT)} m`);
    setText('speed', hud.speed, `${Math.round(Math.abs(S.hero.vx) * 0.18)} km/h`);
    setText('kills', hud.kills, fmtInt(S.kills));
    setText('best', hud.best, fmtInt(best));
    setStyle('bar', hud.bar, 'width', `${((S.comboT / 2) * 100).toFixed(1)}%`);
    const pw = S.power > 0;
    if (hudCache.pwOn !== pw) { hudCache.pwOn = pw; hud.power.dataset.on = String(pw); }
    if (pw) {
      setText('pwt', hud.powerT, `${S.power.toFixed(1)}s`);
      setStyle('pwb', hud.powerBar, 'width', `${((S.power / POWER_T) * 100).toFixed(1)}%`);
    }
    const B = S.boss;
    if (hudCache.bossOn !== !!B) { hudCache.bossOn = !!B; ui.bossbar.dataset.on = String(!!B); }
    if (B) {
      setText('bhp', ui.bossHp, `${B.hp} / ${BOSS_HP}`);
      setStyle('bfill', ui.bossFill, 'width', `${((B.hp / BOSS_HP) * 100).toFixed(1)}%`);
      setStyle('blag', ui.bossLag, 'width', `${(B.lag * 100).toFixed(1)}%`);
    }
  }

  // ── Inspector: every raw NB 3 sheet, live frame tracking, atlas export ────
  function frameName(key, i) {
    const def = GAME_SHEET[key];
    return def.names ? `${def.anim}_${def.names[i]}` : `${def.anim}_${i}`;
  }

  function buildInspector() {
    ui.pills.innerHTML = '';
    const follow = document.createElement('button');
    follow.className = 'insp-pill insp-pill--live';
    follow.type = 'button';
    follow.setAttribute('aria-pressed', 'true');
    follow.innerHTML = '<i></i>Follow hero';
    follow.addEventListener('click', () => setFollow(!insp.follow));
    ui.pills.append(follow);
    insp.followEl = follow;
    for (const def of GAME_SHEETS) {
      const b = document.createElement('button');
      b.className = 'insp-pill';
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', 'false');
      b.textContent = def.label;
      b.addEventListener('click', () => selectSheet(def.key, true));
      ui.pills.append(b);
      insp.pillEls[def.key] = b;
    }

    ui.sprites.innerHTML = '';
    for (const [key, label] of [['jump', 'HERO JUMP'], ['coin', 'BANANA COIN'], ['drone', 'PATROL DRONE']]) {
      const t = meta[key][0];
      const cell = document.createElement('div');
      cell.className = 'sprite';
      const img = new Image();
      img.alt = '';
      const s = 200 / Math.max(t.w, t.h);
      img.src = resample(A[key].img, t.x, t.y, t.w, t.h, t.w * s, t.h * s).toDataURL();
      const tag = document.createElement('span');
      tag.textContent = label;
      const em = document.createElement('em');
      cell.append(img, tag, em);
      ui.sprites.append(cell);
      insp.spriteEls[key] = { cell, em };
    }
    insp.ctx = ui.sheet.getContext('2d');
    buildAtlas();
    selectSheet('run');
  }

  function setFollow(on) {
    insp.follow = on;
    insp.followEl?.setAttribute('aria-pressed', String(on));
    if (on) insp.followUntil = 0;
  }

  function sheetThumbs(key) {
    if (!insp.thumbs[key]) {
      const img = A[key].img;
      insp.thumbs[key] = meta[key].map((t) => { const s = 180 / Math.max(t.w, t.h); return resample(img, t.x, t.y, t.w, t.h, t.w * s, t.h * s).toDataURL(); });
    }
    return insp.thumbs[key];
  }

  function selectSheet(key, user = false) {
    if (user) setFollow(false);
    if (insp.sheet === key) return;
    insp.sheet = key;
    insp.lastFrame = -2;
    const def = GAME_SHEET[key], a = A[key];
    for (const [k2, el] of Object.entries(insp.pillEls)) el.setAttribute('aria-checked', String(k2 === key));
    ui.sheetName.textContent = a.name;
    ui.sheetMeta.textContent = `${a.w}×${a.h} · ${def.n} frame${def.n > 1 ? 's' : ''} · RGBA`;
    ui.frames.style.setProperty('--n', String(def.n === 1 ? 1 : 4));
    ui.frames.dataset.single = String(def.n === 1);
    ui.frames.innerHTML = '';
    insp.frameEls = sheetThumbs(key).map((src, i) => {
      const cell = document.createElement('div');
      cell.className = 'frame';
      const img = new Image();
      img.alt = '';
      img.src = src;
      const tag = document.createElement('span');
      tag.textContent = def.tags ? def.tags[i] : `F${i}`;
      cell.append(img, tag);
      ui.frames.append(cell);
      return cell;
    });
    sizeInspector();
    scrollJSON(key);
  }

  function scrollJSON(key) {
    if (!atlas) return;
    const idx = atlas.text.indexOf(`"${frameName(key, 0)}": {`);
    if (idx < 0) return;
    const line = atlas.text.slice(0, idx).split('\n').length - 1;
    const lh = parseFloat(getComputedStyle(ui.json).lineHeight) || 16;
    ui.json.scrollTo({ top: Math.max(0, (line - 1) * lh), behavior: 'smooth' });
  }

  function buildAtlas() {
    const entries = [];
    for (const def of GAME_SHEETS) {
      meta[def.key].forEach((t, i) => entries.push({ name: frameName(def.key, i), src: def.key, rect: t, source: t.cell }));
    }
    for (const [key, name] of [['jump', 'hero_jump'], ['coin', 'banana_coin'], ['drone', 'drone_enemy']]) {
      entries.push({ name, src: key, rect: meta[key][0], source: { x: 0, w: A[key].w, h: A[key].h } });
    }
    // Shelf packing, 4 px padding, max 4096 wide.
    const PAD = 4, MAXW = 4096;
    let x = PAD, y = PAD, shelf = 0, width = 0;
    for (const e of entries) {
      if (x + e.rect.w + PAD > MAXW) { x = PAD; y += shelf + PAD; shelf = 0; }
      e.at = { x, y };
      x += e.rect.w + PAD;
      shelf = Math.max(shelf, e.rect.h);
      width = Math.max(width, x);
    }
    const height = y + shelf + PAD;
    const frames = {};
    for (const e of entries) {
      frames[e.name] = {
        frame: { x: e.at.x, y: e.at.y, w: e.rect.w, h: e.rect.h },
        trimmed: true,
        spriteSourceSize: { x: e.rect.x - e.source.x, y: e.rect.y, w: e.rect.w, h: e.rect.h },
        sourceSize: { w: e.source.w, h: e.source.h },
      };
    }
    const animations = {}, fps = {};
    for (const def of GAME_SHEETS) {
      animations[def.anim] = meta[def.key].map((_, i) => frameName(def.key, i));
      fps[def.anim] = def.fps;
    }
    animations.hero_jump = ['hero_jump'];
    const json = {
      meta: {
        app: 'Banana Studio', model: 'gemini-nano-banana-3', background: 'TRANSPARENT',
        image: 'nb3_sprite_atlas.png', format: 'RGBA8888', size: { w: width, h: height }, scale: 1,
        sheets: GAME_SHEETS.length + 3,
      },
      animations, fps, frames,
    };
    atlas = { entries, width, height, json, text: JSON.stringify(json, null, 2) };
    ui.atlasMeta.textContent = `${entries.length} frames · ${width}×${height}`;
    ui.json.innerHTML = highlightJSON(atlas.text);
  }

  function highlightJSON(str) {
    const esc = str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return esc.replace(/("(?:\\.|[^"\\])*")(\s*:)?|\b(-?\d+(?:\.\d+)?)\b|\b(true|false|null)\b/g, (m, s, colon, num, lit) => {
      if (s) return colon ? `<span class="k">${s}</span>${colon}` : `<span class="s">${s}</span>`;
      return `<span class="n">${num ?? lit}</span>`;
    });
  }

  function sizeInspector() {
    const c = ui.sheet;
    const r = c.getBoundingClientRect();
    if (!r.width || !A || !insp.sheet) return;
    const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; insp.cache.clear(); }
    const a = A[insp.sheet];
    let small = insp.cache.get(insp.sheet);
    if (!small) {
      const s = Math.min(W / a.w, H / a.h) * 0.96;
      small = resample(a.img, 0, 0, a.w, a.h, a.w * s, a.h * s);
      insp.cache.set(insp.sheet, small);
    }
    insp.small = small;
    insp.s = small.width / a.w;
    insp.ox = Math.round((W - small.width) / 2);
    insp.oy = Math.round((H - small.height) / 2);
  }

  /** Which frame of a sheet is on screen right now (live), or a preview cycle. */
  function activeFrame(key) {
    const def = GAME_SHEET[key], h = S.hero;
    const preview = { f: Math.floor(S.t * def.fps) % def.n, live: false };
    const onScreen = (x) => x > S.camX - 40 && x < S.camX + playWidth() + 40;
    if (HERO_SHEETS.has(key)) return h.sheet === key ? { f: h.frame, live: true } : preview;
    if (key === 'mech') { const m = S.mechs.find((mm) => mm.alive && onScreen(mm.x)); return m ? { f: Math.floor(m.phase * 8) % 4, live: true } : preview; }
    if (key === 'boss') return S.boss ? { f: S.boss.frame, live: true } : preview;
    if (key === 'boom') { const bm = S.booms[S.booms.length - 1]; return bm ? { f: Math.min(3, Math.floor(bm.t * 15)), live: true } : preview; }
    if (key === 'props') {
      if (S.lastPropT > 0) return { f: S.lastProp, live: true };
      const d = S.decor.find((dd) => onScreen(dd.x));
      return d ? { f: d.kind, live: true } : preview;
    }
    if (key === 'orb') return { f: Math.floor(S.t * 8) % 3, live: S.power > 0 || S.orbs.some((o) => onScreen(o.x)) };
    if (key === 'platform') return { f: 0, live: S.cats.some((c) => c.x < S.camX + playWidth() && c.x + c.w > S.camX) };
    return preview;
  }

  function followHero() {
    if (!insp.follow) return;
    const h = S.hero;
    if (h.action) { insp.followUntil = S.t + 0.9; selectSheet(h.sheet); return; }
    if (S.t < insp.followUntil || h.sheet === 'jump') return;
    selectSheet(h.sheet === 'idle' ? 'idle' : 'run');
  }

  function renderInspector(now = performance.now()) {
    const g = insp.ctx;
    if (!inspectorOpen || !g || !insp.small) return;
    if (now - lastInspDraw < 64) return;
    lastInspDraw = now;
    followHero();
    const key = insp.sheet, frames = meta[key], def = GAME_SHEET[key];
    const c = ui.sheet, W = c.width, H = c.height, s = insp.s, ox = insp.ox, oy = insp.oy, d = dpr;
    g.clearRect(0, 0, W, H);
    g.drawImage(insp.small, ox, oy);
    g.lineWidth = 1 * d;
    g.setLineDash([3 * d, 4 * d]);
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    for (let i = 1; i < frames.length; i++) {
      const xm = ox + Math.round(((frames[i - 1].x + frames[i - 1].w + frames[i].x) / 2) * s) + 0.5;
      g.beginPath(); g.moveTo(xm, oy); g.lineTo(xm, oy + insp.small.height); g.stroke();
    }
    g.strokeStyle = 'rgba(92,225,230,0.3)';
    for (const t of frames) g.strokeRect(ox + t.x * s, oy + t.y * s, t.w * s, t.h * s);

    const { f, live } = activeFrame(key);
    const t = frames[f];
    if (t) {
      const bx = ox + t.x * s, by = oy + t.y * s, bw = t.w * s, bh = t.h * s;
      g.setLineDash([6 * d, 4 * d]);
      g.lineDashOffset = -S.t * 40 * d;
      g.lineWidth = 2 * d;
      g.strokeStyle = live ? '#5CE1E6' : 'rgba(92,225,230,0.55)';
      g.fillStyle = live ? 'rgba(92,225,230,0.12)' : 'rgba(92,225,230,0.05)';
      g.fillRect(bx, by, bw, bh);
      g.strokeRect(bx, by, bw, bh);
      g.setLineDash([]);
      g.font = `700 ${10 * d}px "JetBrains Mono", monospace`;
      const label = `${def.tags ? def.tags[f] : `F${f}`} · ${live ? 'LIVE' : 'PREVIEW'}`;
      const tw = g.measureText(label).width;
      const lx = clamp(bx, 0, W - tw - 8 * d), ly = Math.max(0, by - 15 * d);
      g.fillStyle = live ? '#5CE1E6' : 'rgba(92,225,230,0.6)';
      g.fillRect(lx, ly, tw + 8 * d, 15 * d);
      g.fillStyle = '#060608';
      g.fillText(label, lx + 4 * d, ly + 11 * d);
    }
    const fKey = live ? f : -1;
    if (fKey !== insp.lastFrame) {
      insp.frameEls.forEach((el, i) => el.classList.toggle('is-on', i === fKey));
      insp.lastFrame = fKey;
    }
    const se = insp.spriteEls;
    if (se.jump) {
      se.jump.cell.classList.toggle('is-on', S.hero.sheet === 'jump');
      insp.coinFlash = Math.max(0, insp.coinFlash - 1 / 60);
      se.coin.cell.classList.toggle('is-on', insp.coinFlash > 0);
      se.coin.em.textContent = `×${S.coins_n}`;
      se.drone.em.textContent = `${S.kills} down`;
      se.drone.cell.classList.toggle('is-on', S.drones.some((dd) => dd.alive && dd.x > S.camX && dd.x < S.camX + viewW));
    }
  }

  async function exportSheet() {
    if (!atlas) return;
    const c = makeCanvas(atlas.width, atlas.height);
    const g = c.getContext('2d');
    for (const e of atlas.entries) g.drawImage(A[e.src].img, e.rect.x, e.rect.y, e.rect.w, e.rect.h, e.at.x, e.at.y, e.rect.w, e.rect.h);
    c.toBlob((blob) => {
      if (!blob) { toast('Export failed', 'warn'); return; }
      downloadBlob(blob, 'nb3_sprite_atlas.png');
      toast(`Exported nb3_sprite_atlas.png · ${atlas.entries.length} frames · ${atlas.width}×${atlas.height}`);
    }, 'image/png');
  }

  // ── Sizing & prescaling ──────────────────────────────────────────────────
  /** Resamples each trimmed frame at `upp` world units per source px; anchors in canvas px. */
  function prescale(key, upp, anchor) {
    const img = A[key].img, s = upp * k;
    return meta[key].map((f) => {
      const [axs, ays] = anchor(f);
      return {
        c: resample(img, f.x, f.y, f.w, f.h, f.w * s, f.h * s),
        ax: (axs - f.x) * s, ay: (ays - f.y) * s,
        w: f.w * upp, h: f.h * upp, left: (f.x - axs) * upp, top: (f.y - ays) * upp,
      };
    });
  }
  const medianBody = (frames) => {
    const v = frames.map((f) => Math.sqrt(f.yArea)).filter((x) => x > 0).sort((a, b) => a - b);
    return v.length ? v[Math.floor(v.length / 2)] : 0;
  };

  function prescaleAll() {
    // Hero: every sheet is anchored on the hoodie centroid + feet and scaled by hoodie area,
    // so run, idle, slash, dash and jump frames line up as one character.
    const heroAnchor = (f) => [f.yx ?? f.cx, f.y + f.h];
    const run = meta.run;
    const uppRun = HERO_H / (Math.max(...run.map((f) => f.y + f.h)) - Math.min(...run.map((f) => f.y)));
    const bodyRun = medianBody(run);
    const heroUpp = (frames) => { const b = medianBody(frames); return b > 0 && bodyRun > 0 ? uppRun * clamp(bodyRun / b, 0.25, 4) : uppRun; };
    spr.run = prescale('run', uppRun, heroAnchor);
    for (const key of ['idle', 'attack', 'dash', 'jump']) spr[key] = prescale(key, heroUpp(meta[key]), heroAnchor);
    spr.dashTint = spr.dash.map((fr) => ({ ...fr, c: tintCanvas(fr.c, 'rgba(92,225,230,0.92)') }));

    const maxH = (fs) => Math.max(...fs.map((f) => f.h));
    spr.mech = prescale('mech', MECH_H / maxH(meta.mech), (f) => [f.cx, f.y + f.h]);
    spr.boss = prescale('boss', BOSS_H / maxH(meta.boss), (f) => [f.cx, f.cy]);
    spr.bossFlash = spr.boss.map((fr) => ({ ...fr, c: tintCanvas(fr.c, 'rgba(255,190,245,0.9)') }));
    spr.boom = prescale('boom', BOOM_BASE / maxH(meta.boom), (f) => [f.cx, f.cy]);
    spr.orb = prescale('orb', ORB_H / maxH(meta.orb), (f) => [f.cx, f.cy]);
    spr.platform = prescale('platform', CATWALK_W / meta.platform[0].w, (f) => [f.x, f.y]);
    spr.props = meta.props.map((f, i) => {
      const sz = PROP_SIZE[i];
      const upp = sz.h ? sz.h / f.h : sz.w / f.w;
      const s = upp * k, axs = f.cx, ays = f.y + f.h;
      return {
        c: resample(A.props.img, f.x, f.y, f.w, f.h, f.w * s, f.h * s), ax: (axs - f.x) * s, ay: (ays - f.y) * s,
        w: f.w * upp, h: f.h * upp, left: (f.x - axs) * upp, top: (f.y - ays) * upp,
      };
    });
    spr.coin = prescale('coin', COIN_W / meta.coin[0].w, (f) => [f.x + f.w / 2, f.y + f.h / 2]);
    spr.drone = prescale('drone', DRONE_W / meta.drone[0].w, (f) => [f.x + f.w / 2, f.y + f.h / 2]);
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height || !A) return;
    // Full native Retina sharpness; speed comes from pre-baked 1:1 bg strips + no backdrop-filter blur
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(320, Math.round(r.width * dpr));
    canvas.height = Math.max(240, Math.round(r.height * dpr));
    k = canvas.height / VIEW_H;
    viewW = canvas.width / k;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    prescaleAll();

    GAME_BIOMES.forEach((B, i) => {
      bgCache.sky[i] = buildMirroredStrip(A[B.sky].img, canvas.height);
      bgCache.mid[i] = buildMirroredStrip(A[B.mid].img, canvas.height * 0.94);
      const hz = ctx.createLinearGradient(0, canvas.height * 0.35, 0, canvas.height);
      hz.addColorStop(0, `rgba(${B.haze},0)`);
      hz.addColorStop(1, `rgba(${B.haze},0.6)`);
      grad.haze[i] = hz;
      const body = ctx.createLinearGradient(0, 360, 0, VIEW_H);
      body.addColorStop(0, B.body[0]);
      body.addColorStop(1, B.body[1]);
      grad.body[i] = body;
    });
    bgCache.fg1 = A.fg1 ? buildMirroredStrip(A.fg1.img, canvas.height) : null;
    spr.glowY = radialGlow('239,254,75');
    spr.glowC = radialGlow('92,225,230');
    spr.glowM = radialGlow('255,79,216');
    spr.glowR = radialGlow('255,64,48');
    spr.glowL = radialGlow('182,255,59');
    if (S && !S.weather.length) seedWeather();
    sizeInspector();
  }

  // ── Loop & controls ──────────────────────────────────────────────────────
  function loop(now) {
    if (!running) return;
    const dt = clamp((now - last) / 1000, 0, 1 / 30);
    last = now;
    if (!paused) update(dt);
    render();
    renderInspector(now);
    updateHUD();
    raf = requestAnimationFrame(loop);
  }

  function setAuto(on) {
    auto = on;
    setPressed(ui.auto, on);
    ui.pilot.dataset.mode = on ? 'auto' : 'manual';
  }
  function setPaused(on) { paused = on; setPressed(ui.pause, on); }
  function setInspector(on) {
    inspectorOpen = on;
    ui.inspector.dataset.open = String(on);
    setPressed(ui.inspectorBtn, on);
    if (on) requestAnimationFrame(sizeInspector);
  }
  function setAutoBiome(on) { autoBiome = on; setPressed(ui.autoBiome, on); if (S) S.nextBiomeX = S.hero.x + BIOME_EVERY; }
  function restart() {
    if (S && S.score >= best) store.set('nb3demos.best', best);
    S = newWorld();
    seedWeather();
    setPaused(false);
  }

  function onKey(e, down) {
    const key = e.key.toLowerCase();
    if (key === 'arrowleft' || key === 'a') { input.left = down; if (down) setAuto(false); e.preventDefault(); return; }
    if (key === 'arrowright' || key === 'd') { input.right = down; if (down) setAuto(false); e.preventDefault(); return; }
    if (e.code === 'Space' || key === 'arrowup' || key === 'w') {
      e.preventDefault();
      if (down && !e.repeat) input.jumpQueued = true;
      input.jumpHeld = down;
      return;
    }
    if (key === 'shift' || key === 'k') { e.preventDefault(); if (down && !e.repeat) input.dashQueued = true; return; }
    if (key === 'z' || key === 'j') { if (down && !e.repeat) input.slashQueued = true; return; }
    if (!down || e.repeat) return;
    if (key === 'r') setAuto(!auto);
    else if (key === 'p') setPaused(!paused);
    else if (key === 'h') { showBoxes = !showBoxes; setPressed(ui.boxes, showBoxes); }
    else if (key === 'i') setInspector(!inspectorOpen);
    else if (key === 'b') spawnBoss();
    else if (key === 'n') setBiome(biome + 1);
  }

  return {
    async mount(progress) {
      A = await loadAssets(ASSET_SPECS.sprite, progress);
      for (const def of GAME_SHEETS) meta[def.key] = sliceSheet(A[def.key].img, def.n);
      for (const key of ['jump', 'coin', 'drone']) meta[key] = sliceSheet(A[key].img, 1);
      S = newWorld();
      buildInspector();

      ui.auto.addEventListener('click', () => setAuto(!auto));
      ui.pause.addEventListener('click', () => setPaused(!paused));
      ui.boxes.addEventListener('click', () => { showBoxes = !showBoxes; setPressed(ui.boxes, showBoxes); });
      ui.restart.addEventListener('click', restart);
      ui.inspectorBtn.addEventListener('click', () => setInspector(!inspectorOpen));
      ui.autoBiome.addEventListener('click', () => setAutoBiome(!autoBiome));
      ui.bossBtn.addEventListener('click', () => spawnBoss());
      for (const b of ui.biomes) b.addEventListener('click', () => setBiome(+b.dataset.biome));
      canvas.addEventListener('pointerdown', (e) => { if (e.button === 0) input.slashQueued = true; });
      ui.exportBtn.addEventListener('click', exportSheet);
      ui.copyBtn.addEventListener('click', async () => {
        if (!atlas) return;
        const ok = await copyText(atlas.text);
        toast(ok ? `Copied atlas.json · ${atlas.entries.length} frames` : 'Clipboard unavailable', ok ? '' : 'warn');
      });
      new ResizeObserver(() => resize()).observe(canvas);
      new ResizeObserver(() => sizeInspector()).observe(ui.sheet);
      resize();
      seedWeather();
    },
    start() { if (running || !S) return; running = true; last = performance.now(); raf = requestAnimationFrame(loop); },
    stop() {
      running = false; cancelAnimationFrame(raf);
      input.left = input.right = input.jumpHeld = false;
      store.set('nb3demos.best', best);
    },
    onBlur() { input.left = input.right = input.jumpHeld = false; },
    onKey,
    debug: () => ({ S, spr, k, biome, insp, meta, spawnBoss, setBiome, selectSheet, sim(sec) { for (let i = 0; i < sec * 60; i++) update(1 / 60); return S; } }),
  };
}

// ═══ 3 · Demo 02 — 2D image → 3D depth mesh + real-time WebGL2 relighting ════
const M4 = {
  mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  },
  persp(fovy, asp, n, f) {
    const t = 1 / Math.tan(fovy / 2);
    return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0]);
  },
  trans(x, y, z) { return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]); },
  rotX(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); },
  rotY(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); },
  invert(a) {
    const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = a;
    const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
    const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
    const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
    const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
    let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (!det) return null;
    det = 1 / det;
    return new Float32Array([
      (a11 * b11 - a12 * b10 + a13 * b09) * det, (a02 * b10 - a01 * b11 - a03 * b09) * det, (a31 * b05 - a32 * b04 + a33 * b03) * det, (a22 * b04 - a21 * b05 - a23 * b03) * det,
      (a12 * b08 - a10 * b11 - a13 * b07) * det, (a00 * b11 - a02 * b08 + a03 * b07) * det, (a32 * b02 - a30 * b05 - a33 * b01) * det, (a20 * b05 - a22 * b02 + a23 * b01) * det,
      (a10 * b10 - a11 * b08 + a13 * b06) * det, (a01 * b08 - a00 * b10 - a03 * b06) * det, (a30 * b04 - a31 * b02 + a33 * b00) * det, (a21 * b02 - a20 * b04 - a23 * b00) * det,
      (a11 * b07 - a10 * b09 - a12 * b06) * det, (a00 * b09 - a01 * b07 + a02 * b06) * det, (a31 * b01 - a30 * b03 - a32 * b00) * det, (a20 * b03 - a21 * b01 + a22 * b00) * det,
    ]);
  },
  xform(m, v) { return [0, 1, 2, 3].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * v[3]); },
  mat3(m) { return new Float32Array([m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]); },
};

const MESH_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aUv;
uniform mat4 uMVP;
uniform mat4 uModel;
uniform sampler2D uDepth;
uniform float uExtrude;
uniform vec2 uPlane;
uniform vec2 uGridStep;
uniform float uPointSize;
out vec2 vUv;
out vec3 vWorld;
out float vDepth;
out float vStretch;
float depthAt(vec2 uv) { return textureLod(uDepth, uv, 0.0).r; }
void main() {
  float d = depthAt(aUv);
  float dx = abs(depthAt(aUv + vec2(uGridStep.x, 0.0)) - depthAt(aUv - vec2(uGridStep.x, 0.0)));
  float dy = abs(depthAt(aUv + vec2(0.0, uGridStep.y)) - depthAt(aUv - vec2(0.0, uGridStep.y)));
  vec3 p = vec3((aUv.x * 2.0 - 1.0) * uPlane.x, (aUv.y * 2.0 - 1.0) * uPlane.y, (d - 0.12) * uExtrude);
  vec4 w = uModel * vec4(p, 1.0);
  vUv = aUv;
  vWorld = w.xyz;
  vDepth = d;
  vStretch = max(dx, dy) * uExtrude;
  gl_Position = uMVP * vec4(p, 1.0);
  gl_PointSize = uPointSize / gl_Position.w;
}`;

const MESH_FS = `#version 300 es
precision highp float;
in vec2 vUv;
in vec3 vWorld;
in float vDepth;
in float vStretch;
uniform sampler2D uAlbedo;
uniform sampler2D uNormal;
uniform sampler2D uDepth;
uniform int uMode;
uniform int uPoints;
uniform mat3 uNormalMat;
uniform vec3 uLightPos[2];
uniform vec3 uLightColor[2];
uniform float uLightPower[2];
uniform vec3 uAmbient;
uniform float uAmbientAmt;
uniform float uGloss;
uniform float uIntensity;
uniform vec3 uCamPos;
uniform vec2 uTexel;
out vec4 outColor;
vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }
vec3 toSrgb(vec3 c) { return pow(c, vec3(1.0 / 2.2)); }
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
  if (uPoints == 1) {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    if (dot(c, c) > 1.0) discard;
  }
  float edge = smoothstep(0.015, 0.11, vStretch);
  if (uMode == 2) { float d = texture(uDepth, vUv).r; outColor = vec4(vec3(d) * (1.0 - 0.45 * edge), 1.0); return; }
  if (uMode == 3) { outColor = vec4(texture(uNormal, vUv).rgb * (1.0 - 0.45 * edge), 1.0); return; }
  vec3 albedo = texture(uAlbedo, vUv).rgb;
  if (uMode == 4) { outColor = vec4(albedo * (1.0 - 0.45 * edge), 1.0); return; }

  vec3 base = toLinear(albedo);
  vec3 n = normalize(uNormalMat * (texture(uNormal, vUv).rgb * 2.0 - 1.0));
  vec3 V = normalize(uCamPos - vWorld);

  // Cavity occlusion from the NB 3 depth map.
  vec2 o = uTexel * 7.0;
  float dn = (texture(uDepth, vUv + vec2(o.x, 0.0)).r + texture(uDepth, vUv - vec2(o.x, 0.0)).r +
              texture(uDepth, vUv + vec2(0.0, o.y)).r + texture(uDepth, vUv - vec2(0.0, o.y)).r) * 0.25;
  float ao = clamp(1.0 - max(dn - vDepth, 0.0) * 7.0, 0.5, 1.0);

  vec3 col = base * uAmbient * uAmbientAmt * 1.6 * ao;
  for (int i = 0; i < 2; i++) {
    vec3 Lv = uLightPos[i] - vWorld;
    float dist = length(Lv);
    vec3 L = Lv / dist;
    float att = uLightPower[i] / (1.0 + 0.28 * dist * dist);
    float ndl = max(dot(n, L), 0.0);
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(n, H), 0.0), uGloss) * (uGloss + 8.0) / 25.0;
    float rim = pow(1.0 - max(dot(n, V), 0.0), 3.0) * 0.35;
    col += uLightColor[i] * att * uIntensity * (base * ndl * ao + spec * 0.12 * ndl + base * rim * ndl);
  }
  col *= 1.0 - 0.55 * edge;
  outColor = vec4(toSrgb(aces(col * 1.15)), 1.0);
}`;

const ORB_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColor;
uniform mat4 uVP;
uniform float uScale;
out vec3 vColor;
void main() {
  vColor = aColor.rgb;
  gl_Position = uVP * vec4(aPos, 1.0);
  gl_PointSize = aColor.a * uScale / gl_Position.w;
}`;

const ORB_FS = `#version 300 es
precision highp float;
in vec3 vColor;
out vec4 outColor;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r = dot(c, c);
  if (r > 1.0) discard;
  float core = smoothstep(0.06, 0.0, r);
  float halo = exp(-r * 5.0) * 0.55;
  vec3 col = mix(vColor, vec3(1.0), core) * (halo + core);
  outColor = vec4(col, halo + core);
}`;

function createRelighter(root) {
  const canvas = $('#relight-canvas', root);
  const recipe = $('.recipe', root), dock = $('.dock--relight', root), hint = $('#relight-hint', root);
  const GX = 240, GY = 135, PLANE = [1.6, 0.9], FOV = (30 * Math.PI) / 180;
  const srgbToLin = (hex) => [1, 3, 5].map((i) => Math.pow(parseInt(hex.slice(i, i + 2), 16) / 255, 2.2));
  const PRESETS = {
    golden: { a: srgbToLin('#FFB45A'), b: srgbToLin('#7083FF'), powA: 1.3, powB: 0.35, amb: srgbToLin('#FFD8B0'), mirror: 0 },
    cyber: { a: srgbToLin('#22E5FF'), b: srgbToLin('#FF2BD6'), powA: 1.25, powB: 1.25, amb: srgbToLin('#4A3A80'), mirror: 1 },
    museum: { a: srgbToLin('#FFE6C2'), b: srgbToLin('#FFF4E2'), powA: 1.1, powB: 0.5, amb: srgbToLin('#FFF1DC'), mirror: 0 },
    banana: { a: srgbToLin('#EFFE4B'), b: srgbToLin('#5CE1E6'), powA: 1.4, powB: 0.3, amb: srgbToLin('#3A3D20'), mirror: 0 },
  };
  const P = { mode: 0, extrude: 0.6, intensity: 1.4, gloss: 0.55, ambient: 0.22, autoOrbit: true, orbitLight: false, preset: 'golden' };
  const L = { a: [...PRESETS.golden.a], b: [...PRESETS.golden.b], powA: 1.3, powB: 0.35, amb: [...PRESETS.golden.amb], mirror: 0 };
  const cam = { yaw: 0, pitch: 0, vyaw: 0, vpitch: 0, dragging: false, lastX: 0, lastY: 0, idle: 0 };
  const light = { target: [0.7, 0.35, 0.9], pos: [0.7, 0.35, 0.9] };
  const view = { proj: null, vp: null, invVP: null, D: 3.5, cssW: 1, cssH: 1, gridPx: 4 };

  let A = null, gl = null, prog = null, orb = null, vao = null, orbVao = null, orbBuf = null, idxCount = 0;
  const tex = {}, U = {}, OU = {};
  let running = false, raf = 0, last = 0, t = 0, intro = 0, dpr = 1, lost = false;
  const syncs = {};

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader compile failed');
    return s;
  }
  function link(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'program link failed');
    return p;
  }

  function texture(source, { mips = true, unit }) {
    const tx = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tx);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (mips) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    return tx;
  }

  /** Depth is softened at ~1K so the displaced mesh reads as sculpted, not JPEG-stepped. */
  function softDepth() {
    const c = makeCanvas(1280, 720);
    const g = c.getContext('2d');
    g.filter = 'blur(1.5px)';
    g.drawImage(A.relight_depth.img, 0, 0, c.width, c.height);
    return c;
  }

  function initGL() {
    gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
    if (!gl) return false;
    prog = link(MESH_VS, MESH_FS);
    orb = link(ORB_VS, ORB_FS);
    for (const n of ['uMVP', 'uModel', 'uDepth', 'uExtrude', 'uPlane', 'uGridStep', 'uPointSize', 'uAlbedo', 'uNormal', 'uMode', 'uPoints',
      'uNormalMat', 'uLightPos', 'uLightColor', 'uLightPower', 'uAmbient', 'uAmbientAmt', 'uGloss', 'uIntensity', 'uCamPos', 'uTexel']) {
      U[n] = gl.getUniformLocation(prog, n);
    }
    OU.uVP = gl.getUniformLocation(orb, 'uVP');
    OU.uScale = gl.getUniformLocation(orb, 'uScale');

    // Grid mesh: 240 × 135 vertices, UVs only; z comes from the depth texture in the VS.
    const verts = new Float32Array(GX * GY * 2);
    for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
      const o = (j * GX + i) * 2;
      verts[o] = i / (GX - 1);
      verts[o + 1] = j / (GY - 1);
    }
    const idx = new Uint16Array((GX - 1) * (GY - 1) * 6);
    let q = 0;
    for (let j = 0; j < GY - 1; j++) for (let i = 0; i < GX - 1; i++) {
      const a = j * GX + i, b = a + 1, c = a + GX, d = c + 1;
      idx[q++] = a; idx[q++] = b; idx[q++] = c;
      idx[q++] = b; idx[q++] = d; idx[q++] = c;
    }
    idxCount = idx.length;
    vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);

    orbVao = gl.createVertexArray();
    gl.bindVertexArray(orbVao);
    orbBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, orbBuf);
    gl.bufferData(gl.ARRAY_BUFFER, 2 * 7 * 4, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    gl.bindVertexArray(null);

    tex.albedo = texture(A.relight_albedo.img, { unit: 0 });
    tex.depth = texture(softDepth(), { mips: false, unit: 1 });
    tex.normal = texture(A.relight_normal.img, { unit: 2 });
    return true;
  }

  function resize() {
    if (!gl) return;
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    view.cssW = r.width; view.cssH = r.height;

    // Fit the 16:9 plane into the area the recipe card and dock leave uncovered.
    const rr = recipe.getBoundingClientRect(), dr = dock.getBoundingClientRect();
    const insetL = Math.max(24, rr.right - r.left + 20), insetR = 32;
    const insetT = 64, insetB = Math.max(24, r.bottom - dr.top + 16);
    const availW = Math.max(200, r.width - insetL - insetR), availH = Math.max(120, r.height - insetT - insetB);
    const tanH = Math.tan(FOV / 2);
    const worldPerPx = Math.max((PLANE[0] * 2) / (availW * 0.84), (PLANE[1] * 2) / (availH * 0.84));
    view.D = (worldPerPx * r.height) / (2 * tanH);
    view.gridPx = ((PLANE[1] * 2) / worldPerPx) * dpr / GY;
    const cx = ((insetL + availW / 2) / r.width) * 2 - 1;
    const cy = 1 - ((insetT + availH / 2) / r.height) * 2;
    view.proj = M4.mul(M4.trans(cx, cy, 0), M4.persp(FOV, r.width / r.height, 0.1, 50));
    view.vp = M4.mul(view.proj, M4.trans(0, 0, -view.D));
    view.invVP = M4.invert(view.vp);
  }

  /** Mouse → world-space point light on a plane in front of the relief. */
  function pointToLight(clientX, clientY) {
    if (!view.invVP) return;
    const r = canvas.getBoundingClientRect();
    const nx = ((clientX - r.left) / r.width) * 2 - 1, ny = 1 - ((clientY - r.top) / r.height) * 2;
    const a = M4.xform(view.invVP, [nx, ny, -1, 1]), b = M4.xform(view.invVP, [nx, ny, 1, 1]);
    const n = [a[0] / a[3], a[1] / a[3], a[2] / a[3]], f = [b[0] / b[3], b[1] / b[3], b[2] / b[3]];
    const lz = lightZ();
    const k = (lz - n[2]) / (f[2] - n[2]);
    light.target = [clamp(n[0] + (f[0] - n[0]) * k, -2.4, 2.4), clamp(n[1] + (f[1] - n[1]) * k, -1.6, 1.6), lz];
  }
  const lightZ = () => Math.max(0.85, P.extrude * 0.95 + 0.35);

  function frame(dt) {
    t += dt;
    cam.idle += dt;
    intro = Math.min(1, intro + dt / 1.9);
    const ie = easeOutCubic(intro);

    // Camera: inertia, then auto-orbit after 1.5 s idle, soft limits.
    if (!cam.dragging) {
      cam.yaw += cam.vyaw * dt; cam.pitch += cam.vpitch * dt;
      const decay = Math.exp(-3.2 * dt);
      cam.vyaw *= decay; cam.vpitch *= decay;
      if (P.autoOrbit && cam.idle > 1.5) {
        cam.yaw = damp(cam.yaw, Math.sin(t * 0.33) * 0.42, 1.1, dt);
        cam.pitch = damp(cam.pitch, Math.sin(t * 0.21) * 0.1 - 0.04, 1.1, dt);
      }
      if (cam.yaw > 0.95) cam.yaw = damp(cam.yaw, 0.95, 8, dt);
      if (cam.yaw < -0.95) cam.yaw = damp(cam.yaw, -0.95, 8, dt);
      cam.pitch = clamp(cam.pitch, -0.55, 0.55);
    }
    const introSwing = Math.sin(ie * Math.PI) * 0.38;
    const yaw = cam.yaw + introSwing, pitch = cam.pitch - Math.sin(ie * Math.PI) * 0.1;

    // Light
    if (P.orbitLight) {
      light.target = [Math.cos(t * 0.75) * 1.35, Math.sin(t * 0.52) * 0.6 + 0.12, lightZ() + 0.25 * Math.sin(t * 1.1)];
    }
    for (let i = 0; i < 3; i++) light.pos[i] = damp(light.pos[i], light.target[i], 9, dt);
    const pre = PRESETS[P.preset];
    for (let i = 0; i < 3; i++) {
      L.a[i] = damp(L.a[i], pre.a[i], 6, dt);
      L.b[i] = damp(L.b[i], pre.b[i], 6, dt);
      L.amb[i] = damp(L.amb[i], pre.amb[i], 6, dt);
    }
    L.powA = damp(L.powA, pre.powA, 6, dt);
    L.powB = damp(L.powB, pre.powB, 6, dt);
    L.mirror = damp(L.mirror, pre.mirror, 6, dt);
    const fixedB = [-1.5, 0.95, 1.2];
    const mirB = [-light.pos[0], light.pos[1] * 0.6 + 0.1, light.pos[2]];
    const posB = fixedB.map((v, i) => lerp(v, mirB[i], L.mirror));

    if (!gl || lost || !view.vp) return;
    const model = M4.mul(M4.rotX(pitch), M4.rotY(yaw));
    const mvp = M4.mul(view.vp, model);

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(prog);
    gl.uniformMatrix4fv(U.uMVP, false, mvp);
    gl.uniformMatrix4fv(U.uModel, false, model);
    gl.uniformMatrix3fv(U.uNormalMat, false, M4.mat3(model));
    gl.uniform1i(U.uAlbedo, 0); gl.uniform1i(U.uDepth, 1); gl.uniform1i(U.uNormal, 2);
    gl.uniform1f(U.uExtrude, P.extrude * ie);
    gl.uniform2f(U.uPlane, PLANE[0], PLANE[1]);
    gl.uniform2f(U.uGridStep, 1 / (GX - 1), 1 / (GY - 1));
    gl.uniform2f(U.uTexel, 1 / 1280, 1 / 720);
    gl.uniform1i(U.uMode, P.mode === 1 ? 0 : P.mode);
    gl.uniform1i(U.uPoints, P.mode === 1 ? 1 : 0);
    gl.uniform3fv(U.uLightPos, [...light.pos, ...posB]);
    gl.uniform3fv(U.uLightColor, [...L.a, ...L.b]);
    gl.uniform1fv(U.uLightPower, [L.powA, L.powB]);
    gl.uniform3fv(U.uAmbient, L.amb);
    gl.uniform1f(U.uAmbientAmt, P.ambient);
    gl.uniform1f(U.uGloss, 4 * Math.pow(64, P.gloss));
    gl.uniform1f(U.uIntensity, P.intensity);
    gl.uniform3f(U.uCamPos, 0, 0, view.D);
    gl.uniform1f(U.uPointSize, view.gridPx * 0.95 * view.D);
    gl.bindVertexArray(vao);
    if (P.mode === 1) gl.drawArrays(gl.POINTS, 0, GX * GY);
    else gl.drawElements(gl.TRIANGLES, idxCount, gl.UNSIGNED_SHORT, 0);

    // Light orbs (only in lit modes)
    if (P.mode <= 1) {
      const toSrgb = (c) => c.map((v) => Math.pow(v, 1 / 2.2));
      const sizeA = 90 * dpr, sizeB = L.powB > 0.8 ? 70 * dpr : 0;
      gl.bindBuffer(gl.ARRAY_BUFFER, orbBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array([...light.pos, ...toSrgb(L.a), sizeA, ...posB, ...toSrgb(L.b), sizeB]));
      gl.useProgram(orb);
      gl.uniformMatrix4fv(OU.uVP, false, view.vp);
      gl.uniform1f(OU.uScale, view.D * (view.cssH / 1000));
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.bindVertexArray(orbVao);
      gl.drawArrays(gl.POINTS, 0, 2);
    }
    gl.bindVertexArray(null);
  }

  function loop(now) {
    if (!running) return;
    const dt = Math.min(1 / 30, (now - last) / 1000);
    last = now;
    frame(dt);
    raf = requestAnimationFrame(loop);
  }

  function setMode(m) {
    P.mode = m;
    for (const b of $$('#r-modes button', root)) b.setAttribute('aria-checked', String(+b.dataset.mode === m));
    for (const b of $$('.recipe__item', root)) b.setAttribute('aria-current', String(+b.dataset.mode === m || (m === 1 && +b.dataset.mode === 0)));
  }
  function setPreset(id) {
    P.preset = id;
    for (const b of $$('#r-presets button', root)) b.setAttribute('aria-checked', String(b.dataset.preset === id));
  }
  function goneHint() { hint.classList.add('is-gone'); }

  function bindUI() {
    for (const b of $$('#r-modes button', root)) b.addEventListener('click', () => setMode(+b.dataset.mode));
    for (const b of $$('.recipe__item', root)) b.addEventListener('click', () => setMode(+b.dataset.mode));
    for (const b of $$('#r-presets button', root)) b.addEventListener('click', () => setPreset(b.dataset.preset));
    syncs.extrude = bindRange($('#r-extrude', root), (v) => v.toFixed(2), (v) => { P.extrude = v; });
    syncs.intensity = bindRange($('#r-intensity', root), (v) => v.toFixed(2), (v) => { P.intensity = v; });
    syncs.gloss = bindRange($('#r-gloss', root), (v) => String(Math.round(4 * Math.pow(64, v))), (v) => { P.gloss = v; });
    syncs.ambient = bindRange($('#r-ambient', root), (v) => `${Math.round(v * 100)}%`, (v) => { P.ambient = v; });
    const orbitBtn = $('#r-orbit', root), lightBtn = $('#r-light', root);
    const toggleOrbit = () => { P.autoOrbit = !P.autoOrbit; setPressed(orbitBtn, P.autoOrbit); };
    const toggleLight = () => { P.orbitLight = !P.orbitLight; setPressed(lightBtn, P.orbitLight); };
    orbitBtn.addEventListener('click', toggleOrbit);
    lightBtn.addEventListener('click', toggleLight);
    $('#r-pop', root).addEventListener('click', () => { intro = 0; });
    syncs.toggleOrbit = toggleOrbit;
    syncs.toggleLight = toggleLight;

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      cam.dragging = true; cam.lastX = e.clientX; cam.lastY = e.clientY; cam.vyaw = cam.vpitch = 0; cam.idle = 0;
      canvas.setPointerCapture(e.pointerId);
      canvas.classList.add('is-dragging');
      goneHint();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (cam.dragging) {
        const dx = e.clientX - cam.lastX, dy = e.clientY - cam.lastY;
        cam.lastX = e.clientX; cam.lastY = e.clientY;
        const s = 3.2 / Math.max(400, view.cssW);
        cam.yaw += dx * s; cam.pitch += dy * s;
        cam.vyaw = dx * s * 60; cam.vpitch = dy * s * 60;
        cam.idle = 0;
      } else if (!P.orbitLight) {
        pointToLight(e.clientX, e.clientY);
      }
    });
    const end = (e) => {
      if (!cam.dragging) return;
      cam.dragging = false;
      canvas.classList.remove('is-dragging');
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('dblclick', () => { cam.yaw = cam.pitch = cam.vyaw = cam.vpitch = 0; cam.idle = 0; });
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { lost = false; try { initGL(); resize(); } catch (err) { console.warn('[relight] restore failed', err); } });
    setTimeout(goneHint, 7000);
  }

  return {
    async mount(progress) {
      A = await loadAssets(ASSET_SPECS.relight, progress);
      bindAssetImages(root, A);
      bindUI();
      setMode(0);
      let ok = false;
      try { ok = initGL(); } catch (err) { console.warn('[relight] WebGL2 init failed', err); ok = false; }
      if (!ok) { $('#relight-fallback', root).hidden = false; dock.hidden = true; hint.hidden = true; return; }
      new ResizeObserver(resize).observe(canvas);
      resize();
    },
    start() { if (running || !gl) return; running = true; last = performance.now(); requestAnimationFrame(resize); raf = requestAnimationFrame(loop); },
    stop() { running = false; cancelAnimationFrame(raf); },
    onKey(e, down) {
      if (!down || e.repeat || e.target?.type === 'range') return;
      const key = e.key.toLowerCase();
      if (key === 'o') syncs.toggleOrbit?.();
      else if (key === 'l') syncs.toggleLight?.();
      else if (key === 'enter') { intro = 0; e.preventDefault(); }
    },
  };
}

// ═══ 4 · Demo 03 — Multi-scene layer decomposition, relight + live hybrid SVG studio ═
const GOLDEN = (s, n) => `sepia(${(0.38 * s).toFixed(3)}) saturate(${(1 + 0.45 * s).toFixed(3)}) hue-rotate(${(-8 * s).toFixed(2)}deg) brightness(${(1 - 0.08 * s - 0.25 * n).toFixed(3)})`;
const BLUE_HOUR = (s, n) => `saturate(${(1 - 0.12 * s).toFixed(3)}) hue-rotate(${(10 * s).toFixed(2)}deg) brightness(${(1 + 0.3 * s + 0.1 * n).toFixed(3)})`;

const ISO_SCENES = [
  {
    id: 'kyoto', label: 'Kyoto Shrine', chip: '1 photo → 6 layers', masterTag: 'Original · 1 flat JPG',
    master: 'iso_scene_day.jpg', relight: 'iso_scene_night.jpg', bg: 'iso_layer_bg.jpg',
    bgName: 'Inpainted Clean Plate', bgMeta: 'NB 3 clean plate · JPG',
    layers: [
      { id: 'arch', name: 'Torii Arch', file: 'iso_layer_arch.png', night: 'cut' },
      { id: 'monk', name: 'Shrine Attendant', file: 'iso_layer_monk.png', night: 'grade' },
      { id: 'lantern', name: 'Stone Lantern', file: 'iso_layer_lantern.png', night: 'cut' },
      { id: 'fox', name: 'Kitsune Fox Statue', file: 'iso_layer_fox.png', night: 'grade' },
      { id: 'sakura', name: 'Sakura Branches', file: 'iso_layer_sakura.png', night: 'grade' },
    ],
    light: {
      ticks: ['Daylight', 'Golden Hour', 'NB 3 Midnight'], from: 600, to: 1480, mid: GOLDEN, gradeAmt: 0.9,
      grade: 'linear-gradient(180deg, rgb(255 132 54 / 0.55) 0%, rgb(255 96 64 / 0.28) 45%, rgb(80 36 120 / 0.35) 100%)',
      track: 'linear-gradient(90deg, #8FD3FF 0%, #FFE8A3 22%, #FF9A3D 50%, #6B3FA0 72%, #141A3A 100%)',
      tint: '#2d3a6e', tintMode: 'multiply', nightFilter: 'brightness(0.46) saturate(0.6) sepia(0.35) hue-rotate(185deg)',
    },
  },
  {
    id: 'milan', label: 'Milan Desk', chip: '1 call → 6 layers', masterTag: 'Original · 1 flat JPG',
    master: 'iso2_studio_orig.jpg', relight: 'iso2_studio_night.jpg', bg: 'iso2_bg.png',
    bgName: 'Inpainted Clean Desk', bgMeta: 'All 5 objects removed · NB 3',
    layers: [
      { id: 'lamp', name: 'Brass Dome Lamp', file: 'iso2_lamp.png' },
      { id: 'leica', name: 'Leica M11 Camera', file: 'iso2_leica.png' },
      { id: 'cup', name: 'Espresso Cup', file: 'iso2_cup.png' },
      { id: 'notebook', name: 'Orange Sketchbook', file: 'iso2_notebook.png' },
      { id: 'vase', name: 'Eucalyptus Vase', file: 'iso2_vase.png' },
    ],
    light: {
      ticks: ['Golden Afternoon', 'Warm Dusk', 'Midnight Lamp-On'], from: 930, to: 1420, mid: GOLDEN, gradeAmt: 1,
      grade: 'linear-gradient(160deg, rgb(255 170 70 / 0.6) 0%, rgb(255 110 60 / 0.32) 50%, rgb(70 40 110 / 0.34) 100%)',
      track: 'linear-gradient(90deg, #FFE2A0 0%, #FFB45A 25%, #D9622E 50%, #3A3F78 74%, #0E1430 100%)',
      tint: '#34406a', tintMode: 'multiply',
    },
  },
  {
    id: 'tokyo', label: 'Tokyo Alley', chip: '1 call → 5 layers', masterTag: 'Original · 1 flat JPG',
    master: 'iso3_tokyo_orig.jpg', relight: 'iso3_tokyo_day.jpg', bg: 'iso3_bg.png',
    bgName: 'Inpainted Clean Alley', bgMeta: 'All 4 subjects removed · NB 3',
    layers: [
      { id: 'vending', name: 'Vending Machine', file: 'iso3_vending.png' },
      { id: 'moto', name: 'Cafe-Racer Moto', file: 'iso3_moto.png' },
      { id: 'courier', name: 'Courier + Clear Umbrella', file: 'iso3_courier.png', meta: 'True semi-transparent alpha' },
      { id: 'lantern', name: 'Red Ramen Lantern', file: 'iso3_lantern.png' },
    ],
    light: {
      ticks: ['Neon Night', 'Blue Hour', 'Sunny Morning'], from: 1380, to: 1950, mid: BLUE_HOUR, gradeAmt: 0.85,
      grade: 'linear-gradient(180deg, rgb(70 120 255 / 0.5) 0%, rgb(130 90 220 / 0.3) 55%, rgb(255 160 120 / 0.28) 100%)',
      track: 'linear-gradient(90deg, #0E1430 0%, #FF4FD8 20%, #3D5BD6 48%, #9BD3FF 74%, #FFF1C2 100%)',
      tint: '#b9c8e6', tintMode: 'screen',
    },
  },
  {
    id: 'leica', label: 'Leica Ad', chip: '1 call → 3 layers', masterTag: 'Original · 1 flat PNG',
    master: 'iso4_leica_orig.png', relight: null, bg: 'iso4_leica_bg.png',
    bgName: 'Clean Studio Backdrop', bgMeta: 'Product + type removed · NB 3',
    layers: [
      { id: 'cam', name: 'Leica M11 Hero', file: 'iso4_leica_cam.png' },
      { id: 'text', name: 'PURE LIGHT Typography', file: 'iso4_leica_text.png', meta: 'NB 3 type plate' },
    ],
    note: ['1-call ad decomposition', 'Backdrop · camera · type'],
  },
];

const ISO_SVGS = [
  { id: 'porsche', label: 'Porsche 911', file: 'svgs/porsche-911-ad.svg', title: 'Porsche 911 GT3 RS' },
  { id: 'nike-defy', label: 'Nike Defy', file: 'svgs/nike-defy-gravity.svg', title: 'Nike Defy Gravity' },
  { id: 'nike-max', label: 'Air Max DN8', file: 'svgs/nike-air-max.svg', title: 'Nike Air Max DN8' },
  { id: 'rimowa', label: 'Rimowa', file: 'svgs/rimowa-cabin-ad.svg', title: 'Rimowa Cabin' },
  { id: 'aesop', label: 'Aesop', file: 'svgs/aesop-serum-ad.svg', title: 'Aesop Serum' },
  { id: 'saas', label: 'SaaS Iso', file: 'svgs/saas-isometric.svg', title: 'SaaS Isometric' },
];

const SVGNS = 'http://www.w3.org/2000/svg';
const fmtBytes = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1024).toFixed(1)} KB`);
const prettyId = (id) => id.replace(/^layer-/, '').split(/[-_]/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const escHTML = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function createLayerLab(root) {
  const board = $('#iso-board', root), stack = $('#iso-stack', root), stageEl = $('#iso-stage', root);
  const list = $('#iso-layers', root), grade = $('#iso-grade', root);
  const ui = {
    explode: $('#iso-explode', root), scatter: $('#iso-scatter', root), checker: $('#iso-checker', root),
    compare: $('#iso-compare', root), reset: $('#iso-reset', root),
    relight: $('#iso-relight', root), phase: $('#iso-phase', root), time: $('#iso-time', root),
    ticks: $('#iso-ticks', root), scrub: $('#iso-scrub', root), note: $('#iso-note', root),
    eyebrow: $('#iso-panel-eyebrow', root), title: $('#iso-panel-title', root), chip: $('#iso-panel-chip', root), foot: $('#iso-panel-foot', root),
    original: $('#iso-original', root), originalTag: $('#iso-original-tag', root),
    scenes: $$('#iso-scenes button', root), busy: $('#iso-busy', root),
    svgHost: $('#iso-svg', root), svgPills: $('#iso-svgs', root), svgDownload: $('#svg-download', root), svgReset: $('#svg-reset', root),
    svgEdit: $('#iso-svg-edit', root), texts: $('#iso-texts', root), textList: $('#iso-text-list', root),
  };
  const G = { exploded: false, checker: false, kind: 'raster', drag: null, req: 0 };
  const scenes = {};
  let cur = null;
  let syncRange = () => {};
  let scatterTimer = 0;
  const PALETTE = ['orig', '#EFFE4B', '#5CE1E6', '#FF4FD8', '#FFB020', '#F5F3EE'];
  const ICON = {
    eye: '<svg class="i"><use href="/icons.svg#i-eye"/></svg>',
    eyeOff: '<svg class="i"><use href="/icons.svg#i-eye-off"/></svg>',
    lock: '<svg class="i"><use href="/icons.svg#i-lock"/></svg>',
  };

  function busy(msg) {
    ui.busy.hidden = !msg;
    if (msg) ui.busy.textContent = msg;
  }

  // ── Raster scenes ────────────────────────────────────────────────────────
  function sceneSpec(def) {
    const spec = { master: [def.master], bg: [def.bg] };
    if (def.relight) spec.relight = [def.relight];
    for (const l of def.layers) spec[l.id] = [l.file];
    return spec;
  }

  /** Relight plates: the NB 3 target render cut by each layer's alpha, plus a clean
   *  plate with those home pixels punched out, so moved layers leave no ghosts. */
  function buildNight(def, A) {
    const W = 1600, H = 900, target = A.relight.img, out = {};
    const cut = def.layers.filter((l) => (l.night || 'cut') === 'cut');
    const bg = makeCanvas(W, H), g = bg.getContext('2d');
    g.drawImage(A.bg.img, 0, 0, W, H);
    g.globalCompositeOperation = def.light.tintMode;
    g.fillStyle = def.light.tint;
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
    const holes = makeCanvas(W, H), hg = holes.getContext('2d');
    hg.drawImage(target, 0, 0, W, H);
    hg.globalCompositeOperation = 'destination-out';
    for (const l of cut) hg.drawImage(A[l.id].img, 0, 0, W, H);
    g.drawImage(holes, 0, 0);
    out.bg = bg;
    for (const l of cut) {
      const c = makeCanvas(W, H), cg = c.getContext('2d');
      cg.drawImage(target, 0, 0, W, H);
      cg.globalCompositeOperation = 'destination-in';
      cg.drawImage(A[l.id].img, 0, 0, W, H);
      out[l.id] = c;
    }
    return out;
  }

  function thumbOf(img, b) {
    const c = makeCanvas(160, 90), g = c.getContext('2d');
    const s = Math.min(148 / b.w, 82 / b.h), w = b.w * s, h = b.h * s;
    g.imageSmoothingQuality = 'high';
    g.drawImage(resample(img, b.x, b.y, b.w, b.h, Math.max(1, Math.min(w, b.w)), Math.max(1, Math.min(h, b.h))), (160 - w) / 2, (90 - h) / 2, w, h);
    return c.toDataURL();
  }

  function buildScene(def, A) {
    const rt = {
      def, A, L: {}, order: ['bg', ...def.layers.map((l) => l.id)], pos: {}, rot: {}, visible: {},
      selected: def.layers[0].id, solo: null, relight: 0, scattered: false,
    };
    const night = def.relight ? buildNight(def, A) : {};
    const defs = [
      { id: 'bg', name: def.bgName, meta: def.bgMeta, rgba: false, drag: false },
      ...def.layers.map((l) => ({ ...l, meta: l.meta || 'NB 3 cut-out', rgba: true, drag: true })),
    ];
    for (const d of defs) {
      const a = A[d.id];
      const el = document.createElement('div');
      el.className = 'iso-layer';
      el.dataset.id = d.id;
      if (d.rgba) el.dataset.rgba = '';
      if (d.drag) el.dataset.drag = '';
      const frame = document.createElement('div');
      frame.className = 'iso-layer__frame';
      const day = new Image();
      day.className = 'iso-layer__day';
      day.alt = '';
      day.src = a.src;
      let nightEl = null;
      if (def.relight) {
        if (night[d.id]) nightEl = night[d.id];
        else { nightEl = new Image(); nightEl.alt = ''; nightEl.src = a.src; nightEl.style.filter = def.light.nightFilter || 'brightness(0.5)'; }
        nightEl.classList.add('iso-layer__night');
      }
      const tag = document.createElement('span');
      tag.className = 'iso-layer__tag';
      el.append(frame, day);
      if (nightEl) el.append(nightEl);
      el.append(tag);

      const entry = { def: d, el, day, night: nightEl, tag, alpha: null, bbox: { x: 0, y: 0, w: 1, h: 1 }, thumb: '', z: 0 };
      if (d.rgba) {
        entry.alpha = alphaMap(a.img, 320, 180);
        const b = alphaBounds(a.img, 0, 0, a.w, a.h, 30, 0.125);
        entry.bbox = { x: b.x / a.w, y: b.y / a.h, w: b.w / a.w, h: b.h / a.h };
        entry.thumb = thumbOf(a.img, b);
        const sel = document.createElement('div');
        sel.className = 'iso-sel';
        Object.assign(sel.style, { left: `${entry.bbox.x * 100}%`, top: `${entry.bbox.y * 100}%`, width: `${entry.bbox.w * 100}%`, height: `${entry.bbox.h * 100}%` });
        sel.innerHTML = `<span>${escHTML(d.name)} · ${b.w}×${b.h} RGBA</span>`;
        el.append(sel);
      } else {
        entry.thumb = thumbOf(a.img, { x: 0, y: 0, w: a.w, h: a.h });
      }
      rt.L[d.id] = entry;
      rt.pos[d.id] = { x: 0, y: 0 };
      rt.rot[d.id] = 0;
      rt.visible[d.id] = true;
    }
    return rt;
  }

  async function setScene(id) {
    ui.scenes.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.scene === id)));
    const req = ++G.req;
    if (id === 'svg') { setKind('svg'); return; }
    const def = ISO_SCENES.find((s) => s.id === id);
    if (!def) return;
    setKind('raster');
    if (cur?.def.id === id) return;
    if (!scenes[id]) {
      busy(`Loading ${def.label} · ${def.layers.length + 1} NB 3 layers`);
      const A = await loadAssets(sceneSpec(def));
      if (!scenes[id]) scenes[id] = buildScene(def, A);
    }
    if (req !== G.req) return;
    busy(null);
    mountScene(scenes[id]);
  }

  function mountScene(rt) {
    endDrag();
    cur = rt;
    stack.replaceChildren(...rt.order.map((id) => rt.L[id].el));
    board.dataset.scene = rt.def.id;
    ui.original.src = rt.A.master.src;
    ui.originalTag.textContent = rt.def.masterTag;
    const L = rt.def.light;
    ui.scrub.hidden = !L;
    ui.note.hidden = !!L;
    if (L) {
      ui.ticks.innerHTML = L.ticks.map((t) => `<span>${escHTML(t)}</span>`).join('');
      ui.relight.style.setProperty('--track', L.track);
      ui.relight.setAttribute('aria-label', `${L.ticks[0]} to ${L.ticks[2]}`);
      grade.style.background = L.grade;
      ui.relight.value = String(rt.relight);
      syncRange();
    } else {
      ui.note.innerHTML = `<span class="eyebrow">${escHTML(rt.def.note[0])}</span><b>${escHTML(rt.def.note[1])}</b>`;
    }
    setScatterUI(rt.scattered);
    applyOrder();
    applyVisibility();
    applyRelight(rt.relight);
    select(rt.selected);
  }

  function applyOrder() {
    const n = cur.order.length;
    const gap = Math.min(190, 600 / Math.max(1, n - 1));
    cur.order.forEach((id, i) => {
      const e = cur.L[id];
      stack.append(e.el); // DOM order = paint order (z-index is unreliable inside preserve-3d)
      e.z = (i - (n - 1) / 2) * gap;
      e.tag.classList.toggle('is-low', i % 2 === 1);
      e.tag.innerHTML = `<b>Z${i}</b> ${escHTML(e.def.name)} · ${e.def.rgba ? 'RGBA PNG' : 'Clean plate'}`;
      applyTransform(id);
    });
    renderPanel();
  }

  function applyTransform(id) {
    const e = cur.L[id], p = cur.pos[id], r = cur.rot[id] || 0;
    e.el.style.transform = `translate3d(${(p.x * 100).toFixed(3)}%, ${(p.y * 100).toFixed(3)}%, ${G.exploded ? e.z : 0}px) rotate(${r.toFixed(2)}deg)`;
  }

  const shown = (id) => cur.visible[id] && (!cur.solo || cur.solo === id);

  function applyVisibility() {
    for (const id of cur.order) cur.L[id].el.classList.toggle('is-hidden', !shown(id));
    board.toggleAttribute('data-solo', !!cur.solo && cur.L[cur.solo].def.rgba);
  }

  function hitTest(u, v) {
    for (let i = cur.order.length - 1; i >= 0; i--) {
      const id = cur.order[i], e = cur.L[id];
      if (!shown(id) || !e.def.drag) continue;
      const p = cur.pos[id];
      if (e.alpha.at(u - p.x, v - p.y) > 24) return id;
    }
    return null;
  }

  function boardUV(e) {
    const r = stack.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  }

  function select(id) {
    cur.selected = id;
    for (const key of Object.keys(cur.L)) cur.L[key].el.classList.toggle('is-selected', key === id);
    renderPanel();
  }

  function move(id, dir) {
    const i = cur.order.indexOf(id), j = i + dir;
    if (i < 0 || j < 0 || j >= cur.order.length) return;
    [cur.order[i], cur.order[j]] = [cur.order[j], cur.order[i]];
    applyOrder();
  }

  function setVisible(id, on) { cur.visible[id] = on; applyVisibility(); renderPanel(); }
  function setSolo(id) { cur.solo = cur.solo === id ? null : id; applyVisibility(); renderPanel(); }

  function setExploded(on) {
    G.exploded = on;
    board.toggleAttribute('data-exploded', on);
    setPressed(ui.explode, on);
    if (cur) for (const id of cur.order) applyTransform(id);
  }
  function setChecker(on) {
    G.checker = on;
    board.toggleAttribute('data-checker', on);
    setPressed(ui.checker, on);
  }
  function setCompare(on) { board.toggleAttribute('data-compare', on && G.kind === 'raster'); }

  function setScatterUI(on) {
    setPressed(ui.scatter, on);
    ui.scatter.firstChild.textContent = on ? 'Assemble' : 'Scatter';
  }

  /** Flies every cut-out away from the centre, or snaps them back into the photograph. */
  function setScatter(on) {
    if (!cur) return;
    endDrag();
    cur.scattered = on;
    setScatterUI(on);
    board.dataset.anim = on ? 'scatter' : 'assemble';
    const ids = cur.order.filter((id) => cur.L[id].def.drag);
    ids.forEach((id, i) => {
      const e = cur.L[id];
      e.el.style.transitionDelay = `${i * 70}ms`;
      if (on) {
        const b = e.bbox, cx = b.x + b.w / 2 - 0.5, cy = b.y + b.h / 2 - 0.5;
        const ang = Math.atan2(cy || 0.01, cx || 0.01) + (Math.random() - 0.5) * 0.9;
        const mag = 0.15 + Math.random() * 0.2;
        cur.pos[id] = { x: Math.cos(ang) * mag, y: Math.sin(ang) * mag * 0.7 };
        cur.rot[id] = (Math.random() - 0.5) * 24;
      } else {
        cur.pos[id] = { x: 0, y: 0 };
        cur.rot[id] = 0;
      }
      applyTransform(id);
    });
    clearTimeout(scatterTimer);
    const rt = cur;
    scatterTimer = setTimeout(() => {
      ids.forEach((id) => { rt.L[id].el.style.transitionDelay = ''; });
      delete board.dataset.anim;
      if (!on && rt === cur) {
        board.classList.remove('is-snap');
        void board.offsetWidth;
        board.classList.add('is-snap');
      }
    }, 950 + ids.length * 70);
  }

  function applyRelight(t) {
    if (!cur) return;
    cur.relight = t;
    const L = cur.def.light;
    if (!L) {
      for (const id of Object.keys(cur.L)) cur.L[id].day.style.filter = '';
      grade.style.opacity = '0';
      return;
    }
    const s = clamp(1 - Math.abs(t - 0.42) / 0.42, 0, 1); // golden / blue-hour peak
    const n = smoothstep(0.4, 0.92, t);                    // NB 3 relight target blend
    const filter = L.mid(s, n);
    for (const id of Object.keys(cur.L)) {
      const e = cur.L[id];
      e.day.style.filter = filter;
      if (e.night) e.night.style.opacity = n.toFixed(3);
    }
    grade.style.opacity = (s * L.gradeAmt * (1 - n * 0.6)).toFixed(3);
    ui.phase.textContent = t < 0.2 ? L.ticks[0] : t < 0.62 ? L.ticks[1] : L.ticks[2];
    const mins = Math.round(lerp(L.from, L.to, t)) % (24 * 60);
    ui.time.textContent = `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  }

  /** Snaps every layer back to exact pixel alignment (order, visibility and solo too). */
  function resetPositions() {
    if (!cur) return;
    endDrag();
    cur.order = ['bg', ...cur.def.layers.map((l) => l.id)];
    for (const id of Object.keys(cur.L)) { cur.pos[id] = { x: 0, y: 0 }; cur.rot[id] = 0; cur.visible[id] = true; }
    cur.solo = null;
    cur.scattered = false;
    setScatterUI(false);
    applyOrder();
    applyVisibility();
    select(cur.def.layers[0].id);
  }

  function renderPanel() {
    if (G.kind !== 'raster' || !cur) return;
    const def = cur.def;
    ui.eyebrow.textContent = `${def.label} · NB 3`;
    ui.title.textContent = `${cur.order.length} Raster Layers`;
    ui.chip.textContent = def.chip;
    ui.foot.innerHTML = 'Drag any cut-out on the canvas. <kbd>↑</kbd><kbd>↓</kbd> reorder · <b>S</b> solo · <kbd>Space</kbd> original.';
    list.innerHTML = '';
    for (let i = cur.order.length - 1; i >= 0; i--) {
      const id = cur.order[i], e = cur.L[id];
      const li = document.createElement('li');
      li.className = 'layer';
      li.setAttribute('aria-selected', String(cur.selected === id));
      li.innerHTML = `
        <button class="icon-btn" data-act="eye" aria-pressed="${cur.visible[id]}" aria-label="Toggle visibility">${cur.visible[id] ? ICON.eye : ICON.eyeOff}</button>
        <span class="layer__thumb"><img alt="" src="${e.thumb}"></span>
        <span class="layer__name"><b>${escHTML(e.def.name)}</b><small>Z${i} · ${escHTML(e.def.meta)}${e.def.rgba ? ' · <i>RGBA</i>' : ''}</small></span>
        <span class="layer__ctl">
          ${e.def.drag ? '' : `<span class="icon-btn" aria-hidden="true">${ICON.lock}</span>`}
          <button class="icon-btn icon-btn--solo" data-act="solo" aria-pressed="${cur.solo === id}" aria-label="Solo layer">S</button>
          <button class="icon-btn" data-act="up" aria-label="Move up">↑</button>
          <button class="icon-btn" data-act="down" aria-label="Move down">↓</button>
        </span>`;
      li.addEventListener('click', (ev) => {
        const act = ev.target.closest('[data-act]')?.dataset.act;
        if (act === 'eye') setVisible(id, !cur.visible[id]);
        else if (act === 'solo') setSolo(id);
        else if (act === 'up') move(id, 1);
        else if (act === 'down') move(id, -1);
        select(id);
      });
      list.append(li);
    }
  }

  function endDrag() {
    if (!G.drag || !cur) { G.drag = null; return; }
    cur.L[G.drag.id]?.el.classList.remove('is-dragging');
    G.drag = null;
    board.style.cursor = '';
  }

  function bindRaster() {
    board.addEventListener('pointerdown', (e) => {
      if (G.kind !== 'raster' || !cur || G.exploded || e.button !== 0) return;
      const [u, v] = boardUV(e);
      const id = hitTest(u, v);
      if (!id) return;
      select(id);
      G.drag = { id, u, v, ox: cur.pos[id].x, oy: cur.pos[id].y };
      cur.L[id].el.classList.add('is-dragging');
      board.setPointerCapture(e.pointerId);
      board.style.cursor = 'grabbing';
    });
    board.addEventListener('pointermove', (e) => {
      if (G.kind !== 'raster' || !cur || G.exploded) { if (G.kind === 'raster') board.style.cursor = ''; return; }
      const [u, v] = boardUV(e);
      if (G.drag) {
        const d = G.drag;
        cur.pos[d.id] = { x: clamp(d.ox + u - d.u, -0.9, 0.9), y: clamp(d.oy + v - d.v, -0.9, 0.9) };
        applyTransform(d.id);
      } else {
        board.style.cursor = hitTest(u, v) ? 'grab' : '';
      }
    });
    const end = (e) => {
      if (!G.drag) return;
      if (board.hasPointerCapture(e.pointerId)) board.releasePointerCapture(e.pointerId);
      endDrag();
    };
    board.addEventListener('pointerup', end);
    board.addEventListener('pointercancel', end);

    ui.explode.addEventListener('click', () => setExploded(!G.exploded));
    ui.scatter.addEventListener('click', () => setScatter(!cur?.scattered));
    ui.checker.addEventListener('click', () => setChecker(!G.checker));
    ui.reset.addEventListener('click', resetPositions);
    const off = () => setCompare(false);
    ui.compare.addEventListener('pointerdown', () => setCompare(true));
    ui.compare.addEventListener('pointerup', off);
    ui.compare.addEventListener('pointerleave', off);
    ui.compare.addEventListener('pointercancel', off);
    syncRange = bindRange(ui.relight, () => '', applyRelight);
  }

  // ── Hybrid / vector SVG studio (real NB 3 SVG_LAYERING files in a shadow root) ──
  const SVG = { docs: {}, raw: {}, cur: null, shadow: null, style: null, drag: null, editing: null, req: 0, hoverRaf: 0 };

  function svgShadow() {
    if (SVG.shadow) return SVG.shadow;
    SVG.shadow = ui.svgHost.attachShadow({ mode: 'open' });
    SVG.style = document.createElement('style');
    SVG.style.textContent = `
      :host { display: block; width: 100%; height: 100%; }
      svg { display: block; width: 100%; height: 100%; }
      svg > g[id] { transition: opacity 260ms; }
      svg.has-hl > g[id]:not(.is-hl) { opacity: 0.14; }
      svg > g.is-off { opacity: 0 !important; pointer-events: none; }
      .svg-ui, .svg-ui * { pointer-events: none; }
      .svg-sel-box { fill: rgb(92 225 230 / 0.07); stroke: #5CE1E6; stroke-width: 2; stroke-dasharray: 8 5; vector-effect: non-scaling-stroke; }
      .svg-sel-tag rect { fill: #5CE1E6; }
      .svg-sel-tag text { fill: #060608; font-family: "JetBrains Mono", ui-monospace, monospace; font-weight: 700; }
    `;
    SVG.shadow.append(SVG.style);
    return SVG.shadow;
  }

  function topGroup(st, el) {
    let n = el;
    while (n && n.parentNode && n.parentNode !== st.root) n = n.parentNode;
    return n && st.groups.includes(n) ? n : null;
  }
  const isLocked = (g) => /backdrop|background/i.test(g.id);

  function parseSvg(def, text) {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const el = doc.documentElement;
    if (el.nodeName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) throw new Error(`${def.file} could not be parsed`);
    // Sanitize: no scripts, handlers, foreign content or network references.
    doc.querySelectorAll('script, foreignObject, iframe, link').forEach((n) => n.remove());
    for (const n of doc.querySelectorAll('*')) {
      for (const at of [...n.attributes]) {
        const name = at.name.toLowerCase(), v = at.value.trim();
        if (name.startsWith('on') || /^javascript:/i.test(v)) n.removeAttribute(at.name);
        else if ((name === 'href' || name === 'xlink:href') && !v.startsWith('#') && !/^data:image\//i.test(v)) n.removeAttribute(at.name);
      }
    }
    // Strip external font imports; inline styles, colours and data:image plates stay intact.
    doc.querySelectorAll('style').forEach((s) => { s.textContent = s.textContent.replace(/@import[^;]*;?/g, '').replace(/@font-face\s*\{[^}]*\}/g, ''); });
    // Inline <use> references to text so every headline is a real, editable <text> node.
    for (const u of [...el.querySelectorAll('use')]) {
      if (u.closest('defs')) continue;
      const ref = (u.getAttribute('href') || u.getAttribute('xlink:href') || '').replace(/^#/, '');
      const target = ref ? doc.getElementById(ref) : null;
      if (!target || !(target.localName === 'text' || target.querySelector('text'))) continue;
      const clone = target.cloneNode(true);
      clone.removeAttribute('id');
      const wrap = doc.createElementNS(SVGNS, 'g');
      const ux = u.getAttribute('x'), uy = u.getAttribute('y');
      const tr = [u.getAttribute('transform'), ux || uy ? `translate(${ux || 0} ${uy || 0})` : ''].filter(Boolean).join(' ');
      if (tr) wrap.setAttribute('transform', tr);
      wrap.append(clone);
      u.replaceWith(wrap);
    }
    const orig = { width: el.getAttribute('width'), height: el.getAttribute('height'), par: el.getAttribute('preserveAspectRatio') };
    el.setAttribute('width', '100%');
    el.setAttribute('height', '100%');
    el.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    const rootEl = document.importNode(el, true);
    const groups = [...rootEl.children].filter((n) => n.localName === 'g' && n.id);
    const st = {
      def, text, bytes: text.length, root: rootEl, orig, groups, gCount: rootEl.querySelectorAll('g').length,
      off: new Set(), colors: new Map(), offsets: new Map(), base: new Map(), solo: null, selected: null,
      alpha: new Map(), alphaReady: false, texts: [], inputs: new Map(), sel: null,
    };
    for (const g of groups) st.base.set(g, g.getAttribute('transform') || '');
    for (const t of rootEl.querySelectorAll('text')) {
      if (t.closest('defs')) continue;
      const spans = [...t.querySelectorAll('tspan')].filter((s) => s.textContent.trim());
      for (const leaf of spans.length ? spans : [t]) {
        if (leaf.textContent.trim()) st.texts.push({ el: leaf, orig: leaf.textContent, group: topGroup(st, leaf) });
      }
    }
    const sel = document.createElementNS(SVGNS, 'g');
    sel.setAttribute('class', 'svg-ui');
    sel.style.display = 'none';
    sel.innerHTML = '<rect class="svg-sel-box"/><g class="svg-sel-tag"><rect/><text/></g>';
    rootEl.append(sel);
    st.sel = sel;
    return st;
  }

  /** Pixel alpha for every embedded raster plate, so clicks pass through transparent pixels. */
  async function buildSvgAlpha(st) {
    st.alphaReady = true;
    for (const im of st.root.querySelectorAll('image')) {
      const href = im.getAttribute('href') || im.getAttribute('xlink:href') || '';
      if (!href.startsWith('data:image')) continue;
      const img = new Image();
      img.src = href;
      try { await img.decode(); } catch { continue; }
      const iw = parseFloat(im.getAttribute('width')) || img.naturalWidth, ih = parseFloat(im.getAttribute('height')) || img.naturalHeight;
      const ix = parseFloat(im.getAttribute('x')) || 0, iy = parseFloat(im.getAttribute('y')) || 0;
      const map = alphaMap(img, 256, Math.max(1, Math.round((256 * ih) / iw)));
      const b = alphaBounds(img, 0, 0, img.naturalWidth, img.naturalHeight, 30, 0.125);
      st.alpha.set(im, {
        map, ix, iy, iw, ih,
        bbox: { x: ix + (b.x / img.naturalWidth) * iw, y: iy + (b.y / img.naturalHeight) * ih, w: (b.w / img.naturalWidth) * iw, h: (b.h / img.naturalHeight) * ih },
      });
    }
  }

  function imagesOf(st, node) {
    const out = [];
    const visit = (n, depth) => {
      if (depth > 8) return;
      const tag = n.localName;
      if (tag === 'image') out.push(n);
      else if (tag === 'use') {
        const ref = (n.getAttribute('href') || n.getAttribute('xlink:href') || '').replace(/^#/, '');
        const t = ref ? st.root.querySelector(`#${CSS.escape(ref)}`) : null;
        if (t) visit(t, depth + 1);
      } else for (const c of n.children) visit(c, depth + 1);
    };
    visit(node, 0);
    return out;
  }

  function svgPoint(st, cx, cy) {
    const m = st.root.getScreenCTM();
    return m ? new DOMPoint(cx, cy).matrixTransform(m.inverse()) : { x: 0, y: 0 };
  }

  function svgHit(cx, cy) {
    const st = SVG.cur;
    if (!st || !SVG.shadow) return null;
    const pt = svgPoint(st, cx, cy);
    for (const el of SVG.shadow.elementsFromPoint(cx, cy)) {
      if (el === st.root || !st.root.contains(el)) continue;
      const g = topGroup(st, el);
      if (!g || st.off.has(g.id)) continue;
      if (el.localName === 'image' || el.localName === 'use') {
        const imgs = imagesOf(st, el);
        if (imgs.length) {
          const o = st.offsets.get(g.id) || { x: 0, y: 0 };
          const solid = imgs.some((im) => {
            const a = st.alpha.get(im);
            return !a || a.map.at((pt.x - o.x - a.ix) / a.iw, (pt.y - o.y - a.iy) / a.ih) > 24;
          });
          if (!solid) continue;
        }
      }
      return { g, el };
    }
    return null;
  }

  function applySvgOffset(st, g) {
    const o = st.offsets.get(g.id), base = st.base.get(g);
    if (!o || (!o.x && !o.y)) { if (base) g.setAttribute('transform', base); else g.removeAttribute('transform'); return; }
    g.setAttribute('transform', `translate(${o.x.toFixed(1)}, ${o.y.toFixed(1)})${base ? ` ${base}` : ''}`);
  }

  function groupBox(st, g) {
    let box = null;
    const add = (b) => {
      if (!b || !b.w || !b.h) return;
      if (!box) { box = { ...b }; return; }
      const x1 = Math.max(box.x + box.w, b.x + b.w), y1 = Math.max(box.y + box.h, b.y + b.h);
      box.x = Math.min(box.x, b.x); box.y = Math.min(box.y, b.y); box.w = x1 - box.x; box.h = y1 - box.y;
    };
    const imgs = imagesOf(st, g);
    try {
      if (imgs.length) {
        for (const im of imgs) add(st.alpha.get(im)?.bbox);
        for (const t of g.querySelectorAll('text')) { const b = t.getBBox(); add({ x: b.x, y: b.y, w: b.width, h: b.height }); }
      } else {
        const b = g.getBBox();
        add({ x: b.x, y: b.y, w: b.width, h: b.height });
      }
    } catch { /* not rendered yet */ }
    return box;
  }

  function updateSvgSel() {
    const st = SVG.cur;
    if (!st) return;
    const g = st.groups.find((x) => x.id === st.selected);
    const box = g && !st.off.has(g.id) ? groupBox(st, g) : null;
    if (!box) { st.sel.style.display = 'none'; return; }
    st.sel.style.display = '';
    const o = st.offsets.get(g.id) || { x: 0, y: 0 };
    const sc = st.root.getScreenCTM()?.a || 1;
    const [rect, tag] = st.sel.children;
    const x = box.x + o.x, y = box.y + o.y;
    rect.setAttribute('x', x); rect.setAttribute('y', y); rect.setAttribute('width', box.w); rect.setAttribute('height', box.h);
    const [tr, tt] = tag.children;
    const fs = 11 / sc, th = 19 / sc, pad = 6 / sc;
    const ty = y - th - 3 / sc < 0 ? y + 3 / sc : y - th - 3 / sc;
    tt.textContent = `${prettyId(g.id)} · <g> · ${Math.round(box.w)}×${Math.round(box.h)}`;
    tt.setAttribute('font-size', fs.toFixed(2));
    tt.setAttribute('x', x + pad);
    tt.setAttribute('y', ty + th / 2 + fs * 0.36);
    const tw = tt.getComputedTextLength();
    tr.setAttribute('x', x); tr.setAttribute('y', ty); tr.setAttribute('width', tw + pad * 2); tr.setAttribute('height', th);
  }

  async function setSvg(id) {
    const def = ISO_SVGS.find((s) => s.id === id);
    if (!def) return;
    for (const b of $$('button', ui.svgPills)) b.setAttribute('aria-checked', String(b.dataset.svg === id));
    const req = ++SVG.req;
    closeEditor();
    SVG.drag = null;
    let st = SVG.docs[id];
    if (!st) {
      busy(`Loading ${def.file.split('/').pop()}`);
      try {
        if (!SVG.raw[id]) {
          const res = await fetch(ASSET_ROOT + def.file);
          if (!res.ok) throw new Error(String(res.status));
          SVG.raw[id] = await res.text();
        }
        st = SVG.docs[id] || (SVG.docs[id] = parseSvg(def, SVG.raw[id]));
      } catch (err) {
        console.warn('[demos] svg load failed', err);
        if (req === SVG.req) busy(null);
        toast(`Could not load ${def.file}`, 'warn');
        return;
      }
    }
    if (req !== SVG.req) return;
    busy(null);
    mountSvg(st);
  }

  function mountSvg(st) {
    svgShadow().replaceChildren(SVG.style, st.root);
    SVG.cur = st;
    if (!st.alphaReady) buildSvgAlpha(st).then(() => { if (SVG.cur === st) updateSvgSel(); });
    renderSvgPanel();
    renderSvgTexts();
    updateSvgSel();
  }

  function svgSelect(id) {
    const st = SVG.cur;
    if (!st) return;
    st.selected = id;
    updateSvgSel();
    renderSvgPanel();
  }
  function svgSolo(id) {
    const st = SVG.cur;
    st.solo = st.solo === id ? null : id;
    st.root.classList.toggle('has-hl', !!st.solo);
    for (const g of st.groups) g.classList.toggle('is-hl', g.id === st.solo);
    renderSvgPanel();
  }
  function svgToggle(id) {
    const st = SVG.cur;
    if (st.off.has(id)) st.off.delete(id); else st.off.add(id);
    st.groups.find((g) => g.id === id)?.classList.toggle('is-off', st.off.has(id));
    updateSvgSel();
    renderSvgPanel();
  }
  function svgRecolor(id) {
    const st = SVG.cur, g = st.groups.find((x) => x.id === id);
    if (!g) return;
    const next = PALETTE[(PALETTE.indexOf(st.colors.get(id) || 'orig') + 1) % PALETTE.length];
    st.colors.set(id, next);
    for (const n of g.querySelectorAll('rect, path, circle, ellipse, polygon, polyline, line, text, tspan')) {
      n.style.removeProperty('fill'); n.style.removeProperty('stroke');
      if (next === 'orig') continue;
      const cs = getComputedStyle(n);
      if (cs.fill && cs.fill !== 'none') n.style.fill = next;
      else if (cs.stroke && cs.stroke !== 'none') n.style.stroke = next;
    }
    renderSvgPanel();
  }

  function renderSvgPanel() {
    if (G.kind !== 'svg') return;
    const st = SVG.cur;
    if (!st) {
      ui.eyebrow.textContent = 'NB 3 SVG_LAYERING';
      ui.title.textContent = 'Hybrid SVG';
      ui.chip.textContent = '6 files';
      list.innerHTML = '';
      return;
    }
    ui.eyebrow.textContent = `NB 3 SVG_LAYERING · ${fmtBytes(st.bytes)} XML`;
    ui.title.textContent = st.def.title;
    ui.chip.textContent = `${st.gCount} <g> · ${st.texts.length} text`;
    ui.foot.innerHTML = 'Drag any <code>&lt;g&gt;</code> on the canvas. <b>Double-click a headline</b> to rewrite it, or type below.';
    list.innerHTML = '';
    for (const g of [...st.groups].reverse()) {
      const id = g.id, on = !st.off.has(id), color = st.colors.get(id) || 'orig';
      const raster = imagesOf(st, g).length > 0;
      const vector = !!g.querySelector('rect, path, circle, ellipse, polygon, polyline, line, text');
      const kindTag = raster ? (g.querySelector('text') ? 'hybrid' : 'photo plate') : (g.querySelector('text') ? 'live text' : 'vector');
      const li = document.createElement('li');
      li.className = 'layer layer--svg';
      li.setAttribute('aria-selected', String(st.selected === id));
      li.innerHTML = `
        <button class="icon-btn" data-act="eye" aria-pressed="${on}" aria-label="Toggle visibility">${on ? ICON.eye : ICON.eyeOff}</button>
        ${vector ? `<button class="icon-btn" data-act="color" aria-label="Recolor"><span class="swatch" data-c="${color === 'orig' ? 'orig' : ''}" style="--c:${color}"></span></button>` : '<span class="icon-btn" aria-hidden="true"></span>'}
        <span class="layer__name"><b>${escHTML(prettyId(id))}</b><small style="text-transform:none">&lt;g id="${escHTML(id)}"&gt; · <i>${kindTag}</i> · ${g.querySelectorAll('*').length} nodes</small></span>
        <span class="layer__ctl">
          ${isLocked(g) ? `<span class="icon-btn" aria-hidden="true">${ICON.lock}</span>` : ''}
          <button class="icon-btn icon-btn--solo" data-act="solo" aria-pressed="${st.solo === id}" aria-label="Solo layer">S</button>
        </span>`;
      li.addEventListener('click', (ev) => {
        const act = ev.target.closest('[data-act]')?.dataset.act;
        if (act === 'eye') svgToggle(id);
        else if (act === 'color') svgRecolor(id);
        else if (act === 'solo') svgSolo(id);
        else svgSelect(id);
      });
      list.append(li);
    }
  }

  function renderSvgTexts() {
    const st = SVG.cur;
    ui.textList.innerHTML = '';
    st.inputs = new Map();
    if (!st.texts.length) { ui.textList.innerHTML = '<p class="texts__empty">Pure vector file · no live text nodes.</p>'; return; }
    for (const t of st.texts) {
      const row = document.createElement('label');
      row.className = 'text-row';
      const tag = document.createElement('span');
      tag.textContent = t.group ? prettyId(t.group.id) : 'text';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.spellcheck = false;
      inp.value = t.el.textContent;
      inp.addEventListener('input', () => setSvgText(t, inp.value, inp));
      inp.addEventListener('focus', () => { if (t.group && st.selected !== t.group.id) svgSelect(t.group.id); });
      row.append(tag, inp);
      ui.textList.append(row);
      st.inputs.set(t.el, inp);
    }
  }

  function setSvgText(t, value, from) {
    t.el.textContent = value;
    const inp = SVG.cur?.inputs.get(t.el);
    if (inp && inp !== from) inp.value = value;
    if (SVG.editing?.t === t && from !== ui.svgEdit) ui.svgEdit.value = value;
    updateSvgSel();
    placeEditor();
  }

  function openEditor(t) {
    SVG.editing = { t, before: t.el.textContent };
    if (t.group) svgSelect(t.group.id);
    ui.svgEdit.hidden = false;
    ui.svgEdit.value = t.el.textContent;
    placeEditor();
    ui.svgEdit.focus();
    ui.svgEdit.select();
  }
  function placeEditor() {
    if (!SVG.editing) return;
    const r = SVG.editing.t.el.getBoundingClientRect(), br = board.getBoundingClientRect();
    const w = Math.max(240, Math.min(br.width - 16, r.width + 90));
    const left = clamp(r.left - br.left - 8, 8, Math.max(8, br.width - w - 8));
    const top = r.top - br.top - 76 < 8 ? r.bottom - br.top + 12 : r.top - br.top - 76;
    Object.assign(ui.svgEdit.style, { left: `${left}px`, top: `${top}px`, width: `${w}px` });
  }
  function closeEditor(revert = false) {
    const ed = SVG.editing;
    if (!ed) return;
    SVG.editing = null;
    if (revert) setSvgText(ed.t, ed.before);
    ui.svgEdit.hidden = true;
  }

  function downloadSvg() {
    const st = SVG.cur;
    if (!st) return;
    const clone = st.root.cloneNode(true);
    clone.querySelectorAll('.svg-ui').forEach((n) => n.remove());
    clone.classList.remove('has-hl');
    for (const g of clone.children) {
      if (g.localName !== 'g' || !g.id) continue;
      if (st.off.has(g.id)) g.setAttribute('display', 'none');
      g.classList.remove('is-hl', 'is-off');
      if (!g.getAttribute('class')) g.removeAttribute('class');
    }
    if (!clone.getAttribute('class')) clone.removeAttribute('class');
    for (const [k2, v] of [['width', st.orig.width], ['height', st.orig.height], ['preserveAspectRatio', st.orig.par]]) {
      if (v) clone.setAttribute(k2, v); else clone.removeAttribute(k2);
    }
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(clone)}`;
    const name = `${st.def.id}-edited.svg`;
    downloadBlob(new Blob([xml], { type: 'image/svg+xml' }), name);
    toast(`Downloaded ${name} · ${fmtBytes(xml.length)}`);
  }

  function resetSvg() {
    const st = SVG.cur;
    if (!st) return;
    closeEditor();
    const fresh = parseSvg(st.def, st.text);
    const oldImgs = [...st.root.querySelectorAll('image')], newImgs = [...fresh.root.querySelectorAll('image')];
    oldImgs.forEach((im, i) => { const a = st.alpha.get(im); if (a && newImgs[i]) fresh.alpha.set(newImgs[i], a); });
    fresh.alphaReady = st.alphaReady;
    SVG.docs[st.def.id] = fresh;
    mountSvg(fresh);
    toast('Reset to the original NB 3 SVG');
  }

  function bindSvg() {
    ui.svgPills.innerHTML = ISO_SVGS.map((s) => `<button data-svg="${s.id}" aria-checked="false">${escHTML(s.label)}</button>`).join('');
    for (const b of $$('button', ui.svgPills)) b.addEventListener('click', () => setSvg(b.dataset.svg));
    ui.svgDownload.addEventListener('click', downloadSvg);
    ui.svgReset.addEventListener('click', resetSvg);

    const host = ui.svgHost;
    host.addEventListener('pointerdown', (e) => {
      if (G.kind !== 'svg' || !SVG.cur || e.button !== 0) return;
      const st = SVG.cur, hit = svgHit(e.clientX, e.clientY);
      if (!hit) { svgSelect(null); return; }
      if (st.selected !== hit.g.id) svgSelect(hit.g.id);
      if (isLocked(hit.g)) return;
      const pt = svgPoint(st, e.clientX, e.clientY), o = st.offsets.get(hit.g.id) || { x: 0, y: 0 };
      SVG.drag = { g: hit.g, sx: pt.x, sy: pt.y, ox: o.x, oy: o.y };
      host.setPointerCapture(e.pointerId);
      host.style.cursor = 'grabbing';
    });
    host.addEventListener('pointermove', (e) => {
      const st = SVG.cur;
      if (G.kind !== 'svg' || !st) return;
      if (SVG.drag) {
        const d = SVG.drag, pt = svgPoint(st, e.clientX, e.clientY);
        st.offsets.set(d.g.id, { x: d.ox + pt.x - d.sx, y: d.oy + pt.y - d.sy });
        applySvgOffset(st, d.g);
        updateSvgSel();
        placeEditor();
        return;
      }
      if (SVG.hoverRaf) return;
      const { clientX, clientY } = e;
      SVG.hoverRaf = requestAnimationFrame(() => {
        SVG.hoverRaf = 0;
        if (SVG.drag || SVG.cur !== st) return;
        const hit = svgHit(clientX, clientY);
        host.style.cursor = hit ? (isLocked(hit.g) ? 'pointer' : 'grab') : '';
      });
    });
    const end = (e) => {
      if (!SVG.drag) return;
      if (host.hasPointerCapture(e.pointerId)) host.releasePointerCapture(e.pointerId);
      SVG.drag = null;
      host.style.cursor = '';
    };
    host.addEventListener('pointerup', end);
    host.addEventListener('pointercancel', end);
    host.addEventListener('dblclick', (e) => {
      const st = SVG.cur;
      if (G.kind !== 'svg' || !st) return;
      for (const el of SVG.shadow.elementsFromPoint(e.clientX, e.clientY)) {
        if (el.localName !== 'text' && el.localName !== 'tspan') continue;
        let t = st.texts.find((x) => x.el === el);
        if (!t) {
          const cands = st.texts.filter((x) => el.contains(x.el) || x.el.contains(el));
          t = cands.find((x) => { const r = x.el.getBoundingClientRect(); return e.clientY >= r.top && e.clientY <= r.bottom; }) || cands[0];
        }
        if (t) { e.preventDefault(); openEditor(t); return; }
      }
    });

    ui.svgEdit.addEventListener('input', () => { if (SVG.editing) setSvgText(SVG.editing.t, ui.svgEdit.value, ui.svgEdit); });
    ui.svgEdit.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); closeEditor(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeEditor(true); }
    });
    ui.svgEdit.addEventListener('blur', () => closeEditor());
    new ResizeObserver(() => { if (G.kind === 'svg') { updateSvgSel(); placeEditor(); } }).observe(board);
  }

  function setKind(kind) {
    G.kind = kind;
    board.dataset.kind = kind;
    stageEl.dataset.kind = kind;
    ui.texts.hidden = kind !== 'svg';
    if (kind === 'svg') {
      setCompare(false);
      endDrag();
      if (!SVG.cur && !SVG.req) setSvg(ISO_SVGS[0].id);
      renderSvgPanel();
    } else {
      closeEditor();
      renderPanel();
    }
  }

  return {
    async mount(progress) {
      const def = ISO_SCENES[0];
      const A = await loadAssets(sceneSpec(def), progress);
      scenes[def.id] = buildScene(def, A);
      bindRaster();
      bindSvg();
      for (const b of ui.scenes) b.addEventListener('click', () => setScene(b.dataset.scene));
      mountScene(scenes[def.id]);
      // Warm the other scenes in idle time so switching on camera is instant.
      const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1200));
      idle(() => ISO_SCENES.slice(1).forEach((d) => Object.values(sceneSpec(d)).forEach((c) => loadImage(c))));
    },
    start() {},
    stop() { setCompare(false); },
    onKey(e, down) {
      if (e.target?.type === 'range' && e.key.startsWith('Arrow')) return;
      const key = e.key.toLowerCase();
      if (G.kind === 'svg') {
        if (down && key === 'escape') svgSelect(null);
        return;
      }
      if (e.code === 'Space') { e.preventDefault(); setCompare(down); return; }
      if (!down || e.repeat || !cur) return;
      if (key === 'arrowup' && cur.selected) { e.preventDefault(); move(cur.selected, 1); }
      else if (key === 'arrowdown' && cur.selected) { e.preventDefault(); move(cur.selected, -1); }
      else if (key === 'e') setExploded(!G.exploded);
      else if (key === 'a') setChecker(!G.checker);
      else if (key === 's') setScatter(!cur.scattered);
    },
    debug: () => ({ G, cur, SVG, setScene, setSvg }),
  };
}

// ═══ 5 · Demo 04 — 2.5D scroll-storytelling parallax site ════════════════════
function createParallax(root) {
  const scroller = $('#para-scroller', root), sticky = $('#para-sticky', root), scene = $('#para-scene', root);
  const layer = Object.fromEntries($$('.para__layer', root).map((el) => [el.dataset.z, el]));
  const title = $('.para__title', root), bar = $('#para-bar', root), alt = $('#para-alt', root), hint = $('#para-hint', root);
  const chapters = $$('.chapter', root).map((el) => ({ el, at: +el.dataset.at }));
  const ui = { glide: $('#para-glide', root), xray: $('#para-xray', root), top: $('#para-top', root) };
  const Z = { far: -380, type: -130, mid: 130, near: 380 };

  let running = false, raf = 0, last = 0;
  let p = 0, xa = 0, xaTarget = 0;
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  let cw = 1, ch = 1, th = 1;
  let glide = null, gliding = false;

  function measure() {
    const h = root.clientHeight;
    scroller.style.setProperty('--stage-h', `${h}px`);
    cw = sticky.clientWidth || 1; ch = h || 1; th = title.offsetHeight || 1;
  }

  const progress = () => {
    const max = scroller.scrollHeight - scroller.clientHeight;
    return max > 0 ? clamp(scroller.scrollTop / max, 0, 1) : 0;
  };

  function glideTo(to, dur) {
    return new Promise((resolve) => { glide = { from: scroller.scrollTop, to, t0: performance.now(), dur, resolve }; });
  }
  function cancelGlide() {
    if (glide) { const r = glide.resolve; glide = null; r(false); }
    setGliding(false);
  }
  function setGliding(on) {
    gliding = on;
    setPressed(ui.glide, on);
    ui.glide.firstChild.textContent = on ? 'Stop Glide' : 'Auto-Glide Cinema Scroll';
  }
  async function toggleGlide() {
    if (gliding) { cancelGlide(); return; }
    setGliding(true);
    const max = scroller.scrollHeight - scroller.clientHeight;
    if (scroller.scrollTop > max * 0.97) {
      if (!(await glideTo(0, 1600))) return;
    }
    const remaining = 1 - scroller.scrollTop / Math.max(1, max);
    const ok = await glideTo(max, 4000 + 15000 * remaining);
    if (ok) setGliding(false);
  }
  function toggleXray() {
    xaTarget = xaTarget ? 0 : 1;
    setPressed(ui.xray, !!xaTarget);
  }

  function frame(dt, now) {
    if (glide) {
      const k = clamp((now - glide.t0) / glide.dur, 0, 1);
      scroller.scrollTop = glide.from + (glide.to - glide.from) * easeInOutSine(k);
      if (k >= 1) { const r = glide.resolve; glide = null; r(true); }
    }
    p = damp(p, progress(), 12, dt);
    xa = damp(xa, xaTarget, 4.5, dt);
    if (Math.abs(xa - xaTarget) < 0.001) xa = xaTarget;
    mouse.x = damp(mouse.x, mouse.tx, 4, dt);
    mouse.y = damp(mouse.y, mouse.ty, 4, dt);

    const ep = smoothstep(0, 1, p);
    const s = cw / 1920;
    const keep = 1 - xa; // X-ray flattens the parallax into clean cards
    const tilt = (depth) => [mouse.x * depth * s, mouse.y * depth * 0.6 * s];
    const put = (el, ty, scale, depth, z) => {
      const [mx, my] = tilt(depth);
      el.style.transform = `translate3d(${(mx * keep).toFixed(2)}px, ${(ty * keep + my * keep).toFixed(2)}px, ${(z * xa * s).toFixed(1)}px) scale(${lerp(scale, 1, xa).toFixed(4)})`;
    };
    put(layer.far, -0.015 * ch * p, 1 + 0.42 * ep, 8, Z.far);
    put(layer.type, 0, 1, 14, Z.type);
    put(layer.mid, 0.24 * ch * ep, 1 + 0.16 * ep, 24, Z.mid);
    put(layer.near, -0.02 * ch * p, 1 + 0.78 * Math.pow(ep, 1.3), 42, Z.near);

    // Headline rises from behind the ridge into the sky.
    const rise = easeOutCubic(clamp(p / 0.62, 0, 1));
    const cy = lerp(0.8, 0.27, rise) * ch - th / 2;
    title.style.transform = `translate3d(0, ${cy.toFixed(1)}px, 0) scale(${lerp(0.94, 1, rise).toFixed(4)})`;

    scene.style.transform = `rotateX(${(10 * xa).toFixed(3)}deg) rotateY(${(-30 * xa).toFixed(3)}deg) scale(${(1 - 0.46 * xa).toFixed(4)})`;
    sticky.style.setProperty('--xa', xa.toFixed(3));

    for (const c of chapters) {
      const d = (p - c.at) / 0.12;
      const o = (1 - smoothstep(0.55, 1, Math.abs(d))) * (1 - xa);
      c.el.style.opacity = o.toFixed(3);
      c.el.style.transform = `translate3d(0, ${(-d * 36).toFixed(1)}px, 0)`;
    }
    bar.style.transform = `scaleY(${p.toFixed(4)})`;
    alt.textContent = `ALT ${fmtInt(p * 3776)} M`;
    hint.classList.toggle('is-gone', p > 0.02 || xa > 0.05);
    ui.top.hidden = p < 0.05;
  }

  function loop(now) {
    if (!running) return;
    const dt = Math.min(1 / 30, (now - last) / 1000);
    last = now;
    frame(dt, now);
    raf = requestAnimationFrame(loop);
  }

  return {
    async mount(progressCb) {
      const A = await loadAssets(ASSET_SPECS.parallax, progressCb);
      bindAssetImages(root, A);
      scroller.tabIndex = -1;
      new ResizeObserver(measure).observe(root);
      measure();
      sticky.addEventListener('pointermove', (e) => {
        const r = sticky.getBoundingClientRect();
        mouse.tx = ((e.clientX - r.left) / r.width) * 2 - 1;
        mouse.ty = ((e.clientY - r.top) / r.height) * 2 - 1;
      });
      sticky.addEventListener('pointerleave', () => { mouse.tx = mouse.ty = 0; });
      scroller.addEventListener('wheel', () => { if (gliding) cancelGlide(); }, { passive: true });
      scroller.addEventListener('touchmove', () => { if (gliding) cancelGlide(); }, { passive: true });
      ui.glide.addEventListener('click', toggleGlide);
      ui.xray.addEventListener('click', toggleXray);
      ui.top.addEventListener('click', async () => { cancelGlide(); await glideTo(0, 1400); });
      ui.top.hidden = true;
    },
    start() {
      if (running) return;
      running = true; last = performance.now();
      measure();
      scroller.focus({ preventScroll: true });
      raf = requestAnimationFrame(loop);
    },
    stop() { running = false; cancelAnimationFrame(raf); cancelGlide(); },
    onKey(e, down) {
      if (!down || e.repeat) return;
      const key = e.key.toLowerCase();
      if (key === 'g') toggleGlide();
      else if (key === 'x') toggleXray();
      else if (['arrowdown', 'arrowup', 'pagedown', 'pageup', ' ', 'home', 'end'].includes(key) && gliding) cancelGlide();
    },
  };
}

// ═══ 6 · Boot ════════════════════════════════════════════════════════════════
Shell.register('sprite', createSpriteGame, 'Loading 13 NB 3 sprite sheets · 3 biomes');
Shell.register('relight', createRelighter, 'Loading albedo · depth · normal');
Shell.register('layers', createLayerLab, 'Loading NB 3 decomposed layers');
Shell.register('parallax', createParallax, 'Loading NB 3 depth plates');
Shell.init();
