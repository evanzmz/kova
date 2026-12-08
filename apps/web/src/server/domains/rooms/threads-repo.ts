import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { harnessSessions, roomThreadMessages, roomThreads } from "@/db/schema";
import { makeRoomThreadScopeKey } from "@/server/infra/realtime";
import type {
  MemberKind,
  RoomAgentSource,
  RoomMember,
  RoomThreadItem,
  RoomThreadMessageItem,
  RoomThreadStatus,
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
    scopeKey: row.scopeKey,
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

export function mapRoomThreadMessageRow(
  row: typeof roomThreadMessages.$inferSelect
): RoomThreadMessageItem {
  return {
    id: row.id,
    threadId: row.threadId,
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

export async function createRoomThreadRecord(input: {
  id?: string;
  roomId: string;
  workspaceId: string;
  kind?: "single" | "team";
  title: string;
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
  routingEngine?: string;
  routingReason?: string;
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
      routingEngine: input.routingEngine ?? null,
      routingReason: input.routingReason ?? null,
      scopeKey,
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

export async function getRoomThreadRecord(threadId: string): Promise<RoomThreadItem | null> {
  const [row] = await db.select().from(roomThreads).where(eq(roomThreads.id, threadId)).limit(1);
  return row ? mapRoomThreadRow(row) : null;
}

export async function getRoomThreadInRoom(
  roomId: string,
  threadId: string
): Promise<RoomThreadItem | null> {
  const [row] = await db
    .select()
    .from(roomThreads)
    .where(and(eq(roomThreads.roomId, roomId), eq(roomThreads.id, threadId)))
    .limit(1);
  return row ? mapRoomThreadRow(row) : null;
}

export async function listRoomThreadsByRoom(roomId: string): Promise<RoomThreadItem[]> {
  const rows = await db
    .select()
    .from(roomThreads)
    .where(eq(roomThreads.roomId, roomId))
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
    .where(inArray(roomThreads.roomId, roomIds))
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

export async function updateRoomThreadRecord(
  threadId: string,
  patch: {
    title?: string;
    status?: RoomThreadStatus;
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

export async function listRoomThreadMessages(threadId: string): Promise<RoomThreadMessageItem[]> {
  const rows = await db
    .select()
    .from(roomThreadMessages)
    .where(eq(roomThreadMessages.threadId, threadId))
    .orderBy(asc(roomThreadMessages.createdAt));
  return rows.map(mapRoomThreadMessageRow);
}

export async function deleteRoomThreadsForRoom(roomId: string): Promise<void> {
  const existing = await db
    .select({ scopeKey: roomThreads.scopeKey })
    .from(roomThreads)
    .where(eq(roomThreads.roomId, roomId));
  const scopeKeys = existing.map((r) => r.scopeKey);
  await db.transaction(async (tx) => {
    if (scopeKeys.length > 0) {
      await tx.delete(harnessSessions).where(inArray(harnessSessions.scopeKey, scopeKeys));
    }
    await tx.delete(roomThreads).where(eq(roomThreads.roomId, roomId));
  });
}
