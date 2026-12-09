import { randomUUID } from "node:crypto";
import {
  acquireAgentRunLock,
  makeSecretaryScopeKey,
  publishWorkbenchEvent,
  releaseAgentRunLock,
  updateAgentRunSnapshot,
} from "@/server/infra/realtime";
import { createSseResponse } from "@/server/infra/sse";
import { getDefaultMembers, readWorkbenchStore } from "@/server/domains/workbench/service";
import { deleteAgentSessionSnapshot, runAgent } from "@/server/agent";
import { resolveTargetExecutionWorkingDirectory } from "@/server/agent/working-directory";
import {
  assertAttachableWorkspaceFiles,
  resolveAndBindMessageAttachments,
} from "@/server/domains/files/service";
import { compileSecretaryContext, type SecretaryWorkspaceIndex } from "@kova/context-engine";
import { DEFAULT_LOCAL_USER_ID } from "@kova/storage";
import {
  getDefaultConnectorIdsForSurface,
  type AuthUser,
  type ThinkingLevel,
} from "@kova/protocol";
import type { SecretaryModelOverride } from "@/types/workbench";
import { appendSecretaryMessage, listSecretaryMessages, resetSecretaryConversation } from "./repo";

async function buildSecretaryWorkspaceIndex(
  workspaceId: string,
  userId: string
): Promise<SecretaryWorkspaceIndex | null> {
  const store = await readWorkbenchStore({ userId, workspaceIds: [workspaceId] });
  const workspace = store.workspaces.find((w) => w.id === workspaceId);
  if (!workspace) return null;

  const wsRooms = store.rooms.filter((r) => r.workspaceId === workspaceId);
  const wsTasks = store.tasks.filter((t) => t.workspaceId === workspaceId);
  const wsMachines = (store.runtimeMachines ?? []).filter((m) => m.workspaceId === workspaceId);

  const taskCounts = {
    total: wsTasks.length,
    backlog: 0,
    todo: 0,
    in_progress: 0,
    in_review: 0,
    blocked: 0,
  };
  for (const task of wsTasks) {
    taskCounts[task.status] += 1;
  }

  return {
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    roomCount: wsRooms.length,
    roomNames: wsRooms.map((r) => r.name),
    taskCounts,
    onlineMachineCount: wsMachines.filter((m) => m.status === "online").length,
    totalMachineCount: wsMachines.length,
  };
}

export async function getSecretaryHistory(workspaceId: string, userId = DEFAULT_LOCAL_USER_ID) {
  return listSecretaryMessages(workspaceId, userId);
}

export async function resetSecretaryThread(
  workspaceId: string,
  userId = DEFAULT_LOCAL_USER_ID
): Promise<void> {
  await resetSecretaryConversation(workspaceId, userId);
  await deleteAgentSessionSnapshot({
    scopeKey: makeSecretaryScopeKey(workspaceId, userId),
  });
  await publishWorkbenchEvent({
    type: "secretary_reset",
    workspaceId,
    userId,
  });
}

export async function createSecretaryMessageStreamResponse(params: {
  workspaceId: string;
  user?: AuthUser;
  userId?: string;
  content: string;
  attachmentFileIds?: string[];
  runtimeId?: string | null;
  modelOverride?: SecretaryModelOverride | null;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[] | null;
  signal: AbortSignal;
}): Promise<Response> {
  const workspaceId = params.workspaceId.trim();
  const userId = params.user?.id || params.userId?.trim() || DEFAULT_LOCAL_USER_ID;
  const content = params.content.trim();
  const attachmentFileIds = Array.isArray(params.attachmentFileIds)
    ? params.attachmentFileIds.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0
      )
    : [];

  if (!workspaceId) {
    return Response.json({ error: "缺少 workspaceId" }, { status: 400 });
  }
  if (!content && attachmentFileIds.length === 0) {
    return Response.json({ error: "消息内容与附件不能同时为空" }, { status: 400 });
  }

  const index = await buildSecretaryWorkspaceIndex(workspaceId, userId);
  if (!index) {
    return Response.json({ error: "工作区不存在" }, { status: 404 });
  }

  const [fallbackHuman] = getDefaultMembers();
  const humanMember = params.user
    ? {
        id: params.user.id,
        name: params.user.name,
        handle: params.user.handle,
      }
    : fallbackHuman;
  const scopeKey = makeSecretaryScopeKey(workspaceId, userId);
  const runId = randomUUID();
  const startedAt = new Date().toISOString();

  await assertAttachableWorkspaceFiles({
    workspaceId,
    userId,
    fileIds: attachmentFileIds,
  });

  const acquired = await acquireAgentRunLock(scopeKey, runId, {
    scopeKey,
    scopeType: "secretary",
    targetId: workspaceId,
    agentName: "kova",
    agentHandle: "kova",
    modelLabel: "正在唤醒云端 Harness 沙箱…",
    startedAt,
  });

  if (!acquired) {
    return Response.json(
      { error: "kova 正在处理上一条消息，请稍候或点击停止后再发" },
      { status: 409 }
    );
  }

  const attachments = await resolveAndBindMessageAttachments({
    workspaceId,
    userId,
    fileIds: attachmentFileIds,
  });

  const userMessage = await appendSecretaryMessage(workspaceId, {
    userId,
    senderId: humanMember.id,
    senderName: humanMember.name,
    senderHandle: humanMember.handle,
    senderKind: "human",
    content,
    attachments: attachments.length > 0 ? attachments : undefined,
  });

  if (attachments.length > 0) {
    await resolveAndBindMessageAttachments({
      workspaceId,
      userId,
      fileIds: attachmentFileIds,
      messageId: userMessage.id,
    });
  }

  await publishWorkbenchEvent({
    type: "secretary_message_added",
    workspaceId,
    userId,
    message: userMessage,
  });

  const effectiveConnectors =
    params.enabledConnectorIds ?? getDefaultConnectorIdsForSurface("secretary");
  const resolvedDir = await resolveTargetExecutionWorkingDirectory({
    workspaceId,
    userId,
    surface: "secretary",
    scopeId: workspaceId,
    runtimeId: params.runtimeId ?? null,
  });

  const compiledContext = compileSecretaryContext({
    index,
    workingDirectory: resolvedDir.workingDirectory,
    userContent: content || "请查看并分析我随消息上传的附件。",
    attachments: attachments.length > 0 ? attachments : undefined,
    enabledConnectorIds: effectiveConnectors,
  });

  return createSseResponse(async ({ send }) => {
    let handedOffToBridge = false;

    try {
      send("user_message", { message: userMessage });

      const result = await runAgent(
        {
          tenant: { workspaceId, userId },
          surface: "secretary",
          scopeKey,
          scopeId: workspaceId,
          workingDirectory: resolvedDir.workingDirectory,
          runtimeId: params.runtimeId ?? null,
          agentIdentity: {
            id: "member-agent-kova",
            name: "kova",
            handle: "kova",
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
            send("stream_start", {
              agentName: event.agentName,
              agentHandle: event.agentHandle,
              modelLabel: event.modelLabel,
            });
            void updateAgentRunSnapshot(scopeKey, {
              scopeKey,
              scopeType: "secretary",
              targetId: workspaceId,
              agentName: event.agentName,
              agentHandle: event.agentHandle,
              modelLabel: event.modelLabel,
              startedAt,
            });
            void publishWorkbenchEvent({
              type: "secretary_stream_start",
              workspaceId,
              userId,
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
      const message = error instanceof Error ? error.message : "kova 调度云端 Harness 沙箱失败";
      send("error", { message });
      await publishWorkbenchEvent({
        type: "secretary_stream_end",
        workspaceId,
        userId,
        error: message,
      });
    } finally {
      if (!handedOffToBridge) {
        await releaseAgentRunLock(scopeKey, runId);
      }
    }
  });
}
