#!/usr/bin/env bun
/**
 * nb3-sprite-game — Multi-sheet transparent sprite & biome generator for Gemini Nano Banana 3.
 * Usage:
 *   GEMINI_API_KEY=... bun run scripts/generate_sprites.ts --theme "Cyberpunk Neo-Tokyo courier" --out ./game-assets
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const KEY = process.env.GEMINI_API_KEY;
if (!KEY) {
  console.error("Missing GEMINI_API_KEY environment variable.");
  process.exit(1);
}

const args = process.argv.slice(2);
const getArg = (flag: string, fallback: string) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};

const theme = getArg("--theme", "Cyberpunk Neo-Tokyo rooftop courier in a yellow jacket with glowing cyan visor");
const outDir = resolve(getArg("--out", "./nb3-game-assets"));
mkdirSync(outDir, { recursive: true });

const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent?key=${KEY}`;
const STYLE = `Crisp modern 32-bit indie neo-arcade pixel art (Katana ZERO / Dead Cells / Celeste quality), razor-sharp clean pixel edges, zero anti-aliased blur, zero background.`;

interface Spec {
  file: string;
  aspectRatio: string;
  background: "OPAQUE" | "TRANSPARENT";
  refFile?: string;
  prompt: string;
}

async function generateOne(spec: Spec): Promise<void> {
  const dst = join(outDir, spec.file);
  if (existsSync(dst)) {
    console.log(`SKIP (exists): ${spec.file}`);
    return;
  }
  const parts: any[] = [];
  if (spec.refFile) {
    const refPath = join(outDir, spec.refFile);
    parts.push({ inlineData: { mimeType: "image/png", data: readFileSync(refPath).toString("base64") } });
  }
  parts.push({ text: spec.prompt });

  const t0 = Date.now();
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: {
        responseModalities: ["IMAGE", "TEXT"],
        imageConfig: {
          aspectRatio: spec.aspectRatio,
          imageSize: "2K",
          background: spec.background,
        },
        thinkingConfig: { thinkingLevel: "HIGH" },
      },
    }),
  });
  const data: any = await res.json();
  if (!res.ok) throw new Error(`${spec.file} HTTP ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
  const img = (data.candidates?.[0]?.content?.parts ?? []).find((p: any) => p.inlineData?.mimeType?.startsWith("image/"));
  if (!img) throw new Error(`${spec.file}: no image returned`);
  const buf = Buffer.from(img.inlineData.data, "base64");
  writeFileSync(dst, buf);
  console.log(`OK ${spec.file} (${((Date.now() - t0) / 1000).toFixed(1)}s) ${(buf.length / 1024).toFixed(0)}KB`);
}

// Wave 1: Hero master sheet FIRST so all other hero sheets lock onto it
await generateOne({
  file: "hero_run.png",
  aspectRatio: "4:1",
  background: "TRANSPARENT",
  prompt: `Create a clean horizontal 4-frame side-view RUN cycle sprite sheet of a hero matching theme "${theme}", arranged in 4 equal-width columns facing RIGHT. Feet aligned on same baseline, wide empty transparent gap between all 4 frames, zero grid lines, zero text, isolated on pure transparent background, RGBA PNG. ${STYLE}`,
});

// Wave 2: Ref-locked hero animations + enemies + boss + FX + props + biome layers
const wave2: Spec[] = [
  {
    file: "hero_idle.png",
    aspectRatio: "4:1",
    background: "TRANSPARENT",
    refFile: "hero_run.png",
    prompt: `Using the attached character as the exact character reference: create a clean horizontal 4-frame side-view IDLE breathing animation sprite sheet facing RIGHT. Same height, pixel scale, and baseline, wide transparent gaps between frames, zero grid lines, zero text, RGBA PNG. ${STYLE}`,
  },
  {
    file: "hero_attack.png",
    aspectRatio: "4:1",
    background: "TRANSPARENT",
    refFile: "hero_run.png",
    prompt: `Using the attached character as the exact character reference: create a clean horizontal 4-frame side-view WEAPON SLASH attack sprite sheet facing RIGHT (wind-up, wide glowing energy slash arc, follow-through sparks, recovery). Same scale and baseline, clean transparent gaps between frames, zero grid lines, zero text, RGBA PNG. ${STYLE}`,
  },
  {
    file: "hero_dash.png",
    aspectRatio: "21:9",
    background: "TRANSPARENT",
    refFile: "hero_run.png",
    prompt: `Using the attached character as the exact character reference: create a clean horizontal 3-frame side-view HIGH-SPEED DASH sprite sheet facing RIGHT (crouch ignition, stretched horizontal speed streak, skid brake). Wide transparent gaps between frames, zero grid lines, zero text, RGBA PNG. ${STYLE}`,
  },
  {
    file: "enemy_walker.png",
    aspectRatio: "4:1",
    background: "TRANSPARENT",
    prompt: `Create a clean horizontal 4-frame side-view walking enemy sprite sheet matching theme "${theme}", facing LEFT. Wide transparent gaps between all 4 frames, feet aligned on baseline, zero grid lines, zero text, RGBA PNG. ${STYLE}`,
  },
  {
    file: "boss.png",
    aspectRatio: "16:9",
    background: "TRANSPARENT",
    prompt: `Create a clean horizontal 2-frame side-view intimidating hovering BOSS sprite sheet matching theme "${theme}", facing LEFT. Frame 1 idle hover; Frame 2 weapons flared charging bright energy glow. Wide transparent gap between the 2 frames, zero grid lines, zero text, RGBA PNG. ${STYLE}`,
  },
  {
    file: "fx_explosion.png",
    aspectRatio: "4:1",
    background: "TRANSPARENT",
    prompt: `Create a clean horizontal 4-frame pixel-art explosion VFX sprite sheet: flash core, shockwave ring, billowing pixel smoke & sparks, fading embers. Wide transparent gaps between frames, zero grid lines, zero text, RGBA PNG. ${STYLE}`,
  },
  {
    file: "props_sheet.png",
    aspectRatio: "4:1",
    background: "TRANSPARENT",
    prompt: `Create a clean horizontal 4-object modular 2D side-scroller environment prop sheet matching theme "${theme}" with wide transparent gaps: Col 1 ambient landmark prop; Col 2 glowing street lamp; Col 3 spring-loaded jump pad; Col 4 solid jumpable crate. Zero grid lines, zero text, RGBA PNG. ${STYLE}`,
  },
  {
    file: "bg_sky.jpg",
    aspectRatio: "16:9",
    background: "OPAQUE",
    prompt: `Seamless horizontal 16:9 parallax sky backdrop matching theme "${theme}". Atmospheric horizon, distant skyline, zero foreground platforms, zero characters, zero text. ${STYLE}`,
  },
  {
    file: "bg_mid.png",
    aspectRatio: "16:9",
    background: "TRANSPARENT",
    prompt: `Horizontal 16:9 midground parallax silhouette layer matching theme "${theme}" occupying ONLY the lower 48% of the frame, with the upper 52% completely empty and transparent. Zero text, RGBA PNG. ${STYLE}`,
  },
];

let i = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (i < wave2.length) {
      await generateOne(wave2[i++]!);
    }
  })
);
console.log(`\nDone! Sprite sheets saved to ${outDir}`);
