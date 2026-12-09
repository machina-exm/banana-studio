// ==========================================================================
// Banana Studio — Canvas
// Mode 1 · Spatial Canvas  (auto-clustered category boards, infinite pan/zoom)
// Mode 2 · Node Workflows  (draggable typed node graph, bezier wires, pulses)
//
// Sections:  0 utils · 1 data · 2 categories · 3 camera · 4 thumbnail LOD
//            5 minimap · 6 spatial view · 7 inspector · 8 layer stack
//            9 pipelines · 10 node view · 11 app shell + keys
// Zero dependencies. Reads live data from /api/generations.
// ==========================================================================

// ── 0 · Utils ─────────────────────────────────────────────────────────────
const $ = (sel, root = document) => root.querySelector(sel);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Tiny DOM builder: h("div.cls", {attrs}, ...children) */
function h(tag, attrs, ...kids) {
  const [name, ...cls] = tag.split(".");
  const el = document.createElement(name || "div");
  if (cls.length) el.className = cls.join(" ");
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "style" && typeof v === "object") Object.assign(el.style, v);
      else if (k.startsWith("--")) el.style.setProperty(k, v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "text") el.textContent = v;
      else if (k === "html") el.innerHTML = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}
/** Pointer capture that tolerates synthetic / already-released pointers. */
const capture = (el, id) => { try { el.setPointerCapture(id); } catch {} };
const svgEl = (tag, attrs = {}) => {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

/** Display hygiene: no personal names on camera — only Machina + Banana Studio. */
const NAME_RE = /@?\bAmir[\s_-]*Mushich\b|@AmirMushich|\bAmir\b/gi;
const sanitize = (s) => String(s ?? "").replace(NAME_RE, "top designers");
/** g_amir_b01-card-porsche-front → b01-card-porsche-front */
const slug = (id) => String(id).replace(/^g_(?:amir2?|pack3|pack4|mega|insane|base)_/, "").replace(/_(anana3|oimage|nana21)$/, (m, s) => ({ anana3: " · NB 3", oimage: " · PRO", nana21: " · NB 2.1" })[s]);

const fmtCost = (c) => (c == null ? "—" : `$${c < 0.1 ? c.toFixed(3) : c.toFixed(2)}`);
const fmtMs = (ms) => (ms ? `${(ms / 1000).toFixed(1)}s` : "—");
const fmtBytes = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`);
const FAMILY = { nb3: "NB 3", nb21: "NB 2.1", pro: "PRO", flash: "FLASH", custom: "CUSTOM" };

let toastTimer = 0;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("is-on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("is-on"), 2200);
}

// ── 1 · Data ──────────────────────────────────────────────────────────────
const store = {
  gens: [],
  byId: new Map(),
  children: new Map(), // parentId → Generation[]
  staticMode: false,
  async load() {
    let data = null;
    try {
      const res = await fetch("/api/generations?limit=500", { cache: "no-store" });
      if (res.ok && (res.headers.get("content-type") || "").includes("json")) {
        data = await res.json();
        this.staticMode = false;
      }
    } catch { /* fallback to static Cloudflare bundle */ }
    if (!data) {
      const res = await fetch("/data/generations.json", { cache: "force-cache" });
      if (!res.ok) throw new Error(`generations data ${res.status}`);
      data = await res.json();
      this.staticMode = true;
    }
    const items = (Array.isArray(data) ? data : data.items ?? []).filter((g) => g.status === "ok" && g.outputs?.length);
    this.gens = items;
    this.byId = new Map(items.map((g) => [g.id, g]));
    this.children = new Map();
    for (const g of items) {
      if (!g.parentId) continue;
      if (!this.children.has(g.parentId)) this.children.set(g.parentId, []);
      this.children.get(g.parentId).push(g);
    }
    if (this.staticMode) {
      const syncBtn = $("#btn-sync");
      if (syncBtn) syncBtn.hidden = true;
      const wbLink = $("#link-local-studio");
      if (wbLink) wbLink.hidden = true;
    }
    return items;
  },
  get(id) { return this.byId.get(id) ?? null; },
};

/** Best raster output (thumbnails, previews); falls back to the SVG. */
function primaryOut(g) {
  if (!g) return null;
  return g.outputs.find((o) => o.kind === "raster") ?? g.outputs[0] ?? null;
}
const svgOut = (g) => g?.outputs.find((o) => o.kind === "svg") ?? null;
const isAlpha = (g) => g?.applied?.background === "TRANSPARENT" || g?.layerMode === "raster-stack";
const hasLayers = (g) => g?.layerMode === "vector" || g?.layerMode === "raster-stack";
const isChained = (g) => !!(g?.parentId || store.children.has(g?.id));

// ── 2 · Categories ────────────────────────────────────────────────────────
// First match wins. Order = board order on the canvas.
const BASE = (re) => (g) => !g.presetId?.includes(":") && re.test(g.presetId ?? "");
const P = (g) => g.presetId ?? "";
const CATS = [
  { key: "luxury8k", name: "8K Ultra-Luxury Macros (66MP)", sub: "native 8K · supercars · watches · leather · iPhone · high jewelry", c: "#EFFE4B",
    test: (g) => P(g).startsWith("luxury-8k:") },
  { key: "xviral", name: "Live X Viral Prompts (Day 1)", sub: "Vision Banana · real pixel art · 3D clay→PBR · flash candids · optics", c: "#F93332",
    test: (g) => P(g).startsWith("x-viral:") },
  { key: "supercar", name: "Supercars & Luxury Macros", sub: "supercar · luxury-macro · industrial macro", c: "#EFFE4B",
    test: (g) => /^(supercar|luxury-macro|amir:macro)/.test(P(g)) || g.id.startsWith("g_pack3_m") || P(g) === "chain-edit:chain-supercar" },
  { key: "cards", name: "Collector Authenticity Cards", sub: "3-angle card chains · front → low 15° → probe 10°", c: "#FFB020",
    test: (g) => P(g).startsWith("amir:card") },
  { key: "layers", name: "Hybrid Layered SVGs & Decompositions", sub: "vector · raster-stack · live <text> · <g> layers", c: "#FF7A59",
    test: (g) => hasLayers(g) || /^(amir:layered-svg|amir:decomp|chain-layer)/.test(P(g)) },
  { key: "brand", name: "Smart Brand Concepts", sub: "grids · drinks · article concepts · alpha sticker packs", c: "#B79CFF",
    test: (g) => /^amir:(grid|drink|article|alpha)/.test(P(g)) },
  { key: "web", name: "Framer-Inspired Websites", sub: "framer refs → original website heroes", c: "#38BDF8",
    test: (g) => /^(framer-web|website|web|landing)/.test(P(g)) || P(g) === "chain-edit:chain-framer" },
  { key: "info", name: "Complex Infographics & Workflows", sub: "sankeys · cutaways · technical plates", c: "#5CE1E6",
    test: (g) => P(g).startsWith("infographic") || BASE(/^09[abc]-/)(g) },
  { key: "thumb", name: "YouTube Thumbnails", sub: "high-CTR thumbnail compositions", c: "#FF5C5C",
    test: (g) => P(g).startsWith("thumbnail") || BASE(/^01[abc]-/)(g) },
  { key: "ugc", name: "Ultra-Realistic UGC Close-Ups", sub: "identity lock · candid creator frames · relights", c: "#FF8FB1",
    test: (g) => P(g).startsWith("ugc") || BASE(/^02[abc]-/)(g) || P(g) === "chain-edit:chain-ugc" },
  { key: "atelier", name: "Atelier 2.5D Parallax Plates", sub: "scene → mid → near depth plates", c: "#F6FF8A",
    test: (g) => P(g).startsWith("atelier") },
  { key: "food", name: "Menus & Food", sub: "menu systems · editorial food macros", c: "#FFB020",
    test: (g) => /^(menu|food):/.test(P(g)) },
  { key: "agency", name: "Agency Branding & OOH", sub: "brand kits · out-of-home · print", c: "#34D399",
    test: (g) => /^(branding|ooh|print):/.test(P(g)) },
  { key: "commerce", name: "Products, E-com & Interiors", sub: "campaign product shots · architectural interiors", c: "#A78BFA",
    test: (g) => /^(ecom|interior):/.test(P(g)) },
  { key: "viral", name: "Viral Stress Tests", sub: "impossible prompts · 8K torture tests", c: "#38BDF8",
    test: (g) => P(g).startsWith("viral") },
  { key: "bench", name: "30-Preset Benchmarks", sub: "NB 3 vs PRO vs NB 2.1 · same preset", c: "#85857F",
    test: (g) => BASE(/^\d\d[a-c]-/)(g) },
  { key: "other", name: "Business Studio", sub: "everything else", c: "#BDBDB6", test: () => true },
];
CATS.forEach((c, i) => (c.num = String(i + 1).padStart(2, "0")));
const catOf = (g) => CATS.find((c) => c.test(g));

// ── 3 · Camera (shared pan/zoom engine) ───────────────────────────────────
class Camera {
  constructor(viewport, world, { min = 0.08, max = 2.5, onChange, onIdle, canPan } = {}) {
    Object.assign(this, { viewport, world, min, max, onChange, onIdle, canPan });
    this.x = 0; this.y = 0; this.k = 1;
    this.raf = 0; this.anim = null; this.idleT = 0; this.space = false;
    this.bind();
  }
  get w() { return this.viewport.clientWidth; }
  get h() { return this.viewport.clientHeight; }
  set(x, y, k) {
    this.k = clamp(k, this.min, this.max);
    this.x = x; this.y = y;
    this.schedule();
  }
  schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.apply(); });
  }
  apply() {
    const { x, y, k } = this;
    this.world.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${k})`;
    this.world.classList.add("is-moving");
    let g = 24 * k;
    while (g < 14) g *= 4;
    const vs = this.viewport.style;
    vs.setProperty("--grid", `${g}px`);
    vs.setProperty("--gx", `${x % g}px`);
    vs.setProperty("--gy", `${y % g}px`);
    this.onChange?.(this);
    clearTimeout(this.idleT);
    this.idleT = setTimeout(() => { this.world.classList.remove("is-moving"); this.onIdle?.(this); }, 140);
  }
  toWorld(sx, sy) { return { x: (sx - this.x) / this.k, y: (sy - this.y) / this.k }; }
  viewRect() { return { x: -this.x / this.k, y: -this.y / this.k, w: this.w / this.k, h: this.h / this.k }; }
  zoomAt(sx, sy, factor) {
    const k = clamp(this.k * factor, this.min, this.max);
    const f = k / this.k;
    this.set(sx - (sx - this.x) * f, sy - (sy - this.y) * f, k);
  }
  centerOn(wx, wy) { this.set(this.w / 2 - wx * this.k, this.h / 2 - wy * this.k, this.k); }
  stop() { if (this.anim) cancelAnimationFrame(this.anim); this.anim = null; }
  /** Smooth "pull back, glide, push in" flight onto a world rect. */
  flyTo(r, { pad = { t: 96, r: 48, b: 84, l: 48 }, maxK = 1.2, duration = 950 } = {}) {
    const availW = Math.max(100, this.w - pad.l - pad.r);
    const availH = Math.max(100, this.h - pad.t - pad.b);
    const k1 = clamp(Math.min(availW / r.w, availH / r.h, maxK), this.min, this.max);
    const c1 = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    const sc = { x: pad.l + availW / 2, y: pad.t + availH / 2 }; // screen point the rect centers on
    this.animateTo(c1, k1, sc, duration);
  }
  animateTo(c1, k1, sc, duration = 900) {
    this.stop();
    const k0 = this.k;
    const c0 = this.toWorld(sc.x, sc.y);
    const dist = Math.hypot(c1.x - c0.x, c1.y - c0.y) * Math.min(k0, k1) / Math.max(1, this.w);
    const bump = clamp(dist * 0.55, 0, 2.2);
    const t0 = performance.now();
    const step = (now) => {
      const t = clamp((now - t0) / duration, 0, 1);
      const e = easeInOut(t);
      const k = Math.exp(lerp(Math.log(k0), Math.log(k1), e)) / (1 + bump * Math.sin(Math.PI * e));
      const cx = lerp(c0.x, c1.x, e), cy = lerp(c0.y, c1.y, e);
      this.set(sc.x - cx * k, sc.y - cy * k, k);
      this.anim = t < 1 ? requestAnimationFrame(step) : null;
    };
    this.anim = requestAnimationFrame(step);
  }
  zoomBy(factor) { // animated zoom around viewport center
    const sc = { x: this.w / 2, y: this.h / 2 };
    this.animateTo(this.toWorld(sc.x, sc.y), clamp(this.k * factor, this.min, this.max), sc, 280);
  }
  bind() {
    const vp = this.viewport;
    vp.addEventListener("wheel", (e) => {
      const sc = !e.ctrlKey && !e.metaKey && e.target.closest?.(".llist, .prompt-text.is-open");
      if (sc && sc.scrollHeight > sc.clientHeight + 1) return; // native scroll inside node lists
      e.preventDefault();
      this.stop();
      const rect = vp.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.h : 1;
      if (e.ctrlKey || e.metaKey) {
        const dy = clamp(e.deltaY * unit, -60, 60);
        this.zoomAt(sx, sy, Math.exp(-dy * 0.0105));
      } else {
        let dx = e.deltaX * unit, dy = e.deltaY * unit;
        if (e.shiftKey && !dx) { dx = dy; dy = 0; }
        this.set(this.x - dx, this.y - dy, this.k);
      }
    }, { passive: false });

    let drag = null;
    vp.addEventListener("pointerdown", (e) => {
      const middle = e.button === 1;
      const left = e.button === 0 && (this.space || this.canPan?.(e));
      if (!middle && !left) return;
      if (middle) e.preventDefault();
      this.stop();
      drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x: this.x, y: this.y, moved: false, target: e.target };
      capture(vp, e.pointerId);
      vp.classList.add("is-panning");
    });
    vp.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      this.set(drag.x + dx, drag.y + dy, this.k);
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      drag = null;
      vp.classList.remove("is-panning");
      if (!d.moved && e.type === "pointerup") this.onTap?.(d.target, e);
    };
    vp.addEventListener("pointerup", end);
    vp.addEventListener("pointercancel", end);
    vp.addEventListener("auxclick", (e) => e.button === 1 && e.preventDefault());
  }
}

// ── 4 · Thumbnail LOD loader ──────────────────────────────────────────────
// Full-res outputs are 1–8 MB each. We fetch once, downscale off-thread with
// createImageBitmap, store a 512px WebP in Cache Storage, and only swap the
// original back in for tiles that are big on screen.
const THUMB_W = 512;
const Thumbs = {
  urls: new Map(), // src → objectURL | src
  inflight: new Map(),
  cache: null,
  async open() {
    try { this.cache = await caches.open("bs-canvas-thumbs-v1"); } catch { this.cache = null; }
  },
  get(src) {
    if (this.urls.has(src)) return Promise.resolve(this.urls.get(src));
    if (this.inflight.has(src)) return this.inflight.get(src);
    const p = this.make(src)
      .catch(() => src)
      .then((u) => { this.urls.set(src, u); this.inflight.delete(src); return u; });
    this.inflight.set(src, p);
    return p;
  },
  async make(src) {
    if (src.endsWith(".svg")) return src;
    const key = `${location.origin}/__thumb${src}`;
    if (this.cache) {
      const hit = await this.cache.match(key);
      if (hit) return URL.createObjectURL(await hit.blob());
    }
    const res = await fetch(src);
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob, { resizeWidth: THUMB_W, resizeQuality: "high" });
    const w = bmp.width, hgt = bmp.height;
    const cv = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, hgt) : Object.assign(document.createElement("canvas"), { width: w, height: hgt });
    cv.getContext("2d").drawImage(bmp, 0, 0);
    bmp.close();
    const out = cv.convertToBlob
      ? await cv.convertToBlob({ type: "image/webp", quality: 0.84 })
      : await new Promise((r) => cv.toBlob(r, "image/webp", 0.84));
    if (this.cache) this.cache.put(key, new Response(out, { headers: { "content-type": "image/webp" } })).catch(() => {});
    return URL.createObjectURL(out);
  },
};

/** Priority queue: the caller re-sorts `queue` whenever the camera settles. */
class LoadQueue {
  constructor(max, run) { this.max = max; this.run = run; this.queue = []; this.active = 0; }
  replace(items) { this.queue = items; this.pump(); }
  pump() {
    while (this.active < this.max && this.queue.length) {
      const item = this.queue.shift();
      this.active++;
      Promise.resolve(this.run(item)).finally(() => { this.active--; this.pump(); });
    }
  }
}

// ── 5 · Minimap ───────────────────────────────────────────────────────────
const Minimap = {
  el: $("#minimap"), cv: $("#minimap-canvas"), source: null, map: null,
  setSource(src) { this.source = src; this.draw(); },
  draw() {
    const src = this.source;
    if (!src) return;
    const { cv } = this;
    const ctx = cv.getContext("2d");
    const W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    const b = src.bounds();
    if (!b) return;
    const pad = 16;
    const s = Math.min((W - pad * 2) / b.w, (H - pad * 2) / b.h);
    const ox = (W - b.w * s) / 2 - b.x * s, oy = (H - b.h * s) / 2 - b.y * s;
    this.map = { s, ox, oy };
    for (const r of src.rects()) {
      ctx.fillStyle = r.fill ?? "rgba(255,255,255,0.08)";
      ctx.strokeStyle = r.stroke ?? "transparent";
      ctx.lineWidth = 1.5;
      const x = r.x * s + ox, y = r.y * s + oy, w = Math.max(1, r.w * s), hh = Math.max(1, r.h * s);
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(x, y, w, hh, r.radius ?? 2) : ctx.rect(x, y, w, hh);
      ctx.fill();
      if (r.stroke) ctx.stroke();
    }
    const v = src.cam.viewRect();
    ctx.strokeStyle = "#EFFE4B";
    ctx.lineWidth = 2.5;
    ctx.fillStyle = "rgba(239,254,75,0.07)";
    ctx.beginPath();
    ctx.rect(v.x * s + ox, v.y * s + oy, v.w * s, v.h * s);
    ctx.fill();
    ctx.stroke();
  },
  bind() {
    let down = false;
    const jump = (e) => {
      if (!this.map || !this.source) return;
      const r = this.cv.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * this.cv.width;
      const py = ((e.clientY - r.top) / r.height) * this.cv.height;
      const cam = this.source.cam;
      cam.stop();
      cam.centerOn((px - this.map.ox) / this.map.s, (py - this.map.oy) / this.map.s);
    };
    this.el.addEventListener("pointerdown", (e) => { down = true; capture(this.el, e.pointerId); jump(e); });
    this.el.addEventListener("pointermove", (e) => down && jump(e));
    this.el.addEventListener("pointerup", () => (down = false));
    this.el.addEventListener("wheel", (e) => e.preventDefault(), { passive: false });
  },
};

// ── 6 · Spatial view ──────────────────────────────────────────────────────
const TILE_W = 240, GAP = 14, PAD = 28, HEAD = 100, COLS = 5;
const BOARD_W = PAD * 2 + COLS * TILE_W + (COLS - 1) * GAP;
const BOARD_GAP = 180;

const Spatial = {
  vp: $("#sp-viewport"), world: $("#sp-world"), labelsEl: $("#sp-labels"), rail: $("#sp-rail"),
  cam: null, boards: [], tiles: [], tileByGen: new Map(), boundsRect: null, hiSet: new Set(), fitted: false,
  init() {
    this.cam = new Camera(this.vp, this.world, {
      min: 0.04, max: 2.5,
      canPan: () => true,
      onChange: () => { this.placeLabels(); Minimap.source?.cam === this.cam && Minimap.draw(); UI.zoomLabel(this.cam); },
      onIdle: () => { this.refreshLOD(); this.updateRail(); },
    });
    this.cam.onTap = (target) => {
      const expBtn = target.closest?.(".tile__expand");
      if (expBtn) {
        const tile = expBtn.closest(".tile");
        if (tile) Lightbox.open(this.tiles[+tile.dataset.i].g, this.tiles[+tile.dataset.i].board.list);
        return;
      }
      const tile = target.closest?.(".tile");
      if (tile) Inspector.open(this.tiles[+tile.dataset.i].g, "spatial");
    };
    this.vp.addEventListener("dblclick", (e) => {
      const tile = e.target.closest?.(".tile");
      if (!tile) return;
      const t = this.tiles[+tile.dataset.i];
      if (t) Lightbox.open(t.g, t.board.list);
    });
    this.queue = new LoadQueue(6, (t) => this.loadThumb(t));
  },
  build() {
    const groups = new Map(CATS.map((c) => [c.key, []]));
    for (const g of store.gens) groups.get(catOf(g).key).push(g);
    this.world.textContent = "";
    this.boards = []; this.tiles = []; this.tileByGen.clear(); this.hiSet.clear();
    const pending = [];
    for (const cat of CATS) {
      const list = groups.get(cat.key);
      if (!list.length) continue;
      list.sort((a, b) => P(a).localeCompare(P(b)) || a.id.localeCompare(b.id));
      // masonry inside the board
      const ch = new Array(COLS).fill(0);
      const placed = list.map((g) => {
        const o = primaryOut(g);
        const ar = clamp((o?.h || 1) / (o?.w || 1), 0.42, 2.4);
        const c = ch.indexOf(Math.min(...ch));
        const r = { g, x: PAD + c * (TILE_W + GAP), y: HEAD + ch[c], w: TILE_W, h: Math.round(TILE_W * ar) };
        ch[c] += r.h + GAP;
        return r;
      });
      pending.push({ cat, list, placed, h: HEAD + Math.max(...ch) - GAP + PAD });
    }
    // Pick the macro-column count whose packed gallery best matches the viewport aspect,
    // so "Fit All" fills the screen (the B-roll pullback shot).
    const target = Math.max(1, (innerWidth - 96) / Math.max(1, innerHeight - 180));
    const pack = (cols) => {
      const colY = new Array(cols).fill(0);
      const pos = pending.map((p) => { const mc = colY.indexOf(Math.min(...colY)); const r = { x: mc * (BOARD_W + BOARD_GAP), y: colY[mc] }; colY[mc] += p.h + BOARD_GAP; return r; });
      const W = cols * BOARD_W + (cols - 1) * BOARD_GAP, H = Math.max(...colY) - BOARD_GAP;
      return { pos, W, H, score: Math.abs(Math.log((W / H) / target)) };
    };
    let best = pack(3);
    for (let c = 4; c <= 8; c++) { const t = pack(c); if (t.score < best.score) best = t; }
    pending.forEach((p, i) => {
      const board = { cat: p.cat, n: i + 1, list: p.list, x: best.pos[i].x, y: best.pos[i].y, w: BOARD_W, h: p.h };
      this.boards.push(board);
      this.renderBoard(board, p.placed);
    });
    this.boundsRect = { x: 0, y: 0, w: best.W, h: best.H };
    this.renderLabels();
    this.renderRail();
    this.cam.schedule();
  },
  renderBoard(b, placed) {
    const el = h("div.board", { "--c": b.cat.c, style: { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` } },
      h("div.board__head", null,
        h("span.board__num", { text: b.cat.num }),
        h("span.board__title", { text: b.cat.name }),
        h("span.board__count", { text: `${b.list.length} assets` })),
      h("div.board__sub", { text: b.cat.sub }));
    for (const p of placed) {
      const g = p.g, i = this.tiles.length;
      const o = primaryOut(g);
      const badges = [h("span.tb", { class: `tb tb--${g.family}`, text: FAMILY[g.family] ?? g.family })];
      if (svgOut(g) || g.layerMode === "vector") badges.push(h("span.tb.tb--svg", { text: "SVG" }));
      if (g.layerMode === "raster-stack") badges.push(h("span.tb.tb--svg", { text: "LAYERS" }));
      if (isAlpha(g)) badges.push(h("span.tb.tb--rgba", { text: "RGBA" }));
      const sz = g.applied?.imageSize;
      if (sz) badges.push(h("span.tb", { text: sz }));
      if (g.costUsd != null) badges.push(h("span.tb.tb--cost", { text: fmtCost(g.costUsd) }));
      const img = h("img", { alt: "", decoding: "async", draggable: "false" });
      img.addEventListener("load", () => tileEl.classList.add("is-loaded"));
      const tileEl = h("div.tile", {
        class: `tile${isAlpha(g) ? " is-alpha" : ""}`, "data-i": i, "--c": b.cat.c,
        style: { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px` },
      },
        img,
        h("button.tile__expand", {
          type: "button",
          title: "Expand full screen",
          "aria-label": "Expand full screen",
          onpointerdown: (e) => e.stopPropagation(),
          onclick: (e) => { e.stopPropagation(); Lightbox.open(g, b.list); },
        }, "⤢"),
        h("div.tile__badges", null, badges),
        isChained(g) ? h("span.tile__chain", { text: "↳", title: "Part of a chain" }) : null
      );
      el.append(tileEl);
      const t = { g, el: tileEl, img, src: o?.url, preThumb: o?.thumbUrl, wx: b.x + p.x, wy: b.y + p.y, w: p.w, h: p.h, state: 0, board: b };
      this.tiles.push(t);
      this.tileByGen.set(g.id, t);
    }
    this.world.append(el);
  },
  renderLabels() {
    this.labelsEl.textContent = "";
    for (const b of this.boards) {
      b.label = h("button.flabel", { "--c": b.cat.c, onclick: () => this.flyToBoard(b) },
        h("i"), h("b", { text: b.cat.name }), h("span", { text: String(b.list.length) }));
      this.labelsEl.append(b.label);
    }
  },
  placeLabels() {
    const { x, y, k } = this.cam;
    this.labelsEl.dataset.hide = String(k > 0.34);
    if (k > 0.34) return;
    for (const b of this.boards) {
      b.label.style.transform = `translate(${x + b.x * k}px, ${y + b.y * k - 34}px)`;
      b.label.style.maxWidth = `${Math.max(28, b.w * k)}px`;
    }
  },
  renderRail() {
    this.rail.textContent = "";
    this.rail.append(h("button.pill", { "--c": "#EFFE4B", onclick: () => this.fit() }, h("i"), "All", h("b", { text: String(store.gens.length) })));
    for (const b of this.boards) {
      b.pill = h("button.pill", { "--c": b.cat.c, onclick: () => this.flyToBoard(b), title: b.cat.name }, h("i"), b.cat.name, h("b", { text: String(b.list.length) }));
      this.rail.append(b.pill);
    }
  },
  updateRail() {
    const v = this.cam.viewRect();
    const cx = v.x + v.w / 2, cy = v.y + v.h / 2;
    let best = null, bd = Infinity;
    const zoomedIn = v.w < BOARD_W * 3.4;
    for (const b of this.boards) {
      const d = Math.hypot(clamp(cx, b.x, b.x + b.w) - cx, clamp(cy, b.y, b.y + b.h) - cy);
      if (d < bd) { bd = d; best = b; }
    }
    for (const b of this.boards) b.pill?.setAttribute("aria-current", String(zoomedIn && b === best));
  },
  flyToBoard(b) { this.cam.flyTo(b, { maxK: 0.95 }); },
  fit(duration = 1100) { if (this.boundsRect) this.cam.flyTo(this.boundsRect, { maxK: 1, duration }); },
  // LOD: thumbs for everything visible, originals only where they are big on screen.
  refreshLOD() {
    const v = this.cam.viewRect();
    const m = Math.max(v.w, v.h) * 0.35;
    const cx = v.x + v.w / 2, cy = v.y + v.h / 2;
    const dpr = window.devicePixelRatio || 1;
    const wantHi = this.cam.k * TILE_W * dpr > THUMB_W * 1.2;
    const visible = [];
    for (const t of this.tiles) {
      const inView = t.wx + t.w > v.x - m && t.wx < v.x + v.w + m && t.wy + t.h > v.y - m && t.wy < v.y + v.h + m;
      if (!inView) { if (t.state === 2) this.setLo(t); continue; }
      const strictly = t.wx + t.w > v.x && t.wx < v.x + v.w && t.wy + t.h > v.y && t.wy < v.y + v.h;
      if (t.state === 0) visible.push(t);
      if (strictly && wantHi && t.state === 1) this.setHi(t);
      else if (!wantHi && t.state === 2) this.setLo(t);
    }
    visible.sort((a, b) => Math.hypot(a.wx - cx, a.wy - cy) - Math.hypot(b.wx - cx, b.wy - cy));
    this.queue.replace(visible);
  },
  async loadThumb(t) {
    if (t.state !== 0 || !t.src) return;
    t.state = -1;
    const url = t.preThumb ? t.preThumb : await Thumbs.get(t.src);
    t.lo = url;
    t.img.src = url;
    t.state = 1;
  },
  setHi(t) { t.state = 2; t.img.src = t.src; this.hiSet.add(t); },
  setLo(t) { t.state = 1; t.img.src = t.lo; this.hiSet.delete(t); },
  focusTile(id, on) {
    for (const el of this.world.querySelectorAll(".tile.is-focus")) el.classList.remove("is-focus");
    const t = this.tileByGen.get(id);
    if (t && on) t.el.classList.add("is-focus");
  },
  minimapSource() {
    return {
      cam: this.cam,
      bounds: () => this.boundsRect,
      rects: () => [
        ...this.boards.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h, fill: "rgba(19,22,31,0.95)", stroke: b.cat.c + "AA", radius: 4 })),
        ...this.tiles.map((t) => ({ x: t.wx, y: t.wy, w: t.w, h: t.h, fill: "rgba(255,255,255,0.13)", radius: 1 })),
      ],
    };
  },
};

// ── 7 · Inspector ─────────────────────────────────────────────────────────
const Inspector = {
  el: $("#inspector"), body: $("#insp-body"), g: null, list: [], checker: false,
  init() {
    $("#insp-close").onclick = () => this.close();
    $("#insp-prev").onclick = () => this.step(-1);
    $("#insp-next").onclick = () => this.step(1);
  },
  get isOpen() { return this.el.getAttribute("aria-hidden") === "false"; },
  open(g, from = "spatial") {
    if (!g) return;
    this.g = g;
    this.from = from;
    const t = Spatial.tileByGen.get(g.id);
    this.list = t ? t.board.list : [g];
    this.checker = isAlpha(g);
    this.render();
    this.el.setAttribute("aria-hidden", "false");
    Spatial.focusTile(g.id, true);
  },
  close() {
    this.el.setAttribute("aria-hidden", "true");
    Spatial.focusTile(null, false);
  },
  step(d) {
    if (!this.g) return;
    const i = this.list.indexOf(this.g);
    const next = this.list[(i + d + this.list.length) % this.list.length];
    this.open(next, this.from);
    const t = Spatial.tileByGen.get(next.id);
    if (t && UI.mode === "spatial") {
      const v = Spatial.cam.viewRect();
      if (t.wx < v.x || t.wx + t.w > v.x + v.w * 0.62 || t.wy < v.y || t.wy + t.h > v.y + v.h) {
        Spatial.cam.animateTo({ x: t.wx + t.w / 2, y: t.wy + t.h / 2 }, Spatial.cam.k, { x: Spatial.cam.w * 0.34, y: Spatial.cam.h * 0.52 }, 520);
      }
    }
  },
  render() {
    const g = this.g;
    const cat = catOf(g);
    const o = primaryOut(g), sv = svgOut(g);
    $("#insp-cat").replaceChildren(h("i", { "--c": cat.c }), cat.name);
    $("#insp-cat").style.setProperty("--c", cat.c);
    const i = this.list.indexOf(g);
    $("#insp-pos").textContent = this.list.length > 1 ? `${i + 1} / ${this.list.length}` : "";

    const img = h("img", { src: o?.url, alt: slug(g.id), style: { cursor: "zoom-in" }, title: "Click to expand full screen", onclick: () => Lightbox.open(g, this.list) });
    const imgBox = h("div.insp__img", { class: `insp__img${this.checker ? " is-checker" : ""}` }, img,
      h("div.insp__imgbar", null,
        h("button.btn.btn--sm.btn--expand", { title: "Expand full screen", onclick: () => Lightbox.open(g, this.list) }, "⤢ Fullscreen"),
        h("button.btn.btn--sm", { "aria-pressed": String(this.checker), title: "Alpha checkerboard", onclick: (e) => {
          this.checker = !this.checker;
          imgBox.classList.toggle("is-checker", this.checker);
          e.currentTarget.setAttribute("aria-pressed", String(this.checker));
        } }, "▦ Alpha"),
        sv && o?.kind === "raster" ? h("button.btn.btn--sm", { "aria-pressed": "false", title: "Show SVG output", onclick: (e) => {
          const on = e.currentTarget.getAttribute("aria-pressed") !== "true";
          e.currentTarget.setAttribute("aria-pressed", String(on));
          img.src = on ? sv.url : o.url;
        } }, "SVG") : null));

    const a = g.applied ?? {};
    const pills = [
      [g.model, "is-y"], [FAMILY[g.family] ?? g.family, ""], [a.aspectRatio, ""], [a.imageSize, "is-y"],
      [a.thinkingLevel && `${a.thinkingLevel} thinking`, ""], [a.background && a.background !== "AUTO" && a.background, a.background === "TRANSPARENT" ? "is-c" : ""],
      [a.task && a.task !== "DEFAULT" && a.task, "is-l"], [g.layerMode && g.layerMode !== "raster" && g.layerMode.toUpperCase(), "is-l"],
      [o && `${o.w}×${o.h}`, ""], [o && fmtBytes(o.bytes), ""], [fmtMs(g.timing?.totalMs), ""], [fmtCost(g.costUsd), "is-a"],
    ].filter(([v]) => v);

    const refs = g.refs?.length ? h("div.insp__sec", null,
      h("span.caps", { text: `References · ${g.refs.length}` }),
      h("div.insp__refs", null, g.refs.map((r) => h("div.insp__ref", null,
        h("div.nimg", null, h("img", { src: r.url, alt: r.role, loading: "lazy" })),
        h("span.role", { text: r.role }),
        r.note ? h("span.note", { text: sanitize(r.note) }) : null)))) : null;

    const chain = this.chainOf(g);
    const chainEl = chain.length > 1 ? h("div.insp__sec", null,
      h("span.caps", { text: `Chain · ${chain.length} steps` }),
      h("div.chainrow", null, chain.map((c) => h("button", { "aria-current": String(c.id === g.id), title: slug(c.id), onclick: () => this.open(c, this.from) },
        h("img", { src: primaryOut(c)?.url, alt: "", loading: "lazy" }))))) : null;

    const pipe = Nodes.pipeFor(g.id);
    const canNode = pipe || isChained(g) || g.refs?.length || hasLayers(g);
    const copyBtn = h("button.btn.btn--sm", { onclick: async () => {
      try { await navigator.clipboard.writeText(sanitize(g.prompt)); toast("Prompt copied"); } catch { toast("Clipboard blocked"); }
    } }, "Copy");

    this.body.replaceChildren(...[
      imgBox,
      h("div.insp__sec", null, h("h2.insp__title", { text: slug(g.id) }), h("div.cfg", null, pills.map(([v, c]) => h("span", { class: c, text: v })))),
      h("div.insp__actions", null,
        canNode ? h("button.btn.btn--primary", { onclick: () => Nodes.openFor(g) }, pipe ? `Open in Node View · ${pipe.num}` : "Open in Node View") : null,
        h("a.btn", { href: `/?gen=${encodeURIComponent(g.id)}`, target: "_blank", rel: "noopener", style: { textDecoration: "none" } }, "Open in Banana Studio ↗"),
        h("a.btn", { href: (sv && g.layerMode === "vector" ? sv : o)?.url, target: "_blank", rel: "noopener", style: { textDecoration: "none" } }, "Full file ↗")),
      h("div.insp__sec", null, h("div.insp__sechead", null, h("span.caps", { text: "Prompt" }), h("span.insp__spacer"), copyBtn),
        h("pre.insp__prompt", { text: sanitize(g.prompt) })),
      refs, chainEl].filter(Boolean));
  },
  chainOf(g) {
    const up = [];
    let cur = g;
    const seen = new Set();
    while (cur && !seen.has(cur.id)) { seen.add(cur.id); up.unshift(cur); cur = cur.parentId ? store.get(cur.parentId) : null; }
    return [...up, ...(store.children.get(g.id) ?? [])];
  },
};

// ── 8 · Layer stack (shared by Layers nodes + the full-layers modal) ──────
const layerCache = new Map();
/** → { layers: [{name, url, kind}], stats, w, h } */
function loadLayers(src) {
  const key = src.gen ?? src.key;
  if (layerCache.has(key)) return layerCache.get(key);
  const p = (async () => {
    if (src.list) return { layers: src.list, stats: null, w: src.w, h: src.h };
    const g = store.get(src.gen);
    const sv = svgOut(g);
    const base = primaryOut(g);
    if (!sv) return { layers: [{ name: "flattened", url: base.url, kind: "image" }], stats: null, w: base.w, h: base.h };
    const text = await (await fetch(sv.url)).text();
    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    const root = doc.documentElement;
    const vb = (root.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
    const w = +root.getAttribute("width") || vb[2] || base.w, hh = +root.getAttribute("height") || vb[3] || base.h;
    const stats = { g: doc.querySelectorAll("g").length, image: doc.querySelectorAll("image").length, text: doc.querySelectorAll("text").length };
    if (g.layerMode === "raster-stack") {
      const imgs = [...root.querySelectorAll("image")];
      return {
        layers: imgs.map((im, i) => ({ name: i === 0 ? "01 · base plate" : `${String(i + 1).padStart(2, "0")} · cutout`, url: im.getAttribute("href") ?? im.getAttribute("xlink:href"), kind: "image" })),
        stats, w: base.w, h: base.h,
      };
    }
    // vector: every top-level <g> outside <defs> is a layer → one SVG image per layer
    const groups = [...root.children].filter((el) => el.tagName === "g");
    if (!groups.length) return { layers: [{ name: "svg", url: sv.url, kind: "vector" }], stats, w, h: hh };
    const kindOf = (el) => {
      const refd = [...el.querySelectorAll("use")].map((u) => doc.getElementById((u.getAttribute("href") ?? u.getAttribute("xlink:href") ?? "").slice(1))).filter(Boolean);
      const all = [el, ...refd];
      if (all.some((n) => n.tagName === "text" || n.querySelector("text"))) return "text";
      if (all.some((n) => n.tagName === "image" || n.querySelector("image"))) return "image";
      return "vector";
    };
    const ser = new XMLSerializer();
    const layers = groups.map((grp) => {
      for (const other of groups) other.setAttribute("display", other === grp ? "inline" : "none");
      const blob = new Blob([ser.serializeToString(doc)], { type: "image/svg+xml" });
      const id = grp.getAttribute("id") ?? "group";
      return { name: id.replace(/^layer[-_]?/, "").replace(/[-_]+/g, " "), url: URL.createObjectURL(blob), kind: kindOf(grp) };
    });
    return { layers, stats, w, h: hh };
  })();
  layerCache.set(key, p);
  p.catch(() => layerCache.delete(key));
  return p;
}

const LSTACK_EXTRA = 22 + 170 + 26 + 30; // stats row + fixed list + buttons + gaps (keeps node height deterministic)
function LayerStack(data, { big = false, previewH, onOpenFull } = {}) {
  const { layers, stats, w, h: hh } = data;
  const stage = h("div.lprev__stage");
  const prev = h("div.lprev", { style: previewH ? { height: `${previewH}px` } : { aspectRatio: `${w} / ${hh}` } }, stage);
  const gap = big ? 70 : 34;
  const imgs = layers.map((L, i) => {
    const img = h("img.lprev__layer", { src: L.url, alt: L.name, draggable: "false" });
    img.dataset.z = String((i - (layers.length - 1) / 2) * gap);
    stage.append(img);
    return img;
  });
  let exploded = false;
  const setExplode = (on) => {
    exploded = on;
    prev.classList.toggle("is-exploded", on);
    imgs.forEach((img) => (img.style.transform = on ? `translateZ(${img.dataset.z}px)` : ""));
    explodeBtn.setAttribute("aria-pressed", String(on));
  };
  const rows = layers.map((L, i) => {
    const row = h("div.lrow", { "data-nodrag": "", role: "checkbox", "aria-checked": "true", tabindex: "0", onclick: () => {
      const off = !row.classList.contains("is-off");
      row.classList.toggle("is-off", off);
      row.setAttribute("aria-checked", String(!off));
      imgs[i].classList.toggle("is-off", off);
    } },
      h("span.lrow__cb"),
      h("span.lrow__thumb", null, h("img", { src: L.url, alt: "", loading: "lazy" })),
      h("span.lrow__name", { text: L.name }),
      h("span.lrow__kind", { class: `lrow__kind${L.kind === "text" ? " is-text" : ""}`, text: L.kind === "text" ? "<text>" : L.kind === "image" ? "<image>" : "<g>" }));
    return row;
  }).reverse(); // top layer first, like every layers panel
  const explodeBtn = h("button.btn.btn--sm", { "data-nodrag": "", "aria-pressed": "false", onclick: () => setExplode(!exploded) }, "Explode");
  const statsEl = h("div.cfg.lstats", null,
    h("span", { class: "is-l", text: `${layers.length} layers` }),
    stats ? [stats.g ? h("span", { text: `${stats.g} <g>` }) : null, stats.image ? h("span", { text: `${stats.image} <image>` }) : null, stats.text ? h("span", { class: "is-y", text: `${stats.text} live <text>` }) : null] : null);
  const btns = h("div.lbtns", null, explodeBtn,
    onOpenFull ? h("button.btn.btn--sm", { "data-nodrag": "", onclick: onOpenFull }, "Open Full Layers") : null);
  const list = h("div.llist", null, rows);
  if (big) return h("div.lstack.lstack--big", null, prev, h("div.lside", null, statsEl, list, btns));
  return h("div.lstack", null, prev, statsEl, list, btns);
}

const Modal = {
  el: $("#modal"),
  init() {
    this.el.addEventListener("click", (e) => e.target.closest("[data-close]") && this.close());
  },
  get isOpen() { return !this.el.hidden; },
  async openLayers(src, title) {
    $("#modal-title").textContent = title;
    const body = $("#modal-body");
    body.replaceChildren(h("div.pending", { style: { height: "320px" } }, h("div", null, h("div.spinner"), h("div.pending__t", { text: "PARSING LAYERS…" }))));
    this.el.hidden = false;
    try { body.replaceChildren(LayerStack(await loadLayers(src), { big: true })); }
    catch (err) { body.replaceChildren(h("div.note", { text: `Could not load layers: ${err.message}` })); }
  },
  close() { this.el.hidden = true; },
};

// ── 9 · Pipelines (curated real-data showcase graphs) ─────────────────────
// Node: { k, t: prompt|ref|output|edit|layers, col, y?, gen?, src?, ... }
// Edge: [from, to, TYPE, label?]   TYPE ∈ PROMPT REF OUTPUT EDIT LAYERS
const DEMO = "/demos/assets/";
const CARD_BRANDS = {
  porsche: { label: "Porsche", ids: ["g_amir_b01-card-porsche-front", "g_amir_b02-card-porsche-low15", "g_amir_b03-card-porsche-probe10"] },
  hermes: { label: "Hermès", ids: ["g_amir_b04-card-hermes-front", "g_amir_b05-card-hermes-low15", "g_amir_b06-card-hermes-probe10"] },
  ferrari: { label: "Ferrari", ids: ["g_amir_b07-card-ferrari-front", "g_amir_b08-card-ferrari-low15", "g_amir_b09-card-ferrari-probe10"] },
};
const PIPES = [
  {
    key: "supercar", name: "Supercar → Finish Edit → Layers",
    sub: "macro → rose-gold carbon finish edit → single-call layer decomposition",
    build: () => ({
      nodes: [
        { k: "p0", t: "prompt", col: 0, gen: "g_pack3_m01-bugatti-tourbillon-cluster" },
        { k: "o0", t: "output", col: 1, gen: "g_pack3_m01-bugatti-tourbillon-cluster" },
        { k: "p1", t: "prompt", col: 1, gen: "g_pack3_ch1-bugatti-edit-gold-carbon", label: "EDIT PROMPT" },
        { k: "e1", t: "edit", col: 2, gen: "g_pack3_ch1-bugatti-edit-gold-carbon", before: { gen: "g_pack3_m01-bugatti-tourbillon-cluster" } },
        { k: "p2", t: "prompt", col: 2, gen: "g_pack3_ch2-bugatti-decomp-3layers", label: "DECOMPOSE" },
        { k: "l2", t: "layers", col: 3, gen: "g_pack3_ch2-bugatti-decomp-3layers" },
      ],
      edges: [["p0", "o0", "PROMPT"], ["o0", "e1", "OUTPUT", "BASE_IMAGE"], ["p1", "e1", "PROMPT"], ["e1", "l2", "EDIT", "BASE_IMAGE"], ["p2", "l2", "PROMPT"]],
    }),
  },
  {
    key: "framer", name: "Framer Ref → Website → Layered SVG",
    sub: "style ref → original website hero → live-editable <text> + <g> SVG",
    build: () => ({
      nodes: [
        { k: "r0", t: "ref", col: 0, refOf: "g_pack3_f01-web-novak-ai-robotics", refIndex: 0, role: "STYLE" },
        { k: "p0", t: "prompt", col: 0, gen: "g_pack3_f01-web-novak-ai-robotics" },
        { k: "o0", t: "output", col: 1, gen: "g_pack3_f01-web-novak-ai-robotics" },
        { k: "p1", t: "prompt", col: 1, gen: "g_pack3_ch3-framer-to-layered-svg", label: "SVG_LAYERING" },
        { k: "l1", t: "layers", col: 2, gen: "g_pack3_ch3-framer-to-layered-svg" },
      ],
      edges: [["r0", "o0", "REF", "STYLE"], ["p0", "o0", "PROMPT"], ["o0", "l1", "OUTPUT", "BASE_IMAGE"], ["p1", "l1", "PROMPT"]],
    }),
  },
  {
    key: "ugc", name: "UGC Close-Up → Identity Lock → Relight → Ad SVG",
    sub: "creator frame → same identity, new scene → relight edit · branch → layered SVG ad",
    build: () => ({
      nodes: [
        { k: "p0", t: "prompt", col: 0, gen: "g_pack3_u01-ugc-hero-skincare-dropper" },
        { k: "o0", t: "output", col: 1, gen: "g_pack3_u01-ugc-hero-skincare-dropper" },
        { k: "p1", t: "prompt", col: 1, gen: "g_pack3_u02-ugc-hero-iced-matcha-ref", label: "IDENTITY PROMPT" },
        { k: "o1", t: "output", col: 2, gen: "g_pack3_u02-ugc-hero-iced-matcha-ref" },
        { k: "p2", t: "prompt", col: 2, gen: "g_pack3_ch4-ugc-evening-cafe-relight", label: "RELIGHT" },
        { k: "e2", t: "edit", col: 3, gen: "g_pack3_ch4-ugc-evening-cafe-relight", before: { gen: "g_pack3_u02-ugc-hero-iced-matcha-ref" } },
        { k: "p3", t: "prompt", col: 1, gen: "g_pack3_ch5-ugc-to-layered-svg-ad", label: "SVG AD" },
        { k: "l3", t: "layers", col: 2, gen: "g_pack3_ch5-ugc-to-layered-svg-ad" },
      ],
      edges: [["p0", "o0", "PROMPT"], ["o0", "o1", "REF", "IDENTITY"], ["p1", "o1", "PROMPT"], ["o1", "e2", "OUTPUT", "BASE_IMAGE"], ["p2", "e2", "PROMPT"],
        ["o0", "l3", "REF", "IDENTITY"], ["p3", "l3", "PROMPT"]],
    }),
  },
  {
    key: "cards", name: "3-Angle Luxury Card Chain",
    sub: "front card → parallel angle re-shoots, same object & lighting",
    brands: CARD_BRANDS, brand: "porsche",
    build: (pipe) => {
      const [f, l, p] = CARD_BRANDS[pipe.brand].ids;
      return {
        nodes: [
          { k: "p0", t: "prompt", col: 0, gen: f },
          { k: "o0", t: "output", col: 1, gen: f },
          { k: "p1", t: "prompt", col: 1, gen: l, label: "ANGLE · LOW 15°" },
          { k: "o1", t: "output", col: 2, gen: l, label: "LOW 15°" },
          { k: "p2", t: "prompt", col: 1, gen: p, label: "ANGLE · PROBE 10°" },
          { k: "o2", t: "output", col: 2, gen: p, label: "PROBE 10°" },
        ],
        edges: [["p0", "o0", "PROMPT"], ["o0", "o1", "EDIT", "LOW 15°"], ["p1", "o1", "PROMPT"], ["o0", "o2", "EDIT", "PROBE 10°"], ["p2", "o2", "PROMPT"]],
      };
    },
  },
  {
    key: "milan", name: "Milan Desk → 6-Layer Isolation + Night Relight",
    sub: "1 flat JPG → night relight edit · branch → 6 pixel-aligned RGBA layers",
    build: () => ({
      nodes: [
        { k: "o0", t: "output", col: 0, src: { url: DEMO + "iso2_studio_orig.jpg", w: 2720, h: 1530 }, label: "SOURCE PLATE", title: "iso2_studio_orig.jpg" },
        { k: "p1", t: "prompt", col: 1, text: "Relight the exact same Milan desk scene to midnight: brass dome lamp switched on, warm tungsten pool on the desk, cool window spill, every object locked in place.", cfg: [["gemini-nano-banana-3", "is-y"], ["2K", ""], ["HIGH thinking", ""], ["RELIGHT", "is-v"]], label: "RELIGHT" },
        { k: "e1", t: "edit", col: 2, src: { url: DEMO + "iso2_studio_night.jpg", w: 2720, h: 1530 }, before: { url: DEMO + "iso2_studio_orig.jpg" }, title: "iso2_studio_night.jpg" },
        { k: "p2", t: "prompt", col: 1, text: "Decompose this photo into pixel-aligned RGBA layers on the original canvas: inpainted clean desk, brass dome lamp, Leica M11, espresso cup, orange sketchbook, eucalyptus vase.", cfg: [["gemini-nano-banana-3", "is-y"], ["1 call → 6 layers", "is-l"], ["TRANSPARENT", "is-c"]], label: "ISOLATE" },
        { k: "l2", t: "layers", col: 2, layerSrc: { key: "milan", w: 1344, h: 756, list: [
          { name: "inpainted clean desk", url: DEMO + "iso2_bg.png", kind: "image" },
          { name: "eucalyptus vase", url: DEMO + "iso2_vase.png", kind: "image" },
          { name: "orange sketchbook", url: DEMO + "iso2_notebook.png", kind: "image" },
          { name: "espresso cup", url: DEMO + "iso2_cup.png", kind: "image" },
          { name: "leica m11 camera", url: DEMO + "iso2_leica.png", kind: "image" },
          { name: "brass dome lamp", url: DEMO + "iso2_lamp.png", kind: "image" },
        ] }, title: "iso2 · 6 layers" },
      ],
      edges: [["o0", "e1", "OUTPUT", "BASE_IMAGE"], ["p1", "e1", "PROMPT"], ["o0", "l2", "OUTPUT", "BASE_IMAGE"], ["p2", "l2", "PROMPT"]],
    }),
  },
  {
    key: "sneaker", name: "Flat Sneaker Photo → Hybrid Layered SVG",
    sub: "flat product photo → SVG ad with <g> layers, embedded <image> plates and type",
    build: () => ({
      nodes: [
        { k: "p0", t: "prompt", col: 0, gen: "g_mega_e03-levitating-sneaker-chalk-burst" },
        { k: "o0", t: "output", col: 1, gen: "g_mega_e03-levitating-sneaker-chalk-burst", label: "SOURCE PHOTO" },
        { k: "p1", t: "prompt", col: 1, gen: "g_amir_d05-svg-ad-nike-defy-gravity", label: "SVG_LAYERING" },
        { k: "l1", t: "layers", col: 2, gen: "g_amir_d05-svg-ad-nike-defy-gravity" },
      ],
      edges: [["p0", "o0", "PROMPT"], ["o0", "l1", "OUTPUT", "PRODUCT"], ["p1", "l1", "PROMPT"]],
    }),
  },
];
PIPES.forEach((p, i) => (p.num = String(i + 1).padStart(2, "0")));

/** Build an ad-hoc graph for any generation: ancestors → it → children, plus refs. */
function adhocPipe(g) {
  const chain = Inspector.chainOf(g).filter((c) => !store.children.get(g.id)?.includes(c));
  const kids = store.children.get(g.id) ?? [];
  const nodes = [], edges = [];
  const root = chain[0];
  nodes.push({ k: "p0", t: "prompt", col: 0, gen: root.id });
  const kindFor = (c, parent) => (hasLayers(c) ? "layers" : parent && primaryOut(parent)?.kind === "raster" && primaryOut(c)?.kind === "raster" ? "edit" : "output");
  chain.forEach((c, i) => {
    const parent = i ? chain[i - 1] : null;
    const t = kindFor(c, parent);
    nodes.push({ k: `n${i}`, t, col: i + 1, gen: c.id, before: t === "edit" ? { gen: parent.id } : undefined });
    if (i === 0) edges.push(["p0", "n0", "PROMPT"]);
    else {
      const pt = nodes.find((n) => n.k === `n${i - 1}`).t;
      edges.push([`n${i - 1}`, `n${i}`, pt === "edit" ? "EDIT" : pt === "layers" ? "LAYERS" : "OUTPUT", c.refs?.[0]?.role]);
      nodes.push({ k: `p${i}`, t: "prompt", col: i, gen: c.id, label: "STEP PROMPT" });
      edges.push([`p${i}`, `n${i}`, "PROMPT"]);
    }
  });
  const last = `n${chain.length - 1}`;
  kids.forEach((c, j) => {
    const t = kindFor(c, g);
    nodes.push({ k: `c${j}`, t, col: chain.length + 1, gen: c.id, before: t === "edit" ? { gen: g.id } : undefined });
    const lt = nodes.find((n) => n.k === last).t;
    edges.push([last, `c${j}`, lt === "edit" ? "EDIT" : "OUTPUT", c.refs?.[0]?.role]);
  });
  if (!g.parentId && g.refs?.length) {
    g.refs.slice(0, 4).forEach((r, j) => {
      nodes.push({ k: `r${j}`, t: "ref", col: 0, refOf: g.id, refIndex: j });
      edges.push([`r${j}`, last, "REF", r.role]);
    });
  }
  return { key: `adhoc-${g.id}`, num: "↳", name: `Inspect · ${slug(g.id)}`, sub: `${chain.length + kids.length}-step chain auto-wired from /api/generations`, build: () => ({ nodes, edges }) };
}

// ── 10 · Node view ────────────────────────────────────────────────────────
const TYPE_COLOR = { PROMPT: "#EFFE4B", REF: "#38BDF8", OUTPUT: "#34D399", EDIT: "#A78BFA", LAYERS: "#FF7A59" };
const TYPE_LABEL = { PROMPT: "PROMPT", REF: "REF IMAGE", OUTPUT: "OUTPUT", EDIT: "EDIT", LAYERS: "LAYERS" };
const OUT_TYPE = { prompt: "PROMPT", ref: "REF", output: "OUTPUT", edit: "EDIT", layers: "LAYERS" };
const NODE_W = { prompt: 320, ref: 250, output: 300, edit: 340, layers: 350 };
const COL_W = 450, ROW_GAP = 56, PIPE_GAP = 260, TITLE_H = 190, PIPE_COLS = 3, PIPE_COL_W = 2150;
const HEAD_H = 40, PORT_TOP = HEAD_H + 16, PORT_STEP = 24;

const Nodes = {
  vp: $("#nd-viewport"), world: $("#nd-world"), nodesEl: $("#nd-nodes"), wireG: $("#nd-wire-g"), pulseG: $("#nd-pulse-g"), defs: $("#nd-defs"),
  bar: $("#nd-pipebar"),
  cam: null, groups: [], nodes: [], wires: [], pos: new Map(), adhoc: null, current: "all", built: false, flow: false, raf: 0, t0: 0,
  init() {
    this.cam = new Camera(this.vp, this.world, {
      min: 0.08, max: 2.5,
      canPan: (e) => !e.target.closest(".node, .ptitle .pill"),
      onChange: () => { Minimap.source?.cam === this.cam && Minimap.draw(); UI.zoomLabel(this.cam); },
      onIdle: () => this.refreshLOD(),
    });
    this.nodesEl.addEventListener("pointerdown", (e) => this.onNodeDown(e));
    $("#btn-flow").onclick = () => this.toggleFlow();
  },
  pipes() { return this.adhoc ? [...PIPES, this.adhoc] : PIPES; },
  pipeFor(genId) {
    for (const p of PIPES) {
      const spec = p.build(p);
      if (spec.nodes.some((n) => n.gen === genId || n.before?.gen === genId)) return p;
      if (p.brands) for (const b of Object.values(p.brands)) if (b.ids.includes(genId)) return p;
    }
    return null;
  },
  openFor(g) {
    let pipe = this.pipeFor(g.id);
    if (pipe?.brands) for (const [bk, b] of Object.entries(pipe.brands)) if (b.ids.includes(g.id)) pipe.brand = bk;
    if (!pipe) { this.adhoc = adhocPipe(g); pipe = this.adhoc; }
    Inspector.close();
    this.built = false;
    UI.setMode("nodes", { fit: false });
    const node = this.nodes.find((n) => n.pipe === pipe && n.spec.gen === g.id) ?? this.nodes.find((n) => n.pipe === pipe);
    this.select(pipe.key, false);
    const grp = this.groups.find((gr) => gr.pipe === pipe);
    if (grp) this.cam.flyTo(grp.rect, { maxK: 1 });
    if (node) { node.el.classList.add("is-focus"); setTimeout(() => node.el.classList.remove("is-focus"), 2400); }
  },

  // ── build ──
  build() {
    this.nodesEl.textContent = "";
    this.wireG.textContent = "";
    this.pulseG.textContent = "";
    this.defs.textContent = "";
    this.groups = []; this.nodes = []; this.wires = [];
    // 3-up grid so "All Pipelines" fills a 16:10 frame
    let gy = 0, rowBottom = 0;
    this.pipes().forEach((pipe, i) => {
      const col = i % PIPE_COLS;
      if (i && col === 0) gy = rowBottom + PIPE_GAP;
      const grp = this.buildPipe(pipe, col * PIPE_COL_W, gy);
      this.groups.push(grp);
      rowBottom = Math.max(rowBottom, grp.rect.y + grp.rect.h);
    });
    this.renderBar();
    this.updateWires();
    this.built = true;
    Minimap.source?.cam === this.cam && Minimap.draw();
  },
  buildPipe(pipe, gx, gy) {
    const spec = pipe.build(pipe);
    const title = h("div.ptitle", { style: { transform: `translate(${gx}px, ${gy}px)` } },
      h("div.ptitle__num", { text: pipe.num === "↳" ? "↳ AD-HOC CHAIN" : `PIPELINE ${pipe.num}` }),
      h("div.ptitle__name", { text: pipe.name }),
      h("div.ptitle__sub", { text: pipe.sub }),
      pipe.brands ? h("div.ptitle__brands", null, Object.entries(pipe.brands).map(([bk, b]) =>
        h("button.pill", { "--c": "#FFB020", "aria-selected": String(pipe.brand === bk), onclick: () => { pipe.brand = bk; this.rebuildKeepCamera(); } }, h("i"), b.label))) : null);
    this.nodesEl.append(title);
    const top = gy + TITLE_H;
    const colBottom = new Map();
    const made = new Map();
    // incoming port types per node
    const ins = new Map();
    for (const [, to, type] of spec.edges) {
      if (!ins.has(to)) ins.set(to, []);
      if (!ins.get(to).includes(type)) ins.get(to).push(type);
    }
    let maxX = gx, maxY = top;
    for (const ns of spec.nodes) {
      const node = this.makeNode(pipe, ns, ins.get(ns.k) ?? []);
      this.nodesEl.append(node.el);
      const key = `${pipe.key}:${pipe.brand ?? ""}:${ns.k}`;
      const saved = this.pos.get(key);
      const hgt = node.el.offsetHeight;
      const y0 = colBottom.has(ns.col) ? colBottom.get(ns.col) + ROW_GAP : top + (ns.y ?? 0);
      colBottom.set(ns.col, y0 + hgt);
      node.key = key;
      node.x = saved?.x ?? gx + ns.col * COL_W;
      node.y = saved?.y ?? y0;
      node.w = node.el.offsetWidth; node.h = hgt;
      this.place(node);
      made.set(ns.k, node);
      this.nodes.push(node);
      maxX = Math.max(maxX, node.x + node.w);
      maxY = Math.max(maxY, node.y + node.h);
    }
    for (const [from, to, type, label] of spec.edges) {
      const a = made.get(from), b = made.get(to);
      if (a && b) this.wires.push(this.makeWire(a, b, type, label));
    }
    const titleW = Math.max(640, title.offsetWidth);
    return { pipe, title, rect: { x: gx - 40, y: gy - 40, w: Math.max(maxX, gx + titleW) - gx + 80, h: maxY - gy + 80 }, nodes: [...made.values()] };
  },
  rebuildKeepCamera() { this.build(); },

  makeNode(pipe, ns, inTypes) {
    const g = ns.gen ? store.get(ns.gen) : null;
    const missing = ns.gen && !g;
    const outType = OUT_TYPE[ns.t];
    const w = NODE_W[ns.t];
    const typeLabel = { prompt: ns.label ?? "PROMPT", ref: "REF IMAGE", output: ns.label ? `NB 3 · ${ns.label}` : g && g.family !== "nb3" ? `${FAMILY[g.family]} OUTPUT` : "NB 3 OUTPUT", edit: "EDIT / RELIGHT", layers: "LAYERS" }[ns.t];
    const title = ns.title ?? (ns.gen ? slug(ns.gen) : ns.refOf ? "reference" : "");
    const el = h("div.node", { class: `node node--${ns.t}`, style: { width: `${w}px` } },
      h("header.node__head", null,
        h("span.node__dot"), h("span.node__type", { text: typeLabel }), h("span.node__title", { text: title, title }),
        g ? h("button.node__open", { "data-nodrag": "", title: "Inspect", onclick: () => Inspector.open(g, "nodes") }, "↗") : null));
    // ports strip
    const nPorts = Math.max(inTypes.length, 1);
    const strip = h("div", { style: { position: "relative", height: `${nPorts * PORT_STEP + 8}px`, boxShadow: "inset 0 -1px 0 var(--line-1)", background: "rgb(0 0 0 / 0.14)" } });
    const ports = { in: {}, out: PORT_TOP };
    inTypes.forEach((t, i) => {
      const y = PORT_TOP + i * PORT_STEP;
      ports.in[t] = y;
      strip.append(h("span.port.port--in", { "--pc": TYPE_COLOR[t], style: { top: `${y - HEAD_H}px` } }, h("span.port__label", { text: TYPE_LABEL[t] })));
    });
    strip.append(h("span.port.port--out", { "--pc": TYPE_COLOR[outType], style: { top: `${PORT_TOP - HEAD_H}px` } }, h("span.port__label", { text: TYPE_LABEL[outType] })));
    el.append(strip);
    const body = h("div.node__body");
    el.append(body);
    const node = { pipe, spec: ns, el, g, missing, ports, x: 0, y: 0, w, h: 0 };
    const iw = w - 28;
    try { this.fillBody(node, body, iw); }
    catch (err) { body.replaceChildren(this.pending(ns.gen ?? "asset", 120, "UNAVAILABLE")); node.missing = true; console.warn(err); }
    return node;
  },
  pending(id, height, label = "GENERATING…") {
    return h("div.pending", { style: { height: `${height}px` } },
      h("div", null, h("div.spinner"), h("div.pending__t", { text: label }), h("div.pending__id", { text: slug(id) }), h("div.pending__id", { text: "hit Sync Live when the batch lands" })));
  },
  boxH(iw, w, hh, max = 340) { return Math.round(Math.min(iw * (hh / w), max)); },
  fillBody(node, body, iw) {
    const { spec: ns, g } = node;
    const a = g?.applied ?? {};
    if (ns.t === "prompt") {
      if (ns.gen && !g) { body.append(this.pending(ns.gen, 150)); node.missing = true; return; }
      const text = sanitize(ns.text ?? g.prompt);
      const pt = h("div.prompt-text", { text, title: "Click to expand" });
      const cfg = ns.cfg ?? [
        [g.model, "is-y"], [[a.imageSize, a.aspectRatio].filter(Boolean).join(" · "), ""], [a.thinkingLevel && `${a.thinkingLevel} thinking`, ""],
        [a.background === "TRANSPARENT" && "TRANSPARENT", "is-c"], [a.task && a.task !== "DEFAULT" && a.task, "is-l"],
        [g.refs?.length && `${g.refs.length} ref${g.refs.length > 1 ? "s" : ""}`, "is-c"],
      ];
      body.append(pt, h("div.cfg", null, cfg.filter(([v]) => v).map(([v, c]) => h("span", { class: c, text: v }))));
      return;
    }
    if (ns.t === "ref") {
      const owner = store.get(ns.refOf);
      const r = owner?.refs?.[ns.refIndex ?? 0];
      if (!r) { body.append(this.pending(ns.refOf, 180)); node.missing = true; return; }
      const rimg = h("img", { alt: r.role, draggable: "false" });
      this.setImg(rimg, r.url);
      body.append(h("div.nimg.nimg--cover", { style: { height: `${Math.round(iw * 0.66)}px` } }, rimg),
        h("span.role", { text: r.role ?? ns.role }), r.note ? h("div.note", { text: sanitize(r.note) }) : null);
      return;
    }
    if (ns.t === "output") {
      if (ns.gen && !g) { body.append(this.pending(ns.gen, 260)); node.missing = true; return; }
      const o = g ? primaryOut(g) : ns.src;
      const img = h("img", { alt: "", draggable: "false", decoding: "async" });
      const box = h("div.nimg", { style: { height: `${this.boxH(iw, o.w, o.h)}px`, background: g && isAlpha(g) ? null : "var(--ink-0)" } }, img);
      this.setImg(img, o.url);
      body.append(box, h("div.metrics", null,
        h("div.metric", null, h("b", { text: `${o.w}×${o.h}` }), h("small", { text: a.imageSize ? `${a.imageSize} · res` : "resolution" })),
        h("div.metric", null, h("b", { text: g ? fmtMs(g.timing?.totalMs) : "1 call" }), h("small", { text: "latency" })),
        h("div.metric.metric--cost", null, h("b", { text: g ? fmtCost(g.costUsd) : "NB 3" }), h("small", { text: "cost" }))));
      return;
    }
    if (ns.t === "edit") {
      const before = ns.before?.gen ? primaryOut(store.get(ns.before.gen)) : ns.before;
      const after = g ? primaryOut(g) : ns.src;
      if (!after || !before) { body.append(this.pending(ns.gen ?? ns.before?.gen, 300)); node.missing = true; return; }
      body.append(this.wipe(before.url, after.url, this.boxH(iw, after.w, after.h, 380)),
        h("div.metrics", null,
          h("div.metric", null, h("b", { text: `${after.w}×${after.h}` }), h("small", { text: "resolution" })),
          h("div.metric", null, h("b", { text: g ? fmtMs(g.timing?.totalMs) : "1 call" }), h("small", { text: "latency" })),
          h("div.metric.metric--cost", null, h("b", { text: g ? fmtCost(g.costUsd) : "NB 3" }), h("small", { text: "cost" }))));
      return;
    }
    if (ns.t === "layers") {
      const src = ns.layerSrc ?? { gen: ns.gen };
      if (ns.gen && !g) { body.append(this.pending(ns.gen, 320)); node.missing = true; return; }
      const o = g ? primaryOut(g) : src;
      const previewH = this.boxH(iw, o.w, o.h, 300);
      const ph = h("div.pending", { style: { height: `${previewH + LSTACK_EXTRA}px` } }, h("div", null, h("div.spinner"), h("div.pending__t", { text: "PARSING LAYERS…" })));
      body.append(ph);
      loadLayers(src).then((data) => {
        ph.replaceWith(LayerStack(data, { previewH, onOpenFull: () => Modal.openLayers(src, ns.title ?? slug(ns.gen)) }));
        node.h = node.el.offsetHeight;
        Minimap.source?.cam === this.cam && Minimap.draw();
      }).catch((err) => ph.replaceWith(h("div.note", { text: `Layers unavailable: ${err.message}` })));
    }
  },
  setImg(img, url) {
    // node previews start from the cached thumbnails; refreshLOD swaps in originals when zoomed in
    img.dataset.full = url;
    Thumbs.get(url).then((u) => { if (img.dataset.hi !== "1") img.src = u; });
  },
  refreshLOD() {
    const dpr = window.devicePixelRatio || 1;
    if (this.cam.k * 320 * dpr < THUMB_W * 1.2) return;
    const v = this.cam.viewRect();
    for (const n of this.nodes) {
      if (n.x + n.w < v.x || n.x > v.x + v.w || n.y + n.h < v.y || n.y > v.y + v.h) continue;
      for (const img of n.el.querySelectorAll("img[data-full]")) {
        if (img.dataset.hi === "1") continue;
        img.dataset.hi = "1";
        img.src = img.dataset.full;
      }
    }
  },
  wipe(beforeUrl, afterUrl, height) {
    const b = h("img", { alt: "before", draggable: "false" }), a = h("img.wipe__after", { alt: "after", draggable: "false" });
    this.setImg(b, beforeUrl); this.setImg(a, afterUrl);
    const el = h("div.wipe", { "data-nodrag": "", style: { height: `${height}px` } }, b, a,
      h("span.wipe__tag.wipe__tag--b", { text: "BEFORE" }), h("span.wipe__tag.wipe__tag--a", { text: "AFTER" }),
      h("div.wipe__bar", null, h("div.wipe__knob", { text: "⇔" })));
    const setPos = (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--pos", `${clamp(((e.clientX - r.left) / r.width) * 100, 0, 100)}%`);
    };
    el.addEventListener("pointerdown", (e) => { if (e.button) return; e.stopPropagation(); capture(el, e.pointerId); setPos(e); el._drag = true; });
    el.addEventListener("pointermove", (e) => el._drag && setPos(e));
    el.addEventListener("pointerup", () => (el._drag = false));
    return el;
  },
  place(n) { n.el.style.transform = `translate(${n.x}px, ${n.y}px)`; },

  // ── drag ──
  onNodeDown(e) {
    if (e.button !== 0 || this.cam.space) return;
    const el = e.target.closest(".node");
    if (!el || e.target.closest("[data-nodrag], button, a")) return;
    const node = this.nodes.find((n) => n.el === el);
    if (!node) return;
    e.stopPropagation();
    const start = { sx: e.clientX, sy: e.clientY, x: node.x, y: node.y };
    let moved = false;
    capture(el, e.pointerId);
    const move = (ev) => {
      const dx = (ev.clientX - start.sx) / this.cam.k, dy = (ev.clientY - start.sy) / this.cam.k;
      if (!moved && Math.hypot(ev.clientX - start.sx, ev.clientY - start.sy) < 3) return;
      if (!moved) { moved = true; el.classList.add("is-dragging"); }
      node.x = start.x + dx; node.y = start.y + dy;
      this.place(node);
      this.updateWires(node);
    };
    const up = (ev) => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.classList.remove("is-dragging");
      if (moved) { this.pos.set(node.key, { x: node.x, y: node.y }); Minimap.source?.cam === this.cam && Minimap.draw(); }
      else { const pt = ev.target.closest?.(".prompt-text"); if (pt) pt.classList.toggle("is-open"); }
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  },

  // ── wires ──
  makeWire(a, b, type, label) {
    const id = `wg${this.wires.length}`;
    const from = OUT_TYPE[a.spec.t];
    const grad = svgEl("linearGradient", { id, gradientUnits: "userSpaceOnUse" });
    grad.append(svgEl("stop", { offset: "0", "stop-color": TYPE_COLOR[from] }), svgEl("stop", { offset: "1", "stop-color": TYPE_COLOR[type] }));
    this.defs.append(grad);
    const pending = a.missing || b.missing;
    const g = svgEl("g", { class: `wire${pending ? " wire--pending" : ""}` });
    const glow = svgEl("path", { class: "wire__glow", stroke: TYPE_COLOR[type] });
    const core = svgEl("path", { class: "wire__core", stroke: `url(#${id})` });
    g.append(glow, core);
    let text = null;
    if (label) { text = svgEl("text", { class: "wire__label", fill: TYPE_COLOR[type], "text-anchor": "middle" }); text.textContent = label; g.append(text); }
    this.wireG.append(g);
    const mk = (r, op, fill) => { const c = svgEl("circle", { r, fill, opacity: op }); this.pulseG.append(c); return c; };
    const color = TYPE_COLOR[type];
    const particles = pending ? [] : [0, 0.5].map((phase) => ({ phase, halo: mk(7, 0.22, color), core: mk(2.6, 1, "#fff") }));
    const wave = { halo: mk(13, 0, color), core: mk(4.5, 0, "#fff") };
    return { a, b, type, grad, glow, core, text, particles, wave, len: 1, pending, depth: 0, hit: -1 };
  },
  portXY(n, side, type) {
    return side === "out" ? { x: n.x + n.w, y: n.y + n.ports.out } : { x: n.x, y: n.y + (n.ports.in[type] ?? PORT_TOP) };
  },
  updateWires(only) {
    for (const w of this.wires) {
      if (only && w.a !== only && w.b !== only) continue;
      const p1 = this.portXY(w.a, "out"), p2 = this.portXY(w.b, "in", w.type);
      const dx = Math.max(70, Math.abs(p2.x - p1.x) * 0.5);
      const d = `M${p1.x},${p1.y} C${p1.x + dx},${p1.y} ${p2.x - dx},${p2.y} ${p2.x},${p2.y}`;
      w.glow.setAttribute("d", d);
      w.core.setAttribute("d", d);
      w.grad.setAttribute("x1", p1.x); w.grad.setAttribute("y1", p1.y);
      w.grad.setAttribute("x2", p2.x); w.grad.setAttribute("y2", p2.y);
      w.len = w.core.getTotalLength() || 1;
      if (w.text) {
        const m = w.core.getPointAtLength(w.len * 0.5);
        w.text.setAttribute("x", m.x); w.text.setAttribute("y", m.y - 9);
      }
    }
    if (!only) this.computeDepths();
  },
  computeDepths() {
    const depth = new Map();
    const d = (n, seen = new Set()) => {
      if (depth.has(n)) return depth.get(n);
      if (seen.has(n)) return 0;
      seen.add(n);
      const inc = this.wires.filter((w) => w.b === n);
      const v = inc.length ? Math.max(...inc.map((w) => d(w.a, seen) + 1)) : 0;
      depth.set(n, v);
      return v;
    };
    for (const w of this.wires) w.depth = d(w.a);
    this.maxDepth = Math.max(0, ...this.wires.map((w) => w.depth));
  },

  // ── pulse loop ──
  start() {
    if (this.raf) return;
    this.t0 = this.t0 || performance.now();
    const tick = (now) => {
      this.raf = requestAnimationFrame(tick);
      this.frame((now - this.t0) / 1000);
    };
    this.raf = requestAnimationFrame(tick);
  },
  stop() { cancelAnimationFrame(this.raf); this.raf = 0; },
  frame(t) {
    const v = this.cam.viewRect();
    const STEP = 0.9, cycle = (this.maxDepth + 1) * STEP + 0.7;
    const ct = t % cycle, cycleN = Math.floor(t / cycle);
    for (const w of this.wires) {
      const minX = Math.min(w.a.x, w.b.x), maxX = Math.max(w.a.x + w.a.w, w.b.x);
      const minY = Math.min(w.a.y, w.b.y), maxY = Math.max(w.a.y + w.a.h, w.b.y + w.b.h);
      const vis = maxX > v.x && minX < v.x + v.w && maxY > v.y && minY < v.y + v.h;
      if (!vis) continue;
      for (const p of w.particles) {
        const s = ((t * 150) / w.len + p.phase) % 1;
        const pt = w.core.getPointAtLength(s * w.len);
        const fade = Math.sin(Math.PI * s);
        const op = this.flow ? 0.35 * fade : fade;
        p.halo.setAttribute("cx", pt.x); p.halo.setAttribute("cy", pt.y); p.halo.setAttribute("opacity", 0.22 * op);
        p.core.setAttribute("cx", pt.x); p.core.setAttribute("cy", pt.y); p.core.setAttribute("opacity", 0.9 * op);
      }
      if (this.flow && !w.pending) {
        const local = (ct - w.depth * STEP) / STEP;
        if (local >= 0 && local <= 1) {
          const pt = w.core.getPointAtLength(easeInOut(local) * w.len);
          const op = Math.min(1, Math.sin(Math.PI * Math.min(local * 1.15, 1)) * 1.4);
          w.wave.halo.setAttribute("cx", pt.x); w.wave.halo.setAttribute("cy", pt.y); w.wave.halo.setAttribute("opacity", 0.35 * op);
          w.wave.core.setAttribute("cx", pt.x); w.wave.core.setAttribute("cy", pt.y); w.wave.core.setAttribute("opacity", op);
          w.glow.style.strokeOpacity = String(0.12 + 0.3 * op);
          if (local > 0.92 && w.hit !== cycleN) {
            w.hit = cycleN;
            const el = w.b.el;
            el.classList.remove("is-hit"); void el.offsetWidth; el.classList.add("is-hit");
          }
        } else {
          w.wave.halo.setAttribute("opacity", 0); w.wave.core.setAttribute("opacity", 0);
          w.glow.style.strokeOpacity = "";
        }
      }
    }
  },
  toggleFlow(on = !this.flow) {
    this.flow = on;
    $("#btn-flow").setAttribute("aria-pressed", String(on));
    if (!on) for (const w of this.wires) { w.wave.halo.setAttribute("opacity", 0); w.wave.core.setAttribute("opacity", 0); w.glow.style.strokeOpacity = ""; }
    else this.t0 = performance.now();
  },

  // ── selector + camera ──
  renderBar() {
    this.bar.textContent = "";
    this.bar.append(h("button.pill", { "--c": "#EFFE4B", "aria-selected": String(this.current === "all"), onclick: () => this.select("all") }, h("i"), "All Pipelines"));
    for (const p of this.pipes()) {
      this.bar.append(h("button.pill", { "--c": "#EFFE4B", "aria-selected": String(this.current === p.key), onclick: () => this.select(p.key), title: p.name },
        h("b", { text: p.num }), p.name.replace(/ → /g, " → ")));
    }
  },
  select(key, fly = true) {
    this.current = key;
    for (const el of this.bar.children) el.setAttribute("aria-selected", "false");
    const i = key === "all" ? 0 : this.pipes().findIndex((p) => p.key === key) + 1;
    this.bar.children[i]?.setAttribute("aria-selected", "true");
    if (!fly) return;
    if (key === "all") this.fit();
    else { const grp = this.groups.find((g) => g.pipe.key === key); if (grp) this.cam.flyTo(grp.rect, { maxK: 1, pad: { t: 150, r: 48, b: 64, l: 48 } }); }
  },
  bounds() {
    if (!this.groups.length) return null;
    const xs = this.groups.map((g) => g.rect);
    const x = Math.min(...xs.map((r) => r.x)), y = Math.min(...xs.map((r) => r.y));
    return { x, y, w: Math.max(...xs.map((r) => r.x + r.w)) - x, h: Math.max(...xs.map((r) => r.y + r.h)) - y };
  },
  fit() { const b = this.bounds(); if (b) this.cam.flyTo(b, { maxK: 1, pad: { t: 150, r: 48, b: 64, l: 48 } }); },
  minimapSource() {
    return {
      cam: this.cam,
      bounds: () => this.bounds(),
      rects: () => this.nodes.map((n) => ({ x: n.x, y: n.y, w: n.w, h: n.h || n.el.offsetHeight, fill: TYPE_COLOR[OUT_TYPE[n.spec.t]] + "55", radius: 2 })),
    };
  },
};

// ── 10b · Fullscreen Lightbox ─────────────────────────────────────────────
const Lightbox = {
  el: $("#lightbox"), img: $("#lb-img"), stage: $("#lb-stage"), foot: $("#lb-foot"),
  g: null, list: [], zoomed: false, checker: false, showInfo: true,
  init() {
    for (const btn of this.el.querySelectorAll("[data-lb-close]")) btn.onclick = () => this.close();
    $("#lb-prev").onclick = () => this.step(-1);
    $("#lb-next").onclick = () => this.step(1);
    $("#lb-alpha").onclick = () => this.toggleAlpha();
    $("#lb-zoom").onclick = () => this.toggleZoom();
    $("#lb-info").onclick = () => this.toggleInfo();
    $("#lb-copy").onclick = () => {
      if (!this.g) return;
      navigator.clipboard?.writeText(sanitize(this.g.prompt || "")).then(() => toast("Prompt copied"));
    };
    this.img.onclick = () => this.toggleZoom();
  },
  get isOpen() { return !this.el.hidden; },
  open(g, list = [g]) {
    if (!g) return;
    this.g = g;
    this.list = list?.length ? list : [g];
    this.zoomed = false;
    this.checker = isAlpha(g);
    this.render();
    this.el.hidden = false;
  },
  close() { this.el.hidden = true; this.zoomed = false; this.stage.classList.remove("is-zoom"); },
  step(d) {
    if (!this.g || this.list.length <= 1) return;
    const i = this.list.indexOf(this.g);
    const next = this.list[(i + d + this.list.length) % this.list.length];
    this.open(next, this.list);
  },
  toggleAlpha() {
    this.checker = !this.checker;
    this.stage.classList.toggle("is-checker", this.checker);
    $("#lb-alpha").setAttribute("aria-pressed", String(this.checker));
  },
  toggleZoom() {
    this.zoomed = !this.zoomed;
    this.stage.classList.toggle("is-zoom", this.zoomed);
    $("#lb-zoom").setAttribute("aria-pressed", String(this.zoomed));
  },
  toggleInfo() {
    this.showInfo = !this.showInfo;
    this.foot.hidden = !this.showInfo;
    $("#lb-info").setAttribute("aria-pressed", String(this.showInfo));
  },
  render() {
    const g = this.g, o = primaryOut(g);
    const i = this.list.indexOf(g);
    $("#lb-title").textContent = slug(g.id);
    $("#lb-pos").textContent = this.list.length > 1 ? `${i + 1} / ${this.list.length}` : "";
    $("#lb-prev").hidden = this.list.length <= 1;
    $("#lb-next").hidden = this.list.length <= 1;
    this.img.src = o?.url || "";
    this.img.alt = slug(g.id);
    this.stage.classList.toggle("is-checker", this.checker);
    this.stage.classList.toggle("is-zoom", this.zoomed);
    $("#lb-alpha").setAttribute("aria-pressed", String(this.checker));
    $("#lb-zoom").setAttribute("aria-pressed", String(this.zoomed));
    $("#lb-info").setAttribute("aria-pressed", String(this.showInfo));
    this.foot.hidden = !this.showInfo;
    const a = g.applied ?? {};
    $("#lb-meta").textContent = [FAMILY[g.family] ?? g.family, a.imageSize, a.aspectRatio, o && `${o.w}×${o.h}`, g.layerMode && g.layerMode !== "raster" ? g.layerMode.toUpperCase() : ""].filter(Boolean).join(" · ");
    $("#lb-prompt").textContent = sanitize(g.prompt || "");
  },
};

// ── 11 · App shell, HUD, keys ─────────────────────────────────────────────
const UI = {
  mode: "spatial",
  setMode(mode, { fit = true } = {}) {
    this.mode = mode;
    $("#app").dataset.mode = mode;
    $("#view-spatial").hidden = mode !== "spatial";
    $("#view-nodes").hidden = mode !== "nodes";
    for (const b of document.querySelectorAll(".seg__btn")) b.setAttribute("aria-selected", String(b.dataset.mode === mode));
    this.moveThumb();
    if (mode === "nodes") {
      Inspector.close();
      const first = !Nodes.built;
      if (first) Nodes.build();
      Minimap.setSource(Nodes.minimapSource());
      Nodes.start();
      if (first && fit) requestAnimationFrame(() => { Nodes.cam.schedule(); Nodes.fit(); });
      this.zoomLabel(Nodes.cam);
    } else {
      Nodes.stop();
      Minimap.setSource(Spatial.minimapSource());
      this.zoomLabel(Spatial.cam);
    }
    $("#hints").textContent = mode === "spatial"
      ? "scroll pan · ⌘/ctrl scroll or pinch zoom · drag or space-drag pan · click tile inspect · F fit · 1/2 modes · C camera"
      : "drag nodes · scrub before/after · toggle layers · scroll pan · ⌘/ctrl scroll zoom · P flow play · F fit · C camera";
  },
  moveThumb() {
    const btn = document.querySelector(`.seg__btn[aria-selected="true"]`);
    const th = $(".seg__thumb");
    if (!btn) return;
    th.style.width = `${btn.offsetWidth}px`;
    th.style.transform = `translateX(${btn.offsetLeft}px)`;
  },
  cam() { return this.mode === "spatial" ? Spatial.cam : Nodes.cam; },
  zoomLabel(cam) { if (cam === this.cam()) $("#btn-zoom-reset").textContent = `${Math.round(cam.k * 100)}%`; },
  fit() { this.mode === "spatial" ? Spatial.fit() : Nodes.fit(); },
  toggleCamera() {
    const on = !document.documentElement.hasAttribute("data-camera");
    document.documentElement.toggleAttribute("data-camera", on);
    $("#btn-camera").setAttribute("aria-pressed", String(on));
    requestAnimationFrame(() => this.moveThumb());
    toast(on ? "4K camera mode on" : "Camera mode off");
  },
  stats() {
    $("#stat-count").textContent = `${store.gens.length} gens`;
    $("#stat-cost").textContent = `$${store.gens.reduce((s, g) => s + (g.costUsd ?? 0), 0).toFixed(2)}`;
  },
  async sync() {
    const btn = $("#btn-sync");
    btn.setAttribute("aria-busy", "true");
    const before = store.gens.length;
    try {
      await store.load();
      layerCache.clear();
      this.stats();
      Spatial.build();
      Spatial.refreshLOD();
      if (Nodes.built) { if (this.mode === "nodes") Nodes.build(); else Nodes.built = false; }
      Minimap.draw();
      const diff = store.gens.length - before;
      toast(`Synced · ${store.gens.length} generations${diff > 0 ? ` (+${diff} new)` : ""}`);
    } catch (err) {
      toast(`Sync failed · ${err.message}`);
    } finally {
      btn.removeAttribute("aria-busy");
    }
  },
  bind() {
    for (const b of document.querySelectorAll(".seg__btn")) b.onclick = () => this.setMode(b.dataset.mode);
    $("#btn-fit").onclick = () => this.fit();
    $("#btn-zoom-in").onclick = () => this.cam().zoomBy(1.35);
    $("#btn-zoom-out").onclick = () => this.cam().zoomBy(1 / 1.35);
    $("#btn-zoom-reset").onclick = () => this.cam().zoomBy(1 / this.cam().k);
    $("#btn-camera").onclick = () => this.toggleCamera();
    $("#btn-sync").onclick = () => this.sync();
    window.addEventListener("resize", () => { this.moveThumb(); Minimap.draw(); });

    const typing = (e) => e.target.closest?.("input, textarea, [contenteditable]");
    const setSpace = (on) => {
      for (const c of [Spatial.cam, Nodes.cam]) c.space = on;
      for (const vp of [Spatial.vp, Nodes.vp]) vp.classList.toggle("is-space", on);
    };
    window.addEventListener("keydown", (e) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key;
      if (k === " ") { e.preventDefault(); setSpace(true); return; }
      if (k === "Escape") { if (Lightbox.isOpen) Lightbox.close(); else if (Modal.isOpen) Modal.close(); else Inspector.close(); return; }
      if (Lightbox.isOpen) {
        if (k === "ArrowRight") Lightbox.step(1);
        else if (k === "ArrowLeft") Lightbox.step(-1);
        else if (k === "z" || k === "Z") Lightbox.toggleZoom();
        else if (k === "a" || k === "A") Lightbox.toggleAlpha();
        else if (k === "i" || k === "I") Lightbox.toggleInfo();
        return;
      }
      if (Modal.isOpen) return;
      if (k === "Enter" && Inspector.isOpen) { Lightbox.open(Inspector.g, Inspector.list); return; }
      if (k === "1") this.setMode("spatial");
      else if (k === "2") this.setMode("nodes");
      else if (k === "f" || k === "F") this.fit();
      else if (k === "c" || k === "C") this.toggleCamera();
      else if (k === "p" || k === "P") { if (this.mode === "nodes") Nodes.toggleFlow(); }
      else if (k === "+" || k === "=") this.cam().zoomBy(1.35);
      else if (k === "-" || k === "_") this.cam().zoomBy(1 / 1.35);
      else if (k === "0") this.cam().zoomBy(1 / this.cam().k);
      else if (k === "ArrowRight" && Inspector.isOpen) Inspector.step(1);
      else if (k === "ArrowLeft" && Inspector.isOpen) Inspector.step(-1);
    });
    window.addEventListener("keyup", (e) => e.key === " " && setSpace(false));
    window.addEventListener("blur", () => setSpace(false));
  },
};

async function main() {
  Spatial.init();
  Nodes.init();
  Inspector.init();
  Modal.init();
  Lightbox.init();
  Minimap.bind();
  UI.bind();
  await Thumbs.open();
  try {
    await store.load();
  } catch (err) {
    $("#boot").replaceChildren(h("span.mono", { text: `Could not load /api/generations — ${err.message}` }));
    return;
  }
  UI.stats();
  Spatial.build();
  const initial = new URLSearchParams(location.search).get("mode") === "nodes" ? "nodes" : "spatial";
  UI.setMode(initial);
  Spatial.cam.set(0, 0, 0.1);
  requestAnimationFrame(() => {
    Spatial.fit(10);
    $("#boot").classList.add("is-done");
    document.fonts?.ready.then(() => UI.moveThumb());
  });
  window.__canvas = { store, Spatial, Nodes, UI, Inspector }; // debugging + verification hook
}
main();
