import { asc, desc, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  roomMessages,
  rooms,
  taskActivities,
  taskAssets,
  taskComments,
  tasks,
  taskSessionMessages,
  taskSessions,
  workspaceFiles,
  workspaces,
} from "@/db/schema";
import { listAllAgentChatMessagesByTarget, listCustomAgents } from "@/server/domains/agents/repo";
import { isUserRoomMember } from "@/server/domains/auth/session";
import { mapWorkspaceFileRow } from "@/server/domains/files/repo";
import { listModelProviders } from "@/server/domains/providers/repo";
import { listWorkspaceDecisionConfigs } from "@/server/domains/providers/decision-repo";
import { getWorkspacePiRuntimeInfo } from "@/server/domains/providers/service";
import { listRoomReadStatesForUser } from "@/server/domains/rooms/repo";
import {
  listRoomTeamTasksGroupedByThreads,
  listRoomThreadsGroupedByRooms,
} from "@/server/domains/rooms/threads-repo";
import { listAllRuntimeMachinesAndTokens } from "@/server/domains/runtimes";
import { listAllSecretaryMessagesByWorkspace } from "@/server/domains/secretary/repo";
import {
  DEFAULT_PI_AGENT_MEMBER,
  listWorkspaceMembersGrouped,
} from "@/server/domains/workspaces/repo";
import { DEFAULT_LOCAL_USER_ID } from "@kova/storage";
import type {
  ChatMessageItem,
  LocalStoreData,
  MemberKind,
  PiRuntimeInfo,
  Room,
  RoomMember,
  RoomMessageType,
  TaskActivity,
  TaskActivityAction,
  TaskAsset,
  TaskAssetKind,
  TaskComment,
  TaskItem,
  TaskPriority,
  TaskSession,
  TaskStatus,
  Workspace,
} from "@/types/workbench";

function toIso(date: Date | string): string {
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

export function getDefaultMembers(): RoomMember[] {
  return [
    {
      id: "member-human-local",
      handle: "me",
      name: "Me",
      kind: "human",
      role: "Owner",
      avatarText: "M",
      avatarTone: "neutral",
    },
    DEFAULT_PI_AGENT_MEMBER,
  ];
}

function emptyStore(): LocalStoreData {
  return {
    version: 1,
    taskCounters: {},
    workspaces: [],
    rooms: [],
    messagesByRoom: {},
    threadsByRoom: {},
    teamTasksByThread: {},
    threadMessagesByThread: {},
    roomReadAtByRoom: {},
    secretaryMessagesByWorkspace: {},
    modelProviders: [],
    decisionConfigByWorkspace: {},
    tasks: [],
    taskSessions: [],
    runtimeMachines: [],
    runtimeTokens: [],
    agents: [],
    agentChatMessagesByTarget: {},
    files: [],
    membersByWorkspace: {},
  };
}

/**
 * Loads the complete workbench state scoped strictly to the authorized `workspaceIds`
 * and authenticated `userId` (isolated private secretary + per-user Cloud Harness sandbox).
 */
export async function readWorkbenchStore(options?: {
  userId?: string;
  workspaceIds?: string[];
}): Promise<LocalStoreData> {
  const userId = options?.userId?.trim() || DEFAULT_LOCAL_USER_ID;
  const wsFilter = options?.workspaceIds;

  if (wsFilter && wsFilter.length === 0) {
    return emptyStore();
  }

  const wsRows = wsFilter
    ? await db
        .select()
        .from(workspaces)
        .where(inArray(workspaces.id, wsFilter))
        .orderBy(asc(workspaces.createdAt))
    : await db.select().from(workspaces).orderBy(asc(workspaces.createdAt));

  const authorizedWsIds = wsRows.map((w) => w.id);
  if (authorizedWsIds.length === 0) {
    return emptyStore();
  }

  const [roomRows, taskRows, sessionRows, fileRows, membersByWorkspace] = await Promise.all([
    db
      .select()
      .from(rooms)
      .where(inArray(rooms.workspaceId, authorizedWsIds))
      .orderBy(asc(rooms.createdAt)),
    db
      .select()
      .from(tasks)
      .where(inArray(tasks.workspaceId, authorizedWsIds))
      .orderBy(asc(tasks.sortOrder), desc(tasks.updatedAt)),
    db
      .select()
      .from(taskSessions)
      .where(inArray(taskSessions.workspaceId, authorizedWsIds))
      .orderBy(desc(taskSessions.updatedAt)),
    db
      .select()
      .from(workspaceFiles)
      .where(inArray(workspaceFiles.workspaceId, authorizedWsIds))
      .orderBy(desc(workspaceFiles.createdAt))
      .limit(200),
    listWorkspaceMembersGrouped(authorizedWsIds),
  ]);

  const visibleRoomRows = roomRows.filter((r) => isUserRoomMember(r, userId));
  const roomIds = visibleRoomRows.map((r) => r.id);
  const visibleRoomIdSet = new Set(roomIds);
  const visibleFileRows = fileRows.filter((f) => !f.roomId || visibleRoomIdSet.has(f.roomId));
  const taskIds = taskRows.map((t) => t.id);
  const sessionIds = sessionRows.map((s) => s.id);

  const [roomMsgRows, activityRows, commentRows, assetRows, sessionMsgRows] = await Promise.all([
    roomIds.length > 0
      ? db
          .select()
          .from(roomMessages)
          .where(inArray(roomMessages.roomId, roomIds))
          .orderBy(asc(roomMessages.createdAt))
      : Promise.resolve([]),
    taskIds.length > 0
      ? db
          .select()
          .from(taskActivities)
          .where(inArray(taskActivities.taskId, taskIds))
          .orderBy(asc(taskActivities.createdAt))
      : Promise.resolve([]),
    taskIds.length > 0
      ? db
          .select()
          .from(taskComments)
          .where(inArray(taskComments.taskId, taskIds))
          .orderBy(asc(taskComments.createdAt))
      : Promise.resolve([]),
    taskIds.length > 0
      ? db
          .select()
          .from(taskAssets)
          .where(inArray(taskAssets.taskId, taskIds))
          .orderBy(asc(taskAssets.createdAt))
      : Promise.resolve([]),
    sessionIds.length > 0
      ? db
          .select()
          .from(taskSessionMessages)
          .where(inArray(taskSessionMessages.sessionId, sessionIds))
          .orderBy(asc(taskSessionMessages.createdAt))
      : Promise.resolve([]),
  ]);

  const taskCounters: Record<string, number> = {};
  const mappedWorkspaces: Workspace[] = wsRows.map((w) => {
    taskCounters[w.id] = w.taskCounter;
    return {
      id: w.id,
      name: w.name,
      keyPrefix: w.keyPrefix,
      description: w.description ?? undefined,
      createdAt: toIso(w.createdAt),
    };
  });

  const mappedRooms: Room[] = visibleRoomRows.map((r) => ({
    id: r.id,
    workspaceId: r.workspaceId,
    name: r.name,
    description: r.description ?? undefined,
    announcement: r.announcement ?? undefined,
    aiReplyMode: r.aiReplyMode === "auto" ? "auto" : "mention",
    members:
      Array.isArray(r.members) && r.members.length > 0 ? r.members : [DEFAULT_PI_AGENT_MEMBER],
    createdAt: toIso(r.createdAt),
    updatedAt: toIso(r.updatedAt),
  }));

  const messagesByRoom: Record<string, ChatMessageItem[]> = {};
  for (const room of mappedRooms) {
    messagesByRoom[room.id] = [];
  }
  for (const msg of roomMsgRows) {
    if (!messagesByRoom[msg.roomId]) {
      messagesByRoom[msg.roomId] = [];
    }
    messagesByRoom[msg.roomId].push({
      id: msg.id,
      roomId: msg.roomId,
      senderId: msg.senderId,
      senderName: msg.senderName,
      senderHandle: msg.senderHandle,
      senderKind: msg.senderKind as MemberKind,
      content: msg.content,
      thinking: msg.thinking ?? undefined,
      mentions: msg.mentions ?? undefined,
      attachments: msg.attachments ?? undefined,
      toolCalls: msg.toolCalls ?? undefined,
      replyTo: msg.replyToPreview ?? undefined,
      messageType: (msg.messageType as RoomMessageType | null) ?? "chat",
      threadId: msg.threadId ?? undefined,
      modelLabel: msg.modelLabel ?? undefined,
      createdAt: toIso(msg.createdAt),
    });
  }

  const activitiesByTask = new Map<string, TaskActivity[]>();
  for (const act of activityRows) {
    const list = activitiesByTask.get(act.taskId) ?? [];
    list.push({
      id: act.id,
      actorName: act.actorName,
      actorInitial: act.actorInitial,
      action: act.action as TaskActivityAction,
      summary: act.summary,
      createdAt: toIso(act.createdAt),
    });
    activitiesByTask.set(act.taskId, list);
  }

  const commentsByTask = new Map<string, TaskComment[]>();
  for (const cmt of commentRows) {
    const list = commentsByTask.get(cmt.taskId) ?? [];
    list.push({
      id: cmt.id,
      authorName: cmt.authorName,
      authorInitial: cmt.authorInitial,
      content: cmt.content,
      createdAt: toIso(cmt.createdAt),
    });
    commentsByTask.set(cmt.taskId, list);
  }

  const assetsByTask = new Map<string, TaskAsset[]>();
  for (const asset of assetRows) {
    const list = assetsByTask.get(asset.taskId) ?? [];
    list.push({
      id: asset.id,
      taskId: asset.taskId,
      sessionId: asset.sessionId ?? undefined,
      kind: asset.kind as TaskAssetKind,
      title: asset.title,
      pathOrUrl: asset.pathOrUrl ?? undefined,
      content: asset.content ?? undefined,
      sourceTool: asset.sourceTool ?? undefined,
      createdAt: toIso(asset.createdAt),
    });
    assetsByTask.set(asset.taskId, list);
  }

  const mappedTasks: TaskItem[] = taskRows.map((row) => ({
    id: row.id,
    code: row.code,
    workspaceId: row.workspaceId,
    roomId: row.roomId,
    title: row.title,
    description: row.description ?? undefined,
    status: row.status as TaskStatus,
    priority: (row.priority as TaskPriority) ?? "medium",
    dueDate: row.dueDate ?? undefined,
    assigneeName: row.assigneeName,
    assigneeInitial: row.assigneeInitial,
    activities: activitiesByTask.get(row.id) ?? [],
    comments: commentsByTask.get(row.id) ?? [],
    assets: assetsByTask.get(row.id) ?? [],
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  }));

  const msgsBySession = new Map<string, ChatMessageItem[]>();
  for (const msg of sessionMsgRows) {
    const list = msgsBySession.get(msg.sessionId) ?? [];
    list.push({
      id: msg.id,
      roomId: msg.sessionId,
      senderId: msg.senderId,
      senderName: msg.senderName,
      senderHandle: msg.senderHandle,
      senderKind: msg.senderKind as MemberKind,
      content: msg.content,
      thinking: msg.thinking ?? undefined,
      mentions: msg.mentions ?? undefined,
      attachments: msg.attachments ?? undefined,
      toolCalls: msg.toolCalls ?? undefined,
      modelLabel: msg.modelLabel ?? undefined,
      createdAt: toIso(msg.createdAt),
    });
    msgsBySession.set(msg.sessionId, list);
  }

  const mappedSessions: TaskSession[] = sessionRows.map((row) => ({
    id: row.id,
    taskId: row.taskId,
    workspaceId: row.workspaceId,
    title: row.title,
    agentName: row.agentName,
    modelLabel: row.modelLabel ?? undefined,
    runtimeId: row.runtimeId ?? undefined,
    externalSessionId: row.externalSessionId ?? undefined,
    messages: msgsBySession.get(row.id) ?? [],
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  }));

  const [
    { machines: runtimeMachines, tokens: runtimeTokens },
    secretaryMessagesByWorkspace,
    allProviders,
    customAgents,
    agentChatMessagesByTarget,
    roomReadAtByRoom,
    threadsByRoom,
    decisionConfigByWorkspace,
  ] = await Promise.all([
    listAllRuntimeMachinesAndTokens({ userId, workspaceIds: authorizedWsIds }),
    listAllSecretaryMessagesByWorkspace(userId, authorizedWsIds),
    listModelProviders(),
    listCustomAgents(authorizedWsIds),
    listAllAgentChatMessagesByTarget(userId, authorizedWsIds),
    listRoomReadStatesForUser(userId, roomIds),
    listRoomThreadsGroupedByRooms(roomIds),
    listWorkspaceDecisionConfigs(authorizedWsIds),
  ]);

  const allTeamThreadIds = Object.values(threadsByRoom)
    .flat()
    .filter((t) => t.kind === "team")
    .map((t) => t.id);
  const teamTasksByThread = await listRoomTeamTasksGroupedByThreads(allTeamThreadIds);

  const authorizedWsSet = new Set(authorizedWsIds);
  const modelProvidersList = allProviders.filter((p) => authorizedWsSet.has(p.workspaceId));

  return {
    version: 1,
    taskCounters,
    workspaces: mappedWorkspaces,
    rooms: mappedRooms,
    messagesByRoom,
    threadsByRoom,
    teamTasksByThread,
    threadMessagesByThread: {},
    roomReadAtByRoom,
    secretaryMessagesByWorkspace,
    modelProviders: modelProvidersList,
    decisionConfigByWorkspace,
    tasks: mappedTasks,
    taskSessions: mappedSessions,
    runtimeMachines,
    runtimeTokens,
    agents: customAgents,
    agentChatMessagesByTarget,
    files: visibleFileRows.map(mapWorkspaceFileRow),
    membersByWorkspace,
  };
}

export async function readPiRuntimeInfo(workspaceId?: string): Promise<PiRuntimeInfo> {
  return getWorkspacePiRuntimeInfo(workspaceId);
}
