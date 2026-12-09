import { inferFamily, type ModelInfo, type Support } from "../shared/contract.ts";

const BASE_MODELS: ModelInfo[] = [
  {
    id: "gemini-nano-banana-3",
    label: "Nano Banana 3",
    short: "NB 3",
    family: "nb3",
    available: false,
    caps: {
      background: "native",
      svgLayering: "native",
      upscale: "native",
      mask: "native",
      sizes: { "1K": "native", "2K": "native", "4K": "native", "8K": "native", custom: "native" },
      thinking: "native",
      search: "native",
      maxRefs: 14,
    },
    price: {
      inPerM: 1.5,
      outPerM: 30,
      imageOut: { "1K": 0.034, "2K": 0.068, "4K": 0.17, "8K": 0.34 },
    },
  },
  {
    id: "gemini-nano-banana-2.1",
    label: "Nano Banana 2.1",
    short: "NB 2.1",
    family: "nb21",
    available: true,
    caps: {
      background: "try",
      svgLayering: "try",
      upscale: "try",
      mask: "try",
      sizes: { "1K": "native", "2K": "native", "4K": "native", "8K": "try", custom: "try" },
      thinking: "native",
      search: "native",
      maxRefs: 14,
    },
    price: {
      inPerM: 1.5,
      outPerM: 30,
      imageOut: { "1K": 0.0336, "2K": 0.0504, "4K": 0.113 },
    },
  },
  {
    id: "gemini-3-pro-image",
    label: "Nano Banana Pro",
    short: "Pro",
    family: "pro",
    available: true,
    caps: {
      background: "try",
      svgLayering: "try",
      upscale: "try",
      mask: "try",
      sizes: { "1K": "native", "2K": "native", "4K": "native", "8K": "try", custom: "try" },
      thinking: "native",
      search: "native",
      maxRefs: 14,
    },
    price: {
      inPerM: 2.0,
      outPerM: 120,
      imageOut: { "1K": 0.134, "2K": 0.134, "4K": 0.24 },
    },
  },
  {
    id: "gemini-3.1-flash-image",
    label: "Nano Banana 2",
    short: "NB 2",
    family: "flash",
    available: true,
    caps: {
      background: "try",
      svgLayering: "try",
      upscale: "try",
      mask: "try",
      sizes: { "1K": "native", "2K": "native", "4K": "native", "8K": "try", custom: "try" },
      thinking: "native",
      search: "native",
      maxRefs: 14,
    },
    price: {
      inPerM: 0.5,
      outPerM: 60,
      imageOut: { "1K": 0.067, "2K": 0.101, "4K": 0.151 },
    },
  },
];

let registry: ModelInfo[] = structuredClone(BASE_MODELS);
let probedAt = 0;

export function getModels(): ModelInfo[] {
  return registry;
}

export function getModelInfo(id: string): ModelInfo {
  const found = registry.find((m) => m.id === id);
  if (found) return found;
  const family = inferFamily(id);
  return {
    id,
    label: id,
    short: family === "nb3" ? "NB 3" : family === "nb21" ? "NB 2.1" : "Custom",
    family,
    available: true,
    caps: {
      background: "try",
      svgLayering: "try",
      upscale: "try",
      mask: "try",
      sizes: { "1K": "try", "2K": "try", "4K": "try", "8K": "try", custom: "try" },
      thinking: "try",
      search: "try",
      maxRefs: 14,
    },
    price: {
      inPerM: 1.5,
      outPerM: 30,
      imageOut: { "1K": 0.034, "2K": 0.068, "4K": 0.17, "8K": 0.34 },
    },
  };
}

export function downgradeCapability(
  modelId: string,
  cap: "background" | "svgLayering" | "upscale" | "mask" | "8K" | "custom"
): void {
  const m = registry.find((x) => x.id === modelId);
  if (!m) return;
  if (cap === "8K" || cap === "custom") {
    m.caps.sizes[cap] = "no";
  } else {
    m.caps[cap] = "no";
  }
}

export function estimateCostUsd(modelId: string, imageSize?: string): number | null {
  const m = getModelInfo(modelId);
  if (!m.price?.imageOut) return null;
  const key = imageSize && imageSize in m.price.imageOut ? imageSize : "2K";
  return m.price.imageOut[key] ?? null;
}

export async function probeAvailableModels(apiKey?: string): Promise<ModelInfo[]> {
  if (!apiKey) return registry;
  if (Date.now() - probedAt < 60_000 && probedAt > 0) return registry;
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=200`
    );
    if (!res.ok) return registry;
    const data = (await res.json()) as { models?: Array<{ name: string; displayName?: string }> };
    const liveIds = new Set((data.models ?? []).map((m) => m.name.replace(/^models\//, "")));
    for (const m of registry) {
      m.available = liveIds.has(m.id);
    }
    // Auto-discover any newly launched nano-banana-3 / gempix-3 / neon-banana model ID on the key!
    for (const live of data.models ?? []) {
      const id = live.name.replace(/^models\//, "");
      if (/(banana-3|neon-banana|gempix-3)/i.test(id) && !registry.some((r) => r.id === id)) {
        const nb3Template = structuredClone(BASE_MODELS[0]!);
        nb3Template.id = id;
        nb3Template.label = live.displayName ?? "Nano Banana 3";
        nb3Template.available = true;
        registry.unshift(nb3Template);
      }
    }
    probedAt = Date.now();
  } catch {
    // Keep default registry if offline
  }
  return registry;
}

export function supportForSize(m: ModelInfo, size?: string): Support {
  if (!size) return "native";
  if (size === "1K" || size === "2K" || size === "4K" || size === "8K") return m.caps.sizes[size];
  return m.caps.sizes.custom;
}
