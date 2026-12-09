import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import readline from "node:readline";
import { resolvePiContextInjection } from "../context/index.js";
import type {
  ClaimedRun,
  DriverCallbacks,
  DriverResult,
  RuntimeBridgeContext,
  ToolCallTrace,
} from "../types.js";
import { resolveCliInvocation } from "./cli-invocation.js";
import {
  extractFilePath,
  extractTextFromContent,
  extractThinkingFromContent,
  formatToolInputPreview,
  formatToolOutputPreview,
  killProcessTree,
} from "./shared.js";

function toOmpSessionId(id: string): string {
  if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return id;
  // OMP requires a lowercase UUID. Keep synthetic Kova IDs stable across retries.
  const hex = createHash("sha256").update(`kova:omp:${id}`).digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `a${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

/**
 * Pi CLI Driver (`pi --mode json --session-id <id> [--session-dir ...] [--provider ... --model ...] [--thinking ...] -p -- <prompt>`)
 */
export async function runPiDriver(
  run: ClaimedRun,
  cwd: string,
  bridge: RuntimeBridgeContext,
  signal: AbortSignal,
  callbacks: DriverCallbacks
): Promise<DriverResult> {
  const binary = run.binaryPath || "pi";
  const requestedSessionId =
    run.externalSessionId || `kova-${run.scopeId.replace(/[^a-zA-Z0-9._-]/g, "-")}`;
  const sessionId =
    run.provider === "omp" ? toOmpSessionId(requestedSessionId) : requestedSessionId;

  const injection = resolvePiContextInjection(run, bridge);
  const args = [
    "--mode",
    "json",
    "--session-id",
    sessionId,
    ...injection.extraArgs,
    "-p",
    "--",
    run.prompt,
  ];
  const launch = resolveCliInvocation(binary, args);
  const child = spawn(launch.command, launch.args, {
    cwd,
    env: injection.env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin.end();

  const onAbort = (): void => killProcessTree(child, { force: true });
  signal.addEventListener("abort", onAbort, { once: true });

  let streamedText = "";
  let fallbackFinalText = "";
  let streamedThinking = "";
  let fallbackFinalThinking = "";
  let modelLabel: string | undefined;
  let lastError: string | undefined;
  let stderrTail = "";
  const toolMap = new Map<string, ToolCallTrace>();
  const toolArgsMap = new Map<string, unknown>();

  child.stderr.on("data", (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString("utf8")).slice(-2000);
  });

  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = parsed.type;
    if (type === "message_update") {
      const ev = parsed.assistantMessageEvent as Record<string, unknown> | undefined;
      if (ev?.type === "text_delta" && typeof ev.delta === "string" && ev.delta) {
        streamedText += ev.delta;
        callbacks.onDelta(ev.delta);
      } else if (ev?.type === "thinking_delta" && typeof ev.delta === "string" && ev.delta) {
        streamedThinking += ev.delta;
        callbacks.onThinking?.(ev.delta);
      }
    } else if (type === "message_end") {
      const msg = parsed.message as Record<string, unknown> | undefined;
      if (msg?.role === "assistant") {
        const provider = typeof msg.provider === "string" ? msg.provider : "";
        const model = typeof msg.model === "string" ? msg.model : "";
        if (provider && model) {
          modelLabel = `${provider}/${model}`;
          callbacks.onModelLabel?.(modelLabel);
        }
        const extracted = extractTextFromContent(msg.content);
        if (extracted.trim()) {
          fallbackFinalText = extracted.trim();
        }
        const extractedThinking = extractThinkingFromContent(msg.content);
        if (extractedThinking.trim()) {
          fallbackFinalThinking = extractedThinking.trim();
        }
        if (typeof msg.errorMessage === "string" && msg.errorMessage) {
          lastError = msg.errorMessage;
        }
      }
    } else if (type === "tool_execution_start") {
      const id = String(parsed.toolCallId ?? `tool-${toolMap.size + 1}`);
      const name = String(parsed.toolName ?? "tool");
      const input = formatToolInputPreview(parsed.args);
      const trace: ToolCallTrace = {
        id,
        name,
        status: "running",
        ...(input ? { input } : {}),
      };
      toolMap.set(id, trace);
      toolArgsMap.set(id, parsed.args);
      callbacks.onTool(trace);
    } else if (type === "tool_execution_end") {
      const id = String(parsed.toolCallId ?? "");
      const existing = toolMap.get(id);
      const name = String(parsed.toolName ?? existing?.name ?? "tool");
      const isError = Boolean(parsed.isError);
      const durationMs = typeof parsed.durationMs === "number" ? parsed.durationMs : undefined;
      const { output, outputTruncated } = formatToolOutputPreview(parsed.result);
      const trace: ToolCallTrace = {
        id: id || `tool-${toolMap.size + 1}`,
        name,
        status: isError ? "error" : "done",
        durationMs,
        ...(existing?.input ? { input: existing.input } : {}),
        ...(output ? { output } : {}),
        ...(outputTruncated ? { outputTruncated: true } : {}),
      };
      toolMap.set(trace.id, trace);
      callbacks.onTool(trace);

      const lower = name.toLowerCase();
      if (
        !isError &&
        (lower === "write" || lower === "edit" || lower.endsWith("write_volume_file"))
      ) {
        const rawArgs = toolArgsMap.get(trace.id);
        let filePath = extractFilePath(rawArgs);
        if (
          filePath &&
          lower.endsWith("write_volume_file") &&
          rawArgs &&
          typeof rawArgs === "object"
        ) {
          const scope = (rawArgs as Record<string, unknown>).scope;
          const rel = filePath.replace(/^\/+/, "");
          if (scope === "artifacts") {
            filePath = `/kova/workspace/artifacts/${rel}`;
          } else if (scope === "workspace") {
            filePath = `/kova/workspace/files/${rel}`;
          } else if (scope === "personal") {
            filePath = `/kova/user/files/${rel}`;
          }
        }
        if (filePath) {
          callbacks.onFileAsset(filePath, name);
        }
      }
    } else if (type === "error" && typeof parsed.message === "string") {
      lastError = parsed.message;
    }
  });

  const exitCode = await new Promise<number | null>((resolve) => {
    child.on("close", (code) => resolve(code));
    child.on("error", (err) => {
      lastError = err.message;
      resolve(1);
    });
  });

  rl.close();
  signal.removeEventListener("abort", onAbort);

  const finalText = streamedText.trim() || fallbackFinalText.trim();
  const finalThinking = streamedThinking.trim() || fallbackFinalThinking.trim();
  const error =
    !signal.aborted && exitCode !== 0 && !finalText
      ? lastError || stderrTail.trim() || `pi 进程退出 (${exitCode ?? "unknown"})`
      : undefined;

  return {
    content: finalText,
    ...(finalThinking ? { thinking: finalThinking } : {}),
    toolCalls: Array.from(toolMap.values()),
    externalSessionId: sessionId,
    modelLabel:
      modelLabel ??
      (run.modelProvider && run.modelId
        ? `${run.modelProvider}/${run.modelId}`
        : bridge.kind === "cloud-sandbox"
          ? "云端 Harness · Pi"
          : "pi (本地)"),
    error,
  };
}
