/* ATELIER stage engine.
 * Every visual state is a pure function of scroll progress p (0..1), plus a
 * pointer offset and the X-Ray amount. Sections:
 *   1. Config     timeline, scenes, per-plane motion
 *   2. Geometry   shared 16:9 overscan frame
 *   3. Render     transforms, edge clamps, wipes, culling, header ink
 *   4. Input      scroll smoothing, pointer, keyboard, auto-glide
 *   5. Dialogs    Layer Inspector, Concept Archive, viewing request
 *   6. Boot + QA  loader gate, ?p, ?screenshot, ?reducedMotion, ?xray
 */
(() => {
  'use strict';

  // ---------------------------------------------------------------- 1. Config

  const params = new URLSearchParams(location.search);
  const QA = params.get('screenshot') === '1';
  const REDUCED =
    params.get('reducedMotion') === '1' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const FINE_POINTER = matchMedia('(pointer: fine)').matches && !REDUCED;

  // Wipes: one-way physical props. Column travels right to left, beam bottom to top.
  const WIPES = [
    { from: 's1', to: 's2', kind: 'column', a: 0.15, b: 0.22 },
    { from: 's2', to: 's3', kind: 'beam', a: 0.38, b: 0.45 },
    { from: 's3', to: 's4', kind: 'column', a: 0.6, b: 0.67 },
    { from: 's4', to: 's5', kind: 'beam', a: 0.82, b: 0.89 },
  ];

  // Opaque spine of each prop, as a fraction of its 16:9 frame (from alpha maps).
  const COLUMN_SPINE = 0.312; // of frame width, centered
  const BEAM_SPINE = 0.334; // of frame height, centered

  // Camera truck during a wipe, as a fraction of the frame, scaled by plane depth k.
  const TRUCK_X = 0.2;
  const TRUCK_Y = 0.26;

  // Plane presets. x in frame widths, y in frame heights, s = scale about center.
  // anchors: frame edges where the cutout is cut off (l, r, t, b). Only inward
  // travel across those edges is clamped; outward tucking stays free.
  const P = (k, from, to, anchors, px, py) => ({ k, from, to, anchors, px, py });
  const SCENES = [
    {
      id: 's1', ink: 'light', name: 'Porsche 911 GT3 RS', place: 'Weissach wind tunnel',
      planes: {
        scene: P(0.2, [0, 0, 1.04], [0, -0.012, 1.1], 'lrtb', 0.004, 0.004),
        type: P(0.5, [0, 0, 1], [0, -0.03, 1], '', -0.002, -0.002),
        mid: P(0.65, [0, 0, 1], [0.018, 0.035, 1.045], 'rb', -0.007, -0.006),
        near: P(1, [0, 0, 1.08], [-0.06, 0, 1.14], 'ltb', -0.016, -0.01),
      },
    },
    {
      id: 's2', ink: 'light', name: 'Leica M11', place: 'Wetzlar studio',
      planes: {
        scene: P(0.2, [0.008, 0, 1.06], [-0.008, -0.01, 1.1], 'lrtb', 0.004, 0.004),
        type: P(0.5, [0, 0.012, 1], [0, -0.018, 1], '', -0.002, -0.002),
        mid: P(0.65, [0.012, 0.006, 1], [-0.012, -0.008, 1.025], '', -0.007, -0.006),
        near: P(1, [0, 0.02, 1.05], [-0.035, 0.05, 1.1], 'lb', -0.016, -0.012),
      },
    },
    {
      id: 's3', ink: 'dark', name: 'Rimowa Original Cabin', place: 'Cologne limestone gallery',
      planes: {
        scene: P(0.2, [-0.008, 0, 1.06], [0.008, -0.01, 1.1], 'lrtb', 0.004, 0.004),
        type: P(0.5, [0, 0.012, 1], [0, -0.018, 1], '', -0.002, -0.002),
        mid: P(0.65, [-0.012, 0.006, 1], [0.012, -0.008, 1.025], '', -0.007, -0.006),
        near: P(1, [0, 0, 1.1], [0.045, 0, 1.14], 'rtb', -0.016, -0.008),
      },
    },
    {
      id: 's4', ink: 'dark', name: 'Teenage Engineering OP-1 Field', place: 'Stockholm concrete studio',
      planes: {
        scene: P(0.2, [0, 0.006, 1.06], [0, -0.01, 1.1], 'lrtb', 0.004, 0.004),
        type: P(0.5, [0, 0.012, 1], [0, -0.018, 1], '', -0.002, -0.002),
        mid: P(0.65, [0.008, 0.01, 1], [0.03, 0.035, 1.035], 'rb', -0.007, -0.006),
        near: P(1, [0, 0.02, 1.05], [-0.045, 0.055, 1.1], 'lb', -0.016, -0.012),
      },
    },
    {
      id: 's5', ink: 'light', name: 'Rolex Submariner', place: 'Geneva watchmaker vault',
      planes: {
        scene: P(0.2, [0, 0, 1.04], [0, -0.008, 1.08], 'lrtb', 0.004, 0.004),
        type: P(0.5, [0, 0.012, 1], [0, -0.006, 1], '', -0.002, -0.002),
        mid: P(0.65, [0.012, 0.025, 1], [0, 0.004, 1.03], 'rb', -0.007, -0.006),
        near: P(1, [-0.012, 0.075, 1.06], [0, 0.055, 1.08], 'lb', -0.016, -0.012),
      },
    },
  ];
  const PLANE_ORDER = ['scene', 'type', 'mid', 'near'];
  const SCENE_BY_ID = Object.fromEntries(SCENES.map((s) => [s.id, s]));

  // Each scene lives from its entry wipe start to its exit wipe end.
  SCENES.forEach((s, i) => {
    s.life = [i === 0 ? 0 : WIPES[i - 1].a, i === SCENES.length - 1 ? 1 : WIPES[i].b];
    s.inWipe = i > 0 ? WIPES[i - 1] : null;
    s.outWipe = i < SCENES.length - 1 ? WIPES[i] : null;
  });

  // ------------------------------------------------------------ 2. Geometry

  const OVERSCAN = 1.08;
  const geo = { vw: 0, vh: 0, fw: 0, fh: 0, fx: 0, fy: 0 };
  const root = document.documentElement;

  function measure() {
    geo.vw = innerWidth;
    geo.vh = innerHeight;
    geo.fw = Math.max(geo.vw, (geo.vh * 16) / 9) * OVERSCAN;
    geo.fh = (geo.fw * 9) / 16;
    geo.fx = (geo.vw - geo.fw) / 2;
    geo.fy = (geo.vh - geo.fh) / 2;
    const s = root.style;
    s.setProperty('--fw', `${geo.fw}px`);
    s.setProperty('--fh', `${geo.fh}px`);
    s.setProperty('--fx', `${geo.fx}px`);
    s.setProperty('--fy', `${geo.fy}px`);
    s.setProperty('--vl', `${-geo.fx}px`);
    s.setProperty('--vt', `${-geo.fy}px`);
    measureChrome();
  }

  // -------------------------------------------------------------- 3. Render

  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (e0, e1, v) => {
    const t = clamp01((v - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  };

  // Style writes are cached per element so idle frames touch nothing.
  function put(el, prop, val) {
    const c = el.__s || (el.__s = {});
    if (c[prop] !== val) {
      c[prop] = val;
      el.style[prop] = val;
    }
  }

  SCENES.forEach((s) => {
    s.el = document.getElementById(s.id);
    s.frame = $('.frame', s.el);
    s.planeEls = Object.fromEntries(PLANE_ORDER.map((k) => [k, $(`.z-${k}`, s.el)]));
    s.copy = $('.copy', s.el);
    s.title = $('.cover-title', s.el);
    s.imgs = $$('img', s.el);
  });
  const wipeEls = {
    column: { el: $('#wipe-column'), img: $('#wipe-column img') },
    beam: { el: $('#wipe-beam'), img: $('#wipe-beam img') },
  };
  const chrome = $('#chrome');
  const chromeParts = [$('.wordmark', chrome), $('.chrome-actions', chrome)];
  const xrayCaption = $('#xray-caption');

  const state = {
    pTarget: 0,
    p: 0,
    mx: 0, my: 0, mxT: 0, myT: 0,
    xr: 0, xrTarget: params.get('xray') === '1' ? 1 : 0,
    dirty: true,
  };

  function activeWipe(p) {
    for (const w of WIPES) if (p > w.a && p < w.b) return { w, t: (p - w.a) / (w.b - w.a) };
    return null;
  }

  function sceneAt(p) {
    const aw = activeWipe(p);
    if (aw) return SCENE_BY_ID[aw.t >= 0.5 ? aw.w.to : aw.w.from];
    for (const s of SCENES) if (p >= s.life[0] && p <= s.life[1]) {
      const nxt = s.outWipe;
      if (!nxt || p <= nxt.a) return s;
    }
    return SCENES[SCENES.length - 1];
  }

  // Edge position of the moving prop at wipe progress t, in viewport px.
  function propEdge(kind, t) {
    const { vw, vh, fw, fh } = geo;
    if (kind === 'column') {
      const sw = COLUMN_SPINE * fw, pad = 0.012 * fw;
      return { pos: vw + sw / 2 + pad - t * (vw + sw + 2 * pad), half: sw / 2 };
    }
    const bh = BEAM_SPINE * fh, pad = 0.012 * fh;
    return { pos: vh + bh / 2 + pad - t * (vh + bh + 2 * pad), half: bh / 2 };
  }

  // Clamp one axis so anchored cut edges never cross into the visible window.
  function clampAxis(t, origin, size, s, lo, hi, cutLo, cutHi) {
    let min = -Infinity, max = Infinity;
    if (cutLo) max = lo - origin - (size * (1 - s)) / 2; // cut start stays <= lo
    if (cutHi) min = hi - origin - (size * (1 + s)) / 2; // cut end stays >= hi
    if (min > max) return (min + max) / 2;
    return Math.min(max, Math.max(min, t));
  }

  function renderScene(s, p, aw, xr, isXraySubject) {
    const { vw, vh, fw, fh, fx, fy } = geo;
    const r = clamp01((p - s.life[0]) / (s.life[1] - s.life[0]));
    const role = aw ? (aw.w.to === s.id ? 'in' : aw.w.from === s.id ? 'out' : null) : null;
    const kind = aw ? aw.w.kind : null;
    const wt = aw ? aw.t : 0;

    // Visible window for edge clamps: the wipe prop splits the viewport.
    const win = { l: 0, r: vw, t: 0, b: vh };
    let clip = 'none';
    if (role && xr === 0) {
      const edge = propEdge(kind, wt).pos;
      if (kind === 'column') {
        if (role === 'in') { win.l = Math.max(0, edge); clip = `inset(0px 0px 0px ${Math.max(0, edge).toFixed(1)}px)`; }
        else win.r = Math.min(vw, edge);
      } else {
        if (role === 'in') { win.t = Math.max(0, edge); clip = `inset(${Math.max(0, edge).toFixed(1)}px 0px 0px 0px)`; }
        else win.b = Math.min(vh, edge);
      }
    }
    put(s.el, 'clipPath', clip);

    const blurScale = fw / 1728;
    PLANE_ORDER.forEach((key, idx) => {
      const c = s.planes[key];
      const el = s.planeEls[key];
      let x = lerp(c.from[0], c.to[0], r) * fw;
      let y = lerp(c.from[1], c.to[1], r) * fh;
      const sc = lerp(c.from[2], c.to[2], r);

      if (role === 'out') {
        if (kind === 'column') x -= c.k * TRUCK_X * fw * wt;
        else y -= c.k * TRUCK_Y * fh * wt;
      } else if (role === 'in') {
        if (kind === 'column') x += c.k * TRUCK_X * fw * (1 - wt);
        else y += c.k * TRUCK_Y * fh * (1 - wt);
      }

      x += c.px * state.mx * fw;
      y += c.py * state.my * fh;

      if (xr === 0 && c.anchors && win.l < win.r && win.t < win.b) {
        const a = c.anchors;
        x = clampAxis(x, fx, fw, sc, win.l, win.r, a.includes('l'), a.includes('r'));
        y = clampAxis(y, fy, fh, sc, win.t, win.b, a.includes('t'), a.includes('b'));
      }

      const z = isXraySubject ? (idx - 1.5) * 0.2 * fw * xr : 0;
      put(el, 'transform', `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, ${z.toFixed(1)}px) scale(${sc.toFixed(4)})`);

      // Rack focus: near-lens plane softens while it sweeps past during wipes.
      if (key === 'near') {
        let blur = 0;
        if (!REDUCED && xr === 0) {
          if (role === 'in') blur = 7 * (1 - wt) * (1 - wt) * blurScale;
          else if (role === 'out') blur = 5 * wt * wt * blurScale;
        }
        put(el, 'filter', blur > 0.25 ? `blur(${blur.toFixed(2)}px)` : 'none');
      }
    });

    // Type plane content.
    if (s.title) {
      const fade = smooth(0.012, 0.075, p);
      put(s.title, 'opacity', (1 - fade).toFixed(3));
      put(s.title, 'transform', `translate3d(0, ${(-0.07 * fh * fade * fade).toFixed(2)}px, 0)`);
      put(s.title, 'visibility', fade >= 1 ? 'hidden' : 'visible');
      const o = smooth(0.062, 0.102, p);
      put(s.copy, 'opacity', o.toFixed(3));
      put(s.copy, 'transform', `translate3d(0, ${((1 - o) * 0.024 * fh).toFixed(2)}px, 0)`);
    } else if (s.inWipe) {
      const w = s.inWipe;
      const o = REDUCED ? smooth(w.b - 0.002, w.b, p) : smooth(w.a + 0.55 * (w.b - w.a), w.b + 0.012, p);
      put(s.copy, 'opacity', o.toFixed(3));
      put(s.copy, 'transform', `translate3d(0, ${((1 - o) * 0.022 * fh).toFixed(2)}px, 0)`);
    }

    // X-Ray: tilt the whole frame so the planes fan out in depth.
    if (isXraySubject && xr > 0) {
      const S = 1 - 0.52 * xr;
      put(s.frame, 'transform', `translate3d(${(-0.035 * fw * xr).toFixed(1)}px, ${(0.02 * fh * xr).toFixed(1)}px, 0) scale3d(${S}, ${S}, ${S}) rotateX(${(10 * xr).toFixed(2)}deg) rotateY(${(-40 * xr).toFixed(2)}deg)`);
    } else {
      put(s.frame, 'transform', 'none');
    }
  }

  function render() {
    const p = state.p;
    const aw = activeWipe(p);
    const xr = state.xr < 0.001 ? 0 : state.xr;
    const subject = sceneAt(p);

    for (const s of SCENES) {
      let visible;
      if (xr > 0) visible = s === subject;
      else {
        const afterStart = s.inWipe ? p > s.life[0] : p >= 0;
        const beforeEnd = s.outWipe ? p < s.life[1] : true;
        visible = afterStart && beforeEnd;
      }
      put(s.el, 'visibility', visible ? 'visible' : 'hidden');
      s.el.classList.toggle('is-live', visible);
      if (visible) renderScene(s, p, aw, xr, s === subject);
      else PLANE_ORDER.forEach((k) => put(s.planeEls[k], 'filter', 'none'));
    }

    // Wipe props.
    for (const kind of ['column', 'beam']) {
      const w = wipeEls[kind];
      const on = xr === 0 && aw && aw.w.kind === kind;
      put(w.el, 'visibility', on ? 'visible' : 'hidden');
      if (on) {
        const { pos } = propEdge(kind, aw.t);
        const t = kind === 'column'
          ? `translate3d(${(pos - (geo.fx + geo.fw / 2)).toFixed(2)}px, 0, 0)`
          : `translate3d(0, ${(pos - (geo.fy + geo.fh / 2)).toFixed(2)}px, 0)`;
        put(w.img, 'transform', t);
      }
    }

    renderChrome(p, aw, subject, xr);

    root.style.setProperty('--xr', xr.toFixed(3));
    document.body.classList.toggle('xray', xr > 0);
    if (xr > 0) xrayCaption.textContent = `X-Ray: ${subject.name}, four planes\nscene, type, mid, near. Press X to exit`;
  }

  // Corner header: hidden at p = 0, ink follows whatever sits under each corner.
  let chromeCenters = [];
  function measureChrome() {
    chromeCenters = chromeParts.map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
  }

  function renderChrome(p, aw, subject, xr) {
    const on = p > 0.04 || xr > 0;
    if (chrome.classList.contains('is-on') !== on) {
      chrome.classList.toggle('is-on', on);
      chrome.inert = !on;
    }
    chromeParts.forEach((el, i) => {
      let ink = subject.ink;
      if (xr > 0) ink = 'light';
      else if (aw) {
        const { pos, half } = propEdge(aw.w.kind, aw.t);
        const c = aw.w.kind === 'column' ? chromeCenters[i].x : chromeCenters[i].y;
        if (Math.abs(c - pos) < half) ink = 'light'; // dark titanium prop behind it
        else ink = SCENE_BY_ID[c > pos ? aw.w.to : aw.w.from].ink;
      }
      if (el.dataset.ink !== ink) el.dataset.ink = ink;
    });
  }

  // --------------------------------------------------------------- 4. Input

  const maxScroll = () => Math.max(1, document.documentElement.scrollHeight - innerHeight);
  const readScroll = () => clamp01(scrollY / maxScroll());

  addEventListener('scroll', () => {
    state.pTarget = readScroll();
    state.dirty = true;
  }, { passive: true });

  addEventListener('resize', () => {
    measure();
    state.pTarget = readScroll();
    state.dirty = true;
  });

  if (FINE_POINTER) {
    addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      state.mxT = (e.clientX / geo.vw - 0.5) * 2;
      state.myT = (e.clientY / geo.vh - 0.5) * 2;
    }, { passive: true });
    document.addEventListener('pointerleave', () => { state.mxT = 0; state.myT = 0; });
  }

  // Auto-glide: one silky top-to-bottom pass for screen recording.
  const glide = { active: false, start: 0, from: 0, to: 0, dur: 0 };
  function glideTo(targetP, durMs) {
    glide.active = true;
    glide.from = scrollY;
    glide.to = targetP * maxScroll();
    glide.dur = Math.max(400, durMs);
    glide.start = performance.now();
  }
  function stopGlide() { glide.active = false; }
  function toggleAutoGlide() {
    if (glide.active) return stopGlide();
    if (readScroll() > 0.995) { scrollTo(0, 0); state.p = state.pTarget = 0; }
    const remaining = 1 - readScroll();
    glideTo(1, (REDUCED ? 20000 : 46000) * remaining);
  }
  // Trapezoid velocity: ease in over 1.6s, cruise, ease out over 1.6s.
  function glideProgress(t, dur) {
    const a = Math.min(1600, dur / 4);
    const vmax = 1 / (dur - a);
    if (t <= 0) return 0;
    if (t >= dur) return 1;
    if (t < a) return (0.5 * vmax * t * t) / a;
    if (t < dur - a) return 0.5 * vmax * a + vmax * (t - a);
    const d = dur - t;
    return 1 - (0.5 * vmax * d * d) / a;
  }
  ['wheel', 'touchstart', 'pointerdown'].forEach((type) =>
    addEventListener(type, (e) => {
      if (type === 'pointerdown' && e.target.closest('button, a, dialog')) return;
      stopGlide();
    }, { passive: true })
  );

  function toggleXray(force) {
    state.xrTarget = typeof force === 'boolean' ? (force ? 1 : 0) : state.xrTarget ? 0 : 1;
    state.dirty = true;
  }

  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest('input, select, textarea')) return;
    if (document.querySelector('dialog[open]')) return;
    const k = e.key.toLowerCase();
    if (k === 'g') { e.preventDefault(); toggleAutoGlide(); return; }
    if (k === 'x') { e.preventDefault(); toggleXray(); return; }
    if (k === 'escape' && state.xrTarget) { toggleXray(false); return; }
    if (['arrowdown', 'arrowup', 'pagedown', 'pageup', ' ', 'home', 'end'].includes(k)) stopGlide();
  });

  let last = performance.now();
  function tick(now) {
    const dt = Math.min(64, now - last);
    last = now;

    if (glide.active) {
      const t = glideProgress(now - glide.start, glide.dur);
      scrollTo(0, lerp(glide.from, glide.to, t));
      if (t >= 1) glide.active = false;
    }

    const instant = QA || REDUCED;
    const follow = instant ? 1 : 1 - Math.exp(-dt / 85);
    const dp = state.pTarget - state.p;
    if (Math.abs(dp) > 1e-6) { state.p = Math.abs(dp) < 1e-5 ? state.pTarget : state.p + dp * follow; state.dirty = true; }

    const pf = 1 - Math.exp(-dt / 140);
    const dmx = state.mxT - state.mx, dmy = state.myT - state.my;
    if (Math.abs(dmx) + Math.abs(dmy) > 1e-4) { state.mx += dmx * pf; state.my += dmy * pf; state.dirty = true; }

    const dx = state.xrTarget - state.xr;
    if (Math.abs(dx) > 1e-4) {
      state.xr = instant ? state.xrTarget : state.xr + dx * (1 - Math.exp(-dt / 160));
      if (Math.abs(state.xrTarget - state.xr) < 1e-3) state.xr = state.xrTarget;
      state.dirty = true;
    }

    if (state.dirty) { state.dirty = false; render(); }
    requestAnimationFrame(tick);
  }

  // ------------------------------------------------------------- 5. Dialogs

  const LAYER_META = {
    s1: { mid: 69.5, near: 79.6 }, s2: { mid: 76.9, near: 91.0 }, s3: { mid: 86.0, near: 79.6 },
    s4: { mid: 72.2, near: 89.5 }, s5: { mid: 77.6, near: 84.4 },
  };
  const hidden = new Set();

  function buildInspector() {
    const s = sceneAt(state.p);
    $('#inspector-chapter').textContent = `${s.name}, ${s.place}`;
    const meta = LAYER_META[s.id];
    const rows = [
      { key: 'scene', file: `${s.id}-scene.webp`, info: '3840×2160, opaque base plate' },
      { key: 'type', file: 'Live HTML text', info: 'Sits between plate and cutouts' },
      { key: 'mid', file: `${s.id}-mid.webp`, info: `2560×1440, ${meta.mid}% transparent` },
      { key: 'near', file: `${s.id}-near.webp`, info: `2560×1440, ${meta.near}% transparent` },
    ];
    const list = $('#layer-list');
    list.textContent = '';
    rows.forEach((row) => {
      const li = document.createElement('li');
      li.className = 'layer-row';
      const id = `toggle-${row.key}`;
      const thumb = row.key === 'type'
        ? '<span class="layer-thumb layer-thumb--type">Aa</span>'
        : `<span class="layer-thumb"><img src="assets/layers/${row.file}" alt=""></span>`;
      li.innerHTML = `${thumb}
        <span class="layer-meta"><b>z-${row.key}</b><span>${row.file}</span><span>${row.info}</span></span>
        <label for="${id}"><input type="checkbox" id="${id}" ${hidden.has(row.key) ? '' : 'checked'} aria-label="Show z-${row.key}"><span class="switch" aria-hidden="true"></span></label>`;
      $('input', li).addEventListener('change', (e) => {
        if (e.target.checked) hidden.delete(row.key); else hidden.add(row.key);
        document.body.classList.toggle(`hide-z-${row.key}`, !e.target.checked);
      });
      list.appendChild(li);
    });
  }

  $('#rgba-toggle').addEventListener('change', (e) => document.body.classList.toggle('rgba-view', e.target.checked));

  const ARCHIVE = [
    ['p01-concept-rimowa-espresso', 'Rimowa', 'Grooved aluminum espresso machine', 'Brand transposition'],
    ['p02-concept-porsche-headphones', 'Porsche', 'Carbon headphones with red yokes', 'Brand transposition'],
    ['p03-concept-apple-camera', 'Apple', 'Titanium compact camera', 'Brand transposition'],
    ['p04-souvenir-leica-objects', 'Leica', 'Brass lighter and pocket compass', 'Souvenir objects'],
    ['p05-souvenir-porsche-objects', 'Porsche', 'Pepper mill built from gearbox parts', 'Souvenir objects'],
    ['p08-chrome-logo-porsche', 'Porsche', 'Crest in polished chrome', 'Chrome logo study'],
    ['p10-wax-seal-hermes', 'Hermès', 'Carriage crest pressed in orange wax', 'Wax seal macro'],
    ['p12-minimal-white-chanel', 'Chanel', 'No. 5 bottle in matte white', 'Minimal white study'],
    ['p15-showroom-nike-acg', 'Nike ACG', 'Shell jacket in a concrete showroom', 'Concept showroom'],
    ['p16-stickers-porsche-alpha', 'Porsche', 'Motorsport die-cut sticker sheet', 'Native alpha cutouts'],
    ['p17-duffle-rimowa-porsche', 'Rimowa and Porsche', 'Grooved duffle in green and chalk', 'Brand collaboration'],
  ];
  let viewerIndex = 0;

  function buildArchive() {
    const grid = $('#archive-grid');
    ARCHIVE.forEach(([file, brand, object], i) => {
      const li = document.createElement('li');
      li.innerHTML = `<button type="button" aria-label="Open ${brand}: ${object}">
        <span class="thumb"><img src="assets/archive/${file}.webp" alt="" loading="lazy" decoding="async"></span>
        <b>${brand}</b><small>${object}</small></button>`;
      $('button', li).addEventListener('click', () => openViewer(i));
      grid.appendChild(li);
    });
  }

  function openViewer(i) {
    viewerIndex = (i + ARCHIVE.length) % ARCHIVE.length;
    const [file, brand, object, technique] = ARCHIVE[viewerIndex];
    const img = $('#viewer-img');
    img.src = `assets/archive/${file}.webp`;
    img.alt = `${brand}: ${object}`;
    $('#viewer-brand').textContent = brand;
    $('#viewer-object').textContent = object;
    $('#viewer-technique').textContent = technique;
    $('#archive-grid').hidden = true;
    $('#viewer').hidden = false;
    $('[data-viewer="back"]').focus({ preventScroll: true });
  }
  function closeViewer() {
    $('#viewer').hidden = true;
    $('#archive-grid').hidden = false;
    const btn = $$('#archive-grid button')[viewerIndex];
    if (btn) btn.focus({ preventScroll: true });
  }
  $('#viewer').addEventListener('click', (e) => {
    const act = e.target.closest('[data-viewer]')?.dataset.viewer;
    if (act === 'back') closeViewer();
    if (act === 'prev') openViewer(viewerIndex - 1);
    if (act === 'next') openViewer(viewerIndex + 1);
  });
  $('#archive').addEventListener('keydown', (e) => {
    if ($('#viewer').hidden) return;
    if (e.key === 'ArrowLeft') openViewer(viewerIndex - 1);
    if (e.key === 'ArrowRight') openViewer(viewerIndex + 1);
    if (e.key === 'Escape') { e.preventDefault(); closeViewer(); }
  });

  $('#inquiry-form').addEventListener('submit', (e) => {
    e.preventDefault();
    e.target.hidden = true;
    $('#inquiry-done').hidden = false;
  });
  $('#inquiry').addEventListener('close', () => {
    $('#inquiry-form').hidden = false;
    $('#inquiry-done').hidden = true;
  });

  function openDialog(id) {
    stopGlide();
    const d = document.getElementById(id);
    if (!d || d.open) return;
    if (id === 'inspector') buildInspector();
    if (id === 'archive') closeViewer();
    d.showModal();
  }

  document.addEventListener('click', (e) => {
    const opener = e.target.closest('[data-open]');
    if (opener) { openDialog(opener.dataset.open); return; }
    const act = e.target.closest('[data-action]')?.dataset.action;
    if (act === 'top') { e.preventDefault(); stopGlide(); glideTo(0, Math.min(2600, 900 + 2200 * readScroll())); }
    if (act === 'xray') { $('#inspector').close(); toggleXray(); }
    if (act === 'glide') { $('#inspector').close(); toggleAutoGlide(); }
  });

  // Click on a dialog backdrop closes it.
  $$('dialog').forEach((d) => d.addEventListener('click', (e) => {
    if (e.target !== d) return;
    const r = d.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) d.close();
  }));

  // ---------------------------------------------------------- 6. Boot + QA

  const loader = $('#stage-loader');
  const raf2 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));

  function whenLoaded(imgs, timeout = 9000) {
    let done = 0;
    const bar = $('.loader-bar i');
    return Promise.all(imgs.map((img) => new Promise((res) => {
      const finish = () => { done++; bar && bar.style.setProperty('--load', done / imgs.length); res(); };
      if (img.complete && img.naturalWidth > 0) return finish();
      const t = setTimeout(finish, timeout);
      const once = () => { clearTimeout(t); img.removeEventListener('load', once); img.removeEventListener('error', once); finish(); };
      img.addEventListener('load', once);
      img.addEventListener('error', once);
    })));
  }

  function collectTextBoxes() {
    const boxes = [];
    const els = [
      ...$$('.scene .cover-title, .scene .copy h2, .scene .copy p, .scene .cta-row .btn'),
      ...(chrome.classList.contains('is-on') ? $$('.chrome .wordmark, .chrome .btn') : []),
    ];
    for (const el of els) {
      const scene = el.closest('.scene');
      if (scene && getComputedStyle(scene).visibility !== 'visible') continue;
      let op = 1;
      for (let n = el; n && n !== document.body; n = n.parentElement) op *= parseFloat(getComputedStyle(n).opacity);
      if (op < 0.5 || getComputedStyle(el).visibility !== 'visible') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.right < 0 || r.left > innerWidth || r.bottom < 0 || r.top > innerHeight) continue;
      const cs = getComputedStyle(el);
      const label = el.classList.contains('cover-title') ? 'cover-title'
        : `${scene ? scene.id : 'chrome'}:${el.tagName.toLowerCase()}${el.classList.contains('btn') ? `:${el.textContent.trim()}` : ''}`;
      boxes.push({
        label, color: cs.color, fontSize: parseFloat(cs.fontSize), fontWeight: cs.fontWeight,
        x0: Math.max(0, r.left), y0: Math.max(0, r.top), x1: Math.min(innerWidth, r.right), y1: Math.min(innerHeight, r.bottom),
        solidBg: el.classList.contains('btn--solid'),
      });
    }
    return boxes;
  }

  async function boot() {
    if (QA) document.body.classList.add('qa');
    if (REDUCED) document.body.classList.add('reduced');
    measure();
    buildArchive();

    const qp = params.get('p');
    if (qp !== null && Number.isFinite(parseFloat(qp))) {
      scrollTo(0, clamp01(parseFloat(qp)) * maxScroll());
    }
    state.pTarget = state.p = readScroll();
    if (state.xrTarget && QA) state.xr = state.xrTarget;
    render();
    requestAnimationFrame(tick);

    // Gate on the layers visible at the starting p, never on decode().
    const visibleImgs = SCENES.filter((s) => s.el.style.visibility === 'visible').flatMap((s) => s.imgs);
    const aw = activeWipe(state.p);
    if (aw) visibleImgs.push(wipeEls[aw.w.kind].img);
    await whenLoaded(visibleImgs);
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    measureChrome();
    state.dirty = true;

    if (QA) {
      await raf2();
      window.__QA_TEXT_BOXES__ = collectTextBoxes();
      document.body.id = 'screenshot-ready';
    } else {
      loader.classList.add('is-done');
      setTimeout(() => { loader.style.display = 'none'; }, 800);
    }

    // Warm-decode every other layer so later reveals never flash blank.
    const rest = $$('#stage img').filter((img) => !visibleImgs.includes(img));
    for (const img of rest) { try { await img.decode(); } catch (_) { /* still renders on paint */ } }
  }

  // Small hook for QA scripts and recording rigs.
  window.atelier = {
    setP(p) { scrollTo(0, clamp01(p) * maxScroll()); state.pTarget = state.p = readScroll(); render(); },
    xray: toggleXray,
    glide: toggleAutoGlide,
    boxes: collectTextBoxes,
    state,
  };

  boot();
})();
