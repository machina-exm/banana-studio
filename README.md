# Banana Studio

**Open-source local workbench, spatial canvas, interactive playground, and agent skills for Google's Gemini Nano Banana 3 (`gemini-nano-banana-3`).**

Built by [Machina (@EXM7777)](https://x.com/EXM7777) · Zero npm runtime dependencies · Zero build step · MIT License.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visuals/banana-studio-architecture-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/visuals/banana-studio-architecture-light.png">
  <img alt="Banana Studio Local Architecture" src="docs/visuals/banana-studio-architecture-dark.png" width="100%">
</picture>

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

## Inside the Studio

### 1. Studio Workbench (`/`)
Generate live with `gemini-nano-banana-3`, `NB 2.1`, and `NB Pro`. Supports native `8K`, `TRANSPARENT` RGBA, `SVG_LAYERING`, `UPSCALE`, red-box annotation edits, mask inpainting, side-by-side model races, and live SVG layer editing.

![Studio Workbench](docs/screenshots/06-studio-workbench.png)

### 2. Spatial Canvas (`/canvas/`)
Infinite pan-and-zoom board grouping generations automatically by category, with a live minimap, category jump pills, `Fit All (F)`, and fullscreen lightbox inspection (`⤢`).

![Spatial Canvas](docs/screenshots/01-spatial-canvas.png)

### 3. Node Workflows (`/canvas/?mode=nodes`)
Interactive pipeline graph connecting `Prompt → Reference → Output → Edit / Relight (live Before/After wipe) → Layers` with animated particle wires and single-click `Flow Play`.

![Node Workflows](docs/screenshots/02-node-workflows.png)

### 4. Layer Isolation & Hybrid SVG Studio (`/demos/#layers`)
Drag individual transparent RGBA cutouts by visible pixels, explode scenes into 3D (`E`), relight scenes in real time, and edit live `<text>` nodes inside NB 3 `SVG_LAYERING` ads before exporting `.svg`.

![Layer Isolation](docs/screenshots/03-layer-isolation.png)

### 5. Playable Multi-Biome Sprite Game (`/demos/#sprite`)
60–165 FPS action platformer powered by transparent NB 3 sprite sheets across 3 biomes (`Neo-Tokyo`, `Cyber-Kyoto`, `Orbital Rail`), complete with a live 10-sheet Sprite & Atlas Inspector and PNG + JSON atlas export.

![Playable Sprite Game](docs/screenshots/04-sprite-game.png)

### 6. ATELIER 4K 2.5D Parallax Site (`/atelier/`)
5-chapter 4K scroll-parallax luxury showcase (`G` Auto-Glide, `X` 3D Exploded Layer X-Ray, Layer Inspector, and Concept Archive) built from pixel-aligned NB 3 depth planes.

![ATELIER 4K Parallax Site](docs/screenshots/05-atelier-parallax.png)

---

## 3 Drop-In Agent Skills (`skills/`)

Compatible with **Claude Code**, **Antigravity**, **Cursor**, **Codex**, and **OpenCode**. Copy any folder into `~/.claude/skills/` or `.agents/skills/`:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visuals/nb3-skills-pipeline-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/visuals/nb3-skills-pipeline-light.png">
  <img alt="Three Nano Banana 3 Agent Skills Pipeline" src="docs/visuals/nb3-skills-pipeline-dark.png" width="100%">
</picture>

1. **[`skills/nb3-sprite-game`](skills/nb3-sprite-game/SKILL.md)** — Locks 1 hero character, chains consistent transparent multi-frame animation sheets (`idle / run / slash / dash`), enemies, boss, VFX, modular props, and 3 parallax biomes, auto-slices uneven frames by alpha columns, and exports a Unity/Godot/Phaser PNG + JSON atlas (`scripts/generate_sprites.ts`).
2. **[`skills/nb3-brand-campaign`](skills/nb3-brand-campaign/SKILL.md)** — Turns 1 brand name or product ref into a multi-turn agency pack: 15–25% industrial macros, 3-angle reference-locked shoots, live-editable `<text>` hybrid SVG ads (`task: "SVG_LAYERING"`), single-call multi-layer decompositions, and Framer-inspired site heroes (`scripts/run_campaign.ts`).
3. **[`skills/nb3-3d-viewer`](skills/nb3-3d-viewer/SKILL.md)** — Turns any single flat 2D photo into pixel-aligned NB 3 Depth + Normal maps and outputs a standalone, zero-dependency interactive WebGL2 3D orbit & real-time relighting widget (`scripts/build_3d_viewer.ts`).

```bash
# Run any skill script directly with Bun
export GEMINI_API_KEY="your_key"
bun run skills/nb3-brand-campaign/scripts/run_campaign.ts --brand "Leica M11" --headline "PURE LIGHT."
bun run skills/nb3-sprite-game/scripts/generate_sprites.ts --theme "Cyberpunk Neo-Tokyo courier"
bun run skills/nb3-3d-viewer/scripts/build_3d_viewer.ts --input ./photo.jpg --out ./viewer
```

---

## License

MIT — © Machina
