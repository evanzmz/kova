import { existsSync } from "node:fs";
import { getLocalCliSpec } from "@kova/protocol";
import type {
  ClaimedRun,
  DriverCallbacks,
  DriverResult,
  RuntimeBridgeContext,
  ToolCallTrace,
} from "../types.js";
import { runAcpDriver } from "./acp.js";
import { runAgyDriver } from "./agy.js";
import { runClaudeDriver } from "./claude.js";
import { runCodexDriver } from "./codex.js";
import { runPiDriver } from "./pi.js";
import { redactAndSanitizeText } from "./redact.js";
import {
  TOOL_INPUT_PREVIEW_MAX_BYTES,
  TOOL_OUTPUT_PREVIEW_MAX_BYTES,
  truncateUtf8Preview,
} from "./shared.js";
import { runStreamJsonDriver } from "./stream-json.js";

function sanitizeToolTrace(trace: ToolCallTrace): ToolCallTrace {
  const safeInput = trace.input
    ? truncateUtf8Preview(redactAndSanitizeText(trace.input), TOOL_INPUT_PREVIEW_MAX_BYTES).text
    : undefined;
  let safeOutput: string | undefined;
  let outputTruncated = trace.outputTruncated;
  if (trace.output) {
    const res = truncateUtf8Preview(
      redactAndSanitizeText(trace.output),
      TOOL_OUTPUT_PREVIEW_MAX_BYTES
    );
    safeOutput = res.text;
    if (res.truncated) outputTruncated = true;
  }
  const safeText = trace.text ? redactAndSanitizeText(trace.text) : undefined;

  return {
    ...trace,
    ...(safeInput !== undefined ? { input: safeInput } : {}),
    ...(safeOutput !== undefined ? { output: safeOutput } : {}),
    ...(outputTruncated ? { outputTruncated: true } : {}),
    ...(safeText !== undefined ? { text: safeText } : {}),
  };
}

/**
 * Records an exact chronological timeline of interleaved `thinking` segments and
 * `tool` calls (with redacted/bounded `input` & `output`) across every CLI driver.
 */
class ExecutionTraceRecorder {
  private timeline: ToolCallTrace[] = [];
  private thinkSeq = 0;

  private sealOpenThinking(): void {
    const last = this.timeline[this.timeline.length - 1];
    if (last && last.kind === "thinking" && last.status === "running") {
      last.status = "done";
      last.text = last.text?.trim() ?? "";
      if (!last.text) {
        this.timeline.pop();
      }
    }
  }

  onThinking(delta: string): string {
    const safeDelta = redactAndSanitizeText(delta);
    if (!safeDelta) return "";

    const last = this.timeline[this.timeline.length - 1];
    if (last && last.kind === "thinking" && last.status === "running") {
      last.text = `${last.text ?? ""}${safeDelta}`;
    } else if (safeDelta.trim()) {
      this.thinkSeq += 1;
      this.timeline.push({
        id: `think-${this.thinkSeq}`,
        kind: "thinking",
        name: "thinking",
        status: "running",
        text: safeDelta.replace(/^\n+/, ""),
      });
    }
    return safeDelta;
  }

  onTool(trace: ToolCallTrace): ToolCallTrace {
    this.sealOpenThinking();
    const safe = sanitizeToolTrace({ ...trace, kind: trace.kind ?? "tool" });
    const existingIdx = this.timeline.findIndex(
      (item) => item.id === safe.id && item.kind !== "thinking"
    );
    if (existingIdx >= 0) {
      const prev = this.timeline[existingIdx];
      const merged: ToolCallTrace = {
        ...prev,
        ...safe,
        input: safe.input ?? prev.input,
        output: safe.output ?? prev.output,
        outputTruncated: safe.outputTruncated ?? prev.outputTruncated,
      };
      this.timeline[existingIdx] = merged;
      return merged;
    }
    this.timeline.push(safe);
    return safe;
  }

  onDelta(delta: string): string {
    const safeDelta = redactAndSanitizeText(delta);
    if (safeDelta.trim()) {
      this.sealOpenThinking();
    }
    return safeDelta;
  }

  finalize(driverToolCalls: ToolCallTrace[]): ToolCallTrace[] {
    this.sealOpenThinking();

    // Merge any final tool entries from driver that were not emitted via onTool
    for (const raw of driverToolCalls) {
      const safe = sanitizeToolTrace({ ...raw, kind: raw.kind ?? "tool" });
      const idx = this.timeline.findIndex(
        (item) => item.id === safe.id && item.kind !== "thinking"
      );
      if (idx >= 0) {
        const prev = this.timeline[idx];
        this.timeline[idx] = {
          ...prev,
          ...safe,
          input: safe.input ?? prev.input,
          output: safe.output ?? prev.output,
          outputTruncated: safe.outputTruncated ?? prev.outputTruncated,
        };
      } else {
        this.timeline.push(safe);
      }
    }

    return this.timeline.filter((item) => item.kind !== "thinking" || Boolean(item.text?.trim()));
  }
}

function sanitizeDriverResult(
  result: DriverResult,
  recorder: ExecutionTraceRecorder
): DriverResult {
  const finalTimeline = recorder.finalize(result.toolCalls);
  return {
    ...result,
    content: redactAndSanitizeText(result.content),
    ...(result.thinking ? { thinking: redactAndSanitizeText(result.thinking) } : {}),
    toolCalls: finalTimeline,
    ...(result.error ? { error: redactAndSanitizeText(result.error) } : {}),
  };
}

const ACP_SESSION_PREFIX = "kova:acp:";

export async function runCliDriver(
  run: ClaimedRun,
  cwd: string,
  bridge: RuntimeBridgeContext,
  signal: AbortSignal,
  callbacks: DriverCallbacks,
  discoveredAcpArgs?: readonly string[]
): Promise<DriverResult> {
  if (!existsSync(cwd)) {
    return {
      content: "",
      toolCalls: [],
      error: `工作目录不存在（${cwd}），请检查目录是否存在或在界面重新选择工作目录`,
    };
  }

  const recorder = new ExecutionTraceRecorder();
  const safeCallbacks: DriverCallbacks = {
    onDelta: (text) => {
      const safe = recorder.onDelta(text);
      if (safe) callbacks.onDelta(safe);
    },
    onThinking: callbacks.onThinking
      ? (text) => {
          const safe = recorder.onThinking(text);
          if (safe) callbacks.onThinking?.(safe);
        }
      : undefined,
    onTool: (trace) => {
      const merged = recorder.onTool(trace);
      callbacks.onTool(merged);
    },
    onFileAsset: (filePath, sourceTool) => callbacks.onFileAsset(filePath, sourceTool),
    onModelLabel: callbacks.onModelLabel,
  };

  const spec = getLocalCliSpec(run.provider);
  const primaryProtocol = spec?.protocol;
  const fallbackAcp = primaryProtocol === "external" || primaryProtocol === "zcode";
  const hasStreamSession = primaryProtocol === "stream-json";
  const previousId = run.externalSessionId?.startsWith("kova-") ? undefined : run.externalSessionId;
  const pinnedAcp = hasStreamSession && previousId?.startsWith(ACP_SESSION_PREFIX);
  const acpArgs = discoveredAcpArgs ?? spec?.acpArgs;
  const useAcp =
    primaryProtocol === "acp" ||
    (fallbackAcp && Boolean(acpArgs)) ||
    (hasStreamSession && (pinnedAcp || (!previousId && discoveredAcpArgs)));
  const protocol = useAcp ? "acp" : primaryProtocol;

  if (pinnedAcp && !acpArgs) {
    return {
      content: "",
      toolCalls: [],
      error: "暂时无法连接此会话的 ACP 入口，请检查本地 CLI 后重试",
    };
  }
  if (protocol === "stream-json" && run.reasoningEffort) {
    return {
      content: "",
      toolCalls: [],
      error: previousId
        ? "此会话使用的连接方式不支持调整思考强度。可改回自动继续聊天，或新建会话选择档位"
        : "本地 CLI 尚未报告可用的 ACP 入口，请重新连接后再调整思考强度",
    };
  }

  let rawResult: DriverResult;
  switch (protocol) {
    case "agy":
      rawResult = await runAgyDriver(run, cwd, bridge, signal, safeCallbacks);
      break;
    case "pi":
      rawResult = await runPiDriver(run, cwd, bridge, signal, safeCallbacks);
      break;
    case "codex":
      rawResult = await runCodexDriver(run, cwd, bridge, signal, safeCallbacks);
      break;
    case "claude":
      rawResult = await runClaudeDriver(run, cwd, bridge, signal, safeCallbacks);
      break;
    case "acp":
      rawResult = await runAcpDriver(
        pinnedAcp
          ? { ...run, externalSessionId: previousId?.slice(ACP_SESSION_PREFIX.length) }
          : run,
        cwd,
        bridge,
        signal,
        safeCallbacks,
        acpArgs
      );
      if (hasStreamSession && rawResult.externalSessionId) {
        rawResult.externalSessionId = ACP_SESSION_PREFIX + rawResult.externalSessionId;
      }
      break;
    case "stream-json":
      rawResult = await runStreamJsonDriver(run, cwd, bridge, signal, safeCallbacks);
      break;
    default:
      rawResult = {
        content: "",
        toolCalls: [],
        error: `${spec?.displayName ?? String(run.provider)} 已被探测在线，但该 CLI 的专用协议适配器（${protocol ?? "unknown"}）尚未接入执行驱动`,
      };
      break;
  }

  return sanitizeDriverResult(rawResult, recorder);
}
