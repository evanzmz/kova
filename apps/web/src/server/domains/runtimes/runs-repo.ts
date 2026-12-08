import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { agentRuns, agentRuntimes, roomThreads, taskSessions } from "@/db/schema";
import {
  getMachineHeartbeats,
  makeAgentChatScopeKey,
  makeRoomScopeKey,
  makeRoomThreadScopeKey,
  makeSecretaryScopeKey,
  makeTaskSessionScopeKey,
  publishDaemonEvent,
  publishWorkbenchEvent,
  releaseAgentRunLock,
} from "@/server/infra/realtime";
import type { AgentRunExecutionConfig, ExecutionSurface, ThinkingLevel } from "@kova/protocol";
import type { RuntimeProvider } from "@/types/workbench";

export interface AgentRunRecord {
  id: string;
  workspaceId: string;
  userId?: string;
  machineId: string;
  runtimeId: string;
  provider: RuntimeProvider;
  binaryPath?: string;
  scopeType: ExecutionSurface;
  scopeId: string;
  taskId?: string;
  triggerMessageId?: string;
  status: "queued" | "claimed" | "running" | "completed" | "failed" | "cancelled";
  prompt: string;
  systemPrompt?: string;
  modelProvider?: string;
  modelId?: string;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[];
  agentId?: string;
  agentName?: string;
  agentHandle?: string;
  externalSessionId?: string;
  error?: string;
  createdAt: string;
}

const STALE_RUN_HARD_TIMEOUT_MS = 5 * 60 * 1000;
const STALE_RUN_OFFLINE_GRACE_MS = 90 * 1000;

function toIso(date: Date | string): string {
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

export async function enqueueAgentRun(input: {
  workspaceId: string;
  userId?: string;
  machineId: string;
  runtimeId: string;
  scopeType: ExecutionSurface;
  scopeId: string;
  taskId?: string;
  triggerMessageId?: string;
  prompt: string;
  executionConfig?: AgentRunExecutionConfig | null;
  externalSessionId?: string | null;
}): Promise<{ id: string }> {
  const id = `run-${randomUUID().slice(0, 10)}`;
  const executionConfig = input.executionConfig
    ? {
        ...(input.executionConfig.systemPrompt
          ? { systemPrompt: input.executionConfig.systemPrompt }
          : {}),
        ...(input.executionConfig.modelProvider
          ? { modelProvider: input.executionConfig.modelProvider }
          : {}),
        ...(input.executionConfig.modelId ? { modelId: input.executionConfig.modelId } : {}),
        ...(input.executionConfig.thinkingLevel
          ? { thinkingLevel: input.executionConfig.thinkingLevel }
          : {}),
        ...(input.executionConfig.enabledConnectorIds
          ? { enabledConnectorIds: input.executionConfig.enabledConnectorIds }
          : {}),
        ...(input.executionConfig.agentId ? { agentId: input.executionConfig.agentId } : {}),
        ...(input.executionConfig.agentName ? { agentName: input.executionConfig.agentName } : {}),
        ...(input.executionConfig.agentHandle
          ? { agentHandle: input.executionConfig.agentHandle }
          : {}),
      }
    : null;

  await db.insert(agentRuns).values({
    id,
    workspaceId: input.workspaceId,
    userId: input.userId ?? null,
    machineId: input.machineId,
    runtimeId: input.runtimeId,
    scopeType: input.scopeType,
    scopeId: input.scopeId,
    taskId: input.taskId ?? null,
    triggerMessageId: input.triggerMessageId ?? null,
    status: "queued",
    prompt: input.prompt,
    executionConfig:
      executionConfig && Object.keys(executionConfig).length > 0 ? executionConfig : null,
    externalSessionId: input.externalSessionId ?? null,
    createdAt: new Date(),
  });

  await publishDaemonEvent(input.machineId, {
    type: "run_available",
    runId: id,
    runtimeId: input.runtimeId,
  });

  return { id };
}

export async function claimNextAgentRunForMachine(
  machineId: string,
  workspaceId: string
): Promise<AgentRunRecord | null> {
  const claimed = await db.execute<{
    id: string;
    workspace_id: string;
    user_id: string | null;
    machine_id: string;
    runtime_id: string;
    scope_type: string;
    scope_id: string;
    task_id: string | null;
    status: string;
    prompt: string;
    execution_config: AgentRunExecutionConfig | null;
    external_session_id: string | null;
    error: string | null;
    created_at: Date;
  }>(sql`
    UPDATE agent_runs
    SET status = 'running', started_at = NOW()
    WHERE id = (
      SELECT id FROM agent_runs
      WHERE machine_id = ${machineId}
        AND workspace_id = ${workspaceId}
        AND status = 'queued'
      ORDER BY created_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING *
  `);

  const row = claimed.rows[0];
  if (!row) return null;

  const [rt] = await db
    .select()
    .from(agentRuntimes)
    .where(eq(agentRuntimes.id, row.runtime_id))
    .limit(1);

  const cfg = row.execution_config ?? undefined;

  return {
    id: row.id,
    workspaceId: row.workspace_id,
    userId: row.user_id ?? undefined,
    machineId: row.machine_id,
    runtimeId: row.runtime_id,
    provider: (rt?.provider as RuntimeProvider) ?? "pi",
    binaryPath: rt?.binaryPath ?? undefined,
    scopeType: row.scope_type as ExecutionSurface,
    scopeId: row.scope_id,
    taskId: row.task_id ?? undefined,
    status: "running",
    prompt: row.prompt,
    systemPrompt: cfg?.systemPrompt,
    modelProvider: cfg?.modelProvider,
    modelId: cfg?.modelId,
    thinkingLevel: cfg?.thinkingLevel,
    enabledConnectorIds: cfg?.enabledConnectorIds,
    externalSessionId: row.external_session_id ?? undefined,
    error: row.error ?? undefined,
    createdAt: toIso(row.created_at),
  };
}

export async function getAgentRunById(runId: string): Promise<AgentRunRecord | null> {
  const [row] = await db.select().from(agentRuns).where(eq(agentRuns.id, runId)).limit(1);
  if (!row) return null;
  const [rt] = await db
    .select()
    .from(agentRuntimes)
    .where(eq(agentRuntimes.id, row.runtimeId))
    .limit(1);

  const cfg = row.executionConfig ?? undefined;

  return {
    id: row.id,
    workspaceId: row.workspaceId,
    userId: row.userId ?? undefined,
    machineId: row.machineId,
    runtimeId: row.runtimeId,
    provider: (rt?.provider as RuntimeProvider) ?? "pi",
    binaryPath: rt?.binaryPath ?? undefined,
    scopeType: row.scopeType as ExecutionSurface,
    scopeId: row.scopeId,
    taskId: row.taskId ?? undefined,
    triggerMessageId: row.triggerMessageId ?? undefined,
    status: row.status as AgentRunRecord["status"],
    prompt: row.prompt,
    systemPrompt: cfg?.systemPrompt,
    modelProvider: cfg?.modelProvider,
    modelId: cfg?.modelId,
    thinkingLevel: cfg?.thinkingLevel,
    enabledConnectorIds: cfg?.enabledConnectorIds,
    agentId: cfg?.agentId,
    agentName: cfg?.agentName,
    agentHandle: cfg?.agentHandle,
    externalSessionId: row.externalSessionId ?? undefined,
    error: row.error ?? undefined,
    createdAt: toIso(row.createdAt),
  };
}

export async function finishAgentRun(
  runId: string,
  input: {
    status: "completed" | "failed" | "cancelled";
    externalSessionId?: string;
    error?: string;
  }
): Promise<void> {
  const now = new Date();
  const [updated] = await db
    .update(agentRuns)
    .set({
      status: input.status,
      externalSessionId: input.externalSessionId ?? undefined,
      error: input.error ?? null,
      finishedAt: now,
    })
    .where(eq(agentRuns.id, runId))
    .returning();

  if (updated && input.externalSessionId && updated.scopeType === "task_session") {
    await db
      .update(taskSessions)
      .set({ externalSessionId: input.externalSessionId, updatedAt: now })
      .where(eq(taskSessions.id, updated.scopeId));
  }
}

export async function findActiveRunForScope(
  scopeType: ExecutionSurface,
  scopeId: string,
  userId?: string
): Promise<{ id: string; machineId: string } | null> {
  const conditions = [
    eq(agentRuns.scopeType, scopeType),
    eq(agentRuns.scopeId, scopeId),
    inArray(agentRuns.status, ["queued", "claimed", "running"]),
  ];
  if (userId) {
    conditions.push(eq(agentRuns.userId, userId));
  }
  const [row] = await db
    .select({ id: agentRuns.id, machineId: agentRuns.machineId })
    .from(agentRuns)
    .where(and(...conditions))
    .orderBy(desc(agentRuns.createdAt))
    .limit(1);
  return row ?? null;
}

export async function updateTaskSessionRuntime(
  sessionId: string,
  runtimeId: string | null
): Promise<void> {
  await db
    .update(taskSessions)
    .set({
      runtimeId: runtimeId || null,
      externalSessionId: null,
      updatedAt: new Date(),
    })
    .where(eq(taskSessions.id, sessionId));
}

/**
 * Self-heals stale agent runs whose sandbox/local bridge crashed or exceeded hard timeout:
 * marks them failed in PG, releases Redis run locks, and emits `*_stream_end` to unstick UI.
 */
export async function reapStaleAgentRuns(): Promise<{ reapedIds: string[] }> {
  const activeRows = await db
    .select()
    .from(agentRuns)
    .where(inArray(agentRuns.status, ["queued", "claimed", "running"]));

  if (activeRows.length === 0) {
    return { reapedIds: [] };
  }

  const machineIds = Array.from(new Set(activeRows.map((row) => row.machineId)));
  const heartbeats = await getMachineHeartbeats(machineIds);
  const nowMs = Date.now();
  const reapedIds: string[] = [];

  for (const row of activeRows) {
    const createdMs = row.createdAt instanceof Date ? row.createdAt.getTime() : Date.now();
    const refMs =
      row.startedAt instanceof Date ? Math.max(createdMs, row.startedAt.getTime()) : createdMs;
    const hb = heartbeats.get(row.machineId);

    const exceededHardTimeout = nowMs - createdMs > STALE_RUN_HARD_TIMEOUT_MS;
    const offlineTooLong = !hb?.alive && nowMs - refMs > STALE_RUN_OFFLINE_GRACE_MS;

    if (!exceededHardTimeout && !offlineTooLong) {
      continue;
    }

    const reason = exceededHardTimeout
      ? "执行超时，系统已自动释放锁定，请重新发送"
      : "执行节点已离线，系统已自动恢复会话，请重新发送";

    const [updated] = await db
      .update(agentRuns)
      .set({
        status: "failed",
        error: reason,
        finishedAt: new Date(),
      })
      .where(
        and(eq(agentRuns.id, row.id), inArray(agentRuns.status, ["queued", "claimed", "running"]))
      )
      .returning({ id: agentRuns.id });

    if (!updated) continue;

    reapedIds.push(row.id);

    const scopeKey =
      row.scopeType === "task_session"
        ? makeTaskSessionScopeKey(row.scopeId)
        : row.scopeType === "room_thread"
          ? makeRoomThreadScopeKey(row.scopeId)
          : row.scopeType === "secretary"
            ? makeSecretaryScopeKey(row.scopeId, row.userId ?? undefined)
            : row.scopeType === "agent_chat"
              ? makeAgentChatScopeKey(row.workspaceId, row.userId || "user-me", row.scopeId)
              : makeRoomScopeKey(row.scopeId);

    await releaseAgentRunLock(scopeKey);

    if (row.scopeType === "task_session") {
      await publishWorkbenchEvent({
        type: "task_session_stream_end",
        sessionId: row.scopeId,
        error: reason,
      });
    } else if (row.scopeType === "room_thread") {
      const [threadRow] = await db
        .update(roomThreads)
        .set({
          status: "failed",
          error: reason,
          statusSummary: reason,
          finishedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(roomThreads.id, row.scopeId))
        .returning({ roomId: roomThreads.roomId });
      if (threadRow) {
        await publishWorkbenchEvent({
          type: "room_thread_stream_end",
          roomId: threadRow.roomId,
          threadId: row.scopeId,
          error: reason,
        });
      }
    } else if (row.scopeType === "secretary") {
      await publishWorkbenchEvent({
        type: "secretary_stream_end",
        workspaceId: row.scopeId,
        userId: row.userId ?? undefined,
        error: reason,
      });
    } else if (row.scopeType === "agent_chat") {
      await publishWorkbenchEvent({
        type: "agent_chat_stream_end",
        workspaceId: row.workspaceId,
        userId: row.userId ?? undefined,
        targetKey: row.scopeId,
        error: reason,
      });
    } else {
      await publishWorkbenchEvent({
        type: "room_stream_end",
        roomId: row.scopeId,
        error: reason,
      });
    }
  }

  return { reapedIds };
}
