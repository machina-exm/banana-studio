import { rasterizeSvg } from "../lib/image.ts";

export interface LayerItem {
  id: string;
  tag: string;
  hidden: boolean;
  locked: boolean;
  solo: boolean;
  el: SVGElement;
}

interface Cmd {
  do(): void;
  undo(): void;
}

function sanitizeClientSvg(doc: Document): void {
  const bad = doc.querySelectorAll("script, foreignObject, iframe, object, embed");
  bad.forEach((n) => n.remove());
  doc.querySelectorAll("*").forEach((el) => {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on")) el.removeAttribute(attr.name);
      if ((name === "href" || name === "xlink:href") && !attr.value.startsWith("#") && !/^data:image\/|^\/outputs\//.test(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
  });
}

export class SvgLayersEngine {
  svgRoot: SVGSVGElement | null = null;
  selOverlay: SVGSVGElement | null = null;
  selectedId: string | null = null;
  viewBoxW = 1024;
  viewBoxH = 1024;
  private undoStack: Cmd[] = [];
  private redoStack: Cmd[] = [];
  private onChange?: () => void;

  constructor(onChange?: () => void) {
    this.onChange = onChange;
  }

  mountSvgString(hostWrap: HTMLElement, selOverlay: SVGSVGElement, svgText: string): void {
    const parser = new DOMParser();
    const parsed = parser.parseFromString(svgText, "image/svg+xml");
    sanitizeClientSvg(parsed);
    const root = parsed.documentElement as unknown as SVGSVGElement;
    if (!root || root.tagName.toLowerCase() !== "svg") return;

    const vb = (root.getAttribute("viewBox") ?? "0 0 1024 1024").trim().split(/\s+/).map(Number);
    this.viewBoxW = vb[2] || Number(root.getAttribute("width")) || 1024;
    this.viewBoxH = vb[3] || Number(root.getAttribute("height")) || 1024;
    root.setAttribute("class", "svg-host");
    root.setAttribute("width", String(this.viewBoxW));
    root.setAttribute("height", String(this.viewBoxH));

    // Ensure every direct visual child has data-bs-layer and id
    const skip = new Set(["defs", "style", "title", "desc", "metadata"]);
    let idx = 1;
    for (const child of [...root.children]) {
      if (skip.has(child.tagName.toLowerCase())) continue;
      if (!child.hasAttribute("data-bs-layer")) child.setAttribute("data-bs-layer", "1");
      if (!child.id) child.id = `${child.tagName.toLowerCase()}-${String(idx++).padStart(2, "0")}`;
    }

    const adopted = document.importNode(root, true) as unknown as SVGSVGElement;
    hostWrap.querySelector("svg.svg-host")?.remove();
    hostWrap.appendChild(adopted);
    this.svgRoot = adopted;
    this.selOverlay = selOverlay;
    this.selOverlay.setAttribute("viewBox", `0 0 ${this.viewBoxW} ${this.viewBoxH}`);
    this.selectedId = null;
    this.undoStack = [];
    this.redoStack = [];
    this.drawSelection();
    this.onChange?.();
  }

  /** Wraps a raster output as a locked base layer so viewers can still add/edit text & export layered SVG. */
  mountRasterOverlay(hostWrap: HTMLElement, selOverlay: SVGSVGElement, rasterUrl: string, w: number, h: number): void {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
      <image id="base-raster" data-bs-layer="1" data-bs-locked="1" href="${rasterUrl}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet"/>
    </svg>`;
    this.mountSvgString(hostWrap, selOverlay, svg);
  }

  getLayers(): LayerItem[] {
    if (!this.svgRoot) return [];
    const nodes = [...this.svgRoot.children].filter((c) => c.hasAttribute("data-bs-layer")) as SVGElement[];
    return nodes.reverse().map((el) => ({
      id: el.id || el.tagName,
      tag: el.tagName.toLowerCase(),
      hidden: el.hasAttribute("data-bs-hidden"),
      locked: el.hasAttribute("data-bs-locked"),
      solo: el.hasAttribute("data-bs-solo"),
      el,
    }));
  }

  getSelected(): SVGElement | null {
    if (!this.svgRoot || !this.selectedId) return null;
    return this.svgRoot.querySelector(`#${CSS.escape(this.selectedId)}`);
  }

  select(id: string | null): void {
    this.selectedId = id;
    this.drawSelection();
    this.onChange?.();
  }

  exec(cmd: Cmd): void {
    cmd.do();
    this.undoStack.push(cmd);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.drawSelection();
    this.onChange?.();
  }

  undo(): boolean {
    const c = this.undoStack.pop();
    if (!c) return false;
    c.undo();
    this.redoStack.push(c);
    this.drawSelection();
    this.onChange?.();
    return true;
  }

  redo(): boolean {
    const c = this.redoStack.pop();
    if (!c) return false;
    c.do();
    this.undoStack.push(c);
    this.drawSelection();
    this.onChange?.();
    return true;
  }

  toggleHidden(id: string): void {
    const el = this.svgRoot?.querySelector(`#${CSS.escape(id)}`) as SVGElement | null;
    if (!el) return;
    const wasHidden = el.hasAttribute("data-bs-hidden");
    this.exec({
      do: () => (wasHidden ? el.removeAttribute("data-bs-hidden") : el.setAttribute("data-bs-hidden", "1")),
      undo: () => (wasHidden ? el.setAttribute("data-bs-hidden", "1") : el.removeAttribute("data-bs-hidden")),
    });
  }

  toggleSolo(id: string): void {
    if (!this.svgRoot) return;
    const el = this.svgRoot.querySelector(`#${CSS.escape(id)}`) as SVGElement | null;
    if (!el) return;
    const wasSolo = el.hasAttribute("data-bs-solo");
    const root = this.svgRoot;
    this.exec({
      do: () => {
        root.querySelectorAll("[data-bs-solo]").forEach((n) => n.removeAttribute("data-bs-solo"));
        if (wasSolo) {
          root.removeAttribute("data-solo");
        } else {
          root.setAttribute("data-solo", "1");
          el.setAttribute("data-bs-solo", "1");
        }
      },
      undo: () => {
        root.querySelectorAll("[data-bs-solo]").forEach((n) => n.removeAttribute("data-bs-solo"));
        if (wasSolo) {
          root.setAttribute("data-solo", "1");
          el.setAttribute("data-bs-solo", "1");
        } else {
          root.removeAttribute("data-solo");
        }
      },
    });
  }

  setAttr(id: string, attr: string, value: string): void {
    const el = this.svgRoot?.querySelector(`#${CSS.escape(id)}`) as SVGElement | null;
    if (!el) return;
    const prev = el.getAttribute(attr);
    this.exec({
      do: () => (value ? el.setAttribute(attr, value) : el.removeAttribute(attr)),
      undo: () => (prev !== null ? el.setAttribute(attr, prev) : el.removeAttribute(attr)),
    });
  }

  setTextContent(id: string, text: string): void {
    const el = this.svgRoot?.querySelector(`#${CSS.escape(id)}`) as SVGElement | null;
    if (!el) return;
    const prev = el.textContent ?? "";
    this.exec({
      do: () => {
        el.textContent = text;
      },
      undo: () => {
        el.textContent = prev;
      },
    });
  }

  moveBy(id: string, dx: number, dy: number, prevTransform: string | null): void {
    const el = this.svgRoot?.querySelector(`#${CSS.escape(id)}`) as SVGElement | null;
    if (!el) return;
    const next = `translate(${dx.toFixed(1)} ${dy.toFixed(1)})${prevTransform ? " " + prevTransform : ""}`;
    this.exec({
      do: () => el.setAttribute("transform", next),
      undo: () => (prevTransform !== null ? el.setAttribute("transform", prevTransform) : el.removeAttribute("transform")),
    });
  }

  moveZ(id: string, dir: "up" | "down"): void {
    if (!this.svgRoot) return;
    const el = this.svgRoot.querySelector(`#${CSS.escape(id)}`) as SVGElement | null;
    if (!el) return;
    const parent = el.parentElement!;
    const prevNext = el.nextElementSibling;
    const target = dir === "up" ? el.nextElementSibling?.nextElementSibling ?? null : el.previousElementSibling;
    if (dir === "up" && !el.nextElementSibling) return;
    if (dir === "down" && !el.previousElementSibling) return;
    this.exec({
      do: () => parent.insertBefore(el, target),
      undo: () => parent.insertBefore(el, prevNext),
    });
  }

  addTextLayer(x: number, y: number, text = "NANO 3"): string {
    if (!this.svgRoot) return "";
    const ns = "http://www.w3.org/2000/svg";
    const id = `text-${Date.now().toString(36).slice(-4)}`;
    const el = document.createElementNS(ns, "text");
    el.setAttribute("id", id);
    el.setAttribute("data-bs-layer", "1");
    el.setAttribute("x", String(Math.round(x)));
    el.setAttribute("y", String(Math.round(y)));
    el.setAttribute("fill", "#EFFE4B");
    el.setAttribute("font-family", "Space Grotesk, sans-serif");
    el.setAttribute("font-size", String(Math.max(48, Math.round(this.viewBoxW * 0.06))));
    el.setAttribute("font-weight", "700");
    el.textContent = text;
    const root = this.svgRoot;
    this.exec({
      do: () => {
        root.appendChild(el);
        this.selectedId = id;
      },
      undo: () => {
        el.remove();
        if (this.selectedId === id) this.selectedId = null;
      },
    });
    return id;
  }

  deleteSelected(): void {
    const el = this.getSelected();
    if (!el || el.hasAttribute("data-bs-locked")) return;
    const parent = el.parentElement!;
    const next = el.nextElementSibling;
    const id = el.id;
    this.exec({
      do: () => {
        el.remove();
        this.selectedId = null;
      },
      undo: () => {
        parent.insertBefore(el, next);
        this.selectedId = id;
      },
    });
  }

  drawSelection(): void {
    if (!this.selOverlay) return;
    this.selOverlay.replaceChildren();
    const el = this.getSelected();
    if (!el || !("getBBox" in el)) return;
    try {
      const box = (el as SVGGraphicsElement).getBBox();
      const ns = "http://www.w3.org/2000/svg";
      const g = document.createElementNS(ns, "g");
      const tf = el.getAttribute("transform");
      if (tf) g.setAttribute("transform", tf);
      const r = document.createElementNS(ns, "rect");
      r.setAttribute("class", "sel__box");
      r.setAttribute("x", String(box.x));
      r.setAttribute("y", String(box.y));
      r.setAttribute("width", String(box.width));
      r.setAttribute("height", String(box.height));
      g.appendChild(r);
      const corners = [
        [box.x, box.y],
        [box.x + box.width, box.y],
        [box.x, box.y + box.height],
        [box.x + box.width, box.y + box.height],
      ];
      for (const [cx, cy] of corners) {
        const t = document.createElementNS(ns, "rect");
        t.setAttribute("class", "sel__tick");
        t.setAttribute("x", String(cx - 4));
        t.setAttribute("y", String(cy - 4));
        t.setAttribute("width", "8");
        t.setAttribute("height", "8");
        g.appendChild(t);
      }
      this.selOverlay.appendChild(g);
    } catch {
      // ignore unrendered element bbox errors
    }
  }

  /** Serializes a clean, Figma-ready SVG with data-bs-* stripped and image hrefs inlined as data URIs. */
  async exportCleanSvg(): Promise<string> {
    if (!this.svgRoot) return "";
    const clone = this.svgRoot.cloneNode(true) as SVGSVGElement;
    clone.removeAttribute("class");
    clone.removeAttribute("data-solo");
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", String(this.viewBoxW));
    clone.setAttribute("height", String(this.viewBoxH));

    // Inline <image> URLs as data URIs so Figma/Illustrator opens standalone
    const imgs = [...clone.querySelectorAll("image")];
    for (const img of imgs) {
      const href = img.getAttribute("href");
      if (href && href.startsWith("/")) {
        try {
          const res = await fetch(href);
          const blob = await res.blob();
          const dataUrl = await new Promise<string>((r) => {
            const fr = new FileReader();
            fr.onload = () => r(String(fr.result));
            fr.readAsDataURL(blob);
          });
          img.setAttribute("href", dataUrl);
        } catch {
          // keep relative if fetch fails
        }
      }
    }

    clone.querySelectorAll("[data-bs-hidden]").forEach((n) => n.remove());
    clone.querySelectorAll("*").forEach((el) => {
      el.removeAttribute("data-bs-layer");
      el.removeAttribute("data-bs-solo");
      el.removeAttribute("data-bs-locked");
      el.removeAttribute("data-bs-hidden");
    });
    return new XMLSerializer().serializeToString(clone);
  }

  async exportPng(scale = 1): Promise<string> {
    const svg = await this.exportCleanSvg();
    return rasterizeSvg(svg, this.viewBoxW, this.viewBoxH, scale);
  }
}
