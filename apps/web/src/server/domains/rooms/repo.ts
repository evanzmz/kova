import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  harnessSessions,
  roomMessages,
  roomReadStates,
  rooms,
  roomThreads,
  roomUserPreferences,
  workspaces,
} from "@/db/schema";
import { initRoomCloudDirectory } from "@/server/agent/working-directory";
import { makeRoomScopeKey } from "@/server/infra/realtime";
import { isUserRoomMember } from "@/server/domains/auth/session";
import {
  authUserToRoomMember,
  DEFAULT_PI_AGENT_MEMBER,
  listWorkspaceHumanRoomMembersByUserIds,
} from "@/server/domains/workspaces/repo";
import type { AuthUser, WorkspaceRole } from "@kova/protocol";
import type {
  ChatMessageItem,
  MemberKind,
  Room,
  RoomAiReplyMode,
  RoomMember,
  RoomMessageType,
} from "@/types/workbench";

function toIso(date: Date | string): string {
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

export async function listUserRoomIds(userId: string, workspaceIds: string[]): Promise<string[]> {
  if (!userId || workspaceIds.length === 0) return [];
  const rows = await db
    .select({ id: rooms.id, members: rooms.members })
    .from(rooms)
    .where(inArray(rooms.workspaceId, workspaceIds));
  return rows.filter((r) => isUserRoomMember(r, userId)).map((r) => r.id);
}

export async function createRoomRecord(input: {
  workspaceId: string;
  name: string;
  description?: string;
  creatorUser: AuthUser;
  creatorRole?: WorkspaceRole;
  memberUserIds?: string[];
  isDefault?: boolean;
}): Promise<Room> {
  const [ws] = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.id, input.workspaceId))
    .limit(1);
  if (!ws) {
    throw new Error("Workspace not found");
  }

  const now = new Date();
  const id = `room-${randomUUID().slice(0, 8)}`;
  const creatorMember = authUserToRoomMember(input.creatorUser, input.creatorRole ?? "member");
  const extraUserIds = (input.memberUserIds ?? []).filter(
    (uid) => uid.trim() && uid.trim() !== input.creatorUser.id
  );
  const invitedMembers = await listWorkspaceHumanRoomMembersByUserIds(ws.id, extraUserIds);
  const members: RoomMember[] = [creatorMember, ...invitedMembers, DEFAULT_PI_AGENT_MEMBER];
  const isDefault = Boolean(input.isDefault);

  await db.insert(rooms).values({
    id,
    workspaceId: ws.id,
    createdByUserId: input.creatorUser.id,
    isDefault,
    name: input.name.trim(),
    description: input.description?.trim() || null,
    announcement: null,
    aiReplyMode: "mention",
    members,
    createdAt: now,
    updatedAt: now,
  });

  void initRoomCloudDirectory(ws.id, id);

  const nowIso = now.toISOString();
  return {
    id,
    workspaceId: ws.id,
    createdByUserId: input.creatorUser.id,
    isDefault,
    name: input.name.trim(),
    description: input.description?.trim() || undefined,
    announcement: undefined,
    aiReplyMode: "mention",
    members,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function getRoomRecord(roomId: string): Promise<Room | null> {
  const [row] = await db.select().from(rooms).where(eq(rooms.id, roomId)).limit(1);
  if (!row) return null;
  const members =
    Array.isArray(row.members) && row.members.length > 0 ? row.members : [DEFAULT_PI_AGENT_MEMBER];
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    createdByUserId: row.createdByUserId ?? undefined,
    isDefault: row.isDefault,
    name: row.name,
    description: row.description ?? undefined,
    announcement: row.announcement ?? undefined,
    aiReplyMode: row.aiReplyMode === "auto" ? "auto" : "mention",
    members,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export async function updateRoomRecord(
  roomId: string,
  patch: {
    name?: string;
    description?: string | null;
    announcement?: string | null;
    aiReplyMode?: RoomAiReplyMode;
    members?: RoomMember[];
  }
): Promise<Room | null> {
  const updates: Partial<typeof rooms.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (typeof patch.name === "string" && patch.name.trim()) {
    updates.name = patch.name.trim();
  }
  if (patch.description !== undefined) {
    updates.description = patch.description?.trim() || null;
  }
  if (patch.announcement !== undefined) {
    updates.announcement = patch.announcement?.trim() || null;
  }
  if (patch.aiReplyMode === "auto" || patch.aiReplyMode === "mention") {
    updates.aiReplyMode = patch.aiReplyMode;
  }
  if (Array.isArray(patch.members)) {
    updates.members = patch.members;
  }

  const [updated] = await db.update(rooms).set(updates).where(eq(rooms.id, roomId)).returning();
  if (!updated) return null;
  return {
    id: updated.id,
    workspaceId: updated.workspaceId,
    createdByUserId: updated.createdByUserId ?? undefined,
    isDefault: updated.isDefault,
    name: updated.name,
    description: updated.description ?? undefined,
    announcement: updated.announcement ?? undefined,
    aiReplyMode: updated.aiReplyMode === "auto" ? "auto" : "mention",
    members:
      Array.isArray(updated.members) && updated.members.length > 0
        ? updated.members
        : [DEFAULT_PI_AGENT_MEMBER],
    createdAt: toIso(updated.createdAt),
    updatedAt: toIso(updated.updatedAt),
  };
}

export async function deleteRoomRecord(roomId: string): Promise<{ workspaceId: string } | null> {
  const existing = await getRoomRecord(roomId);
  if (!existing) return null;

  await db.transaction(async (tx) => {
    const threadRows = await tx
      .select({ scopeKey: roomThreads.scopeKey })
      .from(roomThreads)
      .where(eq(roomThreads.roomId, roomId));
    const scopeKeys = [makeRoomScopeKey(roomId), ...threadRows.map((r) => r.scopeKey)];
    await tx.delete(harnessSessions).where(inArray(harnessSessions.scopeKey, scopeKeys));
    await tx.delete(rooms).where(eq(rooms.id, roomId));
  });
  return { workspaceId: existing.workspaceId };
}

export async function appendRoomMessage(
  roomId: string,
  message: Omit<ChatMessageItem, "id" | "roomId" | "createdAt"> & {
    id?: string;
    createdAt?: string;
  }
): Promise<ChatMessageItem> {
  const [room] = await db.select({ id: rooms.id }).from(rooms).where(eq(rooms.id, roomId)).limit(1);
  if (!room) {
    throw new Error("Room not found");
  }

  const now = message.createdAt ? new Date(message.createdAt) : new Date();
  const id = message.id ?? `msg-${randomUUID().slice(0, 8)}`;

  await db.transaction(async (tx) => {
    await tx.insert(roomMessages).values({
      id,
      roomId,
      senderId: message.senderId,
      senderName: message.senderName,
      senderHandle: message.senderHandle,
      senderKind: message.senderKind,
      content: message.content,
      thinking: message.thinking ?? null,
      mentions: message.mentions ?? null,
      attachments:
        message.attachments && message.attachments.length > 0 ? message.attachments : null,
      toolCalls: message.toolCalls ?? null,
      replyToMessageId: message.replyTo?.id ?? null,
      replyToPreview: message.replyTo ?? null,
      messageType: message.messageType ?? "chat",
      threadId: message.threadId ?? null,
      modelLabel: message.modelLabel ?? null,
      createdAt: now,
    });
    await tx.update(rooms).set({ updatedAt: now }).where(eq(rooms.id, roomId));
  });

  return {
    id,
    roomId,
    senderId: message.senderId,
    senderName: message.senderName,
    senderHandle: message.senderHandle,
    senderKind: message.senderKind,
    content: message.content,
    thinking: message.thinking,
    mentions: message.mentions,
    attachments: message.attachments,
    toolCalls: message.toolCalls,
    replyTo: message.replyTo,
    messageType: message.messageType ?? "chat",
    threadId: message.threadId,
    modelLabel: message.modelLabel,
    createdAt: now.toISOString(),
  };
}

export async function getRoomMessageFullRecord(
  roomId: string,
  messageId: string
): Promise<ChatMessageItem | null> {
  const [row] = await db
    .select()
    .from(roomMessages)
    .where(and(eq(roomMessages.roomId, roomId), eq(roomMessages.id, messageId)))
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    roomId: row.roomId,
    senderId: row.senderId,
    senderName: row.senderName,
    senderHandle: row.senderHandle,
    senderKind: row.senderKind as MemberKind,
    content: row.content,
    thinking: row.thinking ?? undefined,
    mentions: row.mentions ?? undefined,
    attachments: row.attachments ?? undefined,
    toolCalls: row.toolCalls ?? undefined,
    replyTo: row.replyToPreview ?? undefined,
    messageType: (row.messageType as RoomMessageType | null) ?? "chat",
    threadId: row.threadId ?? undefined,
    modelLabel: row.modelLabel ?? undefined,
    createdAt: toIso(row.createdAt),
  };
}

export async function getRoomMessageRecord(
  roomId: string,
  messageId: string
): Promise<{ id: string; senderId: string; senderName: string; content: string } | null> {
  const [row] = await db
    .select({
      id: roomMessages.id,
      senderId: roomMessages.senderId,
      senderName: roomMessages.senderName,
      content: roomMessages.content,
    })
    .from(roomMessages)
    .where(and(eq(roomMessages.roomId, roomId), eq(roomMessages.id, messageId)))
    .limit(1);
  return row ?? null;
}

export async function deleteRoomMessageRecord(roomId: string, messageId: string): Promise<boolean> {
  const deleted = await db
    .delete(roomMessages)
    .where(and(eq(roomMessages.roomId, roomId), eq(roomMessages.id, messageId)))
    .returning({ id: roomMessages.id });
  return deleted.length > 0;
}

export async function markRoomReadRecord(roomId: string, userId: string): Promise<string> {
  const now = new Date();
  await db
    .insert(roomReadStates)
    .values({
      id: `rrs-${randomUUID().slice(0, 12)}`,
      roomId,
      userId,
      lastReadAt: now,
    })
    .onConflictDoUpdate({
      target: [roomReadStates.roomId, roomReadStates.userId],
      set: { lastReadAt: now },
    });
  return now.toISOString();
}

export async function listRoomReadStatesForUser(
  userId: string,
  roomIds: string[]
): Promise<Record<string, string>> {
  if (roomIds.length === 0) return {};
  const rows = await db
    .select({
      roomId: roomReadStates.roomId,
      lastReadAt: roomReadStates.lastReadAt,
    })
    .from(roomReadStates)
    .where(and(eq(roomReadStates.userId, userId), inArray(roomReadStates.roomId, roomIds)));
  const map: Record<string, string> = {};
  for (const row of rows) {
    map[row.roomId] = toIso(row.lastReadAt);
  }
  return map;
}

export async function setRoomUserLocalWorkingDirectoryRecord(
  roomId: string,
  workspaceId: string,
  userId: string,
  localWorkingDirectory: string | null
): Promise<string | null> {
  const now = new Date();
  await db
    .insert(roomUserPreferences)
    .values({
      roomId,
      userId,
      workspaceId,
      localWorkingDirectory,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [roomUserPreferences.roomId, roomUserPreferences.userId],
      set: {
        localWorkingDirectory,
        updatedAt: now,
      },
    });
  return localWorkingDirectory;
}

export async function resetRoomHistory(roomId: string): Promise<void> {
  const [room] = await db.select({ id: rooms.id }).from(rooms).where(eq(rooms.id, roomId)).limit(1);
  if (!room) {
    throw new Error("Room not found");
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    const threadRows = await tx
      .select({ scopeKey: roomThreads.scopeKey })
      .from(roomThreads)
      .where(eq(roomThreads.roomId, roomId));
    const scopeKeys = [makeRoomScopeKey(roomId), ...threadRows.map((r) => r.scopeKey)];
    await tx.delete(roomMessages).where(eq(roomMessages.roomId, roomId));
    await tx.delete(roomThreads).where(eq(roomThreads.roomId, roomId));
    await tx.delete(harnessSessions).where(inArray(harnessSessions.scopeKey, scopeKeys));
    await tx.update(rooms).set({ updatedAt: now }).where(eq(rooms.id, roomId));
  });
}
