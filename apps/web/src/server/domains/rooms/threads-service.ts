import { randomUUID } from "node:crypto";
import { runAgent } from "@/server/agent";
import { resolveTargetExecutionWorkingDirectory } from "@/server/agent/working-directory";
import { AuthError, requireRoomThreadOwner } from "@/server/domains/auth/session";
import {
  assertAttachableWorkspaceFiles,
  resolveAndBindMessageAttachments,
} from "@/server/domains/files/service";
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
  getRawRoomThreadRow,
  getRoomTeamTaskRecord,
  getRoomThreadInRoom,
  listRoomTeamTasksByThread,
  listRoomThreadMessages,
  softDeleteRoomThreadRecord,
  updateRoomTeamTaskRecord,
  updateRoomThreadRecord,
} from "@/server/domains/rooms/threads-repo";
import {
  abortEntireTeamThread,
  formatTeamBoardDigestForCaptain,
  KOVA_CAPTAIN_MEMBER,
} from "@/server/domains/rooms/team-orchestrator";
import { findActiveRunForScope, finishAgentRun } from "@/server/domains/runtimes";
import {
  acquireAgentRunLock,
  publishAbortSignal,
  publishDaemonEvent,
  publishWorkbenchEvent,
  releaseAgentRunLock,
  updateAgentRunSnapshot,
} from "@/server/infra/realtime";
import { createSseResponse } from "@/server/infra/sse";
import {
  compileRoomTeamTaskContext,
  compileRoomThreadContext,
  type ContextMessageItem,
} from "@kova/context-engine";
import {
  getDefaultConnectorIdsForSurface,
  TEAM_CAPTAIN_CONNECTOR_ID,
  type AuthUser,
  type ExecutionModelOverride,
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
  modelOverride?: ExecutionModelOverride | null;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[] | null;
  signal?: AbortSignal;
}): Promise<{ thread: RoomThreadItem; cardMessage: ChatMessageItem }> {
  const { room, profile, triggerMessage } = params;
  const threadId = `rth-${randomUUID().slice(0, 8)}`;
  const resolvedDir = await resolveTargetExecutionWorkingDirectory({
    workspaceId: room.workspaceId,
    userId: params.userId,
    surface: "room_thread",
    scopeId: threadId,
    roomId: room.id,
    runtimeId: profile.runtimeId,
  });
  const thread = await createRoomThreadRecord({
    id: threadId,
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
    workingDirectory: resolvedDir.workingDirectory,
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
    userId: thread.createdByUserId,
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
    ownerUserId: thread.createdByUserId,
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
      workingDirectory: thread.workingDirectory,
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
        roomId: room.id,
        workingDirectory: thread.workingDirectory,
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
        modelOverride:
          profile.isLocalRuntime && !params.modelOverride?.runtimeId ? null : params.modelOverride,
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
            ownerUserId: thread.createdByUserId,
            agentName: event.agentName,
            agentHandle: event.agentHandle,
            modelLabel: event.modelLabel,
            startedAt,
          });
          void publishWorkbenchEvent({
            type: "room_thread_stream_start",
            roomId: room.id,
            threadId: thread.id,
            userId: thread.createdByUserId,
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
      userId: thread.createdByUserId,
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

  const [room, thread] = await Promise.all([
    getRoomRecord(params.roomId),
    getRoomThreadInRoom(params.roomId, params.threadId),
  ]);
  if (!room) return Response.json({ error: "群聊不存在" }, { status: 404 });
  if (!thread) return Response.json({ error: "二级会话不存在" }, { status: 404 });
  if (thread.createdByUserId !== params.user.id) {
    return Response.json({ error: "仅该二级会话的发起人可查看和操作" }, { status: 403 });
  }

  const isTeam = thread.kind === "team";
  const targetMember = isTeam
    ? KOVA_CAPTAIN_MEMBER
    : (room.members.find((m) => m.id === thread.agentMemberId) ?? pickDefaultRoomAgent(room));
  const profile = isTeam
    ? {
        member: KOVA_CAPTAIN_MEMBER,
        runtimeId: null,
        isLocalRuntime: false,
        agentRole: KOVA_CAPTAIN_MEMBER.role,
        initialModelLabel: "正在唤醒云端 Harness 沙箱…",
      }
    : await resolveAgentExecutionProfile(targetMember, thread.runtimeId, {
        actorUserId: params.user.id,
        workspaceId: room.workspaceId,
      });

  await assertAttachableWorkspaceFiles({
    workspaceId: room.workspaceId,
    userId: params.user.id,
    fileIds: attachmentFileIds,
    roomId: room.id,
  });

  const runId = randomUUID();
  const startedAt = new Date().toISOString();
  const acquired = await acquireAgentRunLock(thread.scopeKey, runId, {
    scopeKey: thread.scopeKey,
    scopeType: "room_thread",
    targetId: thread.id,
    ownerUserId: thread.createdByUserId,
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
    userId: params.user.id,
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
    ...(isTeam ? { teamPhase: "reviewing" as const, captainWakePending: false } : {}),
    statusSummary: isTeam ? "Kova 队长正在响应指令…" : "继续处理中…",
    error: null,
    finishedAt: null,
    startedAt: new Date(),
  });

  await publishWorkbenchEvent({
    type: "room_thread_message_added",
    roomId: room.id,
    threadId: thread.id,
    userId: thread.createdByUserId,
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
      const baseConnectors =
        params.enabledConnectorIds ?? getDefaultConnectorIdsForSurface("room_thread");
      const effectiveConnectors = isTeam
        ? Array.from(new Set([...baseConnectors, TEAM_CAPTAIN_CONNECTOR_ID]))
        : baseConnectors.filter((id) => id !== TEAM_CAPTAIN_CONNECTOR_ID);

      let promptTurnContent = `[${params.user.name}]: ${content || "请查看并分析我随消息上传的附件。"}`;
      if (isTeam) {
        const boardTasks = await listRoomTeamTasksByThread(thread.id);
        const digest = formatTeamBoardDigestForCaptain(boardTasks);
        promptTurnContent = `${digest}\n\n[用户最新指令 — ${params.user.name}]: ${content || "请查看并分析我随消息上传的附件。"}`;
      }

      const threadResolvedDir = thread.workingDirectory
        ? { workingDirectory: thread.workingDirectory }
        : await resolveTargetExecutionWorkingDirectory({
            workspaceId: room.workspaceId,
            userId: params.user.id,
            surface: "room_thread",
            scopeId: thread.id,
            roomId: room.id,
            runtimeId: profile.runtimeId,
          });

      const compiled = compileRoomThreadContext({
        roomId: room.id,
        roomName: room.name,
        roomDescription: room.description,
        roomAnnouncement: room.announcement,
        threadId: thread.id,
        threadTitle: thread.title,
        isFirstTurn: false,
        isTeamCaptain: isTeam,
        teamRoster: isTeam ? thread.teamMembers : undefined,
        agentName: profile.member.name,
        agentHandle: profile.member.handle,
        agentRole: profile.agentRole,
        customSystemPrompt: profile.customSystemPrompt,
        isLocalRuntime: profile.isLocalRuntime,
        localMachineName: profile.localMachineName,
        workingDirectory: threadResolvedDir.workingDirectory,
        userContent: promptTurnContent,
        attachments: attachments.length > 0 ? attachments : undefined,
        enabledConnectorIds: effectiveConnectors,
      });

      const result = await runAgent(
        {
          tenant: { workspaceId: room.workspaceId, userId: params.user.id },
          surface: "room_thread",
          scopeKey: thread.scopeKey,
          scopeId: thread.id,
          roomId: room.id,
          workingDirectory: threadResolvedDir.workingDirectory,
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
          modelOverride:
            profile.isLocalRuntime && !params.modelOverride?.runtimeId
              ? null
              : params.modelOverride,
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
              ownerUserId: thread.createdByUserId,
              agentName: event.agentName,
              agentHandle: event.agentHandle,
              modelLabel: event.modelLabel,
              startedAt,
            });
            void publishWorkbenchEvent({
              type: "room_thread_stream_start",
              roomId: room.id,
              threadId: thread.id,
              userId: thread.createdByUserId,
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
        userId: thread.createdByUserId,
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
 * Sends a direct follow-up message from a human user to a specific Worker subtask inside an Agent Team.
 */
export async function createTeamTaskMessageStreamResponse(params: {
  roomId: string;
  threadId: string;
  taskId: string;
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

  const [room, rawThread, task] = await Promise.all([
    getRoomRecord(params.roomId),
    getRawRoomThreadRow(params.threadId),
    getRoomTeamTaskRecord(params.taskId),
  ]);
  if (!room) return Response.json({ error: "群聊不存在" }, { status: 404 });
  if (!rawThread || rawThread.roomId !== room.id || rawThread.kind !== "team") {
    return Response.json({ error: "协作会话不存在" }, { status: 404 });
  }
  if (rawThread.createdByUserId !== params.user.id) {
    return Response.json({ error: "仅该二级会话的发起人可查看和操作" }, { status: 403 });
  }
  if (!task || task.threadId !== rawThread.id) {
    return Response.json({ error: "子任务不存在" }, { status: 404 });
  }

  const roomMember = room.members.find(
    (m) =>
      m.id === task.assigneeMemberId || m.handle.toLowerCase() === task.assigneeHandle.toLowerCase()
  ) ?? {
    id: task.assigneeMemberId,
    handle: task.assigneeHandle,
    name: task.assigneeName,
    kind: "agent" as const,
    avatarText: task.avatarText || task.assigneeName.slice(0, 2),
    avatarTone: task.avatarTone ?? "blue",
    agentSource: task.assigneeSource ?? "default",
    runtimeId: task.runtimeId,
    brandHint: task.brandHint,
  };
  const profile = await resolveAgentExecutionProfile(roomMember, task.runtimeId ?? null, {
    actorUserId: params.user.id,
    workspaceId: room.workspaceId,
  });

  await assertAttachableWorkspaceFiles({
    workspaceId: room.workspaceId,
    userId: params.user.id,
    fileIds: attachmentFileIds,
    roomId: room.id,
  });

  const runId = randomUUID();
  const startedAt = new Date().toISOString();
  const acquired = await acquireAgentRunLock(task.scopeKey, runId, {
    scopeKey: task.scopeKey,
    scopeType: "room_team_task",
    targetId: task.id,
    ownerUserId: rawThread.createdByUserId,
    agentName: profile.member.name,
    agentHandle: profile.member.handle,
    modelLabel: profile.initialModelLabel,
    startedAt,
  });
  if (!acquired) {
    return Response.json(
      { error: "该队员当前正在执行中，请稍候或先中止该子任务" },
      { status: 409 }
    );
  }

  const messageId = `rtm-${randomUUID().slice(0, 8)}`;
  const attachments = await resolveAndBindMessageAttachments({
    workspaceId: room.workspaceId,
    userId: params.user.id,
    fileIds: attachmentFileIds,
    roomId: room.id,
    messageId,
  });

  const userMsg = await appendRoomThreadMessage(rawThread.id, {
    id: messageId,
    teamTaskId: task.id,
    messageKind: "chat",
    senderId: params.user.id,
    senderName: params.user.name,
    senderHandle: params.user.handle,
    senderKind: "human",
    content,
    attachments: attachments.length > 0 ? attachments : undefined,
  });

  const runningTask = await updateRoomTeamTaskRecord(task.id, {
    status: "running",
    statusSummary: "正在回复追问…",
    error: null,
    finishedAt: null,
  });
  const runningThread = await updateRoomThreadRecord(rawThread.id, {
    status: "running",
    teamPhase: "executing",
    statusSummary: `T${task.seq} ${task.assigneeName} 正在处理追问…`,
    finishedAt: null,
  });

  await publishWorkbenchEvent({
    type: "room_thread_message_added",
    roomId: room.id,
    threadId: rawThread.id,
    userId: rawThread.createdByUserId,
    message: userMsg,
  });
  if (runningTask) {
    await publishWorkbenchEvent({
      type: "room_team_task_updated",
      roomId: room.id,
      threadId: rawThread.id,
      userId: rawThread.createdByUserId,
      task: runningTask,
    });
  }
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
      const workerConnectors = (
        params.enabledConnectorIds ?? getDefaultConnectorIdsForSurface("room_team_task")
      ).filter((id) => id !== TEAM_CAPTAIN_CONNECTOR_ID);

      const workerDir = await resolveTargetExecutionWorkingDirectory({
        workspaceId: room.workspaceId,
        userId: params.user.id,
        surface: "room_team_task",
        scopeId: task.id,
        roomId: room.id,
        runtimeId: profile.runtimeId,
      });

      const compiled = compileRoomTeamTaskContext({
        roomId: room.id,
        roomName: room.name,
        roomDescription: room.description,
        roomAnnouncement: room.announcement,
        threadId: rawThread.id,
        threadTitle: rawThread.title,
        taskId: task.id,
        taskSeq: task.seq,
        taskTitle: task.title,
        taskBrief: task.brief,
        isFirstTurn: false,
        agentName: profile.member.name,
        agentHandle: profile.member.handle,
        agentRole: profile.agentRole,
        customSystemPrompt: profile.customSystemPrompt,
        isLocalRuntime: profile.isLocalRuntime,
        localMachineName: profile.localMachineName,
        workingDirectory: workerDir.workingDirectory,
        originalUserGoal: rawThread.originalGoal || rawThread.title,
        userContent: `[${params.user.name} 追问]: ${content || "请查看随消息上传的附件。"}`,
        attachments: attachments.length > 0 ? attachments : undefined,
        enabledConnectorIds: workerConnectors,
      });

      const result = await runAgent(
        {
          tenant: { workspaceId: room.workspaceId, userId: params.user.id },
          surface: "room_team_task",
          scopeKey: task.scopeKey,
          scopeId: task.id,
          roomId: room.id,
          workingDirectory: workerDir.workingDirectory,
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
          enabledConnectorIds: workerConnectors,
          signal: params.signal,
        },
        (event) => {
          if (event.type === "agent_start") {
            send("agent_start", {
              agentName: event.agentName,
              agentHandle: event.agentHandle,
              modelLabel: event.modelLabel,
            });
            void updateAgentRunSnapshot(task.scopeKey, {
              scopeKey: task.scopeKey,
              scopeType: "room_team_task",
              targetId: task.id,
              ownerUserId: rawThread.createdByUserId,
              agentName: event.agentName,
              agentHandle: event.agentHandle,
              modelLabel: event.modelLabel,
              startedAt,
            });
            void publishWorkbenchEvent({
              type: "room_team_task_stream_start",
              roomId: room.id,
              threadId: rawThread.id,
              taskId: task.id,
              userId: rawThread.createdByUserId,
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
      const errMsg = error instanceof Error ? error.message : "调用队员执行失败";
      send("error", { message: errMsg });
      const failed = await updateRoomTeamTaskRecord(task.id, {
        status: "failed",
        error: errMsg,
        statusSummary: errMsg,
        finishedAt: new Date(),
      });
      if (failed) {
        await publishWorkbenchEvent({
          type: "room_team_task_updated",
          roomId: room.id,
          threadId: rawThread.id,
          userId: rawThread.createdByUserId,
          task: failed,
        });
      }
      await publishWorkbenchEvent({
        type: "room_team_task_stream_end",
        roomId: room.id,
        threadId: rawThread.id,
        taskId: task.id,
        userId: rawThread.createdByUserId,
        error: errMsg,
      });
    } finally {
      if (!handedOff) {
        await releaseAgentRunLock(task.scopeKey, runId);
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
    if (existing) {
      if (existing.createdByUserId === params.user.id) {
        return existing;
      }
      if (msg.messageType === "thread_card") {
        throw new AuthError("仅该二级会话的发起人可查看和操作", 403);
      }
      // For a publicly shared `thread_summary`, fall through to open a fresh private thread
      // owned by the current user seeded only with the public summary.
    }
  }

  const matchedAgent =
    (msg.senderKind === "agent"
      ? room.members.find((m) => m.id === msg.senderId || m.handle === msg.senderHandle)
      : undefined) ?? pickDefaultRoomAgent(room);

  const triggerId = msg.replyTo?.id ?? msg.id;
  const triggerMsg =
    triggerId !== msg.id ? await getRoomMessageFullRecord(room.id, triggerId) : null;

  const titleSource = triggerMsg?.content || msg.content;
  const promotedThreadId = `rth-${randomUUID().slice(0, 8)}`;
  const promotedDir = await resolveTargetExecutionWorkingDirectory({
    workspaceId: room.workspaceId,
    userId: params.user.id,
    surface: "room_thread",
    scopeId: promotedThreadId,
    roomId: room.id,
    runtimeId: matchedAgent.runtimeId ?? null,
  });
  const thread = await createRoomThreadRecord({
    id: promotedThreadId,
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
    workingDirectory: promotedDir.workingDirectory,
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
      userId: thread.createdByUserId,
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
    userId: thread.createdByUserId,
    message: seededMsg,
  });

  return thread;
}

export async function previewRoomThreadShare(params: {
  roomId: string;
  threadId: string;
  userId: string;
}): Promise<{ summary: string }> {
  const [room, thread] = await Promise.all([
    getRoomRecord(params.roomId),
    getRoomThreadInRoom(params.roomId, params.threadId),
  ]);
  if (!room) throw new Error("群聊不存在");
  if (!thread) throw new Error("二级会话不存在");
  requireRoomThreadOwner(thread, params.userId);

  const [messages, trigger, teamTasks] = await Promise.all([
    listRoomThreadMessages(thread.id),
    getRoomMessageRecord(room.id, thread.triggerMessageId),
    thread.kind === "team" ? listRoomTeamTasksByThread(thread.id) : Promise.resolve([]),
  ]);

  const summaryMessages =
    thread.kind === "team"
      ? [
          ...teamTasks
            .filter((t) => t.resultSummary)
            .map((t) => ({
              senderName: `${t.assigneeName} (T${t.seq} ${t.title})`,
              senderKind: "agent",
              content: t.resultSummary ?? "",
            })),
          ...messages
            .filter((m) => !m.teamTaskId)
            .map((m) => ({
              senderName: m.senderName,
              senderKind: m.senderKind,
              content: m.content,
            })),
        ]
      : messages.map((m) => ({
          senderName: m.senderName,
          senderKind: m.senderKind,
          content: m.content,
        }));

  const summary = await summarizeThreadForRoomShare({
    workspaceId: room.workspaceId,
    roomName: room.name,
    threadTitle: thread.title,
    agentName: thread.kind === "team" ? "Kova Agent Team" : thread.agentName,
    triggerContent: trigger?.content ?? thread.title,
    messages: summaryMessages,
  });

  return { summary };
}

export async function publishRoomThreadShare(params: {
  roomId: string;
  threadId: string;
  userId: string;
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
  requireRoomThreadOwner(thread, params.userId);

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

export async function softDeleteRoomThread(params: {
  roomId: string;
  threadId: string;
  userId: string;
}): Promise<{ deleted: boolean }> {
  const thread = await getRoomThreadInRoom(params.roomId, params.threadId);
  if (!thread) {
    return { deleted: false };
  }
  requireRoomThreadOwner(thread, params.userId);

  if (thread.kind === "team") {
    await abortEntireTeamThread(thread.id).catch(() => {});
  } else {
    const activeRun = await findActiveRunForScope("room_thread", thread.id);
    if (activeRun) {
      await finishAgentRun(activeRun.id, { status: "cancelled", error: "二级会话已被删除" });
      await publishDaemonEvent(activeRun.machineId, {
        type: "run_abort",
        runId: activeRun.id,
        scopeKey: thread.scopeKey,
      }).catch(() => {});
    }
    await publishAbortSignal(thread.scopeKey).catch(() => {});
    await releaseAgentRunLock(thread.scopeKey).catch(() => {});
  }

  const res = await softDeleteRoomThreadRecord(thread.id);
  if (res.deleted) {
    await publishWorkbenchEvent({
      type: "room_thread_deleted",
      roomId: thread.roomId,
      threadId: thread.id,
    });
  }
  return { deleted: res.deleted };
}
