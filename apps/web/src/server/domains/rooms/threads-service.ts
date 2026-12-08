import { randomUUID } from "node:crypto";
import { runAgent } from "@/server/agent";
import { resolveAndBindMessageAttachments } from "@/server/domains/files/service";
import {
  extractQuickThreadTitle,
  summarizeThreadForRoomShare,
} from "@/server/domains/providers/decision";
import {
  pickDefaultRoomAgent,
  resolveAgentExecutionProfile,
  type ResolvedRoomAgentProfile,
} from "@/server/domains/rooms/agent-profile";
import {
  appendRoomMessage,
  getRoomMessageFullRecord,
  getRoomMessageRecord,
  getRoomRecord,
} from "@/server/domains/rooms/repo";
import {
  appendRoomThreadMessage,
  createRoomThreadRecord,
  getRoomThreadInRoom,
  listRoomThreadMessages,
  updateRoomThreadRecord,
} from "@/server/domains/rooms/threads-repo";
import {
  acquireAgentRunLock,
  publishWorkbenchEvent,
  releaseAgentRunLock,
  updateAgentRunSnapshot,
} from "@/server/infra/realtime";
import { createSseResponse } from "@/server/infra/sse";
import { compileRoomThreadContext, type ContextMessageItem } from "@kova/context-engine";
import {
  getDefaultConnectorIdsForSurface,
  type AuthUser,
  type MessageAttachment,
  type ThinkingLevel,
} from "@kova/protocol";
import type { ChatMessageItem, Room, RoomThreadItem } from "@/types/workbench";

function buildReplyPreview(target: { id: string; senderName: string; content: string }): {
  id: string;
  senderName: string;
  content: string;
} {
  const snippet = target.content.replace(/\s+/g, " ").trim();
  return {
    id: target.id,
    senderName: target.senderName,
    content: snippet.length > 120 ? `${snippet.slice(0, 120)}…` : snippet || "（附件消息）",
  };
}

/**
 * Spawns an isolated concurrent secondary thread for a group chat `@Agent` request,
 * writes the initial thread user message + main-room inline dispatch card, and queues execution
 * under an independent `room-thread:<threadId>` lock so multiple dispatches run concurrently.
 */
export async function spawnRoomThreadAndDispatch(params: {
  room: Room;
  userId: string;
  sender: { id: string; name: string; handle: string };
  triggerMessage: ChatMessageItem;
  content: string;
  attachments: MessageAttachment[];
  profile: ResolvedRoomAgentProfile;
  threadTitle: string;
  routingEngine: string;
  routingReason: string;
  roomBackgroundMessages: ContextMessageItem[];
  modelOverride?: { providerId?: string; modelId?: string } | null;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[] | null;
  signal?: AbortSignal;
}): Promise<{ thread: RoomThreadItem; cardMessage: ChatMessageItem }> {
  const { room, profile, triggerMessage } = params;
  const thread = await createRoomThreadRecord({
    roomId: room.id,
    workspaceId: room.workspaceId,
    kind: "single",
    title: params.threadTitle || extractQuickThreadTitle(params.content, profile.member.handle),
    triggerMessageId: triggerMessage.id,
    createdByUserId: params.userId,
    createdByName: params.sender.name,
    agentMemberId: profile.member.id,
    agentName: profile.member.name,
    agentHandle: profile.member.handle,
    agentSource: profile.member.agentSource,
    brandHint: profile.member.brandHint,
    avatarText: profile.member.avatarText,
    avatarTone: profile.member.avatarTone,
    runtimeId: profile.runtimeId,
    routingEngine: params.routingEngine,
    routingReason: params.routingReason,
    status: "running",
    statusSummary: "已受理，正在处理中…",
  });

  // Seed thread transcript with the user's triggering turn
  const initialThreadMsg = await appendRoomThreadMessage(thread.id, {
    senderId: params.sender.id,
    senderName: params.sender.name,
    senderHandle: params.sender.handle,
    senderKind: "human",
    content: params.content,
    attachments: params.attachments.length > 0 ? params.attachments : undefined,
  });

  // Post a compact linked card in the main room quoting the triggering message
  const cardMessage = await appendRoomMessage(room.id, {
    senderId: profile.member.id,
    senderName: profile.member.name,
    senderHandle: profile.member.handle,
    senderKind: "agent",
    content: thread.title,
    messageType: "thread_card",
    threadId: thread.id,
    replyTo: buildReplyPreview({
      id: triggerMessage.id,
      senderName: triggerMessage.senderName,
      content: triggerMessage.content,
    }),
  });

  await publishWorkbenchEvent({
    type: "room_thread_created",
    roomId: room.id,
    thread,
  });
  await publishWorkbenchEvent({
    type: "room_thread_message_added",
    roomId: room.id,
    threadId: thread.id,
    message: initialThreadMsg,
  });
  await publishWorkbenchEvent({
    type: "room_message_added",
    roomId: room.id,
    message: cardMessage,
  });

  const runId = randomUUID();
  const startedAt = new Date().toISOString();
  const acquired = await acquireAgentRunLock(thread.scopeKey, runId, {
    scopeKey: thread.scopeKey,
    scopeType: "room_thread",
    targetId: thread.id,
    agentName: profile.member.name,
    agentHandle: profile.member.handle,
    modelLabel: profile.initialModelLabel,
    startedAt,
  });

  if (!acquired) {
    return { thread, cardMessage };
  }

  let handedOffToBridge = false;
  try {
    const effectiveConnectors =
      params.enabledConnectorIds ?? getDefaultConnectorIdsForSurface("room_thread");
    const compiled = compileRoomThreadContext({
      roomId: room.id,
      roomName: room.name,
      roomDescription: room.description,
      roomAnnouncement: room.announcement,
      threadId: thread.id,
      threadTitle: thread.title,
      isFirstTurn: true,
      agentName: profile.member.name,
      agentHandle: profile.member.handle,
      agentRole: profile.agentRole,
      customSystemPrompt: profile.customSystemPrompt,
      isLocalRuntime: profile.isLocalRuntime,
      localMachineName: profile.localMachineName,
      userContent: `[${params.sender.name}]: ${params.content || "请查看并分析我随消息上传的附件。"}`,
      roomBackgroundMessages: params.roomBackgroundMessages,
      attachments: params.attachments.length > 0 ? params.attachments : undefined,
      enabledConnectorIds: effectiveConnectors,
    });

    await runAgent(
      {
        tenant: { workspaceId: room.workspaceId, userId: params.userId },
        surface: "room_thread",
        scopeKey: thread.scopeKey,
        scopeId: thread.id,
        triggerMessageId: triggerMessage.id,
        runtimeId: profile.runtimeId,
        agentIdentity: {
          id: profile.member.id,
          name: profile.member.name,
          handle: profile.member.handle,
        },
        context: {
          systemPrompt: compiled.systemPrompt,
          prompt: compiled.prompt,
        },
        modelOverride: profile.isLocalRuntime ? null : (params.modelOverride ?? null),
        thinkingLevel: profile.isLocalRuntime ? undefined : params.thinkingLevel,
        enabledConnectorIds: effectiveConnectors,
        signal: params.signal,
      },
      (event) => {
        if (event.type === "agent_start") {
          void updateAgentRunSnapshot(thread.scopeKey, {
            scopeKey: thread.scopeKey,
            scopeType: "room_thread",
            targetId: thread.id,
            agentName: event.agentName,
            agentHandle: event.agentHandle,
            modelLabel: event.modelLabel,
            startedAt,
          });
          void publishWorkbenchEvent({
            type: "room_thread_stream_start",
            roomId: room.id,
            threadId: thread.id,
            agentName: event.agentName,
            agentHandle: event.agentHandle,
            modelLabel: event.modelLabel,
          });
        }
      }
    );
    handedOffToBridge = true;
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : "派发智能体执行失败";
    const updated = await updateRoomThreadRecord(thread.id, {
      status: "failed",
      error: errMsg,
      statusSummary: errMsg,
      finishedAt: new Date(),
    });
    if (updated) {
      await publishWorkbenchEvent({
        type: "room_thread_updated",
        roomId: room.id,
        thread: updated,
      });
    }
    await publishWorkbenchEvent({
      type: "room_thread_stream_end",
      roomId: room.id,
      threadId: thread.id,
      error: errMsg,
    });
  } finally {
    if (!handedOffToBridge) {
      await releaseAgentRunLock(thread.scopeKey, runId);
    }
  }

  return { thread, cardMessage };
}

/**
 * Continues a multi-turn conversation inside an existing room secondary thread.
 */
export async function createRoomThreadMessageStreamResponse(params: {
  roomId: string;
  threadId: string;
  user: AuthUser;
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

  const [room, thread] = await Promise.all([
    getRoomRecord(params.roomId),
    getRoomThreadInRoom(params.roomId, params.threadId),
  ]);
  if (!room) return Response.json({ error: "群聊不存在" }, { status: 404 });
  if (!thread) return Response.json({ error: "二级会话不存在" }, { status: 404 });

  const targetMember =
    room.members.find((m) => m.id === thread.agentMemberId) ?? pickDefaultRoomAgent(room);
  const profile = await resolveAgentExecutionProfile(targetMember, thread.runtimeId);

  const runId = randomUUID();
  const startedAt = new Date().toISOString();
  const acquired = await acquireAgentRunLock(thread.scopeKey, runId, {
    scopeKey: thread.scopeKey,
    scopeType: "room_thread",
    targetId: thread.id,
    agentName: profile.member.name,
    agentHandle: profile.member.handle,
    modelLabel: profile.initialModelLabel,
    startedAt,
  });
  if (!acquired) {
    return Response.json(
      { error: "当前会话正在执行中，请稍候或点击停止后再发送" },
      { status: 409 }
    );
  }

  const messageId = `rtm-${randomUUID().slice(0, 8)}`;
  const attachments = await resolveAndBindMessageAttachments({
    workspaceId: room.workspaceId,
    fileIds: attachmentFileIds,
    roomId: room.id,
    messageId,
  });

  const userMsg = await appendRoomThreadMessage(thread.id, {
    id: messageId,
    senderId: params.user.id,
    senderName: params.user.name,
    senderHandle: params.user.handle,
    senderKind: "human",
    content,
    attachments: attachments.length > 0 ? attachments : undefined,
  });

  const runningThread = await updateRoomThreadRecord(thread.id, {
    status: "running",
    statusSummary: "继续处理中…",
    error: null,
    finishedAt: null,
    startedAt: new Date(),
  });

  await publishWorkbenchEvent({
    type: "room_thread_message_added",
    roomId: room.id,
    threadId: thread.id,
    message: userMsg,
  });
  if (runningThread) {
    await publishWorkbenchEvent({
      type: "room_thread_updated",
      roomId: room.id,
      thread: runningThread,
    });
  }

  return createSseResponse(async ({ send }) => {
    let handedOff = false;
    send("user_message", userMsg);

    try {
      const effectiveConnectors =
        params.enabledConnectorIds ?? getDefaultConnectorIdsForSurface("room_thread");
      const compiled = compileRoomThreadContext({
        roomId: room.id,
        roomName: room.name,
        roomDescription: room.description,
        roomAnnouncement: room.announcement,
        threadId: thread.id,
        threadTitle: thread.title,
        isFirstTurn: false,
        agentName: profile.member.name,
        agentHandle: profile.member.handle,
        agentRole: profile.agentRole,
        customSystemPrompt: profile.customSystemPrompt,
        isLocalRuntime: profile.isLocalRuntime,
        localMachineName: profile.localMachineName,
        userContent: `[${params.user.name}]: ${content || "请查看并分析我随消息上传的附件。"}`,
        attachments: attachments.length > 0 ? attachments : undefined,
        enabledConnectorIds: effectiveConnectors,
      });

      const result = await runAgent(
        {
          tenant: { workspaceId: room.workspaceId, userId: params.user.id },
          surface: "room_thread",
          scopeKey: thread.scopeKey,
          scopeId: thread.id,
          triggerMessageId: thread.triggerMessageId,
          runtimeId: profile.runtimeId,
          agentIdentity: {
            id: profile.member.id,
            name: profile.member.name,
            handle: profile.member.handle,
          },
          context: {
            systemPrompt: compiled.systemPrompt,
            prompt: compiled.prompt,
          },
          modelOverride: profile.isLocalRuntime ? null : (params.modelOverride ?? null),
          thinkingLevel: profile.isLocalRuntime ? undefined : params.thinkingLevel,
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
            void updateAgentRunSnapshot(thread.scopeKey, {
              scopeKey: thread.scopeKey,
              scopeType: "room_thread",
              targetId: thread.id,
              agentName: event.agentName,
              agentHandle: event.agentHandle,
              modelLabel: event.modelLabel,
              startedAt,
            });
            void publishWorkbenchEvent({
              type: "room_thread_stream_start",
              roomId: room.id,
              threadId: thread.id,
              agentName: event.agentName,
              agentHandle: event.agentHandle,
              modelLabel: event.modelLabel,
            });
          }
        }
      );

      handedOff = true;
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
      const errMsg = error instanceof Error ? error.message : "调用智能体执行失败";
      send("error", { message: errMsg });
      const failed = await updateRoomThreadRecord(thread.id, {
        status: "failed",
        error: errMsg,
        statusSummary: errMsg,
        finishedAt: new Date(),
      });
      if (failed) {
        await publishWorkbenchEvent({
          type: "room_thread_updated",
          roomId: room.id,
          thread: failed,
        });
      }
      await publishWorkbenchEvent({
        type: "room_thread_stream_end",
        roomId: room.id,
        threadId: thread.id,
        error: errMsg,
      });
    } finally {
      if (!handedOff) {
        await releaseAgentRunLock(thread.scopeKey, runId);
      }
    }
  });
}

/**
 * Promotes a main-room inline message (agent reply or human message) into a secondary thread so
 * users can continue deep follow-ups without cluttering the main room.
 */
export async function promoteRoomMessageToThread(params: {
  roomId: string;
  messageId: string;
  user: AuthUser;
}): Promise<RoomThreadItem> {
  const room = await getRoomRecord(params.roomId);
  if (!room) throw new Error("群聊不存在");

  const msg = await getRoomMessageFullRecord(room.id, params.messageId);
  if (!msg) throw new Error("原消息不存在");

  if (msg.threadId) {
    const existing = await getRoomThreadInRoom(room.id, msg.threadId);
    if (existing) return existing;
  }

  const matchedAgent =
    (msg.senderKind === "agent"
      ? room.members.find((m) => m.id === msg.senderId || m.handle === msg.senderHandle)
      : undefined) ?? pickDefaultRoomAgent(room);

  const triggerId = msg.replyTo?.id ?? msg.id;
  const triggerMsg =
    triggerId !== msg.id ? await getRoomMessageFullRecord(room.id, triggerId) : null;

  const titleSource = triggerMsg?.content || msg.content;
  const thread = await createRoomThreadRecord({
    roomId: room.id,
    workspaceId: room.workspaceId,
    kind: "single",
    title: extractQuickThreadTitle(titleSource, matchedAgent.handle),
    triggerMessageId: triggerId,
    createdByUserId: params.user.id,
    createdByName: params.user.name,
    agentMemberId: matchedAgent.id,
    agentName: matchedAgent.name,
    agentHandle: matchedAgent.handle,
    agentSource: matchedAgent.agentSource,
    brandHint: matchedAgent.brandHint,
    avatarText: matchedAgent.avatarText,
    avatarTone: matchedAgent.avatarTone,
    runtimeId: matchedAgent.runtimeId ?? null,
    routingEngine: "manual",
    routingReason: "用户主动转入二级会话",
    status: "completed",
    statusSummary: "已转入独立会话，可继续深入交流",
  });

  if (triggerMsg) {
    const seededTrigger = await appendRoomThreadMessage(thread.id, {
      senderId: triggerMsg.senderId,
      senderName: triggerMsg.senderName,
      senderHandle: triggerMsg.senderHandle,
      senderKind: triggerMsg.senderKind,
      content: triggerMsg.content,
      attachments: triggerMsg.attachments,
      createdAt: triggerMsg.createdAt,
    });
    await publishWorkbenchEvent({
      type: "room_thread_message_added",
      roomId: room.id,
      threadId: thread.id,
      message: seededTrigger,
    });
  }

  const seededMsg = await appendRoomThreadMessage(thread.id, {
    senderId: msg.senderId,
    senderName: msg.senderName,
    senderHandle: msg.senderHandle,
    senderKind: msg.senderKind,
    content: msg.content,
    thinking: msg.thinking,
    attachments: msg.attachments,
    toolCalls: msg.toolCalls,
    modelLabel: msg.modelLabel,
    createdAt: msg.createdAt,
  });

  await publishWorkbenchEvent({
    type: "room_thread_created",
    roomId: room.id,
    thread,
  });
  await publishWorkbenchEvent({
    type: "room_thread_message_added",
    roomId: room.id,
    threadId: thread.id,
    message: seededMsg,
  });

  return thread;
}

export async function previewRoomThreadShare(params: {
  roomId: string;
  threadId: string;
}): Promise<{ summary: string }> {
  const [room, thread] = await Promise.all([
    getRoomRecord(params.roomId),
    getRoomThreadInRoom(params.roomId, params.threadId),
  ]);
  if (!room) throw new Error("群聊不存在");
  if (!thread) throw new Error("二级会话不存在");

  const [messages, trigger] = await Promise.all([
    listRoomThreadMessages(thread.id),
    getRoomMessageRecord(room.id, thread.triggerMessageId),
  ]);

  const summary = await summarizeThreadForRoomShare({
    workspaceId: room.workspaceId,
    roomName: room.name,
    threadTitle: thread.title,
    agentName: thread.agentName,
    triggerContent: trigger?.content ?? thread.title,
    messages: messages.map((m) => ({
      senderName: m.senderName,
      senderKind: m.senderKind,
      content: m.content,
    })),
  });

  return { summary };
}

export async function publishRoomThreadShare(params: {
  roomId: string;
  threadId: string;
  content: string;
}): Promise<{ message: ChatMessageItem; thread: RoomThreadItem }> {
  const trimmed = params.content.trim();
  if (!trimmed) throw new Error("分享内容不能为空");

  const [room, thread] = await Promise.all([
    getRoomRecord(params.roomId),
    getRoomThreadInRoom(params.roomId, params.threadId),
  ]);
  if (!room) throw new Error("群聊不存在");
  if (!thread) throw new Error("二级会话不存在");

  const trigger = await getRoomMessageRecord(room.id, thread.triggerMessageId);
  const replyTo = trigger ? buildReplyPreview(trigger) : undefined;

  const summaryMessage = await appendRoomMessage(room.id, {
    senderId: thread.agentMemberId,
    senderName: thread.agentName,
    senderHandle: thread.agentHandle,
    senderKind: "agent",
    content: trimmed,
    replyTo,
    messageType: "thread_summary",
    threadId: thread.id,
  });

  const updatedThread =
    (await updateRoomThreadRecord(thread.id, {
      sharedMessageId: summaryMessage.id,
      sharedAt: new Date(),
    })) ?? thread;

  await publishWorkbenchEvent({
    type: "room_message_added",
    roomId: room.id,
    message: summaryMessage,
  });
  await publishWorkbenchEvent({
    type: "room_thread_updated",
    roomId: room.id,
    thread: updatedThread,
  });

  return { message: summaryMessage, thread: updatedThread };
}
