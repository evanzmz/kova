import type { DaemonRunEvent, ToolCallTrace } from "./daemon.js";
import type { PiSessionStatsSnapshot, ThinkingLevel } from "./execution.js";

export type AgentExecutionMode = "cloud_sandbox" | "local_bridge";

export type KovaAssistantMessageEvent =
  { type: "text_delta"; delta: string } | { type: "thinking_delta"; delta: string };

/**
 * Unified Agent event stream aligned with Pi's canonical lifecycle so Cloud Harness Sandboxes
 * and Local Bridged CLIs emit the exact same event shape.
 */
export type KovaAgentEvent =
  | {
      type: "agent_start";
      runId: string;
      mode: AgentExecutionMode;
      agentName: string;
      agentHandle: string;
      modelLabel?: string;
      thinkingLevel?: ThinkingLevel;
    }
  | {
      type: "run_queued";
      runId: string;
      mode: AgentExecutionMode;
      machineId: string;
      runtimeId: string;
      agentName: string;
      agentHandle: string;
      modelLabel?: string;
      externalSessionId?: string;
    }
  | { type: "turn_start" }
  | { type: "turn_end" }
  | {
      type: "message_update";
      assistantMessageEvent: KovaAssistantMessageEvent;
    }
  | {
      type: "tool_execution_start";
      toolCallId: string;
      toolName: string;
      args: unknown;
      input?: string;
    }
  | {
      type: "tool_execution_update";
      toolCallId: string;
      toolName: string;
      args: unknown;
      partialResult: unknown;
    }
  | {
      type: "tool_execution_end";
      toolCallId: string;
      toolName: string;
      result: unknown;
      isError: boolean;
      durationMs?: number;
      input?: string;
      output?: string;
      outputTruncated?: boolean;
    }
  | {
      type: "agent_end";
      mode: AgentExecutionMode;
      aborted: boolean;
      error?: string;
      stats?: PiSessionStatsSnapshot | null;
    };

export type KovaAgentEventListener = (event: KovaAgentEvent) => void;
export type DaemonEventInput = DaemonRunEvent;

export function fromDaemonRunEvent(
  payload: DaemonEventInput,
  meta: { runId: string; provider: string; mode?: AgentExecutionMode }
): KovaAgentEvent | null {
  if (payload.type === "start") {
    return {
      type: "agent_start",
      runId: meta.runId,
      mode: meta.mode ?? "local_bridge",
      agentName: payload.agentName ?? meta.provider.toUpperCase(),
      agentHandle: meta.provider,
      modelLabel: payload.modelLabel,
    };
  }

  if (payload.type === "delta" && payload.text) {
    return {
      type: "message_update",
      assistantMessageEvent: {
        type: "text_delta",
        delta: payload.text,
      },
    };
  }

  if (payload.type === "thinking" && payload.text) {
    return {
      type: "message_update",
      assistantMessageEvent: {
        type: "thinking_delta",
        delta: payload.text,
      },
    };
  }

  if (payload.type === "tool" && payload.trace) {
    if (payload.trace.status === "running") {
      return {
        type: "tool_execution_start",
        toolCallId: payload.trace.id,
        toolName: payload.trace.name,
        args: payload.trace.input,
        ...(payload.trace.input !== undefined ? { input: payload.trace.input } : {}),
      };
    }
    return {
      type: "tool_execution_end",
      toolCallId: payload.trace.id,
      toolName: payload.trace.name,
      result: payload.trace.output,
      isError: payload.trace.status === "error",
      durationMs: payload.trace.durationMs,
      ...(payload.trace.input !== undefined ? { input: payload.trace.input } : {}),
      ...(payload.trace.output !== undefined ? { output: payload.trace.output } : {}),
      ...(payload.trace.outputTruncated ? { outputTruncated: true } : {}),
    };
  }

  return null;
}

export function extractTextDelta(event: KovaAgentEvent): string | null {
  if (
    event.type === "message_update" &&
    event.assistantMessageEvent.type === "text_delta" &&
    event.assistantMessageEvent.delta
  ) {
    return event.assistantMessageEvent.delta;
  }
  return null;
}

export function extractThinkingDelta(event: KovaAgentEvent): string | null {
  if (
    event.type === "message_update" &&
    event.assistantMessageEvent.type === "thinking_delta" &&
    event.assistantMessageEvent.delta
  ) {
    return event.assistantMessageEvent.delta;
  }
  return null;
}

export function extractToolTrace(event: KovaAgentEvent): ToolCallTrace | null {
  if (event.type === "tool_execution_start") {
    return {
      id: event.toolCallId,
      kind: "tool",
      name: event.toolName,
      status: "running",
      ...(event.input !== undefined ? { input: event.input } : {}),
    };
  }
  if (event.type === "tool_execution_end") {
    return {
      id: event.toolCallId,
      kind: "tool",
      name: event.toolName,
      status: event.isError ? "error" : "done",
      durationMs: event.durationMs,
      ...(event.input !== undefined ? { input: event.input } : {}),
      ...(event.output !== undefined ? { output: event.output } : {}),
      ...(event.outputTruncated ? { outputTruncated: true } : {}),
    };
  }
  return null;
}
