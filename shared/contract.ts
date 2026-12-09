export const ASPECTS = ["1:1", "16:9", "9:16", "4:5", "4:3", "3:4", "3:2", "21:9", "4:1", "1:4"] as const;
export const SIZES = ["1K", "2K", "4K", "8K"] as const;
export const BACKGROUNDS = ["AUTO", "TRANSPARENT", "OPAQUE"] as const;
export const TASKS = ["DEFAULT", "SVG_LAYERING", "UPSCALE"] as const;
export const THINKING = ["MINIMAL", "MEDIUM", "HIGH"] as const;
export const ROLES = ["IDENTITY", "PRODUCT", "STYLE", "BASE_IMAGE", "MASK", "LAYOUT"] as const;
export const MAX_REFS = 14;
export const MAX_TURNS = 6;
export const SIZE_RE = /^(\d{2,4})x(\d{2,4})$/;

export type Aspect = (typeof ASPECTS)[number];
export type ImageSize = (typeof SIZES)[number] | `${number}x${number}`;
export type BackgroundMode = (typeof BACKGROUNDS)[number];
export type TaskMode = (typeof TASKS)[number];
export type ThinkingLevel = (typeof THINKING)[number];
export type Role = (typeof ROLES)[number];
export type Intent = "generate" | "mask-edit" | "annotate-edit" | "upscale";
export type Support = "native" | "try" | "no";
export type ModelFamily = "nb3" | "nb21" | "pro" | "flash" | "custom";

export interface GenConfig {
  aspectRatio?: Aspect;
  imageSize?: ImageSize;
  background?: BackgroundMode;
  task?: TaskMode;
  thinkingLevel?: ThinkingLevel;
  googleSearch?: boolean;
}

export interface RefInput {
  refId: string;
  role: Role;
  note?: string;
}

export interface RefRecord {
  refId: string;
  url: string;
  w: number;
  h: number;
  mime: string;
  bytes: number;
  name?: string;
}

export interface GenerateRequest {
  clientJobId: string;
  model: string;
  intent: Intent;
  prompt: string;
  config: GenConfig;
  refs: RefInput[];
  annotation?: { annotatedRefId: string; callouts: Array<{ n: number; kind: "box" | "arrow" }> };
  parentId?: string;
  presetId?: string;
  raceId?: string;
}

export interface Output {
  kind: "raster" | "svg";
  url: string;
  mime: string;
  w: number;
  h: number;
  bytes: number;
}

export interface Generation {
  id: string;
  createdAt: string;
  source: "model" | "local-edit";
  model: string;
  family: ModelFamily;
  intent: Intent;
  prompt: string;
  presetId?: string;
  requested: GenConfig;
  applied: GenConfig;
  warnings: Array<{ code: string; message: string }>;
  refs: Array<RefInput & { url: string }>;
  chainId: string;
  parentId?: string;
  turn: number;
  reanchored?: boolean;
  raceId?: string;
  outputs: Output[];
  layerMode: "vector" | "raster-stack" | "raster" | null;
  text?: string;
  thoughts?: string[];
  grounding?: Array<{ title: string; uri: string }>;
  usage?: { promptTokens: number; outputTokens: number; thoughtsTokens?: number; totalTokens: number };
  timing: { ttfbMs: number; totalMs: number };
  costUsd: number | null;
  hasSignature: boolean;
  status: "ok" | "error" | "blocked";
  error?: { code: string; message: string; retryable: boolean };
}

export interface ModelInfo {
  id: string;
  label: string;
  short: string;
  family: ModelFamily;
  available: boolean;
  caps: {
    background: Support;
    svgLayering: Support;
    upscale: Support;
    mask: Support;
    sizes: Record<"1K" | "2K" | "4K" | "8K" | "custom", Support>;
    thinking: Support;
    search: Support;
    maxRefs: number;
  };
  price?: { inPerM: number; outPerM: number; imageOut?: Record<string, number> } | null;
}

export interface PresetDef {
  id: string;
  n: string;
  option?: string;
  groupName?: string;
  recommendedModel?: string;
  name: string;
  desc: string;
  config: GenConfig;
  slots: Role[];
  scaffold: string;
  mode?: "inspect" | "mask" | "layers" | "compare";
  backdrop?: "checker" | "obsidian" | "white" | "gray";
  stagedRefs?: Array<{ refId: string; url: string; role: Role; w: number; h: number; note?: string }>;
}

export function inferFamily(modelId: string): ModelFamily {
  const m = modelId.toLowerCase();
  if (m.includes("banana-3") || m.includes("nb3") || m.includes("neon-banana")) return "nb3";
  if (m.includes("2.1") || m.includes("2_1")) return "nb21";
  if (m.includes("pro")) return "pro";
  if (m.includes("flash") || m.includes("banana-2")) return "flash";
  return "custom";
}
