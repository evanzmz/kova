import { spawn } from "node:child_process";
import { resolveCliInvocation } from "./cli-invocation.js";
import readline from "node:readline";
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

const AGY_EFFORT_VALUES = new Set(["low", "medium", "high", "xhigh", "max"]);

const FILE_MUTATION_TOOLS = new Set([
  "write_to_file",
  "replace_file_content",
  "multi_replace_file_content",
  "write_file",
  "edit_file",
  "write",
  "edit",
]);

function extractAgyFilePath(params: unknown): string | null {
  if (!params || typeof params !== "object") return null;
  const rec = params as Record<string, unknown>;
  for (const key of ["TargetFile", "Path", "AbsolutePath", "file_path", "filePath", "path"]) {
    const val = rec[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return extractFilePath(params);
}

/**
 * Antigravity CLI Driver (`agy --output-format stream-json --dangerously-skip-permissions --disable-slash-commands -p=<prompt>`)
 */
export async function runAgyDriver(
  run: ClaimedRun,
  cwd: string,
  _bridge: RuntimeBridgeContext,
  signal: AbortSignal,
  callbacks: DriverCallbacks
): Promise<DriverResult> {
  const binary = run.binaryPath || "agy";
  // Never pass synthetic Kova `kova-...` IDs as Antigravity conversation IDs
  const resumeConversationId =
    run.externalSessionId && !run.externalSessionId.startsWith("kova-")
      ? run.externalSessionId
      : undefined;
  const effectivePrompt =
    !resumeConversationId && run.systemPrompt?.trim()
      ? `${run.systemPrompt.trim()}\n\n${run.prompt}`
      : run.prompt;

  const args: string[] = [
    "--output-format",
    "stream-json",
    "--dangerously-skip-permissions",
    "--disable-slash-commands",
  ];

  if (resumeConversationId) {
    args.push("--conversation", resumeConversationId);
  }
  if (run.modelId) {
    args.push("--model", run.modelId);
  }
  if (run.thinkingLevel && AGY_EFFORT_VALUES.has(run.thinkingLevel)) {
    args.push("--effort", run.thinkingLevel);
  }
  // Attach prompt via `-p=<prompt>` so leading dashes/flags in prompt are never misparsed
  args.push(`-p=${effectivePrompt}`);

  const launch = resolveCliInvocation(binary, args);
  const child = spawn(launch.command, launch.args, {
    cwd,
    env: { ...process.env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin.end();

  const onAbort = (): void => killProcessTree(child, { force: true });
  signal.addEventListener("abort", onAbort, { once: true });

  let conversationId: string | undefined = resumeConversationId;
  let streamedText = "";
  let streamedThinking = "";
  let fallbackResultText = "";
  let lastError: string | undefined;
  let stderrTail = "";
  const toolMap = new Map<string, ToolCallTrace>();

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

    if (typeof parsed.conversation_id === "string" && parsed.conversation_id) {
      conversationId = parsed.conversation_id;
    }

    const event = String(parsed.event ?? "");
    if (event === "step_update") {
      const step = parsed.step_update as Record<string, unknown> | undefined;
      if (!step) return;
      if (typeof step.conversation_id === "string" && step.conversation_id) {
        conversationId = step.conversation_id;
      }

      const stepType = String(step.step_type ?? "");
      const state = String(step.state ?? "");
      const stepIndex = typeof step.step_index === "number" ? step.step_index : toolMap.size + 1;

      if (stepType === "tool") {
        const toolInfo = step.tool_info as Record<string, unknown> | undefined;
        const toolName = String(step.tool_name ?? toolInfo?.name ?? "tool");
        const id = `agy-step-${stepIndex}`;
        const existing = toolMap.get(id);
        const status: ToolCallTrace["status"] =
          state === "DONE"
            ? "done"
            : state === "ERROR" || state === "FAILED" || state === "CANCELLED"
              ? "error"
              : "running";
        const durationMs =
          typeof step.duration_seconds === "number"
            ? Math.round(step.duration_seconds * 1000)
            : undefined;
        const input = formatToolInputPreview(toolInfo?.parameters) ?? existing?.input;

        let rawOutput: unknown = toolInfo?.output;
        const toolError = toolInfo?.error as { type?: unknown; message?: unknown } | undefined;
        if (toolError && typeof toolError === "object") {
          const errType = typeof toolError.type === "string" ? toolError.type : "";
          const errMsg = typeof toolError.message === "string" ? toolError.message : "";
          const detail = [errType, errMsg].filter(Boolean).join(": ");
          const baseOut = formatToolOutputPreview(rawOutput).output ?? "";
          rawOutput = detail ? `Tool error: ${detail}${baseOut ? `\n${baseOut}` : ""}` : rawOutput;
        }
        const { output, outputTruncated } =
          status === "running"
            ? { output: existing?.output, outputTruncated: existing?.outputTruncated }
            : formatToolOutputPreview(rawOutput);

        const trace: ToolCallTrace = {
          id,
          name: toolName,
          status,
          ...(durationMs !== undefined ? { durationMs } : {}),
          ...(input ? { input } : {}),
          ...(output ? { output } : {}),
          ...(outputTruncated ? { outputTruncated: true } : {}),
        };
        toolMap.set(id, trace);
        callbacks.onTool(trace);

        if (status === "done" && FILE_MUTATION_TOOLS.has(toolName.toLowerCase())) {
          const filePath = extractAgyFilePath(toolInfo?.parameters);
          if (filePath) {
            callbacks.onFileAsset(filePath, toolName);
          }
        }
      } else if (stepType === "agent_response") {
        if (typeof step.thinking_delta === "string" && step.thinking_delta) {
          streamedThinking += step.thinking_delta;
          callbacks.onThinking?.(step.thinking_delta);
        }
        if (typeof step.text_delta === "string" && step.text_delta) {
          streamedText += step.text_delta;
          callbacks.onDelta(step.text_delta);
        }
      } else if (stepType === "error") {
        const errMsg =
          typeof step.error === "string"
            ? step.error
            : typeof step.message === "string"
              ? step.message
              : undefined;
        if (errMsg) lastError = errMsg;
      }
    } else if (event === "result") {
      const result = parsed.result as Record<string, unknown> | undefined;
      if (result) {
        if (typeof result.conversation_id === "string" && result.conversation_id) {
          conversationId = result.conversation_id;
        }
        if (typeof result.response === "string" && result.response.trim()) {
          fallbackResultText = result.response.trim();
        }
        const status = String(result.status ?? "");
        if (status === "SUCCESS") {
          lastError = undefined;
        } else if (status) {
          const errStr =
            typeof result.error === "string" && result.error.trim()
              ? result.error.trim()
              : `Antigravity CLI 执行异常 (${status})`;
          lastError = errStr;
        }
      }
    } else if (event === "error") {
      const errStr =
        typeof parsed.error === "string"
          ? parsed.error
          : typeof parsed.message === "string"
            ? parsed.message
            : undefined;
      if (errStr) lastError = errStr;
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

  const finalText = fallbackResultText.trim() || streamedText.trim();
  const finalThinking = streamedThinking.trim();
  const error =
    !signal.aborted && (lastError || (exitCode !== 0 && !finalText))
      ? lastError || stderrTail.trim() || `agy 进程退出 (${exitCode ?? "unknown"})`
      : undefined;

  return {
    content: finalText,
    ...(finalThinking ? { thinking: finalThinking } : {}),
    toolCalls: Array.from(toolMap.values()),
    modelLabel: run.modelId || "Antigravity CLI",
    externalSessionId: conversationId,
    error,
  };
}
