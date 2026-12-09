import { createInterface } from "node:readline";
import { spawnIsolatedCli } from "./shared.js";

export function startAcpClient(
  binary: string,
  args: readonly string[],
  cwd: string,
  onMessage?: (message: Record<string, unknown>) => void
) {
  const child = spawnIsolatedCli(binary, args, cwd);
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let nextId = 1;
  let connectionError: Error | undefined;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; timer?: NodeJS.Timeout }
  >();

  function write(payload: Record<string, unknown>) {
    if (!connectionError && child.stdin.writable && !child.stdin.destroyed) {
      child.stdin.write(`${JSON.stringify(payload)}\n`);
    }
  }

  function rejectPending(error: Error) {
    connectionError ??= error;
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    pending.clear();
  }

  const exited = new Promise<void>((resolve) => {
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      rejectPending(new Error(`${binary} exited (${signal ?? code ?? -1})`));
      resolve();
    };
    child.once("error", (error) => {
      rejectPending(error);
      resolve();
    });
    child.once("exit", onExit);
    child.once("close", onExit);
  });
  child.stdin.on("error", rejectPending);

  lines.on("line", (line) => {
    let message: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(line);
      if (!value || typeof value !== "object" || Array.isArray(value)) return;
      message = value as Record<string, unknown>;
    } catch {
      return;
    }
    if (typeof message.id === "number" && !("method" in message)) {
      const request = pending.get(message.id);
      if (!request) return;
      clearTimeout(request.timer);
      pending.delete(message.id);
      if (message.error && typeof message.error === "object") {
        const error = message.error as Record<string, unknown>;
        request.reject(new Error(String(error.message ?? "ACP RPC error")));
      } else {
        request.resolve(message.result);
      }
      return;
    }
    if (onMessage) {
      onMessage(message);
    } else if (message.id !== undefined && typeof message.method === "string") {
      write({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Probe only" } });
    }
  });

  function request(method: string, params: Record<string, unknown>, timeoutMs: number | null) {
    const id = nextId++;
    return new Promise<unknown>((resolve, reject) => {
      if (
        connectionError ||
        child.exitCode !== null ||
        child.signalCode !== null ||
        !child.stdin.writable ||
        child.stdin.destroyed
      ) {
        reject(connectionError ?? new Error("ACP process is no longer accepting requests"));
        return;
      }
      const timer =
        timeoutMs === null
          ? undefined
          : setTimeout(() => {
              pending.delete(id);
              reject(new Error(`ACP ${method} timed out after ${timeoutMs}ms`));
            }, timeoutMs);
      timer?.unref();
      pending.set(id, { resolve, reject, timer });
      write({ jsonrpc: "2.0", id, method, params });
    });
  }

  function close() {
    lines.close();
    child.stdin.end();
    rejectPending(new Error("ACP connection closed"));
  }

  return { child, close, exited, request, write };
}
