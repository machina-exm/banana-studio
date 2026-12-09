import { h } from "./lib/dom.ts";
import type { Store, StudioMode } from "./state.ts";

export interface ShortcutDef {
  combo: string;
  keys: string[];
  label: string;
  scope: "global" | StudioMode;
  group: "Global" | "View" | "Inspect" | "Mask" | "Layers" | "Compare";
  run: (e: KeyboardEvent) => void;
}

const registry: ShortcutDef[] = [];
let keyhudTimer: ReturnType<typeof setTimeout> | undefined;

export function registerShortcuts(defs: ShortcutDef[]): void {
  registry.push(...defs);
}

export function showKeyHud(keys: string[], label: string): void {
  if (!document.documentElement.hasAttribute("data-camera")) return;
  const el = document.getElementById("keyhud");
  if (!el) return;
  el.hidden = false;
  el.replaceChildren(
    ...keys.map((k) => h("span", { className: "kbd" }, k)),
    h("span", { className: "keyhud__label" }, label)
  );
  clearTimeout(keyhudTimer);
  keyhudTimer = setTimeout(() => {
    el.hidden = true;
  }, 1500);
}

function matchCombo(e: KeyboardEvent, combo: string): boolean {
  const parts = combo.toLowerCase().split("+");
  const key = parts[parts.length - 1]!;
  const wantMeta = parts.includes("cmd");
  const wantAlt = parts.includes("alt");
  const wantShift = parts.includes("shift");
  const isMeta = e.metaKey || e.ctrlKey;

  if (wantMeta !== isMeta) return false;
  if (wantAlt !== e.altKey) return false;
  if (wantShift !== e.shiftKey && key !== "?" && key !== "/" && key !== "\\") return false;

  const pressed = e.key.toLowerCase();
  if (key === "enter") return pressed === "enter";
  if (key === "escape") return pressed === "escape";
  if (key === "backspace") return pressed === "backspace" || pressed === "delete";
  if (key === "left") return pressed === "arrowleft";
  if (key === "right") return pressed === "arrowright";
  if (key === "up") return pressed === "arrowup";
  if (key === "down") return pressed === "arrowdown";
  return pressed === key;
}

export function mountKeys(store: Store): void {
  window.addEventListener("keydown", (e) => {
    const target = e.target as HTMLElement | null;
    const inInput =
      target?.tagName === "TEXTAREA" ||
      target?.tagName === "INPUT" ||
      target?.isContentEditable;

    const mode = store.get().view.mode;
    const candidates = [
      ...registry.filter((d) => d.scope === mode),
      ...registry.filter((d) => d.scope === "global"),
    ];

    for (const def of candidates) {
      if (inInput && !def.combo.includes("cmd") && def.combo !== "escape") continue;
      if (matchCombo(e, def.combo)) {
        e.preventDefault();
        def.run(e);
        showKeyHud(def.keys, def.label);
        return;
      }
    }
  });
}

export function renderShortcutSheet(dialog: HTMLElement, onClose: () => void): void {
  const groups = ["Global", "View", "Inspect", "Mask", "Layers", "Compare"] as const;
  dialog.replaceChildren(
    h(
      "div",
      { className: "drawer__head" },
      h("span", { className: "sheet__title" }, "Keyboard Shortcuts"),
      h("button", { className: "btn btn--ghost btn--sm btn--icon", onClick: onClose }, "×")
    ),
    h(
      "div",
      { className: "sheet__cols" },
      ...groups.map((grp) => {
        const items = registry.filter((r) => r.group === grp);
        if (!items.length) return null;
        return h(
          "div",
          { className: "sheet__group" },
          h("div", { className: "caps" }, grp),
          ...items.map((item) =>
            h(
              "div",
              { className: "shortcut" },
              h("span", null, item.label),
              h("span", null, ...item.keys.map((k) => h("span", { className: "kbd" }, k)))
            )
          )
        );
      })
    )
  );
}
