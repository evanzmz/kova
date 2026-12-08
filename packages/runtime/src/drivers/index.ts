import { existsSync } from "node:fs";
import { getLocalCliSpec } from "@kova/protocol";
import type { ClaimedRun, DriverCallbacks, DriverResult, RuntimeBridgeContext } from "../types.js";
import { runAcpDriver } from "./acp.js";
import { runAgyDriver } from "./agy.js";
import { runClaudeDriver } from "./claude.js";
import { runCodexDriver } from "./codex.js";
import { runPiDriver } from "./pi.js";
import { redactAndSanitizeText } from "./redact.js";
import { runStreamJsonDriver } from "./stream-json.js";

function wrapSanitizedCallbacks(callbacks: DriverCallbacks): DriverCallbacks {
  return {
    onDelta: (text) => callbacks.onDelta(redactAndSanitizeText(text)),
    onThinking: callbacks.onThinking
      ? (text) => callbacks.onThinking?.(redactAndSanitizeText(text))
      : undefined,
    onTool: (trace) => callbacks.onTool(trace),
    onFileAsset: (filePath, sourceTool) => callbacks.onFileAsset(filePath, sourceTool),
    onModelLabel: callbacks.onModelLabel,
  };
}

function sanitizeDriverResult(result: DriverResult): DriverResult {
  return {
    ...result,
    content: redactAndSanitizeText(result.content),
    ...(result.thinking ? { thinking: redactAndSanitizeText(result.thinking) } : {}),
    ...(result.error ? { error: redactAndSanitizeText(result.error) } : {}),
  };
}

export async function runCliDriver(
  run: ClaimedRun,
  cwd: string,
  bridge: RuntimeBridgeContext,
  signal: AbortSignal,
  callbacks: DriverCallbacks
): Promise<DriverResult> {
  if (!existsSync(cwd)) {
    return {
      content: "",
      toolCalls: [],
      error: `本地工作目录不存在（${cwd}），请使用 --cwd <有效目录> 重新运行 kova-runtime connect`,
    };
  }

  const safeCallbacks = wrapSanitizedCallbacks(callbacks);
  const spec = getLocalCliSpec(run.provider);
  const protocol = spec?.protocol;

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
      rawResult = await runAcpDriver(run, cwd, bridge, signal, safeCallbacks);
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

  return sanitizeDriverResult(rawResult);
}
