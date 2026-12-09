import { h } from "../lib/dom.ts";

export function toast(message: string, tone: "ok" | "amber" | "err" = "ok", meta?: string): void {
  const host = document.getElementById("toasts");
  if (!host) return;
  const el = h(
    "div",
    { className: "toast glass", "data-tone": tone },
    h("span", null, message),
    meta ? h("span", { className: "toast__meta" }, meta) : null
  );
  host.appendChild(el);
  setTimeout(() => {
    el.setAttribute("data-leaving", "");
    setTimeout(() => el.remove(), 240);
  }, 3400);
}
