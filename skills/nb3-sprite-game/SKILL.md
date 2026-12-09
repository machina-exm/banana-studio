---
name: nb3-sprite-game
description: "End-to-end 2D action game & sprite-atlas builder powered by Gemini Nano Banana 3 native RGBA transparency. Locks one hero design, chains consistent transparent multi-frame animation sheets (idle, run, attack, dash, jump), enemies, boss, VFX, modular props, and multi-layer parallax biomes, slices uneven frames by empty alpha columns, exports a Unity/Godot/Phaser PNG + JSON atlas, and builds a 120+ FPS HTML5 Canvas game."
---

# Nano Banana 3 — Playable 2D Sprite Game & Atlas Builder

Turns a single theme brief (e.g., *"Cyberpunk Neo-Tokyo rooftop runner"*, *"Medieval knight castle crawler"*, *"Sci-fi orbital mech shooter"*) into a **complete multi-biome playable browser game** plus a **game-engine-ready PNG + JSON sprite atlas** using `gemini-nano-banana-3` native `background: "TRANSPARENT"`.

---

## Why This Needs a Multi-Step Agent Pipeline (Not 1 Prompt)
A single image prompt cannot keep character proportions identical across 5 animation states, prevent uneven attack arcs from clipping across fixed grid cells, pre-bake mirrored background strips for 120+ FPS rendering, or package a Phaser/Godot/Unity JSON atlas. This skill orchestrates all five stages end-to-end.

---

## Stage 1 — Lock Style Anchor & Generate Hero Master Sheet
1. Pick one crisp pixel/2D art style anchor (`32-bit indie neo-arcade pixel art, Katana ZERO / Dead Cells / Celeste quality, razor-sharp clean edges, zero anti-aliased blur, zero background`).
2. Generate `hero_run.png` FIRST (`aspectRatio: "4:1"`, `imageSize: "2K"`, `background: "TRANSPARENT"`, `thinkingLevel: "HIGH"`):
   - Explicitly specify `4 equal-width columns from left to right facing right, feet aligned on same baseline, wide empty transparent gap between frames, zero grid lines, zero text`.
3. **Visual QA Gate:** Inspect `hero_run.png` on a dark checkerboard before generating ANY other hero sheet. Confirm clean alpha separation and consistent character silhouette.

---

## Stage 2 — Ref-Lock All Remaining Hero Animations + Roster + Biomes
Pass `hero_run.png` as an inline reference image into every remaining hero animation call so proportions, outfit, and colors stay 100% locked:

| Asset | Aspect | Background | Ref | Frames / Contents |
|---|---|---|---|---|
| `hero_idle.png` | `4:1` | `TRANSPARENT` | `hero_run.png` | 4-frame breathing idle stance |
| `hero_attack.png` | `4:1` | `TRANSPARENT` | `hero_run.png` | 4-frame weapon slash with glowing arc |
| `hero_dash.png` | `21:9` | `TRANSPARENT` | `hero_run.png` | 3-frame ignition → streak → skid dash |
| `hero_jump.png` | `1:1` | `TRANSPARENT` | `hero_run.png` | Mid-air jump tuck pose |
| `enemy_walker.png` | `4:1` | `TRANSPARENT` | — | 4-frame walking enemy facing LEFT |
| `boss.png` | `16:9` | `TRANSPARENT` | — | 2-frame hovering boss facing LEFT (idle + weapon flare) |
| `fx_explosion.png` | `4:1` | `TRANSPARENT` | — | 4-frame hit flash → shockwave → smoke → embers |
| `props_sheet.png` | `4:1` | `TRANSPARENT` | — | 4 modular props (bg decor 1, bg decor 2, jump-pad, solid crate) |
| `platform_tile.png` | `21:9` | `TRANSPARENT` | — | Floating catwalk platform girder |
| `powerup_orb.png` | `21:9` | `TRANSPARENT` | — | 3-frame spinning shield/overclock pickup |
| `b{1..3}_sky.jpg` | `16:9` | `OPAQUE` | — | 3 distinct seamless parallax skies |
| `b{1..3}_mid.png` | `16:9` | `TRANSPARENT` | — | Lower-50% silhouette buildings/terrain, upper 50% empty alpha |
| `b1_fg.png` | `16:9` | `TRANSPARENT` | — | Top 16% + bottom 14% near-lens silhouette, middle 70% empty alpha |

Or run the included generator script directly:
```bash
export GEMINI_API_KEY="your_key"
bun run scripts/generate_sprites.ts --theme "Cyberpunk Neo-Tokyo rooftop courier" --out ./my-game/assets
```

---

## Stage 3 — Auto-Slice Uneven Frames by Empty Alpha Columns
**Never slice sprite sheets by naive `width / N`!** Wide weapon slashes (Frame 2 of `hero_attack.png`) cross fixed column lines and get chopped in half.
1. Scan vertical column alpha sums (`alpha > 16`) across each sprite sheet.
2. Find contiguous non-empty X spans separated by empty transparent valleys; merge tiny detached sparks into the nearest main body span until exactly `N` frames remain.
3. Tight-trim each frame's `x, y, w, h` bounding box and align all hero animations by **torso centroid + foot baseline** (`y + h`) so transitioning from `run → slash → dash → jump` never jitters or rescales.
4. Pack all trimmed frames into a single shelf-packed **PNG sprite atlas + standard JSON frame atlas** (`{ frames: { name: { frame, trimmed, spriteSourceSize, sourceSize } } }`) compatible with Phaser, PixiJS, Godot, and Unity.

---

## Stage 4 — 120+ FPS Canvas Engine Rules (Non-Negotiable)
Follow these four browser performance rules so the game runs at native display refresh rate (`120–166 FPS`) even on Retina displays:
1. **Pre-bake mirrored 2-tile parallax strips ONCE in `resize()`:** Draw `[normal | horizontal-mirror]` at exact viewport height onto an offscreen canvas (`imageSmoothingQuality = "high"`). Never call `ctx.scale(-1, 1)` or rescale `2720px` backgrounds inside `requestAnimationFrame`.
2. **Pre-scale every trimmed sprite frame ONCE at exact world-to-pixel scale `k`:** Blit 1:1 pre-scaled offscreen frame canvases during gameplay.
3. **Never place `backdrop-filter: blur(...)` overlays over a 60+ FPS `<canvas>`:** Use solid/translucent dark fills (`rgb(11 13 18 / 0.92)`) on HUDs/docks over the game stage — `backdrop-filter` forces full-screen GPU readbacks every frame on macOS/Chromium.
4. **Throttle any secondary Sprite Inspector canvas to ~15 FPS (`64ms`)** and skip per-frame gradient allocations inside loops.

---

## Stage 5 — Visual & Runtime Verification Gate
Before finishing:
- Confirm every sprite sheet has clean alpha (`0%` grey checkerboard artifacts) and `N` cleanly separated frames.
- Run a 2-second `requestAnimationFrame` FPS check in headless Chrome/Ardia (`>= 60 FPS` at native `devicePixelRatio`).
- Test keyboard controls (`←/→`, `Space` double-jump, `Z` slash, `Shift` dash, `B` boss spawn, biome switching) + `Export PNG Atlas` and `Copy JSON Atlas` with zero console errors.

---

## API Guardrails (NB 3 Wire Rules)
- Model ID: `gemini-nano-banana-3`
- Never pass `outputMimeType` inside `imageConfig` (`background: "TRANSPARENT"` returns RGBA PNG automatically).
- Supported sprite sheet ratios: `4:1`, `21:9`, `16:9`, `1:1` (do not send `3:1` or `2:1`).
- Always use `thinkingLevel: "HIGH"` for sprite spacing and baseline alignment.
