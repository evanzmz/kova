import { inspectAgentSession } from "@/server/agent";
import {
  requireRoomMember,
  requireRoomThreadOwner,
  requireTaskSessionOwner,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { getAgentChatSessionMeta } from "@/server/domains/agents/repo";
import { resolveAccessibleAgentChatTarget } from "@/server/domains/agents/service";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import { getRoomTeamTaskRecord, getRoomThreadRecord } from "@/server/domains/rooms/threads-repo";
import { getTaskSessionWithTask } from "@/server/domains/tasks/repo";
import {
  makeAgentChatScopeKey,
  makeRoomScopeKey,
  makeRoomTeamTaskScopeKey,
  makeRoomThreadScopeKey,
  makeSecretaryScopeKey,
  makeTaskSessionScopeKey,
} from "@/server/infra/realtime";
import { DEFAULT_LOCAL_USER_ID } from "@kova/storage";
import type { ExecutionSurface, PiSessionStatsSnapshot, ThinkingLevel } from "@kova/protocol";

export interface PiCommandExecutionRequest {
  command: "compact" | "session";
  scopeType: ExecutionSurface;
  scopeId: string;
  workspaceId?: string;
  userId?: string;
  customInstructions?: string;
  modelOverride?: { providerId?: string; modelId?: string } | null;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[] | null;
}

export interface PiCommandExecutionResult {
  ok: boolean;
  command: "compact" | "session";
  message?: string;
  summary?: string;
  tokensBefore?: number;
  stats: PiSessionStatsSnapshot;
}

async function resolveScopeMetadata(
  scopeType: ExecutionSurface,
  scopeId: string,
  userId: string,
  workspaceIdHint?: string
): Promise<{ scopeKey: string; workspaceId: string; resolvedScopeId: string }> {
  if (scopeType === "secretary") {
    const workspaceId = (workspaceIdHint || scopeId).trim();
    if (!workspaceId) throw new Error("缺少工作区 ID");
    await requireWorkspaceMember(userId, workspaceId);
    return {
      scopeKey: makeSecretaryScopeKey(workspaceId, userId),
      workspaceId,
      resolvedScopeId: workspaceId,
    };
  }

  if (scopeType === "agent_chat") {
    const workspaceId = (workspaceIdHint || "").trim();
    if (!workspaceId) throw new Error("缺少工作区 ID");
    await requireWorkspaceMember(userId, workspaceId);
    if (scopeId.startsWith("custom:") || scopeId.startsWith("runtime:")) {
      await resolveAccessibleAgentChatTarget(workspaceId, scopeId, userId);
      return {
        scopeKey: makeAgentChatScopeKey(workspaceId, userId, scopeId),
        workspaceId,
        resolvedScopeId: scopeId,
      };
    }
    const sessionMeta = await getAgentChatSessionMeta(scopeId);
    if (!sessionMeta || sessionMeta.workspaceId !== workspaceId || sessionMeta.userId !== userId) {
      throw new Error("智能体会话不存在或无权访问");
    }
    await resolveAccessibleAgentChatTarget(workspaceId, sessionMeta.targetKey, userId);
    return {
      scopeKey: makeAgentChatScopeKey(workspaceId, userId, sessionMeta.id),
      workspaceId,
      resolvedScopeId: sessionMeta.id,
    };
  }

  if (scopeType === "room_thread") {
    const thread = await getRoomThreadRecord(scopeId);
    if (!thread) throw new Error("二级会话不存在");
    const room = await getRoomRecord(thread.roomId);
    if (!room) throw new Error("群聊不存在");
    await requireWorkspaceMember(userId, room.workspaceId);
    requireRoomMember(room, userId);
    requireRoomThreadOwner(thread, userId);
    return {
      scopeKey: makeRoomThreadScopeKey(thread.id),
      workspaceId: thread.workspaceId,
      resolvedScopeId: thread.id,
    };
  }

  if (scopeType === "room_team_task") {
    const task = await getRoomTeamTaskRecord(scopeId);
    if (!task) throw new Error("协作子任务不存在");
    const [room, thread] = await Promise.all([
      getRoomRecord(task.roomId),
      getRoomThreadRecord(task.threadId),
    ]);
    if (!room) throw new Error("群聊不存在");
    if (!thread || thread.roomId !== room.id) throw new Error("二级会话不存在");
    await requireWorkspaceMember(userId, room.workspaceId);
    requireRoomMember(room, userId);
    requireRoomThreadOwner(thread, userId);
    return {
      scopeKey: makeRoomTeamTaskScopeKey(task.id),
      workspaceId: task.workspaceId,
      resolvedScopeId: task.id,
    };
  }

  if (scopeType === "room") {
    const room = await getRoomRecord(scopeId);
    if (!room) throw new Error("群聊不存在");
    await requireWorkspaceMember(userId, room.workspaceId);
    requireRoomMember(room, userId);
    return {
      scopeKey: makeRoomScopeKey(room.id),
      workspaceId: room.workspaceId,
      resolvedScopeId: room.id,
    };
  }

  const loaded = await getTaskSessionWithTask(scopeId);
  if (!loaded) throw new Error("任务会话不存在");
  await requireWorkspaceMember(userId, loaded.session.workspaceId);
  if (loaded.task?.roomId) {
    const taskRoom = await getRoomRecord(loaded.task.roomId);
    if (taskRoom) {
      requireRoomMember(taskRoom, userId);
    }
  }
  requireTaskSessionOwner(loaded.session, userId);
  return {
    scopeKey: makeTaskSessionScopeKey(loaded.session.id),
    workspaceId: loaded.session.workspaceId,
    resolvedScopeId: loaded.session.id,
  };
}

export async function executePiSessionCommand(
  input: PiCommandExecutionRequest
): Promise<PiCommandExecutionResult> {
  const userId = input.userId?.trim() || DEFAULT_LOCAL_USER_ID;
  const { scopeKey, workspaceId, resolvedScopeId } = await resolveScopeMetadata(
    input.scopeType,
    input.scopeId,
    userId,
    input.workspaceId
  );

  const inspected = await inspectAgentSession({
    tenant: { workspaceId, userId },
    surface: input.scopeType,
    scopeKey,
    scopeId: resolvedScopeId,
  });

  if (input.command === "session") {
    const sessionPart = inspected.externalSessionId
      ? `会话 ${inspected.externalSessionId}`
      : "尚未建立沙箱会话";
    return {
      ok: true,
      command: "session",
      message: `${inspected.modelLabel} · 云端 Harness ${inspected.sandboxStatus} · 消息 ${inspected.stats.totalMessages} 条 · ${sessionPart}`,
      stats: inspected.stats,
    };
  }

  return {
    ok: true,
    command: "compact",
    message:
      "上下文文件已由云端 Harness 沙箱挂载卷托管；如需开启全新上下文，请直接点击右上角「清空对话」切换新会话线。",
    stats: inspected.stats,
  };
}
