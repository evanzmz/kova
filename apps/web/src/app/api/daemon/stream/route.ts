import { authenticateMachineDaemonRequest } from "@/server/infra/daemon-auth";
import { subscribeDaemonEvents } from "@/server/infra/realtime";

const encoder = new TextEncoder();

function encodeSse(event: string, data: unknown): Uint8Array {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function GET(request: Request): Promise<Response> {
  const auth = await authenticateMachineDaemonRequest(request);
  if (!auth) {
    return Response.json({ error: "无效或已吊销的运行时凭证" }, { status: 401 });
  }

  const url = new URL(request.url);
  const machineId = url.searchParams.get("machineId")?.trim();
  if (!machineId) {
    return Response.json({ error: "缺少 machineId" }, { status: 400 });
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let pingTimer: ReturnType<typeof setInterval> | undefined;
      let unsubscribe: (() => Promise<void>) | undefined;

      const safeEnqueue = (chunk: Uint8Array): void => {
        if (closed) return;
        try {
          controller.enqueue(chunk);
        } catch {
          closed = true;
        }
      };

      const cleanup = (): void => {
        if (closed) return;
        closed = true;
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = undefined;
        }
        if (unsubscribe) {
          const fn = unsubscribe;
          unsubscribe = undefined;
          void fn();
        }
        try {
          controller.close();
        } catch {
          // Already closed
        }
      };

      request.signal.addEventListener("abort", cleanup, { once: true });

      try {
        unsubscribe = await subscribeDaemonEvents(machineId, (event) => {
          safeEnqueue(encodeSse("daemon", event));
        });

        safeEnqueue(
          encodeSse("connected", {
            type: "connected",
            machineId,
            ts: new Date().toISOString(),
          })
        );

        pingTimer = setInterval(() => {
          safeEnqueue(encoder.encode(": ping\n\n"));
        }, 20_000);
      } catch (error) {
        const message = error instanceof Error ? error.message : "订阅守护通道失败";
        safeEnqueue(encodeSse("error", { message }));
        cleanup();
      }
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
