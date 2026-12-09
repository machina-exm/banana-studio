import {
  ASPECTS,
  BACKGROUNDS,
  MAX_REFS,
  ROLES,
  SIZES,
  SIZE_RE,
  TASKS,
  THINKING,
  type GenConfig,
  type Generation,
  type ImageSize,
  type Intent,
  type ModelInfo,
  type Role,
} from "../shared/contract.ts";
import {
  deleteGen,
  deriveGeneration,
  fetchChain,
  fetchGenerations,
  fetchHealth,
  fetchModels,
  fetchPresets,
  streamGenerate,
  uploadRef,
} from "./js/api.ts";
import { mountKeys, registerShortcuts, renderShortcutSheet } from "./js/keys.ts";
import { fmtBytes, fmtCost, fmtMs, h, icon, setChildren, shortId, triggerDownload } from "./js/lib/dom.ts";
import { prepareRefFile } from "./js/lib/image.ts";
import { StageController } from "./js/stage/stage.ts";
import { createStore, type AppState, type Backdrop, type ComposeRef, type StudioMode } from "./js/state.ts";
import { toast } from "./js/ui/toasts.ts";

const store = createStore();
const activeAborts = new Map<string, AbortController>();

const RATIO_AR: Record<string, number> = {
  "1:1": 1,
  "16:9": 1.7778,
  "9:16": 0.5625,
  "4:5": 0.8,
  "4:3": 1.3333,
  "3:4": 0.75,
  "3:2": 1.5,
  "21:9": 2.3333,
  "4:1": 4,
  "1:4": 0.25,
};

let maskPromptValue = "";
let annoPromptValue = "";

const stage = new StageController(store, {
  applyPreset: (id) => applyPresetById(id),
  onMaskChange: () => renderInspector(store.get()),
  onLayersChange: () => renderInspector(store.get()),
  onCompareWipe: (wipe) => store.set((s) => ({ ...s, view: { ...s.view, compare: { ...s.view.compare, wipe } } })),
  onRetry: () => fireGenerate(),
});

// ── DOM Refs ────────────────────────────────────────────────────────────────
const appEl = document.getElementById("app")!;
const keyDot = document.getElementById("key-dot")!;
const modelPicker = document.getElementById("model-picker")!;
const modelBadge = document.getElementById("model-badge")!;
const modelIdEl = document.getElementById("model-id")!;
const modelMenu = document.getElementById("model-menu")!;
const customModelInput = document.getElementById("custom-model-input") as HTMLInputElement;
const presetTrigger = document.getElementById("preset-trigger")!;
const presetNum = document.getElementById("preset-num")!;
const presetName = document.getElementById("preset-name")!;
const presetDrawer = document.getElementById("preset-drawer")!;
const presetList = document.getElementById("preset-list")!;
const chainChip = document.getElementById("chain-chip")!;
const chainChipText = document.getElementById("chain-chip-text")!;
const promptInput = document.getElementById("prompt-input") as HTMLTextAreaElement;
const promptStats = document.getElementById("prompt-stats")!;
const refsCount = document.getElementById("refs-count")!;
const refsGrid = document.getElementById("refs-grid")!;
const refFileInput = document.getElementById("ref-file-input") as HTMLInputElement;
const refDropzone = document.getElementById("ref-dropzone")!;
const outputConfigEl = document.getElementById("output-config")!;
const genbarEst = document.getElementById("genbar-est")!;
const btnGenerate = document.getElementById("btn-generate")!;
const btnGenerateLabel = document.getElementById("btn-generate-label")!;
const btnRace = document.getElementById("btn-race")!;
const filmCount = document.getElementById("film-count")!;
const filmTrack = document.getElementById("film-track")!;
const chainDrawer = document.getElementById("chain-drawer")!;
const chainBody = document.getElementById("chain-body")!;
const btnChain = document.getElementById("btn-chain")!;
const inspTitle = document.getElementById("inspector-title")!;
const inspInspect = document.getElementById("insp-inspect")!;
const inspMask = document.getElementById("insp-mask")!;
const inspLayers = document.getElementById("insp-layers")!;
const inspCompare = document.getElementById("insp-compare")!;
const sheetScrim = document.getElementById("sheet-scrim")!;
const sheetDialog = document.getElementById("sheet-dialog")!;
const btnCamera = document.getElementById("btn-camera")!;

// ── Helpers ─────────────────────────────────────────────────────────────────
function getModel(state: AppState, id = state.compose.model): ModelInfo | undefined {
  return state.session.models.find((m) => m.id === id);
}

function setMode(mode: StudioMode): void {
  store.set((s) => ({
    ...s,
    view: {
      ...s.view,
      mode,
      tool:
        mode === "mask"
          ? s.view.maskMode === "annotate"
            ? "box"
            : "brush"
          : mode === "layers"
            ? "select"
            : "move",
      loupe: false,
    },
  }));
}

function applyPresetById(id: string): void {
  const s = store.get();
  const p = s.session.presets.find((x) => x.id === id);
  if (!p) return;
  const stagedRefs: ComposeRef[] = (p.stagedRefs ?? []).map((r) => ({
    refId: r.refId,
    role: r.role,
    note: r.note,
    url: r.url,
    w: r.w,
    h: r.h,
  }));
  store.set((st) => ({
    ...st,
    compose: {
      ...st.compose,
      presetId: p.id,
      prompt: p.scaffold,
      config: { ...st.compose.config, ...p.config },
      refs: stagedRefs,
      parentId: undefined,
    },
    view: {
      ...st.view,
      backdrop: p.backdrop ?? st.view.backdrop,
    },
    ui: { ...st.ui, presets: false },
  }));
  promptInput.value = p.scaffold;
  // Also select matching baseline generation if one exists in filmstrip
  const match = Object.values(store.get().gens.byId).find((g) => g.presetId === p.id);
  if (match) {
    store.set((st) => ({ ...st, view: { ...st.view, selectedId: match.id } }));
  }
  toast(`Loaded #${p.n} ${p.name}`, "ok", `${stagedRefs.length} ref${stagedRefs.length === 1 ? "" : "s"}`);
}

async function addFilesAsRefs(files: FileList | File[], role: Role = "IDENTITY"): Promise<void> {
  const cur = store.get().compose.refs;
  const remaining = MAX_REFS - cur.length;
  if (remaining <= 0) {
    toast("Max 14 references reached", "amber");
    return;
  }
  for (const file of [...files].slice(0, remaining)) {
    if (!file.type.startsWith("image/")) continue;
    try {
      const prepared = await prepareRefFile(file, role);
      const rec = await uploadRef(prepared, prepared.name);
      store.set((s) => ({
        ...s,
        compose: {
          ...s.compose,
          refs: [...s.compose.refs, { refId: rec.refId, role, url: rec.url, w: rec.w, h: rec.h }],
        },
      }));
    } catch (err) {
      toast(`Ref upload failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    }
  }
}

async function addGenUrlAsRef(gen: Generation, role: Role): Promise<void> {
  const out = gen.outputs.find((o) => o.kind === "raster");
  if (!out) return;
  const res = await fetch(out.url);
  const blob = await res.blob();
  const rec = await uploadRef(blob, `${gen.id}.png`);
  store.set((s) => ({
    ...s,
    compose: {
      ...s.compose,
      refs: [...s.compose.refs.filter((r) => r.role !== role || role !== "BASE_IMAGE"), { refId: rec.refId, role, url: rec.url, w: rec.w, h: rec.h }].slice(0, MAX_REFS),
    },
  }));
  toast(`Attached ${shortId(gen.id)} as ${role}`, "ok");
}

// ── Generation & A/B Race ───────────────────────────────────────────────────
async function runSingleJob(opts: {
  model: string;
  intent: Intent;
  prompt: string;
  config: GenConfig;
  refs: ComposeRef[];
  annotation?: { annotatedRefId: string; callouts: Array<{ n: number; kind: "box" | "arrow" }> };
  parentId?: string;
  presetId?: string;
  raceId?: string;
}): Promise<Generation | null> {
  const clientJobId = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const ac = new AbortController();
  activeAborts.set(clientJobId, ac);

  store.set((s) => ({
    ...s,
    jobs: {
      ...s.jobs,
      [clientJobId]: {
        clientJobId,
        model: opts.model,
        status: "running",
        startedAt: Date.now(),
        thoughts: [],
        raceId: opts.raceId,
        aspectRatio: opts.config.aspectRatio,
        thinkingLevel: opts.config.thinkingLevel,
      },
    },
  }));

  let finalGen: Generation | null = null;

  try {
    await streamGenerate(
      {
        clientJobId,
        model: opts.model,
        intent: opts.intent,
        prompt: opts.prompt,
        config: opts.config,
        refs: opts.refs.map(({ refId, role, note }) => ({ refId, role, note })),
        annotation: opts.annotation,
        parentId: opts.parentId,
        presetId: opts.presetId,
        raceId: opts.raceId,
      },
      {
        onWarning: (w) => toast(w.message, "amber", w.code),
        onThought: (t) => {
          store.set((s) => {
            const j = s.jobs[clientJobId];
            if (!j) return s;
            return { ...s, jobs: { ...s.jobs, [clientJobId]: { ...j, thoughts: [...j.thoughts, t.text] } } };
          });
        },
        onDone: (gen) => {
          finalGen = gen;
          store.set((s) => {
            const nextJobs = { ...s.jobs };
            delete nextJobs[clientJobId];
            const order = [gen.id, ...s.gens.order.filter((id) => id !== gen.id)];
            return {
              ...s,
              jobs: nextJobs,
              gens: { byId: { ...s.gens.byId, [gen.id]: gen }, order },
              view: opts.raceId
                ? s.view
                : {
                    ...s.view,
                    selectedId: gen.id,
                    mode: gen.layerMode === "vector" ? "layers" : "inspect",
                  },
            };
          });
          // Refresh models in case a `try` capability was downgraded honestly
          fetchModels().then((models) => store.set((s) => ({ ...s, session: { ...s.session, models } })));
          toast(`Generated ${gen.id.slice(-4)}`, "ok", `${fmtMs(gen.timing.totalMs)} · ${gen.model}`);
        },
        onError: (e) => {
          store.set((s) => {
            const nextJobs = { ...s.jobs };
            delete nextJobs[clientJobId];
            return { ...s, jobs: nextJobs };
          });
          toast(e.message, "err", e.code);
        },
      },
      ac.signal
    );
  } catch (err) {
    store.set((s) => {
      const nextJobs = { ...s.jobs };
      delete nextJobs[clientJobId];
      return { ...s, jobs: nextJobs };
    });
    if ((err as Error).name === "AbortError") {
      toast("Generation cancelled", "amber");
    } else {
      toast(err instanceof Error ? err.message : String(err), "err");
    }
  } finally {
    activeAborts.delete(clientJobId);
  }
  return finalGen;
}

async function fireGenerate(): Promise<void> {
  const s = store.get();
  if (!s.compose.prompt.trim()) {
    toast("Enter a prompt or pick a use case first", "amber");
    promptInput.focus();
    return;
  }
  await runSingleJob({
    model: s.compose.model,
    intent: "generate",
    prompt: s.compose.prompt,
    config: s.compose.config,
    refs: s.compose.refs,
    parentId: s.compose.parentId,
    presetId: s.compose.presetId,
  });
}

async function fireRace(): Promise<void> {
  const s = store.get();
  if (!s.compose.prompt.trim()) {
    toast("Enter a prompt first to run A/B Race", "amber");
    return;
  }
  const nb3 = s.session.models.find((m) => m.family === "nb3" && m.available);
  const modelA = "gemini-nano-banana-2.1";
  const modelB = nb3 ? nb3.id : "gemini-3-pro-image";
  const raceId = `race_${Date.now().toString(36)}`;
  toast(`A/B Race: ${modelA} vs ${modelB}`, "ok");

  const [genA, genB] = await Promise.all([
    runSingleJob({ model: modelA, intent: "generate", prompt: s.compose.prompt, config: s.compose.config, refs: s.compose.refs, presetId: s.compose.presetId, raceId }),
    runSingleJob({ model: modelB, intent: "generate", prompt: s.compose.prompt, config: s.compose.config, refs: s.compose.refs, presetId: s.compose.presetId, raceId }),
  ]);

  if (genA && genB) {
    store.set((st) => ({
      ...st,
      view: {
        ...st.view,
        mode: "compare",
        selectedId: genB.id,
        compare: { ...st.view.compare, a: genA.id, b: genB.id, wipe: 0.5, view: "wipe" },
      },
    }));
  }
}

async function fireUpscale(gen: Generation, target: "4K" | "8K"): Promise<void> {
  const out = gen.outputs.find((o) => o.kind === "raster");
  if (!out) return;
  const blob = await (await fetch(out.url)).blob();
  const rec = await uploadRef(blob, `${gen.id}.png`);
  await runSingleJob({
    model: store.get().compose.model,
    intent: "upscale",
    prompt: "Upscale cleanly without changing content, identity, or typography.",
    config: { imageSize: target, task: "UPSCALE", thinkingLevel: "MINIMAL" },
    refs: [{ refId: rec.refId, role: "BASE_IMAGE", url: rec.url, w: rec.w, h: rec.h }],
    parentId: gen.id,
    presetId: gen.presetId,
  });
}

async function fireMaskOrAnnoEdit(): Promise<void> {
  const s = store.get();
  const gen = s.view.selectedId ? s.gens.byId[s.view.selectedId] : undefined;
  const out = gen?.outputs.find((o) => o.kind === "raster");
  if (!gen || !out) return;

  const baseBlob = await (await fetch(out.url)).blob();
  const baseRec = await uploadRef(baseBlob, `${gen.id}.png`);

  if (s.view.maskMode === "annotate") {
    if (!stage.mask.shapes.length) {
      toast("Draw at least one red box or arrow first", "amber");
      return;
    }
    const flatBlob = await stage.mask.exportAnnotated(out.url);
    const flatRec = await uploadRef(flatBlob, `${gen.id}_annotated.png`);
    const prompt = annoPromptValue.trim() || "Apply the numbered red annotation edits cleanly and erase all red boxes, arrows, and numbers.";
    await runSingleJob({
      model: s.compose.model,
      intent: "annotate-edit",
      prompt,
      config: { ...s.compose.config, task: "DEFAULT" },
      refs: [{ refId: baseRec.refId, role: "BASE_IMAGE", url: baseRec.url, w: baseRec.w, h: baseRec.h }],
      annotation: {
        annotatedRefId: flatRec.refId,
        callouts: stage.mask.shapes.map((sh) => ({ n: sh.n, kind: sh.kind })),
      },
      parentId: gen.id,
      presetId: gen.presetId,
    });
  } else {
    const maskBlob = await stage.mask.exportBinaryMask();
    const maskRec = await uploadRef(maskBlob, `${gen.id}_mask.png`);
    const prompt = maskPromptValue.trim() || "Inside the white-masked region only, apply the requested edit while keeping every unmasked pixel identical.";
    await runSingleJob({
      model: s.compose.model,
      intent: "mask-edit",
      prompt,
      config: { ...s.compose.config, task: "DEFAULT" },
      refs: [
        { refId: baseRec.refId, role: "BASE_IMAGE", url: baseRec.url, w: baseRec.w, h: baseRec.h },
        { refId: maskRec.refId, role: "MASK", url: maskRec.url, w: maskRec.w, h: maskRec.h },
      ],
      parentId: gen.id,
      presetId: gen.presetId,
    });
  }
}

// ── UI Renderers ────────────────────────────────────────────────────────────
function renderLeftRail(state: AppState): void {
  const m = getModel(state);
  const family = m?.family ?? "custom";
  modelBadge.setAttribute("data-model", family);
  modelBadge.textContent = m?.short ?? "Custom";
  modelIdEl.textContent = state.compose.model;

  // Model dropdown
  modelMenu.replaceChildren(
    ...state.session.models.map((mod) =>
      h(
        "button",
        {
          className: "menu__item",
          type: "button",
          role: "option",
          "aria-selected": String(mod.id === state.compose.model),
          "aria-disabled": String(!mod.available),
          onClick: () => {
            if (!mod.available) {
              toast(`${mod.id} is not live on your API key yet (use Custom ID to force-test)`, "amber");
              return;
            }
            customModelInput.hidden = true;
            modelMenu.hidden = true;
            modelPicker.setAttribute("aria-expanded", "false");
            store.set((s) => ({ ...s, compose: { ...s.compose, model: mod.id } }));
          },
        },
        h("span", { className: "badge", "data-model": mod.family }, mod.short),
        h("span", { className: "mono", style: "font-size:var(--t-meta)" }, mod.id),
        h("span", { className: "menu__meta" }, mod.available ? (mod.id === state.compose.model ? "✓" : "live") : "not on key yet")
      )
    ),
    h("div", { className: "menu__sep" }),
    h(
      "button",
      {
        className: "menu__item",
        type: "button",
        onClick: () => {
          modelMenu.hidden = true;
          modelPicker.setAttribute("aria-expanded", "false");
          customModelInput.hidden = false;
          customModelInput.value = state.compose.model;
          customModelInput.focus();
        },
      },
      icon("key-round", "sm"),
      h("span", null, "Custom model ID…")
    )
  );

  // Preset trigger + drawer (grouped by use case 01..10 with A/B/C options)
  const activePreset = state.session.presets.find((p) => p.id === state.compose.presetId);
  presetNum.textContent = activePreset ? `${activePreset.n}${activePreset.option ?? ""}` : "—";
  presetName.textContent = activePreset
    ? activePreset.groupName
      ? `${activePreset.groupName} · ${activePreset.name}`
      : activePreset.name
    : "Choose a use case";
  presetDrawer.setAttribute("aria-hidden", String(!state.ui.presets));
  const grouped = new Map<string, { n: string; groupName: string; items: typeof state.session.presets }>();
  for (const p of state.session.presets) {
    const key = p.n;
    const g = grouped.get(key) ?? { n: p.n, groupName: p.groupName ?? p.name, items: [] };
    g.items.push(p);
    grouped.set(key, g);
  }
  presetList.replaceChildren(
    ...[...grouped.values()].map((g) =>
      h(
        "div",
        { className: "preset-group" },
        g.items.length > 1
          ? h(
              "div",
              { className: "preset-group__head" },
              h("span", { className: "preset-group__num" }, g.n),
              h("span", null, g.groupName)
            )
          : null,
        ...g.items.map((p) =>
          h(
            "button",
            {
              className: "preset",
              type: "button",
              role: "option",
              "aria-selected": String(p.id === state.compose.presetId),
              onClick: () => applyPresetById(p.id),
            },
            h("span", { className: "preset__num" }, p.option ? `${p.n}${p.option}` : p.n),
            h("span", { className: "preset__name" }, p.name),
            h("span", { className: "preset__desc" }, p.desc),
            h(
              "span",
              { className: "preset__cfg" },
              `${p.config.aspectRatio ?? "base"} · ${p.config.imageSize ?? "2K"} · ${p.config.background ?? "AUTO"}${p.recommendedModel ? ` · ${p.recommendedModel.replace("gemini-", "")}` : ""}`
            )
          )
        )
      )
    )
  );

  // Chain continuation chip
  const parentGen = state.compose.parentId ? state.gens.byId[state.compose.parentId] : undefined;
  chainChip.hidden = !parentGen;
  if (parentGen) {
    chainChipText.textContent = `Continuing turn ${parentGen.turn + 1} · ${shortId(parentGen.id)}`;
  }

  // Prompt stats
  promptStats.textContent = `${state.compose.prompt.length} chars · ${state.compose.refs.length} ref${state.compose.refs.length === 1 ? "" : "s"}`;

  // References grid
  refsCount.textContent = `${state.compose.refs.length}/${MAX_REFS}`;
  refDropzone.setAttribute("aria-disabled", String(state.compose.refs.length >= MAX_REFS));
  const expectedSlots = activePreset?.slots.filter((role) => !state.compose.refs.some((r) => r.role === role)) ?? [];

  refsGrid.replaceChildren(
    ...state.compose.refs.map((r, idx) =>
      h(
        "div",
        {
          className: "ref",
          "data-role": r.role,
          draggable: "true",
          onDragstart: (e: DragEvent) => e.dataTransfer?.setData("text/ref-idx", String(idx)),
          onDragover: (e: DragEvent) => e.preventDefault(),
          onDrop: (e: DragEvent) => {
            const from = Number(e.dataTransfer?.getData("text/ref-idx"));
            if (Number.isNaN(from) || from === idx) return;
            store.set((s) => {
              const next = [...s.compose.refs];
              const [moved] = next.splice(from, 1);
              if (moved) next.splice(idx, 0, moved);
              return { ...s, compose: { ...s.compose, refs: next } };
            });
          },
        },
        h("img", { className: "ref__thumb", src: r.url, alt: r.role }),
        h(
          "button",
          {
            className: "ref__role",
            type: "button",
            "data-tip": "Click to cycle role",
            onClick: () => {
              const nextRole = ROLES[(ROLES.indexOf(r.role) + 1) % ROLES.length]!;
              store.set((s) => ({
                ...s,
                compose: {
                  ...s.compose,
                  refs: s.compose.refs.map((item, i) => (i === idx ? { ...item, role: nextRole } : item)),
                },
              }));
            },
          },
          r.role.replace("_", " ")
        ),
        h(
          "button",
          {
            className: "ref__remove",
            type: "button",
            "aria-label": "Remove reference",
            onClick: () =>
              store.set((s) => ({
                ...s,
                compose: { ...s.compose, refs: s.compose.refs.filter((_, i) => i !== idx) },
              })),
          },
          icon("x", "sm")
        )
      )
    ),
    ...expectedSlots.map((role) =>
      h(
        "button",
        {
          className: "ref ref--slot",
          type: "button",
          "data-role": role,
          onClick: () => {
            refFileInput.dataset.role = role;
            refFileInput.click();
          },
        },
        h("span", { className: "ref__role" }, role.replace("_", " "))
      )
    )
  );

  // Output config
  renderOutputConfig(state, m);

  // Genbar
  const running = Object.values(state.jobs).find((j) => j.status === "running");
  btnGenerate.setAttribute("aria-busy", String(Boolean(running)));
  btnGenerateLabel.textContent = running ? `Generating · ${fmtTimer(Date.now() - running.startedAt)}` : "Generate";
  const est = m?.price?.imageOut?.[state.compose.config.imageSize ?? "2K"] ?? null;
  genbarEst.replaceChildren(
    h(
      "span",
      null,
      "≈ ",
      h("b", null, fmtCost(est)),
      ` · ${state.compose.config.imageSize ?? "2K"} · ${state.compose.refs.length} refs`
    ),
    h("span", null, state.compose.config.thinkingLevel ?? "HIGH")
  );
}

function renderOutputConfig(state: AppState, m: ModelInfo | undefined): void {
  const cfg = state.compose.config;
  const setCfg = (patch: Partial<GenConfig>) =>
    store.set((s) => ({ ...s, compose: { ...s.compose, config: { ...s.compose.config, ...patch } } }));

  const isCustomSize = Boolean(cfg.imageSize && SIZE_RE.test(cfg.imageSize));
  const [cw, ch] = isCustomSize ? cfg.imageSize!.split("x") : ["1280", "720"];

  const capAttr = (sup?: string) => (sup === "try" ? { "data-support": "try" } : sup === "no" ? { "aria-disabled": "true" } : {});

  outputConfigEl.replaceChildren(
    // Aspect Ratio
    h(
      "div",
      { className: "field" },
      h("div", { className: "field__label" }, h("span", { className: "caps" }, "Aspect"), h("span", { className: "field__value" }, isCustomSize ? "custom" : cfg.aspectRatio ?? "16:9")),
      h(
        "div",
        { className: "ratios", role: "radiogroup" },
        ...ASPECTS.map((ar) =>
          h(
            "button",
            {
              className: "ratio",
              type: "button",
              role: "radio",
              "aria-checked": String(!isCustomSize && cfg.aspectRatio === ar),
              style: `--ar:${RATIO_AR[ar] ?? 1}`,
              onClick: () => setCfg({ aspectRatio: ar, ...(isCustomSize ? { imageSize: "2K" } : {}) }),
            },
            h("i", { className: "ratio__glyph" }),
            h("span", { className: "ratio__label" }, ar)
          )
        )
      )
    ),
    // Size
    h(
      "div",
      { className: "field" },
      h("div", { className: "field__label" }, h("span", { className: "caps" }, "Size"), h("span", { className: "field__value" }, cfg.imageSize ?? "2K")),
      h(
        "div",
        { className: "seg seg--mono", role: "radiogroup" },
        ...SIZES.map((sz) =>
          h(
            "button",
            {
              type: "button",
              role: "radio",
              "aria-checked": String(cfg.imageSize === sz),
              ...capAttr(m?.caps.sizes[sz]),
              onClick: () => setCfg({ imageSize: sz }),
            },
            sz
          )
        ),
        h(
          "button",
          {
            type: "button",
            role: "radio",
            "aria-checked": String(isCustomSize),
            ...capAttr(m?.caps.sizes.custom),
            "data-tip": "Custom W×H pixels",
            onClick: () => setCfg({ imageSize: `${cw}x${ch}` as ImageSize }),
          },
          "⋯"
        )
      ),
      isCustomSize
        ? h(
            "div",
            { className: "wxh" },
            h("input", {
              className: "input input--mono input--sm",
              value: cw,
              onChange: (e: Event) => setCfg({ imageSize: `${(e.target as HTMLInputElement).value}x${ch}` as ImageSize }),
            }),
            h("span", { className: "wxh__x" }, "×"),
            h("input", {
              className: "input input--mono input--sm",
              value: ch,
              onChange: (e: Event) => setCfg({ imageSize: `${cw}x${(e.target as HTMLInputElement).value}` as ImageSize }),
            })
          )
        : null
    ),
    // Background (v3.8.0)
    h(
      "div",
      { className: "field" },
      h("div", { className: "field__label" }, h("span", { className: "caps" }, "Background")),
      h(
        "div",
        { className: "seg", role: "radiogroup" },
        ...BACKGROUNDS.map((bg) =>
          h(
            "button",
            {
              type: "button",
              role: "radio",
              "aria-checked": String((cfg.background ?? "AUTO") === bg),
              ...(bg !== "AUTO" ? capAttr(m?.caps.background) : {}),
              onClick: () => setCfg({ background: bg }),
            },
            bg === "AUTO" ? "Auto" : bg === "TRANSPARENT" ? "Alpha" : "Opaque"
          )
        )
      )
    ),
    // Task (v3.8.0)
    h(
      "div",
      { className: "field" },
      h("div", { className: "field__label" }, h("span", { className: "caps" }, "Task")),
      h(
        "div",
        { className: "seg", role: "radiogroup" },
        ...TASKS.map((tk) =>
          h(
            "button",
            {
              type: "button",
              role: "radio",
              "aria-checked": String((cfg.task ?? "DEFAULT") === tk),
              ...(tk === "SVG_LAYERING" ? capAttr(m?.caps.svgLayering) : tk === "UPSCALE" ? capAttr(m?.caps.upscale) : {}),
              onClick: () => setCfg({ task: tk }),
            },
            tk === "DEFAULT" ? "Default" : tk === "SVG_LAYERING" ? "SVG Layers" : "Upscale"
          )
        )
      )
    ),
    // Thinking level
    h(
      "div",
      { className: "field" },
      h("div", { className: "field__label" }, h("span", { className: "caps" }, "Thinking")),
      h(
        "div",
        { className: "seg", role: "radiogroup" },
        ...THINKING.map((th, idx) =>
          h(
            "button",
            {
              type: "button",
              role: "radio",
              "aria-checked": String((cfg.thinkingLevel ?? "HIGH") === th),
              onClick: () => setCfg({ thinkingLevel: th }),
            },
            th[0] + th.slice(1).toLowerCase(),
            h("span", { className: "meter", "data-level": String(idx + 1) }, h("i"), h("i"), h("i"))
          )
        )
      )
    ),
    // Google Search grounding
    h(
      "div",
      { className: "toggle-row" },
      icon("globe"),
      h(
        "div",
        { className: "toggle-row__text" },
        h("span", { className: "toggle-row__title" }, "Search grounding"),
        h("span", { className: "toggle-row__hint" }, "Live data for infographics")
      ),
      h("button", {
        className: "switch",
        type: "button",
        role: "switch",
        "aria-checked": String(Boolean(cfg.googleSearch)),
        onClick: () => setCfg({ googleSearch: !cfg.googleSearch }),
      })
    )
  );
}

function renderFilmstrip(state: AppState): void {
  const gens = state.gens.order.map((id) => state.gens.byId[id]).filter((g): g is Generation => Boolean(g));
  filmCount.textContent = String(gens.length);
  btnChain.setAttribute("aria-pressed", String(state.ui.chain));
  chainDrawer.setAttribute("aria-hidden", String(!state.ui.chain));

  const prevScrollLeft = filmTrack.scrollLeft;
  filmTrack.replaceChildren(
    ...gens.map((g) => {
      const out = g.outputs.find((o) => o.kind === "raster") ?? g.outputs[0];
      const ar = out ? Math.min(2, Math.max(0.625, out.w / out.h)) : 1.33;
      const isA = state.view.compare.a === g.id;
      const isB = state.view.compare.b === g.id;
      const kindTag = g.source === "local-edit" ? "EDIT" : g.layerMode === "vector" ? "SVG" : g.applied.background === "TRANSPARENT" ? "α" : g.applied.imageSize === "8K" ? "8K" : "";

      return h(
        "button",
        {
          className: "thumb",
          type: "button",
          role: "option",
          "aria-selected": String(state.view.selectedId === g.id),
          "data-model": g.family,
          style: `--ar:${ar.toFixed(3)}`,
          draggable: "true",
          onDragstart: (e: DragEvent) => e.dataTransfer?.setData("text/gen-id", g.id),
          onClick: (e: MouseEvent) => {
            if (e.shiftKey) {
              store.set((s) => ({
                ...s,
                view: { ...s.view, mode: "compare", compare: { ...s.view.compare, b: g.id } },
              }));
              return;
            }
            if (e.altKey) {
              store.set((s) => ({
                ...s,
                view: { ...s.view, mode: "compare", compare: { ...s.view.compare, a: g.id } },
              }));
              return;
            }
            if (state.view.mode === "compare") {
              const slot = state.view.compare.activeSlot;
              store.set((s) => ({
                ...s,
                view: {
                  ...s.view,
                  compare: { ...s.view.compare, [slot]: g.id, activeSlot: slot === "a" ? "b" : "a" },
                },
              }));
              return;
            }
            store.set((s) => ({ ...s, view: { ...s.view, selectedId: g.id } }));
          },
        },
        out ? h("img", { src: out.url, alt: g.id }) : null,
        h("i", { className: "thumb__model" }),
        kindTag ? h("span", { className: "thumb__kind" }, kindTag) : null,
        isA ? h("span", { className: "thumb__ab", "data-side": "a" }, "A") : null,
        isB ? h("span", { className: "thumb__ab", "data-side": "b" }, "B") : null
      );
    })
  );

  // Preserve filmstrip scroll offset across state renders
  filmTrack.scrollLeft = prevScrollLeft;
  renderGalleryIfOpen(state);

  if (state.ui.chain && state.view.selectedId) {
    fetchChain(state.view.selectedId).then((nodes) => {
      chainBody.replaceChildren(
        h(
          "div",
          { className: "chain__lane" },
          ...nodes.map((n) => {
            const out = n.outputs.find((o) => o.kind === "raster");
            return h(
              "button",
              {
                className: "turn",
                type: "button",
                "aria-selected": String(n.id === state.view.selectedId),
                onClick: () => store.set((s) => ({ ...s, view: { ...s.view, selectedId: n.id } })),
              },
              out ? h("img", { className: "turn__img", src: out.url, alt: n.id }) : null,
              h(
                "div",
                { className: "turn__head" },
                h("span", null, `turn ${n.turn}`),
                h("span", { className: "badge", "data-model": n.family }, n.family.toUpperCase()),
                n.hasSignature ? h("span", { className: "turn__sig", "data-ok": "" }, "sig ✓") : null
              ),
              h("div", { className: "turn__prompt" }, n.prompt)
            );
          })
        )
      );
    });
  }
}

// ── Filmstrip wheel-to-horizontal scroll + Gallery Grid overlay (G) ────────
let galleryOpen = false;
let galleryFilter = "all";
let galleryQuery = "";
const galleryOverlay = document.getElementById("gallery-overlay")!;
const galleryTitle = document.getElementById("gallery-title")!;
const gallerySearch = document.getElementById("gallery-search") as HTMLInputElement;
const galleryFilters = document.getElementById("gallery-filters")!;
const galleryGrid = document.getElementById("gallery-grid")!;
const btnGallery = document.getElementById("btn-gallery")!;
const btnGalleryClose = document.getElementById("gallery-close")!;
const btnFilmPrev = document.getElementById("film-prev")!;
const btnFilmNext = document.getElementById("film-next")!;

filmTrack.addEventListener(
  "wheel",
  (e: WheelEvent) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      filmTrack.scrollLeft += e.deltaY * 1.4;
    }
  },
  { passive: false }
);
btnFilmPrev.addEventListener("click", () => { filmTrack.scrollLeft -= 420; });
btnFilmNext.addEventListener("click", () => { filmTrack.scrollLeft += 420; });

function toggleGallery(force?: boolean): void {
  galleryOpen = force ?? !galleryOpen;
  galleryOverlay.hidden = !galleryOpen;
  btnGallery.setAttribute("aria-pressed", String(galleryOpen));
  if (galleryOpen) renderGalleryIfOpen(store.get());
}

btnGallery.addEventListener("click", () => toggleGallery());
btnGalleryClose.addEventListener("click", () => toggleGallery(false));
document.addEventListener("keydown", (e: KeyboardEvent) => {
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    if (e.key === "Escape" && galleryOpen) toggleGallery(false);
    return;
  }
  if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "g" || e.key === "G")) {
    e.preventDefault();
    toggleGallery();
  } else if (e.key === "Escape" && galleryOpen) {
    toggleGallery(false);
  }
});
gallerySearch.addEventListener("input", () => {
  galleryQuery = gallerySearch.value.trim().toLowerCase();
  renderGalleryIfOpen(store.get());
});

const GALLERY_FILTERS: Array<{ id: string; label: string; match: (g: Generation) => boolean }> = [
  { id: "all", label: "All", match: () => true },
  { id: "amir", label: "Amir Brands", match: (g) => g.id.startsWith("g_amir") || (g.presetId ?? "").startsWith("amir:") },
  { id: "atelier", label: "Atelier 2.5D", match: (g) => (g.presetId ?? "").startsWith("atelier:") },
  { id: "layered", label: "Layered SVG", match: (g) => g.layerMode === "vector" || g.layerMode === "raster-stack" || g.applied.task === "SVG_LAYERING" },
  { id: "nb3", label: "NB 3", match: (g) => g.family === "nb3" },
  { id: "pro", label: "NB Pro", match: (g) => g.family === "pro" },
  { id: "menu", label: "Menus", match: (g) => /menu|bistro|omakase|cocktail|pastry|coffee-board/i.test(`${g.id} ${g.presetId ?? ""} ${g.prompt}`) },
  { id: "web", label: "Websites", match: (g) => /web|landing|website|storefront|saas|ui/i.test(`${g.id} ${g.presetId ?? ""} ${g.prompt}`) },
  { id: "food", label: "Food", match: (g) => /food|meal|ramen|sushi|wagyu|pizza|croissant|burger|gelato|tiramisu|espresso/i.test(`${g.id} ${g.presetId ?? ""} ${g.prompt}`) },
  { id: "brand", label: "Branding", match: (g) => /brand|packaging|identity|bottle|stationery|box|tin|tote/i.test(`${g.id} ${g.presetId ?? ""} ${g.prompt}`) },
  { id: "ooh", label: "Ads / OOH", match: (g) => /billboard|ooh|bus|metro|storefront|poster|ad|campaign/i.test(`${g.id} ${g.presetId ?? ""} ${g.prompt}`) },
  { id: "alpha", label: "Alpha / SVG", match: (g) => g.applied.background === "TRANSPARENT" || g.layerMode === "vector" || g.layerMode === "raster-stack" || /svg|transparent|knolling|sticker/i.test(`${g.id} ${g.presetId ?? ""}`) },
];

function renderGalleryIfOpen(state: AppState): void {
  if (!galleryOpen) return;
  const all = state.gens.order.map((id) => state.gens.byId[id]).filter((g): g is Generation => Boolean(g));
  const activeF = GALLERY_FILTERS.find((f) => f.id === galleryFilter) ?? GALLERY_FILTERS[0]!;
  const filtered = all.filter((g) => {
    if (!activeF.match(g)) return false;
    if (!galleryQuery) return true;
    return `${g.id} ${g.presetId ?? ""} ${g.model} ${g.prompt}`.toLowerCase().includes(galleryQuery);
  });

  galleryTitle.textContent = `All Generations (${filtered.length} / ${all.length})`;
  galleryFilters.replaceChildren(
    ...GALLERY_FILTERS.map((f) =>
      h(
        "button",
        {
          className: "gallery__pill",
          type: "button",
          "aria-pressed": String(f.id === galleryFilter),
          onClick: () => {
            galleryFilter = f.id;
            renderGalleryIfOpen(store.get());
          },
        },
        f.label
      )
    )
  );

  galleryGrid.replaceChildren(
    ...filtered.map((g) => {
      const out = g.outputs.find((o) => o.kind === "raster") ?? g.outputs[0];
      const badge = g.family === "nb3" ? "NB 3" : g.family === "pro" ? "PRO" : g.family.toUpperCase();
      const title = (g.presetId || g.id).replace(/^g_base_/, "").replace(/_gemini-.*$/, "").replace(/[-_]+/g, " ");
      return h(
        "button",
        {
          className: "gcard",
          type: "button",
          "aria-selected": String(state.view.selectedId === g.id),
          onClick: () => {
            store.set((s) => ({ ...s, view: { ...s.view, selectedId: g.id } }));
            toggleGallery(false);
          },
        },
        h(
          "div",
          { className: "gcard__img" },
          out ? h("img", { src: out.url, alt: title, loading: "lazy" }) : null,
          h("span", { className: "gcard__badge" }, `${badge}${g.applied.background === "TRANSPARENT" ? " · α" : ""}${g.layerMode === "vector" ? " · SVG" : ""}`)
        ),
        h(
          "div",
          { className: "gcard__meta" },
          h("span", { className: "gcard__name" }, title),
          h("span", { className: "gcard__sub" }, g.prompt.slice(0, 80))
        )
      );
    })
  );
}

function renderInspector(state: AppState): void {
  const mode = state.view.mode;
  inspTitle.textContent = mode[0]!.toUpperCase() + mode.slice(1);
  const gen = state.view.selectedId ? state.gens.byId[state.view.selectedId] : undefined;

  // ── 1. INSPECT PANE ───────────────────────────────────────────────────────
  if (!gen) {
    inspInspect.replaceChildren(
      h("section", { className: "section" }, h("div", { className: "section__body" }, h("span", { className: "caps" }, "No generation selected")))
    );
  } else {
    const primary = gen.outputs.find((o) => o.kind === "raster") ?? gen.outputs[0];
    const svgOut = gen.outputs.find((o) => o.kind === "svg");
    setChildren(inspInspect,
      gen.warnings.length
        ? h(
            "section",
            { className: "section" },
            h(
              "div",
              { className: "section__body" },
              ...gen.warnings.map((w) =>
                h("div", { className: "banner", "data-tone": "amber" }, h("div", { className: "banner__title" }, w.code), h("div", { className: "banner__body" }, w.message))
              )
            )
          )
        : null,
      h(
        "section",
        { className: "section" },
        h("div", { className: "section__head" }, h("span", { className: "caps" }, "Generation")),
        h(
          "div",
          { className: "section__body" },
          h(
            "dl",
            { className: "kv" },
            h("dt", null, "model"),
            h("dd", null, h("span", { className: "badge", "data-model": gen.family }, gen.family.toUpperCase()), " ", gen.model),
            h("dt", null, "size"),
            h("dd", null, primary ? `${primary.w}×${primary.h} (${fmtBytes(primary.bytes)})` : "—"),
            h("dt", null, "format"),
            h("dd", null, svgOut ? "SVG + PNG" : primary?.mime.replace("image/", "").toUpperCase() ?? "—"),
            h("dt", null, "latency"),
            h("dd", null, `ttfb ${fmtMs(gen.timing.ttfbMs)} · total ${fmtMs(gen.timing.totalMs)}`),
            h("dt", null, "cost"),
            h("dd", { style: "color:var(--amber)" }, `${fmtCost(gen.costUsd)} est.`),
            h("dt", null, "applied"),
            h("dd", null, `${gen.applied.imageSize ?? "2K"} · ${gen.applied.background ?? "AUTO"} · ${gen.applied.task ?? "DEFAULT"}`),
            h("dt", null, "thinking"),
            h("dd", null, gen.applied.thinkingLevel ?? "HIGH")
          )
        )
      ),
      h(
        "section",
        { className: "section" },
        h("div", { className: "section__head" }, h("span", { className: "caps" }, "Prompt")),
        h(
          "div",
          { className: "section__body" },
          h(
            "div",
            { className: "readout" },
            gen.prompt.slice(0, 320) + (gen.prompt.length > 320 ? "…" : ""),
            h(
              "button",
              {
                className: "btn btn--ghost btn--sm btn--icon readout__copy",
                type: "button",
                "data-tip": "Copy prompt",
                onClick: () => {
                  navigator.clipboard.writeText(gen.prompt);
                  toast("Prompt copied", "ok");
                },
              },
              icon("copy", "sm")
            )
          )
        )
      ),
      gen.grounding?.length
        ? h(
            "section",
            { className: "section" },
            h("div", { className: "section__head" }, h("span", { className: "caps" }, "Sources")),
            h(
              "div",
              { className: "section__body sources" },
              ...gen.grounding.map((src) =>
                h("a", { className: "source", href: src.uri, target: "_blank", rel: "noopener" }, src.title)
              )
            )
          )
        : null,
      h(
        "section",
        { className: "section" },
        h("div", { className: "section__head" }, h("span", { className: "caps" }, "Actions")),
        h(
          "div",
          { className: "section__body" },
          h(
            "div",
            { className: "actions" },
            h("button", { className: "btn btn--sm", type: "button", onClick: () => fireUpscale(gen, "4K") }, icon("arrow-up-to-line", "sm"), "Upscale 4K"),
            h("button", { className: "btn btn--sm", type: "button", onClick: () => fireUpscale(gen, "8K") }, icon("arrow-up-to-line", "sm"), "Upscale 8K"),
            h(
              "button",
              {
                className: "btn btn--sm",
                type: "button",
                onClick: () => primary && triggerDownload(primary.url, `${gen.id}.${primary.mime.includes("jpeg") ? "jpg" : "png"}`),
              },
              icon("download", "sm"),
              "PNG"
            ),
            h(
              "button",
              {
                className: "btn btn--sm",
                type: "button",
                "aria-disabled": String(!svgOut),
                onClick: () => svgOut && triggerDownload(svgOut.url, `${gen.id}.svg`),
              },
              icon("download", "sm"),
              "SVG"
            ),
            h(
              "button",
              {
                className: "btn btn--sm",
                type: "button",
                onClick: () => {
                  store.set((s) => ({ ...s, compose: { ...s.compose, parentId: gen.id } }));
                  promptInput.focus();
                  toast(`Iterating from ${shortId(gen.id)}`, "ok");
                },
              },
              icon("corner-down-right", "sm"),
              "Iterate"
            ),
            h(
              "button",
              {
                className: "btn btn--sm",
                type: "button",
                onClick: () => addGenUrlAsRef(gen, "BASE_IMAGE"),
              },
              icon("image-plus", "sm"),
              "Use base"
            ),
            h(
              "button",
              {
                className: "btn btn--sm btn--span",
                type: "button",
                onClick: () => {
                  store.set((s) => ({
                    ...s,
                    view: { ...s.view, mode: "compare", compare: { ...s.view.compare, a: gen.id, activeSlot: "b" } },
                  }));
                  toast("Set as A — click any filmstrip item for B", "ok");
                },
              },
              icon("split", "sm"),
              "Compare A/B…"
            ),
            h(
              "button",
              {
                className: "btn btn--danger btn--sm btn--span",
                type: "button",
                onClick: async () => {
                  await deleteGen(gen.id);
                  store.set((s) => {
                    const order = s.gens.order.filter((id) => id !== gen.id);
                    const byId = { ...s.gens.byId };
                    delete byId[gen.id];
                    return { ...s, gens: { byId, order }, view: { ...s.view, selectedId: order[0] } };
                  });
                  toast("Moved to .trash", "amber");
                },
              },
              icon("trash-2", "sm"),
              "Delete"
            )
          )
        )
      )
    );
  }

  // ── 2. MASK & ANNOTATE PANE ───────────────────────────────────────────────
  const cov = stage.mask.getCoveragePct();
  const isAnno = state.view.maskMode === "annotate";
  inspMask.replaceChildren(
    h(
      "section",
      { className: "section" },
      h(
        "div",
        { className: "section__body" },
        h(
          "div",
          { className: "seg", role: "radiogroup" },
          h(
            "button",
            {
              type: "button",
              role: "radio",
              "aria-checked": String(!isAnno),
              onClick: () => store.set((s) => ({ ...s, view: { ...s.view, maskMode: "mask", tool: "brush" } })),
            },
            "Binary Mask"
          ),
          h(
            "button",
            {
              type: "button",
              role: "radio",
              "aria-checked": String(isAnno),
              onClick: () => store.set((s) => ({ ...s, view: { ...s.view, maskMode: "annotate", tool: "box" } })),
            },
            "Red-Box"
          )
        ),
        !isAnno
          ? h(
              "div",
              { className: "field" },
              h("div", { className: "field__label" }, h("span", { className: "caps" }, "Brush size"), h("span", { className: "field__value" }, `${state.view.brush}px`)),
              h("input", {
                className: "range",
                type: "range",
                min: "8",
                max: "240",
                value: String(state.view.brush),
                onInput: (e: Event) => store.set((s) => ({ ...s, view: { ...s.view, brush: Number((e.target as HTMLInputElement).value) } })),
              }),
              h(
                "div",
                { className: "seg", role: "radiogroup" },
                h(
                  "button",
                  {
                    type: "button",
                    role: "radio",
                    "aria-checked": String(state.view.maskView === "overlay"),
                    onClick: () => store.set((s) => ({ ...s, view: { ...s.view, maskView: "overlay" } })),
                  },
                  "Overlay"
                ),
                h(
                  "button",
                  {
                    type: "button",
                    role: "radio",
                    "aria-checked": String(state.view.maskView === "binary"),
                    onClick: () => store.set((s) => ({ ...s, view: { ...s.view, maskView: "binary" } })),
                  },
                  "Binary (M)"
                )
              ),
              h(
                "div",
                { className: "coverage" },
                h("div", { className: "field__label" }, h("span", { className: "caps" }, "Masked"), h("span", { className: "field__value" }, `${cov.toFixed(1)}%`)),
                h("div", { className: "coverage__bar", style: `--pct:${cov.toFixed(1)}%` })
              ),
              h(
                "div",
                { className: "actions" },
                h("button", { className: "btn btn--sm", type: "button", onClick: () => stage.mask.invert() }, icon("flip-horizontal", "sm"), "Invert"),
                h("button", { className: "btn btn--sm", type: "button", onClick: () => stage.mask.clearMask() }, icon("trash-2", "sm"), "Clear")
              )
            )
          : h(
              "div",
              { className: "field" },
              h("div", { className: "field__label" }, h("span", { className: "caps" }, "Callouts"), h("span", { className: "field__value" }, String(stage.mask.shapes.length))),
              ...stage.mask.shapes.map((sh) =>
                h(
                  "div",
                  { className: "layer-row" },
                  h("span", { className: "badge", style: "--c:#FF2D2D" }, `#${sh.n}`),
                  h("span", { className: "layer-row__name" }, sh.kind === "box" ? "Red Box" : "Red Arrow"),
                  h("button", { className: "btn btn--ghost btn--sm btn--icon", type: "button", onClick: () => stage.mask.removeShape(sh.n) }, icon("x", "sm"))
                )
              ),
              stage.mask.shapes.length
                ? h("button", { className: "btn btn--sm btn--block", type: "button", onClick: () => stage.mask.clearShapes() }, "Clear annotations")
                : h("span", { className: "toggle-row__hint" }, "Drag on canvas with R (Box) or A (Arrow)")
            ),
        h(
          "div",
          { className: "field" },
          h("div", { className: "field__label" }, h("span", { className: "caps" }, "Edit prompt")),
          h("textarea", {
            className: "input",
            rows: "4",
            placeholder: isAnno ? "1: Replace wristwatch with gold chronograph\n2: Add subtle steam to mug" : "What changes inside the painted mask?",
            value: isAnno ? annoPromptValue : maskPromptValue,
            onInput: (e: Event) => {
              const v = (e.target as HTMLTextAreaElement).value;
              if (isAnno) annoPromptValue = v;
              else maskPromptValue = v;
            },
          })
        ),
        h(
          "button",
          { className: "btn btn--primary btn--block", type: "button", onClick: () => fireMaskOrAnnoEdit() },
          icon("sparkles", "sm"),
          isAnno ? "Apply Red-Box Edit" : "Apply Mask Edit"
        ),
        h(
          "span",
          { className: "toggle-row__hint" },
          isAnno
            ? "Sends clean BASE_IMAGE + flattened red annotations (works on NB 2.1 & NB 3)"
            : "Sends exact pixel-matched BASE_IMAGE + binary MASK (SDK v3.8.0)"
        )
      )
    )
  );

  // ── 3. SVG LAYERS PANE ────────────────────────────────────────────────────
  const hasSvg = stage.hasSvgLoaded();
  if (!hasSvg && gen) {
    inspLayers.replaceChildren(
      h(
        "section",
        { className: "section" },
        h(
          "div",
          { className: "section__body" },
          h(
            "div",
            { className: "banner", "data-tone": "amber" },
            h("div", { className: "banner__title" }, "No vector layers — raster output"),
            h("div", { className: "banner__body" }, "NB 2.1 returns rasters. Use NB 3 SVG_LAYERING or wrap this image as a locked base layer to add editable vector text & export layered SVG."),
            h(
              "div",
              { className: "banner__actions" },
              h(
                "button",
                {
                  className: "btn btn--primary btn--sm",
                  type: "button",
                  onClick: () => stage.enableRasterOverlay(gen),
                },
                "Edit as overlay"
              ),
              h(
                "button",
                {
                  className: "btn btn--sm",
                  type: "button",
                  onClick: () => {
                    store.set((s) => ({
                      ...s,
                      compose: { ...s.compose, config: { ...s.compose.config, task: "SVG_LAYERING", background: "TRANSPARENT" } },
                    }));
                    fireGenerate();
                  },
                },
                "Retry SVG_LAYERING"
              )
            )
          )
        )
      )
    );
  } else if (hasSvg) {
    const items = stage.layers.getLayers();
    const selEl = stage.layers.getSelected();
    const fillVal = selEl?.getAttribute("fill") || "#EFFE4B";
    const strokeVal = selEl?.getAttribute("stroke") || "#000000";
    const opVal = selEl?.getAttribute("opacity") || "1";

    setChildren(inspLayers,
      h(
        "section",
        { className: "section" },
        h("div", { className: "section__head" }, h("span", { className: "caps" }, `Layers (${items.length})`)),
        h(
          "div",
          { className: "section__body layers" },
          ...items.map((item) =>
            h(
              "div",
              {
                className: "layer-row",
                "aria-selected": String(stage.layers.selectedId === item.id),
                "data-hidden": item.hidden ? "" : null,
                "data-locked": item.locked ? "" : null,
                onClick: () => stage.layers.select(item.id),
              },
              h(
                "button",
                {
                  className: "layer-row__eye",
                  type: "button",
                  onClick: (e: MouseEvent) => {
                    e.stopPropagation();
                    if (e.altKey) stage.layers.toggleSolo(item.id);
                    else stage.layers.toggleHidden(item.id);
                  },
                },
                icon(item.hidden ? "eye-off" : "eye", "sm")
              ),
              h("span", { className: "layer-row__type" }, icon(item.tag === "text" ? "type" : item.tag === "image" ? "image" : item.tag === "g" ? "group" : "pen-tool", "sm")),
              h("span", { className: "layer-row__name" }, item.id),
              h(
                "button",
                {
                  className: "layer-row__solo",
                  type: "button",
                  "aria-pressed": String(item.solo),
                  onClick: (e: MouseEvent) => {
                    e.stopPropagation();
                    stage.layers.toggleSolo(item.id);
                  },
                },
                "S"
              )
            )
          )
        )
      ),
      selEl && !selEl.hasAttribute("data-bs-locked")
        ? h(
            "section",
            { className: "section" },
            h("div", { className: "section__head" }, h("span", { className: "caps" }, "Selection")),
            h(
              "div",
              { className: "section__body props" },
              selEl.tagName.toLowerCase() === "text"
                ? h(
                    "div",
                    { className: "prop" },
                    h("span", { className: "prop__label" }, "Text"),
                    h("input", {
                      className: "input input--sm",
                      value: selEl.textContent ?? "",
                      onInput: (e: Event) => stage.layers.setTextContent(selEl.id, (e.target as HTMLInputElement).value),
                    })
                  )
                : null,
              h(
                "div",
                { className: "prop" },
                h("span", { className: "prop__label" }, "Fill"),
                h(
                  "div",
                  { className: "prop__ctl" },
                  h("input", {
                    type: "color",
                    value: fillVal.startsWith("#") ? fillVal : "#EFFE4B",
                    onInput: (e: Event) => stage.layers.setAttr(selEl.id, "fill", (e.target as HTMLInputElement).value),
                  }),
                  h("input", {
                    className: "input input--mono input--sm",
                    value: fillVal,
                    onChange: (e: Event) => stage.layers.setAttr(selEl.id, "fill", (e.target as HTMLInputElement).value),
                  })
                )
              ),
              h(
                "div",
                { className: "prop" },
                h("span", { className: "prop__label" }, "Stroke"),
                h(
                  "div",
                  { className: "prop__ctl" },
                  h("input", {
                    type: "color",
                    value: strokeVal.startsWith("#") ? strokeVal : "#000000",
                    onInput: (e: Event) => stage.layers.setAttr(selEl.id, "stroke", (e.target as HTMLInputElement).value),
                  }),
                  h("input", {
                    className: "input input--mono input--sm",
                    value: strokeVal,
                    onChange: (e: Event) => stage.layers.setAttr(selEl.id, "stroke", (e.target as HTMLInputElement).value),
                  })
                )
              ),
              h(
                "div",
                { className: "prop" },
                h("span", { className: "prop__label" }, "Opacity"),
                h("input", {
                  className: "range",
                  type: "range",
                  min: "0",
                  max: "1",
                  step: "0.05",
                  value: opVal,
                  onInput: (e: Event) => stage.layers.setAttr(selEl.id, "opacity", (e.target as HTMLInputElement).value),
                })
              ),
              h(
                "div",
                { className: "actions" },
                h("button", { className: "btn btn--sm", type: "button", onClick: () => stage.layers.moveZ(selEl.id, "up") }, "Bring up"),
                h("button", { className: "btn btn--sm", type: "button", onClick: () => stage.layers.moveZ(selEl.id, "down") }, "Send down"),
                h("button", { className: "btn btn--danger btn--sm btn--span", type: "button", onClick: () => stage.layers.deleteSelected() }, "Delete layer")
              )
            )
          )
        : null,
      h(
        "section",
        { className: "section" },
        h("div", { className: "section__head" }, h("span", { className: "caps" }, "Export Document")),
        h(
          "div",
          { className: "section__body actions" },
          h(
            "button",
            {
              className: "btn btn--primary btn--sm btn--span",
              type: "button",
              onClick: async () => {
                const svg = await stage.layers.exportCleanSvg();
                const blob = new Blob([svg], { type: "image/svg+xml" });
                triggerDownload(URL.createObjectURL(blob), `${gen?.id ?? "banana"}.svg`);
                if (gen) {
                  const previewPng = await stage.layers.exportPng(1);
                  const derived = await deriveGeneration(gen.id, { kind: "svg", data: svg, previewPng });
                  store.set((s) => ({
                    ...s,
                    gens: { byId: { ...s.gens.byId, [derived.id]: derived }, order: [derived.id, ...s.gens.order] },
                  }));
                  toast("Exported Figma-ready SVG & saved to filmstrip", "ok");
                }
              },
            },
            icon("download", "sm"),
            "Export Figma SVG"
          ),
          h(
            "button",
            {
              className: "btn btn--sm",
              type: "button",
              onClick: async () => triggerDownload(await stage.layers.exportPng(1), `${gen?.id ?? "banana"}_1x.png`),
            },
            "PNG 1×"
          ),
          h(
            "button",
            {
              className: "btn btn--sm",
              type: "button",
              onClick: async () => triggerDownload(await stage.layers.exportPng(2), `${gen?.id ?? "banana"}_2x.png`),
            },
            "PNG 2×"
          )
        )
      )
    );
  }

  // ── 4. COMPARE PANE ───────────────────────────────────────────────────────
  const genA = state.view.compare.a ? state.gens.byId[state.view.compare.a] : gen;
  const genB = state.view.compare.b ? state.gens.byId[state.view.compare.b] : undefined;
  const slotCard = (side: "a" | "b", g: Generation | undefined) => {
    const out = g?.outputs.find((o) => o.kind === "raster");
    return h(
      "button",
      {
        className: "slot",
        type: "button",
        "data-active": state.view.compare.activeSlot === side ? "" : null,
        "data-model": g?.family ?? "custom",
        onClick: () => store.set((s) => ({ ...s, view: { ...s.view, compare: { ...s.view.compare, activeSlot: side } } })),
      },
      h("span", { className: "slot__side" }, side.toUpperCase()),
      out ? h("img", { className: "slot__thumb", src: out.url, alt: side }) : h("div", { className: "slot__empty" }, "Pick from strip"),
      h(
        "div",
        { className: "slot__meta" },
        h("div", { className: "mono", style: "font-size:var(--t-meta)" }, g ? g.model : "Empty slot"),
        g
          ? h("div", { className: "slot__pills" }, h("span", { className: "pill" }, fmtMs(g.timing.totalMs)), h("span", { className: "pill pill--cost" }, fmtCost(g.costUsd)))
          : null
      )
    );
  };

  setChildren(inspCompare,
    h(
      "section",
      { className: "section" },
      h("div", { className: "section__head" }, h("span", { className: "caps" }, "Slots")),
      h(
        "div",
        { className: "section__body slots" },
        slotCard("a", genA),
        slotCard("b", genB),
        h(
          "button",
          {
            className: "btn btn--sm btn--block",
            type: "button",
            onClick: () =>
              store.set((s) => ({
                ...s,
                view: { ...s.view, compare: { ...s.view.compare, a: s.view.compare.b, b: s.view.compare.a } },
              })),
          },
          icon("arrow-left-right", "sm"),
          "Swap A / B"
        )
      )
    ),
    h(
      "section",
      { className: "section" },
      h("div", { className: "section__head" }, h("span", { className: "caps" }, "View")),
      h(
        "div",
        { className: "section__body" },
        h(
          "div",
          { className: "seg", role: "radiogroup" },
          h(
            "button",
            {
              type: "button",
              role: "radio",
              "aria-checked": String(state.view.compare.view === "wipe"),
              onClick: () => store.set((s) => ({ ...s, view: { ...s.view, compare: { ...s.view.compare, view: "wipe" } } })),
            },
            "Wipe"
          ),
          h(
            "button",
            {
              type: "button",
              role: "radio",
              "aria-checked": String(state.view.compare.view === "diff"),
              onClick: () => store.set((s) => ({ ...s, view: { ...s.view, compare: { ...s.view.compare, view: "diff" } } })),
            },
            "Difference (D)"
          )
        ),
        h(
          "div",
          { className: "toggle-row" },
          h("div", { className: "toggle-row__text" }, h("span", { className: "toggle-row__title" }, "On-canvas labels")),
          h("button", {
            className: "switch",
            type: "button",
            role: "switch",
            "aria-checked": String(state.view.compare.labels),
            onClick: () =>
              store.set((s) => ({
                ...s,
                view: { ...s.view, compare: { ...s.view.compare, labels: !s.view.compare.labels } },
              })),
          })
        )
      )
    ),
    genA && genB
      ? h(
          "section",
          { className: "section" },
          h("div", { className: "section__head" }, h("span", { className: "caps" }, "Delta (B vs A)")),
          h(
            "div",
            { className: "section__body" },
            h(
              "dl",
              { className: "kv" },
              h("dt", null, "latency"),
              h("dd", { style: genB.timing.totalMs < genA.timing.totalMs ? "color:var(--banana)" : "" }, `${((genB.timing.totalMs - genA.timing.totalMs) / 1000).toFixed(1)}s`),
              h("dt", null, "A size"),
              h("dd", null, genA.outputs[0] ? `${genA.outputs[0].w}×${genA.outputs[0].h}` : "—"),
              h("dt", null, "B size"),
              h("dd", null, genB.outputs[0] ? `${genB.outputs[0].w}×${genB.outputs[0].h}` : "—")
            )
          )
        )
      : null
  );
}

function renderAll(state: AppState): void {
  appEl.setAttribute("data-mode", state.view.mode);
  appEl.setAttribute("data-left", state.ui.left);
  appEl.setAttribute("data-right", state.ui.right);
  if (!state.ui.chrome) appEl.setAttribute("data-chrome", "off");
  else appEl.removeAttribute("data-chrome");

  if (state.ui.camera) document.documentElement.setAttribute("data-camera", "");
  else document.documentElement.removeAttribute("data-camera");
  btnCamera.setAttribute("aria-pressed", String(state.ui.camera));

  document.querySelectorAll<HTMLButtonElement>("#modebar [role='tab']").forEach((btn) => {
    btn.setAttribute("aria-selected", String(btn.dataset.mode === state.view.mode));
  });

  sheetScrim.hidden = !state.ui.sheet;
  renderLeftRail(state);
  stage.render(state);
  renderFilmstrip(state);
  renderInspector(state);
}

// ── Wire Static Event Listeners ─────────────────────────────────────────────
modelPicker.addEventListener("click", () => {
  const open = !modelMenu.hidden;
  modelMenu.hidden = open;
  modelPicker.setAttribute("aria-expanded", String(!open));
});
customModelInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    const val = customModelInput.value.trim();
    if (val) store.set((s) => ({ ...s, compose: { ...s.compose, model: val } }));
    customModelInput.hidden = true;
  }
});

presetTrigger.addEventListener("click", () => store.set((s) => ({ ...s, ui: { ...s.ui, presets: !s.ui.presets } })));
document.getElementById("preset-close")!.addEventListener("click", () => store.set((s) => ({ ...s, ui: { ...s.ui, presets: false } })));
document.getElementById("chain-detach")!.addEventListener("click", () => store.set((s) => ({ ...s, compose: { ...s.compose, parentId: undefined } })));
btnChain.addEventListener("click", () => store.set((s) => ({ ...s, ui: { ...s.ui, chain: !s.ui.chain } })));
document.getElementById("chain-close")!.addEventListener("click", () => store.set((s) => ({ ...s, ui: { ...s.ui, chain: false } })));
btnCamera.addEventListener("click", () => store.set((s) => ({ ...s, ui: { ...s.ui, camera: !s.ui.camera } })));
document.getElementById("btn-keys")!.addEventListener("click", () => {
  renderShortcutSheet(sheetDialog, () => store.set((s) => ({ ...s, ui: { ...s.ui, sheet: false } })));
  store.set((s) => ({ ...s, ui: { ...s.ui, sheet: !s.ui.sheet } }));
});
sheetScrim.addEventListener("click", (e) => {
  if (e.target === sheetScrim) store.set((s) => ({ ...s, ui: { ...s.ui, sheet: false } }));
});

promptInput.addEventListener("input", () => store.set((s) => ({ ...s, compose: { ...s.compose, prompt: promptInput.value } })));
// Tab jumps to next [bracket] placeholder in preset scaffolds
promptInput.addEventListener("keydown", (e) => {
  if (e.key !== "Tab") return;
  const text = promptInput.value;
  const start = promptInput.selectionEnd;
  const match = text.slice(start).match(/\[[^\]]+\]/) ?? text.match(/\[[^\]]+\]/);
  if (!match || match.index === undefined) return;
  e.preventDefault();
  const offset = text.slice(start).includes(match[0]) ? start + match.index : match.index;
  promptInput.setSelectionRange(offset, offset + match[0].length);
});

refDropzone.addEventListener("click", () => {
  delete refFileInput.dataset.role;
  refFileInput.click();
});
refFileInput.addEventListener("change", () => {
  if (refFileInput.files?.length) {
    addFilesAsRefs(refFileInput.files, (refFileInput.dataset.role as Role) || "IDENTITY");
    refFileInput.value = "";
  }
});

// Drag & Drop files OR filmstrip thumbs onto Left Rail
const railLeft = document.getElementById("rail-left")!;
const dropveil = document.getElementById("dropveil")!;
railLeft.addEventListener("dragover", (e) => {
  e.preventDefault();
  railLeft.setAttribute("data-dragover", "");
  dropveil.hidden = false;
});
railLeft.addEventListener("dragleave", () => {
  railLeft.removeAttribute("data-dragover");
  dropveil.hidden = true;
});
railLeft.addEventListener("drop", (e) => {
  e.preventDefault();
  railLeft.removeAttribute("data-dragover");
  dropveil.hidden = true;
  const genId = e.dataTransfer?.getData("text/gen-id");
  if (genId) {
    const g = store.get().gens.byId[genId];
    if (g) addGenUrlAsRef(g, "IDENTITY");
    return;
  }
  if (e.dataTransfer?.files.length) addFilesAsRefs(e.dataTransfer.files);
});

// Paste image (⌘V) anywhere as a reference
window.addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
  if (files.length) {
    e.preventDefault();
    addFilesAsRefs(files);
  }
});

document.querySelectorAll<HTMLButtonElement>("#modebar [role='tab']").forEach((btn) => {
  btn.addEventListener("click", () => setMode(btn.dataset.mode as StudioMode));
});

btnGenerate.addEventListener("click", () => fireGenerate());
btnRace.addEventListener("click", () => fireRace());

// ── Keyboard Shortcuts (DESIGN_SPEC §1.9) ───────────────────────────────────
registerShortcuts([
  { combo: "cmd+enter", keys: ["⌘", "↵"], label: "Generate", scope: "global", group: "Global", run: () => fireGenerate() },
  { combo: "alt+cmd+enter", keys: ["⌥", "⌘", "↵"], label: "A/B Race", scope: "global", group: "Global", run: () => fireRace() },
  {
    combo: "escape",
    keys: ["Esc"],
    label: "Cancel / close",
    scope: "global",
    group: "Global",
    run: () => {
      if (activeAborts.size) {
        activeAborts.forEach((ac) => ac.abort());
        return;
      }
      modelMenu.hidden = true;
      store.set((s) => ({ ...s, ui: { ...s.ui, presets: false, chain: false, sheet: false } }));
    },
  },
  {
    combo: "/",
    keys: ["/"],
    label: "Focus prompt",
    scope: "global",
    group: "Global",
    run: () => {
      store.set((s) => ({ ...s, ui: { ...s.ui, left: "open" } }));
      promptInput.focus();
    },
  },
  { combo: "p", keys: ["P"], label: "Use cases", scope: "global", group: "Global", run: () => store.set((s) => ({ ...s, ui: { ...s.ui, presets: !s.ui.presets } })) },
  { combo: "1", keys: ["1"], label: "Inspect", scope: "global", group: "Global", run: () => setMode("inspect") },
  { combo: "2", keys: ["2"], label: "Mask & Annotate", scope: "global", group: "Global", run: () => setMode("mask") },
  { combo: "3", keys: ["3"], label: "SVG Layers", scope: "global", group: "Global", run: () => setMode("layers") },
  { combo: "4", keys: ["4"], label: "Compare A/B", scope: "global", group: "Global", run: () => setMode("compare") },
  {
    combo: "left",
    keys: ["←"],
    label: "Previous gen",
    scope: "global",
    group: "Global",
    run: () => {
      const s = store.get();
      const idx = s.gens.order.indexOf(s.view.selectedId ?? "");
      if (idx > 0) store.set((st) => ({ ...st, view: { ...st.view, selectedId: st.gens.order[idx - 1] } }));
    },
  },
  {
    combo: "right",
    keys: ["→"],
    label: "Next gen",
    scope: "global",
    group: "Global",
    run: () => {
      const s = store.get();
      const idx = s.gens.order.indexOf(s.view.selectedId ?? "");
      if (idx >= 0 && idx < s.gens.order.length - 1) store.set((st) => ({ ...st, view: { ...st.view, selectedId: st.gens.order[idx + 1] } }));
    },
  },
  { combo: "cmd+[", keys: ["⌘", "["], label: "Toggle left rail", scope: "global", group: "Global", run: () => store.set((s) => ({ ...s, ui: { ...s.ui, left: s.ui.left === "open" ? "closed" : "open" } })) },
  { combo: "cmd+]", keys: ["⌘", "]"], label: "Toggle right rail", scope: "global", group: "Global", run: () => store.set((s) => ({ ...s, ui: { ...s.ui, right: s.ui.right === "open" ? "closed" : "open" } })) },
  { combo: "\\", keys: ["\\"], label: "Clean B-roll canvas", scope: "global", group: "Global", run: () => store.set((s) => ({ ...s, ui: { ...s.ui, chrome: !s.ui.chrome } })) },
  { combo: "shift+c", keys: ["⇧", "C"], label: "Camera mode", scope: "global", group: "Global", run: () => store.set((s) => ({ ...s, ui: { ...s.ui, camera: !s.ui.camera } })) },
  { combo: "j", keys: ["J"], label: "Chain drawer", scope: "global", group: "Global", run: () => store.set((s) => ({ ...s, ui: { ...s.ui, chain: !s.ui.chain } })) },
  {
    combo: "?",
    keys: ["?"],
    label: "Shortcuts",
    scope: "global",
    group: "Global",
    run: () => {
      renderShortcutSheet(sheetDialog, () => store.set((s) => ({ ...s, ui: { ...s.ui, sheet: false } })));
      store.set((s) => ({ ...s, ui: { ...s.ui, sheet: !s.ui.sheet } }));
    },
  },
  // View
  { combo: "cmd+0", keys: ["⌘", "0"], label: "Fit canvas", scope: "global", group: "View", run: () => stage.viewport.fit() },
  { combo: "cmd+1", keys: ["⌘", "1"], label: "Zoom 100%", scope: "global", group: "View", run: () => stage.viewport.setZoom(1) },
  { combo: "cmd+2", keys: ["⌘", "2"], label: "Zoom 200%", scope: "global", group: "View", run: () => stage.viewport.setZoom(2) },
  {
    combo: "t",
    keys: ["T"],
    label: "Cycle backdrop",
    scope: "inspect",
    group: "View",
    run: () => {
      const order: Backdrop[] = ["checker", "obsidian", "white", "gray"];
      store.set((s) => ({ ...s, view: { ...s.view, backdrop: order[(order.indexOf(s.view.backdrop) + 1) % order.length]! } }));
    },
  },
  // Inspect
  { combo: "q", keys: ["Q"], label: "200% Loupe", scope: "inspect", group: "Inspect", run: () => store.set((s) => ({ ...s, view: { ...s.view, loupe: !s.view.loupe, tool: !s.view.loupe ? "loupe" : "move" } })) },
  // Mask
  { combo: "b", keys: ["B"], label: "Brush", scope: "mask", group: "Mask", run: () => store.set((s) => ({ ...s, view: { ...s.view, maskMode: "mask", tool: "brush" } })) },
  { combo: "e", keys: ["E"], label: "Eraser", scope: "mask", group: "Mask", run: () => store.set((s) => ({ ...s, view: { ...s.view, maskMode: "mask", tool: "eraser" } })) },
  { combo: "r", keys: ["R"], label: "Red box", scope: "mask", group: "Mask", run: () => store.set((s) => ({ ...s, view: { ...s.view, maskMode: "annotate", tool: "box" } })) },
  { combo: "a", keys: ["A"], label: "Red arrow", scope: "mask", group: "Mask", run: () => store.set((s) => ({ ...s, view: { ...s.view, maskMode: "annotate", tool: "arrow" } })) },
  { combo: "[", keys: ["["], label: "Smaller brush", scope: "mask", group: "Mask", run: () => store.set((s) => ({ ...s, view: { ...s.view, brush: Math.max(8, s.view.brush - 12) } })) },
  { combo: "]", keys: ["]"], label: "Larger brush", scope: "mask", group: "Mask", run: () => store.set((s) => ({ ...s, view: { ...s.view, brush: Math.min(240, s.view.brush + 12) } })) },
  { combo: "x", keys: ["X"], label: "Invert mask", scope: "mask", group: "Mask", run: () => stage.mask.invert() },
  { combo: "m", keys: ["M"], label: "Overlay / Binary", scope: "mask", group: "Mask", run: () => store.set((s) => ({ ...s, view: { ...s.view, maskView: s.view.maskView === "overlay" ? "binary" : "overlay" } })) },
  { combo: "cmd+z", keys: ["⌘", "Z"], label: "Undo mask", scope: "mask", group: "Mask", run: () => stage.mask.undo() },
  // Layers
  { combo: "v", keys: ["V"], label: "Select / Move", scope: "layers", group: "Layers", run: () => store.set((s) => ({ ...s, view: { ...s.view, tool: "select" } })) },
  { combo: "t", keys: ["T"], label: "Add text layer", scope: "layers", group: "Layers", run: () => store.set((s) => ({ ...s, view: { ...s.view, tool: "text" } })) },
  { combo: "cmd+z", keys: ["⌘", "Z"], label: "Undo layer", scope: "layers", group: "Layers", run: () => stage.layers.undo() },
  { combo: "shift+cmd+z", keys: ["⇧", "⌘", "Z"], label: "Redo layer", scope: "layers", group: "Layers", run: () => stage.layers.redo() },
  // Compare
  {
    combo: "s",
    keys: ["S"],
    label: "Swap A/B",
    scope: "compare",
    group: "Compare",
    run: () => store.set((s) => ({ ...s, view: { ...s.view, compare: { ...s.view.compare, a: s.view.compare.b, b: s.view.compare.a } } })),
  },
  {
    combo: "d",
    keys: ["D"],
    label: "Wipe / Diff",
    scope: "compare",
    group: "Compare",
    run: () => store.set((s) => ({ ...s, view: { ...s.view, compare: { ...s.view.compare, view: s.view.compare.view === "wipe" ? "diff" : "wipe" } } })),
  },
]);

mountKeys(store);
store.subscribe((s) => s, (s) => renderAll(s));

// ── Boot ────────────────────────────────────────────────────────────────────
async function boot() {
  const [health, models, presets, gensRes] = await Promise.all([
    fetchHealth(),
    fetchModels(),
    fetchPresets(),
    fetchGenerations(500),
  ]);

  keyDot.setAttribute("data-state", health.keyPresent ? "ok" : "missing");
  keyDot.setAttribute("data-tip", health.keyPresent ? `GEMINI_API_KEY · ${health.keySource}` : "GEMINI_API_KEY missing");

  const defaultModel =
    models.find((m) => m.family === "nb3" && m.available)?.id ??
    models.find((m) => m.family === "nb21" && m.available)?.id ??
    "gemini-nano-banana-2.1";

  const byId: Record<string, Generation> = {};
  const order: string[] = [];
  for (const g of gensRes.items) {
    byId[g.id] = g;
    order.push(g.id);
  }

  const wantedGen = new URLSearchParams(location.search).get("gen");
  const initialSelected = wantedGen && byId[wantedGen] ? wantedGen : order[0];

  store.set((s) => ({
    ...s,
    session: {
      keyState: health.keyPresent ? "ok" : "missing",
      keySource: health.keySource,
      sdkVersion: health.sdkVersion,
      models,
      presets,
    },
    compose: { ...s.compose, model: defaultModel },
    gens: { byId, order },
    view: {
      ...s.view,
      selectedId: initialSelected,
      compare: { ...s.view.compare, a: order[1] ?? order[0], b: initialSelected },
    },
  }));
}

boot();
