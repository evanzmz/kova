import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { resolveCliInvocation } from "./cli-invocation.js";

export function startAcpClient(
  binary: string,
  args: readonly string[],
  cwd: string,
  onMessage?: (message: Record<string, unknown>) => void
) {
  const launch = resolveCliInvocation(binary, args);
  const child = spawn(launch.command, launch.args, {
    cwd,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; timer?: NodeJS.Timeout }
  >();

  function write(payload: Record<string, unknown>) {
    if (child.stdin.writable && !child.stdin.destroyed) {
      child.stdin.write(`${JSON.stringify(payload)}\n`);
    }
  }

  function rejectPending(error: Error) {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    pending.clear();
  }

  const exited = new Promise<void>((resolve) => {
    child.once("error", (error) => {
      rejectPending(error);
      resolve();
    });
    child.once("close", (code) => {
      rejectPending(new Error(`${binary} exited (code=${code ?? -1})`));
      resolve();
    });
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
      if (!child.stdin.writable || child.stdin.destroyed) {
        reject(new Error("ACP process is no longer accepting requests"));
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
