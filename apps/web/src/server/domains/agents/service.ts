import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { rooms, workspaces } from "@/db/schema";
import { deleteAgentSessionSnapshot, runAgent } from "@/server/agent";
import { isMachineAccessibleToUser } from "@/server/domains/auth/guard";
import { AuthError, authErrorResponse } from "@/server/domains/auth/session";
import {
  assertAttachableWorkspaceFiles,
  resolveAndBindMessageAttachments,
} from "@/server/domains/files/service";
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
  type AgentShareStatus,
  type AuthUser,
  type ThinkingLevel,
  type WorkspaceRole,
} from "@kova/protocol";
import { DEFAULT_LOCAL_USER_ID } from "@kova/storage";
import type { CustomAgentItem, Room, SecretaryModelOverride } from "@/types/workbench";
import {
  appendAgentChatMessage,
  createCustomAgentRecord,
  deleteCustomAgentRecord,
  getAgentRecord,
  listCustomAgents,
  resetAgentChatConversation,
  updateCustomAgentRecord,
  updateCustomAgentShareState,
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

export function canUserUseCustomAgent(
  agent: Pick<CustomAgentItem, "createdByUserId" | "shareStatus">,
  userId: string
): boolean {
  if (agent.shareStatus === "approved") return true;
  if (!agent.createdByUserId) return true;
  return agent.createdByUserId === userId;
}

export async function listWorkspaceCustomAgents(
  workspaceId: string,
  options?: { userId?: string; rolesByWorkspace?: Record<string, WorkspaceRole> }
): Promise<CustomAgentItem[]> {
  return listCustomAgents([workspaceId], options);
}

export async function createWorkspaceCustomAgent(input: {
  workspaceId: string;
  createdByUserId?: string;
  shareStatus?: AgentShareStatus;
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
    createdByUserId: input.createdByUserId,
    shareStatus: input.shareStatus,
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

async function stripAgentFromWorkspaceRooms(workspaceId: string, agentId: string): Promise<void> {
  const wsRooms = await db.select().from(rooms).where(eq(rooms.workspaceId, workspaceId));
  const now = new Date();
  for (const roomRow of wsRooms) {
    const current = Array.isArray(roomRow.members) ? roomRow.members : [];
    const nextMembers = current.filter(
      (m) => !(m.kind === "agent" && (m.id === agentId || m.agentId === agentId))
    );
    if (nextMembers.length === current.length) continue;

    await db
      .update(rooms)
      .set({ members: nextMembers, updatedAt: now })
      .where(eq(rooms.id, roomRow.id));

    const updatedRoom: Room = {
      id: roomRow.id,
      workspaceId: roomRow.workspaceId,
      createdByUserId: roomRow.createdByUserId ?? undefined,
      isDefault: roomRow.isDefault,
      name: roomRow.name,
      description: roomRow.description ?? undefined,
      announcement: roomRow.announcement ?? undefined,
      aiReplyMode: roomRow.aiReplyMode === "auto" ? "auto" : "mention",
      members: nextMembers,
      createdAt: roomRow.createdAt.toISOString(),
      updatedAt: now.toISOString(),
    };
    await publishWorkbenchEvent({ type: "room_updated", room: updatedRoom });
  }
}

export async function updateWorkspaceCustomAgent(
  agentId: string,
  workspaceId: string,
  patch: {
    name?: string;
    role?: string | null;
    systemPrompt?: string | null;
    avatarText?: string;
    avatarTone?: CustomAgentItem["avatarTone"];
  }
): Promise<CustomAgentItem | null> {
  const existing = await getAgentRecord(agentId);
  if (!existing || existing.workspaceId !== workspaceId) return null;
  const updated = await updateCustomAgentRecord(agentId, patch);
  if (updated) {
    await publishWorkbenchEvent({ type: "agent_updated", agent: updated });
  }
  return updated;
}

export async function requestCustomAgentShare(params: {
  agentId: string;
  workspaceId: string;
  userId: string;
}): Promise<CustomAgentItem> {
  const existing = await getAgentRecord(params.agentId);
  if (!existing || existing.workspaceId !== params.workspaceId) {
    throw new AuthError("智能体不存在", 404);
  }
  if (existing.createdByUserId !== params.userId) {
    throw new AuthError("仅创建人可申请分享该智能体", 403);
  }
  if (existing.shareStatus === "approved") {
    return existing;
  }

  const updated = await updateCustomAgentShareState(params.agentId, {
    shareStatus: "pending",
    shareRequestedAt: new Date(),
    shareRejectReason: null,
  });
  if (!updated) {
    throw new AuthError("智能体不存在", 404);
  }
  await publishWorkbenchEvent({ type: "agent_updated", agent: updated });
  return updated;
}

export async function reviewCustomAgentShare(params: {
  agentId: string;
  workspaceId: string;
  reviewerUserId: string;
  decision: "approve" | "reject";
  reason?: string;
}): Promise<CustomAgentItem> {
  const existing = await getAgentRecord(params.agentId);
  if (!existing || existing.workspaceId !== params.workspaceId) {
    throw new AuthError("智能体不存在", 404);
  }
  if (existing.shareStatus !== "pending" && params.decision === "approve") {
    // Allow admins to approve private/rejected agents directly if requested
  }

  const nextStatus: AgentShareStatus = params.decision === "approve" ? "approved" : "rejected";
  const updated = await updateCustomAgentShareState(params.agentId, {
    shareStatus: nextStatus,
    shareReviewedByUserId: params.reviewerUserId,
    shareReviewedAt: new Date(),
    shareRejectReason:
      params.decision === "reject" ? params.reason?.trim() || "管理员未通过分享申请" : null,
  });
  if (!updated) {
    throw new AuthError("智能体不存在", 404);
  }
  await publishWorkbenchEvent({ type: "agent_updated", agent: updated });
  return updated;
}

export async function unshareCustomAgent(params: {
  agentId: string;
  workspaceId: string;
}): Promise<CustomAgentItem> {
  const existing = await getAgentRecord(params.agentId);
  if (!existing || existing.workspaceId !== params.workspaceId) {
    throw new AuthError("智能体不存在", 404);
  }
  const updated = await updateCustomAgentShareState(params.agentId, {
    shareStatus: "private",
    shareRequestedAt: null,
    shareReviewedByUserId: null,
    shareReviewedAt: null,
    shareRejectReason: null,
  });
  if (!updated) {
    throw new AuthError("智能体不存在", 404);
  }
  await stripAgentFromWorkspaceRooms(params.workspaceId, params.agentId);
  await publishWorkbenchEvent({ type: "agent_updated", agent: updated });
  return updated;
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
    await stripAgentFromWorkspaceRooms(workspaceId, agentId);
    await publishWorkbenchEvent({
      type: "agent_deleted",
      workspaceId,
      agentId,
    });
  }
  return deleted;
}

export interface ResolvedAgentChatTarget {
  targetKind: "custom" | "runtime";
  agentIdentity: { id: string; name: string; handle: string };
  agentRole?: string;
  customSystemPrompt?: string;
  runtimeId: string | null;
  isLocalRuntime: boolean;
  localMachineName?: string;
  initialModelLabel: string;
}

/**
 * Resolves and authorizes an agent-chat `targetKey` (`custom:<id>` or `runtime:<id>`)
 * for `userId` within `workspaceId`.
 */
export async function resolveAccessibleAgentChatTarget(
  workspaceId: string,
  targetKey: string,
  userId: string
): Promise<ResolvedAgentChatTarget> {
  const parsedTarget = parseAgentChatTargetKey(targetKey);
  if (!parsedTarget) {
    throw new AuthError("无效的智能体对话目标", 400);
  }

  if (parsedTarget.targetKind === "custom") {
    const customAgent = await getAgentRecord(parsedTarget.targetId);
    if (!customAgent || customAgent.workspaceId !== workspaceId) {
      throw new AuthError("该智能体不存在或已被删除", 404);
    }
    if (!canUserUseCustomAgent(customAgent, userId)) {
      throw new AuthError("该私有智能体尚未分享给你", 403);
    }
    return {
      targetKind: "custom",
      agentIdentity: {
        id: customAgent.id,
        name: customAgent.name,
        handle: customAgent.handle,
      },
      agentRole: customAgent.role,
      customSystemPrompt: customAgent.systemPrompt,
      runtimeId: null,
      isLocalRuntime: false,
      initialModelLabel: "正在唤醒云端 Harness 沙箱…",
    };
  }

  const rtWithMachine = await getAgentRuntimeWithMachine(parsedTarget.targetId);
  if (!rtWithMachine) {
    throw new AuthError("该本地智能体运行时不存在", 404);
  }
  if (rtWithMachine.machine.workspaceId !== workspaceId) {
    throw new AuthError("目标运行时不属于当前工作区", 403);
  }
  if (rtWithMachine.machine.kind !== "local") {
    throw new AuthError("仅支持直连本地桥接运行时", 400);
  }
  if (!isMachineAccessibleToUser(rtWithMachine.machine, workspaceId, userId)) {
    throw new AuthError("无权使用他人私有本地机器", 403);
  }

  return {
    targetKind: "runtime",
    agentIdentity: {
      id: `runtime-${rtWithMachine.runtime.id}`,
      name: rtWithMachine.runtime.displayName,
      handle: rtWithMachine.runtime.provider,
    },
    runtimeId: rtWithMachine.runtime.id,
    isLocalRuntime: true,
    localMachineName: rtWithMachine.machine.name,
    initialModelLabel: `${rtWithMachine.runtime.displayName} @ ${rtWithMachine.machine.name}`,
  };
}

export async function resetAgentChatThread(params: {
  workspaceId: string;
  userId?: string;
  targetKey: string;
}): Promise<void> {
  const userId = params.userId?.trim() || DEFAULT_LOCAL_USER_ID;
  await resolveAccessibleAgentChatTarget(params.workspaceId, params.targetKey, userId);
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
  modelOverride?: SecretaryModelOverride | null;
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

  let resolvedTarget: ResolvedAgentChatTarget;
  try {
    resolvedTarget = await resolveAccessibleAgentChatTarget(workspaceId, targetKey, userId);
  } catch (error) {
    return authErrorResponse(error, "校验智能体目标失败");
  }

  const [wsRow] = await db
    .select({ id: workspaces.id, name: workspaces.name })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  if (!wsRow) {
    return Response.json({ error: "工作区不存在" }, { status: 404 });
  }

  const {
    agentIdentity,
    agentRole,
    customSystemPrompt,
    runtimeId,
    isLocalRuntime,
    localMachineName,
    initialModelLabel,
  } = resolvedTarget;

  const [fallbackHuman] = getDefaultMembers();
  const humanMember = params.user
    ? { id: params.user.id, name: params.user.name, handle: params.user.handle }
    : fallbackHuman;

  await assertAttachableWorkspaceFiles({
    workspaceId,
    userId,
    fileIds: attachmentFileIds,
  });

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
    userId,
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
      userId,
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
          modelOverride: isLocalRuntime ? null : (params.modelOverride ?? null),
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
