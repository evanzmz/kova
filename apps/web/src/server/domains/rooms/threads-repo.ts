import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { harnessSessions, roomTeamTasks, roomThreadMessages, roomThreads } from "@/db/schema";
import { makeRoomTeamTaskScopeKey, makeRoomThreadScopeKey } from "@/server/infra/realtime";
import type {
  MemberKind,
  RoomAgentSource,
  RoomMember,
  RoomTeamTaskItem,
  RoomTeamTaskStatus,
  RoomThreadItem,
  RoomThreadMessageItem,
  RoomThreadMessageKind,
  RoomThreadStatus,
  TeamMemberSnapshot,
  TeamPhase,
} from "@/types/workbench";

function toIso(date: Date | string): string {
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

export function mapRoomThreadRow(row: typeof roomThreads.$inferSelect): RoomThreadItem {
  return {
    id: row.id,
    roomId: row.roomId,
    workspaceId: row.workspaceId,
    kind: row.kind === "team" ? "team" : "single",
    title: row.title,
    triggerMessageId: row.triggerMessageId,
    createdByUserId: row.createdByUserId,
    createdByName: row.createdByName,
    agentMemberId: row.agentMemberId,
    agentName: row.agentName,
    agentHandle: row.agentHandle,
    agentSource: (row.agentSource as RoomAgentSource | null) ?? undefined,
    brandHint: row.brandHint ?? undefined,
    avatarText: row.avatarText ?? undefined,
    avatarTone: (row.avatarTone as RoomMember["avatarTone"] | null) ?? undefined,
    runtimeId: row.runtimeId ?? undefined,
    workingDirectory: row.workingDirectory ?? undefined,
    scopeKey: row.scopeKey,
    teamMembers: row.teamMembers ?? undefined,
    teamPhase: (row.teamPhase as TeamPhase | null) ?? undefined,
    captainRoundCount: row.captainRoundCount ?? 0,
    status: (row.status as RoomThreadStatus) ?? "running",
    statusSummary: row.statusSummary ?? undefined,
    sharedMessageId: row.sharedMessageId ?? undefined,
    sharedAt: row.sharedAt ? toIso(row.sharedAt) : undefined,
    error: row.error ?? undefined,
    startedAt: toIso(row.startedAt),
    finishedAt: row.finishedAt ? toIso(row.finishedAt) : undefined,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export function mapRoomTeamTaskRow(row: typeof roomTeamTasks.$inferSelect): RoomTeamTaskItem {
  return {
    id: row.id,
    threadId: row.threadId,
    roomId: row.roomId,
    workspaceId: row.workspaceId,
    seq: row.seq,
    title: row.title,
    brief: row.brief,
    dependsOn: Array.isArray(row.dependsOn) ? row.dependsOn : [],
    assigneeMemberId: row.assigneeMemberId,
    assigneeName: row.assigneeName,
    assigneeHandle: row.assigneeHandle,
    assigneeSource: (row.assigneeSource as RoomAgentSource | null) ?? undefined,
    brandHint: row.brandHint ?? undefined,
    avatarText: row.avatarText ?? undefined,
    avatarTone: (row.avatarTone as RoomMember["avatarTone"] | null) ?? undefined,
    runtimeId: row.runtimeId ?? undefined,
    scopeKey: row.scopeKey,
    status: (row.status as RoomTeamTaskStatus) ?? "pending",
    statusSummary: row.statusSummary ?? undefined,
    resultSummary: row.resultSummary ?? undefined,
    artifactPaths: row.artifactPaths ?? undefined,
    attempt: row.attempt ?? 0,
    error: row.error ?? undefined,
    startedAt: row.startedAt ? toIso(row.startedAt) : undefined,
    finishedAt: row.finishedAt ? toIso(row.finishedAt) : undefined,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export function mapRoomThreadMessageRow(
  row: typeof roomThreadMessages.$inferSelect
): RoomThreadMessageItem {
  return {
    id: row.id,
    threadId: row.threadId,
    teamTaskId: row.teamTaskId ?? undefined,
    messageKind: (row.messageKind as RoomThreadMessageKind | null) ?? "chat",
    senderId: row.senderId,
    senderName: row.senderName,
    senderHandle: row.senderHandle,
    senderKind: row.senderKind as MemberKind,
    content: row.content,
    thinking: row.thinking ?? undefined,
    attachments: row.attachments ?? undefined,
    toolCalls: row.toolCalls ?? undefined,
    modelLabel: row.modelLabel ?? undefined,
    createdAt: toIso(row.createdAt),
  };
}

/**
 * Strips private execution details from a RoomThreadItem when viewed by a non-owner room member,
 * retaining only public card status metadata (title, creator, agent, coarse status).
 */
export function sanitizeRoomThreadForViewer(
  thread: RoomThreadItem,
  viewerUserId: string
): RoomThreadItem {
  if (thread.createdByUserId === viewerUserId) {
    return thread;
  }
  return {
    ...thread,
    workingDirectory: undefined,
    statusSummary: undefined,
    error: undefined,
  };
}

/**
 * Strips private prompt briefs, deliverables, and error details from a Team subtask for non-owners.
 */
export function sanitizeRoomTeamTaskForViewer(
  task: RoomTeamTaskItem,
  ownerUserId: string | undefined,
  viewerUserId: string
): RoomTeamTaskItem {
  if (ownerUserId && ownerUserId === viewerUserId) {
    return task;
  }
  return {
    ...task,
    brief: "",
    statusSummary: undefined,
    resultSummary: undefined,
    artifactPaths: undefined,
    error: undefined,
  };
}

export async function createRoomThreadRecord(input: {
  id?: string;
  roomId: string;
  workspaceId: string;
  kind?: "single" | "team";
  title: string;
  originalGoal?: string;
  triggerMessageId: string;
  createdByUserId: string;
  createdByName: string;
  agentMemberId: string;
  agentName: string;
  agentHandle: string;
  agentSource?: RoomAgentSource;
  brandHint?: string;
  avatarText?: string;
  avatarTone?: RoomMember["avatarTone"];
  runtimeId?: string | null;
  workingDirectory?: string | null;
  routingEngine?: string;
  routingReason?: string;
  teamMembers?: TeamMemberSnapshot[];
  teamPhase?: TeamPhase;
  status?: RoomThreadStatus;
  statusSummary?: string;
}): Promise<RoomThreadItem> {
  const id = input.id ?? `rth-${randomUUID().slice(0, 8)}`;
  const scopeKey = makeRoomThreadScopeKey(id);
  const now = new Date();

  const [inserted] = await db
    .insert(roomThreads)
    .values({
      id,
      roomId: input.roomId,
      workspaceId: input.workspaceId,
      kind: input.kind ?? "single",
      title: input.title.trim() || "协作任务",
      originalGoal: input.originalGoal ?? null,
      triggerMessageId: input.triggerMessageId,
      createdByUserId: input.createdByUserId,
      createdByName: input.createdByName,
      agentMemberId: input.agentMemberId,
      agentName: input.agentName,
      agentHandle: input.agentHandle,
      agentSource: input.agentSource ?? null,
      brandHint: input.brandHint ?? null,
      avatarText: input.avatarText ?? null,
      avatarTone: input.avatarTone ?? null,
      runtimeId: input.runtimeId ?? null,
      workingDirectory: input.workingDirectory ?? null,
      routingEngine: input.routingEngine ?? null,
      routingReason: input.routingReason ?? null,
      scopeKey,
      teamMembers: input.teamMembers ?? null,
      teamPhase: input.teamPhase ?? null,
      captainRoundCount: input.kind === "team" ? 1 : 0,
      captainWakePending: false,
      status: input.status ?? "running",
      statusSummary: input.statusSummary ?? null,
      startedAt: now,
      finishedAt: input.status && input.status !== "running" ? now : null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  return mapRoomThreadRow(inserted);
}

export async function getRawRoomThreadRow(
  threadId: string
): Promise<typeof roomThreads.$inferSelect | null> {
  const [row] = await db.select().from(roomThreads).where(eq(roomThreads.id, threadId)).limit(1);
  return row ?? null;
}

export async function getRoomThreadRecord(threadId: string): Promise<RoomThreadItem | null> {
  const [row] = await db
    .select()
    .from(roomThreads)
    .where(and(eq(roomThreads.id, threadId), isNull(roomThreads.deletedAt)))
    .limit(1);
  return row ? mapRoomThreadRow(row) : null;
}

export async function getRoomThreadInRoom(
  roomId: string,
  threadId: string
): Promise<RoomThreadItem | null> {
  const [row] = await db
    .select()
    .from(roomThreads)
    .where(
      and(
        eq(roomThreads.roomId, roomId),
        eq(roomThreads.id, threadId),
        isNull(roomThreads.deletedAt)
      )
    )
    .limit(1);
  return row ? mapRoomThreadRow(row) : null;
}

export async function listRoomThreadsByRoom(roomId: string): Promise<RoomThreadItem[]> {
  const rows = await db
    .select()
    .from(roomThreads)
    .where(and(eq(roomThreads.roomId, roomId), isNull(roomThreads.deletedAt)))
    .orderBy(desc(roomThreads.updatedAt))
    .limit(50);
  return rows.map(mapRoomThreadRow);
}

export async function listRoomThreadsGroupedByRooms(
  roomIds: string[]
): Promise<Record<string, RoomThreadItem[]>> {
  const result: Record<string, RoomThreadItem[]> = {};
  for (const roomId of roomIds) {
    result[roomId] = [];
  }
  if (roomIds.length === 0) return result;

  const rows = await db
    .select()
    .from(roomThreads)
    .where(and(inArray(roomThreads.roomId, roomIds), isNull(roomThreads.deletedAt)))
    .orderBy(desc(roomThreads.updatedAt));

  for (const row of rows) {
    const list = result[row.roomId] ?? [];
    if (list.length < 40) {
      list.push(mapRoomThreadRow(row));
      result[row.roomId] = list;
    }
  }
  return result;
}

export async function softDeleteRoomThreadRecord(threadId: string): Promise<{
  deleted: boolean;
  roomId?: string;
}> {
  const now = new Date();
  const [updated] = await db
    .update(roomThreads)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(roomThreads.id, threadId), isNull(roomThreads.deletedAt)))
    .returning({ id: roomThreads.id, roomId: roomThreads.roomId });
  if (!updated) return { deleted: false };
  return { deleted: true, roomId: updated.roomId };
}

export async function updateRoomThreadRecord(
  threadId: string,
  patch: {
    title?: string;
    status?: RoomThreadStatus;
    teamPhase?: TeamPhase | null;
    teamMembers?: TeamMemberSnapshot[] | null;
    captainRoundCount?: number;
    captainWakePending?: boolean;
    statusSummary?: string | null;
    sharedMessageId?: string | null;
    sharedAt?: Date | null;
    error?: string | null;
    finishedAt?: Date | null;
    startedAt?: Date;
  }
): Promise<RoomThreadItem | null> {
  const now = new Date();
  const [updated] = await db
    .update(roomThreads)
    .set({
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.teamPhase !== undefined ? { teamPhase: patch.teamPhase } : {}),
      ...(patch.teamMembers !== undefined ? { teamMembers: patch.teamMembers } : {}),
      ...(patch.captainRoundCount !== undefined
        ? { captainRoundCount: patch.captainRoundCount }
        : {}),
      ...(patch.captainWakePending !== undefined
        ? { captainWakePending: patch.captainWakePending }
        : {}),
      ...(patch.statusSummary !== undefined ? { statusSummary: patch.statusSummary } : {}),
      ...(patch.sharedMessageId !== undefined ? { sharedMessageId: patch.sharedMessageId } : {}),
      ...(patch.sharedAt !== undefined ? { sharedAt: patch.sharedAt } : {}),
      ...(patch.error !== undefined ? { error: patch.error } : {}),
      ...(patch.finishedAt !== undefined ? { finishedAt: patch.finishedAt } : {}),
      ...(patch.startedAt !== undefined ? { startedAt: patch.startedAt } : {}),
      updatedAt: now,
    })
    .where(eq(roomThreads.id, threadId))
    .returning();
  return updated ? mapRoomThreadRow(updated) : null;
}

export async function hasActiveTeamThreadForTenant(
  workspaceId: string,
  userId: string
): Promise<boolean> {
  const [row] = await db
    .select({ id: roomThreads.id })
    .from(roomThreads)
    .where(
      and(
        eq(roomThreads.workspaceId, workspaceId),
        eq(roomThreads.createdByUserId, userId),
        eq(roomThreads.kind, "team"),
        eq(roomThreads.status, "running"),
        isNull(roomThreads.deletedAt)
      )
    )
    .limit(1);
  return Boolean(row);
}

// ---------------------------------------------------------------------------
// Room Team Tasks CRUD
// ---------------------------------------------------------------------------

export async function createRoomTeamTaskRecords(
  items: Array<{
    id?: string;
    threadId: string;
    roomId: string;
    workspaceId: string;
    seq: number;
    title: string;
    brief: string;
    dependsOn: string[];
    assigneeMemberId: string;
    assigneeName: string;
    assigneeHandle: string;
    assigneeSource?: RoomAgentSource;
    brandHint?: string;
    avatarText?: string;
    avatarTone?: RoomMember["avatarTone"];
    runtimeId?: string | null;
    status?: RoomTeamTaskStatus;
    statusSummary?: string;
  }>
): Promise<RoomTeamTaskItem[]> {
  if (items.length === 0) return [];
  const now = new Date();
  const rowsToInsert = items.map((item) => {
    const id = item.id ?? `rtt-${randomUUID().slice(0, 8)}`;
    return {
      id,
      threadId: item.threadId,
      roomId: item.roomId,
      workspaceId: item.workspaceId,
      seq: item.seq,
      title: item.title.trim() || `子任务 T${item.seq}`,
      brief: item.brief.trim() || item.title.trim(),
      dependsOn: item.dependsOn,
      assigneeMemberId: item.assigneeMemberId,
      assigneeName: item.assigneeName,
      assigneeHandle: item.assigneeHandle,
      assigneeSource: item.assigneeSource ?? null,
      brandHint: item.brandHint ?? null,
      avatarText: item.avatarText ?? null,
      avatarTone: item.avatarTone ?? null,
      runtimeId: item.runtimeId ?? null,
      scopeKey: makeRoomTeamTaskScopeKey(id),
      status: item.status ?? "pending",
      statusSummary: item.statusSummary ?? null,
      attempt: 0,
      createdAt: now,
      updatedAt: now,
    };
  });

  const inserted = await db.insert(roomTeamTasks).values(rowsToInsert).returning();
  return inserted.map(mapRoomTeamTaskRow);
}

export async function getRoomTeamTaskRecord(taskId: string): Promise<RoomTeamTaskItem | null> {
  const [row] = await db.select().from(roomTeamTasks).where(eq(roomTeamTasks.id, taskId)).limit(1);
  return row ? mapRoomTeamTaskRow(row) : null;
}

export async function listRoomTeamTasksByThread(threadId: string): Promise<RoomTeamTaskItem[]> {
  const rows = await db
    .select()
    .from(roomTeamTasks)
    .where(eq(roomTeamTasks.threadId, threadId))
    .orderBy(asc(roomTeamTasks.seq), asc(roomTeamTasks.createdAt));
  return rows.map(mapRoomTeamTaskRow);
}

export async function listRoomTeamTasksGroupedByThreads(
  threadIds: string[]
): Promise<Record<string, RoomTeamTaskItem[]>> {
  const result: Record<string, RoomTeamTaskItem[]> = {};
  if (threadIds.length === 0) return result;
  const rows = await db
    .select()
    .from(roomTeamTasks)
    .where(inArray(roomTeamTasks.threadId, threadIds))
    .orderBy(asc(roomTeamTasks.seq), asc(roomTeamTasks.createdAt));

  for (const row of rows) {
    const list = result[row.threadId] ?? [];
    list.push(mapRoomTeamTaskRow(row));
    result[row.threadId] = list;
  }
  return result;
}

export async function updateRoomTeamTaskRecord(
  taskId: string,
  patch: {
    title?: string;
    brief?: string;
    assigneeMemberId?: string;
    assigneeName?: string;
    assigneeHandle?: string;
    assigneeSource?: RoomAgentSource | null;
    brandHint?: string | null;
    avatarText?: string | null;
    avatarTone?: RoomMember["avatarTone"] | null;
    runtimeId?: string | null;
    status?: RoomTeamTaskStatus;
    statusSummary?: string | null;
    resultSummary?: string | null;
    artifactPaths?: string[] | null;
    attempt?: number;
    error?: string | null;
    startedAt?: Date | null;
    finishedAt?: Date | null;
  }
): Promise<RoomTeamTaskItem | null> {
  const now = new Date();
  const [updated] = await db
    .update(roomTeamTasks)
    .set({
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.brief !== undefined ? { brief: patch.brief } : {}),
      ...(patch.assigneeMemberId !== undefined ? { assigneeMemberId: patch.assigneeMemberId } : {}),
      ...(patch.assigneeName !== undefined ? { assigneeName: patch.assigneeName } : {}),
      ...(patch.assigneeHandle !== undefined ? { assigneeHandle: patch.assigneeHandle } : {}),
      ...(patch.assigneeSource !== undefined ? { assigneeSource: patch.assigneeSource } : {}),
      ...(patch.brandHint !== undefined ? { brandHint: patch.brandHint } : {}),
      ...(patch.avatarText !== undefined ? { avatarText: patch.avatarText } : {}),
      ...(patch.avatarTone !== undefined ? { avatarTone: patch.avatarTone } : {}),
      ...(patch.runtimeId !== undefined ? { runtimeId: patch.runtimeId } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.statusSummary !== undefined ? { statusSummary: patch.statusSummary } : {}),
      ...(patch.resultSummary !== undefined ? { resultSummary: patch.resultSummary } : {}),
      ...(patch.artifactPaths !== undefined ? { artifactPaths: patch.artifactPaths } : {}),
      ...(patch.attempt !== undefined ? { attempt: patch.attempt } : {}),
      ...(patch.error !== undefined ? { error: patch.error } : {}),
      ...(patch.startedAt !== undefined ? { startedAt: patch.startedAt } : {}),
      ...(patch.finishedAt !== undefined ? { finishedAt: patch.finishedAt } : {}),
      updatedAt: now,
    })
    .where(eq(roomTeamTasks.id, taskId))
    .returning();
  return updated ? mapRoomTeamTaskRow(updated) : null;
}

// ---------------------------------------------------------------------------
// Room Thread Messages
// ---------------------------------------------------------------------------

export async function appendRoomThreadMessage(
  threadId: string,
  message: Omit<RoomThreadMessageItem, "id" | "threadId" | "createdAt"> & {
    id?: string;
    createdAt?: string;
  }
): Promise<RoomThreadMessageItem> {
  const id = message.id ?? `rtm-${randomUUID().slice(0, 8)}`;
  const now = message.createdAt ? new Date(message.createdAt) : new Date();

  await db.transaction(async (tx) => {
    await tx.insert(roomThreadMessages).values({
      id,
      threadId,
      teamTaskId: message.teamTaskId ?? null,
      messageKind: message.messageKind ?? "chat",
      senderId: message.senderId,
      senderName: message.senderName,
      senderHandle: message.senderHandle,
      senderKind: message.senderKind,
      content: message.content,
      thinking: message.thinking ?? null,
      attachments:
        message.attachments && message.attachments.length > 0 ? message.attachments : null,
      toolCalls: message.toolCalls ?? null,
      modelLabel: message.modelLabel ?? null,
      createdAt: now,
    });
    await tx.update(roomThreads).set({ updatedAt: now }).where(eq(roomThreads.id, threadId));
  });

  return {
    id,
    threadId,
    teamTaskId: message.teamTaskId,
    messageKind: message.messageKind ?? "chat",
    senderId: message.senderId,
    senderName: message.senderName,
    senderHandle: message.senderHandle,
    senderKind: message.senderKind,
    content: message.content,
    thinking: message.thinking,
    attachments: message.attachments,
    toolCalls: message.toolCalls,
    modelLabel: message.modelLabel,
    createdAt: now.toISOString(),
  };
}

export async function listRoomThreadMessages(
  threadId: string,
  options?: { teamTaskId?: string | null }
): Promise<RoomThreadMessageItem[]> {
  const conditions = [eq(roomThreadMessages.threadId, threadId)];
  if (options?.teamTaskId === null) {
    conditions.push(isNull(roomThreadMessages.teamTaskId));
  } else if (typeof options?.teamTaskId === "string" && options.teamTaskId.trim()) {
    conditions.push(eq(roomThreadMessages.teamTaskId, options.teamTaskId.trim()));
  }

  const rows = await db
    .select()
    .from(roomThreadMessages)
    .where(and(...conditions))
    .orderBy(asc(roomThreadMessages.createdAt));
  return rows.map(mapRoomThreadMessageRow);
}

export async function listRoomThreadMessagesGroupedByThreads(
  threadIds: string[]
): Promise<Record<string, RoomThreadMessageItem[]>> {
  const result: Record<string, RoomThreadMessageItem[]> = {};
  if (threadIds.length === 0) return result;
  const rows = await db
    .select()
    .from(roomThreadMessages)
    .where(inArray(roomThreadMessages.threadId, threadIds))
    .orderBy(asc(roomThreadMessages.createdAt));

  for (const row of rows) {
    const list = result[row.threadId] ?? [];
    list.push(mapRoomThreadMessageRow(row));
    result[row.threadId] = list;
  }
  return result;
}

export async function deleteRoomThreadsForRoom(roomId: string): Promise<void> {
  const existingThreads = await db
    .select({ scopeKey: roomThreads.scopeKey })
    .from(roomThreads)
    .where(eq(roomThreads.roomId, roomId));
  const existingTasks = await db
    .select({ scopeKey: roomTeamTasks.scopeKey })
    .from(roomTeamTasks)
    .where(eq(roomTeamTasks.roomId, roomId));
  const scopeKeys = [
    ...existingThreads.map((r) => r.scopeKey),
    ...existingTasks.map((r) => r.scopeKey),
  ];
  await db.transaction(async (tx) => {
    if (scopeKeys.length > 0) {
      await tx.delete(harnessSessions).where(inArray(harnessSessions.scopeKey, scopeKeys));
    }
    await tx.delete(roomThreads).where(eq(roomThreads.roomId, roomId));
  });
}
