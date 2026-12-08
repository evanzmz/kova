import { randomUUID } from "node:crypto";
import {
  acquireAgentRunLock,
  makeTaskSessionScopeKey,
  publishWorkbenchEvent,
  releaseAgentRunLock,
  updateAgentRunSnapshot,
} from "@/server/infra/realtime";
import { createSseResponse } from "@/server/infra/sse";
import { appendTaskSessionMessage, getTaskSessionWithTask } from "@/server/domains/tasks/repo";
import { getDefaultMembers } from "@/server/domains/workbench/service";
import { AgentRouteError, resolveAgentRoute, runAgent } from "@/server/agent";
import {
  assertAttachableWorkspaceFiles,
  resolveAndBindMessageAttachments,
} from "@/server/domains/files/service";
import { compileTaskSessionContext } from "@kova/context-engine";
import { DEFAULT_LOCAL_USER_ID } from "@kova/storage";
import {
  getDefaultConnectorIdsForSurface,
  type AuthUser,
  type ThinkingLevel,
} from "@kova/protocol";

export async function createTaskSessionMessageStreamResponse(params: {
  sessionId: string;
  user?: AuthUser;
  userId?: string;
  content: string;
  attachmentFileIds?: string[];
  modelOverride?: { providerId?: string; modelId?: string } | null;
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

  let route;
  try {
    route = await resolveAgentRoute(taskSession.runtimeId, {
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
  const displayAgentName =
    route.mode === "local_bridge" && route.localTarget
      ? route.localTarget.runtime.displayName
      : "云端 Harness";
  const displayAgentHandle =
    route.mode === "local_bridge" && route.localTarget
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

  const compiledContext = compileTaskSessionContext({
    sessionId: taskSession.id,
    task,
    isFirstTurn: isFirstPrompt,
    userContent: content || "请查看并分析我随消息上传的附件。",
    recentComments: task.comments.map((c) => ({
      authorName: c.authorName,
      content: c.content,
      createdAt: c.createdAt,
    })),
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
          runtimeId: taskSession.runtimeId ?? null,
          externalSessionId: taskSession.externalSessionId ?? null,
          agentIdentity: {
            id: agentMember.id,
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
