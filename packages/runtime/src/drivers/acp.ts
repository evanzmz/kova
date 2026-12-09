import { setTimeout as delay } from "node:timers/promises";
import { getLocalCliSpec } from "@kova/protocol";
import type {
  ClaimedRun,
  DriverCallbacks,
  DriverResult,
  RuntimeBridgeContext,
  ToolCallTrace,
} from "../types.js";
import { formatToolInputPreview, formatToolOutputPreview, killProcessTree } from "./shared.js";

import {
  ACP_MODEL_CLIENT_CAPABILITIES,
  asAcpRecord,
  configureAcpSession,
  readAcpModels,
  readAcpOptionsUpdate,
} from "./acp-models.js";
import { startAcpClient } from "./acp-rpc.js";
import { CLI_VERSION } from "../version.js";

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

function readPermissionOptionId(option: Record<string, unknown>): string | null {
  if (typeof option.optionId === "string" && option.optionId) return option.optionId;
  if (typeof option.id === "string" && option.id) return option.id;
  return null;
}

function isOneShotAllowOption(option: Record<string, unknown>): boolean {
  const kind = typeof option.kind === "string" ? option.kind.toLowerCase() : "";
  const name = typeof option.name === "string" ? option.name.toLowerCase() : "";
  // Never auto-select a persistent grant, even when the agent only offers that.
  if (kind.includes("always") || name.includes("always")) return false;
  return kind === "allow_once" || kind === "allow" || name.includes("allow");
}

/** Upper bound for waiting on late `config_option_update` frames from a freshly created session. */
const ACP_SESSION_OPTIONS_WAIT_MS = 3_000;

/**
 * ACP agents may publish their session config options as an asynchronous notification instead of
 * inline in the `session/new` result. Waiting a fixed, short amount of time misreads a slow agent
 * as "does not support this setting"; wait for the notification itself, bounded by a deadline.
 */
async function waitForAcpSessionOptions(
  optionsBySession: Map<string, unknown[]>,
  sessionId: string,
  exited: Promise<void>,
  signal: AbortSignal
): Promise<boolean> {
  if (optionsBySession.has(sessionId)) return true;
  const exitedEarly = exited.then(() => true);
  const deadline = Date.now() + ACP_SESSION_OPTIONS_WAIT_MS;
  while (!optionsBySession.has(sessionId)) {
    if (signal.aborted) throw new Error("已取消执行");
    const remaining = deadline - Date.now();
    if (remaining <= 0) return false;
    const stopped = await Promise.race([
      exitedEarly,
      delay(Math.min(120, remaining), undefined, { signal }).then(() => false),
    ]);
    if (stopped) return false;
  }
  return true;
}

/**
 * True when the session already carries usable capability info -- either the modern
 * `configOptions` frames or the legacy `models` object. Those sessions must not wait for a
 * notification that will never arrive, or every turn pays the full wait budget.
 */
function sessionReportsCapabilities(session: unknown): boolean {
  const options = asAcpRecord(session)?.configOptions;
  if (Array.isArray(options) && options.length > 0) return true;
  return readAcpModels(session).models.length > 0;
}

function selectPermissionOptionId(params: unknown): string | null {
  if (!params || typeof params !== "object") return null;
  const rec = params as Record<string, unknown>;
  const options = Array.isArray(rec.options) ? rec.options : [];
  const candidates: { option: Record<string, unknown>; id: string }[] = [];
  for (const opt of options) {
    if (!opt || typeof opt !== "object") continue;
    const option = opt as Record<string, unknown>;
    const id = readPermissionOptionId(option);
    if (id) candidates.push({ option, id });
  }

  // Prefer an explicit one-shot grant, then accept the legacy `kind: "allow"` / name-only shapes.
  const once = candidates.find(
    (entry) => String(entry.option.kind ?? "").toLowerCase() === "allow_once"
  );
  if (once) return once.id;
  return candidates.find((entry) => isOneShotAllowOption(entry.option))?.id ?? null;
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
  bridge: RuntimeBridgeContext,
  signal: AbortSignal,
  callbacks: DriverCallbacks,
  discoveredArgs?: readonly string[]
): Promise<DriverResult> {
  const spec = getLocalCliSpec(run.provider);
  const binary = run.binaryPath || spec?.command || run.provider;
  const acpArgs = [...(discoveredArgs ?? spec?.acpArgs ?? ["acp"])];
  const startupFlags = spec?.acpSessionFlags;
  if (startupFlags) {
    if (run.modelId) acpArgs.push(startupFlags.model, run.modelId);
    if (run.reasoningEffort && startupFlags.reasoningEffort) {
      acpArgs.push(startupFlags.reasoningEffort, run.reasoningEffort);
    }
  }

  const resumeSessionId =
    run.externalSessionId && !run.externalSessionId.startsWith("kova-")
      ? run.externalSessionId
      : undefined;

  let streamingCurrentTurn = false;
  let deliverable = "";
  let lastTextBlock = "";
  let fullText = "";
  let thinking = "";
  let stderrTail = "";
  const toolMap = new Map<string, ToolCallTrace>();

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

  const optionsBySession = new Map<string, unknown[]>();
  const acp = startAcpClient(binary, acpArgs, cwd, (msg) => {
    const updated = readAcpOptionsUpdate(msg);
    if (updated) optionsBySession.set(updated.sessionId, updated.configOptions);
    const method = typeof msg.method === "string" ? msg.method : "";
    const params = (msg.params as Record<string, unknown> | undefined) ?? {};

    // Agent-initiated RPC request (e.g. permission approval)
    if (msg.id !== undefined && method) {
      if (method === "session/request_permission") {
        const optionId =
          bridge.acpPermissionPolicy !== "cancel" &&
          streamingCurrentTurn &&
          params.sessionId === sessionId
            ? selectPermissionOptionId(params)
            : null;
        if (optionId) {
          acp.write({
            jsonrpc: "2.0",
            id: msg.id,
            result: { outcome: { outcome: "selected", optionId } },
          });
        } else {
          acp.write({
            jsonrpc: "2.0",
            id: msg.id,
            result: { outcome: { outcome: "cancelled" } },
          });
        }
      } else {
        acp.write({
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

  acp.child.stderr.on("data", (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString("utf8")).slice(-2000);
  });
  const onAbort = (): void => killProcessTree(acp.child, { force: true });
  signal.addEventListener("abort", onAbort, { once: true });

  let sessionId = resumeSessionId;
  let modelLabel: string = run.provider;

  try {
    if (signal.aborted) throw new Error("已取消执行");
    const initialized = asAcpRecord(
      await acp.request(
        "initialize",
        {
          protocolVersion: 1,
          clientInfo: { name: "kova-runtime", version: CLI_VERSION },
          clientCapabilities: ACP_MODEL_CLIENT_CAPABILITIES,
        },
        RPC_HANDSHAKE_TIMEOUT_MS
      )
    );

    let session: Record<string, unknown> | undefined;
    if (resumeSessionId) {
      const capabilities = asAcpRecord(initialized?.agentCapabilities);
      const resume = asAcpRecord(capabilities?.sessionCapabilities)?.resume;
      const methods =
        capabilities?.loadSession && !resume
          ? ["session/load", "session/resume"]
          : ["session/resume", ...(capabilities?.loadSession ? ["session/load"] : [])];
      let resumed = false;
      for (const method of methods) {
        try {
          session = asAcpRecord(
            await acp.request(
              method,
              { cwd, sessionId: resumeSessionId, mcpServers: [] },
              RPC_HANDSHAKE_TIMEOUT_MS
            )
          );
          resumed = true;
          break;
        } catch {
          if (signal.aborted) throw new Error("已取消执行");
        }
      }
      if (!resumed) {
        // The CLI lost (or never supported) the stored session: start a fresh one and let the
        // driver report the new id so the control plane overwrites the stale pointer.
        console.warn(
          `[kova-runtime] ${spec?.displayName ?? run.provider} 无法恢复会话 ${resumeSessionId}，已新建会话`
        );
        sessionId = undefined;
      }
    }
    const isNewSession = !sessionId;
    if (!sessionId) {
      session = asAcpRecord(
        await acp.request("session/new", { cwd, mcpServers: [] }, RPC_HANDSHAKE_TIMEOUT_MS)
      );
    }
    const reportedId = session?.sessionId ?? session?.session_id;
    if (typeof reportedId === "string") sessionId = reportedId;
    if (!sessionId) {
      throw new Error(`${spec?.displayName ?? run.provider} session/new 未返回 sessionId`);
    }

    if (
      (run.modelId || run.reasoningEffort) &&
      !optionsBySession.has(sessionId) &&
      !sessionReportsCapabilities(session)
    ) {
      await waitForAcpSessionOptions(optionsBySession, sessionId, acp.exited, signal);
    }
    const latestOptions = optionsBySession.get(sessionId);
    if (latestOptions) session = { ...session, configOptions: latestOptions };
    const models = readAcpModels(session);
    session = asAcpRecord(
      await configureAcpSession(
        acp.request,
        sessionId,
        session,
        run.modelId,
        run.reasoningEffort,
        { model: Boolean(startupFlags?.model), effort: Boolean(startupFlags?.reasoningEffort) },
        RPC_HANDSHAKE_TIMEOUT_MS
      )
    );

    // Only report a model the CLI actually confirmed for this session. Falling back to
    // `run.modelId` made the UI claim a switch the CLI may have silently ignored.
    const configuredModels = readAcpModels(session);
    const actualModel = configuredModels.defaultModel ?? models.defaultModel;
    if (actualModel) {
      modelLabel =
        configuredModels.models.find((model) => model.id === actualModel)?.name ??
        models.models.find((model) => model.id === actualModel)?.name ??
        actualModel;
      callbacks.onModelLabel?.(modelLabel);
    }

    if (signal.aborted) throw new Error("已取消执行");
    const effectivePrompt =
      isNewSession && run.systemPrompt?.trim()
        ? [run.systemPrompt.trim(), run.prompt].join("\n\n")
        : run.prompt;
    streamingCurrentTurn = true;
    await acp.request(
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
      modelLabel,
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
      modelLabel,
      externalSessionId: sessionId,
      error: message,
    };
  } finally {
    signal.removeEventListener("abort", onAbort);
    if (signal.aborted) {
      killProcessTree(acp.child, { force: true });
      acp.close();
    } else {
      // Close stdin first so the CLI flushes its own session transcript (resume depends on it),
      // and only escalate to a kill when it ignores the graceful shutdown.
      acp.close();
      await Promise.race([acp.exited, delay(1500)]);
      killProcessTree(acp.child);
    }
  }
}
