import { randomUUID } from "node:crypto";
import { getLocalCliBrandHint } from "@kova/protocol";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { roomMessages } from "@/db/schema";
import { resolveMentionedRoomAgents } from "@/lib/room-mentions";
import { deleteAgentSessionSnapshot, runAgent } from "@/server/agent";
import {
  resolveTargetExecutionWorkingDirectory,
  sanitizeCustomWorkingDirectoryInput,
} from "@/server/agent/working-directory";
import { getAgentRecord } from "@/server/domains/agents/repo";
import { isMachineAccessibleToUser } from "@/server/domains/auth/guard";
import { AuthError, isUserRoomMember } from "@/server/domains/auth/session";
import { evaluateRoomRouting } from "@/server/domains/providers/decision";
import {
  pickDefaultRoomAgent,
  resolveAgentExecutionProfile,
  type ResolvedRoomAgentProfile,
} from "@/server/domains/rooms/agent-profile";
import { spawnRoomTeamThreadAndDispatch } from "@/server/domains/rooms/team-orchestrator";
import { spawnRoomThreadAndDispatch } from "@/server/domains/rooms/threads-service";
import {
  listWorkspaceFilesByIds,
  resolveAndBindMessageAttachments,
  toMessageAttachment,
} from "@/server/domains/files/service";
import {
  appendRoomMessage,
  deleteRoomMessageRecord,
  deleteRoomRecord,
  getRoomMessageRecord,
  getRoomRecord,
  markRoomReadRecord,
  resetRoomHistory,
  setRoomUserLocalWorkingDirectoryRecord,
  updateRoomRecord,
} from "@/server/domains/rooms/repo";
import { getAgentRuntimeWithMachine } from "@/server/domains/runtimes";
import { listWorkspaceHumanRoomMembersByUserIds } from "@/server/domains/workspaces/repo";
import {
  acquireAgentRunLock,
  dequeueAllRoomFollowUps,
  enqueueRoomFollowUp,
  makeRoomScopeKey,
  publishWorkbenchEvent,
  releaseAgentRunLock,
  updateAgentRunSnapshot,
} from "@/server/infra/realtime";
import { createSseResponse } from "@/server/infra/sse";
import { compileRoomContext, type ContextMessageItem } from "@kova/context-engine";
import {
  getDefaultConnectorIdsForSurface,
  type AuthUser,
  type ExecutionModelOverride,
  type ThinkingLevel,
} from "@kova/protocol";
import { DEFAULT_LOCAL_USER_ID } from "@kova/storage";
import type { Room, RoomAiReplyMode, RoomMember } from "@/types/workbench";

/**
 * Collects recent human group discussion posted after the last agent turn,
 * optionally excluding the current triggering message ID so it isn't duplicated.
 */
async function collectUnseenRoomMessages(
  roomId: string,
  excludeMessageId?: string
): Promise<ContextMessageItem[]> {
  const recentRows = await db
    .select({
      id: roomMessages.id,
      senderName: roomMessages.senderName,
      senderKind: roomMessages.senderKind,
      content: roomMessages.content,
      createdAt: roomMessages.createdAt,
    })
    .from(roomMessages)
    .where(eq(roomMessages.roomId, roomId))
    .orderBy(desc(roomMessages.createdAt))
    .limit(24);

  const chronological = recentRows.reverse();
  let lastAgentIdx = -1;
  for (let i = chronological.length - 1; i >= 0; i -= 1) {
    if (chronological[i].senderKind === "agent") {
      lastAgentIdx = i;
      break;
    }
  }
  return chronological
    .slice(lastAgentIdx + 1)
    .filter((m) => m.senderKind !== "system" && m.id !== excludeMessageId)
    .map((m) => ({
      senderName: m.senderName,
      senderKind: (m.senderKind === "agent" ? "agent" : "human") as "human" | "agent",
      content: m.content,
      createdAt: m.createdAt.toISOString(),
    }));
}

export async function updateRoomSettings(
  roomId: string,
  patch: {
    name?: string;
    description?: string | null;
    announcement?: string | null;
    aiReplyMode?: RoomAiReplyMode;
  }
): Promise<Room> {
  const updated = await updateRoomRecord(roomId, patch);
  if (!updated) {
    throw new Error("群聊不存在");
  }
  await publishWorkbenchEvent({ type: "room_updated", room: updated });
  return updated;
}

export async function updateMyRoomPreferences(params: {
  room: Room;
  userId: string;
  localWorkingDirectory?: string | null;
}): Promise<{ localWorkingDirectory: string | null }> {
  const sanitized = sanitizeCustomWorkingDirectoryInput(params.localWorkingDirectory);
  const saved = await setRoomUserLocalWorkingDirectoryRecord(
    params.room.id,
    params.room.workspaceId,
    params.userId,
    sanitized
  );
  await publishWorkbenchEvent({
    type: "room_user_preference_updated",
    workspaceId: params.room.workspaceId,
    roomId: params.room.id,
    userId: params.userId,
    localWorkingDirectory: saved,
  });
  return { localWorkingDirectory: saved };
}

export async function deleteWorkspaceRoom(roomId: string): Promise<{ workspaceId: string }> {
  await dequeueAllRoomFollowUps(roomId).catch(() => {});
  const deleted = await deleteRoomRecord(roomId);
  if (!deleted) {
    throw new Error("群聊不存在");
  }
  await publishWorkbenchEvent({
    type: "room_deleted",
    workspaceId: deleted.workspaceId,
    roomId,
  });
  return deleted;
}

export async function addMemberToRoom(
  roomId: string,
  input:
    | { kind: "custom_agent"; agentId: string }
    | { kind: "local_runtime"; runtimeId: string }
    | { kind: "human"; userId: string },
  actorUserId?: string
): Promise<Room> {
  const room = await getRoomRecord(roomId);
  if (!room) {
    throw new AuthError("群聊不存在", 404);
  }

  let nextMember: RoomMember;

  if (input.kind === "custom_agent") {
    const custom = await getAgentRecord(input.agentId);
    if (!custom || custom.workspaceId !== room.workspaceId) {
      throw new AuthError("智能体不存在", 404);
    }
    if (custom.shareStatus !== "approved") {
      throw new AuthError("该智能体尚未分享审批通过，请先申请分享并由管理员通过后再拉入群聊", 403);
    }
    if (room.members.some((m) => m.id === custom.id || m.agentId === custom.id)) {
      return room;
    }
    nextMember = {
      id: custom.id,
      handle: custom.handle,
      name: custom.name,
      kind: "agent",
      role: custom.role,
      avatarText: custom.avatarText,
      avatarTone: custom.avatarTone,
      agentSource: "custom",
      agentId: custom.id,
    };
  } else if (input.kind === "local_runtime") {
    const rtWithMachine = await getAgentRuntimeWithMachine(input.runtimeId);
    if (!rtWithMachine || rtWithMachine.machine.workspaceId !== room.workspaceId) {
      throw new AuthError("本地智能体不存在", 404);
    }
    if (rtWithMachine.machine.kind !== "local") {
      throw new AuthError("仅支持将本地桥接 CLI 智能体拉入群聊", 400);
    }
    if (!isMachineAccessibleToUser(rtWithMachine.machine, room.workspaceId, actorUserId)) {
      throw new AuthError("无权添加他人私有本地机器节点", 403);
    }
    const memberId = `runtime-${rtWithMachine.runtime.id}`;
    if (room.members.some((m) => m.id === memberId || m.runtimeId === rtWithMachine.runtime.id)) {
      return room;
    }
    const existingHandles = new Set(room.members.map((m) => m.handle.toLowerCase()));
    let handle = rtWithMachine.runtime.provider.toLowerCase();
    if (existingHandles.has(handle)) {
      const slug = rtWithMachine.machine.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 12);
      handle = slug ? `${handle}-${slug}` : `${handle}-${rtWithMachine.runtime.id.slice(-4)}`;
    }
    nextMember = {
      id: memberId,
      handle,
      name: rtWithMachine.runtime.displayName,
      kind: "agent",
      role: `本地 CLI · ${rtWithMachine.machine.name}`,
      avatarText: rtWithMachine.runtime.displayName.slice(0, 2),
      avatarTone: "blue",
      agentSource: "runtime",
      runtimeId: rtWithMachine.runtime.id,
      machineName: rtWithMachine.machine.name,
      brandHint: getLocalCliBrandHint(rtWithMachine.runtime.provider),
    };
  } else {
    const [workspaceHuman] = await listWorkspaceHumanRoomMembersByUserIds(room.workspaceId, [
      input.userId,
    ]);
    if (!workspaceHuman) {
      throw new Error("该用户不是当前工作区成员，无法邀请入群");
    }
    if (room.members.some((m) => m.kind === "human" && m.id === workspaceHuman.id)) {
      return room;
    }
    nextMember = workspaceHuman;
  }

  const nextMembers =
    nextMember.kind === "human"
      ? [
          ...room.members.filter((m) => m.kind === "human"),
          nextMember,
          ...room.members.filter((m) => m.kind !== "human"),
        ]
      : [...room.members, nextMember];

  const updated = await updateRoomRecord(roomId, {
    members: nextMembers,
  });
  if (!updated) {
    throw new Error("更新群成员失败");
  }
  await publishWorkbenchEvent({ type: "room_updated", room: updated });
  return updated;
}

export async function removeMemberFromRoom(roomId: string, memberId: string): Promise<Room> {
  const room = await getRoomRecord(roomId);
  if (!room) {
    throw new Error("群聊不存在");
  }
  const target = room.members.find((m) => m.id === memberId);
  if (!target) {
    return room;
  }
  if (target.kind === "human") {
    const remainingHumans = room.members.filter((m) => m.kind === "human" && m.id !== memberId);
    if (remainingHumans.length === 0) {
      throw new Error("群聊至少需要保留一名成员，如需解散请直接删除群聊");
    }
  }
  const nextMembers = room.members.filter((m) => m.id !== memberId);
  const updated = await updateRoomRecord(roomId, { members: nextMembers });
  if (!updated) {
    throw new Error("更新群成员失败");
  }
  await publishWorkbenchEvent({ type: "room_updated", room: updated });
  return updated;
}

export async function resetRoomConversation(roomId: string): Promise<void> {
  await dequeueAllRoomFollowUps(roomId).catch(() => {});
  await resetRoomHistory(roomId);
  await deleteAgentSessionSnapshot({ scopeKey: makeRoomScopeKey(roomId) });
  await publishWorkbenchEvent({ type: "room_reset", roomId });
}

export async function deleteRoomMessage(
  roomId: string,
  messageId: string,
  userId: string,
  options?: { canDeleteAny?: boolean }
): Promise<boolean> {
  const existing = await getRoomMessageRecord(roomId, messageId);
  if (!existing) return false;
  if (existing.senderId !== userId && !options?.canDeleteAny) {
    throw new AuthError("仅可撤回或删除自己发送的消息", 403);
  }
  const deleted = await deleteRoomMessageRecord(roomId, messageId);
  if (deleted) {
    await publishWorkbenchEvent({
      type: "room_message_deleted",
      roomId,
      messageId,
    });
  }
  return deleted;
}

export async function markRoomAsRead(roomId: string, userId: string): Promise<string> {
  return markRoomReadRecord(roomId, userId);
}

export async function createRoomMessageStreamResponse(params: {
  roomId: string;
  user?: AuthUser;
  userId?: string;
  content: string;
  mentions?: string[];
  attachmentFileIds?: string[];
  replyToMessageId?: string | null;
  triggerAi?: boolean;
  runtimeId?: string | null;
  modelOverride?: ExecutionModelOverride | null;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[] | null;
  signal: AbortSignal;
}): Promise<Response> {
  const rawContent = params.content.trim();
  const attachmentFileIds = Array.isArray(params.attachmentFileIds)
    ? params.attachmentFileIds.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0
      )
    : [];
  if (!rawContent && attachmentFileIds.length === 0) {
    return Response.json({ error: "消息内容与附件不能同时为空" }, { status: 400 });
  }
  const content = rawContent;

  const room = await getRoomRecord(params.roomId);
  if (!room) {
    return Response.json({ error: "群聊不存在" }, { status: 404 });
  }

  const userId = params.user?.id ?? params.userId?.trim() ?? DEFAULT_LOCAL_USER_ID;
  const sender = params.user
    ? {
        id: params.user.id,
        name: params.user.name,
        handle: params.user.handle,
      }
    : (() => {
        const matched =
          room.members.find((m) => m.kind === "human" && m.id === userId) ??
          room.members.find((m) => m.kind === "human");
        return {
          id: matched?.id ?? userId,
          name: matched?.name ?? "Me",
          handle: matched?.handle ?? "me",
        };
      })();

  const mentions = Array.isArray(params.mentions)
    ? params.mentions.filter((item): item is string => typeof item === "string")
    : [];

  // Always persist & broadcast the human message immediately — never block team discussion
  const messageId = `msg-${randomUUID().slice(0, 8)}`;
  const attachments = await resolveAndBindMessageAttachments({
    workspaceId: room.workspaceId,
    userId: sender.id,
    fileIds: attachmentFileIds,
    roomId: room.id,
    messageId,
  });

  let replyTo: { id: string; senderName: string; content: string } | undefined;
  if (params.replyToMessageId?.trim()) {
    const targetMsg = await getRoomMessageRecord(room.id, params.replyToMessageId.trim());
    if (targetMsg) {
      const snippet = targetMsg.content.replace(/\s+/g, " ").trim();
      replyTo = {
        id: targetMsg.id,
        senderName: targetMsg.senderName,
        content: snippet.length > 120 ? `${snippet.slice(0, 120)}…` : snippet || "（附件消息）",
      };
    }
  }

  const userMessage = await appendRoomMessage(room.id, {
    id: messageId,
    senderId: sender.id,
    senderName: sender.name,
    senderHandle: sender.handle,
    senderKind: "human",
    content,
    mentions,
    attachments: attachments.length > 0 ? attachments : undefined,
    replyTo,
  });

  void markRoomReadRecord(room.id, userId).catch(() => {});

  await publishWorkbenchEvent({
    type: "room_message_added",
    roomId: room.id,
    message: userMessage,
  });

  // Determine target agent(s):
  // 1. Explicit @mentions matching agents in the room -> route to those exact agent(s) in order
  // 2. Otherwise, check room's aiReplyMode ("auto" vs "mention") or explicit triggerAi
  const mentionedAgents = resolveMentionedRoomAgents(room, mentions);
  const roomAutoMode = (room.aiReplyMode ?? "mention") === "auto";
  const shouldTriggerAi =
    mentionedAgents.length > 0 ||
    (params.triggerAi !== undefined ? params.triggerAi : roomAutoMode);

  const targetAgents: RoomMember[] = shouldTriggerAi
    ? mentionedAgents.length > 0
      ? mentionedAgents
      : [pickDefaultRoomAgent(room)]
    : [];

  const primaryAgent = targetAgents[0] ?? null;
  const extraMentionedAgents = targetAgents.slice(1);

  if (primaryAgent) {
    const [primaryResolved, unseenRoomMessages] = await Promise.all([
      resolveAgentExecutionProfile(primaryAgent, params.runtimeId, {
        actorUserId: sender.id,
        workspaceId: room.workspaceId,
      }),
      collectUnseenRoomMessages(room.id, messageId),
    ]);

    // Silently decide whether to reply inline in main room or spawn isolated concurrent thread(s).
    const hasLocalRuntimeTarget =
      primaryResolved.isLocalRuntime || targetAgents.some((a) => a.agentSource === "runtime");
    const { decision } = await evaluateRoomRouting({
      workspaceId: room.workspaceId,
      roomName: room.name,
      agentName: primaryResolved.member.name,
      agentHandle: primaryResolved.member.handle,
      agentRole: primaryResolved.agentRole,
      isLocalRuntime: hasLocalRuntimeTarget,
      userContent: content || "（附件消息）",
      hasAttachments: attachments.length > 0,
      recentMessages: unseenRoomMessages.map((m) => ({
        senderName: m.senderName,
        content: m.content,
      })),
    });

    if (decision.route === "thread") {
      // Explicit @multiple Agents -> spawn a single Kova-led Agent Team thread
      if (targetAgents.length >= 2) {
        const spawnedTeam = await spawnRoomTeamThreadAndDispatch({
          room,
          userId,
          sender,
          triggerMessage: userMessage,
          content,
          attachments,
          mentionedAgents: targetAgents,
          threadTitle: decision.threadTitle,
          routingEngine: decision.engine,
          routingReason: decision.reason,
          roomBackgroundMessages: unseenRoomMessages,
          modelOverride: params.modelOverride ?? null,
          thinkingLevel: params.thinkingLevel,
          enabledConnectorIds: params.enabledConnectorIds ?? null,
          signal: params.signal,
        });

        return createSseResponse(async ({ send }) => {
          send("user_message", userMessage);
          send("done", {
            spawnedThreads: [spawnedTeam.thread.id],
          });
        });
      }

      const spawned = await spawnRoomThreadAndDispatch({
        room,
        userId,
        sender,
        triggerMessage: userMessage,
        content,
        attachments,
        profile: primaryResolved,
        threadTitle: decision.threadTitle,
        routingEngine: decision.engine,
        routingReason: decision.reason,
        roomBackgroundMessages: unseenRoomMessages,
        modelOverride: params.modelOverride ?? null,
        thinkingLevel: params.thinkingLevel,
        enabledConnectorIds: params.enabledConnectorIds ?? null,
        signal: params.signal,
      });

      return createSseResponse(async ({ send }) => {
        send("user_message", userMessage);
        send("done", {
          spawnedThreads: [spawned.thread.id],
        });
      });
    }
  }

  const scopeKey = makeRoomScopeKey(room.id);
  const runId = randomUUID();
  const startedAt = new Date().toISOString();

  let queuedFollowUpCount = 0;
  let primaryProfile: ResolvedRoomAgentProfile | null = null;

  if (primaryAgent) {
    primaryProfile = await resolveAgentExecutionProfile(primaryAgent, params.runtimeId, {
      actorUserId: sender.id,
      workspaceId: room.workspaceId,
    });

    const acquired = await acquireAgentRunLock(scopeKey, runId, {
      scopeKey,
      scopeType: "room",
      targetId: room.id,
      agentName: primaryProfile.member.name,
      agentHandle: primaryProfile.member.handle,
      modelLabel: primaryProfile.initialModelLabel,
      startedAt,
    });

    if (!acquired) {
      for (const target of targetAgents) {
        queuedFollowUpCount = await enqueueRoomFollowUp(room.id, {
          userId,
          senderName: sender.name,
          content,
          mentions,
          attachmentFileIds,
          targetAgentMemberId: target.id,
          runtimeId: target.runtimeId ?? params.runtimeId ?? null,
          modelOverride: params.modelOverride ?? null,
          thinkingLevel: params.thinkingLevel,
          enabledConnectorIds: params.enabledConnectorIds ?? null,
          queuedAt: startedAt,
        });
      }
    } else if (extraMentionedAgents.length > 0) {
      // Queue additional @mentioned agents so they reply sequentially right after the first agent
      for (const extraAgent of extraMentionedAgents) {
        await enqueueRoomFollowUp(room.id, {
          userId,
          senderName: sender.name,
          content,
          mentions,
          attachmentFileIds,
          targetAgentMemberId: extraAgent.id,
          runtimeId: extraAgent.runtimeId ?? null,
          modelOverride: params.modelOverride ?? null,
          thinkingLevel: params.thinkingLevel,
          enabledConnectorIds: params.enabledConnectorIds ?? null,
          queuedAt: startedAt,
        });
      }
    }
  }

  return createSseResponse(async ({ send }) => {
    let handedOffToBridge = false;

    send("user_message", userMessage);

    if (!primaryProfile) {
      send("done", { skippedAi: true });
      return;
    }

    if (queuedFollowUpCount > 0) {
      send("queued_followup", {
        queuedCount: queuedFollowUpCount,
        message: "AI 正在回复上一条消息，您的消息已发送并在完成后自动继续处理",
      });
      send("done", { queuedFollowUp: true, queuedCount: queuedFollowUpCount });
      return;
    }

    try {
      const unseenRoomMessages = await collectUnseenRoomMessages(room.id, messageId);
      const effectiveConnectors =
        params.enabledConnectorIds ?? getDefaultConnectorIdsForSurface("room");
      const resolvedDir = await resolveTargetExecutionWorkingDirectory({
        workspaceId: room.workspaceId,
        userId,
        surface: "room",
        scopeId: room.id,
        roomId: room.id,
        runtimeId: primaryProfile.runtimeId,
      });

      const compiledContext = compileRoomContext({
        roomId: room.id,
        roomName: room.name,
        roomDescription: room.description,
        roomAnnouncement: room.announcement,
        agentName: primaryProfile.member.name,
        agentHandle: primaryProfile.member.handle,
        agentRole: primaryProfile.agentRole,
        customSystemPrompt: primaryProfile.customSystemPrompt,
        isLocalRuntime: primaryProfile.isLocalRuntime,
        localMachineName: primaryProfile.localMachineName,
        workingDirectory: resolvedDir.workingDirectory,
        userContent: `${replyTo ? `[回复 ${replyTo.senderName}: "${replyTo.content}"]\n` : ""}[${sender.name}]: ${content || "请查看并分析我随消息上传的附件。"}`,
        mentions,
        recentMessages: unseenRoomMessages,
        attachments: attachments.length > 0 ? attachments : undefined,
        enabledConnectorIds: effectiveConnectors,
      });

      const result = await runAgent(
        {
          tenant: { workspaceId: room.workspaceId, userId },
          surface: "room",
          scopeKey,
          scopeId: room.id,
          roomId: room.id,
          workingDirectory: resolvedDir.workingDirectory,
          triggerMessageId: messageId,
          runtimeId: primaryProfile.runtimeId,
          agentIdentity: {
            id: primaryProfile.member.id,
            name: primaryProfile.member.name,
            handle: primaryProfile.member.handle,
          },
          context: {
            systemPrompt: compiledContext.systemPrompt,
            prompt: compiledContext.prompt,
          },
          modelOverride:
            primaryProfile.isLocalRuntime && !params.modelOverride?.runtimeId
              ? null
              : params.modelOverride,
          thinkingLevel: primaryProfile.isLocalRuntime ? undefined : params.thinkingLevel,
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
              scopeType: "room",
              targetId: room.id,
              agentName: event.agentName,
              agentHandle: event.agentHandle,
              modelLabel: event.modelLabel,
              startedAt,
            });
            void publishWorkbenchEvent({
              type: "room_stream_start",
              roomId: room.id,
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
      const message = error instanceof Error ? error.message : "调用智能体执行失败";
      send("error", { message });
      await publishWorkbenchEvent({
        type: "room_stream_end",
        roomId: room.id,
        error: message,
      });
    } finally {
      if (!handedOffToBridge) {
        await releaseAgentRunLock(scopeKey, runId);
      }
    }
  });
}

/**
 * Drains queued multi-user or multi-agent follow-up turns for a room right after the previous AI run completes.
 */
export async function dispatchQueuedRoomFollowUp(roomId: string): Promise<void> {
  const pending = await dequeueAllRoomFollowUps(roomId);
  if (pending.length === 0) return;

  const room = await getRoomRecord(roomId);
  if (!room) return;

  const activePending = pending.filter((item) => isUserRoomMember(room, item.userId));
  if (activePending.length === 0) return;

  // Group by targetAgentMemberId: process the first target agent now and re-enqueue remaining distinct agents
  const firstTargetId = activePending[0].targetAgentMemberId ?? null;
  const currentBatch = activePending.filter(
    (item) => (item.targetAgentMemberId ?? null) === firstTargetId
  );
  const remaining = activePending.filter(
    (item) => (item.targetAgentMemberId ?? null) !== firstTargetId
  );

  const targetMember =
    (firstTargetId ? room.members.find((m) => m.id === firstTargetId) : undefined) ??
    pickDefaultRoomAgent(room);
  let profile: ResolvedRoomAgentProfile;
  try {
    profile = await resolveAgentExecutionProfile(targetMember, currentBatch[0]?.runtimeId, {
      actorUserId: currentBatch[0]?.userId,
      workspaceId: room.workspaceId,
    });
  } catch (err) {
    console.warn(
      "[kova-room-queue] Dropping inaccessible queued follow-up:",
      err instanceof Error ? err.message : String(err)
    );
    for (const item of remaining) {
      await enqueueRoomFollowUp(room.id, item).catch(() => {});
    }
    return;
  }

  const scopeKey = makeRoomScopeKey(room.id);
  const runId = randomUUID();
  const startedAt = new Date().toISOString();

  const acquired = await acquireAgentRunLock(scopeKey, runId, {
    scopeKey,
    scopeType: "room",
    targetId: room.id,
    agentName: profile.member.name,
    agentHandle: profile.member.handle,
    modelLabel: "正在继续处理队列中的群聊消息…",
    startedAt,
  });

  if (!acquired) {
    for (const item of pending) {
      await enqueueRoomFollowUp(room.id, item).catch(() => {});
    }
    return;
  }

  for (const item of remaining) {
    await enqueueRoomFollowUp(room.id, item).catch(() => {});
  }

  const latest = currentBatch[currentBatch.length - 1];
  const mergedMentions = Array.from(new Set(currentBatch.flatMap((item) => item.mentions)));
  const mergedFileIds = Array.from(new Set(currentBatch.flatMap((item) => item.attachmentFileIds)));

  const combinedPrompt =
    currentBatch.length === 1
      ? `[${latest.senderName}]: ${latest.content || "请查看并分析附件。"}`
      : [
          "以下是刚才回复期间群成员发送的跟进消息，请一并处理：",
          ...currentBatch.map(
            (item) => `- [${item.senderName}]: ${item.content || "（发送了附件）"}`
          ),
        ].join("\n");

  let handedOff = false;
  try {
    const fileItems =
      mergedFileIds.length > 0
        ? await listWorkspaceFilesByIds(room.workspaceId, mergedFileIds)
        : [];
    const attachments = fileItems.map(toMessageAttachment);
    const unseenRoomMessages = await collectUnseenRoomMessages(room.id);
    const effectiveConnectors =
      latest.enabledConnectorIds ?? getDefaultConnectorIdsForSurface("room");
    const resolvedDir = await resolveTargetExecutionWorkingDirectory({
      workspaceId: room.workspaceId,
      userId: latest.userId,
      surface: "room",
      scopeId: room.id,
      roomId: room.id,
      runtimeId: profile.runtimeId,
    });

    const compiledContext = compileRoomContext({
      roomId: room.id,
      roomName: room.name,
      roomDescription: room.description,
      roomAnnouncement: room.announcement,
      agentName: profile.member.name,
      agentHandle: profile.member.handle,
      agentRole: profile.agentRole,
      customSystemPrompt: profile.customSystemPrompt,
      isLocalRuntime: profile.isLocalRuntime,
      localMachineName: profile.localMachineName,
      workingDirectory: resolvedDir.workingDirectory,
      userContent: combinedPrompt,
      mentions: mergedMentions,
      recentMessages: unseenRoomMessages,
      attachments: attachments.length > 0 ? attachments : undefined,
      enabledConnectorIds: effectiveConnectors,
    });

    await runAgent(
      {
        tenant: { workspaceId: room.workspaceId, userId: latest.userId },
        surface: "room",
        scopeKey,
        scopeId: room.id,
        roomId: room.id,
        workingDirectory: resolvedDir.workingDirectory,
        runtimeId: profile.runtimeId,
        agentIdentity: {
          id: profile.member.id,
          name: profile.member.name,
          handle: profile.member.handle,
        },
        context: {
          systemPrompt: compiledContext.systemPrompt,
          prompt: compiledContext.prompt,
        },
        modelOverride:
          profile.isLocalRuntime && !latest.modelOverride?.runtimeId ? null : latest.modelOverride,
        thinkingLevel: profile.isLocalRuntime ? undefined : latest.thinkingLevel,
        enabledConnectorIds: effectiveConnectors,
      },
      (event) => {
        if (event.type === "agent_start") {
          void updateAgentRunSnapshot(scopeKey, {
            scopeKey,
            scopeType: "room",
            targetId: room.id,
            agentName: event.agentName,
            agentHandle: event.agentHandle,
            modelLabel: event.modelLabel,
            startedAt,
          });
          void publishWorkbenchEvent({
            type: "room_stream_start",
            roomId: room.id,
            agentName: event.agentName,
            agentHandle: event.agentHandle,
            modelLabel: event.modelLabel,
          });
        }
      }
    );
    handedOff = true;
  } catch (error) {
    const message = error instanceof Error ? error.message : "处理队列消息失败";
    await publishWorkbenchEvent({
      type: "room_stream_end",
      roomId: room.id,
      error: message,
    });
  } finally {
    if (!handedOff) {
      await releaseAgentRunLock(scopeKey, runId);
    }
  }
}
