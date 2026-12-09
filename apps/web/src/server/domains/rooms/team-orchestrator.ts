import { randomUUID } from "node:crypto";
import { runAgent } from "@/server/agent";
import { resolveTargetExecutionWorkingDirectory } from "@/server/agent/working-directory";
import { sandboxRoomWorkDir } from "@kova/storage";
import {
  summarizeTeamTaskDeliverable,
  extractQuickThreadTitle,
} from "@/server/domains/providers/decision";
import {
  resolveAgentExecutionProfile,
  type ResolvedRoomAgentProfile,
} from "@/server/domains/rooms/agent-profile";
import { appendRoomMessage, getRoomRecord } from "@/server/domains/rooms/repo";
import {
  appendRoomThreadMessage,
  createRoomTeamTaskRecords,
  createRoomThreadRecord,
  getRawRoomThreadRow,
  getRoomTeamTaskRecord,
  getRoomThreadRecord,
  listRoomTeamTasksByThread,
  listRoomThreadMessages,
  updateRoomTeamTaskRecord,
  updateRoomThreadRecord,
} from "@/server/domains/rooms/threads-repo";
import { findActiveRunForScope, finishAgentRun } from "@/server/domains/runtimes";
import {
  acquireAgentRunLock,
  isAgentRunLockActive,
  publishAbortSignal,
  publishDaemonEvent,
  publishWorkbenchEvent,
  releaseAgentRunLock,
  updateAgentRunSnapshot,
  withTeamReconcileLock,
} from "@/server/infra/realtime";
import {
  compileRoomTeamTaskContext,
  compileRoomThreadContext,
  type ContextMessageItem,
  type RoomTeamTaskDependencyDeliverable,
} from "@kova/context-engine";
import {
  getDefaultConnectorIdsForSurface,
  TEAM_CAPTAIN_CONNECTOR_ID,
  TEAM_LIMITS,
  type MessageAttachment,
  type TeamMemberSnapshot,
  type TeamPhase,
  type ThinkingLevel,
} from "@kova/protocol";
import type {
  ChatMessageItem,
  Room,
  RoomMember,
  RoomTeamTaskItem,
  RoomThreadItem,
} from "@/types/workbench";

export const KOVA_CAPTAIN_MEMBER: RoomMember = {
  id: "member-agent-kova",
  handle: "kova",
  name: "Kova",
  kind: "agent",
  role: "Agent Team 队长 · 云端协调与执行",
  avatarText: "Kv",
  avatarTone: "violet",
  agentSource: "default",
};

export interface TeamPlanTaskInput {
  key?: string;
  title: string;
  brief: string;
  assigneeHandle: string;
  dependsOn?: string[];
}

export class TeamOrchestrationError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "TeamOrchestrationError";
    this.statusCode = statusCode;
  }
}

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

function toMemberSnapshot(member: RoomMember, isCaptain = false): TeamMemberSnapshot {
  return {
    memberId: member.id,
    handle: member.handle,
    name: member.name,
    role: member.role,
    agentSource: member.agentSource,
    agentId: member.agentId,
    runtimeId: member.runtimeId,
    machineName: member.machineName,
    brandHint: member.brandHint,
    avatarText: member.avatarText,
    avatarTone: member.avatarTone,
    isCaptain,
  };
}

function buildTeamRoster(mentionedAgents: RoomMember[]): TeamMemberSnapshot[] {
  const roster: TeamMemberSnapshot[] = [];
  const seenHandles = new Set<string>();

  for (const agent of mentionedAgents) {
    const key = agent.handle.toLowerCase();
    if (seenHandles.has(key)) continue;
    seenHandles.add(key);
    const isKovaSelf = key === "kova" || key === "pi";
    roster.push(toMemberSnapshot(agent, isKovaSelf));
  }

  // Always include canonical Kova cloud worker in roster so Captain can delegate cloud heavy work to @kova
  if (!seenHandles.has("kova")) {
    roster.push(toMemberSnapshot(KOVA_CAPTAIN_MEMBER, true));
  }

  return roster;
}

function normalizeHandle(raw: string): string {
  return raw.trim().replace(/^@+/, "").toLowerCase();
}

function resolveRosterAssignee(
  rawHandle: string,
  roster: TeamMemberSnapshot[],
  room: Room | null
): TeamMemberSnapshot {
  const target = normalizeHandle(rawHandle);
  if (!target) {
    return roster[0] ?? toMemberSnapshot(KOVA_CAPTAIN_MEMBER, true);
  }

  const fromRoster = roster.find(
    (m) =>
      m.handle.toLowerCase() === target ||
      m.name.toLowerCase() === target ||
      m.memberId.toLowerCase() === target
  );
  if (fromRoster) return fromRoster;

  if (room) {
    const fromRoom = room.members.find(
      (m) =>
        m.kind === "agent" &&
        (m.handle.toLowerCase() === target ||
          m.name.toLowerCase() === target ||
          m.id.toLowerCase() === target)
    );
    if (fromRoom) {
      return toMemberSnapshot(fromRoom, fromRoom.handle.toLowerCase() === "kova");
    }
  }

  if (target === "kova" || target === "pi") {
    return toMemberSnapshot(KOVA_CAPTAIN_MEMBER, true);
  }

  throw new TeamOrchestrationError(
    `未在本次 Team 花名册或群成员中找到队员「${rawHandle}」。可用队员：${roster.map((m) => `@${m.handle}`).join("、")}`,
    400
  );
}

function resolveTaskRef(ref: string, tasks: RoomTeamTaskItem[]): RoomTeamTaskItem | undefined {
  const trimmed = ref.trim();
  if (!trimmed) return undefined;
  const byId = tasks.find((t) => t.id === trimmed);
  if (byId) return byId;
  const match = /^t?(\d+)$/i.exec(trimmed);
  if (match) {
    const seq = Number(match[1]);
    return tasks.find((t) => t.seq === seq);
  }
  return undefined;
}

/**
 * Validates that the combined existing + incoming task graph is a valid acyclic DAG.
 */
function assertAcyclicDag(nodes: Array<{ id: string; dependsOn: string[] }>): void {
  const adj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const node of nodes) {
    adj.set(node.id, []);
    inDegree.set(node.id, 0);
  }
  for (const node of nodes) {
    for (const depId of node.dependsOn) {
      if (!adj.has(depId)) continue;
      if (depId === node.id) {
        throw new TeamOrchestrationError(`任务 ${node.id} 不能依赖自身`, 400);
      }
      adj.get(depId)!.push(node.id);
      inDegree.set(node.id, (inDegree.get(node.id) ?? 0) + 1);
    }
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  let visited = 0;
  while (queue.length > 0) {
    const curr = queue.shift()!;
    visited += 1;
    for (const next of adj.get(curr) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }

  if (visited !== nodes.length) {
    throw new TeamOrchestrationError(
      "子任务依赖关系存在循环依赖（环路），请调整为无环 DAG 后重新提交",
      400
    );
  }
}

function buildCaptainConnectors(base?: string[] | null): string[] {
  const list =
    base && base.length > 0 ? [...base] : [...getDefaultConnectorIdsForSurface("room_thread")];
  if (!list.includes(TEAM_CAPTAIN_CONNECTOR_ID)) {
    list.push(TEAM_CAPTAIN_CONNECTOR_ID);
  }
  return list;
}

function buildWorkerConnectors(base?: string[] | null): string[] {
  const list =
    base && base.length > 0 ? [...base] : [...getDefaultConnectorIdsForSurface("room_team_task")];
  return list.filter((id) => id !== TEAM_CAPTAIN_CONNECTOR_ID);
}

function formatTeamBoardStatusSummary(tasks: RoomTeamTaskItem[]): string {
  if (tasks.length === 0) return "Kova 队长正在拆解分工…";
  const completed = tasks.filter((t) => t.status === "completed").length;
  const active = tasks.filter((t) => t.status === "queued" || t.status === "running").length;
  const failed = tasks.filter((t) => t.status === "failed").length;
  const cancelled = tasks.filter((t) => t.status === "cancelled").length;
  const effectiveTotal = Math.max(1, tasks.length - cancelled);

  if (active > 0) {
    return `并行协作中 · ${completed}/${effectiveTotal} 完成`;
  }
  if (failed > 0) {
    return `${failed} 项子任务异常 · ${completed}/${effectiveTotal} 完成`;
  }
  if (completed >= effectiveTotal) {
    return `子任务全部完成 (${completed}/${effectiveTotal})`;
  }
  return `协作进度 ${completed}/${effectiveTotal}`;
}

export function formatTeamBoardDigestForCaptain(tasks: RoomTeamTaskItem[]): string {
  if (tasks.length === 0) {
    return "当前任务板暂无子任务。";
  }
  const lines: string[] = ["[当前 Agent Team 任务板快照]"];
  for (const t of tasks) {
    const depStr =
      t.dependsOn.length > 0
        ? ` | 依赖: ${t.dependsOn
            .map((id) => {
              const found = tasks.find((item) => item.id === id);
              return found ? `T${found.seq}` : id;
            })
            .join(",")}`
        : "";
    lines.push(
      `- T${t.seq} (${t.id}) 「${t.title}」 | 负责人: ${t.assigneeName} (@${t.assigneeHandle}) | 状态: ${t.status} | 尝试次数: ${t.attempt}${depStr}`
    );
    if (t.status === "completed" && t.resultSummary) {
      lines.push(`  交付摘要：${t.resultSummary.replace(/\n+/g, " ").slice(0, 600)}`);
    }
    if (t.artifactPaths && t.artifactPaths.length > 0) {
      lines.push(`  产物路径：${t.artifactPaths.join(", ")}`);
    }
    if (t.status === "failed" && t.error) {
      lines.push(`  失败原因：${t.error}`);
    }
  }
  return lines.join("\n");
}

/**
 * Resolves a TeamMemberSnapshot into a full execution profile for `runAgent`.
 */
async function resolveSnapshotExecutionProfile(
  snapshot: TeamMemberSnapshot,
  room: Room | null,
  actorUserId?: string
): Promise<ResolvedRoomAgentProfile> {
  const matchingRoomMember = room?.members.find(
    (m) => m.id === snapshot.memberId || m.handle.toLowerCase() === snapshot.handle.toLowerCase()
  );
  const member: RoomMember = matchingRoomMember ?? {
    id: snapshot.memberId,
    handle: snapshot.handle,
    name: snapshot.name,
    kind: "agent",
    role: snapshot.role,
    avatarText: snapshot.avatarText,
    avatarTone: snapshot.avatarTone,
    agentSource: snapshot.agentSource ?? "default",
    agentId: snapshot.agentId,
    runtimeId: snapshot.runtimeId,
    machineName: snapshot.machineName,
    brandHint: snapshot.brandHint,
  };
  return resolveAgentExecutionProfile(member, member.runtimeId ?? null, {
    actorUserId,
    workspaceId: room?.workspaceId,
  });
}

/**
 * Dispatches a single Kova Captain turn on `thread.scopeKey`.
 */
export async function dispatchTeamCaptainTurn(params: {
  room: Room;
  thread: RoomThreadItem;
  userId: string;
  isFirstTurn: boolean;
  promptContent: string;
  roomBackgroundMessages?: ContextMessageItem[];
  attachments?: MessageAttachment[];
  modelOverride?: { providerId?: string; modelId?: string } | null;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[] | null;
  signal?: AbortSignal;
}): Promise<{ dispatched: boolean; busy?: boolean; error?: string }> {
  const { room, thread } = params;
  const runId = randomUUID();
  const startedAt = new Date().toISOString();

  const acquired = await acquireAgentRunLock(thread.scopeKey, runId, {
    scopeKey: thread.scopeKey,
    scopeType: "room_thread",
    targetId: thread.id,
    ownerUserId: thread.createdByUserId,
    agentName: KOVA_CAPTAIN_MEMBER.name,
    agentHandle: KOVA_CAPTAIN_MEMBER.handle,
    modelLabel: "正在唤醒云端 Harness 沙箱…",
    startedAt,
  });

  if (!acquired) {
    return { dispatched: false, busy: true };
  }

  let handedOff = false;
  try {
    const effectiveConnectors = buildCaptainConnectors(params.enabledConnectorIds);
    const captainDir = thread.workingDirectory || sandboxRoomWorkDir(room.id);
    const compiled = compileRoomThreadContext({
      roomId: room.id,
      roomName: room.name,
      roomDescription: room.description,
      roomAnnouncement: room.announcement,
      threadId: thread.id,
      threadTitle: thread.title,
      isFirstTurn: params.isFirstTurn,
      isTeamCaptain: true,
      teamRoster: thread.teamMembers ?? [toMemberSnapshot(KOVA_CAPTAIN_MEMBER, true)],
      agentName: KOVA_CAPTAIN_MEMBER.name,
      agentHandle: KOVA_CAPTAIN_MEMBER.handle,
      agentRole: KOVA_CAPTAIN_MEMBER.role,
      workingDirectory: captainDir,
      userContent: params.promptContent,
      roomBackgroundMessages: params.roomBackgroundMessages,
      attachments: params.attachments,
      enabledConnectorIds: effectiveConnectors,
    });

    await runAgent(
      {
        tenant: { workspaceId: room.workspaceId, userId: params.userId },
        surface: "room_thread",
        scopeKey: thread.scopeKey,
        scopeId: thread.id,
        roomId: room.id,
        workingDirectory: captainDir,
        triggerMessageId: thread.triggerMessageId,
        runtimeId: null,
        agentIdentity: {
          id: KOVA_CAPTAIN_MEMBER.id,
          name: KOVA_CAPTAIN_MEMBER.name,
          handle: KOVA_CAPTAIN_MEMBER.handle,
        },
        context: {
          systemPrompt: compiled.systemPrompt,
          prompt: compiled.prompt,
        },
        modelOverride: params.modelOverride ?? null,
        thinkingLevel: params.thinkingLevel,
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
            agentName: KOVA_CAPTAIN_MEMBER.name,
            agentHandle: KOVA_CAPTAIN_MEMBER.handle,
            modelLabel: event.modelLabel,
            startedAt,
          });
          void publishWorkbenchEvent({
            type: "room_thread_stream_start",
            roomId: room.id,
            threadId: thread.id,
            userId: thread.createdByUserId,
            agentName: KOVA_CAPTAIN_MEMBER.name,
            agentHandle: KOVA_CAPTAIN_MEMBER.handle,
            modelLabel: event.modelLabel,
          });
        }
      }
    );
    handedOff = true;
    return { dispatched: true };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : "唤醒 Kova 队长失败";
    const updated = await updateRoomThreadRecord(thread.id, {
      status: "failed",
      teamPhase: "failed",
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
    return { dispatched: false, error: errMsg };
  } finally {
    if (!handedOff) {
      await releaseAgentRunLock(thread.scopeKey, runId);
    }
  }
}

/**
 * Spawns a brand-new Agent Team secondary thread (`kind = "team"`) led by Kova Captain
 * for a multi-`@Agent` group chat dispatch.
 */
export async function spawnRoomTeamThreadAndDispatch(params: {
  room: Room;
  userId: string;
  sender: { id: string; name: string; handle: string };
  triggerMessage: ChatMessageItem;
  content: string;
  attachments: MessageAttachment[];
  mentionedAgents: RoomMember[];
  threadTitle: string;
  routingEngine: string;
  routingReason: string;
  roomBackgroundMessages: ContextMessageItem[];
  modelOverride?: { providerId?: string; modelId?: string } | null;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[] | null;
  signal?: AbortSignal;
}): Promise<{ thread: RoomThreadItem; cardMessage: ChatMessageItem }> {
  const { room, triggerMessage } = params;
  const teamRoster = buildTeamRoster(params.mentionedAgents);
  const title = params.threadTitle || extractQuickThreadTitle(params.content);

  const thread = await createRoomThreadRecord({
    roomId: room.id,
    workspaceId: room.workspaceId,
    kind: "team",
    title,
    originalGoal: params.content || "请查看并协作处理随消息上传的附件。",
    triggerMessageId: triggerMessage.id,
    createdByUserId: params.userId,
    createdByName: params.sender.name,
    agentMemberId: KOVA_CAPTAIN_MEMBER.id,
    agentName: KOVA_CAPTAIN_MEMBER.name,
    agentHandle: KOVA_CAPTAIN_MEMBER.handle,
    agentSource: "default",
    avatarText: KOVA_CAPTAIN_MEMBER.avatarText,
    avatarTone: KOVA_CAPTAIN_MEMBER.avatarTone,
    runtimeId: null,
    workingDirectory: sandboxRoomWorkDir(room.id),
    routingEngine: params.routingEngine,
    routingReason: params.routingReason,
    teamMembers: teamRoster,
    teamPhase: "planning",
    status: "running",
    statusSummary: "Kova 队长正在拆解分工…",
  });

  // Seed Captain timeline with the user's triggering request
  const initialThreadMsg = await appendRoomThreadMessage(thread.id, {
    teamTaskId: undefined,
    messageKind: "chat",
    senderId: params.sender.id,
    senderName: params.sender.name,
    senderHandle: params.sender.handle,
    senderKind: "human",
    content: params.content,
    attachments: params.attachments.length > 0 ? params.attachments : undefined,
  });

  // Post a single aggregated Team dispatch card in the main room quoting the trigger message
  const cardMessage = await appendRoomMessage(room.id, {
    senderId: KOVA_CAPTAIN_MEMBER.id,
    senderName: KOVA_CAPTAIN_MEMBER.name,
    senderHandle: KOVA_CAPTAIN_MEMBER.handle,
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

  const invitedList = params.mentionedAgents.map((m) => `@${m.handle}(${m.name})`).join("、");

  await dispatchTeamCaptainTurn({
    room,
    thread,
    userId: params.userId,
    isFirstTurn: true,
    promptContent: `[${params.sender.name} 在群聊中同时指派了 ${invitedList}]:\n${params.content || "请查看并协作处理随消息上传的附件。"}\n\n请立即分析需求并调用 kova_team_plan_and_dispatch 拆解并行子任务并派发首波执行。`,
    roomBackgroundMessages: params.roomBackgroundMessages,
    attachments: params.attachments.length > 0 ? params.attachments : undefined,
    modelOverride: params.modelOverride ?? null,
    thinkingLevel: params.thinkingLevel,
    enabledConnectorIds: params.enabledConnectorIds ?? null,
    signal: params.signal,
  });

  return { thread, cardMessage };
}

/**
 * Dispatches an individual Worker subtask on its own isolated `room-team-task:<taskId>` scope.
 */
async function dispatchTeamTaskExecution(params: {
  room: Room;
  thread: RoomThreadItem;
  originalGoal: string;
  task: RoomTeamTaskItem;
  allTasks: RoomTeamTaskItem[];
  extraFeedback?: string;
}): Promise<RoomTeamTaskItem> {
  const { room, thread, task, allTasks } = params;
  const nextAttempt = task.attempt + 1;
  const now = new Date();

  const queuedTask =
    (await updateRoomTeamTaskRecord(task.id, {
      status: "queued",
      attempt: nextAttempt,
      error: null,
      statusSummary: "已派发，正在唤醒执行节点…",
      startedAt: now,
      finishedAt: null,
    })) ?? task;

  await publishWorkbenchEvent({
    type: "room_team_task_updated",
    roomId: room.id,
    threadId: thread.id,
    userId: thread.createdByUserId,
    task: queuedTask,
  });

  const runId = randomUUID();
  const startedAt = now.toISOString();

  const snapshot: TeamMemberSnapshot = {
    memberId: queuedTask.assigneeMemberId,
    handle: queuedTask.assigneeHandle,
    name: queuedTask.assigneeName,
    agentSource: queuedTask.assigneeSource,
    brandHint: queuedTask.brandHint,
    avatarText: queuedTask.avatarText || queuedTask.assigneeName.slice(0, 2),
    avatarTone: queuedTask.avatarTone ?? "blue",
    runtimeId: queuedTask.runtimeId,
  };

  let profile: ResolvedRoomAgentProfile;
  try {
    profile = await resolveSnapshotExecutionProfile(snapshot, room, thread.createdByUserId);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "解析队员运行环境失败";
    return markTeamTaskFailedImmediate(queuedTask, errMsg, thread.createdByUserId);
  }

  const acquired = await acquireAgentRunLock(queuedTask.scopeKey, runId, {
    scopeKey: queuedTask.scopeKey,
    scopeType: "room_team_task",
    targetId: queuedTask.id,
    ownerUserId: thread.createdByUserId,
    agentName: profile.member.name,
    agentHandle: profile.member.handle,
    modelLabel: profile.initialModelLabel,
    startedAt,
  });

  if (!acquired) {
    return queuedTask;
  }

  let handedOff = false;
  try {
    const upstreamDeliverables: RoomTeamTaskDependencyDeliverable[] = queuedTask.dependsOn
      .map((depId) => allTasks.find((t) => t.id === depId))
      .filter((t): t is RoomTeamTaskItem => Boolean(t))
      .map((dep) => ({
        seq: dep.seq,
        title: dep.title,
        assigneeName: dep.assigneeName,
        assigneeHandle: dep.assigneeHandle,
        status: dep.status,
        resultSummary: dep.resultSummary ?? "（无文本摘要）",
        artifactPaths: dep.artifactPaths,
      }));

    const isFirstTurn = nextAttempt === 1;
    const handoffText = params.extraFeedback?.trim()
      ? `[Kova 队长返工/补充指令（第 ${nextAttempt} 次执行）]\n${params.extraFeedback.trim()}\n\n原任务说明：\n${queuedTask.brief}`
      : `[Kova 队长派发子任务 T${queuedTask.seq}：${queuedTask.title}]\n${queuedTask.brief}`;

    const handoffMsg = await appendRoomThreadMessage(thread.id, {
      teamTaskId: queuedTask.id,
      messageKind: "handoff",
      senderId: KOVA_CAPTAIN_MEMBER.id,
      senderName: KOVA_CAPTAIN_MEMBER.name,
      senderHandle: KOVA_CAPTAIN_MEMBER.handle,
      senderKind: "agent",
      content: handoffText,
    });
    await publishWorkbenchEvent({
      type: "room_thread_message_added",
      roomId: room.id,
      threadId: thread.id,
      userId: thread.createdByUserId,
      message: handoffMsg,
    });

    const workerConnectors = buildWorkerConnectors(null);
    const workerDir = await resolveTargetExecutionWorkingDirectory({
      workspaceId: room.workspaceId,
      userId: thread.createdByUserId,
      surface: "room_team_task",
      scopeId: queuedTask.id,
      roomId: room.id,
      runtimeId: profile.runtimeId,
    });
    const compiled = compileRoomTeamTaskContext({
      roomId: room.id,
      roomName: room.name,
      roomDescription: room.description,
      roomAnnouncement: room.announcement,
      threadId: thread.id,
      threadTitle: thread.title,
      taskId: queuedTask.id,
      taskSeq: queuedTask.seq,
      taskTitle: queuedTask.title,
      taskBrief: queuedTask.brief,
      isFirstTurn,
      agentName: profile.member.name,
      agentHandle: profile.member.handle,
      agentRole: profile.agentRole,
      customSystemPrompt: profile.customSystemPrompt,
      isLocalRuntime: profile.isLocalRuntime,
      localMachineName: profile.localMachineName,
      workingDirectory: workerDir.workingDirectory,
      originalUserGoal: params.originalGoal,
      upstreamDeliverables,
      userContent: isFirstTurn
        ? "请立即开始执行上述分配给你的子任务，并在完成后输出清晰完整的交付结论。"
        : handoffText,
      enabledConnectorIds: workerConnectors,
    });

    await runAgent(
      {
        tenant: { workspaceId: room.workspaceId, userId: thread.createdByUserId },
        surface: "room_team_task",
        scopeKey: queuedTask.scopeKey,
        scopeId: queuedTask.id,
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
        enabledConnectorIds: workerConnectors,
      },
      (event) => {
        if (event.type === "agent_start") {
          void updateAgentRunSnapshot(queuedTask.scopeKey, {
            scopeKey: queuedTask.scopeKey,
            scopeType: "room_team_task",
            targetId: queuedTask.id,
            ownerUserId: thread.createdByUserId,
            agentName: profile.member.name,
            agentHandle: profile.member.handle,
            modelLabel: event.modelLabel,
            startedAt,
          });
          void updateRoomTeamTaskRecord(queuedTask.id, {
            status: "running",
            statusSummary: "正在执行中…",
          }).then((runningTask) => {
            if (runningTask) {
              void publishWorkbenchEvent({
                type: "room_team_task_updated",
                roomId: room.id,
                threadId: thread.id,
                userId: thread.createdByUserId,
                task: runningTask,
              });
            }
          });
          void publishWorkbenchEvent({
            type: "room_team_task_stream_start",
            roomId: room.id,
            threadId: thread.id,
            taskId: queuedTask.id,
            userId: thread.createdByUserId,
            agentName: profile.member.name,
            agentHandle: profile.member.handle,
            modelLabel: event.modelLabel,
          });
        }
      }
    );

    handedOff = true;
    const runningNow = await updateRoomTeamTaskRecord(queuedTask.id, {
      status: "running",
      statusSummary: "正在执行中…",
    });
    if (runningNow) {
      await publishWorkbenchEvent({
        type: "room_team_task_updated",
        roomId: room.id,
        threadId: thread.id,
        userId: thread.createdByUserId,
        task: runningNow,
      });
      return runningNow;
    }
    return queuedTask;
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : "派发队员执行失败";
    return markTeamTaskFailedImmediate(queuedTask, errMsg, thread.createdByUserId);
  } finally {
    if (!handedOff) {
      await releaseAgentRunLock(queuedTask.scopeKey, runId);
    }
  }
}

async function markTeamTaskFailedImmediate(
  task: RoomTeamTaskItem,
  errMsg: string,
  ownerUserId?: string
): Promise<RoomTeamTaskItem> {
  const failed =
    (await updateRoomTeamTaskRecord(task.id, {
      status: "failed",
      error: errMsg,
      statusSummary: errMsg,
      finishedAt: new Date(),
    })) ?? task;
  await publishWorkbenchEvent({
    type: "room_team_task_updated",
    roomId: task.roomId,
    threadId: task.threadId,
    userId: ownerUserId,
    task: failed,
  });
  await publishWorkbenchEvent({
    type: "room_team_task_stream_end",
    roomId: task.roomId,
    threadId: task.threadId,
    taskId: task.id,
    userId: ownerUserId,
    error: errMsg,
  });
  return failed;
}

/**
 * Captain MCP Tool Backend: `kova_team_plan_and_dispatch` & `kova_team_add_tasks`.
 * Validates DAG, persists subtasks, immediately dispatches ready wave-1 tasks in parallel,
 * and returns live board status to Captain.
 */
export async function addAndDispatchTeamTasksFromCaptain(params: {
  workspaceId: string;
  threadId: string;
  summary?: string;
  tasks: TeamPlanTaskInput[];
  isInitialPlan: boolean;
}): Promise<{
  threadId: string;
  created: RoomTeamTaskItem[];
  dispatchedIds: string[];
  failedImmediateIds: string[];
  totalTaskCount: number;
}> {
  const rawThread = await getRawRoomThreadRow(params.threadId);
  if (!rawThread || rawThread.workspaceId !== params.workspaceId) {
    throw new TeamOrchestrationError("协作会话不存在或无权访问", 404);
  }
  if (rawThread.kind !== "team") {
    throw new TeamOrchestrationError("当前会话不是 Agent Team 模式", 400);
  }
  if (!Array.isArray(params.tasks) || params.tasks.length === 0) {
    throw new TeamOrchestrationError("至少需要提供 1 个子任务", 400);
  }

  const room = await getRoomRecord(rawThread.roomId);
  if (!room) {
    throw new TeamOrchestrationError("所属群聊不存在", 404);
  }

  const existingTasks = await listRoomTeamTasksByThread(rawThread.id);
  if (existingTasks.length + params.tasks.length > TEAM_LIMITS.MAX_TASKS_PER_TEAM) {
    throw new TeamOrchestrationError(
      `单个 Agent Team 最多拆解 ${TEAM_LIMITS.MAX_TASKS_PER_TEAM} 个子任务（当前已有 ${existingTasks.length} 个，本次尝试新增 ${params.tasks.length} 个）`,
      400
    );
  }

  const roster = rawThread.teamMembers ?? [toMemberSnapshot(KOVA_CAPTAIN_MEMBER, true)];
  const startSeq = existingTasks.reduce((max, t) => Math.max(max, t.seq), 0) + 1;

  // Pre-allocate deterministic IDs so intra-batch `dependsOn` keys resolve cleanly
  const batchDrafts = params.tasks.map((spec, idx) => {
    const seq = startSeq + idx;
    const id = `rtt-${randomUUID().slice(0, 8)}`;
    const assignee = resolveRosterAssignee(spec.assigneeHandle, roster, room);
    return {
      id,
      seq,
      key: spec.key?.trim() || `T${seq}`,
      title: spec.title?.trim() || `子任务 T${seq}`,
      brief: spec.brief?.trim() || spec.title?.trim() || `完成子任务 T${seq}`,
      rawDependsOn: Array.isArray(spec.dependsOn) ? spec.dependsOn : [],
      assignee,
    };
  });

  const batchKeyToId = new Map<string, string>();
  for (const d of batchDrafts) {
    batchKeyToId.set(d.id.toLowerCase(), d.id);
    batchKeyToId.set(d.key.toLowerCase(), d.id);
    batchKeyToId.set(`t${d.seq}`, d.id);
    batchKeyToId.set(String(d.seq), d.id);
  }

  const resolvedRecords = batchDrafts.map((d) => {
    const resolvedDeps = new Set<string>();
    for (const rawRef of d.rawDependsOn) {
      if (typeof rawRef !== "string" || !rawRef.trim()) continue;
      const lower = rawRef.trim().toLowerCase();
      const fromBatch = batchKeyToId.get(lower);
      if (fromBatch) {
        resolvedDeps.add(fromBatch);
        continue;
      }
      const fromExisting = resolveTaskRef(rawRef, existingTasks);
      if (fromExisting) {
        resolvedDeps.add(fromExisting.id);
        continue;
      }
      throw new TeamOrchestrationError(
        `子任务「${d.title}」的依赖项「${rawRef}」不存在，请使用有效的任务 key/T序号/ID`,
        400
      );
    }

    return {
      id: d.id,
      threadId: rawThread.id,
      roomId: room.id,
      workspaceId: room.workspaceId,
      seq: d.seq,
      title: d.title,
      brief: d.brief,
      dependsOn: Array.from(resolvedDeps),
      assigneeMemberId: d.assignee.memberId,
      assigneeName: d.assignee.name,
      assigneeHandle: d.assignee.handle,
      assigneeSource: d.assignee.agentSource,
      brandHint: d.assignee.brandHint,
      avatarText: d.assignee.avatarText,
      avatarTone: d.assignee.avatarTone,
      runtimeId: d.assignee.runtimeId ?? null,
      status: "pending" as const,
      statusSummary: resolvedDeps.size > 0 ? "等待前置任务完成…" : "准备派发…",
    };
  });

  // Verify the entire task graph is a valid acyclic DAG
  assertAcyclicDag([
    ...existingTasks.map((t) => ({ id: t.id, dependsOn: t.dependsOn })),
    ...resolvedRecords.map((t) => ({ id: t.id, dependsOn: t.dependsOn })),
  ]);

  const created = await createRoomTeamTaskRecords(resolvedRecords);
  for (const task of created) {
    await publishWorkbenchEvent({
      type: "room_team_task_created",
      roomId: room.id,
      threadId: rawThread.id,
      userId: rawThread.createdByUserId,
      task,
    });
  }

  const allTasks = [...existingTasks, ...created];
  const completedIds = new Set(allTasks.filter((t) => t.status === "completed").map((t) => t.id));
  const readyTasks = created.filter((t) => t.dependsOn.every((depId) => completedIds.has(depId)));

  const threadItem = (await getRoomThreadRecord(rawThread.id))!;
  const originalGoal = rawThread.originalGoal || threadItem.title;

  const dispatchResults = await Promise.all(
    readyTasks.map((task) =>
      dispatchTeamTaskExecution({
        room,
        thread: threadItem,
        originalGoal,
        task,
        allTasks,
      })
    )
  );

  const dispatchedIds = dispatchResults
    .filter((t) => t.status === "queued" || t.status === "running")
    .map((t) => t.id);
  const failedImmediateIds = dispatchResults.filter((t) => t.status === "failed").map((t) => t.id);

  const latestTasks = await listRoomTeamTasksByThread(rawThread.id);
  const updatedThread = await updateRoomThreadRecord(rawThread.id, {
    status: "running",
    teamPhase: "executing",
    statusSummary: params.summary?.trim() || formatTeamBoardStatusSummary(latestTasks),
    error: null,
    finishedAt: null,
  });
  if (updatedThread) {
    await publishWorkbenchEvent({
      type: "room_thread_updated",
      roomId: room.id,
      thread: updatedThread,
    });
  }

  // If any wave-1 dispatch failed immediately (e.g. local CLI offline), schedule reconciliation
  // so Captain is notified once its planning turn wraps up (via captainWakePending if still running).
  if (failedImmediateIds.length > 0) {
    void reconcileTeamThread(rawThread.id, {
      kind: "task_failed",
      taskId: failedImmediateIds[0],
      reason: "部分子任务即时派发失败（可能对应运行节点离线）",
    }).catch(() => {});
  }

  return {
    threadId: rawThread.id,
    created,
    dispatchedIds,
    failedImmediateIds,
    totalTaskCount: latestTasks.length,
  };
}

/**
 * Retries a failed/blocked/completed subtask (invoked either by Captain tool or manually by user).
 */
export async function retryTeamTask(params: {
  workspaceId: string;
  threadId: string;
  taskRef: string;
  feedback?: string;
  reassignHandle?: string;
  byUser?: boolean;
}): Promise<RoomTeamTaskItem> {
  const rawThread = await getRawRoomThreadRow(params.threadId);
  if (!rawThread || rawThread.workspaceId !== params.workspaceId) {
    throw new TeamOrchestrationError("协作会话不存在或无权访问", 404);
  }
  const room = await getRoomRecord(rawThread.roomId);
  if (!room) {
    throw new TeamOrchestrationError("所属群聊不存在", 404);
  }

  const allTasks = await listRoomTeamTasksByThread(rawThread.id);
  const target = resolveTaskRef(params.taskRef, allTasks);
  if (!target) {
    throw new TeamOrchestrationError(`未找到子任务「${params.taskRef}」`, 404);
  }
  if (target.status === "running" || target.status === "queued") {
    throw new TeamOrchestrationError(`子任务 T${target.seq} 正在执行中，请勿重复重试`, 409);
  }
  if (!params.byUser && target.attempt >= TEAM_LIMITS.MAX_RETRIES_PER_TASK + 1) {
    throw new TeamOrchestrationError(
      `子任务 T${target.seq} 已达到自动重试上限（${TEAM_LIMITS.MAX_RETRIES_PER_TASK} 次返工），请向用户说明卡点，由用户在队长总控下达新指令后再由你重新规划或补充子任务`,
      400
    );
  }

  let effectiveTask = target;
  if (params.reassignHandle?.trim()) {
    const roster = rawThread.teamMembers ?? [toMemberSnapshot(KOVA_CAPTAIN_MEMBER, true)];
    const newAssignee = resolveRosterAssignee(params.reassignHandle, roster, room);
    const updatedAssignee = await updateRoomTeamTaskRecord(target.id, {
      assigneeMemberId: newAssignee.memberId,
      assigneeName: newAssignee.name,
      assigneeHandle: newAssignee.handle,
      assigneeSource: newAssignee.agentSource ?? null,
      brandHint: newAssignee.brandHint ?? null,
      avatarText: newAssignee.avatarText,
      avatarTone: newAssignee.avatarTone,
      runtimeId: newAssignee.runtimeId ?? null,
    });
    if (updatedAssignee) {
      effectiveTask = updatedAssignee;
    }
  }

  // Unblock downstream tasks that were blocked only because this task failed
  for (const downstream of allTasks) {
    if (downstream.status === "blocked" && downstream.dependsOn.includes(effectiveTask.id)) {
      const resetDownstream = await updateRoomTeamTaskRecord(downstream.id, {
        status: "pending",
        statusSummary: "等待前置任务完成…",
        error: null,
      });
      if (resetDownstream) {
        await publishWorkbenchEvent({
          type: "room_team_task_updated",
          roomId: room.id,
          threadId: rawThread.id,
          userId: rawThread.createdByUserId,
          task: resetDownstream,
        });
      }
    }
  }

  const threadItem = (await getRoomThreadRecord(rawThread.id))!;
  const updatedThread = await updateRoomThreadRecord(rawThread.id, {
    status: "running",
    teamPhase: "executing",
    error: null,
    finishedAt: null,
    statusSummary: `正在重新执行 T${effectiveTask.seq}「${effectiveTask.title}」…`,
  });
  if (updatedThread) {
    await publishWorkbenchEvent({
      type: "room_thread_updated",
      roomId: room.id,
      thread: updatedThread,
    });
  }

  const dispatched = await dispatchTeamTaskExecution({
    room,
    thread: updatedThread ?? threadItem,
    originalGoal: rawThread.originalGoal || threadItem.title,
    task: effectiveTask,
    allTasks,
    extraFeedback: params.feedback,
  });

  if (dispatched.status === "failed") {
    void reconcileTeamThread(rawThread.id, {
      kind: "task_failed",
      taskId: dispatched.id,
      reason: dispatched.error || "重试派发失败",
    }).catch(() => {});
  }

  return dispatched;
}

/**
 * Cancels a single subtask (aborts active run if running) and triggers Team reconciliation.
 */
export async function cancelTeamTask(params: {
  workspaceId: string;
  threadId: string;
  taskRef: string;
  reason?: string;
}): Promise<RoomTeamTaskItem> {
  const rawThread = await getRawRoomThreadRow(params.threadId);
  if (!rawThread || rawThread.workspaceId !== params.workspaceId) {
    throw new TeamOrchestrationError("协作会话不存在或无权访问", 404);
  }
  const allTasks = await listRoomTeamTasksByThread(rawThread.id);
  const target = resolveTaskRef(params.taskRef, allTasks);
  if (!target) {
    throw new TeamOrchestrationError(`未找到子任务「${params.taskRef}」`, 404);
  }

  const activeRun = await findActiveRunForScope("room_team_task", target.id);
  if (activeRun) {
    await finishAgentRun(activeRun.id, { status: "cancelled", error: params.reason || "已取消" });
    await publishDaemonEvent(activeRun.machineId, {
      type: "run_abort",
      runId: activeRun.id,
      scopeKey: target.scopeKey,
    }).catch(() => {});
  }
  await publishAbortSignal(target.scopeKey).catch(() => {});
  await releaseAgentRunLock(target.scopeKey);

  const cancelled =
    (await updateRoomTeamTaskRecord(target.id, {
      status: "cancelled",
      statusSummary: params.reason?.trim() || "已取消",
      error: null,
      finishedAt: new Date(),
    })) ?? target;

  await publishWorkbenchEvent({
    type: "room_team_task_updated",
    roomId: rawThread.roomId,
    threadId: rawThread.id,
    userId: rawThread.createdByUserId,
    task: cancelled,
  });
  await publishWorkbenchEvent({
    type: "room_team_task_stream_end",
    roomId: rawThread.roomId,
    threadId: rawThread.id,
    taskId: cancelled.id,
    userId: rawThread.createdByUserId,
  });

  void reconcileTeamThread(rawThread.id, {
    kind: "task_cancelled",
    taskId: cancelled.id,
  }).catch(() => {});

  return cancelled;
}

/**
 * Cascade-aborts the Captain run and every queued/running Worker task in an Agent Team.
 */
export async function abortEntireTeamThread(threadId: string): Promise<void> {
  const rawThread = await getRawRoomThreadRow(threadId);
  if (!rawThread) return;

  const tasks = await listRoomTeamTasksByThread(threadId);
  const now = new Date();

  for (const task of tasks) {
    if (task.status === "queued" || task.status === "running" || task.status === "pending") {
      const activeRun = await findActiveRunForScope("room_team_task", task.id);
      if (activeRun) {
        await finishAgentRun(activeRun.id, { status: "cancelled", error: "团队协作已中止" });
        await publishDaemonEvent(activeRun.machineId, {
          type: "run_abort",
          runId: activeRun.id,
          scopeKey: task.scopeKey,
        }).catch(() => {});
      }
      await publishAbortSignal(task.scopeKey).catch(() => {});
      await releaseAgentRunLock(task.scopeKey);

      const updatedTask = await updateRoomTeamTaskRecord(task.id, {
        status: "cancelled",
        statusSummary: "已随团队协作中止",
        finishedAt: now,
      });
      if (updatedTask) {
        await publishWorkbenchEvent({
          type: "room_team_task_updated",
          roomId: rawThread.roomId,
          threadId,
          userId: rawThread.createdByUserId,
          task: updatedTask,
        });
      }
      await publishWorkbenchEvent({
        type: "room_team_task_stream_end",
        roomId: rawThread.roomId,
        threadId,
        taskId: task.id,
        userId: rawThread.createdByUserId,
      });
    }
  }

  const captainRun = await findActiveRunForScope("room_thread", threadId);
  if (captainRun) {
    await finishAgentRun(captainRun.id, { status: "cancelled", error: "团队协作已中止" });
    await publishDaemonEvent(captainRun.machineId, {
      type: "run_abort",
      runId: captainRun.id,
      scopeKey: rawThread.scopeKey,
    }).catch(() => {});
  }
  await publishAbortSignal(rawThread.scopeKey).catch(() => {});
  await releaseAgentRunLock(rawThread.scopeKey);

  const updatedThread = await updateRoomThreadRecord(threadId, {
    status: "cancelled",
    teamPhase: "cancelled",
    captainWakePending: false,
    statusSummary: "已停止团队协作",
    finishedAt: now,
  });
  if (updatedThread) {
    await publishWorkbenchEvent({
      type: "room_thread_updated",
      roomId: rawThread.roomId,
      thread: updatedThread,
    });
  }
  await publishWorkbenchEvent({
    type: "room_thread_stream_end",
    roomId: rawThread.roomId,
    threadId,
    userId: rawThread.createdByUserId,
  });
}

/**
 * Returns structured Team board state (used by `kova_team_get_board` MCP tool).
 */
export async function getTeamBoardSnapshot(params: {
  workspaceId: string;
  threadId: string;
  taskRef?: string;
  includeFullOutput?: boolean;
}) {
  const rawThread = await getRawRoomThreadRow(params.threadId);
  if (!rawThread || rawThread.workspaceId !== params.workspaceId) {
    throw new TeamOrchestrationError("协作会话不存在或无权访问", 404);
  }
  const allTasks = await listRoomTeamTasksByThread(rawThread.id);
  const filtered = params.taskRef
    ? allTasks.filter((t) => {
        const found = resolveTaskRef(params.taskRef!, allTasks);
        return found ? t.id === found.id : false;
      })
    : allTasks;

  const includeFull = Boolean(params.includeFullOutput || params.taskRef);
  const fullOutputsByTask = new Map<string, string>();
  if (includeFull && filtered.length > 0) {
    const msgs = await listRoomThreadMessages(rawThread.id);
    for (const task of filtered) {
      const workerOutputs = msgs
        .filter(
          (m) => m.teamTaskId === task.id && m.messageKind !== "handoff" && m.senderKind === "agent"
        )
        .map((m) => m.content);
      if (workerOutputs.length > 0) {
        fullOutputsByTask.set(task.id, workerOutputs.join("\n\n---\n\n"));
      }
    }
  }

  return {
    threadId: rawThread.id,
    title: rawThread.title,
    status: rawThread.status,
    teamPhase: rawThread.teamPhase,
    captainRoundCount: rawThread.captainRoundCount,
    roster: rawThread.teamMembers ?? [],
    tasks: filtered.map((t) => ({
      id: t.id,
      seq: `T${t.seq}`,
      title: t.title,
      brief: t.brief,
      assigneeName: t.assigneeName,
      assigneeHandle: t.assigneeHandle,
      dependsOn: t.dependsOn,
      status: t.status,
      attempt: t.attempt,
      statusSummary: t.statusSummary,
      resultSummary: t.resultSummary,
      artifactPaths: t.artifactPaths,
      error: t.error,
      ...(includeFull ? { fullOutput: fullOutputsByTask.get(t.id) ?? "" } : {}),
    })),
  };
}

// ---------------------------------------------------------------------------
// Event-Driven Settlement Hooks & Serialized Reconciler
// ---------------------------------------------------------------------------

export type TeamReconcileTrigger =
  | { kind: "task_completed"; taskId: string }
  | { kind: "task_failed"; taskId: string; reason?: string }
  | { kind: "task_cancelled"; taskId: string }
  | { kind: "captain_finished"; status: "completed" | "failed" | "cancelled"; error?: string };

/**
 * Called by `/api/daemon/runs/[runId]/complete` or `reapStaleAgentRuns()` whenever a
 * `room_team_task` Worker run settles.
 */
export async function onTeamTaskSettled(
  taskId: string,
  finalStatus: "completed" | "failed" | "cancelled",
  errorOrOutput?: string,
  artifactPaths?: string[]
): Promise<void> {
  const task = await getRoomTeamTaskRecord(taskId);
  if (!task) return;

  if (finalStatus === "completed") {
    const summary = await summarizeTeamTaskDeliverable({
      workspaceId: task.workspaceId,
      taskSeq: task.seq,
      taskTitle: task.title,
      assigneeName: task.assigneeName,
      rawOutput: errorOrOutput ?? "",
    });
    const updated = await updateRoomTeamTaskRecord(task.id, {
      status: "completed",
      resultSummary: summary,
      statusSummary: "已完成交付",
      artifactPaths: artifactPaths && artifactPaths.length > 0 ? artifactPaths : task.artifactPaths,
      error: null,
      finishedAt: new Date(),
    });
    if (updated) {
      const parentThread = await getRawRoomThreadRow(updated.threadId);
      await publishWorkbenchEvent({
        type: "room_team_task_updated",
        roomId: updated.roomId,
        threadId: updated.threadId,
        userId: parentThread?.createdByUserId,
        task: updated,
      });
    }
    await reconcileTeamThread(task.threadId, { kind: "task_completed", taskId: task.id });
    return;
  }

  if (finalStatus === "cancelled") {
    await reconcileTeamThread(task.threadId, { kind: "task_cancelled", taskId: task.id });
    return;
  }

  await reconcileTeamThread(task.threadId, {
    kind: "task_failed",
    taskId: task.id,
    reason: errorOrOutput || "执行失败",
  });
}

/**
 * Called by `/api/daemon/runs/[runId]/complete` or `reapStaleAgentRuns()` whenever a
 * Team Captain run (`room_thread` where `kind === "team"`) finishes.
 */
export async function onTeamCaptainSettled(
  threadId: string,
  finalStatus: "completed" | "failed" | "cancelled",
  error?: string
): Promise<void> {
  await reconcileTeamThread(threadId, {
    kind: "captain_finished",
    status: finalStatus,
    error,
  });
}

/**
 * Serialized state-machine reconciler for an Agent Team thread.
 * 1. Marks downstream tasks whose dependencies failed/cancelled as `blocked`.
 * 2. Unlocks & dispatches ready `pending` tasks in parallel without waking Captain.
 * 3. Decides whether to wake Captain, defer via `captainWakePending`, or converge Team to final status.
 */
export async function reconcileTeamThread(
  threadId: string,
  trigger: TeamReconcileTrigger
): Promise<void> {
  await withTeamReconcileLock(threadId, async () => {
    const rawThread = await getRawRoomThreadRow(threadId);
    if (!rawThread || rawThread.kind !== "team") return;
    if (rawThread.status === "cancelled") return;

    const room = await getRoomRecord(rawThread.roomId);
    if (!room) return;

    // If Captain itself crashed/failed/cancelled, surface immediately unless active workers remain
    if (trigger.kind === "captain_finished" && trigger.status === "cancelled") {
      const updated = await updateRoomThreadRecord(threadId, {
        status: "cancelled",
        teamPhase: "cancelled",
        captainWakePending: false,
        statusSummary: "已停止执行",
        finishedAt: new Date(),
      });
      if (updated) {
        await publishWorkbenchEvent({
          type: "room_thread_updated",
          roomId: room.id,
          thread: updated,
        });
      }
      return;
    }

    let tasks = await listRoomTeamTasksByThread(threadId);
    const taskById = new Map(tasks.map((t) => [t.id, t]));

    // Step A: Propagate `blocked` state & discover dependency-ready `pending` tasks
    const readyToDispatch: RoomTeamTaskItem[] = [];
    for (const task of tasks) {
      if (task.status !== "pending" && task.status !== "blocked") continue;

      const depStates = task.dependsOn.map((id) => taskById.get(id)?.status ?? "completed");
      const hasBrokenDep = depStates.some(
        (s) => s === "failed" || s === "blocked" || s === "cancelled"
      );
      const allDepsCompleted = depStates.every((s) => s === "completed");

      if (hasBrokenDep && task.status !== "blocked") {
        const blockedTask = await updateRoomTeamTaskRecord(task.id, {
          status: "blocked",
          statusSummary: "前置依赖未完成，暂缓执行",
        });
        if (blockedTask) {
          taskById.set(blockedTask.id, blockedTask);
          await publishWorkbenchEvent({
            type: "room_team_task_updated",
            roomId: room.id,
            threadId,
            userId: rawThread.createdByUserId,
            task: blockedTask,
          });
        }
      } else if (allDepsCompleted && !hasBrokenDep) {
        readyToDispatch.push(task);
      }
    }

    // Dispatch all newly unlocked tasks in parallel
    if (readyToDispatch.length > 0) {
      const threadItem = (await getRoomThreadRecord(threadId))!;
      const originalGoal = rawThread.originalGoal || threadItem.title;
      await Promise.all(
        readyToDispatch.map((task) =>
          dispatchTeamTaskExecution({
            room,
            thread: threadItem,
            originalGoal,
            task,
            allTasks: tasks,
          })
        )
      );
      tasks = await listRoomTeamTasksByThread(threadId);
    }

    // Step B: Recompute board summary
    const total = tasks.length;
    const activeCount = tasks.filter((t) => t.status === "queued" || t.status === "running").length;
    const failedCount = tasks.filter((t) => t.status === "failed").length;
    const blockedCount = tasks.filter((t) => t.status === "blocked").length;
    const pendingCount = tasks.filter((t) => t.status === "pending").length;
    const statusSummary = formatTeamBoardStatusSummary(tasks);

    // Handle Captain failure cleanly
    if (trigger.kind === "captain_finished" && trigger.status === "failed") {
      const phase: TeamPhase = activeCount > 0 ? "executing" : "failed";
      const updated = await updateRoomThreadRecord(threadId, {
        status: activeCount > 0 ? "running" : "failed",
        teamPhase: phase,
        captainWakePending: false,
        error: trigger.error || "Kova 队长执行异常",
        statusSummary: activeCount > 0 ? statusSummary : trigger.error || "Kova 队长执行异常",
        finishedAt: activeCount > 0 ? null : new Date(),
      });
      if (updated) {
        await publishWorkbenchEvent({
          type: "room_thread_updated",
          roomId: room.id,
          thread: updated,
        });
      }
      return;
    }

    // Case 1: Captain just finished its turn
    if (trigger.kind === "captain_finished") {
      if (activeCount > 0) {
        // Workers are still running — Captain rests in `executing` unless a wake event queued while Captain was running
        if (
          rawThread.captainWakePending &&
          rawThread.captainRoundCount < TEAM_LIMITS.MAX_CAPTAIN_ROUNDS
        ) {
          await wakeCaptainWithDigest(
            room,
            rawThread,
            tasks,
            "在您刚才发言期间，部分子任务状态发生了更新"
          );
          return;
        }
        const updated = await updateRoomThreadRecord(threadId, {
          status: "running",
          teamPhase: "executing",
          captainWakePending: false,
          statusSummary,
        });
        if (updated) {
          await publishWorkbenchEvent({
            type: "room_thread_updated",
            roomId: room.id,
            thread: updated,
          });
        }
        return;
      }

      // No active workers remaining!
      if (
        rawThread.captainWakePending &&
        rawThread.captainRoundCount < TEAM_LIMITS.MAX_CAPTAIN_ROUNDS
      ) {
        await wakeCaptainWithDigest(room, rawThread, tasks, "在您刚才发言期间，剩余子任务已完成");
        return;
      }

      if (total === 0) {
        const updated = await updateRoomThreadRecord(threadId, {
          status: "completed",
          teamPhase: "completed",
          captainWakePending: false,
          statusSummary: "已完成处理",
          error: null,
          finishedAt: new Date(),
        });
        if (updated) {
          await publishWorkbenchEvent({
            type: "room_thread_updated",
            roomId: room.id,
            thread: updated,
          });
        }
        return;
      }

      if (failedCount > 0 || blockedCount > 0 || pendingCount > 0) {
        const updated = await updateRoomThreadRecord(threadId, {
          status: "failed",
          teamPhase: "waiting_human",
          captainWakePending: false,
          statusSummary: `${failedCount} 项子任务失败，待队长重新调度`,
          error: `${failedCount} 项子任务执行失败，请通过队长总控指示重新调度或调整方案`,
          finishedAt: new Date(),
        });
        if (updated) {
          await publishWorkbenchEvent({
            type: "room_thread_updated",
            roomId: room.id,
            thread: updated,
          });
        }
        return;
      }

      // All tasks completed or cancelled -> Team cleanly finished!
      const updated = await updateRoomThreadRecord(threadId, {
        status: "completed",
        teamPhase: "completed",
        captainWakePending: false,
        statusSummary: "已完成协作并汇总",
        error: null,
        finishedAt: new Date(),
      });
      if (updated) {
        await publishWorkbenchEvent({
          type: "room_thread_updated",
          roomId: room.id,
          thread: updated,
        });
      }
      return;
    }

    // Case 2: A Worker task settled (`task_completed` / `task_failed` / `task_cancelled`)
    const shouldWakeNow = activeCount === 0 || trigger.kind === "task_failed";

    if (!shouldWakeNow) {
      // Other workers in the same wave are still running — update progress summary without waking Captain
      const updated = await updateRoomThreadRecord(threadId, {
        status: "running",
        teamPhase: "executing",
        statusSummary,
      });
      if (updated) {
        await publishWorkbenchEvent({
          type: "room_thread_updated",
          roomId: room.id,
          thread: updated,
        });
      }
      return;
    }

    // Need to wake Captain! First check if Captain is currently running
    const captainBusy = await isAgentRunLockActive(rawThread.scopeKey);
    if (captainBusy) {
      await updateRoomThreadRecord(threadId, {
        captainWakePending: true,
        statusSummary,
      });
      return;
    }

    // Guardrail: prevent infinite Captain wake loops
    if (rawThread.captainRoundCount >= TEAM_LIMITS.MAX_CAPTAIN_ROUNDS) {
      const updated = await updateRoomThreadRecord(threadId, {
        status: failedCount > 0 ? "failed" : "completed",
        teamPhase: "waiting_human",
        captainWakePending: false,
        statusSummary: "已达到自动协作轮次上限，请人工确认或继续追问",
        finishedAt: new Date(),
      });
      if (updated) {
        await publishWorkbenchEvent({
          type: "room_thread_updated",
          roomId: room.id,
          thread: updated,
        });
      }
      return;
    }

    const triggerTask = tasks.find((t) => t.id === trigger.taskId);
    const reasonText =
      trigger.kind === "task_failed"
        ? `子任务 T${triggerTask?.seq ?? "?"}「${triggerTask?.title ?? ""}」执行失败：${trigger.reason ?? triggerTask?.error ?? "未知错误"}`
        : activeCount === 0
          ? "当前波次全部子任务已结束"
          : `子任务 T${triggerTask?.seq ?? "?"} 状态已更新`;

    await wakeCaptainWithDigest(room, rawThread, tasks, reasonText);
  });
}

async function wakeCaptainWithDigest(
  room: Room,
  rawThread: NonNullable<Awaited<ReturnType<typeof getRawRoomThreadRow>>>,
  tasks: RoomTeamTaskItem[],
  eventHeadline: string
): Promise<void> {
  const nextRound = (rawThread.captainRoundCount ?? 0) + 1;
  const activeCount = tasks.filter((t) => t.status === "queued" || t.status === "running").length;
  const failedCount = tasks.filter((t) => t.status === "failed").length;

  const updatedThread = await updateRoomThreadRecord(rawThread.id, {
    status: "running",
    teamPhase: "reviewing",
    captainRoundCount: nextRound,
    captainWakePending: false,
    statusSummary:
      activeCount === 0 && failedCount === 0
        ? "全部子任务完成，Kova 正在验收汇总…"
        : "Kova 队长正在验收与协调…",
    error: null,
    finishedAt: null,
  });

  if (!updatedThread) return;

  await publishWorkbenchEvent({
    type: "room_thread_updated",
    roomId: room.id,
    thread: updatedThread,
  });

  const digest = formatTeamBoardDigestForCaptain(tasks);
  const instruction =
    failedCount > 0
      ? "存在失败子任务：请判断是否调用 `kova_team_retry_task` 重试/改派给其他在线队员（单任务最多 2 次自动返工），或向用户清晰说明卡点等待人工处理。"
      : activeCount === 0
        ? "所有子任务均已结束：请验收交付摘要（必要时调用 `kova_team_get_board(includeFullOutput=true)` 查看完整内容）。若达标，请直接输出一份结构清晰、可直接分享到群里的最终整合成果；若某项不达标，可调用 `kova_team_retry_task` 打回返工或 `kova_team_add_tasks` 补充。"
        : "仍有其他队员在并行执行中，请根据当前异常决定是否补救，然后简短汇报并结束本轮。";

  await dispatchTeamCaptainTurn({
    room,
    thread: updatedThread,
    userId: rawThread.createdByUserId,
    isFirstTurn: false,
    promptContent: `[Team 状态回执 · 第 ${nextRound} 轮]\n触发事件：${eventHeadline}\n\n${digest}\n\n${instruction}`,
  });
}
