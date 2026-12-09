export class SseWriter {
  private encoder = new TextEncoder();
  private closed = false;
  private keepAlive?: ReturnType<typeof setInterval>;

  constructor(private controller: ReadableStreamDefaultController<Uint8Array>) {
    this.keepAlive = setInterval(() => {
      if (this.closed) return;
      try {
        this.controller.enqueue(this.encoder.encode(": ping\n\n"));
      } catch {
        this.close();
      }
    }, 10_000);
  }

  send(event: string, data: unknown): void {
    if (this.closed) return;
    try {
      const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
      this.controller.enqueue(this.encoder.encode(payload));
    } catch {
      this.close();
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.keepAlive) clearInterval(this.keepAlive);
    try {
      this.controller.close();
    } catch {
      // already closed
    }
  }
}

export function createSseResponse(
  handler: (sse: SseWriter) => Promise<void>,
  signal?: AbortSignal
): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const sse = new SseWriter(controller);
      signal?.addEventListener("abort", () => sse.close(), { once: true });
      handler(sse)
        .catch((err) => {
          sse.send("error", {
            code: "server_error",
            message: err instanceof Error ? err.message : String(err),
            retryable: true,
          });
        })
        .finally(() => sse.close());
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
