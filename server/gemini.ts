/**
 * Sole module interfacing with Google Gemini Image API (v3.8.0 REST schema).
 * Handles streaming SSE (`:streamGenerateContent?alt=sse`), capability validation,
 * honest 400 downgrade retries for `try` features, and 4-shape SVG/raster normalization.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  inferFamily,
  SIZE_RE,
  type GenConfig,
  type GenerateRequest,
  type Generation,
  type Output,
  type Role,
} from "../shared/contract.ts";
import { buildRasterStackSvg, mergeSvgLayers, normalizeSingleSvg } from "./layers.ts";
import { downgradeCapability, estimateCostUsd, getModelInfo, supportForSize } from "./models.ts";
import type { SseWriter } from "./sse.ts";
import {
  extForMime,
  GENS_DIR,
  loadRefBuffer,
  makeGenId,
  mimeForPath,
  OUTPUTS_DIR,
  readImageDimensions,
  replayChain,
  saveGeneration,
  type StoredTurn,
} from "./store.ts";

const ROLE_LEGEND: Record<string, string> = {
  IDENTITY: "keep this person's face and identity exactly",
  PRODUCT: "reproduce this product exactly: shape, label text, colors, materials",
  STYLE: "borrow look, lighting, palette and texture only; not its content",
  LAYOUT: "follow its composition and arrangement only",
  ANNOTATION: "red boxes/arrows with numbers mark regions to edit; never render the red marks",
};

interface LoadedRef {
  refId: string;
  role: Role;
  note?: string;
  buf: Buffer;
  mime: string;
  w: number;
  h: number;
  url: string;
}

function applyCapabilities(
  modelId: string,
  requested: GenConfig,
  intent: GenerateRequest["intent"],
  baseDims?: { w: number; h: number }
): { applied: GenConfig; warnings: Array<{ code: string; message: string }>; allowMaskMeta: boolean } {
  const info = getModelInfo(modelId);
  const applied: GenConfig = { ...requested };
  const warnings: Array<{ code: string; message: string }> = [];

  // Intent-forced rules (DESIGN_SPEC §3.5)
  if ((intent === "mask-edit" || intent === "annotate-edit") && baseDims) {
    delete applied.aspectRatio;
    applied.imageSize = `${baseDims.w}x${baseDims.h}` as GenConfig["imageSize"];
    applied.task = "DEFAULT";
  } else if (intent === "upscale") {
    delete applied.aspectRatio;
    applied.task = "UPSCALE";
    applied.imageSize = applied.imageSize ?? "4K";
  }

  // Strip known-unsupported ("no") capabilities up front with honest warnings
  if (applied.background && applied.background !== "AUTO" && info.caps.background === "no") {
    warnings.push({
      code: "unsupported.background",
      message: `${info.short} does not support background=${applied.background}; sent AUTO`,
    });
    applied.background = "AUTO";
  }
  if (applied.task === "SVG_LAYERING" && info.caps.svgLayering === "no") {
    warnings.push({
      code: "unsupported.svg_layering",
      message: `${info.short} does not support SVG_LAYERING; sent DEFAULT`,
    });
    applied.task = "DEFAULT";
  }
  if (applied.task === "UPSCALE" && info.caps.upscale === "no") {
    warnings.push({
      code: "unsupported.upscale",
      message: `${info.short} does not support native UPSCALE task; sent standard prompt upscale`,
    });
    applied.task = "DEFAULT";
  }
  if (applied.imageSize) {
    const sizeSupport = supportForSize(info, applied.imageSize);
    if (sizeSupport === "no") {
      const fallback = SIZE_RE.test(applied.imageSize) ? "2K" : "4K";
      warnings.push({
        code: "unsupported.image_size",
        message: `${info.short} does not support imageSize=${applied.imageSize}; sent ${fallback}`,
      });
      applied.imageSize = fallback;
    }
  }
  if (applied.imageSize && SIZE_RE.test(applied.imageSize)) {
    delete applied.aspectRatio;
  }

  const allowMaskMeta = info.caps.mask !== "no";
  return { applied, warnings, allowMaskMeta };
}

function buildRestPayload(
  req: GenerateRequest,
  refs: LoadedRef[],
  annotatedRef: LoadedRef | null,
  history: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }>,
  applied: GenConfig,
  allowMaskMeta: boolean,
  reanchorBase?: { buf: Buffer; mime: string; fileRef: string }
): {
  body: Record<string, unknown>;
  storableUserParts: Array<Record<string, unknown>>;
} {
  const userParts: Array<Record<string, unknown>> = [];
  const storableUserParts: Array<Record<string, unknown>> = [];

  const pushText = (text: string) => {
    userParts.push({ text });
    storableUserParts.push({ text });
  };

  if (reanchorBase) {
    pushText("[RE-ANCHORED BASE_IMAGE] Continue from this exact previous image.");
    userParts.push({
      inlineData: { mimeType: reanchorBase.mime, data: reanchorBase.buf.toString("base64") },
      ...(allowMaskMeta ? { imageMetadata: { referenceType: "BASE_IMAGE" } } : {}),
    });
    storableUserParts.push({
      inlineData: { mimeType: reanchorBase.mime, fileRef: reanchorBase.fileRef },
      ...(allowMaskMeta ? { imageMetadata: { referenceType: "BASE_IMAGE" } } : {}),
    });
  }

  const roles = new Set<string>(refs.map((r) => r.role).filter((r) => r in ROLE_LEGEND));
  if (annotatedRef) roles.add("ANNOTATION");
  if (roles.size > 0) {
    pushText(
      "Reference images follow, each preceded by its role tag.\n" +
        [...roles].map((r) => `${r}: ${ROLE_LEGEND[r]}`).join("\n")
    );
  }

  const hasMaskRef = refs.some((x) => x.role === "MASK");
  refs.forEach((r, i) => {
    pushText(`[REF ${i + 1} · ${r.role}]${r.note ? " " + r.note : ""}`);
    const isSdkTyped = allowMaskMeta && hasMaskRef && (r.role === "BASE_IMAGE" || r.role === "MASK");
    const meta = isSdkTyped ? { imageMetadata: { referenceType: r.role } } : {};
    userParts.push({
      inlineData: { mimeType: r.mime, data: r.buf.toString("base64") },
      ...meta,
    });
    storableUserParts.push({
      inlineData: { mimeType: r.mime, fileRef: `refs/${r.refId}` },
      ...meta,
    });
  });

  if (annotatedRef) {
    const calloutNote = req.annotation?.callouts
      ?.map((c) => `#${c.n} (${c.kind})`)
      .join(", ");
    pushText(
      `[REF ${refs.length + 1} · ANNOTATION] Apply the numbered red marks (${calloutNote || "marked regions"}) to REF 1 (BASE_IMAGE) and completely erase all red boxes, arrows, and numbers in the output.`
    );
    userParts.push({
      inlineData: { mimeType: annotatedRef.mime, data: annotatedRef.buf.toString("base64") },
    });
    storableUserParts.push({
      inlineData: { mimeType: annotatedRef.mime, fileRef: `refs/${annotatedRef.refId}` },
    });
  }

  const finalPrompt =
    req.intent === "upscale" && !req.prompt.trim()
      ? "Upscale the input image cleanly without altering content, identity, or typography."
      : req.prompt;
  pushText(finalPrompt);

  const imageConfig: Record<string, unknown> = {};
  if (applied.aspectRatio && !(applied.imageSize && SIZE_RE.test(applied.imageSize))) {
    imageConfig.aspectRatio = applied.aspectRatio;
  }
  if (applied.imageSize) {
    imageConfig.imageSize = applied.imageSize;
  }
  if (applied.background && applied.background !== "AUTO") {
    imageConfig.background = applied.background;
  }
  if (applied.task && applied.task !== "DEFAULT") {
    imageConfig.task = applied.task;
  }

  const generationConfig: Record<string, unknown> = {
    responseModalities: ["TEXT", "IMAGE"],
  };
  if (Object.keys(imageConfig).length > 0) {
    generationConfig.imageConfig = imageConfig;
  }
  if (applied.thinkingLevel) {
    generationConfig.thinkingConfig = {
      thinkingLevel: applied.thinkingLevel,
      includeThoughts: true,
    };
  }

  const body: Record<string, unknown> = {
    contents: [...history, { role: "user", parts: userParts }],
    generationConfig,
  };
  if (applied.googleSearch) {
    body.tools = [{ googleSearch: {} }];
  }
  return { body, storableUserParts };
}

function detectRejectedCapability(
  errText: string,
  applied: GenConfig,
  allowMaskMeta: boolean
): { cap: "background" | "svgLayering" | "upscale" | "mask" | "8K" | "custom"; label: string } | null {
  const e = errText.toLowerCase();
  if (applied.background && applied.background !== "AUTO" && /background|transparent|opaque/.test(e)) {
    return { cap: "background", label: `background=${applied.background}` };
  }
  if (applied.task === "SVG_LAYERING" && /task|svg_layering|svg/.test(e)) {
    return { cap: "svgLayering", label: "task=SVG_LAYERING" };
  }
  if (applied.task === "UPSCALE" && /task|upscale/.test(e)) {
    return { cap: "upscale", label: "task=UPSCALE" };
  }
  if (allowMaskMeta && /imagemetadata|image_metadata|referencetype|reference_type/.test(e)) {
    return { cap: "mask", label: "imageMetadata (BASE_IMAGE/MASK)" };
  }
  if (applied.imageSize === "8K" && /8k|image_size|imagesize/.test(e)) {
    return { cap: "8K", label: "imageSize=8K" };
  }
  if (applied.imageSize && SIZE_RE.test(applied.imageSize) && /image_size|imagesize|dimension|invalid/.test(e)) {
    return { cap: "custom", label: `imageSize=${applied.imageSize}` };
  }
  return null;
}

export async function runStreamingGeneration(
  req: GenerateRequest,
  apiKey: string,
  sse: SseWriter,
  signal?: AbortSignal
): Promise<void> {
  const genId = makeGenId();
  const startedAt = Date.now();
  sse.send("accepted", { clientJobId: req.clientJobId, id: genId, model: req.model, startedAt });

  // Load refs
  const loadedRefs: LoadedRef[] = [];
  for (const r of req.refs.slice(0, 14)) {
    const loaded = await loadRefBuffer(r.refId);
    loadedRefs.push({ ...r, ...loaded });
  }
  let annotatedRef: LoadedRef | null = null;
  if (req.annotation?.annotatedRefId) {
    const loaded = await loadRefBuffer(req.annotation.annotatedRefId);
    annotatedRef = { refId: req.annotation.annotatedRefId, role: "BASE_IMAGE", ...loaded };
  }

  // Validate pixel-match for mask-edit
  const baseRef = loadedRefs.find((r) => r.role === "BASE_IMAGE");
  const maskRef = loadedRefs.find((r) => r.role === "MASK");
  if (req.intent === "mask-edit" && baseRef && maskRef) {
    if (baseRef.w !== maskRef.w || baseRef.h !== maskRef.h) {
      sse.send("error", {
        code: "mask_size_mismatch",
        message: `MASK (${maskRef.w}×${maskRef.h}) must match BASE_IMAGE (${baseRef.w}×${baseRef.h})`,
        retryable: false,
      });
      return;
    }
  }

  // Replay chain if continuing
  let history: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];
  let chainId = `c_${genId}`;
  let turn = 1;
  let reanchored = false;
  let reanchorBase: { buf: Buffer; mime: string; fileRef: string } | undefined;

  if (req.parentId) {
    const replayed = await replayChain(req.parentId);
    history = replayed.history;
    chainId = replayed.chainId;
    turn = replayed.turn;
    reanchored = replayed.reanchored;
    if (reanchored && replayed.reanchorBaseFile) {
      const abs = join(OUTPUTS_DIR, replayed.reanchorBaseFile);
      reanchorBase = {
        buf: await readFile(abs),
        mime: mimeForPath(abs),
        fileRef: replayed.reanchorBaseFile,
      };
    }
  }

  const baseDims = baseRef ? { w: baseRef.w, h: baseRef.h } : undefined;
  let { applied, warnings, allowMaskMeta } = applyCapabilities(req.model, req.config, req.intent, baseDims);
  for (const w of warnings) sse.send("warning", w);

  const callUpstream = async () => {
    const { body, storableUserParts } = buildRestPayload(
      req,
      loadedRefs,
      annotatedRef,
      history,
      applied,
      allowMaskMeta,
      reanchorBase
    );
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    return { res, storableUserParts };
  };

  let attempt = await callUpstream();
  let retried = 0;

  // Honest automatic downgrade retry for `try` capabilities rejected with HTTP 400
  while (!attempt.res.ok && attempt.res.status === 400 && retried < 3) {
    const errText = await attempt.res.text();
    const rejected = detectRejectedCapability(errText, applied, allowMaskMeta);
    if (!rejected) {
      sse.send("error", {
        code: "bad_request",
        message: errText.slice(0, 400),
        retryable: false,
      });
      return;
    }
    retried++;
    downgradeCapability(req.model, rejected.cap);
    const short = getModelInfo(req.model).short;
    const warn = {
      code: `fallback.${rejected.cap}`,
      message: `${short} rejected ${rejected.label}; stripped & retried honestly`,
    };
    warnings.push(warn);
    sse.send("warning", warn);

    if (rejected.cap === "background") applied.background = "AUTO";
    else if (rejected.cap === "svgLayering" || rejected.cap === "upscale") applied.task = "DEFAULT";
    else if (rejected.cap === "mask") allowMaskMeta = false;
    else if (rejected.cap === "8K") applied.imageSize = "4K";
    else if (rejected.cap === "custom") applied.imageSize = "2K";

    attempt = await callUpstream();
  }

  if (!attempt.res.ok) {
    const errText = await attempt.res.text();
    const status = attempt.res.status;
    sse.send("error", {
      code: status === 429 ? "rate_limited" : status === 404 ? "model_not_found" : `http_${status}`,
      message: errText.slice(0, 400),
      retryable: status === 429 || status >= 500,
    });
    return;
  }

  // Parse SSE stream chunks
  const reader = attempt.res.body?.getReader();
  if (!reader) throw new Error("Empty upstream response stream");

  const decoder = new TextDecoder();
  let buf = "";
  let ttfbMs = 0;
  const thoughts: string[] = [];
  const texts: string[] = [];
  const rawModelParts: Array<Record<string, unknown>> = [];
  const rasterCandidates: Array<{ buf: Buffer; mime: string; w: number; h: number }> = [];
  const svgCandidates: string[] = [];
  const grounding: Array<{ title: string; uri: string }> = [];
  let usage: Generation["usage"];
  let hasSignature = false;

  const processChunk = (jsonStr: string) => {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(jsonStr);
    } catch {
      return;
    }
    if (!ttfbMs) ttfbMs = Date.now() - startedAt;

    const u = payload.usageMetadata as Record<string, number> | undefined;
    if (u) {
      usage = {
        promptTokens: u.promptTokenCount ?? 0,
        outputTokens: u.candidatesTokenCount ?? 0,
        thoughtsTokens: u.thoughtsTokenCount,
        totalTokens: u.totalTokenCount ?? 0,
      };
    }

    const cand = (payload.candidates as Array<Record<string, unknown>> | undefined)?.[0];
    if (!cand) return;

    const gm = cand.groundingMetadata as { groundingChunks?: Array<{ web?: { title?: string; uri?: string } }> } | undefined;
    if (gm?.groundingChunks) {
      for (const ch of gm.groundingChunks) {
        if (ch.web?.uri && !grounding.some((g) => g.uri === ch.web!.uri)) {
          grounding.push({ title: ch.web.title ?? ch.web.uri, uri: ch.web.uri });
        }
      }
    }

    const parts = (cand.content as { parts?: Array<Record<string, unknown>> } | undefined)?.parts ?? [];
    for (const part of parts) {
      if ("thoughtSignature" in part || "thought_signature" in part) {
        hasSignature = true;
      }
      rawModelParts.push(part);

      const inline = (part.inlineData ?? part.inline_data) as { mimeType?: string; mime_type?: string; data?: string } | undefined;
      if (inline?.data) {
        const mime = inline.mimeType ?? inline.mime_type ?? "image/png";
        const dataBuf = Buffer.from(inline.data, "base64");
        if (mime.includes("svg")) {
          svgCandidates.push(dataBuf.toString("utf8"));
        } else {
          const { w, h } = readImageDimensions(dataBuf, mime);
          rasterCandidates.push({ buf: dataBuf, mime, w, h });
        }
        continue;
      }

      if (typeof part.text === "string" && part.text.length > 0) {
        if (part.thought) {
          thoughts.push(part.text);
          sse.send("thought", { text: part.text });
        } else {
          // Extract any inline <svg>...</svg>
          const svgRegex = /<svg[\s\S]*?<\/svg>/gi;
          let foundSvg = false;
          const stripped = part.text.replace(svgRegex, (m) => {
            foundSvg = true;
            svgCandidates.push(m);
            return "";
          });
          const cleanText = stripped.replace(/```svg\s*```/gi, "").trim();
          if (cleanText) {
            texts.push(cleanText);
            sse.send("text", { text: cleanText });
          } else if (!foundSvg) {
            texts.push(part.text);
            sse.send("text", { text: part.text });
          }
        }
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) !== -1) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const dataLines = frame
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim());
      if (dataLines.length > 0) {
        const joined = dataLines.join("\n");
        if (joined && joined !== "[DONE]") processChunk(joined);
      }
    }
  }

  const totalMs = Date.now() - startedAt;
  const genDir = join(GENS_DIR, genId);
  await mkdir(genDir, { recursive: true });

  const outputs: Output[] = [];
  let layerMode: Generation["layerMode"] = null;
  let primaryRasterFileRef: string | undefined;

  // Persist primary raster(s)
  if (rasterCandidates.length === 1) {
    const r = rasterCandidates[0]!;
    const ext = extForMime(r.mime);
    const fileName = `image.${ext}`;
    await writeFile(join(genDir, fileName), r.buf);
    primaryRasterFileRef = `gens/${genId}/${fileName}`;
    const out: Output = {
      kind: "raster",
      url: `/outputs/gens/${genId}/${fileName}`,
      mime: r.mime,
      w: r.w,
      h: r.h,
      bytes: r.buf.length,
    };
    outputs.push(out);
    sse.send("output", out);
    layerMode = "raster";
  } else if (rasterCandidates.length > 1) {
    // Shape 3: multiple raster layers -> stack into editable SVG
    const stackRefs: Array<{ url: string; w: number; h: number; id: string }> = [];
    for (let i = 0; i < rasterCandidates.length; i++) {
      const r = rasterCandidates[i]!;
      const ext = extForMime(r.mime);
      const fileName = i === 0 ? `image.${ext}` : `layer-${String(i + 1).padStart(2, "0")}.${ext}`;
      await writeFile(join(genDir, fileName), r.buf);
      const url = `/outputs/gens/${genId}/${fileName}`;
      if (i === 0) {
        primaryRasterFileRef = `gens/${genId}/${fileName}`;
        const out: Output = { kind: "raster", url, mime: r.mime, w: r.w, h: r.h, bytes: r.buf.length };
        outputs.push(out);
        sse.send("output", out);
      }
      stackRefs.push({ url, w: r.w, h: r.h, id: `layer-${String(i + 1).padStart(2, "0")}` });
    }
    const { svg, w, h } = buildRasterStackSvg(stackRefs);
    const svgBuf = Buffer.from(svg, "utf8");
    await writeFile(join(genDir, "layers.svg"), svgBuf);
    const svgOut: Output = {
      kind: "svg",
      url: `/outputs/gens/${genId}/layers.svg`,
      mime: "image/svg+xml",
      w,
      h,
      bytes: svgBuf.length,
    };
    outputs.push(svgOut);
    sse.send("output", svgOut);
    layerMode = "raster-stack";
  }

  // Persist normalized SVG (Shape 1 or Shape 2)
  if (svgCandidates.length > 0) {
    const normalized =
      svgCandidates.length === 1
        ? normalizeSingleSvg(svgCandidates[0]!)
        : mergeSvgLayers(svgCandidates);
    const svgBuf = Buffer.from(normalized.svg, "utf8");
    await writeFile(join(genDir, "layers.svg"), svgBuf);
    const svgOut: Output = {
      kind: "svg",
      url: `/outputs/gens/${genId}/layers.svg`,
      mime: "image/svg+xml",
      w: normalized.w,
      h: normalized.h,
      bytes: svgBuf.length,
    };
    outputs.push(svgOut);
    sse.send("output", svgOut);
    layerMode = "vector";
  }

  if (outputs.length === 0) {
    sse.send("error", {
      code: "no_output",
      message: texts.join(" ").slice(0, 300) || "Model returned no image or SVG output.",
      retryable: true,
    });
    return;
  }

  // Prepare compact storable model parts (fileRef instead of base64, preserving thoughtSignature verbatim!)
  const storableModelParts = rawModelParts.map((part) => {
    const clone = structuredClone(part);
    const inline = (clone.inlineData ?? clone.inline_data) as { mimeType?: string; data?: string; fileRef?: string } | undefined;
    if (inline?.data && primaryRasterFileRef) {
      delete inline.data;
      inline.fileRef = primaryRasterFileRef;
    }
    return clone;
  });

  const turnRecord: StoredTurn = {
    user: { role: "user", parts: attempt.storableUserParts },
    model: { role: "model", parts: storableModelParts },
  };

  const gen: Generation = {
    id: genId,
    createdAt: new Date(startedAt).toISOString(),
    source: "model",
    model: req.model,
    family: inferFamily(req.model),
    intent: req.intent,
    prompt: req.prompt,
    presetId: req.presetId,
    requested: req.config,
    applied,
    warnings,
    refs: loadedRefs.map((r) => ({ refId: r.refId, role: r.role, note: r.note, url: r.url })),
    chainId,
    parentId: req.parentId,
    turn,
    reanchored: reanchored || undefined,
    raceId: req.raceId,
    outputs,
    layerMode,
    text: texts.join("\n").trim() || undefined,
    thoughts: thoughts.length ? thoughts : undefined,
    grounding: grounding.length ? grounding : undefined,
    usage,
    timing: { ttfbMs: ttfbMs || totalMs, totalMs },
    costUsd: estimateCostUsd(req.model, applied.imageSize),
    hasSignature,
    status: "ok",
  };

  await saveGeneration(gen, turnRecord);
  sse.send("done", gen);
}
