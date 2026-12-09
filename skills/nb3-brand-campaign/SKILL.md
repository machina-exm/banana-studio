---
name: nb3-brand-campaign
description: "Multi-turn agency brand & ad campaign engine powered by Gemini Nano Banana 3. Turns 1 brand name, product photo, or website reference into a complete commercial pack: 15-25% industrial macros, 3-angle reference-locked shoots, non-beverage brand concepts, Framer-inspired website hero mockups, live-editable hybrid SVG ads (task: SVG_LAYERING), and single-call multi-layer decompositions with automated Vision QA."
---

# Nano Banana 3 — Agency Brand & Editable Campaign Engine

Turns **one input** — a brand name (`"Porsche 911 GT3 RS"`, `"Leica M11"`), a real product photo, or a website screenshot — into a cohesive, agency-ready campaign pack spanning industrial macro photography, 3-angle chained shoots, live-editable Figma-ready SVGs, and multi-layer ad decompositions.

---

## Why This Needs a Multi-Step Agent Pipeline
Generating one pretty product shot is easy. Producing a **consistent 12-asset client campaign** where angles stay physically identical across turns, website heroes inherit real layout discipline without copying text, ad headlines remain live-editable inside SVG files, and every output passes a Vision QA gate requires chained orchestration.

---

## Core Prompting Rules (Google Official NB 3 Guide + Verified Live)
1. **Write a physical art-director scene, never keyword soup.** Ban `8K, masterpiece, trending, Unreal Engine, flawless skin`. Anchor to real optics, materials, and lighting (`Hasselblad 120mm macro`, `grazing stripbox + black negative-fill flags`, `0.2mm assembly seam`).
2. **Exact HEX & quoted text:** Replace vague color adjectives with exact HEX (`#D5001C`, `#EFFE4B`). Wrap every visible string in `"exact quotes"` and end with `"No other text."`
3. **One change per turn + explicit Keep Clause:** On chained edits/angle rotations, pass the approved Turn-1 hero as reference and end with `"Keep the exact logo, materials, proportions, and every untouched detail identical. Change nothing else."`
4. **Always use `thinkingLevel: "HIGH"`** for layouts, text, websites, infographics, and aligned layers (`MEDIUM` for candid human UGC close-ups).
5. **Upscale last:** Iterate fast at `1K` (`$0.034`) / `2K` (`$0.068`), branch variants in 1–2 hops from one sharp master, and only run `task: "UPSCALE"` (`4K`/`8K`) on locked winners.

---

## The 6-Track Campaign Pipeline

Run all independent tracks in Wave 1, then all reference-chained turns & decompositions in Wave 2:

### Track 1 — 15%–25% Industrial Macro Fragment (`2K`, `3:4`)
- Never show the full product centered in a catalog packshot.
- Crop strictly to a 15%–25% monumental engineering detail (knurled dial, carbon wing endplate, chamfered bezel, riveted corner, stitched clasp).
- Juxtapose 2–3 contrasting authentic finishes with grazing stripbox lighting and tight negative-fill shadows.

### Track 2 — 3-Angle Reference-Locked Collector Shoot (`2K`, `3:4`, Chained)
- **Turn 1 (Master Front):** Straight overhead 100mm macro flat-lay on dyed cotton-rag stock with blind-debossed guilloché waves + 3D hot-stamped metallic medallion.
- **Turn 2 (15° Grazing Low-Angle):** Pass Turn 1 as inline reference (`f/2.0`, 120mm macro skimming across debossed grooves).
- **Turn 3 (10° Extreme Probe Macro):** Pass Turn 1 as inline reference (Dutch-angle 24mm macro probe where stepped metallic foil meets raw cotton fibers).

### Track 3 — Smart Brand Concepts (`2K`, `3:4` & `16:9`)
- **Non-Beverage Brand Drink:** Re-imagine a hardware/auto/design brand's official luxury chilled beverage vessel using authentic industrial materials.
- **5-Row Full-Bleed Identity Grid:** Zero margins, zero gutters — alternating print-grunge Logo block, Slogan block, and halftone duotone campaign photography.
- **$1K Brand Kit Bento Board (`16:9`):** Primary wordmark, HEX palette swatches, typography specimen, hero product mockup, and packaging tile.

### Track 4 — Hybrid Photorealistic Editable SVG Ad (`1K`, `16:9`, `task: "SVG_LAYERING"`)
- Formula: `[Layered 16:9 campaign ad as SVG with live editable vector text layers] + [Exact quoted headline + HEX + web font] + [Quoted subline + HEX] + [Photographic hero product & backdrop on separate named layers] + [No other text]`.
- Output: a standalone `.svg` containing separated `<g>` layers, embedded photographic `<image>` plates, AND live editable `<text>` elements ready for Figma/Illustrator!

### Track 5 — Single-Call Multi-Layer Ad Decomposition (`1K`, `16:9`, `background: "TRANSPARENT"`, `thinkingLevel: "HIGH"`)
- Pass your approved flat campaign poster as input and prompt:
  > `"Decompose this 16:9 poster into 3 pixel-aligned layers on the exact original 16:9 canvas: Layer 1 clean inpainted studio backdrop with hero and text completely removed; Layer 2 transparent PNG of ONLY the hero product at its exact original position and size; Layer 3 transparent PNG of ONLY the typography at its exact original position and size. Keep every layer at its exact original position and size."`
- NB 3 returns all 3 aligned PNG parts in **one single API call**.

### Track 6 — Reference-Inspired Website Hero (`2K`, `16:9`)
- Attach a real Framer/editorial layout screenshot as `[REF 1 · STYLE]` (explicitly instructing: *"inspired by the layout rhythm and typography hierarchy only — 100% original brand, product, and copy"*).
- Optionally chain Turn 2 with `task: "SVG_LAYERING"` to turn the website hero into a live-editable SVG!

---

## Runnable CLI Script
Execute a complete multi-turn campaign for ANY brand in one command:
```bash
export GEMINI_API_KEY="your_key"
bun run scripts/run_campaign.ts --brand "Leica M11" --headline "PURE LIGHT." --subline "LEICA M11 · WETZLAR" --hex "#E20613" --out ./leica-campaign
```

---

## Mandatory Vision QA Gate
After generation, build a contact sheet and visually inspect every frame before handing to a client:
- Zero misspelled headlines, broken logos, or garbled small labels.
- Turn 2 & Turn 3 angles match Turn 1's exact emblem, palette, and texture.
- Hybrid SVG contains valid `<g>` groups and live `<text>` strings matching your quoted copy.
- Re-roll ONLY failed tiles — never throw away locked winners.
