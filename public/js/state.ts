import type {
  GenConfig,
  Generation,
  ModelInfo,
  PresetDef,
  RefInput,
} from "../../shared/contract.ts";

export type StudioMode = "inspect" | "mask" | "layers" | "compare";
export type Backdrop = "checker" | "obsidian" | "white" | "gray";

export interface ComposeRef extends RefInput {
  url: string;
  w: number;
  h: number;
}

export interface RunningJob {
  clientJobId: string;
  model: string;
  status: "running" | "done" | "error";
  startedAt: number;
  thoughts: string[];
  genId?: string;
  raceId?: string;
  error?: string;
  aspectRatio?: string;
  thinkingLevel?: string;
}

export interface AppState {
  session: {
    keyState: "ok" | "missing" | "error";
    keySource: string;
    sdkVersion: string;
    models: ModelInfo[];
    presets: PresetDef[];
  };
  compose: {
    model: string;
    prompt: string;
    presetId?: string;
    refs: ComposeRef[];
    config: GenConfig;
    parentId?: string;
  };
  gens: {
    byId: Record<string, Generation>;
    order: string[];
  };
  jobs: Record<string, RunningJob>;
  view: {
    selectedId?: string;
    mode: StudioMode;
    compare: { a?: string; b?: string; wipe: number; view: "wipe" | "diff"; labels: boolean; activeSlot: "a" | "b" };
    backdrop: Backdrop;
    loupe: boolean;
    tool: string;
    brush: number;
    maskView: "overlay" | "binary";
    maskMode: "mask" | "annotate";
    annoStroke: "S" | "M" | "L";
  };
  ui: {
    left: "open" | "closed";
    right: "open" | "closed";
    chrome: boolean;
    presets: boolean;
    chain: boolean;
    sheet: boolean;
    camera: boolean;
  };
}

const STORAGE_KEY = "banana-studio-v1";

function loadPersisted(): Partial<Pick<AppState, "view" | "ui">> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

const saved = loadPersisted();

const initialState: AppState = {
  session: {
    keyState: "ok",
    keySource: "checking…",
    sdkVersion: "v3.8.0",
    models: [],
    presets: [],
  },
  compose: {
    model: "gemini-nano-banana-2.1",
    prompt: "",
    refs: [],
    config: {
      aspectRatio: "16:9",
      imageSize: "2K",
      background: "AUTO",
      task: "DEFAULT",
      thinkingLevel: "HIGH",
      googleSearch: false,
    },
  },
  gens: { byId: {}, order: [] },
  jobs: {},
  view: {
    mode: "inspect",
    compare: { wipe: 0.5, view: "wipe", labels: true, activeSlot: "b" },
    backdrop: saved.view?.backdrop ?? "checker",
    loupe: false,
    tool: "move",
    brush: 48,
    maskView: "overlay",
    maskMode: "mask",
    annoStroke: "M",
  },
  ui: {
    left: saved.ui?.left ?? "open",
    right: saved.ui?.right ?? "open",
    chrome: true,
    presets: false,
    chain: false,
    sheet: false,
    camera: Boolean(saved.ui?.camera),
  },
};

type Listener = (state: AppState, prev: AppState) => void;

export interface Store {
  get(): AppState;
  set(updater: (prev: AppState) => AppState): void;
  subscribe<T>(selector: (s: AppState) => T, cb: (val: T, state: AppState) => void): () => void;
}

export function createStore(): Store {
  let state = initialState;
  const listeners = new Set<Listener>();

  const persist = (s: AppState) => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          view: { backdrop: s.view.backdrop },
          ui: { left: s.ui.left, right: s.ui.right, camera: s.ui.camera },
        })
      );
    } catch {
      // ignore storage quota errors
    }
  };

  return {
    get: () => state,
    set(updater) {
      const prev = state;
      const next = updater(prev);
      if (Object.is(prev, next)) return;
      state = next;
      if (prev.ui !== next.ui || prev.view.backdrop !== next.view.backdrop) persist(next);
      for (const fn of listeners) fn(next, prev);
    },
    subscribe(selector, cb) {
      let last = selector(state);
      const wrap: Listener = (next) => {
        const cur = selector(next);
        if (!Object.is(cur, last)) {
          last = cur;
          cb(cur, next);
        }
      };
      listeners.add(wrap);
      return () => listeners.delete(wrap);
    },
  };
}
