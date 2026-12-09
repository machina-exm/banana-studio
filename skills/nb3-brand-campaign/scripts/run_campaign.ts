#!/usr/bin/env bun
/**
 * nb3-brand-campaign — Multi-turn brand macro, 3-angle card chain, editable hybrid SVG ad & 1-call decomposition.
 * Usage:
 *   GEMINI_API_KEY=... bun run scripts/run_campaign.ts --brand "Leica M11" --headline "PURE LIGHT." --subline "LEICA M11 · WETZLAR" --hex "#E20613" --out ./campaign
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

const brand = getArg("--brand", "Leica M11");
const headline = getArg("--headline", "PURE LIGHT.");
const subline = getArg("--subline", `${brand.toUpperCase()} · EDITION`);
const accentHex = getArg("--hex", "#E20613");
const outDir = resolve(getArg("--out", "./nb3-campaign"));
mkdirSync(outDir, { recursive: true });

const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent?key=${KEY}`;

async function callNB3(opts: {
  name: string;
  prompt: string;
  aspectRatio: string;
  imageSize: "1K" | "2K";
  background?: "OPAQUE" | "TRANSPARENT";
  task?: "DEFAULT" | "SVG_LAYERING";
  refPath?: string;
}) {
  const parts: any[] = [];
  if (opts.refPath) {
    const mime = opts.refPath.endsWith(".png") ? "image/png" : "image/jpeg";
    parts.push({ inlineData: { mimeType: mime, data: readFileSync(opts.refPath).toString("base64") } });
  }
  parts.push({ text: opts.prompt });

  const imageConfig: Record<string, unknown> = { aspectRatio: opts.aspectRatio, imageSize: opts.imageSize };
  if (opts.background) imageConfig.background = opts.background;
  if (opts.task && opts.task !== "DEFAULT") imageConfig.task = opts.task;

  const t0 = Date.now();
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: {
        responseModalities: ["IMAGE", "TEXT"],
        imageConfig,
        thinkingConfig: { thinkingLevel: "HIGH" },
      },
    }),
  });
  const data: any = await res.json();
  if (!res.ok) throw new Error(`${opts.name} HTTP ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
  const outParts = (data.candidates?.[0]?.content?.parts ?? []).filter((p: any) => p.inlineData?.data);
  const saved: string[] = [];
  let rIdx = 0;
  for (const p of outParts) {
    const mime: string = p.inlineData.mimeType || "image/png";
    const buf = Buffer.from(p.inlineData.data, "base64");
    const ext = mime.includes("svg") ? "svg" : mime.includes("jpeg") ? "jpg" : "png";
    const fn = ext === "svg" ? `${opts.name}.svg` : rIdx === 0 ? `${opts.name}.${ext}` : `${opts.name}_layer${rIdx + 1}.${ext}`;
    if (ext !== "svg") rIdx++;
    const full = join(outDir, fn);
    writeFileSync(full, buf);
    saved.push(full);
  }
  console.log(`OK ${opts.name} (${((Date.now() - t0) / 1000).toFixed(1)}s) -> ${saved.map((s) => s.split("/").pop()).join(", ")}`);
  return saved;
}

// Wave 1: Industrial Macro + Card Front + Hybrid Editable SVG Ad
const [, cardFrontSaved, adSaved] = await Promise.all([
  callNB3({
    name: "01_industrial_macro",
    aspectRatio: "3:4",
    imageSize: "2K",
    background: "OPAQUE",
    prompt: `SUBJECT: ${brand}. Ultra-premium editorial industrial design macro photograph capturing only a tightly cropped 15%–25% architectural fragment of the product's single most iconic hardware detail (knurled dial, chamfered bezel, carbon weave, stitched clasp). Bold 25° oblique grazing macro angle on Hasselblad 120mm prime, juxtaposing 2–3 authentic native finishes with 0.2mm assembly seams, grazing diffused stripbox highlights, and tight negative-fill black flags against a deep obsidian studio void. Zero CGI gloss, zero full-product catalog framing.`,
  }),
  callNB3({
    name: "02_card_front",
    aspectRatio: "3:4",
    imageSize: "2K",
    background: "OPAQUE",
    prompt: `Brand: ${brand}. Overhead 100mm macro studio photograph of an exclusive vertical collector's authenticity card flat-lay dead-center on pitch-black void. Heavyweight matte cotton-rag archival paper dyed in a deep dark-luxury interpretation of ${brand}'s palette with blind-debossed guilloché contour waves across the lower two-thirds. Centered 3D hot-stamped metallic octagonal foil medallion bearing the official ${brand} emblem and micro-engraved rim "AUTHENTIC • CERTIFIED". Subtle debossed wordmark above, chiaroscuro raking light from lower right.`,
  }),
  callNB3({
    name: "03_layered_svg_ad",
    aspectRatio: "16:9",
    imageSize: "1K",
    task: "SVG_LAYERING",
    prompt: `Create a layered 16:9 luxury campaign poster ad for ${brand} as an SVG with live editable vector text layers and cleanly separated photographic image layers. Left side in warm bone white (#FAF7F0) Helvetica Neue Bold: "${headline}"; smaller subline beneath in ${accentHex}: "${subline}". Right side: sculptural macro studio hero photograph of ${brand} on a deep matte obsidian backdrop (#101216). Keep backdrop, hero product, headline, and subline on clean separate named layers. No other text.`,
  }),
]);

// Wave 2: 15° Low-Angle Card Ref + 1-Call 3-Layer Ad Decomposition
const cardFront = cardFrontSaved.find((p) => !p.endsWith(".svg"))!;
const adRaster = adSaved.find((p) => !p.endsWith(".svg"))!;

await Promise.all([
  callNB3({
    name: "02b_card_low15",
    aspectRatio: "3:4",
    imageSize: "2K",
    background: "OPAQUE",
    refPath: cardFront,
    prompt: `Using the attached image as the exact physical reference, photograph the exact same collector's authenticity card from an extreme 15-degree low-angle grazing macro perspective (120mm f/2.0), looking diagonally across the debossed wave grooves toward the raised 3D metallic medallion. Keep every logo, texture, color, and wordmark 100% identical. Change nothing else.`,
  }),
  callNB3({
    name: "04_ad_decomposed",
    aspectRatio: "16:9",
    imageSize: "1K",
    background: "TRANSPARENT",
    refPath: adRaster,
    prompt: `Decompose this 16:9 campaign poster into 3 pixel-aligned layers on the exact original 16:9 canvas: Layer 1 clean inpainted dark studio backdrop with the product and all text completely removed; Layer 2 transparent PNG of ONLY the ${brand} hero product at its exact original position and size; Layer 3 transparent PNG of ONLY the typography ("${headline}" and "${subline}") at its exact original position and size. Keep every layer at its exact original position and size.`,
  }),
]);

console.log(`\nCampaign pack complete in ${outDir}`);
