import type {
  GenerateRequest,
  Generation,
  ModelInfo,
  Output,
  PresetDef,
  RefRecord,
} from "../../shared/contract.ts";

export async function fetchHealth(): Promise<{
  ok: boolean;
  keyPresent: boolean;
  keySource: string;
  sdkVersion: string;
  outputsDir: string;
}> {
  const res = await fetch("/api/health");
  return res.json();
}

export async function fetchModels(refresh = false): Promise<ModelInfo[]> {
  const res = await fetch(refresh ? "/api/models?refresh=1" : "/api/models");
  return res.json();
}

export async function fetchPresets(): Promise<PresetDef[]> {
  const res = await fetch("/api/presets");
  return res.json();
}

export async function fetchGenerations(limit = 100): Promise<{ items: Generation[]; next?: string }> {
  const res = await fetch(`/api/generations?limit=${limit}`);
  return res.json();
}

export async function fetchChain(genId: string): Promise<Generation[]> {
  const res = await fetch(`/api/generations/${encodeURIComponent(genId)}/chain`);
  return res.json();
}

export async function uploadRef(file: Blob, filename = "ref.png"): Promise<RefRecord> {
  const fd = new FormData();
  fd.append("file", file, filename);
  const res = await fetch("/api/refs", { method: "POST", body: fd });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function deleteGen(id: string): Promise<void> {
  await fetch(`/api/generations/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function deriveGeneration(
  parentId: string,
  payload: { kind: "svg" | "png"; data: string; previewPng?: string }
): Promise<Generation> {
  const res = await fetch(`/api/generations/${encodeURIComponent(parentId)}/derive`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export interface StreamCallbacks {
  onAccepted?: (d: { clientJobId: string; id: string; model: string; startedAt: number }) => void;
  onWarning?: (d: { code: string; message: string }) => void;
  onThought?: (d: { text: string }) => void;
  onText?: (d: { text: string }) => void;
  onOutput?: (d: Output) => void;
  onDone?: (g: Generation) => void;
  onError?: (e: { code: string; message: string; retryable: boolean }) => void;
}

export async function streamGenerate(
  req: GenerateRequest,
  cbs: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
    signal,
  });

  if (!res.ok) {
    const msg = await res.text();
    cbs.onError?.({ code: `http_${res.status}`, message: msg.slice(0, 300), retryable: res.status >= 500 });
    return;
  }

  const reader = res.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buf = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) !== -1) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      if (!frame.trim() || frame.startsWith(":")) continue;

      let event = "message";
      const dataLines: string[] = [];
      for (const line of frame.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(dataLines.join("\n"));
      } catch {
        continue;
      }
      if (event === "accepted") cbs.onAccepted?.(parsed as never);
      else if (event === "warning") cbs.onWarning?.(parsed as never);
      else if (event === "thought") cbs.onThought?.(parsed as never);
      else if (event === "text") cbs.onText?.(parsed as never);
      else if (event === "output") cbs.onOutput?.(parsed as never);
      else if (event === "done") cbs.onDone?.(parsed as never);
      else if (event === "error") cbs.onError?.(parsed as never);
    }
  }
}
