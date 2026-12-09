import { spawn } from "node:child_process";
import readline from "node:readline";
import { resolveCliInvocation } from "./cli-invocation.js";
import { getLocalCliSpec } from "@kova/protocol";
import type {
  ClaimedRun,
  DriverCallbacks,
  DriverResult,
  RuntimeBridgeContext,
  ToolCallTrace,
} from "../types.js";
import {
  extractFilePath,
  extractTextFromContent,
  extractThinkingFromContent,
  formatToolInputPreview,
  formatToolOutputPreview,
  killProcessTree,
} from "./shared.js";

const FILE_MUTATION_TOOLS = new Set([
  "write",
  "edit",
  "multiedit",
  "write_file",
  "edit_file",
  "replace_file_content",
]);

function buildStreamJsonInvocation(
  provider: string,
  run: ClaimedRun,
  resumeSessionId: string | undefined,
  effectivePrompt: string
): { args: string[]; stdinPrompt?: string } {
  switch (provider) {
    case "qwen": {
      // Mirrors Multica's `buildQwenArgs`: headless stream-json, prompt on stdin, --yolo
      const args = ["--output-format", "stream-json", "--yolo"];
      if (run.modelId) args.push("--model", run.modelId);
      if (resumeSessionId) args.push("--resume", resumeSessionId);
      return { args, stdinPrompt: effectivePrompt };
    }
    case "codebuddy": {
      const args = ["-p", "--output-format", "stream-json", "--verbose"];
      if (run.modelId) args.push("--model", run.modelId);
      if (resumeSessionId) args.push("--resume", resumeSessionId);
      args.push(effectivePrompt);
      return { args };
    }
    case "cursor": {
      const args = ["-p", "--output-format", "stream-json", "--force"];
      if (run.modelId) args.push("--model", run.modelId);
      if (resumeSessionId) args.push("--resume", resumeSessionId);
      return { args, stdinPrompt: effectivePrompt };
    }
    case "droid": {
      const args = ["exec", "--output-format", "stream-json", "--auto", "high"];
      if (run.modelId) args.push("--model", run.modelId);
      if (resumeSessionId) args.push("--session-id", resumeSessionId);
      return { args, stdinPrompt: effectivePrompt };
    }
    case "amp": {
      const args = ["--execute", "--stream-json", "--executor", "local"];
      if (run.modelId) args.push("--mode", run.modelId);
      if (resumeSessionId) args.push("--thread", resumeSessionId);
      return { args, stdinPrompt: effectivePrompt };
    }
    default: {
      const args = ["-p", "--output-format", "stream-json"];
      if (run.modelId) args.push("--model", run.modelId);
      if (resumeSessionId) args.push("--resume", resumeSessionId);
      args.push(effectivePrompt);
      return { args };
    }
  }
}

/**
 * Shared stream-json NDJSON driver for Claude-compatible local CLIs
 * (`qwen`, `codebuddy`, `cursor`, `droid`, `amp`), incorporating Multica's
 * fail-closed `assistantTurn.resolveFallback` + terminal `result` contract.
 */
export async function runStreamJsonDriver(
  run: ClaimedRun,
  cwd: string,
  _bridge: RuntimeBridgeContext,
  signal: AbortSignal,
  callbacks: DriverCallbacks
): Promise<DriverResult> {
  const spec = getLocalCliSpec(run.provider);
  const binary = run.binaryPath || spec?.command || run.provider;

  const resumeSessionId =
    run.externalSessionId && !run.externalSessionId.startsWith("kova-")
      ? run.externalSessionId
      : undefined;

  const effectivePrompt =
    !resumeSessionId && run.systemPrompt?.trim()
      ? `${run.systemPrompt.trim()}\n\n${run.prompt}`
      : run.prompt;

  const { args, stdinPrompt } = buildStreamJsonInvocation(
    run.provider,
    run,
    resumeSessionId,
    effectivePrompt
  );

  const launch = resolveCliInvocation(binary, args);
  const child = spawn(launch.command, launch.args, {
    cwd,
    env: { ...process.env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (stdinPrompt !== undefined) {
    child.stdin.write(stdinPrompt);
  }
  child.stdin.end();

  const onAbort = (): void => killProcessTree(child, { force: true });
  signal.addEventListener("abort", onAbort, { once: true });

  let sessionId = resumeSessionId;
  let lastAssistantText = "";
  let finalResultText = "";
  let sawResult = false;
  let resultIsError = false;
  let streamedThinking = "";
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
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }

    const candidateSession =
      (typeof event.session_id === "string" && event.session_id) ||
      (typeof event.thread_id === "string" && event.thread_id) ||
      undefined;
    if (candidateSession) {
      sessionId = candidateSession;
    }

    const type = String(event.type ?? "");
    if (type === "assistant") {
      const message = event.message as Record<string, unknown> | undefined;
      if (!message) return;
      if (typeof message.model === "string") {
        modelLabel = `${run.provider}/${message.model}`;
      }
      const content = message.content;
      const thinkingChunk = extractThinkingFromContent(content);
      if (thinkingChunk) {
        streamedThinking = streamedThinking
          ? `${streamedThinking}\n\n${thinkingChunk}`
          : thinkingChunk;
        callbacks.onThinking?.(thinkingChunk);
      }

      let toolUses = 0;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block && typeof block === "object") {
            const b = block as Record<string, unknown>;
            if (b.type === "tool_use") {
              toolUses += 1;
              const id = String(b.id ?? `tool-${toolMap.size + 1}`);
              const name = String(b.name ?? "tool");
              const input = formatToolInputPreview(b.input);
              toolInputMap.set(id, b.input);
              const trace: ToolCallTrace = {
                id,
                name,
                status: "running",
                ...(input ? { input } : {}),
              };
              toolMap.set(id, trace);
              callbacks.onTool(trace);
            }
          }
        }
      }

      const textChunk = extractTextFromContent(content);
      if (textChunk) {
        callbacks.onDelta(textChunk);
      }
      // Multica `assistantTurn.resolveFallback`: intermediate tool turns clear stale narration
      if (toolUses > 0) {
        lastAssistantText = "";
      } else if (textChunk.trim()) {
        lastAssistantText = textChunk;
      }
    } else if (type === "user") {
      const message = event.message as Record<string, unknown> | undefined;
      const content = message?.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block && typeof block === "object") {
            const b = block as Record<string, unknown>;
            if (b.type === "tool_result") {
              const id = String(b.tool_use_id ?? "");
              const existing = toolMap.get(id);
              if (existing) {
                const { output, outputTruncated } = formatToolOutputPreview(b.content);
                const updated: ToolCallTrace = {
                  ...existing,
                  status: b.is_error ? "error" : "done",
                  ...(output ? { output } : {}),
                  ...(outputTruncated ? { outputTruncated: true } : {}),
                };
                toolMap.set(id, updated);
                callbacks.onTool(updated);
                if (!b.is_error && FILE_MUTATION_TOOLS.has(existing.name.toLowerCase())) {
                  const filePath = extractFilePath(toolInputMap.get(id));
                  if (filePath) callbacks.onFileAsset(filePath, existing.name);
                }
              }
            }
          }
        }
      }
    } else if (type === "result") {
      sawResult = true;
      resultIsError = Boolean(event.is_error || event.subtype === "error");
      if (typeof event.result === "string" && event.result.trim()) {
        finalResultText = event.result.trim();
      }
      if (resultIsError) {
        lastError =
          finalResultText ||
          (typeof event.error === "string" && event.error) ||
          `${spec?.displayName ?? run.provider} 返回错误结果`;
      }
    } else if (type === "error") {
      const msg =
        (typeof event.message === "string" && event.message) ||
        (typeof event.error === "string" && event.error) ||
        `${spec?.displayName ?? run.provider} 执行错误`;
      lastError = msg;
    }
  });

  const exitCode = await new Promise<number | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolve(code));
  }).catch((err: unknown) => {
    lastError = err instanceof Error ? err.message : String(err);
    return -1;
  });

  signal.removeEventListener("abort", onAbort);
  rl.close();

  const failed =
    signal.aborted ||
    resultIsError ||
    Boolean(lastError) ||
    exitCode !== 0 ||
    (!sawResult && !lastAssistantText.trim());

  if (failed) {
    const errMsg = signal.aborted
      ? "已取消执行"
      : lastError ||
        stderrTail.trim() ||
        (!sawResult
          ? `${spec?.displayName ?? run.provider} 未返回终结 result 事件 (exit=${exitCode ?? -1})`
          : `${spec?.displayName ?? run.provider} 退出码异常 (${exitCode ?? -1})`);
    return {
      content: "",
      thinking: streamedThinking.trim() || undefined,
      toolCalls: Array.from(toolMap.values()),
      modelLabel: modelLabel ?? run.provider,
      externalSessionId: sessionId,
      error: errMsg,
    };
  }

  return {
    content: finalResultText || lastAssistantText.trim(),
    thinking: streamedThinking.trim() || undefined,
    toolCalls: Array.from(toolMap.values()),
    modelLabel: modelLabel ?? run.provider,
    externalSessionId: sessionId,
  };
}
