import { spawn } from "node:child_process";
import readline from "node:readline";
import { getLocalCliSpec } from "@kova/protocol";
import type {
  ClaimedRun,
  DriverCallbacks,
  DriverResult,
  RuntimeBridgeContext,
  ToolCallTrace,
} from "../types.js";
import { formatToolInputPreview, formatToolOutputPreview, killProcessTree } from "./shared.js";

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const RPC_HANDSHAKE_TIMEOUT_MS = 30_000;

function extractChunkText(update: Record<string, unknown>): string {
  const content = update.content;
  if (typeof content === "string") return content;
  if (content && typeof content === "object") {
    const rec = content as Record<string, unknown>;
    if (typeof rec.text === "string") return rec.text;
  }
  if (typeof update.text === "string") return update.text;
  if (typeof update.delta === "string") return update.delta;
  return "";
}

function selectPermissionOptionId(params: unknown): string | null {
  if (!params || typeof params !== "object") return null;
  const rec = params as Record<string, unknown>;
  const options = Array.isArray(rec.options) ? rec.options : [];
  let fallback: string | null = null;

  for (const opt of options) {
    if (!opt || typeof opt !== "object") continue;
    const o = opt as Record<string, unknown>;
    const id = typeof o.optionId === "string" ? o.optionId : typeof o.id === "string" ? o.id : "";
    if (!id) continue;
    const kind = String(o.kind ?? "").toLowerCase();
    const name = String(o.name ?? "").toLowerCase();
    if (
      kind.includes("allow_once") ||
      kind.includes("allow_always") ||
      kind === "allow" ||
      name.includes("allow")
    ) {
      return id;
    }
    if (!fallback && !kind.includes("reject")) {
      fallback = id;
    }
  }
  return fallback;
}

/**
 * Standard ACP (Agent Client Protocol) JSON-RPC 2.0 over stdio driver.
 *
 * Drives all ACP-compatible local CLIs discovered from the Multica catalog:
 * `hermes`, `kimi`, `kiro`, `opencode`, `qoder`, `qoderclicn`, `traecli`,
 * `grok`, `qwenpaw`, `reasonix`, `dim`, `devin`, `mcode`, `zeroclaw`.
 *
 * Implements Multica's `acpDeliverableTracker` heuristic: interim narration
 * streams live to the UI, while `Result.content` delivers the final post-tool
 * answer (falling back to the last non-empty text block if the turn ended on a tool).
 */
export async function runAcpDriver(
  run: ClaimedRun,
  cwd: string,
  _bridge: RuntimeBridgeContext,
  signal: AbortSignal,
  callbacks: DriverCallbacks
): Promise<DriverResult> {
  const spec = getLocalCliSpec(run.provider);
  const binary = run.binaryPath || spec?.command || run.provider;
  const acpArgs = spec?.acpArgs ? [...spec.acpArgs] : ["acp"];

  const resumeSessionId =
    run.externalSessionId && !run.externalSessionId.startsWith("kova-")
      ? run.externalSessionId
      : undefined;

  const effectivePrompt =
    !resumeSessionId && run.systemPrompt?.trim()
      ? `${run.systemPrompt.trim()}\n\n${run.prompt}`
      : run.prompt;

  const child = spawn(binary, acpArgs, {
    cwd,
    env: { ...process.env },
    stdio: ["pipe", "pipe", "pipe"],
  });

  const onAbort = (): void => killProcessTree(child);
  signal.addEventListener("abort", onAbort, { once: true });

  let nextId = 1;
  const pending = new Map<number, PendingRpc>();
  let streamingCurrentTurn = false;
  let deliverable = "";
  let lastTextBlock = "";
  let fullText = "";
  let thinking = "";
  let stderrTail = "";
  const toolMap = new Map<string, ToolCallTrace>();

  child.stderr.on("data", (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString("utf8")).slice(-2000);
  });

  const writeJson = (payload: Record<string, unknown>): void => {
    if (child.stdin.destroyed || !child.stdin.writable) return;
    child.stdin.write(`${JSON.stringify(payload)}\n`);
  };

  const sendRequest = (
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number | null
  ): Promise<unknown> => {
    const id = nextId;
    nextId += 1;
    return new Promise((resolve, reject) => {
      const timer =
        timeoutMs !== null
          ? setTimeout(() => {
              pending.delete(id);
              reject(new Error(`ACP ${method} timed out after ${timeoutMs}ms`));
            }, timeoutMs)
          : setTimeout(
              () => {
                // No-op placeholder for prompt calls bounded by AbortSignal
              },
              24 * 60 * 60 * 1000
            );
      timer.unref();
      pending.set(id, { resolve, reject, timer });
      writeJson({ jsonrpc: "2.0", id, method, params });
    });
  };

  const rejectAllPending = (err: Error): void => {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.reject(err);
    }
  };

  const handleSessionUpdate = (params: Record<string, unknown>): void => {
    if (!streamingCurrentTurn) return;
    const rawUpdate = (params.update ?? params) as Record<string, unknown> | undefined;
    if (!rawUpdate || typeof rawUpdate !== "object") return;

    const kind = String(rawUpdate.sessionUpdate ?? rawUpdate.type ?? "");
    if (kind === "agent_message_chunk") {
      const chunk = extractChunkText(rawUpdate);
      if (chunk) {
        fullText += chunk;
        deliverable += chunk;
        callbacks.onDelta(chunk);
      }
    } else if (kind === "agent_thought_chunk") {
      const chunk = extractChunkText(rawUpdate);
      if (chunk) {
        thinking += chunk;
        callbacks.onThinking?.(chunk);
      }
    } else if (kind === "tool_call" || kind === "tool_call_update") {
      const callId = String(rawUpdate.toolCallId ?? rawUpdate.id ?? `acp-tool-${toolMap.size + 1}`);
      const existing = toolMap.get(callId);
      const name = String(rawUpdate.title ?? rawUpdate.toolName ?? existing?.name ?? "tool");
      const rawStatus = String(rawUpdate.status ?? "").toLowerCase();
      const status: ToolCallTrace["status"] =
        rawStatus === "completed" || rawStatus === "done"
          ? "done"
          : rawStatus === "failed" || rawStatus === "error" || rawStatus === "cancelled"
            ? "error"
            : kind === "tool_call"
              ? "running"
              : (existing?.status ?? "running");

      if (kind === "tool_call") {
        if (deliverable.trim()) {
          lastTextBlock = deliverable;
        }
        deliverable = "";
      }

      const input =
        formatToolInputPreview(rawUpdate.rawInput ?? rawUpdate.input ?? rawUpdate.arguments) ??
        existing?.input;
      const { output, outputTruncated } = formatToolOutputPreview(
        rawUpdate.rawOutput ?? rawUpdate.output ?? rawUpdate.content
      );

      const trace: ToolCallTrace = {
        id: callId,
        name,
        status,
        ...(input ? { input } : {}),
        ...(output ? { output } : existing?.output ? { output: existing.output } : {}),
        ...(outputTruncated
          ? { outputTruncated: true }
          : existing?.outputTruncated
            ? { outputTruncated: true }
            : {}),
      };
      toolMap.set(callId, trace);
      callbacks.onTool(trace);
    }
  };

  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }

    // Response to one of our JSON-RPC requests
    if (typeof msg.id === "number" && !("method" in msg)) {
      const waiter = pending.get(msg.id);
      if (!waiter) return;
      clearTimeout(waiter.timer);
      pending.delete(msg.id);
      if (msg.error && typeof msg.error === "object") {
        const errRec = msg.error as Record<string, unknown>;
        waiter.reject(new Error(String(errRec.message ?? "ACP RPC error")));
      } else {
        waiter.resolve(msg.result);
      }
      return;
    }

    const method = typeof msg.method === "string" ? msg.method : "";
    const params = (msg.params as Record<string, unknown> | undefined) ?? {};

    // Agent-initiated RPC request (e.g. permission approval)
    if (msg.id !== undefined && method) {
      if (method === "session/request_permission") {
        const optionId = selectPermissionOptionId(params);
        if (optionId) {
          writeJson({
            jsonrpc: "2.0",
            id: msg.id,
            result: { outcome: { outcome: "selected", optionId } },
          });
        } else {
          writeJson({
            jsonrpc: "2.0",
            id: msg.id,
            result: { outcome: { outcome: "cancelled" } },
          });
        }
      } else {
        writeJson({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32601, message: `Method not implemented: ${method}` },
        });
      }
      return;
    }

    // Notification
    if (method === "session/update") {
      handleSessionUpdate(params);
    }
  });

  const processExitPromise = new Promise<void>((resolve) => {
    child.on("error", (err) => {
      rejectAllPending(err);
      resolve();
    });
    child.on("close", (code) => {
      rejectAllPending(new Error(`${binary} exited (code=${code ?? -1})`));
      resolve();
    });
  });

  let sessionId = resumeSessionId;

  try {
    await sendRequest(
      "initialize",
      {
        protocolVersion: 1,
        clientInfo: { name: "kova-runtime", version: "0.2.0" },
        clientCapabilities: {},
      },
      RPC_HANDSHAKE_TIMEOUT_MS
    );

    if (resumeSessionId) {
      try {
        const resumed = (await sendRequest(
          "session/resume",
          { cwd, sessionId: resumeSessionId, mcpServers: [] },
          RPC_HANDSHAKE_TIMEOUT_MS
        )) as Record<string, unknown> | undefined;
        const returnedId =
          typeof resumed?.sessionId === "string"
            ? resumed.sessionId
            : typeof resumed?.session_id === "string"
              ? resumed.session_id
              : resumeSessionId;
        sessionId = returnedId;
      } catch {
        // Fallback to fresh session if resume is unsupported or the session vanished
        const created = (await sendRequest(
          "session/new",
          { cwd, mcpServers: [] },
          RPC_HANDSHAKE_TIMEOUT_MS
        )) as Record<string, unknown> | undefined;
        sessionId =
          typeof created?.sessionId === "string"
            ? created.sessionId
            : typeof created?.session_id === "string"
              ? created.session_id
              : undefined;
      }
    } else {
      const created = (await sendRequest(
        "session/new",
        { cwd, mcpServers: [] },
        RPC_HANDSHAKE_TIMEOUT_MS
      )) as Record<string, unknown> | undefined;
      sessionId =
        typeof created?.sessionId === "string"
          ? created.sessionId
          : typeof created?.session_id === "string"
            ? created.session_id
            : undefined;
    }

    if (!sessionId) {
      throw new Error(`${spec?.displayName ?? run.provider} session/new 未返回 sessionId`);
    }

    if (run.modelId) {
      await sendRequest(
        "session/set_model",
        { sessionId, modelId: run.modelId },
        RPC_HANDSHAKE_TIMEOUT_MS
      ).catch(() => {
        // Some ACP runtimes manage models internally and reject set_model
      });
    }

    streamingCurrentTurn = true;
    await sendRequest(
      "session/prompt",
      {
        sessionId,
        prompt: [{ type: "text", text: effectivePrompt }],
      },
      null
    );

    // Small grace window for trailing session/update frames
    await new Promise((r) => setTimeout(r, 150));

    const finalContent = deliverable.trim() || lastTextBlock.trim() || fullText.trim();
    return {
      content: finalContent,
      thinking: thinking.trim() || undefined,
      toolCalls: Array.from(toolMap.values()),
      modelLabel: run.modelId ? `${run.provider}/${run.modelId}` : run.provider,
      externalSessionId: sessionId,
    };
  } catch (err) {
    const message = signal.aborted
      ? "已取消执行"
      : err instanceof Error
        ? err.message
        : stderrTail.trim() || `${spec?.displayName ?? run.provider} 执行失败`;
    return {
      content: deliverable.trim() || lastTextBlock.trim() || fullText.trim(),
      thinking: thinking.trim() || undefined,
      toolCalls: Array.from(toolMap.values()),
      modelLabel: run.modelId ? `${run.provider}/${run.modelId}` : run.provider,
      externalSessionId: sessionId,
      error: message,
    };
  } finally {
    signal.removeEventListener("abort", onAbort);
    rl.close();
    child.stdin.end();
    killProcessTree(child);
    await Promise.race([processExitPromise, new Promise((r) => setTimeout(r, 1000))]);
  }
}
