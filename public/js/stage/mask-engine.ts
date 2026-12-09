import { binarizeMaskCanvas, flattenAnnotations, type AnnoShape } from "../lib/image.ts";

interface StrokeCmd {
  tool: "brush" | "eraser";
  size: number;
  points: Array<{ x: number; y: number }>;
}

export class MaskAnnotateEngine {
  private maskBuf: HTMLCanvasElement;
  private displayCanvas: HTMLCanvasElement | null = null;
  private annoSvg: SVGSVGElement | null = null;
  private strokes: StrokeCmd[] = [];
  private redoStrokes: StrokeCmd[] = [];
  private inverted = false;
  shapes: AnnoShape[] = [];
  private w = 1024;
  private h = 1024;
  private maskView: "overlay" | "binary" = "overlay";
  private onChange?: () => void;

  constructor(onChange?: () => void) {
    this.onChange = onChange;
    this.maskBuf = document.createElement("canvas");
  }

  attach(displayCanvas: HTMLCanvasElement, annoSvg: SVGSVGElement, w: number, h: number): void {
    this.displayCanvas = displayCanvas;
    this.annoSvg = annoSvg;
    if (this.w !== w || this.h !== h) {
      this.w = w;
      this.h = h;
      this.maskBuf.width = w;
      this.maskBuf.height = h;
      this.strokes = [];
      this.redoStrokes = [];
      this.inverted = false;
      this.shapes = [];
    }
    displayCanvas.width = w;
    displayCanvas.height = h;
    annoSvg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    this.replayMask();
    this.renderAnnotations();
  }

  setMaskView(v: "overlay" | "binary"): void {
    this.maskView = v;
    if (this.displayCanvas) {
      this.displayCanvas.setAttribute("data-mask-view", v);
    }
    this.compositeDisplay();
  }

  beginStroke(tool: "brush" | "eraser", size: number, pt: { x: number; y: number }): void {
    this.redoStrokes = [];
    this.strokes.push({ tool, size, points: [pt] });
    if (this.strokes.length > 60) this.strokes.shift();
    this.drawStrokeSegment(this.strokes[this.strokes.length - 1]!, pt, pt);
    this.compositeDisplay();
  }

  extendStroke(pt: { x: number; y: number }): void {
    const cur = this.strokes[this.strokes.length - 1];
    if (!cur) return;
    const prev = cur.points[cur.points.length - 1]!;
    cur.points.push(pt);
    this.drawStrokeSegment(cur, prev, pt);
    this.compositeDisplay();
  }

  endStroke(): void {
    this.onChange?.();
  }

  undo(): boolean {
    const popped = this.strokes.pop();
    if (!popped) return false;
    this.redoStrokes.push(popped);
    this.replayMask();
    this.onChange?.();
    return true;
  }

  redo(): boolean {
    const next = this.redoStrokes.pop();
    if (!next) return false;
    this.strokes.push(next);
    this.replayMask();
    this.onChange?.();
    return true;
  }

  invert(): void {
    this.inverted = !this.inverted;
    this.replayMask();
    this.onChange?.();
  }

  clearMask(): void {
    this.strokes = [];
    this.redoStrokes = [];
    this.inverted = false;
    this.replayMask();
    this.onChange?.();
  }

  getCoveragePct(): number {
    const ctx = this.maskBuf.getContext("2d");
    if (!ctx || !this.w || !this.h) return 0;
    const step = Math.max(1, Math.floor(Math.max(this.w, this.h) / 256));
    const img = ctx.getImageData(0, 0, this.w, this.h).data;
    let total = 0;
    let painted = 0;
    for (let y = 0; y < this.h; y += step) {
      for (let x = 0; x < this.w; x += step) {
        total++;
        if (img[(y * this.w + x) * 4 + 3]! > 127) painted++;
      }
    }
    return total ? (painted / total) * 100 : 0;
  }

  async exportBinaryMask(): Promise<Blob> {
    return binarizeMaskCanvas(this.maskBuf);
  }

  // ── Red-box & arrow annotations ───────────────────────────────────────────
  addShape(kind: "box" | "arrow", x1: number, y1: number, x2: number, y2: number): AnnoShape {
    const s: AnnoShape = { n: this.shapes.length + 1, kind, x1, y1, x2, y2 };
    this.shapes.push(s);
    this.renderAnnotations();
    this.onChange?.();
    return s;
  }

  updateLastShape(x2: number, y2: number): void {
    const last = this.shapes[this.shapes.length - 1];
    if (!last) return;
    last.x2 = x2;
    last.y2 = y2;
    this.renderAnnotations();
  }

  removeShape(n: number): void {
    this.shapes = this.shapes.filter((s) => s.n !== n).map((s, idx) => ({ ...s, n: idx + 1 }));
    this.renderAnnotations();
    this.onChange?.();
  }

  clearShapes(): void {
    this.shapes = [];
    this.renderAnnotations();
    this.onChange?.();
  }

  async exportAnnotated(baseUrl: string): Promise<Blob> {
    return flattenAnnotations(baseUrl, this.shapes);
  }

  renderAnnotations(): void {
    if (!this.annoSvg) return;
    const ns = "http://www.w3.org/2000/svg";
    this.annoSvg.replaceChildren();
    const tagSize = Math.max(20, Math.round(Math.max(this.w, this.h) * 0.022));

    for (const s of this.shapes) {
      if (s.kind === "box") {
        const x = Math.min(s.x1, s.x2);
        const y = Math.min(s.y1, s.y2);
        const rw = Math.max(2, Math.abs(s.x2 - s.x1));
        const rh = Math.max(2, Math.abs(s.y2 - s.y1));
        const rect = document.createElementNS(ns, "rect");
        rect.setAttribute("class", "anno__box");
        rect.setAttribute("x", String(x));
        rect.setAttribute("y", String(y));
        rect.setAttribute("width", String(rw));
        rect.setAttribute("height", String(rh));
        this.annoSvg.appendChild(rect);
        this.appendTag(ns, x, Math.max(0, y - tagSize), tagSize, String(s.n));
      } else {
        const line = document.createElementNS(ns, "line");
        line.setAttribute("class", "anno__arrow");
        line.setAttribute("x1", String(s.x1));
        line.setAttribute("y1", String(s.y1));
        line.setAttribute("x2", String(s.x2));
        line.setAttribute("y2", String(s.y2));
        this.annoSvg.appendChild(line);
        const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
        const head = Math.max(14, Math.round(Math.max(this.w, this.h) * 0.018));
        const p1x = s.x2 - head * Math.cos(angle - Math.PI / 6);
        const p1y = s.y2 - head * Math.sin(angle - Math.PI / 6);
        const p2x = s.x2 - head * Math.cos(angle + Math.PI / 6);
        const p2y = s.y2 - head * Math.sin(angle + Math.PI / 6);
        const poly = document.createElementNS(ns, "polygon");
        poly.setAttribute("points", `${s.x2},${s.y2} ${p1x},${p1y} ${p2x},${p2y}`);
        poly.setAttribute("fill", "#FF2D2D");
        this.annoSvg.appendChild(poly);
        this.appendTag(ns, s.x1 - tagSize / 2, s.y1 - tagSize / 2, tagSize, String(s.n));
      }
    }
  }

  private appendTag(ns: string, x: number, y: number, size: number, label: string): void {
    const bg = document.createElementNS(ns, "rect");
    bg.setAttribute("x", String(x));
    bg.setAttribute("y", String(y));
    bg.setAttribute("width", String(size));
    bg.setAttribute("height", String(size));
    bg.setAttribute("rx", "4");
    bg.setAttribute("fill", "#FF2D2D");
    const txt = document.createElementNS(ns, "text");
    txt.setAttribute("class", "anno__label");
    txt.setAttribute("x", String(x + size / 2));
    txt.setAttribute("y", String(y + size * 0.72));
    txt.setAttribute("text-anchor", "middle");
    txt.setAttribute("font-size", String(Math.round(size * 0.65)));
    txt.setAttribute("fill", "#FFFFFF");
    txt.textContent = label;
    this.annoSvg!.appendChild(bg);
    this.annoSvg!.appendChild(txt);
  }

  private drawStrokeSegment(s: StrokeCmd, a: { x: number; y: number }, b: { x: number; y: number }): void {
    const ctx = this.maskBuf.getContext("2d")!;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = s.size;
    ctx.globalCompositeOperation = s.tool === "eraser" ? "destination-out" : "source-over";
    ctx.strokeStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
  }

  private replayMask(): void {
    const ctx = this.maskBuf.getContext("2d")!;
    ctx.clearRect(0, 0, this.w, this.h);
    if (this.inverted) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, this.w, this.h);
    }
    for (const s of this.strokes) {
      for (let i = 0; i < s.points.length; i++) {
        const prev = s.points[Math.max(0, i - 1)]!;
        const cur = s.points[i]!;
        this.drawStrokeSegment(s, prev, cur);
      }
    }
    this.compositeDisplay();
  }

  private compositeDisplay(): void {
    if (!this.displayCanvas) return;
    const ctx = this.displayCanvas.getContext("2d")!;
    ctx.clearRect(0, 0, this.w, this.h);
    if (this.maskView === "binary") {
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, this.w, this.h);
      ctx.drawImage(this.maskBuf, 0, 0);
    } else {
      ctx.drawImage(this.maskBuf, 0, 0);
      ctx.save();
      ctx.globalCompositeOperation = "source-in";
      ctx.fillStyle = "#EFFE4B";
      ctx.fillRect(0, 0, this.w, this.h);
      ctx.restore();
    }
  }
}
