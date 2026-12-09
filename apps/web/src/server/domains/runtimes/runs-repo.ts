import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { agentRuns, agentRuntimes, roomTeamTasks, roomThreads, taskSessions } from "@/db/schema";
import { rethrowRuntimeSchemaMismatch } from "@/server/domains/runtimes/schema-guard";
import {
  getMachineHeartbeats,
  makeAgentChatScopeKey,
  makeRoomScopeKey,
  makeRoomTeamTaskScopeKey,
  makeRoomThreadScopeKey,
  makeSecretaryScopeKey,
  makeTaskSessionScopeKey,
  publishDaemonEvent,
  publishWorkbenchEvent,
  releaseAgentRunLock,
} from "@/server/infra/realtime";
import { mapRoomTeamTaskRow, mapRoomThreadRow } from "@/server/domains/rooms/threads-repo";
import { getAgentChatSessionMeta } from "@/server/domains/agents/repo";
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
  roomId?: string;
  taskId?: string;
  cwd?: string;
  triggerMessageId?: string;
  status: "queued" | "claimed" | "running" | "completed" | "failed" | "cancelled";
  prompt: string;
  systemPrompt?: string;
  modelProvider?: string;
  modelId?: string;
  thinkingLevel?: ThinkingLevel;
  reasoningEffort?: string;
  enabledConnectorIds?: string[];
  agentId?: string;
  agentName?: string;
  agentHandle?: string;
  externalSessionId?: string;
  error?: string;
  createdAt: string;
}

const STALE_RUN_HARD_TIMEOUT_MS = 5 * 60 * 1000;
const TEAM_RUN_HARD_TIMEOUT_MS = 15 * 60 * 1000;
const STALE_RUN_INACTIVITY_TIMEOUT_MS = 5 * 60 * 1000;
const STALE_RUN_OFFLINE_GRACE_MS = 90 * 1000;
const ORPHAN_RUN_GRACE_MS = 15 * 1000;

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
  roomId?: string;
  taskId?: string;
  cwd?: string;
  triggerMessageId?: string;
  prompt: string;
  executionConfig?: AgentRunExecutionConfig | null;
  externalSessionId?: string | null;
}): Promise<{ id: string }> {
  const id = `run-${randomUUID().slice(0, 10)}`;
  const executionConfig = input.executionConfig
    ? {
        ...(input.executionConfig.cwd ? { cwd: input.executionConfig.cwd } : {}),
        ...(input.executionConfig.roomId ? { roomId: input.executionConfig.roomId } : {}),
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
        ...(input.executionConfig.reasoningEffort
          ? { reasoningEffort: input.executionConfig.reasoningEffort }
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
    .limit(1)
    .then(
      (rows) => rows,
      (error) => rethrowRuntimeSchemaMismatch(error)
    );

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
    roomId: cfg?.roomId,
    taskId: row.task_id ?? undefined,
    cwd: cfg?.cwd,
    status: "running",
    prompt: row.prompt,
    systemPrompt: cfg?.systemPrompt,
    modelProvider: cfg?.modelProvider,
    modelId: cfg?.modelId,
    thinkingLevel: cfg?.thinkingLevel,
    reasoningEffort: cfg?.reasoningEffort,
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
    roomId: cfg?.roomId,
    taskId: row.taskId ?? undefined,
    cwd: cfg?.cwd,
    triggerMessageId: row.triggerMessageId ?? undefined,
    status: row.status as AgentRunRecord["status"],
    prompt: row.prompt,
    systemPrompt: cfg?.systemPrompt,
    modelProvider: cfg?.modelProvider,
    modelId: cfg?.modelId,
    thinkingLevel: cfg?.thinkingLevel,
    reasoningEffort: cfg?.reasoningEffort,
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
  runtimeId: string | null,
  executor?: { agentId?: string | null; agentName?: string }
): Promise<void> {
  await db
    .update(taskSessions)
    .set({
      runtimeId: runtimeId || null,
      ...(executor?.agentId !== undefined ? { agentId: executor.agentId || null } : {}),
      ...(executor?.agentName !== undefined ? { agentName: executor.agentName } : {}),
      externalSessionId: null,
      updatedAt: new Date(),
    })
    .where(eq(taskSessions.id, sessionId));
}

export async function touchAgentRunEventActivity(runId: string): Promise<void> {
  await db
    .update(agentRuns)
    .set({ lastEventAt: new Date() })
    .where(and(eq(agentRuns.id, runId), eq(agentRuns.status, "running")))
    .catch(() => {});
}

function buildScopeKeyForRun(row: {
  scopeType: string;
  scopeId: string;
  workspaceId: string;
  userId: string | null;
}): string {
  if (row.scopeType === "task_session") return makeTaskSessionScopeKey(row.scopeId);
  if (row.scopeType === "room_thread") return makeRoomThreadScopeKey(row.scopeId);
  if (row.scopeType === "room_team_task") return makeRoomTeamTaskScopeKey(row.scopeId);
  if (row.scopeType === "secretary") {
    return makeSecretaryScopeKey(row.scopeId, row.userId ?? undefined);
  }
  if (row.scopeType === "agent_chat") {
    return makeAgentChatScopeKey(row.workspaceId, row.userId || "user-me", row.scopeId);
  }
  return makeRoomScopeKey(row.scopeId);
}

async function reapSingleAgentRunRow(
  row: typeof agentRuns.$inferSelect,
  reason: string,
  sendAbort: boolean
): Promise<boolean> {
  const now = new Date();
  const [updated] = await db
    .update(agentRuns)
    .set({
      status: "failed",
      error: reason,
      finishedAt: now,
    })
    .where(
      and(eq(agentRuns.id, row.id), inArray(agentRuns.status, ["queued", "claimed", "running"]))
    )
    .returning({ id: agentRuns.id });

  if (!updated) return false;

  const scopeKey = buildScopeKeyForRun(row);
  if (sendAbort) {
    await publishDaemonEvent(row.machineId, {
      type: "run_abort",
      runId: row.id,
      scopeKey,
    }).catch(() => {});
  }
  await releaseAgentRunLock(scopeKey);

  if (row.scopeType === "task_session") {
    await publishWorkbenchEvent({
      type: "task_session_stream_end",
      userId: row.userId ?? undefined,
      sessionId: row.scopeId,
      error: reason,
    });
  } else if (row.scopeType === "room_team_task") {
    const [taskRow] = await db
      .update(roomTeamTasks)
      .set({
        status: "failed",
        error: reason,
        statusSummary: reason,
        finishedAt: now,
        updatedAt: now,
      })
      .where(
        and(eq(roomTeamTasks.id, row.scopeId), inArray(roomTeamTasks.status, ["queued", "running"]))
      )
      .returning();

    if (taskRow) {
      const mapped = mapRoomTeamTaskRow(taskRow);
      const [parentThread] = await db
        .select({ createdByUserId: roomThreads.createdByUserId })
        .from(roomThreads)
        .where(eq(roomThreads.id, mapped.threadId))
        .limit(1);
      const threadOwnerId = parentThread?.createdByUserId ?? row.userId ?? undefined;
      await publishWorkbenchEvent({
        type: "room_team_task_updated",
        roomId: mapped.roomId,
        threadId: mapped.threadId,
        userId: threadOwnerId,
        task: mapped,
      });
      await publishWorkbenchEvent({
        type: "room_team_task_stream_end",
        roomId: mapped.roomId,
        threadId: mapped.threadId,
        taskId: mapped.id,
        userId: threadOwnerId,
        error: reason,
      });
      void import("@/server/domains/rooms/team-orchestrator")
        .then((mod) => mod.onTeamTaskSettled(mapped.id, "failed", reason))
        .catch((err) => {
          console.warn(
            "[kova-reaper] Failed to notify team orchestrator for reaped task:",
            err instanceof Error ? err.message : String(err)
          );
        });
    }
  } else if (row.scopeType === "room_thread") {
    const [existingThread] = await db
      .select()
      .from(roomThreads)
      .where(eq(roomThreads.id, row.scopeId))
      .limit(1);

    if (existingThread?.kind === "team") {
      await publishWorkbenchEvent({
        type: "room_thread_stream_end",
        roomId: existingThread.roomId,
        threadId: existingThread.id,
        userId: existingThread.createdByUserId,
        error: reason,
      });
      void import("@/server/domains/rooms/team-orchestrator")
        .then((mod) => mod.onTeamCaptainSettled(existingThread.id, "failed", reason))
        .catch((err) => {
          console.warn(
            "[kova-reaper] Failed to notify team orchestrator for reaped captain:",
            err instanceof Error ? err.message : String(err)
          );
        });
    } else if (existingThread) {
      const [threadRow] = await db
        .update(roomThreads)
        .set({
          status: "failed",
          error: reason,
          statusSummary: reason,
          finishedAt: now,
          updatedAt: now,
        })
        .where(eq(roomThreads.id, row.scopeId))
        .returning();
      if (threadRow) {
        await publishWorkbenchEvent({
          type: "room_thread_updated",
          roomId: threadRow.roomId,
          thread: mapRoomThreadRow(threadRow),
        });
        await publishWorkbenchEvent({
          type: "room_thread_stream_end",
          roomId: threadRow.roomId,
          threadId: row.scopeId,
          userId: threadRow.createdByUserId,
          error: reason,
        });
      }
    }
  } else if (row.scopeType === "secretary") {
    await publishWorkbenchEvent({
      type: "secretary_stream_end",
      workspaceId: row.scopeId,
      userId: row.userId ?? undefined,
      error: reason,
    });
  } else if (row.scopeType === "agent_chat") {
    const sessionMeta = await getAgentChatSessionMeta(row.scopeId);
    await publishWorkbenchEvent({
      type: "agent_chat_stream_end",
      workspaceId: row.workspaceId,
      userId: row.userId ?? undefined,
      targetKey: sessionMeta?.targetKey ?? row.scopeId,
      sessionId: sessionMeta?.id,
      error: reason,
    });
  } else {
    await publishWorkbenchEvent({
      type: "room_stream_end",
      roomId: row.scopeId,
      error: reason,
    });
  }

  return true;
}

/**
 * Reconciles runs that PostgreSQL still thinks are `running` on a machine whose daemon
 * heartbeat explicitly reports they are no longer in memory (e.g. daemon crashed/restarted).
 */
export async function reconcileOrphanedRunsForMachine(
  machineId: string,
  workspaceId: string,
  activeRunIds: string[]
): Promise<{ reapedIds: string[] }> {
  const runningRows = await db
    .select()
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.machineId, machineId),
        eq(agentRuns.workspaceId, workspaceId),
        eq(agentRuns.status, "running")
      )
    );

  if (runningRows.length === 0) return { reapedIds: [] };

  const activeSet = new Set(activeRunIds);
  const nowMs = Date.now();
  const reapedIds: string[] = [];

  for (const row of runningRows) {
    if (activeSet.has(row.id)) continue;
    const startedMs =
      row.startedAt instanceof Date
        ? row.startedAt.getTime()
        : row.createdAt instanceof Date
          ? row.createdAt.getTime()
          : nowMs;
    if (nowMs - startedMs < ORPHAN_RUN_GRACE_MS) {
      continue;
    }
    const reaped = await reapSingleAgentRunRow(
      row,
      "执行进程已中断（运行节点已重启或进程退出），系统已自动释放任务",
      false
    );
    if (reaped) {
      reapedIds.push(row.id);
    }
  }

  return { reapedIds };
}

/**
 * Self-heals stale agent runs whose sandbox/local bridge crashed, went silent, or exceeded hard timeout:
 * marks them failed in PG, releases Redis run locks, emits `*_stream_end`, and notifies Team orchestrator.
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
    const createdMs = row.createdAt instanceof Date ? row.createdAt.getTime() : nowMs;
    const startedMs = row.startedAt instanceof Date ? row.startedAt.getTime() : createdMs;
    const lastActivityMs =
      row.lastEventAt instanceof Date
        ? Math.max(startedMs, row.lastEventAt.getTime())
        : Math.max(createdMs, startedMs);
    const hb = heartbeats.get(row.machineId);

    const isTeamSurface = row.scopeType === "room_team_task" || row.scopeType === "room_thread";
    const hardTimeoutMs = isTeamSurface ? TEAM_RUN_HARD_TIMEOUT_MS : STALE_RUN_HARD_TIMEOUT_MS;

    const exceededHardTimeout = nowMs - createdMs > hardTimeoutMs;
    const exceededInactivity =
      row.status === "running" && nowMs - lastActivityMs > STALE_RUN_INACTIVITY_TIMEOUT_MS;
    const offlineTooLong =
      !hb?.alive && nowMs - Math.max(createdMs, startedMs) > STALE_RUN_OFFLINE_GRACE_MS;

    if (!exceededHardTimeout && !exceededInactivity && !offlineTooLong) {
      continue;
    }

    const reason = exceededHardTimeout
      ? "执行超时，系统已自动释放锁定"
      : exceededInactivity
        ? "执行长时间无响应，系统已自动中止并释放任务"
        : "执行节点已离线，系统已自动释放任务";

    const reaped = await reapSingleAgentRunRow(
      row,
      reason,
      exceededHardTimeout || exceededInactivity
    );
    if (reaped) {
      reapedIds.push(row.id);
    }
  }

  return { reapedIds };
}
