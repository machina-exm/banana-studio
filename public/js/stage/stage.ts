import type { Generation } from "../../../shared/contract.ts";
import { fmtCost, fmtMs, fmtTimer, h, icon, shortId } from "../lib/dom.ts";
import { loadImage } from "../lib/image.ts";
import type { AppState, Backdrop, RunningJob, Store } from "../state.ts";
import { SvgLayersEngine } from "./layers-engine.ts";
import { MaskAnnotateEngine } from "./mask-engine.ts";
import { ViewportController } from "./viewport.ts";

export interface StageActions {
  applyPreset(id: string): void;
  onMaskChange(): void;
  onLayersChange(): void;
  onCompareWipe(wipe: number): void;
  onRetry(): void;
}

const BACKDROPS: Array<{ id: Backdrop; color: string; tip: string }> = [
  { id: "checker", color: "#1B1B21", tip: "Checker · T" },
  { id: "obsidian", color: "#000000", tip: "Obsidian · T" },
  { id: "white", color: "#FFFFFF", tip: "White · T" },
  { id: "gray", color: "#8A8A8E", tip: "Gray · T" },
];

export class StageController {
  viewport: ViewportController;
  mask: MaskAnnotateEngine;
  layers: SvgLayersEngine;
  private stageEl: HTMLElement;
  private viewportEl: HTMLElement;
  private hudLeft: HTMLElement;
  private hudRight: HTMLElement;
  private dockEl: HTMLElement;
  private loupeEl: HTMLElement;
  private loupeCanvas: HTMLCanvasElement;
  private loupeReadout: HTMLElement;
  private brushCursor: HTMLElement;
  private timerInterval?: ReturnType<typeof setInterval>;
  private cachedLoupeImg: { url: string; canvas: HTMLCanvasElement } | null = null;
  private zoomReadoutEl: HTMLElement | null = null;
  private lastRenderKey = "";
  private overlayRasterGenId: string | null = null;

  constructor(private store: Store, private actions: StageActions) {
    this.stageEl = document.getElementById("stage")!;
    this.viewportEl = document.getElementById("viewport")!;
    this.hudLeft = document.getElementById("hud-left")!;
    this.hudRight = document.getElementById("hud-right")!;
    this.dockEl = document.getElementById("stage-dock")!;
    this.loupeEl = document.getElementById("loupe")!;
    this.loupeCanvas = document.getElementById("loupe-canvas") as HTMLCanvasElement;
    this.loupeReadout = document.getElementById("loupe-readout")!;
    this.brushCursor = document.getElementById("brush-cursor")!;

    this.viewport = new ViewportController(this.stageEl, (k) => {
      if (this.zoomReadoutEl) this.zoomReadoutEl.textContent = `${Math.round(k * 100)}%`;
      this.updateBrushCursorSize();
    });
    this.mask = new MaskAnnotateEngine(() => this.actions.onMaskChange());
    this.layers = new SvgLayersEngine(() => this.actions.onLayersChange());

    this.bindPointerTools();
  }

  enableRasterOverlay(gen: Generation): void {
    this.overlayRasterGenId = gen.id;
    this.lastRenderKey = "";
    this.render(this.store.get());
  }

  hasSvgLoaded(): boolean {
    return Boolean(this.layers.svgRoot);
  }

  render(state: AppState): void {
    const runningJobs = Object.values(state.jobs).filter((j) => j.status === "running");
    const selGen = state.view.selectedId ? state.gens.byId[state.view.selectedId] : undefined;
    const mode = state.view.mode;

    this.stageEl.setAttribute("data-tool", state.view.tool);
    this.renderHud(state, selGen);
    this.renderDock(state);

    // 1. Live A/B Race (2 concurrent running jobs with same raceId)
    if (runningJobs.length >= 2 && runningJobs[0]!.raceId) {
      const key = `race:${runningJobs.map((j) => j.clientJobId).join(",")}`;
      if (this.lastRenderKey !== key) {
        this.lastRenderKey = key;
        this.renderRaceView(runningJobs);
      } else {
        this.updateJobTickers(runningJobs);
      }
      return;
    }

    // 2. Single Running Job
    if (runningJobs.length === 1) {
      const j = runningJobs[0]!;
      const key = `pending:${j.clientJobId}`;
      if (this.lastRenderKey !== key) {
        this.lastRenderKey = key;
        this.renderPendingView(j);
      } else {
        this.updateJobTickers(runningJobs);
      }
      return;
    }

    this.stopTimers();

    // 3. Compare Mode
    if (mode === "compare") {
      const genA = state.view.compare.a ? state.gens.byId[state.view.compare.a] : selGen;
      const genB = state.view.compare.b ? state.gens.byId[state.view.compare.b] : undefined;
      const key = `compare:${genA?.id ?? ""}:${genB?.id ?? ""}:${state.view.compare.view}:${state.view.backdrop}`;
      if (this.lastRenderKey !== key) {
        this.lastRenderKey = key;
        this.renderCompareView(genA, genB, state);
      } else {
        const cmp = this.viewportEl.querySelector(".compare") as HTMLElement | null;
        if (cmp) {
          cmp.style.setProperty("--wipe", `${(state.view.compare.wipe * 100).toFixed(2)}%`);
          cmp.setAttribute("data-view", state.view.compare.view);
        }
      }
      return;
    }

    // 4. Empty State
    if (!selGen) {
      const key = `empty:${state.session.presets.length}`;
      if (this.lastRenderKey !== key) {
        this.lastRenderKey = key;
        this.viewport.attachPlate(null, 1024, 1024);
        this.renderEmptyView(state);
      }
      return;
    }

    // 5. Inspect / Mask / Layers
    const primary = selGen.outputs.find((o) => o.kind === "raster") ?? selGen.outputs[0];
    const svgOut = selGen.outputs.find((o) => o.kind === "svg");
    const overlayOn = this.overlayRasterGenId === selGen.id;
    const key = `${mode}:${selGen.id}:${primary?.url ?? ""}:${svgOut?.url ?? ""}:${overlayOn}`;
    if (this.lastRenderKey !== key) {
      this.lastRenderKey = key;
      this.renderPlateView(selGen, state, overlayOn);
    } else {
      const plate = this.viewportEl.querySelector(".plate") as HTMLElement | null;
      if (plate) plate.setAttribute("data-backdrop", state.view.backdrop);
      if (mode === "mask") this.mask.setMaskView(state.view.maskView);
    }
  }

  private renderEmptyView(state: AppState): void {
    const presets = state.session.presets;
    this.viewportEl.replaceChildren(
      h(
        "div",
        { className: "empty" },
        h("div", { className: "empty__kicker" }, "NANO BANANA 3 · DAY 0 WORKBENCH"),
        h("h1", { className: "empty__title" }, "Ten jobs. ", h("em", null, "One canvas.")),
        h(
          "div",
          { className: "usecases" },
          ...presets.map((p) =>
            h(
              "button",
              {
                className: "usecase",
                type: "button",
                onClick: () => this.actions.applyPreset(p.id),
              },
              h("span", { className: "usecase__num" }, p.n),
              h("span", { className: "usecase__name" }, p.name),
              h("span", { className: "usecase__arrow" }, "→")
            )
          )
        ),
        h(
          "div",
          { className: "empty__hint" },
          h("span", { className: "kbd" }, "/"),
          " prompt · ",
          h("span", { className: "kbd" }, "P"),
          " presets · ",
          h("span", { className: "kbd" }, "⌥"),
          h("span", { className: "kbd" }, "⌘"),
          h("span", { className: "kbd" }, "↵"),
          " A/B race"
        )
      )
    );
  }

  private renderPendingView(job: RunningJob): void {
    this.stopTimers();
    const ar = this.parseAspect(job.aspectRatio);
    const w = Math.round(720 * ar);
    const hPx = 720;
    const plate = h(
      "div",
      { className: "plate plate--pending", style: `width:${w}px;height:${hPx}px` },
      h("div", { className: "scan" })
    );
    const ticker = this.buildTicker(job);
    const wrap = h(
      "div",
      { style: "display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;gap:18px" },
      plate,
      ticker
    );
    this.viewportEl.replaceChildren(wrap);
    this.viewport.attachPlate(null, w, hPx);
    this.startTimerLoop();
  }

  private renderRaceView(jobs: RunningJob[]): void {
    this.stopTimers();
    const race = h(
      "div",
      { className: "race" },
      ...jobs.slice(0, 2).map((j) =>
        h(
          "div",
          { className: "race__side", "data-job": j.clientJobId },
          h("div", { className: "plate plate--pending", style: "width:420px;height:300px" }, h("div", { className: "scan" })),
          this.buildTicker(j)
        )
      )
    );
    this.viewportEl.replaceChildren(race);
    this.viewport.attachPlate(null, 1024, 1024);
    this.startTimerLoop();
  }

  private buildTicker(job: RunningJob): HTMLElement {
    const latestThought = job.thoughts[job.thoughts.length - 1] ?? "Reasoning over composition & references…";
    return h(
      "div",
      { className: "ticker", "data-ticker": job.clientJobId },
      h(
        "div",
        { className: "ticker__row" },
        h("span", { className: "dot", "data-state": "ok" }),
        h("span", { className: "ticker__time", "data-started": String(job.startedAt) }, fmtTimer(Date.now() - job.startedAt)),
        h("span", { className: "caps" }, job.thinkingLevel ?? "HIGH"),
        h("span", { className: "mono" }, job.model)
      ),
      h("div", { className: "ticker__thought" }, latestThought)
    );
  }

  private updateJobTickers(jobs: RunningJob[]): void {
    for (const j of jobs) {
      const el = this.viewportEl.querySelector(`[data-ticker="${j.clientJobId}"]`);
      if (!el) continue;
      const th = el.querySelector(".ticker__thought");
      if (th && j.thoughts.length) th.textContent = j.thoughts[j.thoughts.length - 1]!;
    }
  }

  private startTimerLoop(): void {
    this.timerInterval = setInterval(() => {
      this.viewportEl.querySelectorAll<HTMLElement>(".ticker__time").forEach((el) => {
        const started = Number(el.getAttribute("data-started") || Date.now());
        el.textContent = fmtTimer(Date.now() - started);
      });
    }, 100);
  }

  private stopTimers(): void {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = undefined;
    }
  }

  private renderPlateView(gen: Generation, state: AppState, overlayOn: boolean): void {
    const primary = gen.outputs.find((o) => o.kind === "raster") ?? gen.outputs[0];
    const svgOut = gen.outputs.find((o) => o.kind === "svg");
    if (!primary) return;

    const plate = h("div", { className: "plate", "data-backdrop": state.view.backdrop });
    const mode = state.view.mode;

    if (mode === "layers" && (svgOut || overlayOn)) {
      const selSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      selSvg.setAttribute("class", "sel");
      plate.appendChild(selSvg);
      this.viewportEl.replaceChildren(plate);
      this.viewport.attachPlate(plate, primary.w, primary.h);

      if (svgOut) {
        fetch(svgOut.url)
          .then((r) => r.text())
          .then((svgText) => {
            this.layers.mountSvgString(plate, selSvg, svgText);
            plate.appendChild(selSvg); // keep selection overlay on top
          });
      } else {
        this.layers.mountRasterOverlay(plate, selSvg, primary.url, primary.w, primary.h);
        plate.appendChild(selSvg);
      }
      return;
    }

    const img = h("img", {
      className: "plate__img",
      src: primary.url,
      alt: gen.prompt.slice(0, 80),
      draggable: "false",
    });
    plate.appendChild(img);

    if (mode === "mask") {
      const maskCanvas = h("canvas", { className: "mask-layer", "data-mask-view": state.view.maskView }) as HTMLCanvasElement;
      const annoSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      annoSvg.setAttribute("class", "anno");
      plate.append(maskCanvas, annoSvg);
      this.viewportEl.replaceChildren(plate);
      this.viewport.attachPlate(plate, primary.w, primary.h);
      this.mask.attach(maskCanvas, annoSvg, primary.w, primary.h);
      this.mask.setMaskView(state.view.maskView);
      this.actions.onMaskChange();
      return;
    }

    this.viewportEl.replaceChildren(plate);
    this.viewport.attachPlate(plate, primary.w, primary.h);

    // Preload offscreen canvas for Inspect 200% Loupe pixel readout
    if (mode === "inspect") {
      this.prepareLoupeSource(primary.url);
    }
  }

  private renderCompareView(genA: Generation | undefined, genB: Generation | undefined, state: AppState): void {
    const outA = genA?.outputs.find((o) => o.kind === "raster");
    const outB = genB?.outputs.find((o) => o.kind === "raster");
    if (!outA) {
      this.viewportEl.replaceChildren(
        h("div", { className: "empty" }, h("div", { className: "empty__kicker" }, "Pick two generations from the filmstrip (⌥-click A · ⇧-click B)"))
      );
      this.viewport.attachPlate(null, 1024, 1024);
      return;
    }

    const wipePct = `${(state.view.compare.wipe * 100).toFixed(2)}%`;
    const cmp = h(
      "div",
      {
        className: "plate compare",
        "data-backdrop": state.view.backdrop,
        "data-view": state.view.compare.view,
        style: `--wipe:${wipePct}`,
      },
      h("img", { className: "plate__img", src: outA.url, alt: "A", draggable: "false" }),
      outB
        ? h(
            "div",
            { className: "compare__b" },
            h("img", { className: "plate__img", src: outB.url, alt: "B", draggable: "false" })
          )
        : null,
      outB
        ? h(
            "div",
            { className: "wipe", id: "compare-wipe" },
            h("div", { className: "wipe__knob" }, icon("arrow-left-right", "sm"))
          )
        : null
    );

    if (outB) {
      const startWipe = (e: PointerEvent) => {
        e.stopPropagation();
        const rect = cmp.getBoundingClientRect();
        const update = (clientX: number) => {
          const pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
          cmp.style.setProperty("--wipe", `${(pct * 100).toFixed(2)}%`);
          this.actions.onCompareWipe(pct);
        };
        update(e.clientX);
        const onMove = (ev: PointerEvent) => update(ev.clientX);
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      };
      cmp.querySelector("#compare-wipe")?.addEventListener("pointerdown", startWipe as EventListener);
      cmp.addEventListener("pointerdown", (e) => {
        if (this.viewport.spaceDown || e.button === 1) return;
        startWipe(e);
      });
    }

    this.viewportEl.replaceChildren(cmp);
    this.viewport.attachPlate(cmp, outA.w, outA.h);
  }

  private renderHud(state: AppState, selGen: Generation | undefined): void {
    const mode = state.view.mode;
    if (mode === "compare" && state.view.compare.labels) {
      const genA = state.view.compare.a ? state.gens.byId[state.view.compare.a] : selGen;
      const genB = state.view.compare.b ? state.gens.byId[state.view.compare.b] : undefined;
      this.hudLeft.replaceChildren(
        genA
          ? h(
              "div",
              { className: "cmp-label glass", "data-model": genA.family },
              h("span", { className: "cmp-label__side" }, "A"),
              h("span", { className: "cmp-label__model" }, genA.model),
              h("span", { className: "pill" }, fmtMs(genA.timing.totalMs)),
              h("span", { className: "pill pill--cost" }, fmtCost(genA.costUsd))
            )
          : ""
      );
      this.hudRight.replaceChildren(
        genB
          ? h(
              "div",
              { className: "cmp-label glass", "data-model": genB.family },
              h("span", { className: "cmp-label__side" }, "B"),
              h("span", { className: "cmp-label__model" }, genB.model),
              h("span", { className: "pill" }, fmtMs(genB.timing.totalMs)),
              h("span", { className: "pill pill--cost" }, fmtCost(genB.costUsd))
            )
          : h("div", { className: "crumb glass" }, "⇧-click filmstrip for B")
      );
      return;
    }

    if (!selGen) {
      this.hudLeft.replaceChildren();
      this.hudRight.replaceChildren();
      return;
    }
    const primary = selGen.outputs[0];
    this.hudLeft.replaceChildren(
      h(
        "div",
        { className: "crumb glass" },
        `turn ${selGen.turn}`,
        h("span", { className: "crumb__sep" }, "·"),
        h("span", { className: "crumb__id" }, shortId(selGen.id)),
        selGen.parentId ? h("span", { className: "crumb__sep" }, "·") : null,
        selGen.parentId ? `↳ ${shortId(selGen.parentId)}` : null
      )
    );
    this.hudRight.replaceChildren(
      h(
        "div",
        { className: "crumb glass" },
        h("span", { className: "badge", "data-model": selGen.family }, selGen.family.toUpperCase()),
        primary ? `${primary.w}×${primary.h}` : "",
        h("span", { className: "crumb__sep" }, "·"),
        fmtMs(selGen.timing.totalMs)
      )
    );
  }

  private renderDock(state: AppState): void {
    const mode = state.view.mode;
    const tool = state.view.tool;
    const setTool = (t: string) =>
      this.store.set((s) => ({
        ...s,
        view: {
          ...s.view,
          tool: t,
          loupe: t === "loupe",
          maskMode: t === "box" || t === "arrow" ? "annotate" : t === "brush" || t === "eraser" ? "mask" : s.view.maskMode,
        },
      }));

    const modeTools: HTMLElement[] = [];
    if (mode === "inspect") {
      modeTools.push(
        this.dockBtn("move", "Pan · Space", tool === "move", () => setTool("move")),
        this.dockBtn("search", "Loupe 200% · Q", state.view.loupe, () => setTool(state.view.loupe ? "move" : "loupe"))
      );
    } else if (mode === "mask") {
      modeTools.push(
        this.dockBtn("brush", "Mask brush · B", tool === "brush", () => setTool("brush")),
        this.dockBtn("eraser", "Mask eraser · E", tool === "eraser", () => setTool("eraser")),
        h("span", { className: "dock__sep" }),
        this.dockBtn("square", "Red box · R", tool === "box", () => setTool("box")),
        this.dockBtn("move-up-right", "Red arrow · A", tool === "arrow", () => setTool("arrow")),
        h("span", { className: "dock__sep" }),
        this.dockBtn("undo-2", "Undo · ⌘Z", false, () => this.mask.undo()),
        this.dockBtn("redo-2", "Redo · ⇧⌘Z", false, () => this.mask.redo())
      );
    } else if (mode === "layers") {
      modeTools.push(
        this.dockBtn("move", "Select / Move · V", tool === "select" || tool === "move", () => setTool("select")),
        this.dockBtn("type", "Add text layer · T", tool === "text", () => setTool("text")),
        h("span", { className: "dock__sep" }),
        this.dockBtn("undo-2", "Undo · ⌘Z", false, () => this.layers.undo()),
        this.dockBtn("redo-2", "Redo · ⇧⌘Z", false, () => this.layers.redo())
      );
    } else if (mode === "compare") {
      modeTools.push(
        this.dockBtn("arrow-left-right", "Swap A/B · S", false, () =>
          this.store.set((s) => ({
            ...s,
            view: { ...s.view, compare: { ...s.view.compare, a: s.view.compare.b, b: s.view.compare.a } },
          }))
        ),
        this.dockBtn("diff", "Difference view · D", state.view.compare.view === "diff", () =>
          this.store.set((s) => ({
            ...s,
            view: { ...s.view, compare: { ...s.view.compare, view: s.view.compare.view === "wipe" ? "diff" : "wipe" } },
          }))
        )
      );
    }

    this.zoomReadoutEl = h("span", { className: "tool tool__value" }, `${Math.round(this.viewport.k * 100)}%`);

    this.dockEl.replaceChildren(
      ...modeTools,
      h("span", { className: "dock__sep" }),
      this.dockBtn("minus", "Zoom out", false, () => this.viewport.setZoom(this.viewport.k / 1.25)),
      this.zoomReadoutEl,
      this.dockBtn("plus", "Zoom in", false, () => this.viewport.setZoom(this.viewport.k * 1.25)),
      this.dockBtn("maximize", "Fit · ⌘0", false, () => this.viewport.fit()),
      h("span", { className: "dock__sep" }),
      ...BACKDROPS.map((b) =>
        h("button", {
          className: "swatch",
          type: "button",
          role: "radio",
          "aria-checked": String(state.view.backdrop === b.id),
          style: `--c:${b.color}`,
          "data-tip": b.tip,
          onClick: () => this.store.set((s) => ({ ...s, view: { ...s.view, backdrop: b.id } })),
        })
      )
    );
  }

  private dockBtn(iconName: string, tip: string, pressed: boolean, onClick: () => void): HTMLElement {
    return h(
      "button",
      {
        className: "tool",
        type: "button",
        "aria-pressed": String(pressed),
        "data-tip": tip,
        onClick,
      },
      icon(iconName, "lg")
    );
  }

  private async prepareLoupeSource(url: string): Promise<void> {
    if (this.cachedLoupeImg?.url === url) return;
    try {
      const img = await loadImage(url);
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext("2d")!.drawImage(img, 0, 0);
      this.cachedLoupeImg = { url, canvas: c };
    } catch {
      this.cachedLoupeImg = null;
    }
  }

  private updateBrushCursorSize(): void {
    const brush = this.store.get().view.brush;
    const d = Math.max(8, brush * this.viewport.k);
    this.brushCursor.style.setProperty("--d", `${d.toFixed(1)}px`);
  }

  private bindPointerTools(): void {
    let drawingMask = false;
    let drawingShape = false;
    let draggingLayer: { id: string; startX: number; startY: number; prevTf: string | null } | null = null;

    this.stageEl.addEventListener("pointermove", (e) => {
      const s = this.store.get();
      const rect = this.stageEl.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      // Brush cursor preview
      const showBrush = s.view.mode === "mask" && (s.view.tool === "brush" || s.view.tool === "eraser") && !this.viewport.spaceDown;
      this.brushCursor.hidden = !showBrush;
      if (showBrush) {
        this.updateBrushCursorSize();
        this.brushCursor.style.left = `${sx}px`;
        this.brushCursor.style.top = `${sy}px`;
      }

      // 200% Pixel-peep Loupe (Inspect mode + Q)
      const showLoupe = s.view.mode === "inspect" && s.view.loupe && Boolean(this.cachedLoupeImg);
      this.loupeEl.hidden = !showLoupe;
      if (showLoupe && this.cachedLoupeImg) {
        const pt = this.viewport.toImage(e.clientX, e.clientY);
        const ix = Math.floor(pt.x);
        const iy = Math.floor(pt.y);
        const src = this.cachedLoupeImg.canvas;
        if (ix >= 0 && iy >= 0 && ix < src.width && iy < src.height) {
          this.loupeEl.style.left = `${sx + 18}px`;
          this.loupeEl.style.top = `${sy + 18}px`;
          const lctx = this.loupeCanvas.getContext("2d")!;
          lctx.imageSmoothingEnabled = false;
          lctx.clearRect(0, 0, 160, 160);
          lctx.drawImage(src, ix - 40, iy - 40, 80, 80, 0, 0, 160, 160);
          lctx.strokeStyle = "rgba(239,254,75,0.85)";
          lctx.lineWidth = 1;
          lctx.strokeRect(79, 79, 2, 2);
          const px = src.getContext("2d")!.getImageData(ix, iy, 1, 1).data;
          const hex = `#${[px[0]!, px[1]!, px[2]!].map((n) => n.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
          this.loupeReadout.textContent = `x ${ix} y ${iy} · ${hex} · α ${px[3]}`;
        } else {
          this.loupeEl.hidden = true;
        }
      }

      // Active strokes/shapes/layer drag
      const pt = this.viewport.toImage(e.clientX, e.clientY);
      if (drawingMask) this.mask.extendStroke(pt);
      if (drawingShape) this.mask.updateLastShape(pt.x, pt.y);
      if (draggingLayer && this.layers.svgRoot) {
        const dx = pt.x - draggingLayer.startX;
        const dy = pt.y - draggingLayer.startY;
        const el = this.layers.svgRoot.querySelector(`#${CSS.escape(draggingLayer.id)}`) as SVGElement | null;
        if (el) {
          el.setAttribute("transform", `translate(${dx.toFixed(1)} ${dy.toFixed(1)})${draggingLayer.prevTf ? " " + draggingLayer.prevTf : ""}`);
          this.layers.drawSelection();
        }
      }
    });

    this.stageEl.addEventListener("pointerleave", () => {
      this.brushCursor.hidden = true;
      this.loupeEl.hidden = true;
    });

    this.stageEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || this.viewport.spaceDown) return;
      if ((e.target as HTMLElement).closest(".hud, .wipe, .text-edit")) return;
      const s = this.store.get();
      const pt = this.viewport.toImage(e.clientX, e.clientY);

      if (s.view.mode === "mask") {
        if (s.view.tool === "brush" || s.view.tool === "eraser") {
          drawingMask = true;
          this.mask.beginStroke(s.view.tool, s.view.brush, pt);
          this.stageEl.setPointerCapture(e.pointerId);
        } else if (s.view.tool === "box" || s.view.tool === "arrow") {
          drawingShape = true;
          this.mask.addShape(s.view.tool, pt.x, pt.y, pt.x + 1, pt.y + 1);
          this.stageEl.setPointerCapture(e.pointerId);
        }
      } else if (s.view.mode === "layers" && this.layers.svgRoot) {
        if (s.view.tool === "text") {
          this.layers.addTextLayer(pt.x, pt.y, "NANO 3");
          this.store.set((st) => ({ ...st, view: { ...st.view, tool: "select" } }));
          return;
        }
        const hit = document.elementFromPoint(e.clientX, e.clientY) as Element | null;
        const layerEl = e.altKey ? hit?.closest("svg.svg-host *") : hit?.closest("[data-bs-layer]");
        if (layerEl && layerEl instanceof SVGElement && !layerEl.hasAttribute("data-bs-locked")) {
          if (!layerEl.id) layerEl.id = `el-${Date.now().toString(36).slice(-4)}`;
          this.layers.select(layerEl.id);
          draggingLayer = {
            id: layerEl.id,
            startX: pt.x,
            startY: pt.y,
            prevTf: layerEl.getAttribute("transform"),
          };
          this.stageEl.setPointerCapture(e.pointerId);
        } else {
          this.layers.select(null);
        }
      }
    });

    this.stageEl.addEventListener("dblclick", (e) => {
      const s = this.store.get();
      if (s.view.mode !== "layers" || !this.layers.svgRoot) return;
      const el = this.layers.getSelected();
      if (!el || el.tagName.toLowerCase() !== "text") return;
      const rect = el.getBoundingClientRect();
      const stageRect = this.stageEl.getBoundingClientRect();
      const editor = h("div", {
        className: "text-edit",
        contenteditable: "true",
        style: `left:${rect.left - stageRect.left}px;top:${rect.top - stageRect.top}px;min-width:${Math.max(80, rect.width)}px`,
      }, el.textContent ?? "");
      this.stageEl.appendChild(editor);
      editor.focus();
      const commit = () => {
        this.layers.setTextContent(el.id, editor.textContent ?? "");
        editor.remove();
      };
      editor.addEventListener("blur", commit);
      editor.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          editor.blur();
        } else if (ev.key === "Escape") {
          editor.removeEventListener("blur", commit);
          editor.remove();
        }
      });
    });

    const finish = (e: PointerEvent) => {
      if (drawingMask) {
        drawingMask = false;
        this.mask.endStroke();
      }
      if (drawingShape) {
        drawingShape = false;
        this.actions.onMaskChange();
      }
      if (draggingLayer) {
        const pt = this.viewport.toImage(e.clientX, e.clientY);
        const dx = pt.x - draggingLayer.startX;
        const dy = pt.y - draggingLayer.startY;
        const { id, prevTf } = draggingLayer;
        draggingLayer = null;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          // Restore prev before recording clean undo command
          const el = this.layers.svgRoot?.querySelector(`#${CSS.escape(id)}`);
          if (el) {
            if (prevTf !== null) el.setAttribute("transform", prevTf);
            else el.removeAttribute("transform");
          }
          this.layers.moveBy(id, dx, dy, prevTf);
        }
      }
    };
    this.stageEl.addEventListener("pointerup", finish);
    this.stageEl.addEventListener("pointercancel", finish);
  }

  private parseAspect(ar?: string): number {
    if (!ar) return 1.333;
    const [a, b] = ar.split(":").map(Number);
    if (!a || !b) return 1.333;
    return Math.min(2.4, Math.max(0.45, a / b));
  }
}
