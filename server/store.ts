import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import {
  inferFamily,
  MAX_TURNS,
  type Generation,
  type PresetDef,
  type RefRecord,
  type Role,
} from "../shared/contract.ts";

const STUDIO_DIR = resolve(import.meta.dir, "..");
export const OUTPUTS_DIR = join(STUDIO_DIR, "outputs");
export const GENS_DIR = join(OUTPUTS_DIR, "gens");
export const REFS_DIR = join(OUTPUTS_DIR, "refs");
export const TRASH_DIR = join(OUTPUTS_DIR, ".trash");
const VIDEO_REFS_DIR = resolve(STUDIO_DIR, "../assets/refs");

export interface StoredTurn {
  user: { role: "user"; parts: Array<Record<string, unknown>> };
  model: { role: "model"; parts: Array<Record<string, unknown>> };
}

const gensById = new Map<string, Generation>();
const refsById = new Map<string, RefRecord>();
let cachedPresets: PresetDef[] = [];

/** Reads dimensions cleanly from PNG/JPEG/WebP/SVG buffers with zero external deps. */
export function readImageDimensions(buf: Buffer, mime: string): { w: number; h: number } {
  if (mime.includes("svg")) {
    const s = buf.toString("utf8", 0, Math.min(buf.length, 4096));
    const vb = s.match(/viewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
    if (vb) return { w: Math.round(Number(vb[1])), h: Math.round(Number(vb[2])) };
    const wm = s.match(/\bwidth\s*=\s*["']([\d.]+)/i);
    const hm = s.match(/\bheight\s*=\s*["']([\d.]+)/i);
    return { w: Math.round(Number(wm?.[1] ?? 1024)), h: Math.round(Number(hm?.[1] ?? 1024)) };
  }
  // PNG IHDR
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  // JPEG SOF0/SOF2
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1]!;
      const len = buf.readUInt16BE(i + 2);
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      }
      if (len < 2) break;
      i += 2 + len;
    }
  }
  // WebP VP8X / VP8 / VP8L
  if (buf.length >= 30 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8X") {
      const w = 1 + (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16));
      const h = 1 + (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16));
      return { w, h };
    }
    if (chunk === "VP8 " && buf.length >= 30) {
      return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
    }
  }
  return { w: 1024, h: 1024 };
}

export function extForMime(mime: string): string {
  if (mime.includes("svg")) return "svg";
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
  if (mime.includes("webp")) return "webp";
  return "png";
}

export function mimeForPath(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".svg") return "image/svg+xml";
  return "image/png";
}

export function makeGenId(): string {
  const now = new Date();
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\..+$/, "");
  const rand = randomBytes(2).toString("hex");
  return `g_${stamp}_${rand}`;
}

export async function saveRefBuffer(buf: Buffer, mime: string, name?: string): Promise<RefRecord> {
  await mkdir(REFS_DIR, { recursive: true });
  const hash = createHash("sha256").update(buf).digest("hex").slice(0, 16);
  const ext = extForMime(mime);
  const fileName = `${hash}.${ext}`;
  const abs = join(REFS_DIR, fileName);
  if (!existsSync(abs)) {
    await writeFile(abs, buf);
  }
  const { w, h } = readImageDimensions(buf, mime);
  const rec: RefRecord = {
    refId: fileName,
    url: `/outputs/refs/${fileName}`,
    w,
    h,
    mime,
    bytes: buf.length,
    name,
  };
  refsById.set(rec.refId, rec);
  return rec;
}

export async function loadRefBuffer(refId: string): Promise<{ buf: Buffer; mime: string; w: number; h: number; url: string }> {
  const safe = refId.replace(/[^a-zA-Z0-9._-]/g, "");
  const abs = join(REFS_DIR, safe);
  if (!existsSync(abs)) throw new Error(`Reference not found: ${safe}`);
  const buf = await readFile(abs);
  const mime = mimeForPath(abs);
  const { w, h } = readImageDimensions(buf, mime);
  return { buf, mime, w, h, url: `/outputs/refs/${safe}` };
}

export async function saveGeneration(gen: Generation, turn?: StoredTurn): Promise<void> {
  const dir = join(GENS_DIR, gen.id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "meta.json"), JSON.stringify(gen, null, 2));
  if (turn) {
    await writeFile(join(dir, "turn.json"), JSON.stringify(turn, null, 2));
  }
  gensById.set(gen.id, gen);
}

export function getGeneration(id: string): Generation | undefined {
  return gensById.get(id);
}

export function listGenerations(opts?: { before?: string; limit?: number; model?: string }): {
  items: Generation[];
  next?: string;
} {
  // Pick up any newly written outputs/gens/*/meta.json from batch scripts live without restart
  if (existsSync(GENS_DIR)) {
    for (const entry of readdirSync(GENS_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory() || gensById.has(entry.name)) continue;
      const metaPath = join(GENS_DIR, entry.name, "meta.json");
      if (!existsSync(metaPath)) continue;
      try {
        const meta = JSON.parse(readFileSync(metaPath, "utf8")) as Generation;
        gensById.set(meta.id, meta);
      } catch {
        // skip in-flight write
      }
    }
  }
  let list = [...gensById.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (opts?.model) list = list.filter((g) => g.model === opts.model);
  if (opts?.before) {
    const idx = list.findIndex((g) => g.id === opts.before);
    if (idx >= 0) list = list.slice(idx + 1);
  }
  const limit = Math.min(1000, Math.max(1, opts?.limit ?? 500));
  const slice = list.slice(0, limit);
  const next = list.length > limit ? slice[slice.length - 1]?.id : undefined;
  return { items: slice, next };
}

export function getChain(genId: string): Generation[] {
  const target = gensById.get(genId);
  if (!target) return [];
  return [...gensById.values()]
    .filter((g) => g.chainId === target.chainId)
    .sort((a, b) => a.turn - b.turn || a.createdAt.localeCompare(b.createdAt));
}

export async function deleteGeneration(id: string): Promise<boolean> {
  const safe = id.replace(/[^a-zA-Z0-9._-]/g, "");
  const dir = join(GENS_DIR, safe);
  if (!existsSync(dir)) return false;
  await mkdir(TRASH_DIR, { recursive: true });
  await rename(dir, join(TRASH_DIR, `${safe}_${Date.now()}`));
  gensById.delete(safe);
  return true;
}

async function rehydrateParts(parts: Array<Record<string, unknown>>): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  for (const p of parts) {
    const clone = structuredClone(p);
    const inline = clone.inlineData as { mimeType?: string; data?: string; fileRef?: string } | undefined;
    if (inline?.fileRef) {
      const abs = join(OUTPUTS_DIR, inline.fileRef);
      if (existsSync(abs)) {
        const bytes = await readFile(abs);
        inline.data = bytes.toString("base64");
        delete inline.fileRef;
      }
    }
    out.push(clone);
  }
  return out;
}

/** Walks parent chain up to MAX_TURNS and rehydrates alternating user/model turns with thoughtSignatures. */
export async function replayChain(parentId: string): Promise<{
  history: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }>;
  chainId: string;
  turn: number;
  reanchored: boolean;
  reanchorBaseFile?: string;
}> {
  const parent = gensById.get(parentId);
  if (!parent) throw new Error(`Parent generation not found: ${parentId}`);

  const lineage: Generation[] = [];
  let cur: Generation | undefined = parent;
  while (cur) {
    lineage.unshift(cur);
    cur = cur.parentId ? gensById.get(cur.parentId) : undefined;
  }

  if (lineage.length >= MAX_TURNS) {
    const primary = parent.outputs.find((o) => o.kind === "raster");
    return {
      history: [],
      chainId: parent.chainId,
      turn: parent.turn + 1,
      reanchored: true,
      reanchorBaseFile: primary ? primary.url.replace(/^\/outputs\//, "") : undefined,
    };
  }

  const history: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];
  for (const node of lineage) {
    const turnPath = join(GENS_DIR, node.id, "turn.json");
    if (!existsSync(turnPath)) continue;
    try {
      const stored = JSON.parse(await readFile(turnPath, "utf8")) as StoredTurn;
      history.push({ role: "user", parts: await rehydrateParts(stored.user.parts) });
      history.push({ role: "model", parts: await rehydrateParts(stored.model.parts) });
    } catch {
      // Skip malformed turn file
    }
  }

  return {
    history,
    chainId: parent.chainId,
    turn: parent.turn + 1,
    reanchored: false,
  };
}

export function getPresets(): PresetDef[] {
  return cachedPresets;
}

/**
 * Bootstraps outputs/gens/ from disk, imports any bench.ts baseline renders into
 * Banana Studio's canonical gens/<id>/ structure, and pre-stages all 10 preset reference assets.
 */
export async function initStore(): Promise<void> {
  await mkdir(GENS_DIR, { recursive: true });
  await mkdir(REFS_DIR, { recursive: true });

  // 1. Pre-stage all reference assets from ../assets/refs/ into outputs/refs/
  const stagedByFile = new Map<string, RefRecord>();
  if (existsSync(VIDEO_REFS_DIR)) {
    for (const file of await readdir(VIDEO_REFS_DIR)) {
      if (!/\.(png|jpe?g|webp|svg)$/i.test(file)) continue;
      const abs = join(VIDEO_REFS_DIR, file);
      const buf = await readFile(abs);
      const rec = await saveRefBuffer(buf, mimeForPath(abs), file);
      stagedByFile.set(file, rec);
    }
  }

  // 2. Load presets.json and enrich with stagedRef records
  const presetsPath = join(STUDIO_DIR, "presets.json");
  if (existsSync(presetsPath)) {
    const raw = JSON.parse(await readFile(presetsPath, "utf8")) as Array<{
      id: string;
      number: string;
      option?: string;
      groupName?: string;
      recommendedModel?: string;
      name: string;
      badge: string;
      summary: string;
      defaultConfig: Record<string, unknown>;
      refs: Array<{ file: string; role: Role; label: string }>;
      prompt: string;
    }>;
    cachedPresets = raw.map((p) => {
      const stagedRefs = p.refs
        .map((r) => {
          const rec = stagedByFile.get(r.file);
          if (!rec) return null;
          return { refId: rec.refId, url: rec.url, role: r.role, w: rec.w, h: rec.h, note: r.label };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      const slots: Role[] = p.refs.length
        ? p.refs.map((r) => r.role)
        : p.number === "03"
          ? ["STYLE"]
          : p.number === "09"
            ? ["STYLE", "LAYOUT"]
            : [];

      const cfg = p.defaultConfig;
      return {
        id: p.id,
        n: p.number,
        option: p.option,
        groupName: p.groupName,
        recommendedModel: p.recommendedModel,
        name: p.name,
        desc: p.summary,
        config: {
          aspectRatio: cfg.aspectRatio as PresetDef["config"]["aspectRatio"],
          imageSize: (cfg.imageSize as PresetDef["config"]["imageSize"]) ?? "2K",
          background: (cfg.background as PresetDef["config"]["background"]) ?? "AUTO",
          task: (cfg.task ? (cfg.task as PresetDef["config"]["task"]) : "DEFAULT"),
          thinkingLevel: (cfg.thinkingLevel as PresetDef["config"]["thinkingLevel"]) ?? "HIGH",
          googleSearch: Boolean(cfg.googleSearch),
        },
        slots,
        scaffold: p.prompt,
        mode:
          p.number === "03" && cfg.task === "SVG_LAYERING"
            ? "layers"
            : p.number === "07"
              ? "mask"
              : undefined,
        backdrop: p.number === "08" ? "checker" : undefined,
        stagedRefs,
      };
    });
  }

  // 3. Scan existing outputs/gens/*/meta.json
  for (const entry of await readdir(GENS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const metaPath = join(GENS_DIR, entry.name, "meta.json");
    if (!existsSync(metaPath)) continue;
    try {
      const meta = JSON.parse(await readFile(metaPath, "utf8")) as Generation;
      gensById.set(meta.id, meta);
    } catch {
      // skip corrupt meta
    }
  }

  // 4. Import bench.ts baseline outputs (outputs/index.json) once so filmstrip starts pre-loaded!
  const benchIndex = join(OUTPUTS_DIR, "index.json");
  if (existsSync(benchIndex)) {
    try {
      const items = JSON.parse(await readFile(benchIndex, "utf8")) as Array<{
        id: string;
        presetId: string;
        model: string;
        createdAt: string;
        latencyMs: number;
        file: string;
        mimeType: string;
        bytes: number;
        prompt: string;
        config: Record<string, unknown>;
        refs?: Array<{ file: string; role: Role; label?: string }>;
        text?: string;
        modelParts?: Array<Record<string, unknown>>;
      }>;
      for (const item of items) {
        const slug = item.presetId.replace(/[^a-z0-9_-]/gi, "_");
        const genId = `g_base_${slug}_${item.model.replace(/[^a-z0-9]/gi, "").slice(-6)}`;
        if (gensById.has(genId)) continue;
        const srcFile = join(OUTPUTS_DIR, item.file);
        if (!existsSync(srcFile)) continue;
        const buf = await readFile(srcFile);
        const mime = item.mimeType || mimeForPath(srcFile);
        const ext = extForMime(mime);
        const { w, h } = readImageDimensions(buf, mime);
        const dir = join(GENS_DIR, genId);
        await mkdir(dir, { recursive: true });
        const destName = `image.${ext}`;
        await writeFile(join(dir, destName), buf);

        const mappedRefs = (item.refs ?? [])
          .map((r) => {
            const rec = stagedByFile.get(r.file);
            return rec ? { refId: rec.refId, role: r.role, note: r.label, url: rec.url } : null;
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x));

        const cfg = {
          aspectRatio: item.config?.aspectRatio as Generation["requested"]["aspectRatio"],
          imageSize: (item.config?.imageSize as Generation["requested"]["imageSize"]) ?? "2K",
          background: (item.config?.background as Generation["requested"]["background"]) ?? "AUTO",
          task: (item.config?.task ? (item.config.task as Generation["requested"]["task"]) : "DEFAULT"),
          thinkingLevel: (item.config?.thinkingLevel as Generation["requested"]["thinkingLevel"]) ?? "HIGH",
          googleSearch: Boolean(item.config?.googleSearch),
        };

        const gen: Generation = {
          id: genId,
          createdAt: item.createdAt,
          source: "model",
          model: item.model,
          family: inferFamily(item.model),
          intent: "generate",
          prompt: item.prompt,
          presetId: item.presetId,
          requested: cfg,
          applied: cfg,
          warnings: [],
          refs: mappedRefs,
          chainId: `c_${genId}`,
          turn: 1,
          outputs: [
            {
              kind: "raster",
              url: `/outputs/gens/${genId}/${destName}`,
              mime,
              w,
              h,
              bytes: buf.length,
            },
          ],
          layerMode: "raster",
          text: item.text || undefined,
          timing: { ttfbMs: Math.round(item.latencyMs * 0.4), totalMs: item.latencyMs },
          costUsd: item.model.includes("2.1")
            ? cfg.imageSize === "4K"
              ? 0.113
              : 0.0504
            : null,
          hasSignature: Boolean(item.modelParts?.some((p) => "thoughtSignature" in p)),
          status: "ok",
        };
        await saveGeneration(gen);
      }
    } catch {
      // ignore bench import errors
    }
  }
}
