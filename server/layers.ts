/**
 * Server-side SVG sanitizer & layer normalizer (DESIGN_SPEC.md §3.6).
 * Handles all 4 SVG_LAYERING output shapes safely using Bun HTMLRewriter + structural tagging.
 */

const BLOCKED_TAGS = new Set(["script", "foreignobject", "iframe", "object", "embed"]);

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

/** Strips unsafe tags, event handlers, javascript: URLs, and external CSS url() references. */
export function sanitizeSvg(rawSvg: string): string {
  // First pass: remove dangerous element blocks quickly
  let cleaned = rawSvg
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/<(iframe|object|embed)[\s\S]*?(\/>|<\/\1>)/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|xlink:href)\s*=\s*"(?!#|data:image\/(?:png|jpeg|webp))[^"]*"/gi, "")
    .replace(/(href|xlink:href)\s*=\s*'(?!#|data:image\/(?:png|jpeg|webp))[^']*'/gi, "")
    .replace(/url\(\s*['"]?(?!#)[^)]+\)/gi, "none");

  // Second pass via Bun's native HTMLRewriter for structural attribute hygiene
  try {
    const rewriter = new HTMLRewriter()
      .on("*", {
        element(el) {
          const tag = el.tagName.toLowerCase();
          if (BLOCKED_TAGS.has(tag)) {
            el.remove();
            return;
          }
          if ((tag.startsWith("animate") || tag === "set") && el.getAttribute("attributeName")?.includes("href")) {
            el.remove();
            return;
          }
          for (const [attr, val] of el.attributes) {
            const lower = attr.toLowerCase();
            if (lower.startsWith("on")) {
              el.removeAttribute(attr);
            } else if (lower === "href" || lower === "xlink:href") {
              if (!val.startsWith("#") && !/^data:image\/(png|jpeg|webp)/i.test(val)) {
                el.removeAttribute(attr);
              }
            } else if (lower === "style" && /url\(\s*['"]?(?!#)/i.test(val)) {
              el.setAttribute(attr, val.replace(/url\(\s*['"]?(?!#)[^)]+\)/gi, "none"));
            }
          }
        },
      });
    cleaned = rewriter.transform(cleaned);
  } catch {
    // Fallback to regex-cleaned string if HTMLRewriter encounters XML quirks
  }

  return cleaned.trim();
}

export function extractViewBox(svg: string): { w: number; h: number; viewBox: string } {
  const vb = svg.match(/viewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
  if (vb) {
    const w = Math.max(1, Math.round(Number(vb[1])));
    const h = Math.max(1, Math.round(Number(vb[2])));
    return { w, h, viewBox: `0 0 ${w} ${h}` };
  }
  const wm = svg.match(/\bwidth\s*=\s*["']([\d.]+)/i);
  const hm = svg.match(/\bheight\s*=\s*["']([\d.]+)/i);
  const w = Math.max(1, Math.round(Number(wm?.[1] ?? 1024)));
  const h = Math.max(1, Math.round(Number(hm?.[1] ?? 1024)));
  return { w, h, viewBox: `0 0 ${w} ${h}` };
}

/**
 * Tags direct visual children of <svg> with stable id + data-bs-layer attributes
 * so the Layers panel and Figma import both see clean named layers.
 */
export function normalizeSingleSvg(rawSvg: string): { svg: string; w: number; h: number } {
  const clean = sanitizeSvg(rawSvg);
  const { w, h, viewBox } = extractViewBox(clean);
  const openMatch = clean.match(/<svg\b[^>]*>/i);
  const closeIdx = clean.lastIndexOf("</svg>");
  if (!openMatch || closeIdx === -1) {
    return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${w}" height="${h}">${clean}</svg>`, w, h };
  }

  let openTag = openMatch[0];
  if (!/xmlns=/i.test(openTag)) openTag = openTag.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
  if (!/viewBox=/i.test(openTag)) openTag = openTag.replace("<svg", `<svg viewBox="${viewBox}"`);

  const inner = clean.slice(openMatch.index! + openMatch[0].length, closeIdx);

  // Walk top-level child tags (depth 0) and attach data-bs-layer + stable id
  const skipTags = new Set(["defs", "style", "title", "desc", "metadata"]);
  const usedIds = new Set<string>();
  let out = "";
  let i = 0;
  let depth = 0;
  let layerIdx = 0;

  while (i < inner.length) {
    if (inner[i] === "<") {
      if (inner.startsWith("<!--", i)) {
        const end = inner.indexOf("-->", i + 4);
        const stop = end === -1 ? inner.length : end + 3;
        out += inner.slice(i, stop);
        i = stop;
        continue;
      }
      const tagEnd = inner.indexOf(">", i);
      if (tagEnd === -1) {
        out += inner.slice(i);
        break;
      }
      const rawTag = inner.slice(i, tagEnd + 1);
      const isClose = rawTag.startsWith("</");
      const isSelfClose = rawTag.endsWith("/>");
      const nameMatch = rawTag.match(/^<\/?\s*([a-zA-Z0-9:_-]+)/);
      const tagName = (nameMatch?.[1] ?? "").toLowerCase();

      if (isClose) {
        depth = Math.max(0, depth - 1);
        out += rawTag;
      } else {
        if (depth === 0 && tagName && !skipTags.has(tagName) && !rawTag.startsWith("<?")) {
          layerIdx++;
          const idMatch = rawTag.match(/\bid\s*=\s*["']([^"']+)["']/i);
          const labelMatch = rawTag.match(/(?:inkscape:label|data-name)\s*=\s*["']([^"']+)["']/i);
          let baseId = slugify(idMatch?.[1] ?? labelMatch?.[1] ?? `${tagName}-${String(layerIdx).padStart(2, "0")}`);
          if (!baseId) baseId = `layer-${String(layerIdx).padStart(2, "0")}`;
          let finalId = baseId;
          let suffix = 2;
          while (usedIds.has(finalId)) finalId = `${baseId}-${suffix++}`;
          usedIds.add(finalId);

          let mod = rawTag;
          if (!/\bdata-bs-layer\b/i.test(mod)) {
            mod = mod.replace(/\/?>$/, (m) => ` data-bs-layer="1"${m}`);
          }
          if (!idMatch) {
            mod = mod.replace(/\/?>$/, (m) => ` id="${finalId}"${m}`);
          }
          out += mod;
        } else {
          out += rawTag;
        }
        if (!isSelfClose && !rawTag.startsWith("<?") && !rawTag.startsWith("<!")) {
          depth++;
        }
      }
      i = tagEnd + 1;
    } else {
      const next = inner.indexOf("<", i);
      const stop = next === -1 ? inner.length : next;
      out += inner.slice(i, stop);
      i = stop;
    }
  }

  return { svg: `${openTag}${out}</svg>`, w, h };
}

/** Shape 2: Merge multiple SVG layer documents into one canonical root. */
export function mergeSvgLayers(svgs: string[]): { svg: string; w: number; h: number } {
  let maxW = 1024;
  let maxH = 1024;
  const bodies: string[] = [];

  svgs.forEach((raw, idx) => {
    const clean = sanitizeSvg(raw);
    const { w, h } = extractViewBox(clean);
    if (w > maxW) maxW = w;
    if (h > maxH) maxH = h;
    const openMatch = clean.match(/<svg\b[^>]*>/i);
    const closeIdx = clean.lastIndexOf("</svg>");
    const inner =
      openMatch && closeIdx !== -1
        ? clean.slice(openMatch.index! + openMatch[0].length, closeIdx)
        : clean;
    const num = String(idx + 1).padStart(2, "0");
    bodies.push(`<g id="layer-${num}" data-bs-layer="1">${inner}</g>`);
  });

  const merged = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${maxW} ${maxH}" width="${maxW}" height="${maxH}">\n${bodies.join("\n")}\n</svg>`;
  return { svg: merged, w: maxW, h: maxH };
}

/** Shape 3: Stack multiple alpha PNGs as editable SVG <image> layers. */
export function buildRasterStackSvg(
  layers: Array<{ url: string; w: number; h: number; id?: string }>
): { svg: string; w: number; h: number } {
  const w = Math.max(...layers.map((l) => l.w), 1024);
  const h = Math.max(...layers.map((l) => l.h), 1024);
  const nodes = layers.map((l, idx) => {
    const id = l.id ?? `layer-${String(idx + 1).padStart(2, "0")}`;
    return `  <image id="${id}" data-bs-layer="1" href="${l.url}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet"/>`;
  });
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">\n${nodes.join("\n")}\n</svg>`,
    w,
    h,
  };
}
