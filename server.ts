#!/usr/bin/env bun
/**
 * Banana Studio — Local Zero-Build-Step Server (127.0.0.1:5177)
 *
 * Run:
 *   GEMINI_API_KEY=... bun run server.ts
 *   (or auto-loads GEMINI_API_KEY from ./.env or repo root .env)
 */

import { existsSync, statSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import type { GenerateRequest, Generation } from "./shared/contract.ts";
import { runStreamingGeneration } from "./server/gemini.ts";
import { normalizeSingleSvg } from "./server/layers.ts";
import { getModels, probeAvailableModels } from "./server/models.ts";
import { createSseResponse } from "./server/sse.ts";
import {
  deleteGeneration,
  GENS_DIR,
  getChain,
  getGeneration,
  getPresets,
  initStore,
  listGenerations,
  makeGenId,
  OUTPUTS_DIR,
  readImageDimensions,
  saveGeneration,
  saveRefBuffer,
} from "./server/store.ts";

const STUDIO_DIR = import.meta.dir;
const PUBLIC_DIR = join(STUDIO_DIR, "public");
const SHARED_DIR = join(STUDIO_DIR, "shared");
const PORT = Number(Bun.env.PORT ?? 5177);

// Auto-load GEMINI_API_KEY from local .env or Machina OS root .env if not already in env
async function loadEnvFallback(): Promise<{ key: string; source: string }> {
  if (Bun.env.GEMINI_API_KEY) return { key: Bun.env.GEMINI_API_KEY, source: "env" };
  const candidates = [
    { path: join(STUDIO_DIR, ".env.local"), label: ".env.local" },
    { path: join(STUDIO_DIR, ".env"), label: ".env" },
    { path: resolve(STUDIO_DIR, "../../../../../.env"), label: "repo .env" },
  ];
  for (const c of candidates) {
    if (!existsSync(c.path)) continue;
    const raw = await readFile(c.path, "utf8");
    const m = raw.match(/^GEMINI_API_KEY\s*=\s*["']?([^"'\r\n#]+)["']?/m);
    if (m?.[1]?.trim()) {
      Bun.env.GEMINI_API_KEY = m[1].trim();
      return { key: m[1].trim(), source: c.label };
    }
  }
  return { key: "", source: "missing" };
}

const transpiler = new Bun.Transpiler({ loader: "ts", target: "browser" });
const tsCache = new Map<string, { mtimeMs: number; code: string }>();

async function serveTranspiledTs(absPath: string): Promise<Response> {
  const st = statSync(absPath);
  const hit = tsCache.get(absPath);
  if (hit && hit.mtimeMs === st.mtimeMs) {
    return new Response(hit.code, {
      headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-cache" },
    });
  }
  const src = await readFile(absPath, "utf8");
  const code = transpiler.transformSync(src);
  tsCache.set(absPath, { mtimeMs: st.mtimeMs, code });
  return new Response(code, {
    headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-cache" },
  });
}

function contentTypeFor(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".html") return "text/html; charset=utf-8";
  if (ext === ".css") return "text/css; charset=utf-8";
  if (ext === ".js" || ext === ".mjs") return "application/javascript; charset=utf-8";
  if (ext === ".svg") return "image/svg+xml";
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".woff2") return "font/woff2";
  if (ext === ".json") return "application/json; charset=utf-8";
  return "application/octet-stream";
}

function safeResolve(base: string, rel: string): string | null {
  const cleaned = decodeURIComponent(rel).replace(/^\/+/, "");
  const full = resolve(base, cleaned);
  if (!full.startsWith(base)) return null;
  return full;
}

const { key: API_KEY, source: KEY_SOURCE } = await loadEnvFallback();
await initStore();
if (API_KEY) {
  await probeAvailableModels(API_KEY);
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  maxRequestBodySize: 96 * 1024 * 1024,
  idleTimeout: 180,
  async fetch(req) {
    const url = new URL(req.url);
    const { pathname } = url;

    try {
      // ── API routes ────────────────────────────────────────────────────────
      if (pathname === "/api/health" && req.method === "GET") {
        return Response.json({
          ok: true,
          keyPresent: Boolean(API_KEY),
          keySource: KEY_SOURCE,
          sdkVersion: "v3.8.0-rest",
          outputsDir: OUTPUTS_DIR,
        });
      }

      if (pathname === "/api/models" && req.method === "GET") {
        if (url.searchParams.get("refresh") === "1" && API_KEY) {
          await probeAvailableModels(API_KEY);
        }
        return Response.json(getModels());
      }

      if (pathname === "/api/presets" && req.method === "GET") {
        return Response.json(getPresets());
      }

      if (pathname === "/api/refs" && req.method === "POST") {
        const form = await req.formData();
        const file = form.get("file");
        if (!(file instanceof File)) {
          return Response.json({ error: "Missing multipart field 'file'" }, { status: 400 });
        }
        const buf = Buffer.from(await file.arrayBuffer());
        const rec = await saveRefBuffer(buf, file.type || "image/png", file.name);
        return Response.json(rec);
      }

      if (pathname === "/api/generate" && req.method === "POST") {
        if (!API_KEY) {
          return Response.json({ error: "GEMINI_API_KEY not configured on server" }, { status: 500 });
        }
        const body = (await req.json()) as GenerateRequest;
        return createSseResponse(
          (sse) => runStreamingGeneration(body, API_KEY, sse, req.signal),
          req.signal
        );
      }

      if (pathname === "/api/generations" && req.method === "GET") {
        const before = url.searchParams.get("before") ?? undefined;
        const limit = Number(url.searchParams.get("limit") ?? 60);
        const model = url.searchParams.get("model") ?? undefined;
        return Response.json(listGenerations({ before, limit, model }));
      }

      const chainMatch = pathname.match(/^\/api\/generations\/([^/]+)\/chain$/);
      if (chainMatch && req.method === "GET") {
        return Response.json(getChain(decodeURIComponent(chainMatch[1]!)));
      }

      const deriveMatch = pathname.match(/^\/api\/generations\/([^/]+)\/derive$/);
      if (deriveMatch && req.method === "POST") {
        const parentId = decodeURIComponent(deriveMatch[1]!);
        const parent = getGeneration(parentId);
        if (!parent) return Response.json({ error: "Parent not found" }, { status: 404 });
        const payload = (await req.json()) as { kind: "svg" | "png"; data: string; previewPng?: string };
        const id = makeGenId();
        const dir = join(GENS_DIR, id);
        await mkdir(dir, { recursive: true });
        const outputs: Generation["outputs"] = [];

        if (payload.kind === "svg") {
          const norm = normalizeSingleSvg(payload.data);
          const svgBuf = Buffer.from(norm.svg, "utf8");
          await writeFile(join(dir, "layers.svg"), svgBuf);
          if (payload.previewPng) {
            const b64 = payload.previewPng.replace(/^data:[^;]+;base64,/, "");
            const pngBuf = Buffer.from(b64, "base64");
            const { w, h } = readImageDimensions(pngBuf, "image/png");
            await writeFile(join(dir, "image.png"), pngBuf);
            outputs.push({ kind: "raster", url: `/outputs/gens/${id}/image.png`, mime: "image/png", w, h, bytes: pngBuf.length });
          }
          outputs.push({ kind: "svg", url: `/outputs/gens/${id}/layers.svg`, mime: "image/svg+xml", w: norm.w, h: norm.h, bytes: svgBuf.length });
        } else {
          const b64 = payload.data.replace(/^data:[^;]+;base64,/, "");
          const pngBuf = Buffer.from(b64, "base64");
          const { w, h } = readImageDimensions(pngBuf, "image/png");
          await writeFile(join(dir, "image.png"), pngBuf);
          outputs.push({ kind: "raster", url: `/outputs/gens/${id}/image.png`, mime: "image/png", w, h, bytes: pngBuf.length });
        }

        const derived: Generation = {
          ...parent,
          id,
          createdAt: new Date().toISOString(),
          source: "local-edit",
          parentId: parent.id,
          turn: parent.turn + 1,
          outputs,
          layerMode: payload.kind === "svg" ? "vector" : "raster",
          timing: { ttfbMs: 0, totalMs: 0 },
          costUsd: 0,
          warnings: [],
          status: "ok",
        };
        await saveGeneration(derived);
        return Response.json(derived);
      }

      const genMatch = pathname.match(/^\/api\/generations\/([^/]+)$/);
      if (genMatch) {
        const id = decodeURIComponent(genMatch[1]!);
        if (req.method === "GET") {
          const g = getGeneration(id);
          return g ? Response.json(g) : Response.json({ error: "Not found" }, { status: 404 });
        }
        if (req.method === "DELETE") {
          const ok = await deleteGeneration(id);
          return ok ? Response.json({ ok: true }) : Response.json({ error: "Not found" }, { status: 404 });
        }
      }

      // ── Outputs static serving ────────────────────────────────────────────
      if (pathname.startsWith("/outputs/")) {
        const abs = safeResolve(OUTPUTS_DIR, pathname.slice("/outputs/".length));
        if (!abs || !existsSync(abs) || !statSync(abs).isFile()) {
          return new Response("Not found", { status: 404 });
        }
        return new Response(Bun.file(abs), {
          headers: {
            "Content-Type": contentTypeFor(abs),
            "Cache-Control": "public, max-age=31536000, immutable",
          },
        });
      }

      // ── Shared TypeScript modules ─────────────────────────────────────────
      if (pathname.startsWith("/shared/")) {
        const abs = safeResolve(SHARED_DIR, pathname.slice("/shared/".length));
        if (!abs || !existsSync(abs) || !statSync(abs).isFile()) {
          return new Response("Not found", { status: 404 });
        }
        if (abs.endsWith(".ts")) return serveTranspiledTs(abs);
        return new Response(Bun.file(abs), { headers: { "Content-Type": contentTypeFor(abs) } });
      }

      // ── Public static & on-the-fly TS transpilation ───────────────────────
      // Directory URLs ("/demos/") serve their index.html; "/demos" redirects to "/demos/".
      const rel = pathname.endsWith("/") ? `${pathname.slice(1)}index.html` : pathname.slice(1);
      let abs = safeResolve(PUBLIC_DIR, rel);
      if (abs && existsSync(abs) && statSync(abs).isDirectory()) {
        if (existsSync(join(abs, "index.html"))) {
          return Response.redirect(`${url.origin}${pathname}/${url.search}`, 301);
        }
        abs = null;
      }
      if (!abs || !existsSync(abs) || !statSync(abs).isFile()) {
        return new Response("Not found", { status: 404 });
      }
      if (abs.endsWith(".ts")) return serveTranspiledTs(abs);
      return new Response(Bun.file(abs), {
        headers: {
          "Content-Type": contentTypeFor(abs),
          "Cache-Control": abs.includes("/fonts/") ? "public, max-age=86400" : "no-cache",
        },
      });
    } catch (err) {
      return Response.json(
        { error: err instanceof Error ? err.message : String(err) },
        { status: 500 }
      );
    }
  },
});

const liveCount = getModels().filter((m) => m.available).length;
const gensCount = listGenerations({ limit: 200 }).items.length;
console.log(`\n🍌 Banana Studio running at http://127.0.0.1:${server.port}`);
console.log(`   Key: ${API_KEY ? `loaded (${KEY_SOURCE})` : "MISSING"} · Models live: ${liveCount} · History: ${gensCount} gens\n`);
