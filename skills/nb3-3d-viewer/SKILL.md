---
name: nb3-3d-viewer
description: "Turns any single flat 2D photo (product, sculpture, hardware, portrait) into a drop-in interactive 3D WebGL2 orbit & real-time relighting widget powered by Gemini Nano Banana 3 pixel-aligned Depth + Normal maps. Zero Blender, zero 3D scanning, zero npm dependencies."
---

# Nano Banana 3 — 2D Photo → Interactive 3D WebGL2 Product Viewer

Takes **any single flat 2D image** (a product shot, sneaker, sculpture, bottle, or portrait), uses `gemini-nano-banana-3` spatial perception to synthesize pixel-aligned **Depth** and **Tangent-Space Normal** maps, and emits a **self-contained, zero-dependency WebGL2 3D showcase widget** (`index.html`) that visitors can orbit and dynamically relight with their mouse or touch.

---

## Why This Needs a Multi-Step Agent Pipeline
NB 3 alone only outputs flat 2D image files. Turning a single flat photo into an interactive 3D hero embed requires:
1. Generating strictly 1:1 pixel-aligned grayscale Depth + RGB Tangent-Space Normal maps with zero camera drift.
2. Verifying alignment & dynamic range (so the mesh doesn't warp or flatten).
3. Wiring a WebGL2 displaced-grid vertex shader + Blinn-Phong/PBR normal-mapped fragment shader with smooth orbit damping, pointer light tracking, specular/depth controls, and responsive HiDPI canvas sizing.

---

## Stage 1 — Generate Pixel-Aligned Depth & Normal Maps (`gemini-nano-banana-3`)
Pass the source image (`albedo.jpg` or `.png`) into two parallel NB 3 calls with **`thinkingLevel: "HIGH"`** and the **exact same aspect ratio** as the input:

### Call 1 — Pixel-Aligned Grayscale Depth Map (`depth.jpg`)
> `"Generate a clean, exact 1:1 pixel-aligned 16-bit-style grayscale Depth Map of the attached photograph. Pure white (#FFFFFF) represents the surfaces closest to the camera, smooth continuous mid-grays represent mid-depth contours and sculptural volume, and pure black (#000000) represents the deepest background void. Preserve the exact silhouette, framing, and every pixel coordinate of the original image with zero shifting, cropping, or stylization. Zero text, zero color, pure smooth depth gradient."`

### Call 2 — Pixel-Aligned Tangent-Space Normal Map (`normal.jpg`)
> `"Generate a clean, exact 1:1 pixel-aligned OpenGL tangent-space RGB Normal Map of the attached photograph. Flat surfaces facing straight toward the camera must be neutral periwinkle-violet (#8080FF), left-facing surfaces shift cyan-green, right-facing surfaces shift magenta-pink, upward surfaces shift bright green-cyan, capturing crisp micro-surface relief, bevels, and fabric/material grain. Preserve the exact silhouette, framing, and every pixel coordinate of the original image with zero shifting or cropping. Zero text."`

### Optional Call 3 — Native Transparent Isolation (`cutout.png`, `background: "TRANSPARENT"`)
If you want the 3D object floating cleanly over any website background color, also extract the hero onto `background: "TRANSPARENT"` so the WebGL fragment shader discards background pixels cleanly (`alpha < 0.05`).

---

## Stage 2 — Alignment QA Gate
Before shipping the embed:
1. Visually overlay `depth.jpg` and `normal.jpg` at 50% opacity over `albedo.jpg` (or check a 3-panel contact sheet) to verify **zero silhouette shift**.
2. Confirm `depth.jpg` spans bright foreground highlights (`> 210`) down to dark background (`< 25`) — flat gray depth maps produce weak 3D parallax.
3. Confirm `normal.jpg` is centered on classic violet `#8080FF` (not inverted or monochrome).

---

## Stage 3 — Emit Zero-Dependency WebGL2 3D Widget
Run the included builder script to generate both maps AND output a standalone, embeddable `index.html` + WebP textures in one command:
```bash
export GEMINI_API_KEY="your_key"
bun run scripts/build_3d_viewer.ts --input ./product.jpg --title "Leica M11 · 3D Studio" --out ./leica-3d-viewer
```

What the generated widget includes out of the box:
- **240 × 135 WebGL2 vertex-displaced mesh** driven directly by `depth.webp` (auto-pops from flat 2D into 3D on load!).
- **Real-time Normal-Mapped PBR-style Relighting:** Light follows mouse/touch smoothly across the surface with realistic specular roll-off, rim light, and shadow relief.
- **View Mode Switcher:** `Lit 3D` · `Albedo` · `Depth Map` · `Normal Map` · `Wireframe` (great for showing *how* it works!).
- **4 Lighting Presets:** Studio Key, Golden Rim, Cyber Neon, Chiaroscuro + interactive Depth Strength & Specular sliders.
- **Zero dependencies, zero runtime API keys** — drop directly onto Cloudflare Pages, Vercel, or inside an `<iframe>` on any landing page.

---

## API Guardrails
- Always lock `aspectRatio` to match the input photo (`16:9`, `4:3`, `1:1`, `3:4`, etc.).
- Use `thinkingLevel: "HIGH"` — lower thinking levels frequently drift silhouettes by 2–5%, causing ghosted double edges in the 3D mesh.
- Optimize `albedo`, `depth`, and `normal` to WebP (`~1600px` wide) before embedding for instant <100ms WebGL texture upload.
