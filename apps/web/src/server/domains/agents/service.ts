import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { workspaces } from "@/db/schema";
import { deleteAgentSessionSnapshot, runAgent } from "@/server/agent";
import { resolveAndBindMessageAttachments } from "@/server/domains/files/service";
import { getAgentRuntimeWithMachine } from "@/server/domains/runtimes";
import { getDefaultMembers } from "@/server/domains/workbench/service";
import {
  acquireAgentRunLock,
  makeAgentChatScopeKey,
  publishWorkbenchEvent,
  releaseAgentRunLock,
  updateAgentRunSnapshot,
} from "@/server/infra/realtime";
import { createSseResponse } from "@/server/infra/sse";
import { compileAgentChatContext } from "@kova/context-engine";
import {
  getDefaultConnectorIdsForSurface,
  type AuthUser,
  type ExecutionModelOverride,
  type ThinkingLevel,
} from "@kova/protocol";
import { DEFAULT_LOCAL_USER_ID } from "@kova/storage";
import type { CustomAgentItem } from "@/types/workbench";
import {
  appendAgentChatMessage,
  createCustomAgentRecord,
  deleteCustomAgentRecord,
  getAgentRecord,
  listCustomAgents,
  resetAgentChatConversation,
} from "./repo";

export function parseAgentChatTargetKey(
  targetKey: string
): { targetKind: "custom" | "runtime"; targetId: string } | null {
  if (targetKey.startsWith("custom:")) {
    const targetId = targetKey.slice("custom:".length).trim();
    return targetId ? { targetKind: "custom", targetId } : null;
  }
  if (targetKey.startsWith("runtime:")) {
    const targetId = targetKey.slice("runtime:".length).trim();
    return targetId ? { targetKind: "runtime", targetId } : null;
  }
  return null;
}

export async function listWorkspaceCustomAgents(workspaceId: string): Promise<CustomAgentItem[]> {
  return listCustomAgents([workspaceId]);
}

export async function createWorkspaceCustomAgent(input: {
  workspaceId: string;
  name: string;
  handle?: string;
  role?: string;
  systemPrompt?: string;
  avatarText?: string;
  avatarTone?: CustomAgentItem["avatarTone"];
}): Promise<CustomAgentItem> {
  const name = input.name.trim();
  if (!name) {
    throw new Error("请输入智能体名称");
  }
  const fallbackHandle =
    input.handle?.trim() ||
    name
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "")
      .slice(0, 24) ||
    `agent-${randomUUID().slice(0, 6)}`;

  const created = await createCustomAgentRecord({
    workspaceId: input.workspaceId,
    name,
    handle: fallbackHandle,
    role: input.role,
    systemPrompt: input.systemPrompt,
    avatarText: input.avatarText,
    avatarTone: input.avatarTone,
  });

  await publishWorkbenchEvent({
    type: "agent_created",
    agent: created,
  });

  return created;
}

export async function deleteWorkspaceCustomAgent(
  agentId: string,
  workspaceId: string
): Promise<boolean> {
  const existing = await getAgentRecord(agentId);
  if (!existing || existing.workspaceId !== workspaceId) {
    return false;
  }
  const deleted = await deleteCustomAgentRecord(agentId);
  if (deleted) {
    await publishWorkbenchEvent({
      type: "agent_deleted",
      workspaceId,
      agentId,
    });
  }
  return deleted;
}

export async function resetAgentChatThread(params: {
  workspaceId: string;
  userId?: string;
  targetKey: string;
}): Promise<void> {
  const userId = params.userId?.trim() || DEFAULT_LOCAL_USER_ID;
  await resetAgentChatConversation(params.workspaceId, userId, params.targetKey);
  await deleteAgentSessionSnapshot({
    scopeKey: makeAgentChatScopeKey(params.workspaceId, userId, params.targetKey),
  });
  await publishWorkbenchEvent({
    type: "agent_chat_reset",
    workspaceId: params.workspaceId,
    userId,
    targetKey: params.targetKey,
  });
}

export async function createAgentChatMessageStreamResponse(params: {
  workspaceId: string;
  user?: AuthUser;
  userId?: string;
  targetKey: string;
  content: string;
  attachmentFileIds?: string[];
  modelOverride?: ExecutionModelOverride | null;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[] | null;
  signal: AbortSignal;
}): Promise<Response> {
  const workspaceId = params.workspaceId.trim();
  const userId = params.user?.id || params.userId?.trim() || DEFAULT_LOCAL_USER_ID;
  const targetKey = params.targetKey.trim();
  const content = params.content.trim();
  const attachmentFileIds = Array.isArray(params.attachmentFileIds)
    ? params.attachmentFileIds.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0
      )
    : [];

  if (!workspaceId || !targetKey) {
    return Response.json({ error: "缺少 workspaceId 或 targetKey" }, { status: 400 });
  }
  if (!content && attachmentFileIds.length === 0) {
    return Response.json({ error: "消息内容与附件不能同时为空" }, { status: 400 });
  }

  const parsedTarget = parseAgentChatTargetKey(targetKey);
  if (!parsedTarget) {
    return Response.json({ error: "无效的智能体对话目标" }, { status: 400 });
  }

  const [wsRow] = await db
    .select({ id: workspaces.id, name: workspaces.name })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  if (!wsRow) {
    return Response.json({ error: "工作区不存在" }, { status: 404 });
  }

  let agentIdentity: { id: string; name: string; handle: string };
  let agentRole: string | undefined;
  let customSystemPrompt: string | undefined;
  let runtimeId: string | null = null;
  let isLocalRuntime = false;
  let localMachineName: string | undefined;
  let initialModelLabel = "正在唤醒云端 Harness 沙箱…";

  if (parsedTarget.targetKind === "custom") {
    const customAgent = await getAgentRecord(parsedTarget.targetId);
    if (!customAgent || customAgent.workspaceId !== workspaceId) {
      return Response.json({ error: "该智能体不存在或已被删除" }, { status: 404 });
    }
    agentIdentity = {
      id: customAgent.id,
      name: customAgent.name,
      handle: customAgent.handle,
    };
    agentRole = customAgent.role;
    customSystemPrompt = customAgent.systemPrompt;
  } else {
    const rtWithMachine = await getAgentRuntimeWithMachine(parsedTarget.targetId);
    if (!rtWithMachine || rtWithMachine.machine.workspaceId !== workspaceId) {
      return Response.json({ error: "该本地智能体运行时不存在" }, { status: 404 });
    }
    if (rtWithMachine.machine.kind !== "local") {
      return Response.json({ error: "仅支持直连本地桥接运行时" }, { status: 400 });
    }
    runtimeId = rtWithMachine.runtime.id;
    isLocalRuntime = true;
    localMachineName = rtWithMachine.machine.name;
    agentIdentity = {
      id: `runtime-${rtWithMachine.runtime.id}`,
      name: rtWithMachine.runtime.displayName,
      handle: rtWithMachine.runtime.provider,
    };
    initialModelLabel = `${rtWithMachine.runtime.displayName} @ ${rtWithMachine.machine.name}`;
  }

  const [fallbackHuman] = getDefaultMembers();
  const humanMember = params.user
    ? { id: params.user.id, name: params.user.name, handle: params.user.handle }
    : fallbackHuman;

  const scopeKey = makeAgentChatScopeKey(workspaceId, userId, targetKey);
  const runId = randomUUID();
  const startedAt = new Date().toISOString();

  const acquired = await acquireAgentRunLock(scopeKey, runId, {
    scopeKey,
    scopeType: "agent_chat",
    targetId: targetKey,
    agentName: agentIdentity.name,
    agentHandle: agentIdentity.handle,
    modelLabel: initialModelLabel,
    startedAt,
  });

  if (!acquired) {
    return Response.json(
      { error: `${agentIdentity.name} 正在处理上一条消息，请稍候或点击停止后再发` },
      { status: 409 }
    );
  }

  const attachments = await resolveAndBindMessageAttachments({
    workspaceId,
    fileIds: attachmentFileIds,
  });

  const userMessage = await appendAgentChatMessage({
    workspaceId,
    userId,
    targetKey,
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
      fileIds: attachmentFileIds,
      messageId: userMessage.id,
    });
  }

  await publishWorkbenchEvent({
    type: "agent_chat_message_added",
    workspaceId,
    userId,
    targetKey,
    message: userMessage,
  });

  const effectiveConnectors =
    params.enabledConnectorIds ?? getDefaultConnectorIdsForSurface("agent_chat");

  const compiledContext = compileAgentChatContext({
    workspaceId,
    workspaceName: wsRow.name,
    targetKey,
    agentName: agentIdentity.name,
    agentHandle: agentIdentity.handle,
    agentRole,
    customSystemPrompt,
    isLocalRuntime,
    localMachineName,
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
          surface: "agent_chat",
          scopeKey,
          scopeId: targetKey,
          runtimeId,
          agentIdentity,
          context: {
            systemPrompt: compiledContext.systemPrompt,
            prompt: compiledContext.prompt,
          },
          modelOverride:
            isLocalRuntime && !params.modelOverride?.runtimeId ? null : params.modelOverride,
          thinkingLevel: isLocalRuntime ? undefined : params.thinkingLevel,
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
              scopeType: "agent_chat",
              targetId: targetKey,
              agentName: event.agentName,
              agentHandle: event.agentHandle,
              modelLabel: event.modelLabel,
              startedAt,
            });
            void publishWorkbenchEvent({
              type: "agent_chat_stream_start",
              workspaceId,
              userId,
              targetKey,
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
      const message = error instanceof Error ? error.message : `${agentIdentity.name} 调度执行失败`;
      send("error", { message });
      await publishWorkbenchEvent({
        type: "agent_chat_stream_end",
        workspaceId,
        userId,
        targetKey,
        error: message,
      });
    } finally {
      if (!handedOffToBridge) {
        await releaseAgentRunLock(scopeKey, runId);
      }
    }
  });
}
