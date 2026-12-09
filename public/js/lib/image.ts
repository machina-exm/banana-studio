import type { Role } from "../../../shared/contract.ts";

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to decode image: ${url}`));
    img.src = url;
  });
}

/**
 * Downscales non-pixel-locked refs (IDENTITY/PRODUCT/STYLE/LAYOUT) to 2048px long edge.
 * BASE_IMAGE and MASK are NEVER resized (DESIGN_SPEC §3.3).
 */
export async function prepareRefFile(file: File, role: Role): Promise<File> {
  if (role === "BASE_IMAGE" || role === "MASK" || file.type === "image/svg+xml") {
    return file;
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const maxEdge = Math.max(img.naturalWidth, img.naturalHeight);
    if (maxEdge <= 2048) return file;
    const scale = 2048 / maxEdge;
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.92));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, ".webp"), { type: "image/webp" });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Converts an alpha mask buffer to strict pixel-matched white-on-black PNG (alpha > 127 => 255). */
export async function binarizeMaskCanvas(maskBuf: HTMLCanvasElement): Promise<Blob> {
  const w = maskBuf.width;
  const h = maskBuf.height;
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const octx = out.getContext("2d")!;
  const src = maskBuf.getContext("2d")!.getImageData(0, 0, w, h);
  const dst = octx.createImageData(w, h);
  const s = src.data;
  const d = dst.data;
  for (let i = 0; i < s.length; i += 4) {
    const v = s[i + 3]! > 127 ? 255 : 0;
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 255;
  }
  octx.putImageData(dst, 0, 0);
  const blob = await new Promise<Blob | null>((r) => out.toBlob(r, "image/png"));
  if (!blob) throw new Error("Failed to encode binary mask PNG");
  return blob;
}

export interface AnnoShape {
  n: number;
  kind: "box" | "arrow";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Flattens base image + numbered #FF2D2D red-box/arrow annotations into a PNG Blob. */
export async function flattenAnnotations(baseUrl: string, shapes: AnnoShape[]): Promise<Blob> {
  const img = await loadImage(baseUrl);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0, w, h);

  const stroke = Math.max(3, Math.round(Math.max(w, h) * 0.004));
  const tagSize = Math.max(24, Math.round(Math.max(w, h) * 0.024));

  ctx.strokeStyle = "#FF2D2D";
  ctx.fillStyle = "#FF2D2D";
  ctx.lineWidth = stroke;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const s of shapes) {
    if (s.kind === "box") {
      const x = Math.min(s.x1, s.x2);
      const y = Math.min(s.y1, s.y2);
      const rw = Math.abs(s.x2 - s.x1);
      const rh = Math.abs(s.y2 - s.y1);
      ctx.strokeRect(x, y, rw, rh);
      ctx.fillRect(x, Math.max(0, y - tagSize), tagSize, tagSize);
      ctx.fillStyle = "#FFFFFF";
      ctx.font = `700 ${Math.round(tagSize * 0.62)}px "JetBrains Mono", monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(s.n), x + tagSize / 2, Math.max(0, y - tagSize) + tagSize / 2);
      ctx.fillStyle = "#FF2D2D";
    } else {
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();
      const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
      const head = stroke * 4.5;
      ctx.beginPath();
      ctx.moveTo(s.x2, s.y2);
      ctx.lineTo(s.x2 - head * Math.cos(angle - Math.PI / 6), s.y2 - head * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(s.x2 - head * Math.cos(angle + Math.PI / 6), s.y2 - head * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(s.x1 - tagSize / 2, s.y1 - tagSize / 2, tagSize, tagSize);
      ctx.fillStyle = "#FFFFFF";
      ctx.font = `700 ${Math.round(tagSize * 0.62)}px "JetBrains Mono", monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(s.n), s.x1, s.y1);
      ctx.fillStyle = "#FF2D2D";
    }
  }

  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
  if (!blob) throw new Error("Failed to flatten annotations");
  return blob;
}

/** Rasterizes a serialized SVG string into a PNG data URL at given scale (1x or 2x). */
export async function rasterizeSvg(svgText: string, w: number, h: number, scale = 1): Promise<string> {
  const blob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}
