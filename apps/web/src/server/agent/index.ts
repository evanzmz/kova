import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  agentChatMessages,
  roomMessages,
  roomThreadMessages,
  secretaryMessages,
  taskSessionMessages,
} from "@/db/schema";
import { deleteHarnessSession, getHarnessSessionRecord } from "@/server/agent/sessions-repo";
import {
  CLOUD_HARNESS_DISPLAY_NAME,
  getTenantSandboxOverview,
} from "@/server/domains/sandboxes/service";
import type { ExecutionSurface, PiSessionStatsSnapshot } from "@kova/protocol";
import {
  dispatchCloudSandboxAgent,
  dispatchLocalBridgeAgent,
  resolveLocalRuntimeTarget,
  type ResolvedLocalRuntimeTarget,
} from "./local-bridge";
import {
  type AgentExecutionMode,
  type AgentExecutionRequest,
  type AgentExecutionResult,
  type KovaAgentEventListener,
  type TenantContext,
} from "./types";

export interface ResolvedAgentRoute {
  mode: AgentExecutionMode;
  localTarget: ResolvedLocalRuntimeTarget | null;
}

/**
 * Inspects whether a request routes to a bridged local machine or the tenant's Cloud Harness Sandbox.
 */
export async function resolveAgentRoute(
  runtimeId?: string | null,
  access?: { workspaceId: string; userId?: string }
): Promise<ResolvedAgentRoute> {
  const localTarget = await resolveLocalRuntimeTarget(runtimeId, access);
  if (localTarget) {
    return { mode: "local_bridge", localTarget };
  }
  return { mode: "cloud_sandbox", localTarget: null };
}

/**
 * Unified Agent Layer entry point (100% decoupled from host-process Pi SDK):
 *   Business Domain -> runAgent(request, onEvent)
 *     ├── Local Runtime target (`@kova/runtime`) -> Local Bridge
 *     └── Cloud default                           -> Cloud Harness Sandbox (on-demand Podman / CubeSandbox)
 */
export async function runAgent(
  request: AgentExecutionRequest,
  onEvent?: KovaAgentEventListener
): Promise<AgentExecutionResult> {
  const route = await resolveAgentRoute(request.runtimeId, {
    workspaceId: request.tenant.workspaceId,
    userId: request.tenant.userId,
  });

  if (route.mode === "local_bridge" && route.localTarget) {
    return dispatchLocalBridgeAgent(request, route.localTarget, onEvent);
  }

  return dispatchCloudSandboxAgent(request, onEvent);
}

/**
 * Reads lightweight session stats directly from PostgreSQL messages + `harness_sessions` pointer
 * (works instantaneously even when the Cloud Harness Sandbox is in standby).
 */
export async function inspectAgentSession(params: {
  tenant: TenantContext;
  surface: ExecutionSurface;
  scopeKey: string;
  scopeId: string;
}): Promise<{
  modelLabel: string;
  externalSessionId: string | null;
  sandboxStatus: string;
  stats: PiSessionStatsSnapshot;
}> {
  const [pointer, sandboxOverview, messageCounts] = await Promise.all([
    getHarnessSessionRecord(params.scopeKey),
    getTenantSandboxOverview(params.tenant.workspaceId, params.tenant.userId),
    countMessagesForSurface(params.surface, params.scopeId, params.tenant.workspaceId),
  ]);

  const sandboxStatus =
    sandboxOverview.instance?.status === "running"
      ? "运行中"
      : sandboxOverview.instance?.status === "starting"
        ? "启动中"
        : "待命";

  const stats: PiSessionStatsSnapshot = {
    userMessages: messageCounts.userMessages,
    assistantMessages: messageCounts.assistantMessages,
    toolCalls: messageCounts.toolCalls,
    totalMessages: messageCounts.userMessages + messageCounts.assistantMessages,
    tokens: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0,
    },
    cost: 0,
    contextUsage: null,
  };

  return {
    modelLabel: pointer?.lastModelLabel ?? `${CLOUD_HARNESS_DISPLAY_NAME} · Pi`,
    externalSessionId: pointer?.externalSessionId ?? null,
    sandboxStatus,
    stats,
  };
}

async function countMessagesForSurface(
  surface: ExecutionSurface,
  scopeId: string,
  workspaceId: string
): Promise<{ userMessages: number; assistantMessages: number; toolCalls: number }> {
  const rows =
    surface === "secretary"
      ? await db
          .select({
            senderKind: secretaryMessages.senderKind,
            toolCalls: secretaryMessages.toolCalls,
          })
          .from(secretaryMessages)
          .where(eq(secretaryMessages.workspaceId, workspaceId))
      : surface === "agent_chat"
        ? await db
            .select({
              senderKind: agentChatMessages.senderKind,
              toolCalls: agentChatMessages.toolCalls,
            })
            .from(agentChatMessages)
            .where(
              and(
                eq(agentChatMessages.workspaceId, workspaceId),
                scopeId.startsWith("custom:") || scopeId.startsWith("runtime:")
                  ? eq(agentChatMessages.targetKey, scopeId)
                  : eq(agentChatMessages.sessionId, scopeId)
              )
            )
        : surface === "room"
          ? await db
              .select({ senderKind: roomMessages.senderKind, toolCalls: roomMessages.toolCalls })
              .from(roomMessages)
              .where(eq(roomMessages.roomId, scopeId))
          : surface === "room_thread"
            ? await db
                .select({
                  senderKind: roomThreadMessages.senderKind,
                  toolCalls: roomThreadMessages.toolCalls,
                })
                .from(roomThreadMessages)
                .where(eq(roomThreadMessages.threadId, scopeId))
            : await db
                .select({
                  senderKind: taskSessionMessages.senderKind,
                  toolCalls: taskSessionMessages.toolCalls,
                })
                .from(taskSessionMessages)
                .where(eq(taskSessionMessages.sessionId, scopeId));

  let userMessages = 0;
  let assistantMessages = 0;
  let toolCalls = 0;
  for (const row of rows) {
    if (row.senderKind === "human") userMessages += 1;
    else assistantMessages += 1;
    if (Array.isArray(row.toolCalls)) {
      toolCalls += row.toolCalls.filter((t) => t.kind !== "thinking" && t.kind !== "note").length;
    }
  }
  return { userMessages, assistantMessages, toolCalls };
}

/**
 * Deletes the PostgreSQL Harness session pointer when a conversation is reset.
 * Next message automatically allocates a fresh `externalSessionId` on the mounted volume.
 */
export async function deleteAgentSessionSnapshot(params: { scopeKey: string }): Promise<void> {
  await deleteHarnessSession(params.scopeKey);
}

export {
  extractTextDelta,
  extractThinkingDelta,
  extractToolTrace,
  fromDaemonRunEvent,
  type DaemonEventInput,
} from "./events";
export {
  AgentRouteError,
  type AgentExecutionMode,
  type AgentExecutionRequest,
  type AgentExecutionResult,
  type AgentIdentity,
  type BridgedAgentExecutionResult,
  type KovaAgentEvent,
  type KovaAgentEventListener,
  type KovaAssistantMessageEvent,
  type TenantContext,
} from "./types";
