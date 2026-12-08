const encoder = new TextEncoder();

export const SSE_HEADERS: Record<string, string> = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

export function formatSseEvent(event: string, data: unknown): Uint8Array {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export interface SseWriter {
  send: (event: string, data: unknown) => void;
  close: () => void;
}

/**
 * Creates a safe Server-Sent Events Response where `send()` and `close()`
 * gracefully ignore double-closes or aborted downstream streams.
 */
export function createSseResponse(handler: (writer: SseWriter) => Promise<void> | void): Response {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;

      const send = (event: string, data: unknown): void => {
        if (closed) return;
        try {
          controller.enqueue(formatSseEvent(event, data));
        } catch {
          closed = true;
        }
      };

      const close = (): void => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // Ignore double close
        }
      };

      try {
        await handler({ send, close });
      } finally {
        close();
      }
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
