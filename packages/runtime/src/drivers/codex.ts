import { spawn } from "node:child_process";
import { resolveCliInvocation } from "./cli-invocation.js";
import readline from "node:readline";
import { isRuntimeReasoningEffort } from "@kova/protocol";
import { buildCodexMcpInjection } from "../context/index.js";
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
  formatToolInputPreview,
  formatToolOutputPreview,
  killProcessTree,
} from "./shared.js";

/**
 * Codex CLI Driver (`codex exec --json` / `codex exec resume --json`)
 */
export async function runCodexDriver(
  run: ClaimedRun,
  cwd: string,
  bridge: RuntimeBridgeContext,
  signal: AbortSignal,
  callbacks: DriverCallbacks
): Promise<DriverResult> {
  const binary = run.binaryPath || "codex";
  const mcpInjection = buildCodexMcpInjection(run, bridge);
  const modelArgs = [
    ...(run.modelId ? ["-m", run.modelId] : []),
    ...(isRuntimeReasoningEffort(run.reasoningEffort)
      ? ["-c", `model_reasoning_effort=${JSON.stringify(run.reasoningEffort)}`]
      : []),
  ];
  const effectivePrompt =
    !run.externalSessionId && run.systemPrompt?.trim()
      ? `${run.systemPrompt.trim()}\n\n${run.prompt}`
      : run.prompt;

  const args = run.externalSessionId
    ? [
        "exec",
        "resume",
        "--json",
        "--skip-git-repo-check",
        ...mcpInjection.configArgs,
        ...modelArgs,
        run.externalSessionId,
        effectivePrompt,
      ]
    : [
        "exec",
        "--json",
        "--skip-git-repo-check",
        "-C",
        cwd,
        ...mcpInjection.configArgs,
        ...modelArgs,
        effectivePrompt,
      ];

  const launch = resolveCliInvocation(binary, args);
  const child = spawn(launch.command, launch.args, {
    cwd,
    env: mcpInjection.env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin.end();

  const onAbort = (): void => killProcessTree(child, { force: true });
  signal.addEventListener("abort", onAbort, { once: true });

  let threadId: string | undefined = run.externalSessionId;
  let accumulatedText = "";
  let accumulatedThinking = "";
  const streamedByItemId = new Map<string, string>();
  const streamedThinkingByItemId = new Map<string, string>();
  const toolMap = new Map<string, ToolCallTrace>();
  let lastError: string | undefined;
  let stderrTail = "";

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

    const type = String(parsed.type ?? "");
    if (type === "thread.started" && typeof parsed.thread_id === "string") {
      threadId = parsed.thread_id;
    } else if (type === "item.started" || type === "item.updated" || type === "item.completed") {
      const item = parsed.item as Record<string, unknown> | undefined;
      if (!item) return;
      const itemId = String(item.id ?? `item-${toolMap.size + 1}`);
      const itemType = String(item.type ?? "");

      if (itemType === "reasoning") {
        const text =
          typeof item.text === "string" ? item.text : extractTextFromContent(item.content);
        if (text) {
          const prev = streamedThinkingByItemId.get(itemId) ?? "";
          if (text.startsWith(prev)) {
            const delta = text.slice(prev.length);
            if (delta) {
              if (prev === "" && accumulatedThinking.length > 0) {
                accumulatedThinking += "\n\n";
                callbacks.onThinking?.("\n\n");
              }
              accumulatedThinking += delta;
              callbacks.onThinking?.(delta);
            }
            streamedThinkingByItemId.set(itemId, text);
          } else if (type === "item.completed" && text !== prev) {
            if (accumulatedThinking.length > 0) {
              accumulatedThinking += "\n\n";
              callbacks.onThinking?.("\n\n");
            }
            accumulatedThinking += text;
            callbacks.onThinking?.(text);
            streamedThinkingByItemId.set(itemId, text);
          }
        }
      } else if (itemType === "agent_message" || itemType === "agentMessage") {
        const text =
          typeof item.text === "string" ? item.text : extractTextFromContent(item.content);
        if (text) {
          const prev = streamedByItemId.get(itemId) ?? "";
          if (text.startsWith(prev)) {
            const delta = text.slice(prev.length);
            if (delta) {
              if (prev === "" && accumulatedText.length > 0) {
                accumulatedText += "\n\n";
                callbacks.onDelta("\n\n");
              }
              accumulatedText += delta;
              callbacks.onDelta(delta);
            }
            streamedByItemId.set(itemId, text);
          } else if (type === "item.completed" && text !== prev) {
            if (accumulatedText.length > 0) {
              accumulatedText += "\n\n";
              callbacks.onDelta("\n\n");
            }
            accumulatedText += text;
            callbacks.onDelta(text);
            streamedByItemId.set(itemId, text);
          }
        }
      } else if (itemType === "command_execution" || itemType === "commandExecution") {
        const exitCode = typeof item.exit_code === "number" ? item.exit_code : undefined;
        const status: ToolCallTrace["status"] =
          type === "item.completed"
            ? exitCode !== undefined && exitCode !== 0
              ? "error"
              : "done"
            : "running";
        const rawCmd = Array.isArray(item.command) ? item.command.join(" ") : item.command;
        const input = formatToolInputPreview(rawCmd) ?? toolMap.get(itemId)?.input;
        const { output, outputTruncated } =
          type === "item.completed"
            ? formatToolOutputPreview(item.aggregated_output ?? item.output)
            : {};
        const trace: ToolCallTrace = {
          id: itemId,
          name: "bash",
          status,
          ...(input ? { input } : {}),
          ...(output ? { output } : {}),
          ...(outputTruncated ? { outputTruncated: true } : {}),
        };
        toolMap.set(itemId, trace);
        callbacks.onTool(trace);
      } else if (itemType === "file_change" || itemType === "fileChange") {
        const status: ToolCallTrace["status"] = type === "item.completed" ? "done" : "running";
        const input = formatToolInputPreview(item.changes) ?? toolMap.get(itemId)?.input;
        const trace: ToolCallTrace = {
          id: itemId,
          name: "edit",
          status,
          ...(input ? { input } : {}),
        };
        toolMap.set(itemId, trace);
        callbacks.onTool(trace);

        if (type === "item.completed" && Array.isArray(item.changes)) {
          for (const change of item.changes) {
            const filePath = extractFilePath(change);
            if (filePath) {
              callbacks.onFileAsset(filePath, "codex");
            }
          }
        }
      } else if (itemType === "mcp_tool_call" || itemType === "mcpToolCall") {
        const name = String(item.tool ?? item.name ?? "mcp");
        const status: ToolCallTrace["status"] =
          type === "item.completed" ? (item.error ? "error" : "done") : "running";
        const input =
          formatToolInputPreview(item.arguments ?? item.input) ?? toolMap.get(itemId)?.input;
        const { output, outputTruncated } =
          type === "item.completed" ? formatToolOutputPreview(item.result ?? item.error) : {};
        const trace: ToolCallTrace = {
          id: itemId,
          name,
          status,
          ...(input ? { input } : {}),
          ...(output ? { output } : {}),
          ...(outputTruncated ? { outputTruncated: true } : {}),
        };
        toolMap.set(itemId, trace);
        callbacks.onTool(trace);
      }
    } else if (type === "error") {
      if (typeof parsed.message === "string") {
        lastError = parsed.message;
      }
    } else if (type === "turn.failed") {
      const errObj = parsed.error as Record<string, unknown> | undefined;
      if (typeof errObj?.message === "string") {
        lastError = errObj.message;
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

  const finalText = accumulatedText.trim();
  const finalThinking = accumulatedThinking.trim();
  const error =
    !signal.aborted && exitCode !== 0 && !finalText
      ? lastError || stderrTail.trim() || `codex 进程退出 (${exitCode ?? "unknown"})`
      : undefined;

  return {
    content: finalText,
    ...(finalThinking ? { thinking: finalThinking } : {}),
    toolCalls: Array.from(toolMap.values()),
    externalSessionId: threadId,
    modelLabel: run.modelId || "codex (本地)",
    error,
  };
}
