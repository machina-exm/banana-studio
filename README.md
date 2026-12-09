# Banana Studio — Open-Source Nano Banana 3 Workbench, Demos & Agent Skills

A zero-dependency local studio, interactive capabilities playground, 4K 2.5D parallax showcase, and 3 drop-in agent skills built for **Google's Gemini Nano Banana 3 (`gemini-nano-banana-3`)**.

- **Live Demo (293 NB 3 Generations + All Demos):** https://nano-banana-3-studio.pages.dev
- **Built by:** [Machina (@EXM7777)](https://x.com/EXM7777)

---

## What's Inside

| Surface | Route | What It Does |
|---|---|---|
| **Studio Workbench** | `/` | Generate live with `gemini-nano-banana-3`, `NB 2.1`, and `NB Pro`. Supports native `8K`, `TRANSPARENT` RGBA, `SVG_LAYERING`, `UPSCALE`, red-box annotation edits, mask inpainting, side-by-side model races, and a live SVG Layers editor. |
| **Spatial Canvas & Node Workflows** | `/canvas/` | Infinite pan/zoom board grouping all generations by category with fullscreen expand (`⤢`), plus an interactive **Node Workflows** graph (`Prompt → Ref → Output → Edit [Before/After] → Layers`). |
| **4-Tab Interactive Playground** | `/demos/` | **01 · Sprite Game** (120–165 FPS multi-biome platformer + 10-sheet Sprite Inspector + PNG/JSON atlas export), **02 · 3D Relighter** (WebGL2 Depth+Normal mesh), **03 · Layer Isolation** (5 switchable multi-layer scenes + relighting + 6 live-editable `<text>` hybrid SVGs), **04 · 2.5D Parallax**. |
| **ATELIER 4K Parallax Site** | `/atelier/` | Full 5-chapter 4K 2.5D scroll-parallax luxury product showcase (`G` Auto-Glide, `X` 3D Exploded Layer X-Ray, Layer Inspector, Concept Archive). |

---

## Quick Start (30 Seconds)

Requires [Bun](https://bun.sh) and a Google AI Studio API key (`https://aistudio.google.com`).

```bash
git clone https://github.com/machina-exm/banana-studio.git
cd banana-studio
cp .env.example .env
# Add your GEMINI_API_KEY inside .env
bun run start
```

Open **`http://127.0.0.1:5177`** — zero `npm install`, zero build step, zero frameworks.

---

## 3 Included Drop-In Agent Skills (`skills/`)

Compatible with **Claude Code**, **Antigravity**, **Cursor**, **Codex**, and **OpenCode**. Copy any folder into `~/.claude/skills/` or `.agents/skills/`:

1. **[`skills/nb3-sprite-game`](skills/nb3-sprite-game/SKILL.md)** — Locks 1 hero character, chains consistent transparent multi-frame animation sheets (`idle / run / slash / dash`), enemies, boss, VFX, modular props, and 3 parallax biomes, auto-slices uneven frames by alpha columns, and exports a Unity/Godot/Phaser PNG + JSON atlas + runnable script (`scripts/generate_sprites.ts`).
2. **[`skills/nb3-brand-campaign`](skills/nb3-brand-campaign/SKILL.md)** — Turns 1 brand name or product ref into a multi-turn agency pack: 15–25% industrial macros, 3-angle reference-locked shoots, live-editable `<text>` hybrid SVG ads (`task: "SVG_LAYERING"`), single-call multi-layer decompositions, and Framer-inspired site heroes (`scripts/run_campaign.ts`).
3. **[`skills/nb3-3d-viewer`](skills/nb3-3d-viewer/SKILL.md)** — Turns any single flat 2D photo into pixel-aligned NB 3 Depth + Normal maps and outputs a standalone, zero-dependency interactive WebGL2 3D orbit & real-time relighting widget (`scripts/build_3d_viewer.ts`).

```bash
# Example: run any skill script directly with Bun
export GEMINI_API_KEY="your_key"
bun run skills/nb3-brand-campaign/scripts/run_campaign.ts --brand "Leica M11" --headline "PURE LIGHT."
bun run skills/nb3-sprite-game/scripts/generate_sprites.ts --theme "Cyberpunk Neo-Tokyo courier"
bun run skills/nb3-3d-viewer/scripts/build_3d_viewer.ts --input ./photo.jpg --out ./viewer
```

---

## License

MIT — © Machina
