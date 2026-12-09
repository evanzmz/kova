import { spawn } from "node:child_process";
import { resolveCliInvocation } from "./cli-invocation.js";
import readline from "node:readline";
import { isRuntimeReasoningEffort } from "@kova/protocol";
import { createClaudeMcpConfigFile } from "../context/index.js";
import type {
  ClaimedRun,
  DriverCallbacks,
  DriverResult,
  RuntimeBridgeContext,
  ToolCallTrace,
} from "../types.js";
import {
  extractFilePath,
  formatToolInputPreview,
  formatToolOutputPreview,
  killProcessTree,
} from "./shared.js";

/**
 * Claude Code Driver (`claude -p --output-format stream-json --verbose [--mcp-config ...]`)
 */
export async function runClaudeDriver(
  run: ClaimedRun,
  cwd: string,
  bridge: RuntimeBridgeContext,
  signal: AbortSignal,
  callbacks: DriverCallbacks
): Promise<DriverResult> {
  const binary = run.binaryPath || "claude";
  const mcpConfig = createClaudeMcpConfigFile(run, bridge);
  const args = ["-p", "--output-format", "stream-json", "--verbose"];
  if (mcpConfig) {
    args.push("--mcp-config", mcpConfig.configPath);
  }
  if (run.modelId) {
    args.push("--model", run.modelId);
  }
  if (isRuntimeReasoningEffort(run.reasoningEffort)) {
    args.push("--effort", run.reasoningEffort);
  }
  if (run.systemPrompt?.trim()) {
    args.push("--append-system-prompt", run.systemPrompt.trim());
  }
  if (run.externalSessionId) {
    args.push("--resume", run.externalSessionId);
  }
  args.push(run.prompt);

  const launch = resolveCliInvocation(binary, args);
  const child = spawn(launch.command, launch.args, {
    cwd,
    env: { ...process.env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin.end();

  const onAbort = (): void => killProcessTree(child, { force: true });
  signal.addEventListener("abort", onAbort, { once: true });

  let sessionId: string | undefined = run.externalSessionId;
  let streamedText = "";
  let streamedThinking = "";
  let fallbackResultText = "";
  let modelLabel: string | undefined;
  let lastError: string | undefined;
  let stderrTail = "";
  const toolMap = new Map<string, ToolCallTrace>();
  const toolInputMap = new Map<string, unknown>();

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

    if (typeof parsed.session_id === "string" && parsed.session_id) {
      sessionId = parsed.session_id;
    }

    const type = String(parsed.type ?? "");
    if (type === "assistant") {
      const msg = parsed.message as Record<string, unknown> | undefined;
      if (typeof msg?.model === "string" && msg.model) {
        modelLabel = msg.model;
        callbacks.onModelLabel?.(modelLabel);
      }
      const content = msg?.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (!block || typeof block !== "object") continue;
          const b = block as Record<string, unknown>;
          if (b.type === "thinking" && typeof b.thinking === "string" && b.thinking) {
            if (streamedThinking.length > 0) {
              streamedThinking += "\n\n";
              callbacks.onThinking?.("\n\n");
            }
            streamedThinking += b.thinking;
            callbacks.onThinking?.(b.thinking);
          } else if (b.type === "text" && typeof b.text === "string" && b.text) {
            if (streamedText.length > 0) {
              streamedText += "\n\n";
              callbacks.onDelta("\n\n");
            }
            streamedText += b.text;
            callbacks.onDelta(b.text);
          } else if (b.type === "tool_use") {
            const id = String(b.id ?? `tool-${toolMap.size + 1}`);
            const name = String(b.name ?? "tool");
            const input = formatToolInputPreview(b.input);
            const trace: ToolCallTrace = {
              id,
              name,
              status: "running",
              ...(input ? { input } : {}),
            };
            toolMap.set(id, trace);
            toolInputMap.set(id, b.input);
            callbacks.onTool(trace);
          }
        }
      }
    } else if (type === "user") {
      const msg = parsed.message as Record<string, unknown> | undefined;
      const content = msg?.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (!block || typeof block !== "object") continue;
          const b = block as Record<string, unknown>;
          if (b.type === "tool_result") {
            const id = String(b.tool_use_id ?? "");
            const existing = toolMap.get(id);
            if (existing) {
              const isError = Boolean(b.is_error);
              const { output, outputTruncated } = formatToolOutputPreview(b.content);
              const updated: ToolCallTrace = {
                ...existing,
                status: isError ? "error" : "done",
                ...(output ? { output } : {}),
                ...(outputTruncated ? { outputTruncated: true } : {}),
              };
              toolMap.set(id, updated);
              callbacks.onTool(updated);

              const lower = existing.name.toLowerCase();
              if (
                !isError &&
                (lower === "write" ||
                  lower === "edit" ||
                  lower === "multiedit" ||
                  lower.endsWith("write_volume_file"))
              ) {
                const filePath = extractFilePath(toolInputMap.get(id));
                if (filePath) {
                  callbacks.onFileAsset(filePath, existing.name);
                }
              }
            }
          }
        }
      }
    } else if (type === "result") {
      if (typeof parsed.result === "string" && parsed.result.trim()) {
        fallbackResultText = parsed.result.trim();
      }
      if (parsed.is_error && typeof parsed.result === "string") {
        lastError = parsed.result;
      }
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
  mcpConfig?.cleanup();

  const finalText = streamedText.trim() || fallbackResultText.trim();
  const finalThinking = streamedThinking.trim();
  const error =
    !signal.aborted && exitCode !== 0 && !finalText
      ? lastError || stderrTail.trim() || `claude 进程退出 (${exitCode ?? "unknown"})`
      : undefined;

  return {
    content: finalText,
    ...(finalThinking ? { thinking: finalThinking } : {}),
    toolCalls: Array.from(toolMap.values()),
    externalSessionId: sessionId,
    modelLabel: modelLabel ?? "claude (本地)",
    error,
  };
}
