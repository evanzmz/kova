import { randomUUID } from "node:crypto";
import {
  acquireAgentRunLock,
  makeTaskSessionScopeKey,
  publishAbortSignal,
  publishDaemonEvent,
  publishWorkbenchEvent,
  releaseAgentRunLock,
  updateAgentRunSnapshot,
} from "@/server/infra/realtime";
import { createSseResponse } from "@/server/infra/sse";
import { findActiveRunForScope, finishAgentRun } from "@/server/domains/runtimes";
import {
  appendTaskSessionMessage,
  getTaskSessionWithTask,
  softDeleteTaskSessionRecord,
} from "@/server/domains/tasks/repo";
import { getAgentRecord } from "@/server/domains/agents/repo";
import { canUserUseCustomAgent } from "@/server/domains/agents/service";
import { assertAccessibleRuntime, type AuthContext } from "@/server/domains/auth/guard";
import { AuthError } from "@/server/domains/auth/session";
import { getDefaultMembers } from "@/server/domains/workbench/service";
import { AgentRouteError, resolveAgentRoute, runAgent } from "@/server/agent";
import { resolveTargetExecutionWorkingDirectory } from "@/server/agent/working-directory";
import {
  assertAttachableWorkspaceFiles,
  resolveAndBindMessageAttachments,
} from "@/server/domains/files/service";
import { compileTaskSessionContext } from "@kova/context-engine";
import { DEFAULT_LOCAL_USER_ID } from "@kova/storage";
import {
  getDefaultConnectorIdsForSurface,
  type AuthUser,
  type ExecutionModelOverride,
  type ThinkingLevel,
} from "@kova/protocol";

export async function softDeleteTaskSession(params: {
  sessionId: string;
  userId?: string;
}): Promise<{ deleted: boolean; workspaceId?: string; taskId?: string }> {
  const loaded = await getTaskSessionWithTask(params.sessionId);
  if (!loaded) {
    return { deleted: false };
  }

  const scopeKey = makeTaskSessionScopeKey(params.sessionId);
  const activeRun = await findActiveRunForScope("task_session", params.sessionId);
  if (activeRun) {
    await finishAgentRun(activeRun.id, { status: "cancelled", error: "会话已被删除" });
    await publishDaemonEvent(activeRun.machineId, {
      type: "run_abort",
      runId: activeRun.id,
      scopeKey,
    }).catch(() => {});
  }
  await publishAbortSignal(scopeKey).catch(() => {});
  await releaseAgentRunLock(scopeKey).catch(() => {});

  const result = await softDeleteTaskSessionRecord(params.sessionId);
  if (result.deleted && result.workspaceId && result.taskId) {
    await publishWorkbenchEvent({
      type: "task_session_deleted",
      workspaceId: result.workspaceId,
      userId: loaded.session.createdByUserId ?? params.userId,
      taskId: result.taskId,
      sessionId: params.sessionId,
    });
  }
  return result;
}

export async function resolveTaskSessionExecutor(params: {
  ctx: AuthContext;
  workspaceId: string;
  agentId?: string | null;
  runtimeId?: string | null;
}): Promise<{
  agentId: string | null;
  runtimeId: string | null;
  agentName: string;
}> {
  const cleanAgentId = params.agentId?.trim();
  if (cleanAgentId) {
    const customAgent = await getAgentRecord(cleanAgentId);
    if (!customAgent || customAgent.workspaceId !== params.workspaceId) {
      throw new AuthError("指定的自定义智能体不存在", 404);
    }
    if (!canUserUseCustomAgent(customAgent, params.ctx.user.id)) {
      throw new AuthError("该自定义智能体尚未获批分享或仅创建人可用", 403);
    }
    return {
      agentId: customAgent.id,
      runtimeId: null,
      agentName: customAgent.name,
    };
  }

  const cleanRuntimeId = params.runtimeId?.trim();
  if (cleanRuntimeId) {
    const rtWithMachine = await assertAccessibleRuntime(
      params.ctx,
      params.workspaceId,
      cleanRuntimeId
    );
    return {
      agentId: null,
      runtimeId: rtWithMachine?.runtime.id ?? cleanRuntimeId,
      agentName: rtWithMachine?.runtime.displayName ?? "本地智能体",
    };
  }

  return {
    agentId: null,
    runtimeId: null,
    agentName: "Kova",
  };
}

export async function createTaskSessionMessageStreamResponse(params: {
  sessionId: string;
  user?: AuthUser;
  userId?: string;
  content: string;
  attachmentFileIds?: string[];
  modelOverride?: ExecutionModelOverride | null;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[] | null;
  signal: AbortSignal;
}): Promise<Response> {
  const content = params.content.trim();
  const attachmentFileIds = Array.isArray(params.attachmentFileIds)
    ? params.attachmentFileIds.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0
      )
    : [];
  if (!content && attachmentFileIds.length === 0) {
    return Response.json({ error: "消息内容与附件不能同时为空" }, { status: 400 });
  }

  const loaded = await getTaskSessionWithTask(params.sessionId);
  if (!loaded) {
    return Response.json({ error: "任务会话或关联任务不存在" }, { status: 404 });
  }

  const { session: taskSession, task } = loaded;
  const userId = params.user?.id || params.userId?.trim() || DEFAULT_LOCAL_USER_ID;
  if (taskSession.createdByUserId && taskSession.createdByUserId !== userId) {
    return Response.json({ error: "仅该任务会话的创建人可查看和操作" }, { status: 403 });
  }
  const sessionOwnerId = taskSession.createdByUserId ?? userId;
  const isFirstPrompt = taskSession.messages.length === 0;
  const [fallbackHuman, agentMember] = getDefaultMembers();
  const humanMember = params.user
    ? {
        id: params.user.id,
        name: params.user.name,
        handle: params.user.handle,
      }
    : fallbackHuman;

  let customAgent = null;
  if (taskSession.agentId) {
    customAgent = await getAgentRecord(taskSession.agentId);
    if (!customAgent || customAgent.workspaceId !== task.workspaceId) {
      return Response.json({ error: "该任务绑定的自定义智能体不存在或已被删除" }, { status: 404 });
    }
    if (!canUserUseCustomAgent(customAgent, userId)) {
      return Response.json({ error: "无权使用该私有自定义智能体" }, { status: 403 });
    }
  }

  let route;
  try {
    route = await resolveAgentRoute(customAgent ? null : taskSession.runtimeId, {
      workspaceId: task.workspaceId,
      userId,
    });
  } catch (error) {
    if (error instanceof AgentRouteError) {
      return Response.json({ error: error.message }, { status: error.statusCode });
    }
    throw error;
  }
  if (route.mode === "local_bridge" && route.localTarget) {
    if (route.localTarget.machine.status !== "online") {
      return Response.json(
        {
          error: `本地机器「${route.localTarget.machine.name}」当前离线，请运行 kova-runtime connect 或在顶部切换回云端 Harness`,
        },
        { status: 409 }
      );
    }
  }

  const scopeKey = makeTaskSessionScopeKey(taskSession.id);
  const runId = randomUUID();
  const startedAt = new Date().toISOString();
  const displayAgentName = customAgent
    ? customAgent.name
    : route.mode === "local_bridge" && route.localTarget
      ? route.localTarget.runtime.displayName
      : "云端 Harness";
  const displayAgentHandle = customAgent
    ? customAgent.handle
    : route.mode === "local_bridge" && route.localTarget
      ? route.localTarget.runtime.provider
      : agentMember.handle;
  const displayModelLabel =
    route.mode === "local_bridge" && route.localTarget
      ? `${route.localTarget.runtime.provider} · ${route.localTarget.machine.name}`
      : "正在唤醒云端 Harness 沙箱…";

  await assertAttachableWorkspaceFiles({
    workspaceId: taskSession.workspaceId,
    userId,
    fileIds: attachmentFileIds,
    taskId: task.id,
    sessionId: taskSession.id,
  });

  const acquired = await acquireAgentRunLock(scopeKey, runId, {
    scopeKey,
    scopeType: "task_session",
    targetId: taskSession.id,
    ownerUserId: sessionOwnerId,
    agentName: displayAgentName,
    agentHandle: displayAgentHandle,
    modelLabel: displayModelLabel,
    startedAt,
  });
  if (!acquired) {
    return Response.json(
      { error: "当前任务会话 AI 正在回复中，请稍候或先点击停止生成" },
      { status: 409 }
    );
  }

  const messageId = `tmsg-${randomUUID().slice(0, 8)}`;
  const attachments = await resolveAndBindMessageAttachments({
    workspaceId: taskSession.workspaceId,
    userId,
    fileIds: attachmentFileIds,
    taskId: task.id,
    sessionId: taskSession.id,
    messageId,
  });

  const userMessage = await appendTaskSessionMessage(taskSession.id, {
    id: messageId,
    senderId: humanMember.id,
    senderName: humanMember.name,
    senderHandle: humanMember.handle,
    senderKind: "human",
    content,
    attachments: attachments.length > 0 ? attachments : undefined,
  });

  await publishWorkbenchEvent({
    type: "task_session_message_added",
    userId: sessionOwnerId,
    sessionId: taskSession.id,
    message: userMessage,
  });

  const effectiveConnectors =
    params.enabledConnectorIds ?? getDefaultConnectorIdsForSurface("task_session");
  const effectiveRuntimeId = customAgent ? null : (taskSession.runtimeId ?? null);
  const resolvedDir = await resolveTargetExecutionWorkingDirectory({
    workspaceId: taskSession.workspaceId,
    userId,
    surface: "task_session",
    scopeId: taskSession.id,
    taskId: task.id,
    runtimeId: effectiveRuntimeId,
  });

  const compiledContext = compileTaskSessionContext({
    sessionId: taskSession.id,
    task,
    isFirstTurn: isFirstPrompt,
    userContent: content || "请查看并分析我随消息上传的附件。",
    agentName: customAgent?.name,
    agentHandle: customAgent?.handle,
    agentRole: customAgent?.role,
    customSystemPrompt: customAgent?.systemPrompt,
    recentComments: task.comments.map((c) => ({
      authorName: c.authorName,
      content: c.content,
      createdAt: c.createdAt,
    })),
    workingDirectory: resolvedDir.workingDirectory,
    attachments: attachments.length > 0 ? attachments : undefined,
    enabledConnectorIds: effectiveConnectors,
  });

  return createSseResponse(async ({ send }) => {
    let handedOffToBridge = false;

    send("user_message", userMessage);

    try {
      const result = await runAgent(
        {
          tenant: { workspaceId: taskSession.workspaceId, userId },
          surface: "task_session",
          scopeKey,
          scopeId: taskSession.id,
          taskId: task.id,
          workingDirectory: resolvedDir.workingDirectory,
          runtimeId: effectiveRuntimeId,
          externalSessionId: taskSession.externalSessionId ?? null,
          agentIdentity: {
            id: customAgent ? customAgent.id : agentMember.id,
            name: displayAgentName,
            handle: displayAgentHandle,
          },
          context: {
            systemPrompt: compiledContext.systemPrompt,
            prompt: compiledContext.prompt,
          },
          modelOverride: params.modelOverride ?? null,
          thinkingLevel: params.thinkingLevel,
          enabledConnectorIds: effectiveConnectors,
          signal: params.signal,
        },
        (event) => {
          if (event.type === "agent_start") {
            send("agent_start", {
              agentName: event.agentName,
              agentHandle: event.agentHandle,
              modelLabel: event.modelLabel,
            });
            void updateAgentRunSnapshot(scopeKey, {
              scopeKey,
              scopeType: "task_session",
              targetId: taskSession.id,
              ownerUserId: sessionOwnerId,
              agentName: event.agentName,
              agentHandle: event.agentHandle,
              modelLabel: event.modelLabel,
              startedAt,
            });
            void publishWorkbenchEvent({
              type: "task_session_stream_start",
              userId: sessionOwnerId,
              sessionId: taskSession.id,
              agentName: event.agentName,
              agentHandle: event.agentHandle,
              modelLabel: event.modelLabel,
            });
          }
        }
      );

      handedOffToBridge = true;
      send("queued", {
        runId: result.runId,
        mode: result.mode,
        machineId: result.machineId,
        runtimeId: result.runtimeId,
        agentName: result.agentName,
        agentHandle: result.agentHandle,
        modelLabel: result.modelLabel,
      });
    } catch (error) {
      const message =
        error instanceof AgentRouteError
          ? error.message
          : error instanceof Error
            ? error.message
            : "任务会话执行失败";
      send("error", { message });
      await publishWorkbenchEvent({
        type: "task_session_stream_end",
        userId: sessionOwnerId,
        sessionId: taskSession.id,
        error: message,
      });
    } finally {
      if (!handedOffToBridge) {
        await releaseAgentRunLock(scopeKey, runId);
      }
    }
  });
}
