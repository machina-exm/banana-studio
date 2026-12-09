export class ViewportController {
  x = 0;
  y = 0;
  k = 1;
  imgW = 1024;
  imgH = 1024;
  spaceDown = false;
  private raf = 0;
  private plateEl: HTMLElement | null = null;
  private onZoomChange?: (k: number) => void;

  constructor(private stageEl: HTMLElement, onZoomChange?: (k: number) => void) {
    this.onZoomChange = onZoomChange;
    this.bindEvents();
  }

  attachPlate(el: HTMLElement | null, w: number, h: number): void {
    this.plateEl = el;
    this.imgW = Math.max(1, w);
    this.imgH = Math.max(1, h);
    if (el) {
      el.style.width = `${this.imgW}px`;
      el.style.height = `${this.imgH}px`;
      this.fit();
    }
  }

  fit(pad = 72): void {
    const rect = this.stageEl.getBoundingClientRect();
    const availW = Math.max(120, rect.width - pad * 2);
    const availH = Math.max(120, rect.height - pad * 2 - 48);
    this.k = Math.min(availW / this.imgW, availH / this.imgH, 1.5);
    this.x = (rect.width - this.imgW * this.k) / 2;
    this.y = (rect.height - this.imgH * this.k) / 2;
    this.schedule();
  }

  setZoom(targetK: number): void {
    const rect = this.stageEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    this.zoomAt(cx, cy, targetK / this.k);
  }

  zoomAt(clientX: number, clientY: number, factor: number): void {
    const rect = this.stageEl.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const nextK = Math.min(32, Math.max(0.02, this.k * factor));
    const ratio = nextK / this.k;
    this.x = sx - (sx - this.x) * ratio;
    this.y = sy - (sy - this.y) * ratio;
    this.k = nextK;
    this.schedule();
  }

  panBy(dx: number, dy: number): void {
    this.x += dx;
    this.y += dy;
    this.schedule();
  }

  toImage(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.stageEl.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.x) / this.k,
      y: (clientY - rect.top - this.y) / this.k,
    };
  }

  toScreen(imgX: number, imgY: number): { x: number; y: number } {
    return {
      x: this.x + imgX * this.k,
      y: this.y + imgY * this.k,
    };
  }

  schedule(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.stageEl.style.setProperty("--pan-x", `${this.x.toFixed(1)}px`);
      this.stageEl.style.setProperty("--pan-y", `${this.y.toFixed(1)}px`);
      this.stageEl.style.setProperty("--zoom", String(this.k));
      if (this.plateEl) {
        this.plateEl.style.transform = `translate3d(${this.x.toFixed(2)}px, ${this.y.toFixed(2)}px, 0) scale(${this.k})`;
        if (this.k >= 2) this.plateEl.setAttribute("data-pixelated", "");
        else this.plateEl.removeAttribute("data-pixelated");
      }
      this.onZoomChange?.(this.k);
    });
  }

  private bindEvents(): void {
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    window.addEventListener("keydown", (e) => {
      if (e.code === "Space" && !this.isTyping(e.target)) {
        this.spaceDown = true;
        this.stageEl.setAttribute("data-space", "");
      }
    });
    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") {
        this.spaceDown = false;
        this.stageEl.removeAttribute("data-space");
      }
    });

    this.stageEl.addEventListener(
      "wheel",
      (e) => {
        if (!this.plateEl) return;
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          const factor = Math.exp(-e.deltaY * 0.006);
          this.zoomAt(e.clientX, e.clientY, factor);
        } else {
          this.panBy(-e.deltaX, -e.deltaY);
        }
      },
      { passive: false }
    );

    this.stageEl.addEventListener("pointerdown", (e) => {
      const tool = this.stageEl.getAttribute("data-tool");
      const isMove = tool === "move" || e.button === 1 || this.spaceDown;
      if (!isMove) return;
      if ((e.target as HTMLElement).closest(".hud, .wipe, .text-edit")) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      this.stageEl.setAttribute("data-panning", "");
      this.stageEl.setPointerCapture(e.pointerId);
    });

    this.stageEl.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      this.panBy(e.clientX - lastX, e.clientY - lastY);
      lastX = e.clientX;
      lastY = e.clientY;
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      this.stageEl.removeAttribute("data-panning");
    };
    this.stageEl.addEventListener("pointerup", endDrag);
    this.stageEl.addEventListener("pointercancel", endDrag);
  }

  private isTyping(t: EventTarget | null): boolean {
    const el = t as HTMLElement | null;
    return Boolean(el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.isContentEditable));
  }
}
